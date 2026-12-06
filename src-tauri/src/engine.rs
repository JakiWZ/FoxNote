//! Starts the bundled `llama-server` on demand and stops it on exit.

use std::io;
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::Child;
use std::sync::Mutex;
use std::thread;
use std::time::{Duration, Instant};

use crate::crypto::lock_or_recover;

const HEALTH_TIMEOUT: Duration = Duration::from_secs(120);
const START_FAILED: &str = "Il motore IA non è partito.";

struct Running {
    child: Child,
    port: u16,
    key: String,
    model: String,
}

#[derive(Default)]
pub struct Engine {
    inner: Mutex<Option<Running>>,
}

/// Command line for `llama-server`: loopback only, per-launch key, no tools or agent mode.
pub fn args(model: &Path, port: u16, key: &str, idle_secs: u64) -> Vec<String> {
    [
        "-m",
        &model.to_string_lossy(),
        "-c",
        "16384",
        "-ngl",
        "99",
        "--host",
        "127.0.0.1",
        "--port",
        &port.to_string(),
        "--api-key",
        key,
        "--sleep-idle-seconds",
        &idle_secs.to_string(),
    ]
    .map(String::from)
    .to_vec()
}

/// Bundled sidecar next to the app executable. Empty path (spawn fails) if the
/// executable cannot be located, so we never fall back to a `PATH` lookup.
pub fn engine_bin() -> PathBuf {
    std::env::current_exe()
        .map(|p| p.with_file_name("llama-server"))
        .unwrap_or_default()
}

// Another process could grab the port between drop and the engine's bind; the
// engine would then fail to start and the next `ensure` picks a new port.
fn free_port() -> io::Result<u16> {
    Ok(TcpListener::bind(("127.0.0.1", 0))?.local_addr()?.port())
}

fn new_key() -> String {
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).expect("OS random source unavailable");
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn healthy(agent: &ureq::Agent, port: u16, key: &str) -> bool {
    agent
        .get(format!("http://127.0.0.1:{port}/health"))
        .header("Authorization", format!("Bearer {key}"))
        .call()
        .is_ok()
}

fn alive(child: &mut Child) -> bool {
    matches!(child.try_wait(), Ok(None))
}

fn kill(mut child: Child) {
    let _ = child.kill();
    let _ = child.wait();
}

impl Engine {
    /// Port and key of a ready server for `model_id`, starting one if needed.
    pub fn ensure(
        &self,
        spawn: impl Fn(&[String]) -> io::Result<Child>,
        model_id: &str,
        model: &Path,
        idle_secs: u64,
    ) -> Result<(u16, String), String> {
        self.ensure_within(spawn, model_id, model, idle_secs, HEALTH_TIMEOUT)
    }

    fn ensure_within(
        &self,
        spawn: impl Fn(&[String]) -> io::Result<Child>,
        model_id: &str,
        model: &Path,
        idle_secs: u64,
        timeout: Duration,
    ) -> Result<(u16, String), String> {
        // Held until the server is ready, so concurrent callers never start two.
        let mut guard = lock_or_recover(&self.inner);
        if let Some(r) = guard.as_mut() {
            if r.model == model_id && alive(&mut r.child) {
                return Ok((r.port, r.key.clone()));
            }
        }
        if let Some(old) = guard.take() {
            kill(old.child);
        }

        let port = free_port().map_err(|e| {
            eprintln!("engine: no free port: {e}");
            START_FAILED.to_string()
        })?;
        let key = new_key();
        let mut child = spawn(&args(model, port, &key, idle_secs)).map_err(|e| {
            eprintln!("engine: spawn failed: {e}");
            START_FAILED.to_string()
        })?;

        let agent: ureq::Agent = ureq::Agent::config_builder()
            .timeout_connect(Some(Duration::from_millis(500)))
            .timeout_global(Some(Duration::from_secs(2)))
            .build()
            .into();
        let deadline = Instant::now() + timeout;
        loop {
            if !alive(&mut child) {
                eprintln!("engine: exited while loading");
                break;
            }
            if healthy(&agent, port, &key) {
                *guard = Some(Running {
                    child,
                    port,
                    key: key.clone(),
                    model: model_id.to_string(),
                });
                return Ok((port, key));
            }
            if Instant::now() >= deadline {
                eprintln!("engine: not ready after {timeout:?}");
                break;
            }
            thread::sleep(Duration::from_millis(250));
        }
        kill(child);
        Err(START_FAILED.to_string())
    }

