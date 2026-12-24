mod ai;
pub(crate) mod crypto;
mod engine;
mod fuzz;
mod git;
mod git_trust;
mod models;
mod nav_guard;
mod repos;
mod terminal;
#[cfg(test)]
mod test_dir;
mod unfurl;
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
use std::sync::atomic::{AtomicU64, Ordering};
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
        // Vault images, checked against the open vault on every request.
        .register_asynchronous_uri_scheme_protocol("vault", |_ctx, request, responder| {
            let path = request.uri().path().to_string();
            tauri::async_runtime::spawn_blocking(move || {
                let response = match vault::current_asset_vault()
                    .ok_or(403)
                    .and_then(|root| vault::scan::vault_image(&root, &path))
                {
                    Ok((mime, body)) => tauri::http::Response::builder()
                        .header(tauri::http::header::CONTENT_TYPE, mime)
                        .body(body),
                    Err(status) => tauri::http::Response::builder()
                        .status(status)
                        .body(Vec::new()),
                };
                responder.respond(response.expect("static status and header"));
            });
        })
        .setup(|app| {
            unfurl::prune_cache(app.handle());
            engine::clean_leftover();
            // Without the folder the list lasts only for the session: FoxNote asks again.
            match app.path().app_config_dir() {
                Ok(dir) => git_trust::init(dir.join("git-trusted.json")),
                Err(e) => eprintln!("app_config_dir failed: {e}"),
            }
            #[cfg(target_os = "macos")]
            app.set_menu(menu_with_quit(app.handle())?)?;
            Ok(())
        })
        .on_menu_event(|app, event| {
            if event.id() == "quit" && !start_quit(app) {
                app.exit(0);
            }
        })
        .invoke_handler(tauri::generate_handler![
            // git
            git::git_available,
            git::git_is_repo,
            git_trust::git_trusted,
            git_trust::git_trust,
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
            vault::export_html,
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
            // embeds
            unfurl::embed_card,
            unfurl::embed_gist,
            unfurl::embed_post,
            unfurl::embed_pdf,
            unfurl::vault_pdf,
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
            crate::quit,
            crate::hold_quit,
        ])
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if start_quit(window.app_handle()) {
                    api.prevent_close();
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("error while running tauri application")
        .run(|app, event| match event {
            // `code` is None for Cmd+Q and the like, Some for `quit` below.
            tauri::RunEvent::ExitRequested {
                api, code: None, ..
            } => {
                if start_quit(app) {
                    api.prevent_exit();
                }
            }
            tauri::RunEvent::Exit => app.state::<Engine>().stop(),
            _ => {}
        });
}

/// The default menu, with Quit (⌘Q) going through `start_quit`: the built-in
/// item calls macOS `terminate:` directly, with no ExitRequested to stop it.
#[cfg(target_os = "macos")]
fn menu_with_quit(app: &tauri::AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    use tauri::menu::{Menu, MenuItem};
    let menu = Menu::default(app)?;
    if let Some(app_menu) = menu.items()?.first().and_then(|m| m.as_submenu().cloned()) {
        if let Some(quit) = app_menu.items()?.last() {
            app_menu.remove(quit)?;
        }
        let label = format!("Quit {}", app.package_info().name);
        app_menu.append(&MenuItem::with_id(
            app,
            "quit",
            label,
            true,
            Some("CmdOrCtrl+Q"),
        )?)?;
    }
    Ok(menu)
}

/// Counts quit requests and which of them the frontend has received.
#[derive(Default)]
struct QuitGate {
    asked: AtomicU64,
    held: AtomicU64,
}

impl QuitGate {
    const fn new() -> Self {
        Self {
            asked: AtomicU64::new(0),
            held: AtomicU64::new(0),
        }
    }
    fn ask(&self) -> u64 {
        self.asked.fetch_add(1, Ordering::SeqCst) + 1
    }
    fn hold(&self) {
        self.held
            .store(self.asked.load(Ordering::SeqCst), Ordering::SeqCst);
    }
    fn unanswered(&self, request: u64) -> bool {
        self.held.load(Ordering::SeqCst) < request
    }
}

static QUIT_GATE: QuitGate = QuitGate::new();

/// A quit request asks the frontend to save the edits the autosave has not
/// written yet (encrypted notes keep no draft); it answers with `hold_quit`,
/// then calls `quit` when it may. A window that does not answer is frozen: the
/// app quits after a few seconds. False when there is no window to save from.
fn start_quit(app: &tauri::AppHandle) -> bool {
    use tauri::Emitter;
    if app.webview_windows().is_empty() {
        return false;
    }
    let request = QUIT_GATE.ask();
    let _ = app.emit("quit-requested", ());
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(3));
        if QUIT_GATE.unanswered(request) {
            app.exit(0);
        }
    });
    true
}

#[tauri::command]
fn hold_quit() {
    QUIT_GATE.hold();
}

/// Called by the frontend once the open notes are saved.
#[tauri::command]
fn quit(app: tauri::AppHandle) {
    app.exit(0);
}

#[cfg(test)]
mod quit_tests {
    use super::QuitGate;

    #[test]
    fn an_unanswered_request_forces_the_exit_and_an_answered_one_does_not() {
        let gate = QuitGate::default();
        let first = gate.ask();
        assert!(gate.unanswered(first));
        gate.hold();
        assert!(!gate.unanswered(first));
        // A later press is a new request: an old answer does not cover it.
        assert!(gate.unanswered(gate.ask()));
    }
}
