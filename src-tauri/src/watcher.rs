// Watch the vault directory and notify the frontend when files change on disk
// (e.g. edited by an external editor), so the UI can refresh itself.
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::sync::Mutex;
use std::thread;
use std::time::Duration;
use std::time::Instant;
use std::time::SystemTime;

use crate::crypto::lock_or_recover;

use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use tauri::{AppHandle, Emitter, State};

#[derive(Default)]
pub struct WatcherState {
    watcher: Mutex<Option<RecommendedWatcher>>,
}

/// How long to wait after the last filesystem event before emitting
/// `vault_changed`. A single save often triggers several raw events (write +
/// rename on macOS, separate create/modify events elsewhere); without this,
/// each one triggered its own full vault rescan on the frontend (bug fix).
const DEBOUNCE: Duration = Duration::from_millis(300);

/// A burst that never goes quiet (a log, a sync tool) is reported this often.
const MAX_WAIT: Duration = Duration::from_secs(2);

/// Calls `emit` once per burst of events, until the sender is dropped.
fn debounce(rx: mpsc::Receiver<()>, mut emit: impl FnMut()) {
    while rx.recv().is_ok() {
        let start = Instant::now();
        while start.elapsed() < MAX_WAIT && rx.recv_timeout(DEBOUNCE).is_ok() {}
        emit();
    }
}

/// Changes only. By default Linux also reports files being opened: our own scan of
/// the vault would then look like a change and start another scan, forever.
/// Links stay closed: on Linux each one is walked, and links at each other never
/// end. A linked folder of the vault is still watched at its real path.
fn vault_watcher(handler: impl notify::EventHandler) -> notify::Result<RecommendedWatcher> {
    let config = notify::Config::default()
        .with_event_kinds(notify::EventKindMask::CORE)
        .with_follow_symlinks(false);
    RecommendedWatcher::new(handler, config)
}

/// Start (or restart) watching `path`. Emits `vault_changed` once per burst
/// of filesystem activity (debounced), not once per raw event.
#[tauri::command]
pub fn watch_vault(
    app: AppHandle,
    state: State<'_, WatcherState>,
    path: String,
) -> Result<(), String> {
    let (tx, rx) = mpsc::channel::<()>();

    // Debounce thread: blocks for the first event of a burst, then drains
    // and discards anything else that arrives within DEBOUNCE before
    // emitting once. Exits on its own once `tx` (owned by the watcher below)
    // is dropped, e.g. when this command replaces the stored watcher.
    let app_handle = app.clone();
    thread::spawn(move || {
        debounce(rx, || {
            let _ = app_handle.emit("vault_changed", ());
        })
    });

    crate::vault::index::watch(&path);
    let root = path.clone();
    let mut watcher = vault_watcher(move |res: notify::Result<notify::Event>| {
        let paths = res
            .as_ref()
            .ok()
            .filter(|ev| !ev.need_rescan())
            .map(|ev| ev.paths.as_slice());
        crate::vault::index::mark_event(&root, paths);
        // L'indice di ricerca vive in `.foxnote/`: scriverlo non è una modifica
        // del vault, e avviare un'altra scansione ne scriverebbe ancora.
        if let Ok(ev) = res {
            let own = is_own(&ev.paths);
            if !own {
                let _ = tx.send(());
            }
        }
    })
    .map_err(|e| e.to_string())?;

    watcher
        .watch(Path::new(&path), RecursiveMode::Recursive)
        .map_err(|e| e.to_string())?;

    // Replacing the stored watcher drops (and stops) any previous one, which
    // drops its `tx` and lets its debounce thread exit.
    *lock_or_recover(&state.watcher) = Some(watcher);
    Ok(())
}

/// Files the app itself saved, with their modification time right after the
/// save. Without this every save looked like an external edit and made the
/// frontend rescan the whole vault.
static OWN_WRITES: Mutex<Option<HashMap<PathBuf, SystemTime>>> = Mutex::new(None);

