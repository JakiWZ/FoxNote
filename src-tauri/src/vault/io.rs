//! Comandi Tauri di I/O file: read, write, create, rename, move, delete.
//!
//! Tutti i comandi che toccano il filesystem verificano che il percorso
//! resti dentro il vault: la webview non è affidabile, può invocare i
//! comandi con parametri arbitrari. I controlli stanno nel comando, non
//! nella funzione interna, perché la funzione è usata anche dai test che
//! operano su path arbitrari.
use std::fs;
use std::path::{Path, PathBuf};

use tauri::State;

use crate::crypto::{CryptoState, KeySet};

use super::{
    assert_parent_within, assert_within, note_state, read_note, reject_traversal, safe_name,
    write_atomic, write_note, RenameResult,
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
    expected: Option<Vec<String>>,
    state: State<'_, CryptoState>,
) -> Result<(), String> {
    assert_parent_within(Path::new(&root), Path::new(&path))?;
    write_file_expecting(&path, &content, expected.as_deref(), &state.keys())
}

/// `expected` lists the texts the caller knows the note may hold: any other was
/// written by another program and is not replaced. Checked here, just before the
/// write, to leave that program as little time as possible.
pub(crate) fn write_file_expecting(
    path: &str,
    content: &str,
    expected: Option<&[String]>,
    keys: &KeySet,
) -> Result<(), String> {
    if let Some(expected) = expected {
        // Missing or unreadable: the write itself reports what is wrong.
        if let Ok(disk) = read_file_keyed(path, keys) {
            // The frontend reads without the BOM, so it compares without it too.
            let disk = disk.strip_prefix('\u{feff}').unwrap_or(&disk);
            if disk != content && !expected.iter().any(|e| e == disk) {
                return Err("il file è stato modificato da un altro programma".into());
            }
        }
    }
    write_file_keyed(path, content, keys)
}

pub(crate) fn write_file_keyed(path: &str, content: &str, keys: &KeySet) -> Result<(), String> {
    reject_traversal(path)?;
    safe_name(
        Path::new(path)
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or(""),
    )?;
    let p = Path::new(path);
    if let Some(parent) = p.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    write_note(p, content, note_state(p)?, keys)?;
    crate::watcher::note_own_write(p);
    Ok(())
}

/// Write an exported note where the user chose in the save dialog, usually
/// outside the vault. Only `.html`/`.htm` names are accepted: the path comes
/// from the webview, so it must not be able to overwrite any other file.
#[tauri::command]
pub fn export_html(dest: String, html: String) -> Result<(), String> {
    let p = Path::new(&dest);
    let is_html = p
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("html") || e.eq_ignore_ascii_case("htm"));
    if !p.is_absolute() || !is_html {
        return Err("Si può esportare solo in un file .html".into());
    }
    let html = match super::scan::current_asset_vault() {
        Some(root) => inline_vault_images(&html, &root),
        None => html,
    };
    write_atomic(p, html.as_bytes())
}

