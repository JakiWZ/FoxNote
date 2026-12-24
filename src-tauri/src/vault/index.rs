//! Indice di ricerca su disco: `<vault>/.foxnote/index.db` (SQLite + FTS5).
//!
//! È una cache, non una fonte di verità: si può cancellare e si ricostruisce
//! dai file. Serve a non rileggere l'intero vault a ogni ricerca (vedi
//! `benches/vault.rs`): l'FTS5 con tokenizer `trigram` restringe l'insieme di
//! note da leggere a quelle che contengono davvero la stringa cercata, e le
//! righe esatte si ricavano poi dai file, con la stessa logica di prima.
//!
//! - Aggiornamento: a ogni interrogazione si confrontano mtime e dimensione
//!   di ogni nota con la tabella `notes` (solo `stat`, nessuna lettura) e si
//!   reindicizzano le sole note cambiate. Così coglie anche le modifiche
//!   esterne (git pull, Dropbox) senza dipendere dal watcher.
//! - Note cifrate: **non entrano mai nell'indice**, né testo né tag. Se ne
//!   registra solo il percorso, e le scansioni le leggono dal vivo, da
//!   sbloccate, come prima.
//! - Se l'indice non si può aprire (cartella in sola lettura, file corrotto
//!   che non si rimuove) le scansioni ricadono sulla lettura completa.
//!
//! Il file contiene una copia in chiaro (in forma di trigrammi) delle note non
//! cifrate: lo stesso livello di esposizione dei file originali.
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, UNIX_EPOCH};

use rusqlite::{params, Connection, Transaction, TransactionBehavior};

use crate::crypto::{self, lock_or_recover};