fn modified(path: &Path) -> Option<(PathBuf, SystemTime)> {
    let path = path.canonicalize().ok()?;
    let time = path.metadata().ok()?.modified().ok()?;
    Some((path, time))
}

/// Records a file the app just wrote.
pub(crate) fn note_own_write(path: &Path) {
    if let Some((path, time)) = modified(path) {
        lock_or_recover(&OWN_WRITES)
            .get_or_insert_with(HashMap::new)
            .insert(path, time);
    }
}

/// True when every path of an event is the app's own doing: the index
/// folder, a save's temporary file, or a saved note not touched since. An
/// external edit changes the modification time, so it is still reported.
fn is_own(paths: &[PathBuf]) -> bool {
    let writes = lock_or_recover(&OWN_WRITES);
    !paths.is_empty()
        && paths.iter().all(|p| {
            p.components().any(|c| c.as_os_str() == ".foxnote")
                || p.to_string_lossy().ends_with(".foxnote-tmp")
                || modified(p)
                    .is_some_and(|(p, t)| writes.as_ref().and_then(|w| w.get(&p)) == Some(&t))
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn a_writer_that_never_stops_does_not_hold_the_change_back() {
        let (tx, rx) = mpsc::channel();
        let (seen_tx, seen) = mpsc::channel();
        thread::spawn(move || debounce(rx, || seen_tx.send(()).unwrap_or(())));
        let start = Instant::now();
        while start.elapsed() < Duration::from_secs(5) {
            tx.send(()).unwrap();
            thread::sleep(Duration::from_millis(50));
        }
        assert!(
            seen.try_recv().is_ok(),
            "held back until the writes stopped"
        );
    }

    /// Linux can report every file opened: each rescan would then start the next one.
    #[test]
    fn reading_a_note_is_not_a_change() {
        let dir = crate::test_dir::TestDir::new("foxnote_test_read");
        let note = dir.join("Nota 🦊.md");
        fs::write(&note, "text").unwrap();
        // macOS reports a write that came just before the watch started.
        std::thread::sleep(Duration::from_millis(500));
        let (tx, rx) = mpsc::channel();
        let mut watcher = vault_watcher(tx).unwrap();
        watcher.watch(&dir, RecursiveMode::Recursive).unwrap();
        std::thread::sleep(Duration::from_millis(500));
        while rx.try_recv().is_ok() {}
        fs::read(&note).unwrap();
        fs::read_dir(&*dir).unwrap().count();
        let read = rx.recv_timeout(Duration::from_millis(500));
        assert!(read.is_err(), "reading was reported: {read:?}");
        fs::write(&note, "changed").unwrap();
        assert!(
            rx.recv_timeout(Duration::from_secs(5)).is_ok(),
            "a write was missed"
        );
    }

    #[test]
    fn own_saves_are_ignored_and_external_edits_are_not() {
        let dir = crate::test_dir::TestDir::new("foxnote_test_own");
        let note = dir.join("Nota 🦊.md");
        let keys = crate::crypto::KeySet::new();
        crate::vault::write_file_keyed(note.to_str().unwrap(), "mine", &keys).unwrap();
        assert!(is_own(std::slice::from_ref(&note)), "a save of ours");
        assert!(
            is_own(&[dir.join(".Nota 🦊.md.foxnote-tmp"), note.clone()]),
            "a save's rename"
        );
        assert!(is_own(&[dir.join(".foxnote/index.db")]));
        std::thread::sleep(std::time::Duration::from_millis(20));
        fs::write(&note, "theirs").unwrap();
        assert!(
            !is_own(std::slice::from_ref(&note)),
            "an external edit after our save"
        );
        let other = dir.join("other.md");
        fs::write(&other, "x").unwrap();
        assert!(!is_own(&[note.clone(), other]));
        assert!(!is_own(&[dir.join("gone.md")]), "a deleted file");
        assert!(!is_own(&[]));
    }
}
