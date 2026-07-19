mod terminal;
mod vault;
mod watcher;

use terminal::TerminalManager;
use watcher::WatcherState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(TerminalManager::default())
        .manage(WatcherState::default())
        .invoke_handler(tauri::generate_handler![
            // vault
            vault::list_dir,
            vault::read_file,
            vault::write_file,
            vault::create_file,
            vault::create_folder,
            vault::rename_path,
            vault::rename_note,
            vault::rename_file,
            vault::move_path,
            vault::delete_path,
            vault::list_trash,
            vault::restore_trash,
            vault::delete_trash_item,
            vault::empty_trash,
            vault::unlinked_mentions,
            vault::search_vault,
            vault::list_markdown_files,
            vault::collect_tags,
            // watcher
            watcher::watch_vault,
            // terminal
            terminal::terminal_create,
            terminal::terminal_write,
            terminal::terminal_resize,
            terminal::terminal_close,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
