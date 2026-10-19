// Watch the vault directory and notify the frontend when files change on disk
// (e.g. edited by an external editor), so the UI can refresh itself.
use std::path::Path;
use std::sync::mpsc;
use std::sync::Mutex;
use std::thread;
use std::time::Duration;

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
        while rx.recv().is_ok() {
            while rx.recv_timeout(DEBOUNCE).is_ok() {}
            let _ = app_handle.emit("vault_changed", ());
        }
    });

    let mut watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        // L'indice di ricerca vive in `.foxnote/`: scriverlo non è una modifica
        // del vault, e avviare un'altra scansione ne scriverebbe ancora.
        if let Ok(ev) = res {
            let own = !ev.paths.is_empty()
                && ev.paths.iter().all(|p| p.components().any(|c| c.as_os_str() == ".foxnote"));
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
