//! Starts the bundled `llama-server` on demand and stops it on exit.

use std::fs::{self, OpenOptions};
use std::io::{self, Read, Write};
use std::net::TcpListener;
#[cfg(unix)]
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::Mutex;
use std::thread;
use std::time::{Duration, Instant};

use crate::crypto::lock_or_recover;

const HEALTH_TIMEOUT: Duration = Duration::from_secs(120);
const START_FAILED: &str = "Il motore IA non è partito.";
const GUARD_GRACE: Duration = Duration::from_secs(3);

struct Running {
    child: Child,
    port: u16,
    key: String,
    key_file: PathBuf,
    model: String,
    idle_secs: u64,
}

#[derive(Default)]
pub struct Engine {
    inner: Mutex<Option<Running>>,
    /// Bumped by `stop`: a loading `ensure` that began earlier gives up
    /// instead of making it wait; later ones are unaffected.
    generation: AtomicU64,
}

/// Command line for `llama-server`: loopback only, per-launch key, no tools or agent mode.
/// The key goes through a file because the command line is visible to every user via `ps`.
pub fn args(model: &Path, port: u16, key_file: &Path, idle_secs: u64) -> Vec<String> {
    [
        "-m",
        &model.to_string_lossy(),
        "-c",
        "16384",
        "-ngl",
        "99",
        "-np",
        "1",
        "-cram",
        "0",
        "-fa",
        "on",
        "-ctk",
        "q8_0",
        "-ctv",
        "q8_0",
        "--host",
        "127.0.0.1",
        "--port",
        &port.to_string(),
        "--api-key-file",
        &key_file.to_string_lossy(),
        "--sleep-idle-seconds",
        &idle_secs.to_string(),
        "--no-webui",
    ]
    .map(String::from)
    .to_vec()
}

/// Bundled sidecar next to the app executable. Empty path (spawn fails) if the
/// executable cannot be located, so we never fall back to a `PATH` lookup.
pub fn engine_bin() -> PathBuf {
    std::env::current_exe()
        .map(|p| p.with_file_name(format!("llama-server{}", std::env::consts::EXE_SUFFIX)))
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

/// New owner-only file; `create_new` refuses to follow a planted symlink.
fn write_private(path: &Path, data: &str) -> io::Result<()> {
    let mut opts = OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    opts.mode(0o600);
    let written = opts
        .open(path)
        .and_then(|mut f| f.write_all(data.as_bytes()));
    if written.is_err() {
        let _ = fs::remove_file(path);
    }
    written
}

/// Owner-only file in the temp dir holding `key`.
fn write_key_file(key: &str) -> io::Result<PathBuf> {
    let path = std::env::temp_dir().join(format!("foxnote-engine-{}.key", new_key()));
    write_private(&path, key)?;
    Ok(path)
}

/// Guard and engine PIDs, so the next start can remove an engine whose guard was killed.
fn pid_file() -> PathBuf {
    std::env::temp_dir().join("foxnote-engine.pid")
}

/// `foxnote-app --engine-guard <args() output>`: runs the engine as a child and
/// kills it when stdin closes, which the kernel does even when the app is SIGKILLed.
pub fn engine_guard(given: Vec<String>) -> i32 {
    // Anyone can start the app with these arguments, and what we spawn inherits the
    // app's identity and macOS privacy permissions: run only our engine, only as `args()` builds it.
    let Some(args) = guard_args(&given) else {
        eprintln!("engine guard: refusing unexpected arguments");
        return 2;
    };
    run_guard(&engine_bin(), &args, io::stdin(), &pid_file())
}

/// The engine command rebuilt by `args()` from the values in `given`, or `None`
/// unless `given` is exactly that command (no extra flags such as `--tools`).
fn guard_args(given: &[String]) -> Option<Vec<String>> {
    let value = |flag: &str| {
        let i = given.iter().position(|a| a == flag)?;
        given.get(i + 1)
    };
    let existing_file = |flag: &str| {
        let path = PathBuf::from(value(flag)?);
        (path.is_absolute() && path.is_file()).then_some(path)
    };
    let model = existing_file("-m")?;
    let key_file = existing_file("--api-key-file")?;
    let port = value("--port")?.parse::<u16>().ok().filter(|&p| p != 0)?;
    let idle_secs = value("--sleep-idle-seconds")?.parse::<u64>().ok()?;
    let built = args(&model, port, &key_file, idle_secs);
    (built == given).then_some(built)
}

fn run_guard(
    bin: &Path,
    args: &[String],
    mut stdin: impl Read + Send + 'static,
    pid_file: &Path,
) -> i32 {
    // An engine whose earlier guard was killed would otherwise be forgotten when we overwrite the file.
    if let Ok(app) = std::env::current_exe() {
        clean_leftover_at(pid_file, &app, bin);
    }
    // Null stdio: the engine logs every request, which would leak prompts to our stderr.
    let spawned = crate::git::external(&mut Command::new(bin))
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn();
    let mut child = match spawned {
        Ok(child) => child,
        Err(e) => {
            eprintln!("engine guard: spawn failed: {e}");
            return 1;
        }
    };
    if let Err(e) = write_private(pid_file, &format!("{} {}", std::process::id(), child.id())) {
        eprintln!("engine guard: cannot write pid file: {e}");
    }
    let (closed_tx, closed) = mpsc::channel();
    thread::spawn(move || {
        let _ = io::copy(&mut stdin, &mut io::sink());
        let _ = closed_tx.send(());
    });
    let code = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status.code().unwrap_or(1),
            Ok(None) => {}
            Err(e) => {
                eprintln!("engine guard: cannot wait for the engine: {e}");
                let _ = child.kill();
                break 1;
            }
        }
        if closed.recv_timeout(Duration::from_millis(100)) != Err(RecvTimeoutError::Timeout) {
            let _ = child.kill();
            let _ = child.wait();
            break 0;
        }
    };
    let _ = fs::remove_file(pid_file);
    code
}

