//! Temporary directories for tests, removed when the test ends, failed ones
//! included: the pid in their name differs on every run, so nothing else would.
use std::fs;
use std::ops::Deref;
use std::path::{Path, PathBuf};

pub struct TestDir(PathBuf);

impl TestDir {
    /// An empty `<prefix>_<pid>` directory under the system temp dir.
    pub fn new(prefix: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("{prefix}_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        TestDir(dir)
    }
}

impl Deref for TestDir {
    type Target = PathBuf;
    fn deref(&self) -> &PathBuf {
        &self.0
    }
}

impl AsRef<Path> for TestDir {
    fn as_ref(&self) -> &Path {
        &self.0
    }
}

impl Drop for TestDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[test]
fn removed_even_when_the_test_panics() {
    let path = std::panic::catch_unwind(|| {
        let dir = TestDir::new("foxnote_test_guard_panic");
        fs::write(dir.join("a.md"), "x").unwrap();
        let path = dir.to_path_buf();
        assert!(path.exists());
        std::panic::panic_any(path);
    })
    .unwrap_err()
    .downcast::<PathBuf>()
    .unwrap();
    assert!(!path.exists());
}
