//! Comandi Tauri di scansione: albero del vault, ricerca full-text, tag,
//! menzioni non collegate, elenco delle note cifrate. Sono il collo di
//! bottiglia noto (cfr. benches/vault.rs e MODELLO-DI-MINACCIA.md): ogni
//! scansione rilegge tutto il vault, ora anche decifrando.
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::Serialize;
use tauri::State;

use crate::crypto::{self, CryptoState, KeySet};

use super::{index, read_note, FileNode};

/// The open vault: `vault://` serves images from here only, so a note in
/// vault B cannot load files of vault A.
static CURRENT_ASSET_VAULT: Mutex<Option<PathBuf>> = Mutex::new(None);

/// The open vault, as the Rust side knows it: never a root sent by the webview.
pub(crate) fn current_asset_vault() -> Option<PathBuf> {
    CURRENT_ASSET_VAULT.lock().ok()?.clone()
}

/// Un risultato di ricerca: path, numero di riga e snippet (max 200 char).
#[derive(Serialize)]
pub struct SearchHit {
    pub path: String,
    pub name: String,
    pub line: usize,
    pub text: String,
}

/// Which linked folders `build_tree` opens. Without a limit, links pointing at
/// each other multiply the vault until the scan never ends.
struct Links {
    /// The vault's real path: what is outside cannot be opened (`assert_within`).
    root: PathBuf,
    /// Walking a linked folder: the links in it stay closed.
    inside: bool,
    /// Real paths already opened through a link. They never overlap, so links
    /// at most double the tree.
    opened: Vec<PathBuf>,
}

impl Links {
    fn follow(&mut self, link: &Path) -> bool {
        if self.inside {
            return false;
        }
        let Ok(target) = link.canonicalize() else {
            return false;
        };
        let overlaps = |o: &PathBuf| target.starts_with(o) || o.starts_with(&target);
        if !target.starts_with(&self.root) || self.opened.iter().any(overlaps) {
            return false;
        }
        self.opened.push(target);
        true
    }
}

/// The tree under `dir`, collecting on the way its notes as (name, path) into
/// `notes`: one walk where the tree, the note list and the encrypted list used
/// to walk the vault three times. Notes behind a symlinked folder show in the
/// tree but are not collected, as `list_markdown_files` never followed links.
fn build_tree(dir: &Path, notes: &mut Vec<(String, String)>, links: &mut Links) -> Vec<FileNode> {
    let Ok(read) = fs::read_dir(dir) else {
        return vec![];
    };
    // The entry's own type comes with the directory listing: no stat per
    // comparison while sorting, only for symlinks.
    let mut entries: Vec<_> = read
        .filter_map(|e| e.ok())
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().to_string();
            // Skip hidden files/folders (.git, .obsidian, etc.).
            if name.starts_with('.') {
                return None;
            }
            let kind = e.file_type().ok()?;
            let path = e.path();
            let is_dir = kind.is_dir() || (kind.is_symlink() && path.is_dir());
            Some((name, path, is_dir, kind.is_symlink()))
        })
        .collect();
    // Folders first, then files, each alphabetically (case-insensitive).
    entries.sort_by_cached_key(|(name, _, is_dir, _)| (!is_dir, name.to_lowercase()));

    let mut nodes = Vec::new();
    for (name, path, is_dir, link) in entries {
        let children = if is_dir && link {
            if links.follow(&path) {
                links.inside = true;
                let children = build_tree(&path, notes, links);
                links.inside = false;
                children
            } else {
                vec![]
            }
        } else if is_dir {
            build_tree(&path, notes, links)
        } else {
            vec![]
        };
        if !is_dir && !links.inside && path.extension().and_then(|e| e.to_str()) == Some("md") {
            let stem = path
                .file_stem()
                .unwrap_or_default()
                .to_string_lossy()
                .to_string();
            notes.push((stem, super::path_str(&path)));
        }
        nodes.push(FileNode {
            name,
            path: super::path_str(&path),
            is_dir,
            children,
        });
    }
    nodes
}