fn parse_pids(s: &str) -> Option<(u32, u32)> {
    // 0 and 1 are never ours, and `kill 0` would hit our whole process group.
    let mut pids = s
        .split_whitespace()
        .map(|p| p.parse::<u32>().ok().filter(|&p| p > 1));
    match (pids.next(), pids.next(), pids.next()) {
        (Some(Some(guard)), Some(Some(engine)), None) => Some((guard, engine)),
        _ => None,
    }
}

fn ps(pid: u32, field: &str) -> Option<String> {
    // There "/bin" is a folder of the current drive that any user can create.
    if cfg!(windows) {
        return None;
    }
    // `-ww`: Linux otherwise cuts a long line, and the guard would not be recognised.
    let out = Command::new("/bin/ps")
        .args(["-ww", "-p", &pid.to_string(), "-o", field])
        .output()
        .ok()?;
    out.status
        .success()
        .then(|| String::from_utf8_lossy(&out.stdout).trim().to_string())
}

// Linux `ps` gives only the first 15 letters of the name, /proc the real file.
#[cfg(target_os = "linux")]
fn runs(pid: u32, exe: &Path) -> bool {
    match (
        fs::read_link(format!("/proc/{pid}/exe")),
        exe.canonicalize(),
    ) {
        (Ok(running), Ok(exe)) => running == exe,
        _ => false,
    }
}

#[cfg(not(target_os = "linux"))]
fn runs(pid: u32, exe: &Path) -> bool {
    ps(pid, "comm=").is_some_and(|comm| Path::new(&comm) == exe)
}

