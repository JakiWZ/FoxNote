//! Runs the real app binary in `--engine-guard` mode, as the app does.
#![cfg(unix)]

use std::fs;
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

fn pid_exists(pid: u32) -> bool {
    Command::new("kill")
        .args(["-0", &pid.to_string()])
        .status()
        .unwrap()
        .success()
}

#[test]
fn engine_dies_when_the_app_side_of_the_pipe_closes() {
    let tmp = std::env::temp_dir().join(format!("foxnote-guard-it-{}", std::process::id()));
    fs::create_dir_all(&tmp).unwrap();
    let pid_file = tmp.join("foxnote-engine.pid");
    let mut guard = Command::new(env!("CARGO_BIN_EXE_foxnote-app"))
        .args(["--engine-guard", "/bin/sleep", "30"])
        .env("TMPDIR", &tmp)
        .stdin(Stdio::piped())
        .spawn()
        .unwrap();

    let deadline = Instant::now() + Duration::from_secs(10);
    let engine_pid: u32 = loop {
        let pids = fs::read_to_string(&pid_file).unwrap_or_default();
        if let Some(pid) = pids.split_whitespace().nth(1) {
            break pid.parse().unwrap();
        }
        assert!(Instant::now() < deadline, "pid file never written");
        thread::sleep(Duration::from_millis(20));
    };
    assert!(pid_exists(engine_pid));

    // What the kernel does when the app is killed: the write end closes.
    drop(guard.stdin.take());
    let closed = Instant::now();
    guard.wait().unwrap();
    assert!(closed.elapsed() < Duration::from_secs(2), "guard was slow");
    assert!(!pid_exists(engine_pid), "engine {engine_pid} orphaned");
    assert!(!pid_file.exists(), "pid file left behind");
    let _ = fs::remove_dir_all(&tmp);
}
