//! Comandi del cestino `.trash/`. FoxNote non cancella mai in modo definitivo:
//! sposta in `.trash` dentro il vault, da dove si può ripristinare o svuotare.
//! Il nome delle voci nel cestino può avere un prefisso `N_` (aggiunto in
//! `io::delete_path` per evitare collisioni) che qui viene tolto al ripristino.
use std::fs;
use std::path::Path;

use serde::Serialize;

use super::{assert_within, safe_name};

#[derive(Serialize)]
pub struct TrashEntry {
    pub name: String,
    pub is_dir: bool,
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