fn read_small_file(path: &Path) -> io::Result<String> {
    // A FIFO or a link to /dev/zero planted under our name must not hang startup.
    if !fs::symlink_metadata(path)?.is_file() {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let mut content = String::new();
    fs::File::open(path)?
        .take(64)
        .read_to_string(&mut content)?;
    Ok(content)
}

fn force_kill(pid: u32) {
    let killed = Command::new("/bin/kill")
        .args(["-KILL", &pid.to_string()])
        .status();
    if !killed.is_ok_and(|s| s.success()) {
        eprintln!("engine: cannot kill leftover process {pid}");
    }
}

/// Removes an engine left running by an earlier run whose guard was killed.
// shortcut: under App Translocation the app path changes per launch, so an orphan
// from an earlier launch is not recognised (left running, the safe side); upgrade
// if users report leftover engines. On Windows (no `ps`) none is ever recognised:
// there the guard is the only thing that stops the engine.
pub fn clean_leftover() {
    if let Ok(app) = std::env::current_exe() {
        clean_leftover_at(&pid_file(), &app, &engine_bin());
    }
}

// A PID may have been reused since: kill only a process still running our engine.
fn clean_leftover_at(path: &Path, app: &Path, engine: &Path) {
    let Ok(content) = read_small_file(path) else {
        let _ = fs::remove_file(path);
        return;
    };
    if let Some((guard, engine_pid)) = parse_pids(&content) {
        // A live guard means another running instance still owns that engine.
        if runs(guard, app) && ps(guard, "args=").is_some_and(|a| a.contains(" --engine-guard ")) {
            return;
        }
        if runs(engine_pid, engine) {
            force_kill(engine_pid);
        }
    }
    let _ = fs::remove_file(path);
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

fn kill(mut child: Child, key_file: &Path) {
    // Closing the guard's stdin makes it stop the engine; SIGKILL alone would orphan it.
    if child.stdin.take().is_some() {
        let deadline = Instant::now() + GUARD_GRACE;
        while alive(&mut child) && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(20));
        }
    }
    let _ = child.kill();
    let _ = child.wait();
    let _ = fs::remove_file(key_file);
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
        let generation = self.generation.load(Ordering::SeqCst);
        // Held until the server is ready, so concurrent callers never start two.
        let mut guard = lock_or_recover(&self.inner);
        if let Some(r) = guard.as_mut() {
            if r.model == model_id && r.idle_secs == idle_secs && alive(&mut r.child) {
                return Ok((r.port, r.key.clone()));
            }
        }
        if let Some(old) = guard.take() {
            kill(old.child, &old.key_file);
        }

        let port = free_port().map_err(|e| {
            eprintln!("engine: no free port: {e}");
            START_FAILED.to_string()
        })?;
        let key = new_key();
        let key_file = write_key_file(&key).map_err(|e| {
            eprintln!("engine: cannot write key file: {e}");
            START_FAILED.to_string()
        })?;
        let mut child = match spawn(&args(model, port, &key_file, idle_secs)) {
            Ok(child) => child,
            Err(e) => {
                eprintln!("engine: spawn failed: {e}");
                let _ = fs::remove_file(&key_file);
                return Err(START_FAILED.to_string());
            }
        };

        let agent: ureq::Agent = ureq::Agent::config_builder()
            .timeout_connect(Some(Duration::from_millis(500)))
            // Short, so a `stop` during loading is noticed within about a second.
            .timeout_global(Some(Duration::from_secs(1)))
            .build()
            .into();
        let deadline = Instant::now() + timeout;
        loop {
            if self.generation.load(Ordering::SeqCst) != generation {
                eprintln!("engine: start cancelled");
                break;
            }
            if !alive(&mut child) {
                eprintln!("engine: exited while loading");
                break;
            }
            if healthy(&agent, port, &key) {
                *guard = Some(Running {
                    child,
                    port,
                    key: key.clone(),
                    key_file,
                    model: model_id.to_string(),
                    idle_secs,
                });
                return Ok((port, key));
            }
            if Instant::now() >= deadline {
                eprintln!("engine: not ready after {timeout:?}");
                break;
            }
            thread::sleep(Duration::from_millis(250));
        }
        kill(child, &key_file);
        Err(START_FAILED.to_string())
    }

    /// Model of the live server. `None` while one is still loading (the lock is
    /// held then) so a status poll never waits for the load.
    pub fn running_model(&self) -> Option<String> {
        let mut guard = self.inner.try_lock().ok()?;
        let r = guard.as_mut()?;
        alive(&mut r.child).then(|| r.model.clone())
    }

    pub fn stop(&self) {
        self.generation.fetch_add(1, Ordering::SeqCst);
        if let Some(r) = lock_or_recover(&self.inner).take() {
            kill(r.child, &r.key_file);
        }
    }
}