const SCHEMA_VERSION: i64 = 2;

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS notes(
    id INTEGER PRIMARY KEY,
    path TEXT NOT NULL UNIQUE,
    mtime INTEGER NOT NULL,
    size INTEGER NOT NULL,
    encrypted INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS tags(note_id INTEGER NOT NULL, tag TEXT NOT NULL, n INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS tags_note ON tags(note_id);
CREATE TABLE IF NOT EXISTS props(note_id INTEGER NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS props_note ON props(note_id);
CREATE VIRTUAL TABLE IF NOT EXISTS docs USING fts5(
    text, content='', contentless_delete=1, tokenize='trigram'
);
";

fn is_md(path: &Path) -> bool {
    path.extension().and_then(|e| e.to_str()) == Some("md")
}

/// Conteggio dei `#tag` di una nota (le intestazioni `# Titolo` non contano).
pub(crate) fn note_tags(content: &str) -> HashMap<String, usize> {
    static RE: OnceLock<regex::Regex> = OnceLock::new();
    let re = RE.get_or_init(|| regex::Regex::new(r"(?:^|\s)#([A-Za-z0-9_][\w/-]*)").unwrap());
    let mut counts = HashMap::new();
    for line in content.lines() {
        if line.trim_start().starts_with("# ") {
            continue;
        }
        for cap in re.captures_iter(line) {
            *counts.entry(cap[1].to_string()).or_insert(0) += 1;
        }
    }
    counts
}

fn init(db: &Path) -> rusqlite::Result<Connection> {
    let conn = Connection::open(db)?;
    conn.busy_timeout(Duration::from_secs(10))?;
    // Il file può arrivare con un vault di terzi: niente trigger, viste o funzioni
    // dello schema che eseguano qualcosa, e niente comandi che alterino i dati
    // fuori dalle regole di SQLite.
    conn.set_db_config(rusqlite::config::DbConfig::SQLITE_DBCONFIG_DEFENSIVE, true)?;
    conn.execute_batch("PRAGMA trusted_schema=OFF;")?;
    // secure_delete: le pagine liberate si azzerano, non restano frammenti
    // di note cancellate. synchronous=OFF: è una cache, si ricostruisce.
    conn.execute_batch("PRAGMA secure_delete=ON; PRAGMA synchronous=OFF;")?;
    // La versione si rilegge dentro la transazione: due comandi che aprono
    // l'indice insieme non devono azzerarsi a vicenda.
    conn.execute_batch("BEGIN IMMEDIATE")?;
    let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    if version != SCHEMA_VERSION {
        conn.execute_batch("DROP TABLE IF EXISTS docs; DROP TABLE IF EXISTS tags; DROP TABLE IF EXISTS props; DROP TABLE IF EXISTS notes;")?;
        conn.execute_batch(SCHEMA)?;
        conn.pragma_update(None, "user_version", SCHEMA_VERSION)?;
    }
    conn.execute_batch("COMMIT")?;
    Ok(conn)
}

fn open(root: &str) -> Option<Connection> {
    let dir = Path::new(root).join(".foxnote");
    // Un vault può arrivare da terzi: se `.foxnote`, il `.gitignore` o l'indice sono
    // link simbolici le scritture finirebbero fuori dal vault (e un file SQLite di
    // un'altra app verrebbe azzerato). In quel caso niente indice: si scansiona.
    let is_link = |p: &Path| fs::symlink_metadata(p).is_ok_and(|m| m.file_type().is_symlink());
    if is_link(&dir) {
        return None;
    }
    fs::create_dir_all(&dir).ok()?;
    // La cartella si ignora da sola: un vault sotto git non deve committare l'indice.
    let ignore = dir.join(".gitignore");
    if fs::symlink_metadata(&ignore).is_err() {
        let _ = fs::write(ignore, "*\n");
    }
    let db = dir.join("index.db");
    if is_link(&db) {
        return None;
    }
    init(&db).ok().or_else(|| {
        // File corrotto o di un altro formato: è una cache, si rifà.
        let _ = fs::remove_file(&db);
        init(&db).ok()
    })
}

fn remove(tx: &Transaction, id: i64) -> rusqlite::Result<()> {
    tx.execute("DELETE FROM notes WHERE id=?1", [id])?;
    tx.execute("DELETE FROM docs WHERE rowid=?1", [id])?;
    tx.execute("DELETE FROM tags WHERE note_id=?1", [id])?;
    tx.execute("DELETE FROM props WHERE note_id=?1", [id])?;
    Ok(())
}

fn index_note(
    tx: &Transaction,
    old_id: Option<i64>,
    path: &str,
    mtime: i64,
    size: i64,
    bytes: &[u8],
) -> rusqlite::Result<bool> {
    if let Some(id) = old_id {
        remove(tx, id)?;
    }
    let encrypted = crypto::is_encrypted(bytes);
    let text = if encrypted {
        None
    } else {
        match std::str::from_utf8(bytes) {
            Ok(t) => Some(t),
            Err(_) => return Ok(false), // binario: come prima, non è una nota leggibile
        }
    };
    tx.execute(
        "INSERT INTO notes(path, mtime, size, encrypted) VALUES(?1, ?2, ?3, ?4)",
        params![path, mtime, size, encrypted],
    )?;
    if let Some(text) = text {
        let id = tx.last_insert_rowid();
        tx.execute(
            "INSERT INTO docs(rowid, text) VALUES(?1, ?2)",
            params![id, text],
        )?;
        for (key, value) in super::frontmatter::parse(text) {
            tx.execute(
                "INSERT INTO props(note_id, key, value) VALUES(?1, ?2, ?3)",
                params![id, key, value.to_string()],
            )?;
        }
        for (tag, n) in note_tags(text) {
            tx.execute(
                "INSERT INTO tags(note_id, tag, n) VALUES(?1, ?2, ?3)",
                params![id, tag, n as i64],
            )?;
        }
    }
    // Una nota che c'era e ora è cifrata: il suo testo in chiaro è nei segmenti FTS.
    Ok(old_id.is_some() && encrypted)
}

/// What changed in a watched vault since the index last caught up.
enum Dirty {
    /// Unknown: check every note, as for an unwatched vault.
    All,
    /// Only these files or folders (a folder covers what is under it).
    Paths(HashSet<PathBuf>),
}

/// Watched vaults. An unwatched vault is checked in full on every query, as
/// before; a watched one only where the watcher or the app said something
/// changed, so a search or a note change no longer stats every note.
static DIRTY: Mutex<Option<HashMap<String, Dirty>>> = Mutex::new(None);

/// The watcher started on `root`: the next query checks everything once.
pub(crate) fn watch(root: &str) {
    lock_or_recover(&DIRTY)
        .get_or_insert_with(HashMap::new)
        .insert(root.to_string(), Dirty::All);
}

/// Something changed at `path` (written, renamed, moved, deleted). Paths in
/// hidden folders hold no notes and are skipped.
pub(crate) fn mark(path: &Path) {
    let mut map = lock_or_recover(&DIRTY);
    for (root, dirty) in map.get_or_insert_with(HashMap::new).iter_mut() {
        let Ok(rel) = path.strip_prefix(root) else {
            continue;
        };
        if rel
            .components()
            .any(|c| c.as_os_str().to_string_lossy().starts_with('.'))
        {
            continue;
        }
        if let Dirty::Paths(set) = dirty {
            set.insert(path.to_path_buf());
        }
    }
}

/// The watcher of `root` saw `paths`, or lost track (`paths` is None). A path
/// outside `root` (a symlink, another spelling) means the event cannot be
/// placed: everything is checked again, never a stale index.
pub(crate) fn mark_event(root: &str, paths: Option<&[PathBuf]>) {
    let placeable = paths.is_some_and(|ps| ps.iter().all(|p| p.starts_with(root)));
    if placeable {
        paths.into_iter().flatten().for_each(|p| mark(p));
    } else if let Some(map) = lock_or_recover(&DIRTY).as_mut() {
        if let Some(d) = map.get_mut(root) {
            *d = Dirty::All;
        }
    }
}

/// Takes what to check for `root`: None when the vault is not watched.
fn take_dirty(root: &str) -> Option<Dirty> {
    let mut map = lock_or_recover(&DIRTY);
    let dirty = map.as_mut()?.get_mut(root)?;
    Some(std::mem::replace(dirty, Dirty::Paths(HashSet::new())))
}

/// Allinea l'indice al disco: reindicizza le note nuove o cambiate, toglie
/// quelle sparite.
fn refresh(conn: &mut Connection, root: &str) -> rusqlite::Result<()> {
    refresh_scope(conn, super::notes_under(root), |_| true)
}

/// `p` is the name an entry had before a rename that changed only its case: on a
/// disk that ignores case (macOS, Windows) it still "exists", and the same note
/// would be indexed under both names.
fn old_case(p: &Path) -> bool {
    let Some((now, asked)) = p.canonicalize().ok().and_then(|real| {
        let name = |p: &Path| Some(p.file_name()?.to_string_lossy().to_string());
        Some((name(&real)?, name(p)?))
    }) else {
        return false;
    };
    now != asked && now.to_lowercase() == asked.to_lowercase()
}

/// As `refresh`, for some files and folders only.
fn refresh_paths(conn: &mut Connection, paths: &HashSet<PathBuf>) -> rusqlite::Result<()> {
    let mut files = Vec::new();
    for p in paths {
        if old_case(p) {
            continue; // still in scope below, so its rows go
        }
        if p.is_dir() {
            files.extend(super::notes_under(p));
        } else if p.is_file() && is_md(p) {
            // `mark` already left out paths in hidden folders.
            files.push(p.clone());
        }
    }
    let scopes: Vec<String> = paths.iter().map(|p| super::path_str(p)).collect();
    refresh_scope(conn, files, |key| {
        scopes.iter().any(|s| {
            key == s
                || key
                    .strip_prefix(s.as_str())
                    .is_some_and(|r| r.starts_with('/'))
        })
    })
}

/// Reindexes `files` when new or changed, and removes the known notes in
/// scope that are not among them.
fn refresh_scope(
    conn: &mut Connection,
    files: Vec<PathBuf>,
    in_scope: impl Fn(&str) -> bool,
) -> rusqlite::Result<()> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let known: HashMap<String, (i64, i64, i64)> = {
        let mut st = tx.prepare("SELECT path, id, mtime, size FROM notes")?;
        let rows = st.query_map([], |r| Ok((r.get(0)?, (r.get(1)?, r.get(2)?, r.get(3)?))))?;
        rows.collect::<rusqlite::Result<_>>()?
    };
    let mut seen = HashSet::new();
    let mut purge = false;
    for p in files {
        let Ok(meta) = fs::metadata(&p) else { continue };
        let key = super::path_str(&p);
        // Listed twice when both the note and its folder changed.
        if !seen.insert(key.clone()) {
            continue;
        }
        // Limite noto: mtime + size, non un hash: una modifica che lascia uguali
        // entrambi (stesso nanosecondo, stessa lunghezza) non si nota. Hash
        // del contenuto se il file system avesse mtime a bassa risoluzione.
        let mtime = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map_or(0, |d| d.as_nanos() as i64);
        let size = meta.len() as i64;
        let old = known.get(&key);
        if old.is_some_and(|k| k.1 == mtime && k.2 == size) {
            continue;
        }
        let Ok(bytes) = fs::read(&p) else { continue };
        purge |= index_note(&tx, old.map(|k| k.0), &key, mtime, size, &bytes)?;
    }
    for (path, (id, _, _)) in &known {
        if in_scope(path) && !seen.contains(path) {
            remove(&tx, *id)?;
        }
    }
    tx.commit()?;
    if purge {
        // FTS5 toglie una riga con una tombstone: i trigrammi del testo vecchio
        // restano nei segmenti fino a una fusione, e `secure_delete` non li copre.
        // Dopo la cifratura di una nota li si compatta subito, così il testo in
        // chiaro non sopravvive nell'indice.
        conn.execute("INSERT INTO docs(docs) VALUES('optimize')", [])?;
    }
    Ok(())
}

fn synced(root: &str) -> Option<Connection> {
    let mut conn = open(root)?;
    let done = match take_dirty(root) {
        None | Some(Dirty::All) => refresh(&mut conn, root),
        Some(Dirty::Paths(paths)) if paths.is_empty() => Ok(()),
        Some(Dirty::Paths(paths)) => refresh_paths(&mut conn, &paths),
    };
    if done.is_err() {
        mark_event(root, None);
    }
    done.ok()?;
    Some(conn)
}

fn paths(conn: &Connection, sql: &str, args: &[&str]) -> Option<Vec<PathBuf>> {
    let mut st = conn.prepare(sql).ok()?;
    let rows = st
        .query_map(rusqlite::params_from_iter(args), |r| r.get::<_, String>(0))
        .ok()?;
    Some(rows.filter_map(Result::ok).map(PathBuf::from).collect())
}

/// The encrypted notes, from the index; None when there is no index.
pub(crate) fn encrypted_paths(root: &str) -> Option<Vec<String>> {
    let conn = synced(root)?;
    let found = paths(
        &conn,
        "SELECT path FROM notes WHERE encrypted=1 ORDER BY path",
        &[],
    )?;
    Some(found.into_iter().map(|p| super::path_str(&p)).collect())
}

/// Le note da leggere per trovare `needle_lc` (già minuscola): quelle che la
/// contengono, più le cifrate se `include_encrypted` (la chiave è in sessione).
/// Un superset va bene: chi chiama rifà il confronto esatto riga per riga.
pub(crate) fn candidates(root: &str, needle_lc: &str, include_encrypted: bool) -> Vec<PathBuf> {
    let from_index = || -> Option<Vec<PathBuf>> {
        let conn = synced(root)?;
        let mut out = if needle_lc.chars().count() >= 3 {
            let phrase = format!("\"{}\"", needle_lc.replace('"', "\"\""));
            paths(
                &conn,
                "SELECT n.path FROM docs JOIN notes n ON n.id = docs.rowid WHERE docs MATCH ?1 ORDER BY n.path",
                &[&phrase],
            )?
        } else {
            // Limite noto: sotto i 3 caratteri il trigram non filtra, si leggono
            // tutte le note in chiaro. Cresce col vault: solo se pesa davvero.
            paths(
                &conn,
                "SELECT path FROM notes WHERE encrypted=0 ORDER BY path",
                &[],
            )?
        };
        if include_encrypted {
            out.extend(paths(
                &conn,
                "SELECT path FROM notes WHERE encrypted=1 ORDER BY path",
                &[],
            )?);
        }
        Some(out)
    };
    from_index().unwrap_or_else(|| super::notes_under(root))
}

type CachedTags = (Vec<(String, usize)>, Vec<PathBuf>);

/// Conteggi dei tag delle note in chiaro, e i percorsi delle cifrate da
/// leggere dal vivo. `None` se l'indice non è disponibile.
pub(crate) fn cached_tags(root: &str) -> Option<CachedTags> {
    let conn = synced(root)?;
    let mut st = conn
        .prepare("SELECT tag, SUM(n) FROM tags GROUP BY tag")
        .ok()?;
    let tags = st
        .query_map([], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)? as usize))
        })
        .ok()?
        .filter_map(Result::ok)
        .collect();
    let encrypted = paths(&conn, "SELECT path FROM notes WHERE encrypted=1", &[])?;
    Some((tags, encrypted))
}

