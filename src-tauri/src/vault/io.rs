//! Comandi Tauri di I/O file: read, write, create, rename, move, delete.
//!
//! Tutti i comandi che toccano il filesystem verificano che il percorso
//! resti dentro il vault: la webview non è affidabile, può invocare i
//! comandi con parametri arbitrari. I controlli stanno nel comando, non
//! nella funzione interna, perché la funzione è usata anche dai test che
//! operano su path arbitrari.
use std::fs;
use std::path::Path;

use tauri::State;

use crate::crypto::{CryptoState, KeySet};

use super::{
    assert_parent_within, assert_within, note_state, read_note, reject_traversal,
    safe_name, write_atomic, write_note,
};

/// Read a note as text, transparently decrypting it when it is an encrypted
/// note and the vault is unlocked.
#[tauri::command]
pub fn read_file(
    root: String,
    path: String,
    state: State<'_, CryptoState>,
) -> Result<String, String> {
    assert_within(Path::new(&root), Path::new(&path))?;
    read_file_keyed(&path, &state.keys())
}

pub(crate) fn read_file_keyed(path: &str, keys: &KeySet) -> Result<String, String> {
    reject_traversal(path)?;
    let bytes = fs::read(path).map_err(|e| e.to_string())?;
    if crate::crypto::is_encrypted(&bytes) {
        // Il vault bloccato ha un messaggio suo: dire «sblocca il vault» è più
        // utile dell'errore generico che darebbe `decrypt_any` su zero chiavi.
        if keys.is_empty() {
            return Err("Nota cifrata: sblocca il vault per aprirla".into());
        }
        return crate::crypto::decrypt_any(keys, &bytes);
    }
    String::from_utf8(bytes).map_err(|e| e.to_string())
}

/// Write a note, preserving its encrypted/plain state. An existing encrypted
/// note is re-encrypted; anything else is written as plain text. That way the
/// debounced autosave keeps working without knowing anything about encryption,
/// and no note is ever downgraded to plaintext by accident.
#[tauri::command]
pub fn write_file(
    root: String,
    path: String,
    content: String,
    state: State<'_, CryptoState>,
) -> Result<(), String> {
    assert_parent_within(Path::new(&root), Path::new(&path))?;
    write_file_keyed(&path, &content, &state.keys())
}

pub(crate) fn write_file_keyed(path: &str, content: &str, keys: &KeySet) -> Result<(), String> {
    reject_traversal(path)?;
    safe_name(Path::new(path).file_name().and_then(|s| s.to_str()).unwrap_or(""))?;
    let p = Path::new(path);
    if let Some(parent) = p.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    write_note(p, content, note_state(p), keys)
}

#[tauri::command]
pub fn create_file(root: String, path: String) -> Result<(), String> {
    assert_parent_within(Path::new(&root), Path::new(&path))?;
    reject_traversal(&path)?;
    safe_name(Path::new(&path).file_name().and_then(|s| s.to_str()).unwrap_or(""))?;
    if Path::new(&path).exists() {
        return Err("Esiste già un file con questo nome".into());
    }
    if let Some(parent) = Path::new(&path).parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    write_atomic(Path::new(&path), b"")
}

#[tauri::command]
pub fn create_folder(root: String, path: String) -> Result<(), String> {
    assert_parent_within(Path::new(&root), Path::new(&path))?;
    reject_traversal(&path)?;
    safe_name(Path::new(&path).file_name().and_then(|s| s.to_str()).unwrap_or(""))?;
    fs::create_dir_all(&path).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn rename_path(root: String, from: String, to: String) -> Result<(), String> {
    let base = Path::new(&root);
    // Prima non si controllava nulla rispetto al vault: `safe_name` guarda solo
    // l'ultimo segmento, quindi un `from` o un `to` fuori dal vault passavano.
    assert_within(base, Path::new(&from))?;
    assert_parent_within(base, Path::new(&to))?;
    safe_name(Path::new(&to).file_name().and_then(|s| s.to_str()).unwrap_or(""))?;
    if Path::new(&to).exists() {
        return Err("Esiste già un elemento con questo nome".into());
    }
    fs::rename(&from, &to).map_err(|e| e.to_string())
}

/// Move a file or folder into the vault's `.trash` (soft delete) instead of
/// removing it permanently. `root` is the vault path.
#[tauri::command]
pub fn delete_path(root: String, path: String) -> Result<(), String> {
    let p = Path::new(&path);
    assert_within(Path::new(&root), p)?;
    let trash = Path::new(&root).join(".trash");
    fs::create_dir_all(&trash).map_err(|e| e.to_string())?;

    let name = p.file_name().ok_or("Nome non valido")?.to_string_lossy().to_string();
    // Avoid clobbering an existing trashed item with the same name.
    let mut dest = trash.join(&name);
    let mut n = 1;
    while dest.exists() {
        dest = trash.join(format!("{n}_{name}"));
        n += 1;
    }
    fs::rename(p, &dest).map_err(|e| e.to_string())
}

/// Save a pasted/dropped image (base64-encoded bytes) into the vault next to
/// the note that received the paste. Returns the relative filename to embed.
#[tauri::command]
pub fn save_pasted_image(root: String, dir: String, ext: String, data_base64: String) -> Result<String, String> {
    use base64::Engine;
    let ext = if ext.is_empty() { "png".to_string() } else { ext };
    safe_name(&format!("x.{ext}"))?;
    assert_within(Path::new(&root), Path::new(&dir))?;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data_base64)
        .map_err(|e| e.to_string())?;
    let ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|e| e.to_string())?
        .as_millis();
    let name = format!("pasted-{ts}.{ext}");
    let dest = Path::new(&dir).join(&name);
    write_atomic(&dest, &bytes)?;
    Ok(name)
}