/// Vault images point at `vault://`, which exists only inside the app: the
/// export carries them as `data:` URLs. Only what `vault_image` serves is
/// inlined (images inside `root`); any other `src` is left as it was.
pub(crate) fn inline_vault_images(html: &str, root: &Path) -> String {
    use base64::Engine;
    use std::sync::LazyLock;
    static SRC: LazyLock<regex::Regex> = LazyLock::new(|| {
        regex::Regex::new(r#"src="(?:vault://localhost|http://vault\.localhost)(/[^"]*)""#).unwrap()
    });
    SRC.replace_all(html, |c: &regex::Captures| {
        match super::scan::vault_image(root, &c[1]) {
            Ok((mime, bytes)) => format!(
                r#"src="data:{mime};base64,{}""#,
                base64::engine::general_purpose::STANDARD.encode(bytes)
            ),
            Err(_) => c[0].to_string(),
        }
    })
    .into_owned()
}

#[tauri::command]
pub fn create_file(root: String, path: String) -> Result<(), String> {
    assert_parent_within(Path::new(&root), Path::new(&path))?;
    reject_traversal(&path)?;
    safe_name(
        Path::new(&path)
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or(""),
    )?;
    // symlink_metadata, not exists(): a broken link is still an entry to keep.
    if fs::symlink_metadata(&path).is_ok() {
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
    safe_name(
        Path::new(&path)
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or(""),
    )?;
    fs::create_dir_all(&path).map_err(|e| e.to_string())
}

/// `to` holds something other than `from`. On a disk that ignores case (macOS,
/// Windows) "Alfa.md" "exists" when the note is "alfa.md": that is the same
/// entry, and renaming it to change only the case must be allowed.
fn taken(from: &Path, to: &Path) -> bool {
    match (fs::symlink_metadata(from), fs::symlink_metadata(to)) {
        (_, Err(_)) => false,
        (Ok(a), Ok(b)) => !same_entry(from, &a, to, &b),
        (Err(_), Ok(_)) => true,
    }
}

#[cfg(unix)]
fn same_entry(_: &Path, a: &fs::Metadata, _: &Path, b: &fs::Metadata) -> bool {
    use std::os::unix::fs::MetadataExt;
    a.dev() == b.dev() && a.ino() == b.ino()
}

// shortcut: Windows has no stable file id in std; its disks ignore case, so
// two paths that differ only in case (or in `/` and `\`) are the same entry.
#[cfg(not(unix))]
fn same_entry(from: &Path, _: &fs::Metadata, to: &Path, _: &fs::Metadata) -> bool {
    super::path_str(from).to_lowercase() == super::path_str(to).to_lowercase()
}

/// Rename a file or folder. For a folder, also rewrites any Markdown link
/// (`](old/rel/path/...)`) that pointed at something inside it, the same way
/// `rename_file` does for a single file. `[[wikilink]]`s are unaffected —
/// they resolve by note name, not by path — but plain relative links to
/// assets (images, attachments) inside a renamed folder used to silently
/// break, since this command only ever touched the filesystem (bug fix).
#[tauri::command]
pub fn rename_path(
    root: String,
    from: String,
    to: String,
    state: State<'_, CryptoState>,
) -> Result<RenameResult, String> {
    rename_path_keyed(&root, &from, &to, &state.keys())
}

pub(crate) fn rename_path_keyed(
    root: &str,
    from: &str,
    to: &str,
    keys: &KeySet,
) -> Result<RenameResult, String> {
    let base = Path::new(root);
    // Prima non si controllava nulla rispetto al vault: `safe_name` guarda solo
    // l'ultimo segmento, quindi un `from` o un `to` fuori dal vault passavano.
    assert_within(base, Path::new(from))?;
    assert_parent_within(base, Path::new(to))?;
    safe_name(
        Path::new(to)
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or(""),
    )?;
    if taken(Path::new(from), Path::new(to)) {
        return Err("Esiste già un elemento con questo nome".into());
    }
    let was_dir = Path::new(from).is_dir();
    fs::rename(from, to).map_err(|e| e.to_string())?;
    super::index::mark(Path::new(from));
    super::index::mark(Path::new(to));

    if !was_dir {
        return Ok(RenameResult {
            path: to.to_string(),
            unresolved_links: vec![],
            skipped_locked_notes: 0,
        });
    }

    let (unresolved_links, skipped_locked_notes) =
        rewrite_path_links(base, Path::new(from), Path::new(to), true, keys)?;
    Ok(RenameResult {
        path: to.to_string(),
        unresolved_links,
        skipped_locked_notes,
    })
}

fn relative_to_root(root: &Path, p: &Path) -> String {
    p.strip_prefix(root)
        .unwrap_or(p)
        .to_string_lossy()
        .replace('\\', "/")
}

/// `link`, written in a note of folder `dir`, with the step that reaches `from`
/// renamed; None when it does not go there. A folder is only a step on the way.
fn relink(link: &str, dir: &Path, from: &Path, new_name: &str, is_dir: bool) -> Option<String> {
    let steps = |p: &Path| -> Vec<String> {
        let p = super::path_str(p).to_lowercase();
        p.split('/')
            .filter(|s| !s.is_empty())
            .map(String::from)
            .collect()
    };
    let (mut at, from) = (steps(dir), steps(from));
    let mut parts: Vec<&str> = link.split('/').collect();
    for i in 0..parts.len() {
        match parts[i] {
            "" if i == 0 => return None, // from the root of the disk
            "" | "." => {}
            ".." => {
                at.pop();
            }
            step => {
                at.push(step.to_lowercase());
                if at == from && (i + 1 < parts.len()) == is_dir {
                    parts[i] = new_name;
                    return Some(parts.join("/"));
                }
            }
        }
    }
    None
}

/// After `from` became `to` (a file, or a folder of files), rewrites the links
/// that reached it: `](path)` from the note's folder, or from the vault's root
/// when nothing is there, and `[[path]]` from the root. Another file with the
/// same name keeps its links. A note that can't be checked (encrypted, vault
/// locked) is counted, not silently skipped.
fn rewrite_path_links(
    root: &Path,
    from: &Path,
    to: &Path,
    is_dir: bool,
    keys: &KeySet,
) -> Result<(Vec<String>, usize), String> {
    let re =
        regex::Regex::new(r"(\]\()([^)\n]+)|(\[\[)([^\[\]|#\n]+)").map_err(|e| e.to_string())?;
    let name = |p: &Path| p.file_name().map(|n| n.to_string_lossy().to_string());
    let (old_name, new_name) = (
        name(from).ok_or("Nome non valido")?,
        name(to).ok_or("Nome non valido")?,
    );
    // `[[foto.png]]` shows the file at the root; elsewhere, the only one with that name.
    let bare = !is_dir
        && (from.parent() == Some(root)
            || !super::visible_files(root).any(|p| {
                p != to && name(&p).is_some_and(|n| n.to_lowercase() == old_name.to_lowercase())
            }));
    let mut unresolved_links = Vec::new();
    let mut skipped_locked_notes = 0usize;
    for path in super::notes_under(root) {
        let path = path.as_path();
        let dir = path.parent().unwrap_or(root);
        // A note inside the renamed folder wrote its links from the old one.
        let old_dir = match dir.strip_prefix(to) {
            Ok(rest) if is_dir => from.join(rest),
            _ => dir.to_path_buf(),
        };
        match read_note(path, keys) {
            Some((content, state)) => {
                let replaced = re.replace_all(&content, |c: &regex::Captures| {
                    let relink = |link, dir| relink(link, dir, from, &new_name, is_dir);
                    let new = if let Some(link) = c.get(2).map(|m| m.as_str()) {
                        relink(link, &old_dir).or_else(|| {
                            (!dir.join(link).exists())
                                .then(|| relink(link, root))
                                .flatten()
                        })
                    } else if bare && c[4].to_lowercase() == old_name.to_lowercase() {
                        Some(new_name.clone())
                    } else {
                        relink(&c[4], root)
                    };
                    match new {
                        Some(new) => {
                            format!("{}{new}", c.get(1).or(c.get(3)).map_or("", |m| m.as_str()))
                        }
                        None => c[0].to_string(),
                    }
                });
                if replaced != content && write_note(path, replaced.as_ref(), state, keys).is_err()
                {
                    unresolved_links.push(super::path_str(path));
                }
            }
            None => {
                if fs::read(path)
                    .map(|b| crate::crypto::is_encrypted(&b))
                    .unwrap_or(false)
                {
                    skipped_locked_notes += 1;
                }
            }
        }
    }
    Ok((unresolved_links, skipped_locked_notes))
}

/// Move a file or folder into the vault's `.trash` (soft delete) instead of
/// removing it permanently. `root` is the vault path.
#[tauri::command]
pub fn delete_path(root: String, path: String) -> Result<(), String> {
    let p = Path::new(&path);
    assert_within(Path::new(&root), p)?;
    let trash = super::trash::trash_dir(&root)?;
    fs::create_dir_all(&trash).map_err(|e| e.to_string())?;

    let name = p
        .file_name()
        .ok_or("Nome non valido")?
        .to_string_lossy()
        .to_string();
    // Avoid clobbering an existing trashed item with the same name by nesting
    // it inside a numbered subfolder instead of mangling the filename with a
    // "N_" prefix: a real file already named e.g. "1_report.md" used to be
    // indistinguishable from one FoxNote had prefixed itself, so restoring it
    // silently dropped the "1_" from its name (bug fix, see trash.rs).
    let mut dest = trash.join(&name);
    let mut n = 1;
    let mut nested = false;
    while fs::symlink_metadata(&dest).is_ok() {
        let folder = trash.join(format!("_dup{n}"));
        // A trashed folder of the user's own can carry that name: leave it whole.
        if folder.exists() && !folder.join(super::TRASH_DUP_SENTINEL).is_file() {
            n += 1;
            continue;
        }
        dest = folder.join(&name);
        nested = true;
        n += 1;
    }
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        if nested {
            // Sentinel marking this as a collision folder FoxNote created,
            // not a user folder that happens to be named "_dupN": list_trash
            // must tell the two apart by this file's presence, not by name,
            // or a real folder called e.g. "_dup1" gets silently unpacked
            // and its structure lost on restore (bug fix).
            fs::write(parent.join(super::TRASH_DUP_SENTINEL), b"").map_err(|e| e.to_string())?;
        }
    }
    fs::rename(p, &dest).map_err(|e| e.to_string())?;
    super::index::mark(p);
    Ok(())
}

/// Save a pasted/dropped image (base64-encoded bytes) into the vault next to
/// the note that received the paste. Returns the relative filename to embed.
#[tauri::command]
pub fn save_pasted_image(
    root: String,
    dir: String,
    ext: String,
    data_base64: String,
) -> Result<String, String> {
    use base64::Engine;
    let ext = if ext.is_empty() {
        "png".to_string()
    } else {
        ext
    };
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
) -> Result<RenameResult, String> {
    assert_within(Path::new(&root), Path::new(&from))?;
    rename_note_keyed(&root, &from, &new_name, &state.keys())
}

/// The note a `[[name]]` written in `from` opens, among those sharing the name:
/// same folder, then shallowest, then alphabetical. Mirrors `resolveNote` in
/// src/hooks/useNoteIndex.ts; keep the two alike.
fn link_target<'a>(
    namesakes: impl Iterator<Item = &'a PathBuf> + Clone,
    from: &Path,
) -> Option<&'a PathBuf> {
    let same_folder = namesakes.clone().find(|c| c.parent() == from.parent());
    same_folder.or_else(|| {
        namesakes.min_by_key(|c| (c.components().count(), super::path_str(c).to_lowercase()))
    })
}

