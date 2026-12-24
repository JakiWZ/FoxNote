//! Runs the real app binary in `--engine-guard` mode, as anyone could.
#![cfg(unix)]

use std::fs;
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

/// Exits 2 without writing a pid file, i.e. without starting anything.
fn assert_refused(name: &str, engine_args: bool, extra: &[&str]) {
    let tmp = std::env::temp_dir().join(format!("foxnote-guard-it-{name}-{}", std::process::id()));
    fs::create_dir_all(&tmp).unwrap();
    let (model, key) = (tmp.join("model.gguf"), tmp.join("k.key"));
    fs::write(&model, "gguf").unwrap();
    fs::write(&key, "secret").unwrap();
    let typed = [
        "-m",
        model.to_str().unwrap(),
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
        "4242",
        "--api-key-file",
        key.to_str().unwrap(),
        "--sleep-idle-seconds",
        "120",
        "--no-webui",
    ];
    let mut guard = Command::new(env!("CARGO_BIN_EXE_foxnote-app"))
        .arg("--engine-guard")
        .args(if engine_args { &typed[..] } else { &[] })
        .args(extra)
        .env("TMPDIR", &tmp)
        // Kept open: a guard that accepted the binary would keep running.
        .stdin(Stdio::piped())
        .spawn()
        .unwrap();

    let deadline = Instant::now() + Duration::from_secs(5);
    let status = loop {
        if let Some(status) = guard.try_wait().unwrap() {
            break Some(status);
        }
        if Instant::now() >= deadline {
            let _ = guard.kill();
            let _ = guard.wait();
            break None;
        }
        thread::sleep(Duration::from_millis(20));
    };
    let pid_file_written = tmp.join("foxnote-engine.pid").exists();
    let _ = fs::remove_dir_all(&tmp);
    assert_eq!(
        status.and_then(|s| s.code()),
        Some(2),
        "{name}: not refused"
    );
    assert!(!pid_file_written, "{name}: an engine was started");
}

#[test]
fn guard_refuses_a_foreign_binary_without_starting_it() {
    assert_refused("foreign", false, &["/bin/sleep", "30"]);
}

#[test]
fn guard_refuses_extra_engine_flags_without_starting_it() {
    assert_refused(
        "tools",
        true,
        &["--tools", "exec_shell_command,read_file,write_file"],
    );
}