/// Una nota in chiaro com'è nell'indice, per le tabelle (`vault/base.rs`).
pub(crate) struct IndexedNote {
    pub path: String,
    pub props: serde_json::Map<String, serde_json::Value>,
    pub tags: Vec<String>,
    /// Last modification, nanoseconds since the Unix epoch.
    pub mtime: i64,
}

/// Tutte le note in chiaro con proprietà e tag. `None` se l'indice non è
/// disponibile. Le cifrate non ci sono: come per il testo, non entrano mai.
pub(crate) fn notes_with_props(root: &str) -> Option<Vec<IndexedNote>> {
    let conn = synced(root)?;
    let mut by_id: HashMap<i64, IndexedNote> = HashMap::new();
    let mut order = Vec::new();
    {
        let mut st = conn
            .prepare("SELECT id, path, mtime FROM notes WHERE encrypted=0 ORDER BY path")
            .ok()?;
        let rows = st
            .query_map([], |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, i64>(2)?,
                ))
            })
            .ok()?;
        for (id, path, mtime) in rows.filter_map(Result::ok) {
            order.push(id);
            by_id.insert(
                id,
                IndexedNote {
                    path,
                    props: Default::default(),
                    tags: vec![],
                    mtime,
                },
            );
        }
    }
    {
        let mut st = conn.prepare("SELECT note_id, key, value FROM props").ok()?;
        let rows = st
            .query_map([], |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                ))
            })
            .ok()?;
        for (id, key, value) in rows.filter_map(Result::ok) {
            if let (Some(n), Ok(v)) = (by_id.get_mut(&id), serde_json::from_str(&value)) {
                n.props.insert(key, v);
            }
        }
    }
    {
        let mut st = conn.prepare("SELECT note_id, tag FROM tags").ok()?;
        let rows = st
            .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))
            .ok()?;
        for (id, tag) in rows.filter_map(Result::ok) {
            if let Some(n) = by_id.get_mut(&id) {
                n.tags.push(tag);
            }
        }
    }
    Some(
        order
            .into_iter()
            .filter_map(|id| by_id.remove(&id))
            .collect(),
    )
}