pub(crate) fn rename_note_keyed(
    root: &str,
    from: &str,
    new_name: &str,
    keys: &KeySet,
) -> Result<RenameResult, String> {
    safe_name(new_name.trim_end_matches(".md"))?;
    let from_path = Path::new(&from);
    let old_stem = from_path
        .file_stem()
        .and_then(|s| s.to_str())
        .ok_or("Nome del file non valido")?
        .to_string();
    let new_stem = new_name.trim_end_matches(".md").to_string();
    let parent = from_path
        .parent()
        .ok_or("La nota non ha una cartella superiore")?;
    let to_path = parent.join(format!("{new_stem}.md"));
    if taken(from_path, &to_path) {
        return Err("Esiste già un elemento con questo nome".into());
    }
    // Listed before the rename: afterwards the old name no longer finds this note.
    let namesakes: Vec<PathBuf> = super::notes_under(root)
        .into_iter()
        .filter(|p| {
            p.file_stem()
                .and_then(|s| s.to_str())
                .is_some_and(|s| s.to_lowercase() == old_stem.to_lowercase())
        })
        .collect();
    // By file identity: the caller may spell `from` in another case.
    let meta = fs::symlink_metadata(from_path).map_err(|e| e.to_string())?;
    let renamed = namesakes
        .iter()
        .find(|p| fs::symlink_metadata(p).is_ok_and(|m| same_entry(p, &m, from_path, &meta)))
        .cloned();
    // `[[dirs/name]]` names only the notes whose path in the vault ends that way.
    let target_of = |dirs: &str, linking: &Path| {
        let end = format!("/{dirs}{old_stem}.md").to_lowercase();
        let named = namesakes.iter().filter(|p| {
            format!("/{}", relative_to_root(Path::new(root), p))
                .to_lowercase()
                .ends_with(&end)
        });
        link_target(named, linking)
    };
    fs::rename(from_path, &to_path).map_err(|e| e.to_string())?;
    super::index::mark(from_path);
    super::index::mark(&to_path);

    // Rewrite links: [[old]], [[old|alias]], [[old#heading]], the ![[..]] embeds,
    // each also written with folders before it or `.md` after (kept as typed).
    let escaped = regex::escape(&old_stem);
    let re = regex::Regex::new(&format!(
        r"(?i)(!?\[\[)([^\[\]|#\n]*/)?{escaped}(\.md)?(\]\]|\||#)"
    ))
    .map_err(|e| e.to_string())?;
    // The link rewrite must go through read_note/write_note: writing the result
    // with a plain fs::write would silently decrypt every encrypted note that
    // happens to link to the renamed one.
    let mut unresolved_links = Vec::new();
    let mut skipped_locked_notes = 0usize;
    for path in super::notes_under(root) {
        let path = path.as_path();
        // Its links to itself resolve as they did at the old path.
        let linking = match &renamed {
            Some(renamed) if path == to_path => renamed,
            _ => path,
        };
        match read_note(path, keys) {
            Some((content, state)) => {
                let replaced = re.replace_all(&content, |c: &regex::Captures| {
                    let part = |i| c.get(i).map_or("", |m| m.as_str());
                    if renamed.is_some() && target_of(part(2), linking) != renamed.as_ref() {
                        return c[0].to_string();
                    }
                    format!("{}{}{new_stem}{}{}", part(1), part(2), part(3), part(4))
                });
                if replaced != content {
                    // Bug fix: a failed rewrite used to be discarded with
                    // `let _ =`, so the note kept linking to the old,
                    // now-nonexistent name with no trace of it anywhere.
                    // Collected here and surfaced to the frontend instead.
                    if write_note(path, replaced.as_ref(), state, keys).is_err() {
                        unresolved_links.push(super::path_str(path));
                    }
                }
            }
            // read_note returns None for an encrypted note while the vault is
            // locked: we can't even check whether it links to the renamed
            // note, so it can't be silently treated as "nothing to update".
            None => {
                if fs::read(path)
                    .map(|b| crate::crypto::is_encrypted(&b))
                    .unwrap_or(false)
                {
                    skipped_locked_notes += 1;
                }
            }
        }
    }
    Ok(RenameResult {
        path: super::path_str(&to_path),
        unresolved_links,
        skipped_locked_notes,
    })
}

