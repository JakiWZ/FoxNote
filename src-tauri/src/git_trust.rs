//! Folders where the user lets FoxNote run git.
//!
//! A repository can name commands that git runs on its own (`core.fsmonitor`,
//! filters, hooks): in a vault received from someone else, `git status` is
//! enough to run them. The list lives outside the vaults, so a vault cannot
//! put itself in it.
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError};

pub(crate) const UNTRUSTED: &str = "Git non è autorizzato in questa cartella: scegli «Mi fido» nel pannello Git o nella vista Repository";

struct Store {
    /// None until `init`: the list then lasts only for the session.
    file: Option<PathBuf>,
    folders: BTreeSet<PathBuf>,
}

static STORE: Mutex<Store> = Mutex::new(Store {
    file: None,
    folders: BTreeSet::new(),
});

impl Store {
    fn load(file: PathBuf) -> Self {
        let folders = match std::fs::read(&file) {
            Ok(raw) => serde_json::from_slice(&raw).unwrap_or_else(|e| {
                eprintln!("git trust list unreadable, asking again: {e}");
                BTreeSet::new()
            }),
            // No list yet.
            Err(_) => BTreeSet::new(),
        };
        Store {
            file: Some(file),
            folders,
        }
    }

    /// The exact folder only: a trusted folder says nothing about those inside it.
    fn contains(&self, folder: &str) -> bool {
        Path::new(folder)
            .canonicalize()
            .is_ok_and(|f| self.folders.contains(&f))
    }

    fn add(&mut self, folders: &[String]) -> Result<(), String> {
        let mut all = self.folders.clone();
        for folder in folders {
            let folder = Path::new(folder).canonicalize();
            all.insert(folder.map_err(|e| format!("Cartella non trovata: {e}"))?);
        }
        if let Some(file) = &self.file {
            if let Some(dir) = file.parent() {
                std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
            }
            let raw = serde_json::to_vec_pretty(&all).map_err(|e| e.to_string())?;
            crate::vault::write_atomic(file, &raw)?;
        }
        self.folders = all;
        Ok(())
    }
}

fn store() -> MutexGuard<'static, Store> {
    STORE.lock().unwrap_or_else(PoisonError::into_inner)
}

pub fn init(file: PathBuf) {
    *store() = Store::load(file);
}

pub(crate) fn is_trusted(folder: &str) -> bool {
    store().contains(folder)
}

pub(crate) fn add(folders: &[String]) -> Result<(), String> {
    store().add(folders)
}

#[tauri::command]
pub fn git_trusted(root: String) -> bool {
    is_trusted(&root)
}

#[tauri::command]
pub fn git_trust(paths: Vec<String>) -> Result<(), String> {
    add(&paths)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_dir::TestDir;
    use crate::vault::path_str;

    #[test]
    fn remembers_only_the_folders_it_was_given() {
        let dir = TestDir::new("foxnote_git_trust");
        let (vault, inner) = (dir.join("vault 🦊"), dir.join("vault 🦊/inner"));
        std::fs::create_dir_all(&inner).unwrap();
        let file = dir.join("config/git-trusted.json");

        let mut store = Store::load(file.clone());
        assert!(!store.contains(&path_str(&vault)));
        store.add(&[path_str(&vault)]).unwrap();

        let again = Store::load(file);
        assert!(again.contains(&path_str(&vault)));
        assert!(again.contains(&format!("{}/inner/..", path_str(&vault))));
        assert!(!again.contains(&path_str(&inner)));
        assert!(!again.contains(&path_str(&dir)));
        assert!(!again.contains(""));
    }

    #[test]
    fn a_missing_folder_is_refused_and_a_broken_list_trusts_nothing() {
        let dir = TestDir::new("foxnote_git_trust_broken");
        let file = dir.join("git-trusted.json");
        std::fs::write(&file, "{ not a list").unwrap();
        let mut store = Store::load(file);
        assert!(!store.contains(&path_str(&dir)));
        let missing = path_str(&dir.join("missing"));
        assert!(store.add(&[path_str(&dir), missing]).is_err());
        assert!(!store.contains(&path_str(&dir)), "all or nothing");
    }
}