// The helpers shell out to kill, sleep, cat, ps and symlinks, so Windows skips them.
#[cfg(all(test, unix))]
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

    fn pid_exists(pid: u32) -> bool {
        Command::new("kill")
            .args(["-0", &pid.to_string()])
            .status()
            .unwrap()
            .success()
    }

    fn key_file_of(args: &[String]) -> PathBuf {
        let i = args.iter().position(|a| a == "--api-key-file").unwrap();
        PathBuf::from(&args[i + 1])
    }

    fn port_of(args: &[String]) -> u16 {
        let i = args.iter().position(|a| a == "--port").unwrap();
        args[i + 1].parse().unwrap()
    }

    /// Answers every request on `port` with 200, like a ready llama-server.
    fn serve_health(port: u16) {
        // Tests in other modules open ports too, and can hold this one briefly.
        let deadline = Instant::now() + Duration::from_secs(2);
        let listener = loop {
            match TcpListener::bind(("127.0.0.1", port)) {
                Ok(listener) => break listener,
                Err(e) if Instant::now() >= deadline => panic!("port {port}: {e}"),
                Err(_) => thread::sleep(Duration::from_millis(20)),
            }
        };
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
        let a = args(Path::new("/m/model.gguf"), 4242, Path::new("/t/k.key"), 300).join(" ");
        assert!(a.contains("--host 127.0.0.1"), "{a}");
        assert!(a.contains("--port 4242"), "{a}");
        // The key itself must not be on the command line, where `ps` shows it.
        assert!(a.contains("--api-key-file /t/k.key"), "{a}");
        assert!(!a.contains("--api-key "), "{a}");
        assert!(a.contains("--sleep-idle-seconds 300"), "{a}");
        assert!(a.contains("--no-webui"), "{a}");
        assert!(a.contains("-m /m/model.gguf"), "{a}");
        assert!(a.contains("-c 16384") && a.contains("-ngl 99"), "{a}");
        // One user: one slot, no host prompt cache, quantized KV cache (needs flash attention).
        for flag in ["-np 1", "-cram 0", "-fa on", "-ctk q8_0", "-ctv q8_0"] {
            assert!(a.contains(flag), "{flag} missing: {a}");
        }
        assert!(!a.contains("--tools") && !a.contains("--agent"), "{a}");
    }

    #[test]
    fn free_port_is_nonzero_and_bindable() {
        // The tests that run in parallel can take the port in between: try a few.
        let bindable = (0..5).any(|_| {
            let p = free_port().unwrap();
            assert_ne!(p, 0);
            TcpListener::bind(("127.0.0.1", p)).is_ok()
        });
        assert!(bindable);
    }

    #[test]
    fn the_fake_server_waits_for_a_port_taken_for_a_moment() {
        let _serial = serial();
        let held = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = held.local_addr().unwrap().port();
        let release = thread::spawn(move || {
            thread::sleep(Duration::from_millis(200));
            drop(held);
        });
        serve_health(port);
        release.join().unwrap();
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
    fn ensure_restarts_when_idle_time_changes() {
        let _serial = serial();
        let (engine, n) = (Engine::default(), AtomicUsize::new(0));
        engine.ensure(fake(&n), "a", Path::new("/a"), 300).unwrap();
        engine.ensure(fake(&n), "a", Path::new("/a"), 300).unwrap();
        assert_eq!(n.load(Ordering::SeqCst), 1);
        let seen = std::cell::RefCell::new(Vec::new());
        let spawn = |a: &[String]| {
            seen.borrow_mut().push(a.join(" "));
            fake(&n)(a)
        };
        engine.ensure(spawn, "a", Path::new("/a"), 60).unwrap();
        assert_eq!(n.load(Ordering::SeqCst), 2);
        assert!(seen.borrow()[0].contains("--sleep-idle-seconds 60"));
        engine.stop();
    }

    #[test]
    fn running_model_follows_start_and_stop() {
        let _serial = serial();
        let (engine, n) = (Engine::default(), AtomicUsize::new(0));
        assert_eq!(engine.running_model(), None);
        engine.ensure(fake(&n), "a", Path::new("/a"), 300).unwrap();
        assert_eq!(engine.running_model(), Some("a".to_string()));
        engine.stop();
        assert_eq!(engine.running_model(), None);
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
        let key_file = Mutex::new(None);
        let err = engine
            .ensure(
                |args: &[String]| {
                    *lock_or_recover(&key_file) = Some(key_file_of(args));
                    Command::new("true").spawn()
                },
                "a",
                Path::new("/a"),
                300,
            )
            .unwrap_err();
        assert_eq!(err, "Il motore IA non è partito.");
        assert!(lock_or_recover(&engine.inner).is_none());
        let key_file = lock_or_recover(&key_file).take().unwrap();
        assert!(!key_file.exists(), "key file left behind");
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
        assert!(!pid_exists(pid), "engine process {pid} still running");
    }

    #[test]
    fn key_file_is_private_and_removed_on_stop() {
        let _serial = serial();
        let (engine, n) = (Engine::default(), AtomicUsize::new(0));
        let (_, key) = engine.ensure(fake(&n), "a", Path::new("/a"), 300).unwrap();
        let path = lock_or_recover(&engine.inner)
            .as_ref()
            .unwrap()
            .key_file
            .clone();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), key);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&path).unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o600);
        }
        engine.stop();
        assert!(!path.exists(), "key file left behind");
    }

    #[test]
    fn stop_cancels_a_loading_ensure() {
        let _serial = serial();
        let engine = Arc::new(Engine::default());
        let pid = Arc::new(Mutex::new(None));
        let loader = {
            let (engine, pid) = (engine.clone(), pid.clone());
            thread::spawn(move || {
                engine.ensure_within(
                    move |_: &[String]| {
                        let child = sleeper()?;
                        *lock_or_recover(&pid) = Some(child.id());
                        Ok(child)
                    },
                    "a",
                    Path::new("/a"),
                    300,
                    Duration::from_secs(60),
                )
            })
        };
        thread::sleep(Duration::from_millis(500));
        let started = Instant::now();
        engine.stop();
        assert!(
            started.elapsed() < Duration::from_secs(5),
            "stop waited for the load"
        );
        assert_eq!(
            loader.join().unwrap().unwrap_err(),
            "Il motore IA non è partito."
        );
        let pid = lock_or_recover(&pid).unwrap();
        assert!(!pid_exists(pid), "engine process {pid} still running");
        // A start requested after stop() returned is not cancelled.
        let n = AtomicUsize::new(0);
        engine.ensure(fake(&n), "a", Path::new("/a"), 300).unwrap();
        engine.stop();
    }

    #[test]
    fn ensure_requested_after_stop_signalled_is_not_cancelled() {
        let _serial = serial();
        let (engine, n) = (Engine::default(), AtomicUsize::new(0));
        // stop() has signalled but not yet taken the lock; this ensure gets it first.
        engine.generation.fetch_add(1, Ordering::SeqCst);
        let started = engine.ensure(fake(&n), "a", Path::new("/a"), 300);
        assert!(started.is_ok(), "{started:?}");
        engine.stop();
    }

    #[test]
    fn ensure_queued_behind_a_cancelled_load_still_starts() {
        let _serial = serial();
        let engine = Arc::new(Engine::default());
        let loader = {
            let engine = engine.clone();
            thread::spawn(move || {
                engine.ensure_within(
                    |_: &[String]| sleeper(),
                    "a",
                    Path::new("/a"),
                    300,
                    Duration::from_secs(60),
                )
            })
        };
        thread::sleep(Duration::from_millis(300));
        let stopper = {
            let engine = engine.clone();
            thread::spawn(move || engine.stop())
        };
        thread::sleep(Duration::from_millis(100));
        // Requested after stop(): it must not be cancelled, whichever of the
        // two waiters gets the lock first.
        let n = AtomicUsize::new(0);
        let started = engine.ensure(fake(&n), "b", Path::new("/b"), 300);
        assert!(started.is_ok(), "{started:?}");
        assert!(loader.join().unwrap().is_err());
        stopper.join().unwrap();
        engine.stop();
    }

    #[test]
    fn stop_without_server_is_harmless() {
        Engine::default().stop();
    }

    /// Temp dir removed when the test ends, pass or fail.
    struct Scratch(PathBuf);

    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn scratch(name: &str) -> Scratch {
        let dir = std::env::temp_dir().join(format!("foxnote-test-{name}-{}", new_key()));
        fs::create_dir(&dir).unwrap();
        Scratch(dir)
    }

    fn wait_for_pids(path: &Path) -> (u32, u32) {
        let deadline = Instant::now() + Duration::from_secs(5);
        loop {
            if let Some(pids) = fs::read_to_string(path).ok().and_then(|s| parse_pids(&s)) {
                return pids;
            }
            assert!(Instant::now() < deadline, "pid file never written");
            thread::sleep(Duration::from_millis(20));
        }
    }

    fn sleep_args() -> Vec<String> {
        vec!["30".into()]
    }

    #[test]
    fn guard_kills_its_child_when_stdin_closes() {
        let dir = scratch("guard-eof");
        let pid_file = dir.0.join("foxnote-engine.pid");
        let (reader, writer) = io::pipe().unwrap();
        let guarded = {
            let pid_file = pid_file.clone();
            thread::spawn(move || run_guard(Path::new("sleep"), &sleep_args(), reader, &pid_file))
        };
        let (guard_pid, engine_pid) = wait_for_pids(&pid_file);
        assert_eq!(guard_pid, std::process::id());
        assert!(pid_exists(engine_pid));
        let closed = Instant::now();
        drop(writer);
        guarded.join().unwrap();
        assert!(closed.elapsed() < Duration::from_secs(2), "guard was slow");
        assert!(!pid_exists(engine_pid), "engine {engine_pid} still running");
        assert!(!pid_file.exists(), "pid file left behind");
    }

    #[test]
    fn guard_exits_with_the_child_exit_code() {
        let dir = scratch("guard-exit");
        let pid_file = dir.0.join("foxnote-engine.pid");
        let (reader, _writer) = io::pipe().unwrap();
        let args = ["-c", "exit 3"].map(String::from);
        assert_eq!(run_guard(Path::new("sh"), &args, reader, &pid_file), 3);
        assert!(!pid_file.exists(), "pid file left behind");
    }

    #[test]
    fn guard_reports_a_missing_engine() {
        let dir = scratch("guard-missing");
        let pid_file = dir.0.join("foxnote-engine.pid");
        let (reader, _writer) = io::pipe().unwrap();
        let bin = Path::new("/nonexistent/llama-server");
        assert_ne!(run_guard(bin, &[], reader, &pid_file), 0);
    }

    /// Model and key files that exist, and the command line `ensure` would give the guard.
    fn guard_input(dir: &Path) -> Vec<String> {
        let (model, key) = (dir.join("model.gguf"), dir.join("k.key"));
        fs::write(&model, "gguf").unwrap();
        fs::write(&key, "secret").unwrap();
        args(&model, 4242, &key, 120)
    }

    #[test]
    fn guard_accepts_exactly_the_engine_command() {
        let dir = scratch("guard-args-ok");
        let input = guard_input(&dir.0);
        assert_eq!(guard_args(&input), Some(input.clone()));
    }

    #[test]
    fn guard_refuses_extra_flags_and_bad_values() {
        let dir = scratch("guard-args-bad");
        let input = guard_input(&dir.0);
        let with = |extra: &[&str]| {
            let mut a = input.clone();
            a.extend(extra.iter().map(|s| s.to_string()));
            a
        };
        let set = |flag: &str, value: &str| {
            let mut a = input.clone();
            let i = a.iter().position(|x| x == flag).unwrap();
            a[i + 1] = value.to_string();
            a
        };
        let rejected = [
            with(&["--tools", "exec_shell_command,read_file,write_file"]),
            with(&["--path", "/"]),
            with(&["--media-path", "/"]),
            with(&["--log-file", "/tmp/x"]),
            with(&["--host", "0.0.0.0"]),
            set("--host", "0.0.0.0"),
            set("--port", "0"),
            set("--port", "70000"),
            set("--port", "abc"),
            set("--port", " 4242"),
            set("--sleep-idle-seconds", "-1"),
            set("--sleep-idle-seconds", "🦊"),
            set("-m", "model.gguf"),
            set("-m", &dir.0.join("missing.gguf").to_string_lossy()),
            set("-m", &dir.0.to_string_lossy()),
            set("--api-key-file", "k.key"),
            set(
                "--api-key-file",
                &dir.0.join("missing.key").to_string_lossy(),
            ),
            input[..input.len() - 1].to_vec(),
            Vec::new(),
        ];
        for a in rejected {
            assert_eq!(guard_args(&a), None, "accepted {a:?}");
        }
    }

    #[test]
    fn guard_kills_a_leftover_engine_before_recording_its_own() {
        use std::os::unix::process::ExitStatusExt;
        let dir = scratch("guard-leftover");
        let (fake, mut orphan) = fake_engine(&dir.0);
        let mut other = sleeper().unwrap();
        let pid_file = leftover(&dir.0, &format!("{} {}", other.id(), orphan.id()));
        let (reader, writer) = io::pipe().unwrap();
        let guarded = {
            let (fake, pid_file) = (fake.clone(), pid_file.clone());
            let args = FAKE_ARGS.map(String::from);
            thread::spawn(move || run_guard(&fake, &args, reader, &pid_file))
        };
        assert_eq!(
            orphan.wait().unwrap().signal(),
            Some(9),
            "orphan not killed"
        );
        // The file still names the orphan until the guard has started its own engine.
        let deadline = Instant::now() + Duration::from_secs(5);
        while wait_for_pids(&pid_file).1 == orphan.id() {
            assert!(Instant::now() < deadline, "new engine never recorded");
            thread::sleep(Duration::from_millis(20));
        }
        drop(writer);
        guarded.join().unwrap();
        assert!(alive(&mut other), "unrelated process killed");
        reap(other);
    }

    #[test]
    fn guard_refuses_a_foreign_engine() {
        let args = ["/bin/sh", "-c", "exit 0"].map(String::from).to_vec();
        assert_eq!(engine_guard(args), 2);
        assert_eq!(engine_guard(Vec::new()), 2);
    }

    #[test]
    fn kill_closes_stdin_and_waits_for_the_guard() {
        // `cat` stands in for the guard: it exits as soon as its stdin closes.
        let child = Command::new("cat").stdin(Stdio::piped()).spawn().unwrap();
        let pid = child.id();
        let started = Instant::now();
        kill(child, Path::new("/nonexistent/key"));
        assert!(started.elapsed() < Duration::from_secs(2), "kill waited");
        assert!(!pid_exists(pid));
    }

    #[test]
    fn kill_forces_a_guard_that_ignores_stdin() {
        let child = Command::new("sleep")
            .arg("30")
            .stdin(Stdio::piped())
            .spawn()
            .unwrap();
        let pid = child.id();
        kill(child, Path::new("/nonexistent/key"));
        assert!(!pid_exists(pid));
    }

    fn leftover(dir: &Path, pids: &str) -> PathBuf {
        let path = dir.join("foxnote-engine.pid");
        fs::write(&path, pids).unwrap();
        path
    }

    /// What the fake engine runs; the `:` keeps the shell alive as the parent of `sleep`.
    const FAKE_ARGS: [&str; 2] = ["-c", "sleep 30; :"];

    /// Fake engine: a link named like ours. macOS kills a copied system program (code
    /// signing), and recent Ubuntu refuses its `sleep` under another name: a shell runs.
    fn fake_engine(dir: &Path) -> (PathBuf, Child) {
        let fake = dir.join("llama-server");
        std::os::unix::fs::symlink("/bin/sh", &fake).unwrap();
        let child = Command::new(&fake).args(FAKE_ARGS).spawn().unwrap();
        (fake, child)
    }

    fn reap(mut child: Child) {
        let _ = child.kill();
        let _ = child.wait();
    }

    #[test]
    fn leftover_unrelated_process_is_not_killed() {
        let dir = scratch("leftover-other");
        let mut other = sleeper().unwrap();
        let path = leftover(&dir.0, &format!("{0} {0}", other.id()));
        clean_leftover_at(
            &path,
            &dir.0.join("foxnote-app"),
            &dir.0.join("llama-server"),
        );
        assert!(alive(&mut other), "unrelated process killed");
        assert!(!path.exists(), "pid file left behind");
        reap(other);
    }

    #[test]
    fn leftover_engine_is_killed() {
        use std::os::unix::process::ExitStatusExt;
        let dir = scratch("leftover-engine");
        let (fake, mut engine) = fake_engine(&dir.0);
        let mut other = sleeper().unwrap();
        let path = leftover(&dir.0, &format!("{} {}", other.id(), engine.id()));
        clean_leftover_at(&path, &dir.0.join("foxnote-app"), &fake);
        assert_eq!(
            engine.wait().unwrap().signal(),
            Some(9),
            "engine not killed"
        );
        assert!(alive(&mut other), "unrelated process killed");
        assert!(!path.exists(), "pid file left behind");
        reap(other);
    }

    #[test]
    fn leftover_with_a_live_guard_is_left_alone() {
        let dir = scratch("leftover-live");
        let app = dir.0.join("foxnote-app");
        let (fake, mut engine) = fake_engine(&dir.0);
        // A link named like the app, as in `fake_engine`; `read` is a builtin, so no grandchild is left.
        std::os::unix::fs::symlink("/bin/sh", &app).unwrap();
        let mut guard = Command::new(&app)
            .args(["-c", "read x", "guard", "--engine-guard", "x"])
            .stdin(Stdio::piped())
            .spawn()
            .unwrap();
        let path = leftover(&dir.0, &format!("{} {}", guard.id(), engine.id()));
        clean_leftover_at(&path, &app, &fake);
        assert!(alive(&mut engine), "live instance's engine killed");
        assert!(alive(&mut guard), "live guard killed");
        assert!(path.exists(), "live instance's pid file removed");
        reap(guard);
        reap(engine);
    }

    #[test]
    fn leftover_garbage_is_ignored_and_removed() {
        let dir = scratch("leftover-garbage");
        let (app, engine) = (dir.0.join("foxnote-app"), dir.0.join("llama-server"));
        for content in ["", "abc", "1", "1 2 3", "-1 5", "0 0", "🦊 1"] {
            let path = leftover(&dir.0, content);
            clean_leftover_at(&path, &app, &engine);
            assert!(!path.exists(), "{content:?} left behind");
        }
        clean_leftover_at(&dir.0.join("missing.pid"), &app, &engine);
    }

    #[test]
    fn leftover_special_file_does_not_hang() {
        let dir = scratch("leftover-special");
        let (app, engine) = (dir.0.join("foxnote-app"), dir.0.join("llama-server"));
        let zero = dir.0.join("zero.pid");
        std::os::unix::fs::symlink("/dev/zero", &zero).unwrap();
        clean_leftover_at(&zero, &app, &engine);
        assert!(!zero.exists(), "link left behind");
        let fifo = dir.0.join("fifo.pid");
        assert!(Command::new("mkfifo")
            .arg(&fifo)
            .status()
            .unwrap()
            .success());
        clean_leftover_at(&fifo, &app, &engine);
        assert!(!fifo.exists(), "fifo left behind");
    }
}
