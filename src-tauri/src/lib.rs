mod terminal;
mod vault;

use terminal::TerminalManager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(TerminalManager::default())
        .invoke_handler(tauri::generate_handler![
            // vault
            vault::list_dir,
            vault::read_file,
            vault::write_file,
            vault::create_file,
            vault::create_folder,
            vault::rename_path,
            vault::rename_note,
            vault::delete_path,
            vault::search_vault,
            vault::list_markdown_files,
            vault::collect_tags,
            // terminal
            terminal::terminal_create,
            terminal::terminal_write,
            terminal::terminal_resize,
            terminal::terminal_close,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