    pub fn stop(&self) {
        if let Some(r) = lock_or_recover(&self.inner).take() {
            kill(r.child);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::process::Command;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;
    use std::thread;

    // macOS hands out ephemeral ports sequentially: a parallel test's health
    // poll can take the port free_port() just released before the fake binds it.
    static SERIAL: Mutex<()> = Mutex::new(());

    fn serial() -> std::sync::MutexGuard<'static, ()> {
        lock_or_recover(&SERIAL)
    }

    fn port_of(args: &[String]) -> u16 {
        let i = args.iter().position(|a| a == "--port").unwrap();
        args[i + 1].parse().unwrap()
    }

    /// Answers every request on `port` with 200, like a ready llama-server.
    fn serve_health(port: u16) {
        let listener = TcpListener::bind(("127.0.0.1", port)).unwrap();
        thread::spawn(move || {
            for mut stream in listener.incoming().flatten() {
                let mut buf = [0u8; 1024];
                let _ = stream.read(&mut buf);
                let _ = stream.write_all(
                    b"HTTP/1.1 200 OK\r\nContent-Length: 15\r\nConnection: close\r\n\r\n{\"status\":\"ok\"}",
                );
            }
        });
    }

    fn sleeper() -> io::Result<Child> {
        Command::new("sleep").arg("30").spawn()
    }

    /// Fake engine: serves /health on the chosen port and counts launches.
    fn fake(count: &AtomicUsize) -> impl Fn(&[String]) -> io::Result<Child> + '_ {
        move |args| {
            count.fetch_add(1, Ordering::SeqCst);
            serve_health(port_of(args));
            sleeper()
        }
    }

    #[test]
    fn args_bind_loopback_with_key_and_idle() {
        let a = args(Path::new("/m/model.gguf"), 4242, "k3y", 300).join(" ");
        assert!(a.contains("--host 127.0.0.1"), "{a}");
        assert!(a.contains("--port 4242"), "{a}");
        assert!(a.contains("--api-key k3y"), "{a}");
        assert!(a.contains("--sleep-idle-seconds 300"), "{a}");
        assert!(a.contains("-m /m/model.gguf"), "{a}");
        assert!(a.contains("-c 16384") && a.contains("-ngl 99"), "{a}");
        assert!(!a.contains("--tools") && !a.contains("--agent"), "{a}");
    }

    #[test]
    fn free_port_is_nonzero_and_bindable() {
        let p = free_port().unwrap();
        assert_ne!(p, 0);
        TcpListener::bind(("127.0.0.1", p)).unwrap();
    }

    #[test]
    fn keys_are_random_hex() {
        let (a, b) = (new_key(), new_key());
        assert_eq!(a.len(), 32);
        assert!(a.chars().all(|c| c.is_ascii_hexdigit()));
        assert_ne!(a, b);
    }

    #[test]
    fn ensure_reuses_live_server_for_same_model() {
        let _serial = serial();
        let (engine, n) = (Engine::default(), AtomicUsize::new(0));
        let first = engine.ensure(fake(&n), "a", Path::new("/a"), 300).unwrap();
        let second = engine.ensure(fake(&n), "a", Path::new("/a"), 300).unwrap();
        assert_eq!(first, second);
        assert_eq!(n.load(Ordering::SeqCst), 1);
        engine.stop();
    }

