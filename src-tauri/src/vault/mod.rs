// Vault = a folder of Markdown files on disk. These commands are the only way
// the frontend touches the filesystem, keeping the web layer sandboxed.
use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;
use walkdir::WalkDir;

use crate::crypto::{self, CryptoState, KeySet};

/// Read a note as text, transparently decrypting it when it is an encrypted
/// note and the vault is unlocked. Returns the text plus whether it was
/// encrypted on disk.
///
/// `None` means "cannot be read as text here": a binary file, or an encrypted
/// note while the vault is locked. The vault-wide scans below simply skip
/// those, which is why search and tags cover encrypted notes only when unlocked.
fn read_note(path: &Path, keys: &KeySet) -> Option<(String, NoteState)> {
    let bytes = fs::read(path).ok()?;
    if crypto::is_encrypted(&bytes) {
        // Le buste di versione sconosciuta non si decifrano: `decrypt_text`
        // fallisce e la nota viene saltata, che è quello che vogliamo.
        return crypto::decrypt_any(keys, &bytes)
            .ok()
            .map(|t| (t, NoteState::Encrypted));
    }
    String::from_utf8(bytes).ok().map(|t| (t, NoteState::Plain))
}

/// Lo stato del file che stiamo per riscrivere.
#[derive(PartialEq, Clone, Copy)]
enum NoteState {
    /// Testo normale, o file non ancora esistente.
    Plain,
    /// Busta cifrata in un formato che sappiamo scrivere.
    Encrypted,
    /// Busta cifrata di una versione che questa build non conosce: scritta da
    /// una FoxNote più recente. Non si tocca, in nessun modo.
    UnknownVersion,
}

fn note_state(path: &Path) -> NoteState {
    match fs::read(path) {
        Ok(b) if crypto::is_supported(&b) => NoteState::Encrypted,
        Ok(b) if crypto::is_encrypted(&b) => NoteState::UnknownVersion,
        _ => NoteState::Plain,
    }
}

/// Write note text back, keeping the file in whatever state it was in.
///
/// This is the guard that matters: a note that is encrypted on disk must never
/// silently turn back into plain text just because something rewrote its
/// wikilinks or autosaved it.
///
/// E una busta di versione sconosciuta non va riscritta **affatto** — nemmeno
/// ricifrandola nel formato che conosciamo, perché il contenuto originale
/// andrebbe perso lo stesso. Meglio rifiutare il salvataggio e dirlo.
fn write_note(path: &Path, text: &str, state: NoteState, keys: &KeySet) -> Result<(), String> {
    match state {
        NoteState::UnknownVersion => Err("Questa nota è stata scritta da una versione più \
             recente di FoxNote: aggiorna l'app invece di sovrascriverla."
            .into()),
        NoteState::Encrypted => {
            // La prima è l'attiva: si cifra sempre con quella.
            let key = keys
                .first()
                .ok_or("Il vault è bloccato: la nota cifrata non può essere salvata")?;
            let sealed = crypto::encrypt_text(key, text)?;
            write_atomic(path, &sealed)
        }
        NoteState::Plain => write_atomic(path, text.as_bytes()),
    }
}

/// Il temporaneo che affianca `path` durante la scrittura.
///
/// **Deve cominciare per punto**: `build_tree` e tutte le scansioni WalkDir
/// saltano i nomi col punto, quindi un temporaneo sopravvissuto a un crash non
/// compare nell'albero, nella ricerca, nei tag né nel grafo.
fn tmp_path(path: &Path) -> Result<PathBuf, String> {
    let parent = path.parent().ok_or("Percorso senza cartella superiore")?;
    let name = path
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or("Nome del file non valido")?;
    Ok(parent.join(format!(".{name}.foxnote-tmp")))
}

/// Scrive `bytes` in `path` senza mai lasciare il file a metà.
///
/// Un `fs::write` diretto tronca il file e poi lo riempie: se il processo muore
/// o il disco si riempie nel mezzo, resta una nota mozza. Su una nota in chiaro
/// è un fastidio recuperabile a occhio; su una nota cifrata il troncamento è
/// definitivo, perché il tag non torna più e non c'è niente da leggere.
///
/// Qui si scrive su un temporaneo, lo si forza su disco con `sync_all` e solo
/// allora lo si sposta al suo posto: `rename` sullo stesso filesystem è atomico,
/// quindi la nota o è quella vecchia o è quella nuova, mai una via di mezzo.
pub(crate) fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    use std::io::Write;

    let tmp = tmp_path(path)?;

    let write = || -> std::io::Result<()> {
        let mut f = fs::File::create(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
        Ok(())
    };
    if let Err(e) = write() {
        let _ = fs::remove_file(&tmp);
        return Err(e.to_string());
    }
    fs::rename(&tmp, path).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        e.to_string()
    })
}

