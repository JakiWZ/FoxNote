//! Comandi Tauri di scansione: albero del vault, ricerca full-text, tag,
//! menzioni non collegate, elenco delle note cifrate. Sono il collo di
//! bottiglia noto (cfr. benches/vault.rs e MODELLO-DI-MINACCIA.md): ogni
//! scansione rilegge tutto il vault, ora anche decifrando.
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::Serialize;
use tauri::State;
use walkdir::WalkDir;

use crate::crypto::{self, CryptoState, KeySet};

use super::{read_note, FileNode};

/// The vault folder currently allowed on the asset protocol. Tracked so the
/// previous vault's directory can be revoked when switching: without this, the
/// scope would accumulate and a note in vault B could resolve
/// `http://asset.localhost/<path inside vault A>` URLs (bug fix).
static CURRENT_ASSET_VAULT: Mutex<Option<PathBuf>> = Mutex::new(None);

/// Un risultato di ricerca: path, numero di riga e snippet (max 200 char).
#[derive(Serialize)]
pub struct SearchHit {
    pub path: String,
    pub name: String,
    pub line: usize,
    pub text: String,
}

fn build_tree(dir: &Path) -> Vec<FileNode> {
    let mut entries: Vec<_> = match fs::read_dir(dir) {
        Ok(rd) => rd.filter_map(|e| e.ok()).collect(),
        Err(_) => return vec![],
    };
    // Folders first, then files, each alphabetically (case-insensitive).
    entries.sort_by(|a, b| {
        let a_dir = a.path().is_dir();
        let b_dir = b.path().is_dir();
        b_dir
            .cmp(&a_dir)
            .then_with(|| a.file_name().to_string_lossy().to_lowercase().cmp(&b.file_name().to_string_lossy().to_lowercase()))
    });

    let mut nodes = Vec::new();
    for entry in entries {
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        // Skip hidden files/folders (.git, .obsidian, etc.).
        if name.starts_with('.') {
            continue;
        }
        let is_dir = path.is_dir();
        let children = if is_dir { build_tree(&path) } else { vec![] };
        nodes.push(FileNode {
            name,
            path: path.to_string_lossy().to_string(),
            is_dir,
            children,
        });
    }
    nodes
}

/// Grant the asset protocol access to exactly this vault folder.
///
/// The scope starts empty and is widened only to the folder the user picked,
/// never to $HOME or a broad glob: serving arbitrary local paths over a custom
/// protocol is what allowed Obsidian's `app://local/<path>` file-exfiltration
/// bug (fixed in 1.2.8), and the same shape would apply here.
///
/// When switching vaults the previously allowed directory is revoked, so the
/// scope never accumulates across vaults (bug fix: a note in vault B used to
/// be able to resolve asset URLs pointing inside vault A).
#[tauri::command]
pub fn allow_vault_assets(app: tauri::AppHandle, root: String) -> Result<(), String> {
    use tauri::Manager;
    let dir = PathBuf::from(&root);
    if !dir.is_dir() {
        return Err(format!("Non è una cartella: {root}"));
    }
    // Canonicalize so a vault reached through a symlink compares equal to the
    // same vault reached by its real path: otherwise the previous vault's
    // scope is never revoked below, reopening the cross-vault asset leak this
    // function exists to close.
    let dir = dir.canonicalize().unwrap_or(dir);
    let scope = app.asset_protocol_scope();
    if let Ok(mut prev) = CURRENT_ASSET_VAULT.lock() {
        if let Some(old) = prev.take() {
            if old != dir {
                // forbid_directory takes precedence over a prior allow, so the
                // previous vault's files are no longer reachable as assets.
                let _ = scope.forbid_directory(&old, true);
            }
        }
        *prev = Some(dir.clone());
    }
    scope
        .allow_directory(&dir, true)
        .map_err(|e| e.to_string())
}

/// True when the path is an existing directory. Used by the startup picker so a
/// vault on a moved folder or an unplugged drive doesn't open into a broken state.
#[tauri::command]
pub fn dir_exists(path: String) -> bool {
    PathBuf::from(&path).is_dir()
}

#[tauri::command]
pub fn list_dir(path: String) -> Result<Vec<FileNode>, String> {
    let dir = PathBuf::from(&path);
    if !dir.is_dir() {
        return Err(format!("Non è una cartella: {path}"));
    }
    Ok(build_tree(&dir))
}

/// All Markdown files as (name-without-ext, full-path) pairs — used for the
/// graph view and [[wikilink]] resolution.
#[tauri::command]
pub fn list_markdown_files(root: String) -> Result<Vec<(String, String)>, String> {
    let mut files = Vec::new();
    for entry in WalkDir::new(&root).into_iter().filter_map(|e| e.ok()) {
        let path = entry.path();
        if path.components().any(|c| c.as_os_str().to_string_lossy().starts_with('.')) {
            continue;
        }
        if path.extension().and_then(|e| e.to_str()) == Some("md") {
            let stem = path.file_stem().unwrap_or_default().to_string_lossy().to_string();
            files.push((stem, path.to_string_lossy().to_string()));
        }
    }
    Ok(files)
}

