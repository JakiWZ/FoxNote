mod ai;
pub(crate) mod crypto;
mod engine;
mod fuzz;
mod git;
mod models;
mod nav_guard;
mod repos;
mod terminal;
mod vault;
mod watcher;

// Visibilità per i benchmark (vedi `benches/vault.rs`). Le tre scansioni che
// misuriamo prendono un `KeySet` invece dello State di Tauri, così non serve
// una runtime Tauri per provarle.
pub use crypto::KeySet;
pub use engine::engine_guard;
pub use vault::{collect_tags_keyed, list_markdown_files, search_vault_keyed};

use ai::AiManager;
use crypto::CryptoState;
use engine::Engine;
use tauri::Manager;
use terminal::TerminalManager;
use watcher::WatcherState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(nav_guard::init())
        .manage(AiManager::default())
        .manage(Engine::default())
        .manage(models::Downloads::default())
        .manage(TerminalManager::default())
        .manage(WatcherState::default())
        // La master key del vault vive qui, solo in memoria, per la sessione.
        .manage(CryptoState::default())
        .setup(|_| {
            // The engine only ever runs on macOS.
            if cfg!(target_os = "macos") {
                engine::clean_leftover();
            }
            Ok(())
        })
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
            git::git_graph,
            git::git_commit_files,
            git::git_branches,
            git::git_commit_diff,
            git::git_diff,
            git::git_init,
            git::git_set_remote,
            repos::remote_repos,
            repos::local_repos,
            repos::git_clone,
            repos::repo_states,
            repos::repo_fetch,
            repos::repo_pull,
            // vault
            vault::allow_vault_assets,
            vault::dir_exists,
            vault::list_bases,
            vault::query_base,
            vault::set_property,
            vault::save_base_sort,
            vault::add_base_view,
            vault::save_base_group,
            vault::add_base_option,
            vault::scan_vault,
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
            vault::backlinks,
            vault::open_tasks,
            vault::projects,
            vault::repo_notes,
            vault::life_data,
            vault::code_notes,
            vault::graph_links,
            vault::search_vault,
            vault::list_markdown_files,
            vault::collect_tags,
            vault::save_pasted_image,
            // crypto
            crypto::crypto_status,
            crypto::crypto_init,
            crypto::crypto_unlock,
            crypto::crypto_lock,
            crypto::crypto_change_password,
            crypto::crypto_rotate_key,
            crypto::crypto_export_keyfile,
            crypto::crypto_recover_note,
            crypto::crypto_count_notes,
            crypto::crypto_encrypt_folder,
            crypto::crypto_decrypt_folder,
            crypto::crypto_note_encrypted,
            crypto::crypto_encrypt_note,
            crypto::crypto_decrypt_note,
            // watcher
            watcher::watch_vault,
            // ai
            ai::ai_status,
            ai::ai_chat,
            ai::ai_cancel,
            ai::ai_unload,
            models::ai_models,
            models::ai_download,
            models::ai_download_cancel,
            // terminal
            terminal::terminal_create,
            terminal::terminal_write,
            terminal::terminal_resize,
            terminal::terminal_close,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                app.state::<Engine>().stop();
            }
        });
}