/// Make `root` the vault whose images `vault://` serves (see `vault_image`).
///
/// Nothing goes on the asset protocol's scope: Tauri cannot revoke a forbid,
/// so forbidding the previous vault there broke its images for good when the
/// user came back to it. The check now happens on every request instead.
#[tauri::command]
pub fn allow_vault_assets(app: tauri::AppHandle, root: String) -> Result<(), String> {
    let dir = PathBuf::from(&root);
    if !dir.is_dir() {
        return Err(format!("Non è una cartella: {root}"));
    }
    // Canonical, so a vault reached through a symlink compares equal to its real path.
    let dir = dir.canonicalize().unwrap_or(dir);
    if let Ok(mut current) = CURRENT_ASSET_VAULT.lock() {
        if current.as_ref().is_some_and(|old| *old != dir) {
            crate::unfurl::forget_vault_pdfs(&app);
        }
        *current = Some(dir);
    }
    Ok(())
}

/// Largest image `vault://` reads into memory.
const IMAGE_CAP: u64 = 50 * 1024 * 1024;

/// The image a `vault://localhost/<percent-encoded absolute path>` request asks for,
/// if it lies inside `root` (symlinks followed): its MIME type and bytes, or an
/// HTTP status. Only images: a vault file served as HTML could run scripts.
pub(crate) fn vault_image(root: &Path, url_path: &str) -> Result<(&'static str, Vec<u8>), u16> {
    let path = percent_encoding::percent_decode_str(url_path.strip_prefix('/').unwrap_or(url_path))
        .decode_utf8()
        .map_err(|_| 403u16)?;
    let path = Path::new(path.as_ref());
    if !path.is_absolute() {
        return Err(403);
    }
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let mime = match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        // Inside <img> an SVG cannot run scripts.
        "svg" => "image/svg+xml",
        _ => return Err(403),
    };
    let root = root.canonicalize().map_err(|_| 403u16)?;
    let file = match path.canonicalize() {
        Ok(f) => f,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Err(404),
        Err(_) => return Err(403),
    };
    if !file.starts_with(&root) {
        return Err(403);
    }
    // Before opening: a FIFO named x.png would block the read forever.
    match fs::metadata(&file) {
        Ok(m) if m.is_file() && m.len() <= IMAGE_CAP => {}
        _ => return Err(403),
    }
    fs::read(&file).map(|body| (mime, body)).map_err(|_| 404u16)
}

/// True when the path is an existing directory. Used by the startup picker so a
/// vault on a moved folder or an unplugged drive doesn't open into a broken state.
#[tauri::command]
pub fn dir_exists(path: String) -> bool {
    PathBuf::from(&path).is_dir()
}

/// What the sidebar needs from the vault, from one walk of the disk.
#[derive(Serialize)]
pub struct VaultScan {
    pub tree: Vec<FileNode>,
    pub notes: Vec<(String, String)>,
    pub encrypted: Vec<String>,
}

#[tauri::command(async)]
pub fn scan_vault(root: String) -> Result<VaultScan, String> {
    let dir = PathBuf::from(&root);
    if !dir.is_dir() {
        return Err(format!("Non è una cartella: {root}"));
    }
    let mut notes = Vec::new();
    let mut links = Links {
        root: dir.canonicalize().map_err(|e| e.to_string())?,
        inside: false,
        opened: Vec::new(),
    };
    let tree = build_tree(&dir, &mut notes, &mut links);
    let encrypted = match index::encrypted_paths(&root) {
        Some(paths) => paths,
        None => list_encrypted_notes(root)?,
    };
    Ok(VaultScan {
        tree,
        notes,
        encrypted,
    })
}

/// All Markdown files as (name-without-ext, full-path) pairs — used for the
/// graph view and [[wikilink]] resolution.
#[tauri::command(async)]
pub fn list_markdown_files(root: String) -> Result<Vec<(String, String)>, String> {
    let mut files = Vec::new();
    for path in super::notes_under(&root) {
        let stem = path
            .file_stem()
            .unwrap_or_default()
            .to_string_lossy()
            .to_string();
        files.push((stem, super::path_str(&path)));
    }
    Ok(files)
}

