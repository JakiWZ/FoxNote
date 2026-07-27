// Watch the vault directory and notify the frontend when files change on disk
// (e.g. edited by an external editor), so the UI can refresh itself.
use std::path::Path;
use std::sync::Mutex;

use crate::crypto::lock_or_recover;

use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use tauri::{AppHandle, Emitter, State};

#[derive(Default)]
pub struct WatcherState {
    watcher: Mutex<Option<RecommendedWatcher>>,
}

/// Start (or restart) watching `path`. Emits `vault_changed` on any event.
#[tauri::command]
pub fn watch_vault(
    app: AppHandle,
    state: State<'_, WatcherState>,
    path: String,
) -> Result<(), String> {
    let app_handle = app.clone();
    let mut watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        if res.is_ok() {
            let _ = app_handle.emit("vault_changed", ());
        }
    })
    .map_err(|e| e.to_string())?;

    watcher
        .watch(Path::new(&path), RecursiveMode::Recursive)
        .map_err(|e| e.to_string())?;

    // Replacing the stored watcher drops (and stops) any previous one.
    *lock_or_recover(&state.watcher) = Some(watcher);
    Ok(())
}
