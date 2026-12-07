//! Runs the real app binary in `--engine-guard` mode, as anyone could.
#![cfg(unix)]

use std::fs;
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

#[test]
fn guard_refuses_a_foreign_binary_without_starting_it() {
    let tmp = std::env::temp_dir().join(format!("foxnote-guard-it-{}", std::process::id()));
    fs::create_dir_all(&tmp).unwrap();
    let mut guard = Command::new(env!("CARGO_BIN_EXE_foxnote-app"))
        .args(["--engine-guard", "/bin/sleep", "30"])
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
        "foreign binary not refused"
    );
    assert!(!pid_file_written, "an engine was started");
}
