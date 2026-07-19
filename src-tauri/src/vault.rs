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
    if let Some(parent) = Path::new(&path).parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(&path, content).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn create_file(path: String) -> Result<(), String> {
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
    fs::create_dir_all(&path).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn rename_path(from: String, to: String) -> Result<(), String> {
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
