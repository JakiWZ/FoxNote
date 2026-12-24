//! Vault = una cartella di file Markdown su disco. I comandi esposti sono
//! l'unico modo per il frontend di toccare il filesystem: così la webview
//! resta sandboxed e ogni operazione passa per i controlli di confine.
//!
//! La logica è divisa per responsabilità:
//! - [`io`] per leggere, scrivere, creare, rinominare, spostare, cancellare
//! - [`base`] per i database (file `.base`: tipi, filtri, viste) e [`frontmatter`]
//!   per leggere e modificare le proprietà delle note
//! - [`index`] per l'indice di ricerca su disco (cache, ricostruibile)
//! - [`scan`] per albero, ricerca, tag, menzioni, elenchi
//! - [`trash`] per il cestino `.trash/`
//!
//! Questo modulo contiene solo i tipi condivisi, gli helper di I/O di basso
//! livello (read_note, write_note, write_atomic) e i controlli sui percorsi.
use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;
use walkdir::WalkDir;

use crate::crypto::{self, KeySet};

pub mod base;
pub mod frontmatter;
pub mod index;
pub mod io;
pub mod scan;
pub mod trash;

pub use base::*;
pub use io::*;
pub use scan::*;
pub use trash::*;

#[cfg(test)]
mod tests;

/// Nome del file sentinella (vuoto) che marca una cartella `_dupN/` dentro
/// `.trash` come creata da `io::delete_path` per una collisione di nomi.
/// Riconoscere queste cartelle dalla sua presenza, non dal nome `_dupN`,
/// evita che una cartella utente reale chiamata così venga scambiata per una
/// cartella interna del cestino (bug fix, vedi `trash.rs`).
pub(crate) const TRASH_DUP_SENTINEL: &str = ".foxnote-trash-dup";

// ---- Tipi condivisi ----

/// Voce dell'albero del vault, restituita da `scan::scan_vault`.
#[derive(Serialize)]
pub struct FileNode {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub children: Vec<FileNode>,
}

/// Esito di una rename con riscrittura dei link: il nuovo percorso, più due
/// segnali di link potenzialmente non aggiornati. Prima questi fallimenti
/// venivano scartati con `let _ =`, lasciando link rotti senza che l'utente
/// lo sapesse mai (bug fix).
#[derive(Debug, Serialize)]
pub struct RenameResult {
    pub path: String,
    /// Note che referenziavano il vecchio nome ma il tentativo di riscrittura
    /// è fallito (scrittura su disco fallita, non un problema di chiavi).
    pub unresolved_links: Vec<String>,
    /// Numero di note cifrate che non è stato possibile nemmeno controllare
    /// perché il vault era bloccato: potrebbero linkare la nota rinominata
    /// senza che sia stato possibile verificarlo o aggiornarlo.
    pub skipped_locked_notes: usize,
}

/// Lo stato del file che stiamo per riscrivere.
#[derive(PartialEq, Clone, Copy)]
pub(crate) enum NoteState {
    /// Testo normale, o file non ancora esistente.
    Plain,
    /// Busta cifrata in un formato che sappiamo scrivere.
    Encrypted,
    /// Busta cifrata di una versione che questa build non conosce: scritta da
    /// una FoxNote più recente. Non si tocca, in nessun modo.
    UnknownVersion,
}

// ---- Helper di I/O di basso livello ----