/// I percorsi delle note cifrate del vault.
///
/// Un comando solo per tutto l'albero invece di una domanda per nodo: l'albero
/// si ridisegna spesso e una IPC per riga sarebbe uno spreco. Legge i primi
/// byte di ogni nota, non il contenuto, e **non richiede il vault sbloccato**:
/// serve a mostrare il lucchetto, non ad aprire niente.
#[tauri::command]
pub fn list_encrypted_notes(root: String) -> Result<Vec<String>, String> {
    use std::io::Read;
    let mut out = Vec::new();
    for entry in WalkDir::new(&root).into_iter().filter_map(|e| e.ok()) {
        let path = entry.path();
        if path.components().any(|c| c.as_os_str().to_string_lossy().starts_with('.')) {
            continue;
        }
        if path.extension().and_then(|e| e.to_str()) != Some("md") {
            continue;
        }
        let mut head = [0u8; 7];
        if let Ok(mut f) = fs::File::open(path) {
            if f.read_exact(&mut head).is_ok() && crypto::is_encrypted(&head) {
                out.push(path.to_string_lossy().to_string());
            }
        }
    }
    Ok(out)
}

/// Full-text search across every Markdown file in the vault (case-insensitive).
#[tauri::command]
pub fn search_vault(
    root: String,
    query: String,
    state: State<'_, CryptoState>,
) -> Result<Vec<SearchHit>, String> {
    // Encrypted notes are searchable only while the vault is unlocked — that is
    // the cost of encryption, stated as such in the settings screen.
    search_vault_keyed(&root, &query, &state.keys())
}

pub fn search_vault_keyed(
    root: &str,
    query: &str,
    keys: &KeySet,
) -> Result<Vec<SearchHit>, String> {
    let query_lc = query.to_lowercase();
    if query_lc.trim().is_empty() {
        return Ok(vec![]);
    }
    let mut hits = Vec::new();
    for entry in WalkDir::new(root).into_iter().filter_map(|e| e.ok()) {
        let path = entry.path();
        if path.components().any(|c| c.as_os_str().to_string_lossy().starts_with('.')) {
            continue;
        }
        if path.extension().and_then(|e| e.to_str()) != Some("md") {
            continue;
        }
        if let Some((content, _)) = read_note(path, keys) {
            for (i, line) in content.lines().enumerate() {
                if line.to_lowercase().contains(&query_lc) {
                    hits.push(SearchHit {
                        path: path.to_string_lossy().to_string(),
                        name: path.file_name().unwrap_or_default().to_string_lossy().to_string(),
                        line: i + 1,
                        text: line.trim().chars().take(200).collect(),
                    });
                    if hits.len() >= 300 {
                        return Ok(hits);
                    }
                }
            }
        }
    }
    Ok(hits)
}

/// Collect all `#tags` across the vault with their occurrence counts,
/// sorted by frequency then name.
#[tauri::command]
pub fn collect_tags(
    root: String,
    state: State<'_, CryptoState>,
) -> Result<Vec<(String, usize)>, String> {
    collect_tags_keyed(&root, &state.keys())
}

pub fn collect_tags_keyed(
    root: &str,
    keys: &KeySet,
) -> Result<Vec<(String, usize)>, String> {
    use std::collections::HashMap;
    let re = regex::Regex::new(r"(?:^|\s)#([A-Za-z0-9_][\w/-]*)").map_err(|e| e.to_string())?;
    let mut counts: HashMap<String, usize> = HashMap::new();
    for entry in WalkDir::new(root).into_iter().filter_map(|e| e.ok()) {
        let path = entry.path();
        if path.components().any(|c| c.as_os_str().to_string_lossy().starts_with('.')) {
            continue;
        }
        if path.extension().and_then(|e| e.to_str()) != Some("md") {
            continue;
        }
        if let Some((content, _)) = read_note(path, keys) {
            for line in content.lines() {
                // Skip Markdown ATX headings ("# Title").
                if line.trim_start().starts_with("# ") {
                    continue;
                }
                for cap in re.captures_iter(line) {
                    *counts.entry(cap[1].to_string()).or_insert(0) += 1;
                }
            }
        }
    }
    let mut tags: Vec<(String, usize)> = counts.into_iter().collect();
    tags.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    Ok(tags)
}

/// Unlinked mentions: lines that contain the note's name as plain text but not
/// already as a `[[wikilink]]`.
#[tauri::command]
pub fn unlinked_mentions(
    root: String,
    name: String,
    exclude: String,
    state: State<'_, CryptoState>,
) -> Result<Vec<SearchHit>, String> {
    unlinked_mentions_keyed(&root, &name, &exclude, &state.keys())
}

fn unlinked_mentions_keyed(
    root: &str,
    name: &str,
    exclude: &str,
    keys: &KeySet,
) -> Result<Vec<SearchHit>, String> {
    let word_re = regex::Regex::new(&format!(r"(?i)\b{}\b", regex::escape(name))).map_err(|e| e.to_string())?;
    let link_re = regex::Regex::new(&format!(r"(?i)\[\[[^\]]*{}[^\]]*\]\]", regex::escape(name))).map_err(|e| e.to_string())?;
    let mut hits = Vec::new();
    for entry in WalkDir::new(root).into_iter().filter_map(|e| e.ok()) {
        let path = entry.path();
        if path.to_string_lossy() == exclude { continue; }
        if path.components().any(|c| c.as_os_str().to_string_lossy().starts_with('.')) { continue; }
        if path.extension().and_then(|e| e.to_str()) != Some("md") { continue; }
        if let Some((content, _)) = read_note(path, keys) {
            for (i, line) in content.lines().enumerate() {
                if word_re.is_match(line) && !link_re.is_match(line) {
                    hits.push(SearchHit {
                        path: path.to_string_lossy().to_string(),
                        name: path.file_name().unwrap_or_default().to_string_lossy().to_string(),
                        line: i + 1,
                        text: line.trim().chars().take(200).collect(),
                    });
                }
            }
        }
    }
    Ok(hits)
}