    #[test]
    fn ensure_restarts_on_model_change() {
        let _serial = serial();
        let (engine, n) = (Engine::default(), AtomicUsize::new(0));
        let first = engine.ensure(fake(&n), "a", Path::new("/a"), 300).unwrap();
        let second = engine.ensure(fake(&n), "b", Path::new("/b"), 300).unwrap();
        assert_ne!(first, second);
        assert_eq!(n.load(Ordering::SeqCst), 2);
        engine.stop();
    }

    #[test]
    fn ensure_replaces_crashed_server() {
        let _serial = serial();
        let (engine, n) = (Engine::default(), AtomicUsize::new(0));
        engine.ensure(fake(&n), "a", Path::new("/a"), 300).unwrap();
        {
            let mut guard = lock_or_recover(&engine.inner);
            let child = &mut guard.as_mut().unwrap().child;
            child.kill().unwrap();
            child.wait().unwrap();
        }
        engine.ensure(fake(&n), "a", Path::new("/a"), 300).unwrap();
        assert_eq!(n.load(Ordering::SeqCst), 2);
        engine.stop();
    }

    #[test]
    fn concurrent_ensure_starts_once() {
        let _serial = serial();
        let engine = Arc::new(Engine::default());
        let n = Arc::new(AtomicUsize::new(0));
        let handles: Vec<_> = (0..4)
            .map(|_| {
                let (engine, n) = (engine.clone(), n.clone());
                thread::spawn(move || engine.ensure(fake(&n), "a", Path::new("/a"), 300).unwrap())
            })
            .collect();
        let results: Vec<_> = handles.into_iter().map(|h| h.join().unwrap()).collect();
        assert!(results.windows(2).all(|w| w[0] == w[1]));
        assert_eq!(n.load(Ordering::SeqCst), 1);
        engine.stop();
    }

    #[test]
    fn ensure_fails_when_child_exits_while_waiting() {
        let _serial = serial();
        let engine = Engine::default();
        let err = engine
            .ensure(
                |_: &[String]| Command::new("true").spawn(),
                "a",
                Path::new("/a"),
                300,
            )
            .unwrap_err();
        assert_eq!(err, "Il motore IA non è partito.");
        assert!(lock_or_recover(&engine.inner).is_none());
    }

    #[test]
    fn ensure_times_out_and_kills_unhealthy_child() {
        let _serial = serial();
        let engine = Engine::default();
        let started = Instant::now();
        let err = engine
            .ensure_within(
                |_: &[String]| sleeper(),
                "a",
                Path::new("/a"),
                300,
                Duration::from_millis(500),
            )
            .unwrap_err();
        assert_eq!(err, "Il motore IA non è partito.");
        assert!(started.elapsed() < Duration::from_secs(5));
        assert!(lock_or_recover(&engine.inner).is_none());
    }

    #[test]
    fn ensure_reports_spawn_failure() {
        let _serial = serial();
        let engine = Engine::default();
        let err = engine
            .ensure(
                |_: &[String]| Command::new("/nonexistent/llama-server").spawn(),
                "a",
                Path::new("/a"),
                300,
            )
            .unwrap_err();
        assert_eq!(err, "Il motore IA non è partito.");
    }

    #[test]
    fn stop_kills_child() {
        let _serial = serial();
        let (engine, n) = (Engine::default(), AtomicUsize::new(0));
        engine.ensure(fake(&n), "a", Path::new("/a"), 300).unwrap();
        let pid = lock_or_recover(&engine.inner).as_ref().unwrap().child.id();
        engine.stop();
        assert!(lock_or_recover(&engine.inner).is_none());
        // stop() reaps the child, so the pid no longer exists.
        let alive = Command::new("kill")
            .args(["-0", &pid.to_string()])
            .status()
            .unwrap()
            .success();
        assert!(!alive, "engine process {pid} still running");
    }

    #[test]
    fn stop_without_server_is_harmless() {
        Engine::default().stop();
    }
}