/// Read a note as text, transparently decrypting it when it is an encrypted
/// note and the vault is unlocked. Returns the text plus whether it was
/// encrypted on disk.
///
/// `None` means "cannot be read as text here": a binary file, or an encrypted
/// note while the vault is locked. The vault-wide scans simply skip those,
/// which is why search and tags cover encrypted notes only when unlocked.
pub(crate) fn read_note(path: &Path, keys: &KeySet) -> Option<(String, NoteState)> {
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

/// Only a missing file is a new, plain note: one that cannot be read may be
/// encrypted, and guessing "plain" would write it back in clear.
pub(crate) fn note_state(path: &Path) -> Result<NoteState, String> {
    match fs::read(path) {
        Ok(b) if crypto::is_supported(&b) => Ok(NoteState::Encrypted),
        Ok(b) if crypto::is_encrypted(&b) => Ok(NoteState::UnknownVersion),
        Ok(_) => Ok(NoteState::Plain),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(NoteState::Plain),
        Err(e) => Err(format!(
            "Impossibile leggere la nota prima di salvarla: {e}"
        )),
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
pub(crate) fn write_note(
    path: &Path,
    text: &str,
    state: NoteState,
    keys: &KeySet,
) -> Result<(), String> {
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

// ---- Scrittura atomica ----

/// Il temporaneo che affianca `path` durante la scrittura.
///
/// **Deve cominciare per punto**: `build_tree` e tutte le scansioni WalkDir
/// saltano i nomi col punto, quindi un temporaneo sopravvissuto a un crash non
/// compare nell'albero, nella ricerca, nei tag né nel grafo.
pub(crate) fn tmp_path(path: &Path) -> Result<PathBuf, String> {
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

    // The rename below only needs a writable folder, so it would replace a protected file.
    let kept = fs::metadata(path).ok().map(|m| m.permissions());
    if kept.as_ref().is_some_and(|p| p.readonly()) {
        return Err("il file è in sola lettura".into());
    }
    let tmp = tmp_path(path)?;

    let write = || -> std::io::Result<()> {
        let mut f = fs::File::create(&tmp)?;
        // Before the bytes go in: a private file must not be readable even for a moment.
        if let Some(p) = &kept {
            f.set_permissions(p.clone())?;
        }
        f.write_all(bytes)?;
        f.sync_all()?;
        Ok(())
    };
    if let Err(e) = write() {
        let _ = fs::remove_file(&tmp);
        return Err(save_error(e));
    }
    fs::rename(&tmp, path).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        save_error(e)
    })?;
    index::mark(path);
    Ok(())
}

/// What the user reads; the system's own words only go to the log.
fn save_error(e: std::io::Error) -> String {
    use std::io::ErrorKind;
    eprintln!("write_atomic: {e}");
    match e.kind() {
        ErrorKind::PermissionDenied | ErrorKind::ReadOnlyFilesystem => {
            "permesso negato: controlla che la cartella non sia in sola lettura"
        }
        ErrorKind::StorageFull => "il disco è pieno",
        _ => "scrittura non riuscita",
    }
    .into()
}

// ---- Controlli sui percorsi ----

/// Reject names that could escape their intended directory.
/// Reject any path with a `..` component. `safe_name` only inspects the final
/// segment, so a path like "<vault>/../fuori.md" slipped through and created a
/// file outside the vault; the write commands below use this as well.
pub(crate) fn reject_traversal(path: &str) -> Result<(), String> {
    if Path::new(path)
        .components()
        .any(|c| matches!(c, std::path::Component::ParentDir))
    {
        return Err("Percorso non valido".into());
    }
    Ok(())
}

pub(crate) fn safe_name(name: &str) -> Result<(), String> {
    if name.is_empty() || name.contains('/') || name.contains('\\') || name.contains("..") {
        return Err("Nome non valido".into());
    }
    Ok(())
}

/// A path as the frontend handles it: `/` between folders on Windows too, where
/// the file APIs accept both.
pub(crate) fn path_str(p: &Path) -> String {
    let s = p.to_string_lossy();
    if cfg!(windows) {
        s.replace('\\', "/")
    } else {
        s.into_owned()
    }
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
pub(crate) fn assert_parent_within(base: &Path, child: &Path) -> Result<(), String> {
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

/// The files under `dir`, skipping hidden names (`.git`, `.trash`, ...) below it,
/// which are not even walked. Only names under `dir` count: a vault inside a
/// hidden folder (`~/.notes/Vault`) is walked like any other.
pub(crate) fn visible_files(dir: impl AsRef<Path>) -> impl Iterator<Item = PathBuf> {
    WalkDir::new(dir)
        .into_iter()
        .filter_entry(|e| e.depth() == 0 || !e.file_name().to_string_lossy().starts_with('.'))
        .filter_map(|e| e.ok())
        // Not `is_file`: a symlinked note counts, as in the file tree (`build_tree`).
        .filter(|e| !e.file_type().is_dir())
        .map(|e| e.into_path())
}

/// Tutte le note markdown sotto `dir`, ricorsivamente, saltando i nomi nascosti.
/// Condivisa con `crypto.rs` per le operazioni su un'intera cartella.
pub(crate) fn notes_under(dir: impl AsRef<Path>) -> Vec<PathBuf> {
    visible_files(dir)
        .filter(|p| p.extension().and_then(|e| e.to_str()) == Some("md"))
        .collect()
}

// ---- Accessori di test ----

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