/// Rename a non-Markdown file (e.g. an image) and update its `![[embed]]`
/// and `](path)` references across the vault. Returns the new path.
#[tauri::command]
pub fn rename_file(
    root: String,
    from: String,
    new_name: String,
    state: State<'_, CryptoState>,
) -> Result<RenameResult, String> {
    assert_within(Path::new(&root), Path::new(&from))?;
    rename_file_keyed(&root, &from, &new_name, &state.keys())
}

pub(crate) fn rename_file_keyed(
    root: &str,
    from: &str,
    new_name: &str,
    keys: &KeySet,
) -> Result<RenameResult, String> {
    safe_name(new_name)?;
    let from_path = Path::new(&from);
    let parent = from_path
        .parent()
        .ok_or("Il file non ha una cartella superiore")?;
    let to_path = parent.join(new_name);
    if taken(from_path, &to_path) {
        return Err("Esiste già un elemento con questo nome".into());
    }
    fs::rename(from_path, &to_path).map_err(|e| e.to_string())?;
    super::index::mark(from_path);
    super::index::mark(&to_path);

    let (unresolved_links, skipped_locked_notes) =
        rewrite_path_links(Path::new(root), from_path, &to_path, false, keys)?;
    Ok(RenameResult {
        path: super::path_str(&to_path),
        unresolved_links,
        skipped_locked_notes,
    })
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
    if fs::symlink_metadata(&dest).is_ok() {
        return Err("Nella cartella esiste già un elemento con questo nome".into());
    }
    fs::rename(from_path, &dest).map_err(|e| e.to_string())?;
    super::index::mark(from_path);
    super::index::mark(&dest);
    Ok(super::path_str(&dest))
}
