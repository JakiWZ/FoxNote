mod git;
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
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(TerminalManager::default())
        .manage(WatcherState::default())
        .invoke_handler(tauri::generate_handler![
            // git
            git::git_available,
            git::git_is_repo,
            git::git_status,
            git::git_branch,
            git::git_stage,
            git::git_unstage,
            git::git_commit,
            git::git_pull,
            git::git_push,
            git::git_log,
            git::git_diff,
            git::git_init,
            git::git_set_remote,
            // vault
            vault::allow_vault_assets,
            vault::dir_exists,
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
            vault::save_pasted_image,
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