/// I percorsi delle note cifrate del vault.
///
/// Un comando solo per tutto l'albero invece di una domanda per nodo: l'albero
/// si ridisegna spesso e una IPC per riga sarebbe uno spreco. Legge i primi
/// byte di ogni nota, non il contenuto, e **non richiede il vault sbloccato**:
/// serve a mostrare il lucchetto, non ad aprire niente.
pub fn list_encrypted_notes(root: String) -> Result<Vec<String>, String> {
    use std::io::Read;
    let mut out = Vec::new();
    for path in super::notes_under(&root) {
        let mut head = [0u8; 7];
        if let Ok(mut f) = fs::File::open(&path) {
            if f.read_exact(&mut head).is_ok() && crypto::is_encrypted(&head) {
                out.push(super::path_str(&path));
            }
        }
    }
    Ok(out)
}

/// Full-text search across every Markdown file in the vault (case-insensitive).
#[tauri::command(async)]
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
    for path in index::candidates(root, &query_lc, !keys.is_empty()) {
        let path = path.as_path();
        if let Some((content, _)) = read_note(path, keys) {
            for (i, line) in content.lines().enumerate() {
                if line.to_lowercase().contains(&query_lc) {
                    hits.push(SearchHit {
                        path: super::path_str(path),
                        name: path
                            .file_name()
                            .unwrap_or_default()
                            .to_string_lossy()
                            .to_string(),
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
#[tauri::command(async)]
pub fn collect_tags(
    root: String,
    state: State<'_, CryptoState>,
) -> Result<Vec<(String, usize)>, String> {
    collect_tags_keyed(&root, &state.keys())
}

pub fn collect_tags_keyed(root: &str, keys: &KeySet) -> Result<Vec<(String, usize)>, String> {
    use std::collections::HashMap;
    let mut counts: HashMap<String, usize> = HashMap::new();
    // Dall'indice i conteggi delle note in chiaro; le cifrate si leggono dal
    // vivo, solo da sbloccate. Senza indice, si leggono tutte.
    let live = match index::cached_tags(root) {
        Some((cached, encrypted)) => {
            counts.extend(cached);
            if keys.is_empty() {
                vec![]
            } else {
                encrypted
            }
        }
        None => super::notes_under(root),
    };
    for path in live {
        if let Some((content, _)) = read_note(&path, keys) {
            for (tag, n) in index::note_tags(&content) {
                *counts.entry(tag).or_insert(0) += n;
            }
        }
    }
    let mut tags: Vec<(String, usize)> = counts.into_iter().collect();
    tags.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    Ok(tags)
}

/// The note a `[[link]]` names, lowercase: `[[Fox.md]]` and `[[Animali/Fox]]` name
/// Fox. Graph and backlinks go by note name, so the folders are not checked, as
/// two notes with one name already share a node.
fn link_target(raw: &str) -> String {
    let name = raw.rsplit('/').next().unwrap_or(raw).trim().to_lowercase();
    match name.strip_suffix(".md") {
        Some(stem) => stem.to_string(),
        None => name,
    }
}

/// Every `[[link]]` between notes of the vault as (from, to) lowercase note
/// names: links to missing notes and to the note itself are left out, and
/// each pair appears once. One call instead of the frontend reading every note.
#[tauri::command(async)]
pub fn graph_links(root: String, state: State<'_, CryptoState>) -> Vec<(String, String)> {
    graph_links_keyed(&root, &state.keys())
}

pub(crate) fn graph_links_keyed(root: &str, keys: &KeySet) -> Vec<(String, String)> {
    let link_re = regex::Regex::new(r"\[\[([^\]|#\n]+)(?:#[^\]|\n]*)?(?:\|[^\]\n]+)?\]\]")
        .expect("valid regex");
    let stem = |p: &Path| {
        p.file_stem()
            .unwrap_or_default()
            .to_string_lossy()
            .to_lowercase()
    };
    let files = super::notes_under(root);
    let names: std::collections::HashSet<String> = files.iter().map(|p| stem(p)).collect();
    let mut links = std::collections::BTreeSet::new();
    for path in &files {
        let from = stem(path);
        if let Some((content, _)) = read_note(path, keys) {
            for c in link_re.captures_iter(&content) {
                let to = link_target(&c[1]);
                if to != from && names.contains(&to) {
                    links.insert((from.clone(), to));
                }
            }
        }
    }
    links.into_iter().collect()
}

/// Notes with a `[[name]]` or `[[name|alias]]` link to `name`, as paths. The
/// index narrows the reading to the notes that contain the name: the frontend
/// used to read every note of the vault on each note change.
#[tauri::command]
pub fn backlinks(
    root: String,
    name: String,
    exclude: String,
    state: State<'_, CryptoState>,
) -> Result<Vec<String>, String> {
    backlinks_keyed(&root, &name, &exclude, &state.keys())
}

pub(crate) fn backlinks_keyed(
    root: &str,
    name: &str,
    exclude: &str,
    keys: &KeySet,
) -> Result<Vec<String>, String> {
    let link_re = regex::Regex::new(r"\[\[([^\]|#\n]+)(?:#[^\]|\n]*)?(?:\|[^\]\n]+)?\]\]")
        .map_err(|e| e.to_string())?;
    let target = name.trim().to_lowercase();
    let mut found = Vec::new();
    for path in index::candidates(root, &target, !keys.is_empty()) {
        let path = super::path_str(&path);
        if path == exclude {
            continue;
        }
        if let Some((content, _)) = read_note(Path::new(&path), keys) {
            if link_re
                .captures_iter(&content)
                .any(|c| link_target(&c[1]) == target)
            {
                found.push(path);
            }
        }
    }
    Ok(found)
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Project {
    pub path: String,
    pub name: String,
    pub status: Option<String>,
}

/// Notes whose frontmatter says `type: progetto` (or `project`), with their `status`.
/// Encrypted notes are not in the index, so they never show up here.
#[tauri::command(async)]
pub fn projects(root: String) -> Result<Vec<Project>, String> {
    let notes = index::notes_with_props(&root).ok_or("Indice non disponibile")?;
    let text =
        |v: Option<&serde_json::Value>| v.and_then(|v| v.as_str()).map(|s| s.trim().to_string());
    Ok(notes
        .into_iter()
        .filter(|n| {
            text(n.props.get("type")).is_some_and(|t| {
                t.eq_ignore_ascii_case("progetto") || t.eq_ignore_ascii_case("project")
            })
        })
        .map(|n| Project {
            name: Path::new(&n.path)
                .file_stem()
                .unwrap_or_default()
                .to_string_lossy()
                .to_string(),
            status: text(n.props.get("status")).filter(|s| !s.is_empty()),
            path: n.path,
        })
        .collect())
}

/// Notes linked to a repository by a frontmatter `repo:` URL, as repository key
/// (`host/owner/name`, like `RemoteRepo.key`) → note path. Any URL form matches.
#[tauri::command(async)]
pub fn repo_notes(root: String) -> Result<std::collections::HashMap<String, String>, String> {
    let notes = index::notes_with_props(&root).ok_or("Indice non disponibile")?;
    let mut out = std::collections::HashMap::new();
    for n in notes {
        if let Some(key) = n
            .props
            .get("repo")
            .and_then(|v| v.as_str())
            .map(crate::repos::repo_key)
        {
            // Paths come sorted: the first note wins, the same one every time.
            out.entry(key).or_insert(n.path);
        }
    }
    Ok(out)
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Deadline {
    pub path: String,
    pub name: String,
    /// `AAAA-MM-GG`, so dates sort as text.
    pub date: String,
}

#[derive(Serialize, Debug, PartialEq, Default)]
pub struct LifeData {
    /// Property → value → how many notes have it, among notes changed in the last `days`.
    pub counts: std::collections::BTreeMap<String, std::collections::BTreeMap<String, usize>>,
    /// Property → how many of those notes have at least one value for it.
    pub notes: std::collections::BTreeMap<String, usize>,
    /// Every note with a valid `scadenza:`, earliest first.
    pub deadlines: Vec<Deadline>,
}

/// `umore: felice` → ["felice"]; `abitudini: [a, b, a]` → ["a", "b"]; numbers and
/// booleans as text; blanks and nested objects are skipped.
fn prop_values(v: &serde_json::Value) -> Vec<String> {
    let one = |v: &serde_json::Value| match v {
        serde_json::Value::String(s) => Some(s.trim().to_string()).filter(|s| !s.is_empty()),
        serde_json::Value::Number(n) => Some(n.to_string()),
        serde_json::Value::Bool(b) => Some(b.to_string()),
        _ => None,
    };
    let mut out: Vec<String> = match v {
        serde_json::Value::Array(a) => a.iter().filter_map(one).collect(),
        v => one(v).into_iter().collect(),
    };
    out.sort();
    out.dedup();
    out
}

fn is_date(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 10
        && b[4] == b'-'
        && b[7] == b'-'
        && b.iter()
            .enumerate()
            .all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit())
}

/// Data of the dashboard's «Vita» tile: value counts of the chosen properties
/// (names compared ignoring case) and the deadlines.
#[tauri::command(async)]
pub fn life_data(root: String, props: Vec<String>, days: u32) -> Result<LifeData, String> {
    let notes = index::notes_with_props(&root).ok_or("Indice non disponibile")?;
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos() as i64);
    let since = now.saturating_sub(i64::from(days) * 86_400 * 1_000_000_000);
    let wanted: Vec<(String, String)> = props
        .iter()
        .map(|p| p.trim())
        .filter(|p| !p.is_empty())
        .map(|p| (p.to_lowercase(), p.to_string()))
        .collect();
    let mut data = LifeData::default();
    for n in notes {
        for (key, value) in &n.props {
            let key = key.to_lowercase();
            if key == "scadenza" {
                if let Some(date) = value.as_str().map(str::trim).filter(|d| is_date(d)) {
                    data.deadlines.push(Deadline {
                        name: Path::new(&n.path)
                            .file_stem()
                            .unwrap_or_default()
                            .to_string_lossy()
                            .to_string(),
                        path: n.path.clone(),
                        date: date.to_string(),
                    });
                }
            }
            if n.mtime < since {
                continue;
            }
            if let Some((_, label)) = wanted.iter().find(|(k, _)| *k == key) {
                let values = prop_values(value);
                if values.is_empty() {
                    continue;
                }
                *data.notes.entry(label.clone()).or_default() += 1;
                let counts = data.counts.entry(label.clone()).or_default();
                for v in values {
                    *counts.entry(v).or_default() += 1;
                }
            }
        }
    }
    data.deadlines
        .sort_by(|a, b| a.date.cmp(&b.date).then_with(|| a.path.cmp(&b.path)));
    Ok(data)
}

#[derive(Serialize, Debug, PartialEq)]
pub struct CodeNote {
    pub path: String,
    pub name: String,
    /// Tagged `#dev` (inline or in the frontmatter `tags`).
    pub tagged: bool,
    /// Holds a fenced code block.
    pub code: bool,
}

/// Notes tagged `#dev` or holding a ``` code block, for the dashboard.
#[tauri::command(async)]
pub fn code_notes(root: String) -> Result<Vec<CodeNote>, String> {
    let notes = index::notes_with_props(&root).ok_or("Indice non disponibile")?;
    let is_dev = |t: &str| t.trim().trim_start_matches('#').eq_ignore_ascii_case("dev");
    let with_code: std::collections::HashSet<String> = index::candidates(&root, "```", false)
        .into_iter()
        .filter(|p| {
            read_note(p, &KeySet::new())
                .is_some_and(|(c, _)| c.lines().any(|l| l.trim_start().starts_with("```")))
        })
        .map(|p| super::path_str(&p))
        .collect();
    Ok(notes
        .into_iter()
        .filter_map(|n| {
            let front = n
                .props
                .get("tags")
                .and_then(|v| v.as_array())
                .is_some_and(|a| a.iter().any(|t| t.as_str().is_some_and(is_dev)));
            let tagged = front || n.tags.iter().any(|t| is_dev(t));
            let code = with_code.contains(&n.path);
            (tagged || code).then(|| CodeNote {
                name: Path::new(&n.path)
                    .file_stem()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .to_string(),
                path: n.path,
                tagged,
                code,
            })
        })
        .collect())
}

/// Open tasks (`- [ ] ...`, also `*`/`+` bullets) of every note, for the dashboard.
#[tauri::command(async)]
pub fn open_tasks(root: String, state: State<'_, CryptoState>) -> Result<Vec<SearchHit>, String> {
    open_tasks_keyed(&root, &state.keys())
}

pub(crate) fn open_tasks_keyed(root: &str, keys: &KeySet) -> Result<Vec<SearchHit>, String> {
    // shortcut: tasks inside ``` code blocks count too; skip fences if users complain.
    let task_re = regex::Regex::new(r"^\s*[-*+]\s+\[ \]\s+(\S.*)$").map_err(|e| e.to_string())?;
    let mut hits = Vec::new();
    for path in index::candidates(root, "[ ]", !keys.is_empty()) {
        if let Some((content, _)) = read_note(&path, keys) {
            for (i, line) in content.lines().enumerate() {
                if let Some(c) = task_re.captures(line) {
                    hits.push(SearchHit {
                        path: super::path_str(&path),
                        name: path
                            .file_stem()
                            .unwrap_or_default()
                            .to_string_lossy()
                            .to_string(),
                        line: i + 1,
                        text: c[1].trim().chars().take(200).collect(),
                    });
                }
            }
        }
    }
    Ok(hits)
}

/// Unlinked mentions: lines that contain the note's name as plain text but not
/// already as a `[[wikilink]]`.
#[tauri::command(async)]
pub fn unlinked_mentions(
    root: String,
    name: String,
    exclude: String,
    state: State<'_, CryptoState>,
) -> Result<Vec<SearchHit>, String> {
    unlinked_mentions_keyed(&root, &name, &exclude, &state.keys())
}

pub(crate) fn unlinked_mentions_keyed(
    root: &str,
    name: &str,
    exclude: &str,
    keys: &KeySet,
) -> Result<Vec<SearchHit>, String> {
    // Not glued to a letter or digit on either side. `\b` would need the name
    // itself to start and end with one, and "C++" would never match.
    let word_re = regex::Regex::new(&format!(r"(?i)(?:^|\W){}(?:\W|$)", regex::escape(name)))
        .map_err(|e| e.to_string())?;
    let link_re = regex::Regex::new(&format!(r"(?i)\[\[[^\]]*{}[^\]]*\]\]", regex::escape(name)))
        .map_err(|e| e.to_string())?;
    let mut hits = Vec::new();
    for path in index::candidates(root, &name.to_lowercase(), !keys.is_empty()) {
        let path = path.as_path();
        if super::path_str(path) == exclude {
            continue;
        }
        if let Some((content, _)) = read_note(path, keys) {
            for (i, line) in content.lines().enumerate() {
                if word_re.is_match(line) && !link_re.is_match(line) {
                    hits.push(SearchHit {
                        path: super::path_str(path),
                        name: path
                            .file_name()
                            .unwrap_or_default()
                            .to_string_lossy()
                            .to_string(),
                        line: i + 1,
                        text: line.trim().chars().take(200).collect(),
                    });
                }
            }
        }
    }
    Ok(hits)
}