// Accessi riservati ai test di proprietà in `fuzz.rs`: le funzioni sotto sono
// private di proposito, ma sono anche il punto in cui entra input non fidato,
// quindi vanno messe alla prova.
#[cfg(test)]
pub(crate) fn safe_name_for_test(s: &str) -> Result<(), String> {
    safe_name(s)
}
#[cfg(test)]
pub(crate) fn reject_traversal_for_test(s: &str) -> Result<(), String> {
    reject_traversal(s)
}
#[cfg(test)]
pub(crate) fn tmp_path_for_test(s: &str) -> Result<PathBuf, String> {
    tmp_path(Path::new(s))
}

#[derive(Serialize)]
pub struct FileNode {
    name: String,
    path: String,
    is_dir: bool,
    children: Vec<FileNode>,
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
#[tauri::command]
pub fn allow_vault_assets(app: tauri::AppHandle, root: String) -> Result<(), String> {
    use tauri::Manager;
    let dir = PathBuf::from(&root);
    if !dir.is_dir() {
        return Err(format!("Non è una cartella: {root}"));
    }
    app.asset_protocol_scope()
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

/// Read a note. Encryption is handled here rather than in the frontend, so the
/// rest of the app never has to know a note is encrypted: the file keeps its
/// `.md` name and this returns its plain text.
#[tauri::command]
pub fn read_file(
    root: String,
    path: String,
    state: tauri::State<'_, CryptoState>,
) -> Result<String, String> {
    assert_within(Path::new(&root), Path::new(&path))?;
    read_file_keyed(&path, &state.keys())
}

fn read_file_keyed(path: &str, keys: &KeySet) -> Result<String, String> {
    reject_traversal(path)?;
    let bytes = fs::read(path).map_err(|e| e.to_string())?;
    if crypto::is_encrypted(&bytes) {
        // Il vault bloccato ha un messaggio suo: dire «sblocca il vault» è più
        // utile dell'errore generico che darebbe `decrypt_any` su zero chiavi.
        if keys.is_empty() {
            return Err("Nota cifrata: sblocca il vault per aprirla".into());
        }
        return crypto::decrypt_any(keys, &bytes);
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
    state: tauri::State<'_, CryptoState>,
) -> Result<(), String> {
    assert_parent_within(Path::new(&root), Path::new(&path))?;
    write_file_keyed(&path, &content, &state.keys())
}

fn write_file_keyed(path: &str, content: &str, keys: &KeySet) -> Result<(), String> {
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

#[derive(Serialize)]
pub struct SearchHit {
    path: String,
    name: String,
    line: usize,
    text: String,
}

/// Full-text search across every Markdown file in the vault (case-insensitive).
#[tauri::command]
pub fn search_vault(
    root: String,
    query: String,
    state: tauri::State<'_, CryptoState>,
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
    state: tauri::State<'_, CryptoState>,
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

/// Rename a Markdown note and rewrite every `[[old]]` / `![[old]]` reference
/// (with optional `|alias`, `#heading`) across the vault to the new name.
/// Returns the new full path.
#[tauri::command]
pub fn rename_note(
    root: String,
    from: String,
    new_name: String,
    state: tauri::State<'_, CryptoState>,
) -> Result<String, String> {
    rename_note_keyed(&root, &from, &new_name, &state.keys())
}

fn rename_note_keyed(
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
    for entry in WalkDir::new(root).into_iter().filter_map(|e| e.ok()) {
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
    state: tauri::State<'_, CryptoState>,
) -> Result<String, String> {
    rename_file_keyed(&root, &from, &new_name, &state.keys())
}

fn rename_file_keyed(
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
    for entry in WalkDir::new(root).into_iter().filter_map(|e| e.ok()) {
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

/// Reject names that could escape their intended directory.
/// Reject any path with a `..` component. `safe_name` only inspects the final
/// segment, so a path like "<vault>/../fuori.md" slipped through and created a
/// file outside the vault; the write commands below use this as well.
fn reject_traversal(path: &str) -> Result<(), String> {
    if Path::new(path)
        .components()
        .any(|c| matches!(c, std::path::Component::ParentDir))
    {
        return Err("Percorso non valido".into());
    }
    Ok(())
}

fn safe_name(name: &str) -> Result<(), String> {
    if name.is_empty() || name.contains('/') || name.contains('\\') || name.contains("..") {
        return Err("Nome non valido".into());
    }
    Ok(())
}

/// Verify that `child` resolves inside `base` (defends against traversal).
pub(crate) fn assert_within(base: &Path, child: &Path) -> Result<(), String> {
    let base = base.canonicalize().map_err(|e| e.to_string())?;
    let child = child.canonicalize().map_err(|e| e.to_string())?;
    if child.starts_with(&base) {
        Ok(())
    } else {
        Err("Percorso fuori dal vault".into())
    }
}

/// Come `assert_within`, ma per un file che **non esiste ancora**.
///
/// `canonicalize` richiede che il percorso esista, quindi su una nota da creare
/// non si può usare: si risolve la cartella che la conterrà, che esiste, e si
/// verifica quella. Il nome finale passa comunque da `safe_name`.
fn assert_parent_within(base: &Path, child: &Path) -> Result<(), String> {
    reject_traversal(&child.to_string_lossy())?;
    let parent = child.parent().ok_or("Percorso senza cartella superiore")?;
    // Se nemmeno la cartella esiste, la si risolve risalendo fino alla prima
    // che esiste: serve a impedire percorsi che escono dal vault passando per
    // cartelle non ancora create.
    let mut esistente = parent;
    while !esistente.exists() {
        esistente = match esistente.parent() {
            Some(p) => p,
            None => return Err("Percorso fuori dal vault".into()),
        };
    }
    assert_within(base, esistente)
}

#[derive(Serialize)]
pub struct TrashEntry {
    name: String,
    is_dir: bool,
}

#[tauri::command]
pub fn list_trash(root: String) -> Result<Vec<TrashEntry>, String> {
    let trash = Path::new(&root).join(".trash");
    if !trash.is_dir() {
        return Ok(vec![]);
    }
    let mut items = Vec::new();
    for entry in fs::read_dir(&trash).map_err(|e| e.to_string())?.filter_map(|e| e.ok()) {
        items.push(TrashEntry {
            name: entry.file_name().to_string_lossy().to_string(),
            is_dir: entry.path().is_dir(),
        });
    }
    items.sort_by_key(|a| a.name.to_lowercase());
    Ok(items)
}

/// Restore a trashed item back to the vault root.
#[tauri::command]
pub fn restore_trash(root: String, name: String) -> Result<(), String> {
    safe_name(&name)?;
    let trash = Path::new(&root).join(".trash");
    let src = trash.join(&name);
    assert_within(&trash, &src)?;
    // Strip the "N_" collision prefix added on delete, if present.
    let restored_name = name.split_once('_').map(|x| x.1).filter(|_| name.chars().next().is_some_and(|c| c.is_ascii_digit())).unwrap_or(&name);
    safe_name(restored_name)?;
    let dest = Path::new(&root).join(restored_name);
    if dest.exists() {
        return Err("Esiste già un elemento con questo nome nel vault".into());
    }
    fs::rename(src, dest).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn delete_trash_item(root: String, name: String) -> Result<(), String> {
    safe_name(&name)?;
    let trash = Path::new(&root).join(".trash");
    let p = trash.join(&name);
    assert_within(&trash, &p)?;
    if p.is_dir() {
        fs::remove_dir_all(p).map_err(|e| e.to_string())
    } else {
        fs::remove_file(p).map_err(|e| e.to_string())
    }
}

#[tauri::command]
pub fn empty_trash(root: String) -> Result<(), String> {
    let trash = Path::new(&root).join(".trash");
    if trash.is_dir() {
        fs::remove_dir_all(&trash).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Unlinked mentions: lines that contain the note's name as plain text but not
/// already as a `[[wikilink]]`.
#[tauri::command]
pub fn unlinked_mentions(
    root: String,
    name: String,
    exclude: String,
    state: tauri::State<'_, CryptoState>,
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

/// Tutte le note markdown sotto `dir`, ricorsivamente, saltando i nomi nascosti.
/// Condivisa con `crypto.rs` per le operazioni su un'intera cartella.
pub(crate) fn notes_under(dir: &str) -> Vec<PathBuf> {
    WalkDir::new(dir)
        .into_iter()
        .filter_map(|e| e.ok())
        .map(|e| e.path().to_path_buf())
        .filter(|p| {
            !p.components().any(|c| c.as_os_str().to_string_lossy().starts_with('.'))
                && p.extension().and_then(|e| e.to_str()) == Some("md")
        })
        .collect()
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

#[cfg(test)]
mod tests;