/// Rename a Markdown note and rewrite every `[[old]]` / `![[old]]` reference
/// (with optional `|alias`, `#heading`) across the vault to the new name.
/// Returns the new full path.
#[tauri::command]
pub fn rename_note(
    root: String,
    from: String,
    new_name: String,
    state: State<'_, CryptoState>,
) -> Result<String, String> {
    rename_note_keyed(&root, &from, &new_name, &state.keys())
}

pub(crate) fn rename_note_keyed(
    root: &str,
    from: &str,
    new_name: &str,
    keys: &KeySet,
) -> Result<String, String> {
    safe_name(new_name.trim_end_matches(".md"))?;
    let from_path = Path::new(&from);
    let old_stem = from_path
        .file_stem()
        .and_then(|s| s.to_str())
        .ok_or("Nome del file non valido")?
        .to_string();
    let new_stem = new_name.trim_end_matches(".md").to_string();
    let parent = from_path.parent().ok_or("La nota non ha una cartella superiore")?;
    let to_path = parent.join(format!("{new_stem}.md"));
    if to_path.exists() {
        return Err("Esiste già un elemento con questo nome".into());
    }
    fs::rename(from_path, &to_path).map_err(|e| e.to_string())?;

    // Rewrite links: [[old]], [[old|alias]], [[old#heading]] and the ![[..]] embeds.
    let escaped = regex::escape(&old_stem);
    let re = regex::Regex::new(&format!(r"(?i)(!?\[\[){}(\]\]|\||#)", escaped))
        .map_err(|e| e.to_string())?;
    // The link rewrite must go through read_note/write_note: writing the result
    // with a plain fs::write would silently decrypt every encrypted note that
    // happens to link to the renamed one.
    for entry in walkdir::WalkDir::new(root).into_iter().filter_map(|e| e.ok()) {
        let path = entry.path();
        if path.components().any(|c| c.as_os_str().to_string_lossy().starts_with('.')) {
            continue;
        }
        if path.extension().and_then(|e| e.to_str()) != Some("md") {
            continue;
        }
        if let Some((content, state)) = read_note(path, keys) {
            let replaced = re.replace_all(&content, format!("${{1}}{new_stem}${{2}}"));
            if replaced != content {
                let _ = write_note(path, replaced.as_ref(), state, keys);
            }
        }
    }
    Ok(to_path.to_string_lossy().to_string())
}

/// Rename a non-Markdown file (e.g. an image) and update its `![[embed]]`
/// and `](path)` references across the vault. Returns the new path.
#[tauri::command]
pub fn rename_file(
    root: String,
    from: String,
    new_name: String,
    state: State<'_, CryptoState>,
) -> Result<String, String> {
    rename_file_keyed(&root, &from, &new_name, &state.keys())
}

pub(crate) fn rename_file_keyed(
    root: &str,
    from: &str,
    new_name: &str,
    keys: &KeySet,
) -> Result<String, String> {
    safe_name(new_name)?;
    let from_path = Path::new(&from);
    let old_full = from_path.file_name().and_then(|s| s.to_str()).ok_or("Nome non valido")?.to_string();
    let parent = from_path.parent().ok_or("Il file non ha una cartella superiore")?;
    let to_path = parent.join(new_name);
    if to_path.exists() {
        return Err("Esiste già un elemento con questo nome".into());
    }
    fs::rename(from_path, &to_path).map_err(|e| e.to_string())?;

    let esc = regex::escape(&old_full);
    let embed_re = regex::Regex::new(&format!(r"(?i)(!?\[\[){}(\]\]|\|)", esc)).map_err(|e| e.to_string())?;
    let md_re = regex::Regex::new(&format!(r"(?i)(\]\()([^)]*/)?{}(\))", esc)).map_err(|e| e.to_string())?;
    for entry in walkdir::WalkDir::new(root).into_iter().filter_map(|e| e.ok()) {
        let path = entry.path();
        if path.components().any(|c| c.as_os_str().to_string_lossy().starts_with('.')) {
            continue;
        }
        if path.extension().and_then(|e| e.to_str()) != Some("md") {
            continue;
        }
        if let Some((content, state)) = read_note(path, keys) {
            let step1 = embed_re.replace_all(&content, format!("${{1}}{new_name}${{2}}"));
            let step2 = md_re.replace_all(&step1, format!("${{1}}${{2}}{new_name}${{3}}"));
            if step2 != content {
                let _ = write_note(path, step2.as_ref(), state, keys);
            }
        }
    }
    Ok(to_path.to_string_lossy().to_string())
}

/// Move a file/folder to a new parent directory (drag & drop). Returns new path.
/// Both source and destination must resolve inside the vault `root`.
#[tauri::command]
pub fn move_path(root: String, from: String, to_dir: String) -> Result<String, String> {
    let root_path = Path::new(&root);
    let from_path = Path::new(&from);
    assert_within(root_path, from_path)?;
    assert_within(root_path, Path::new(&to_dir))?;
    let name = from_path.file_name().ok_or("Nome non valido")?;
    let dest = Path::new(&to_dir).join(name);
    if dest == from_path {
        return Ok(from.clone());
    }
    if dest.exists() {
        return Err("Nella cartella esiste già un elemento con questo nome".into());
    }
    fs::rename(from_path, &dest).map_err(|e| e.to_string())?;
    Ok(dest.to_string_lossy().to_string())
}
