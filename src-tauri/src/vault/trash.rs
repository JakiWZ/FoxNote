//! Comandi del cestino `.trash/`. FoxNote non cancella mai in modo definitivo:
//! sposta in `.trash` dentro il vault, da dove si può ripristinare o svuotare.
//! Una collisione di nomi viene messa in una sottocartella `_dupN/` (creata
//! in `io::delete_path`) invece di alterare il nome del file: un file
//! originale chiamato ad es. "1_report.md" era prima indistinguibile da un
//! prefisso aggiunto da FoxNote, e veniva ripristinato con il nome troncato
//! (bug fix). Le voci in `_dupN/` sono esposte come `"_dupN/nome"`.
//!
//! Una cartella `_dupN/` è riconosciuta dalla presenza del file sentinella
//! [`super::TRASH_DUP_SENTINEL`] al suo interno, non dal nome: `_dupN` è solo
//! una convenzione, e una cartella *utente* chiamata per coincidenza `_dup1`
//! non deve mai essere scambiata per una cartella interna del cestino (bug fix).
use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;

use super::{assert_within, safe_name, TRASH_DUP_SENTINEL};

/// The vault's `.trash`, refused when it is a link: a vault from someone else
/// could point it at any folder, and "delete forever" would empty that one.
pub(crate) fn trash_dir(root: &str) -> Result<PathBuf, String> {
    let trash = Path::new(root).join(".trash");
    if fs::symlink_metadata(&trash).is_ok_and(|m| m.file_type().is_symlink()) {
        return Err(
            "La cartella .trash di questo vault è un collegamento a un'altra cartella: \
             toglilo per usare il cestino."
                .into(),
        );
    }
    Ok(trash)
}

/// True se `dir` è una cartella di collisione creata da FoxNote stesso.
fn is_dup_folder(dir: &Path) -> bool {
    dir.join(TRASH_DUP_SENTINEL).is_file()
}

/// Removes a `_dupN/` folder once only its sentinel is left. A collision folder
/// can hold several items: dropping the sentinel while one remains would make
/// it look like a user folder and hide that item.
fn remove_emptied_dup_folder(trash: &Path, dir: &Path) {
    if dir == trash || !is_dup_folder(dir) {
        return;
    }
    let only_sentinel = fs::read_dir(dir)
        .map(|it| {
            it.filter_map(|e| e.ok())
                .all(|e| e.file_name() == TRASH_DUP_SENTINEL)
        })
        .unwrap_or(false);
    if only_sentinel {
        let _ = fs::remove_file(dir.join(TRASH_DUP_SENTINEL));
        let _ = fs::remove_dir(dir);
    }
}

#[derive(Serialize)]
pub struct TrashEntry {
    pub name: String,
    pub is_dir: bool,
}

/// Valida ogni segmento di un identificatore di voce del cestino: può essere
/// un nome semplice, o `"_dupN/nome"` per una voce che era in collisione.
/// `safe_name` da sola rifiuta '/', quindi va applicata segmento per segmento.
fn safe_trash_name(name: &str) -> Result<(), String> {
    for seg in name.split('/') {
        safe_name(seg)?;
    }
    Ok(())
}

#[tauri::command]
pub fn list_trash(root: String) -> Result<Vec<TrashEntry>, String> {
    let trash = trash_dir(&root)?;
    if !trash.is_dir() {
        return Ok(vec![]);
    }
    let mut items = Vec::new();
    for entry in fs::read_dir(&trash)
        .map_err(|e| e.to_string())?
        .filter_map(|e| e.ok())
    {
        let fname = entry.file_name().to_string_lossy().to_string();
        let epath = entry.path();
        if epath.is_dir() && is_dup_folder(&epath) {
            for inner in fs::read_dir(&epath)
                .into_iter()
                .flatten()
                .filter_map(|e| e.ok())
            {
                let iname = inner.file_name().to_string_lossy().to_string();
                if iname == TRASH_DUP_SENTINEL {
                    continue;
                }
                items.push(TrashEntry {
                    name: format!("{fname}/{iname}"),
                    is_dir: inner.path().is_dir(),
                });
            }
            continue;
        }
        items.push(TrashEntry {
            name: fname,
            is_dir: epath.is_dir(),
        });
    }
    items.sort_by_key(|a| a.name.to_lowercase());
    Ok(items)
}

/// Restore a trashed item back to the vault root.
#[tauri::command]
pub fn restore_trash(root: String, name: String) -> Result<(), String> {
    safe_trash_name(&name)?;
    let trash = trash_dir(&root)?;
    let src = trash.join(&name);
    assert_within(&trash, &src)?;
    let restored_name = name.rsplit('/').next().unwrap_or(&name);
    safe_name(restored_name)?;
    let dest = Path::new(&root).join(restored_name);
    // symlink_metadata, not exists(): a broken link is still an entry to keep.
    if fs::symlink_metadata(&dest).is_ok() {
        return Err("Esiste già un elemento con questo nome nel vault".into());
    }
    fs::rename(&src, &dest).map_err(|e| e.to_string())?;
    super::index::mark(&dest);
    // Clean up an emptied _dupN folder so .trash doesn't accumulate husks.
    // Gated on is_dup_folder, not just "parent != trash": a real user folder
    // must never be auto-deleted just because something restored from it.
    if let Some(parent) = src.parent() {
        remove_emptied_dup_folder(&trash, parent);
    }
    Ok(())
}

#[tauri::command]
pub fn delete_trash_item(root: String, name: String) -> Result<(), String> {
    safe_trash_name(&name)?;
    let trash = trash_dir(&root)?;
    let p = trash.join(&name);
    assert_within(&trash, &p)?;
    let result = if p.is_dir() {
        fs::remove_dir_all(&p).map_err(|e| e.to_string())
    } else {
        fs::remove_file(&p).map_err(|e| e.to_string())
    };
    if let Some(parent) = p.parent() {
        remove_emptied_dup_folder(&trash, parent);
    }
    result
}

#[tauri::command]
pub fn empty_trash(root: String) -> Result<(), String> {
    let trash = trash_dir(&root)?;
    if trash.is_dir() {
        fs::remove_dir_all(&trash).map_err(|e| e.to_string())?;
    }
    Ok(())
}
