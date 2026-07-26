// Vault = a folder of Markdown files on disk. These commands are the only way
// the frontend touches the filesystem, keeping the web layer sandboxed.
use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;
use walkdir::WalkDir;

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
        return Err(format!("Not a directory: {path}"));
    }
    Ok(build_tree(&dir))
}

#[tauri::command]
pub fn read_file(path: String) -> Result<String, String> {
    fs::read_to_string(&path).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn write_file(path: String, content: String) -> Result<(), String> {
    reject_traversal(&path)?;
    safe_name(Path::new(&path).file_name().and_then(|s| s.to_str()).unwrap_or(""))?;
    if let Some(parent) = Path::new(&path).parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(&path, content).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn create_file(path: String) -> Result<(), String> {
    reject_traversal(&path)?;
    safe_name(Path::new(&path).file_name().and_then(|s| s.to_str()).unwrap_or(""))?;
    if Path::new(&path).exists() {
        return Err("File already exists".into());
    }
    if let Some(parent) = Path::new(&path).parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(&path, "").map_err(|e| e.to_string())
}

#[tauri::command]
pub fn create_folder(path: String) -> Result<(), String> {
    reject_traversal(&path)?;
    safe_name(Path::new(&path).file_name().and_then(|s| s.to_str()).unwrap_or(""))?;
    fs::create_dir_all(&path).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn rename_path(from: String, to: String) -> Result<(), String> {
    safe_name(Path::new(&to).file_name().and_then(|s| s.to_str()).unwrap_or(""))?;
    if Path::new(&to).exists() {
        return Err("Target already exists".into());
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

    let name = p.file_name().ok_or("Invalid name")?.to_string_lossy().to_string();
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
    fs::write(&dest, bytes).map_err(|e| e.to_string())?;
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
pub fn search_vault(root: String, query: String) -> Result<Vec<SearchHit>, String> {
    let query_lc = query.to_lowercase();
    if query_lc.trim().is_empty() {
        return Ok(vec![]);
    }
    let mut hits = Vec::new();
    for entry in WalkDir::new(&root).into_iter().filter_map(|e| e.ok()) {
        let path = entry.path();
        if path.components().any(|c| c.as_os_str().to_string_lossy().starts_with('.')) {
            continue;
        }
        if path.extension().and_then(|e| e.to_str()) != Some("md") {
            continue;
        }
        if let Ok(content) = fs::read_to_string(path) {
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
pub fn collect_tags(root: String) -> Result<Vec<(String, usize)>, String> {
    use std::collections::HashMap;
    let re = regex::Regex::new(r"(?:^|\s)#([A-Za-z0-9_][\w/-]*)").map_err(|e| e.to_string())?;
    let mut counts: HashMap<String, usize> = HashMap::new();
    for entry in WalkDir::new(&root).into_iter().filter_map(|e| e.ok()) {
        let path = entry.path();
        if path.components().any(|c| c.as_os_str().to_string_lossy().starts_with('.')) {
            continue;
        }
        if path.extension().and_then(|e| e.to_str()) != Some("md") {
            continue;
        }
        if let Ok(content) = fs::read_to_string(path) {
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
pub fn rename_note(root: String, from: String, new_name: String) -> Result<String, String> {
    safe_name(new_name.trim_end_matches(".md"))?;
    let from_path = Path::new(&from);
    let old_stem = from_path
        .file_stem()
        .and_then(|s| s.to_str())
        .ok_or("Invalid file name")?
        .to_string();
    let new_stem = new_name.trim_end_matches(".md").to_string();
    let parent = from_path.parent().ok_or("No parent directory")?;
    let to_path = parent.join(format!("{new_stem}.md"));
    if to_path.exists() {
        return Err("Target already exists".into());
    }
    fs::rename(from_path, &to_path).map_err(|e| e.to_string())?;

    // Rewrite links: [[old]], [[old|alias]], [[old#heading]] and the ![[..]] embeds.
    let escaped = regex::escape(&old_stem);
    let re = regex::Regex::new(&format!(r"(?i)(!?\[\[){}(\]\]|\||#)", escaped))
        .map_err(|e| e.to_string())?;
    for entry in WalkDir::new(&root).into_iter().filter_map(|e| e.ok()) {
        let path = entry.path();
        if path.components().any(|c| c.as_os_str().to_string_lossy().starts_with('.')) {
            continue;
        }
        if path.extension().and_then(|e| e.to_str()) != Some("md") {
            continue;
        }
        if let Ok(content) = fs::read_to_string(path) {
            let replaced = re.replace_all(&content, format!("${{1}}{new_stem}${{2}}"));
            if replaced != content {
                let _ = fs::write(path, replaced.as_ref());
            }
        }
    }
    Ok(to_path.to_string_lossy().to_string())
}

/// Rename a non-Markdown file (e.g. an image) and update its `![[embed]]`
/// and `](path)` references across the vault. Returns the new path.
#[tauri::command]
pub fn rename_file(root: String, from: String, new_name: String) -> Result<String, String> {
    safe_name(&new_name)?;
    let from_path = Path::new(&from);
    let old_full = from_path.file_name().and_then(|s| s.to_str()).ok_or("Invalid name")?.to_string();
    let parent = from_path.parent().ok_or("No parent")?;
    let to_path = parent.join(&new_name);
    if to_path.exists() {
        return Err("Target already exists".into());
    }
    fs::rename(from_path, &to_path).map_err(|e| e.to_string())?;

    let esc = regex::escape(&old_full);
    let embed_re = regex::Regex::new(&format!(r"(?i)(!?\[\[){}(\]\]|\|)", esc)).map_err(|e| e.to_string())?;
    let md_re = regex::Regex::new(&format!(r"(?i)(\]\()([^)]*/)?{}(\))", esc)).map_err(|e| e.to_string())?;
    for entry in WalkDir::new(&root).into_iter().filter_map(|e| e.ok()) {
        let path = entry.path();
        if path.components().any(|c| c.as_os_str().to_string_lossy().starts_with('.')) {
            continue;
        }
        if path.extension().and_then(|e| e.to_str()) != Some("md") {
            continue;
        }
        if let Ok(content) = fs::read_to_string(path) {
            let step1 = embed_re.replace_all(&content, format!("${{1}}{new_name}${{2}}"));
            let step2 = md_re.replace_all(&step1, format!("${{1}}${{2}}{new_name}${{3}}"));
            if step2 != content {
                let _ = fs::write(path, step2.as_ref());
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
    let name = from_path.file_name().ok_or("Invalid name")?;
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
fn assert_within(base: &Path, child: &Path) -> Result<(), String> {
    let base = base.canonicalize().map_err(|e| e.to_string())?;
    let child = child.canonicalize().map_err(|e| e.to_string())?;
    if child.starts_with(&base) {
        Ok(())
    } else {
        Err("Percorso fuori dal vault".into())
    }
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
    items.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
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
    let restored_name = name.splitn(2, '_').nth(1).filter(|_| name.chars().next().map_or(false, |c| c.is_ascii_digit())).unwrap_or(&name);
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
pub fn unlinked_mentions(root: String, name: String, exclude: String) -> Result<Vec<SearchHit>, String> {
    let word_re = regex::Regex::new(&format!(r"(?i)\b{}\b", regex::escape(&name))).map_err(|e| e.to_string())?;
    let link_re = regex::Regex::new(&format!(r"(?i)\[\[[^\]]*{}[^\]]*\]\]", regex::escape(&name))).map_err(|e| e.to_string())?;
    let mut hits = Vec::new();
    for entry in WalkDir::new(&root).into_iter().filter_map(|e| e.ok()) {
        let path = entry.path();
        if path.to_string_lossy() == exclude { continue; }
        if path.components().any(|c| c.as_os_str().to_string_lossy().starts_with('.')) { continue; }
        if path.extension().and_then(|e| e.to_str()) != Some("md") { continue; }
        if let Ok(content) = fs::read_to_string(path) {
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
mod tests {
    use super::*;
    use std::fs;

    fn tempdir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("foxnote_test_{name}_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn safe_name_rejects_traversal() {
        assert!(safe_name("../evil").is_err());
        assert!(safe_name("a/b").is_err());
        assert!(safe_name("a\\b").is_err());
        assert!(safe_name("").is_err());
        assert!(safe_name("normal-name.md").is_ok());
    }

    #[test]
    fn assert_within_rejects_escape() {
        let root = tempdir("assert_within");
        let inside = root.join("note.md");
        fs::write(&inside, "hi").unwrap();
        assert!(assert_within(&root, &inside).is_ok());

        let outside_dir = tempdir("assert_within_outside");
        let outside = outside_dir.join("note.md");
        fs::write(&outside, "hi").unwrap();
        assert!(assert_within(&root, &outside).is_err());
    }

    #[test]
    fn delete_path_rejects_outside_root() {
        let root = tempdir("delete_outside_root");
        let outside_dir = tempdir("delete_outside_target");
        let outside_file = outside_dir.join("note.md");
        fs::write(&outside_file, "hi").unwrap();
        let res = delete_path(
            root.to_string_lossy().to_string(),
            outside_file.to_string_lossy().to_string(),
        );
        assert!(res.is_err());
        assert!(outside_file.exists());
    }

    #[test]
    fn restore_trash_rejects_bad_name() {
        let root = tempdir("restore_bad_name");
        let res = restore_trash(root.to_string_lossy().to_string(), "../evil".to_string());
        assert!(res.is_err());
    }

    #[test]
    fn move_path_moves_within_vault() {
        let root = tempdir("move_within_vault");
        let sub = root.join("sub");
        fs::create_dir_all(&sub).unwrap();
        let file = root.join("note.md");
        fs::write(&file, "hi").unwrap();
        let res = move_path(
            root.to_string_lossy().to_string(),
            file.to_string_lossy().to_string(),
            sub.to_string_lossy().to_string(),
        );
        assert!(res.is_ok());
        assert!(sub.join("note.md").exists());
    }

    #[test]
    fn trash_roundtrip() {
        let root = tempdir("trash_roundtrip");
        let file = root.join("note.md");
        fs::write(&file, "hi").unwrap();
        delete_path(root.to_string_lossy().to_string(), file.to_string_lossy().to_string()).unwrap();
        assert!(!file.exists());
        let items = list_trash(root.to_string_lossy().to_string()).unwrap();
        assert_eq!(items.len(), 1);
        restore_trash(root.to_string_lossy().to_string(), items[0].name.clone()).unwrap();
        assert!(file.exists());
    }

    // ---- Data integrity: the user's notes must survive every operation ----

    /// Content that would break naive handling: accents, emoji, CRLF, trailing
    /// whitespace and a very long line.
    fn tricky_content() -> String {
        format!(
            "# Città più però\r\nRiga con spazi in fondo   \nEmoji 🦊 e apostrofo dell'utente\n{}\n",
            "x".repeat(5000)
        )
    }

    #[test]
    fn write_then_read_returns_the_exact_same_bytes() {
        let dir = tempdir("roundtrip");
        // A folder name with spaces, like the real vault.
        let sub = dir.join("cartella senza nome 3");
        fs::create_dir_all(&sub).unwrap();
        let file = sub.join("nota con spazi.md");
        let content = tricky_content();

        write_file(file.to_string_lossy().into(), content.clone()).unwrap();
        let back = read_file(file.to_string_lossy().into()).unwrap();
        assert_eq!(back, content, "il contenuto è cambiato durante il giro");
    }

    #[test]
    fn renaming_a_note_preserves_its_content() {
        let dir = tempdir("rename_keeps");
        let file = dir.join("vecchio nome.md");
        let content = tricky_content();
        fs::write(&file, &content).unwrap();

        let new_path = rename_note(
            dir.to_string_lossy().into(),
            file.to_string_lossy().into(),
            "nuovo nome".into(),
        )
        .unwrap();

        assert!(!file.exists(), "il file originale è rimasto");
        assert_eq!(fs::read_to_string(&new_path).unwrap(), content);
    }

    #[test]
    fn moving_a_note_preserves_its_content() {
        let dir = tempdir("move_keeps");
        let sub = dir.join("sotto cartella");
        fs::create_dir_all(&sub).unwrap();
        let file = dir.join("nota.md");
        let content = tricky_content();
        fs::write(&file, &content).unwrap();

        let moved = move_path(
            dir.to_string_lossy().into(),
            file.to_string_lossy().into(),
            sub.to_string_lossy().into(),
        )
        .unwrap();

        assert_eq!(fs::read_to_string(&moved).unwrap(), content);
    }

    #[test]
    fn trashing_and_restoring_returns_the_original_content() {
        let dir = tempdir("trash_keeps");
        let file = dir.join("da eliminare.md");
        let content = tricky_content();
        fs::write(&file, &content).unwrap();

        delete_path(dir.to_string_lossy().into(), file.to_string_lossy().into()).unwrap();
        assert!(!file.exists(), "il file non è finito nel cestino");

        let entries = list_trash(dir.to_string_lossy().into()).unwrap();
        assert_eq!(entries.len(), 1);
        restore_trash(dir.to_string_lossy().into(), entries[0].name.clone()).unwrap();

        assert_eq!(
            fs::read_to_string(&file).unwrap(),
            content,
            "il ripristino non ha restituito il contenuto originale"
        );
    }

    #[test]
    fn writing_creates_the_file_without_touching_its_neighbours() {
        let dir = tempdir("no_collateral");
        let keep = dir.join("intatta.md");
        fs::write(&keep, "non toccarmi").unwrap();

        write_file(
            dir.join("nuova.md").to_string_lossy().into(),
            "contenuto".into(),
        )
        .unwrap();

        assert_eq!(fs::read_to_string(&keep).unwrap(), "non toccarmi");
    }

    #[test]
    fn create_file_refuses_to_escape_the_vault() {
        let dir = tempdir("create_escape");
        // A traversing name must not create anything outside the vault.
        let outside = dir.parent().unwrap().join("fuori_dal_vault.md");
        let _ = fs::remove_file(&outside);
        let _ = create_file(dir.join("../fuori_dal_vault.md").to_string_lossy().into());
        assert!(!outside.exists(), "è stato creato un file fuori dal vault");
    }

    #[test]
    fn rename_note_rejects_a_name_that_escapes_the_vault() {
        let dir = tempdir("rename_escape");
        let file = dir.join("nota.md");
        fs::write(&file, "x").unwrap();
        assert!(rename_note(
            dir.to_string_lossy().into(),
            file.to_string_lossy().into(),
            "../fuori".into(),
        )
        .is_err());
        assert!(file.exists(), "la nota originale è sparita");
    }
}
