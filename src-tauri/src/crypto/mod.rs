//! I comandi Tauri della cifratura, e la chiave di sessione.
//!
//! Tutto il formato — buste, keyfile, algoritmi — sta in `foxnote-crypto`, un
//! crate che **non dipende da Tauri**: è la parte che deve poter essere
//! verificata da sola, da cargo-fuzz e da chi controlla la specifica. Qui resta
//! solo ciò che ha bisogno dell'applicazione: lo stato in memoria e i comandi.

use std::collections::HashMap;
use std::fs;
use std::path::Path;
use std::sync::Mutex;

use serde::Serialize;
use zeroize::Zeroizing;

pub use foxnote_crypto::{
    decrypt_any, encrypt_text, is_encrypted, is_supported, KeySet, HEADER_LEN, KEY_LEN,
};
use foxnote_crypto::{
    init_keyfile, key_set, keyfile_path, recover_text, rewrap, rotate_key, unwrap_all,
};

/// Quel che l'interfaccia deve sapere sullo stato della cifratura.
#[derive(Serialize)]
pub struct CryptoStatus {
    has_keyfile: bool,
    unlocked: bool,
    /// Quante master key contiene il vault: >1 dopo una rotazione.
    key_count: usize,
}

#[derive(Default)]
pub struct CryptoState {
    inner: Mutex<Session>,
}

/// Prende il lock recuperandolo se è **avvelenato**.
///
/// `lock().unwrap()` va in panico quando un altro thread è morto tenendo il
/// lock, e da quel momento **ogni** accesso successivo va in panico: il vault
/// resterebbe inservibile per il resto della sessione, senza alcun modo di
/// rimediare se non riavviare l'app.
///
/// Recuperare è la scelta giusta qui perché i dati protetti sono strutture
/// semplici — una mappa di chiavi, una mappa di sessioni, un `Option` — e un
/// panico a metà aggiornamento non lascia invarianti rotte da cui non si possa
/// leggere. **Chiudere l'utente fuori dalle proprie note è il danno peggiore.**
pub(crate) fn lock_or_recover<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock()
        .unwrap_or_else(|avvelenato| avvelenato.into_inner())
}

#[derive(Default)]
struct Session {
    /// id esadecimale → chiave in chiaro. Tutte quelle che il keyfile conteneva.
    keys: HashMap<String, Zeroizing<[u8; KEY_LEN]>>,
    /// L'id con cui cifrare le note nuove.
    active: Option<String>,
}

// ---- Stato di sessione ----

impl CryptoState {
    fn store(&self, keys: HashMap<String, Zeroizing<[u8; KEY_LEN]>>, active: String) {
        let mut s = lock_or_recover(&self.inner);
        s.keys = keys;
        s.active = Some(active);
    }

    /// Azzera le chiavi: `Zeroizing` sovrascrive la memoria quando i valori
    /// sostituiti vengono rilasciati.
    fn clear(&self) {
        let mut s = lock_or_recover(&self.inner);
        s.keys.clear();
        s.active = None;
    }

    /// Le chiavi aperte, **l'attiva per prima**: si cifra con la prima e si
    /// legge provandole tutte, perché una nota può essere anteriore a una
    /// rotazione e nominare una chiave che non è più quella attiva.
    pub fn keys(&self) -> KeySet {
        let s = lock_or_recover(&self.inner);
        match s.active.as_ref() {
            Some(a) => key_set(&s.keys, a),
            None => KeySet::new(),
        }
    }

    fn unlocked(&self) -> bool {
        let s = lock_or_recover(&self.inner);
        s.active.as_ref().is_some_and(|a| s.keys.contains_key(a))
    }

    fn key_count(&self) -> usize {
        lock_or_recover(&self.inner).keys.len()
    }
}

// ---- Comandi ----

#[tauri::command]
pub fn crypto_status(root: String, state: tauri::State<'_, CryptoState>) -> CryptoStatus {
    CryptoStatus {
        has_keyfile: keyfile_path(&root).exists(),
        unlocked: state.unlocked(),
        key_count: state.key_count(),
    }
}

#[tauri::command]
pub fn crypto_init(
    root: String,
    password: String,
    state: tauri::State<'_, CryptoState>,
) -> Result<(), String> {
    init_keyfile(&root, &password)?;
    // Sbloccare subito evita di chiedere la password appena dopo averla scelta.
    match unwrap_all(&root, &password)? {
        Some((keys, active)) => state.store(keys, active),
        None => return Err("Cifratura creata ma non apribile: keyfile danneggiato".into()),
    }
    Ok(())
}

/// `false` = password errata. Nessun dettaglio in più, di proposito.
#[tauri::command]
pub fn crypto_unlock(
    root: String,
    password: String,
    state: tauri::State<'_, CryptoState>,
) -> Result<bool, String> {
    match unwrap_all(&root, &password)? {
        Some((keys, active)) => {
            state.store(keys, active);
            Ok(true)
        }
        None => Ok(false),
    }
}

#[tauri::command]
pub fn crypto_lock(state: tauri::State<'_, CryptoState>) {
    state.clear();
}

#[tauri::command]
pub fn crypto_change_password(
    root: String,
    old_password: String,
    new_password: String,
    state: tauri::State<'_, CryptoState>,
) -> Result<(), String> {
    rewrap(&root, &old_password, &new_password)?;
    match unwrap_all(&root, &new_password)? {
        Some((keys, active)) => state.store(keys, active),
        None => return Err("Password cambiata ma il keyfile non si riapre".into()),
    }
    Ok(())
}

/// Aggiunge una master key e la rende attiva. Le note già cifrate **non
/// vengono toccate**: restano leggibili con la chiave precedente, che resta nel
/// keyfile. Serve quando si sospetta che una chiave sia stata esposta.
#[tauri::command]
pub fn crypto_rotate_key(
    root: String,
    password: String,
    state: tauri::State<'_, CryptoState>,
) -> Result<(), String> {
    rotate_key(&root, &password)?;
    match unwrap_all(&root, &password)? {
        Some((keys, active)) => state.store(keys, active),
        None => return Err("Chiave ruotata ma il keyfile non si riapre".into()),
    }
    Ok(())
}

/// Quante note in chiaro e quante cifrate ci sono sotto `dir`.
/// Serve a dire all'utente su quante note sta per agire, prima di agire.
#[tauri::command]
pub fn crypto_count_notes(root: String, dir: String) -> Result<(usize, usize), String> {
    crate::vault::assert_within(Path::new(&root), Path::new(&dir))?;
    let (mut chiare, mut cifrate) = (0, 0);
    for p in crate::vault::notes_under(&dir) {
        match fs::read(&p) {
            Ok(b) if is_encrypted(&b) => cifrate += 1,
            Ok(_) => chiare += 1,
            Err(_) => {}
        }
    }
    Ok((chiare, cifrate))
}

/// Cifra tutte le note in chiaro sotto `dir`, ricorsivamente.
/// Restituisce quante ne ha cifrate. Le note già cifrate non si toccano.
#[tauri::command]
pub fn crypto_encrypt_folder(
    root: String,
    dir: String,
    state: tauri::State<'_, CryptoState>,
) -> Result<usize, String> {
    let keys = state.keys();
    let sk = keys.first().ok_or("Il vault è bloccato")?;
    crate::vault::assert_within(Path::new(&root), Path::new(&dir))?;

    let mut fatte = 0;
    let mut fallite = 0;
    for p in crate::vault::notes_under(&dir) {
        let bytes = match fs::read(&p) {
            Ok(b) => b,
            Err(_) => continue,
        };
        if is_encrypted(&bytes) {
            continue;
        }
        let Ok(text) = String::from_utf8(bytes) else {
            continue;
        };
        // Si procede nota per nota: se una fallisce, le altre restano fatte e
        // nessuna resta a metà, perché la scrittura è atomica.
        match crate::vault::write_atomic(&p, &encrypt_text(sk, &text)?) {
            Ok(()) => fatte += 1,
            Err(_) => fallite += 1,
        }
    }
    folder_outcome(fatte, fallite, "restano in chiaro")
}

/// A note left behind must be said: a count alone reads as "the whole folder is done".
pub(crate) fn folder_outcome(done: usize, failed: usize, left: &str) -> Result<usize, String> {
    if failed == 0 {
        return Ok(done);
    }
    Err(format!(
        "{done} note convertite, {failed} {left}: controlla che non siano in sola lettura"
    ))
}

/// L'inverso: riporta in chiaro tutte le note cifrate sotto `dir`.
#[tauri::command]
pub fn crypto_decrypt_folder(
    root: String,
    dir: String,
    state: tauri::State<'_, CryptoState>,
) -> Result<usize, String> {
    let keys = state.keys();
    if keys.is_empty() {
        return Err("Il vault è bloccato".into());
    }
    crate::vault::assert_within(Path::new(&root), Path::new(&dir))?;

    let mut fatte = 0;
    let mut fallite = 0;
    for p in crate::vault::notes_under(&dir) {
        let bytes = match fs::read(&p) {
            Ok(b) => b,
            Err(_) => continue,
        };
        if !is_encrypted(&bytes) {
            continue;
        }
        // Una nota che non si decifra viene saltata, non distrutta.
        let Ok(text) = decrypt_any(&keys, &bytes) else {
            continue;
        };
        match crate::vault::write_atomic(&p, text.as_bytes()) {
            Ok(()) => fatte += 1,
            Err(_) => fallite += 1,
        }
    }
    folder_outcome(fatte, fallite, "restano cifrate")
}

/// Recupera quanto è possibile da una nota danneggiata, marcando i buchi.
///
/// È volutamente un comando a sé e non un ripiego automatico di `read_file`:
/// mostrare una nota monca senza dirlo sarebbe peggio che non aprirla. Qui è
/// l'utente a chiederlo, sapendo che riavrà un testo con dei vuoti.
#[tauri::command]
pub fn crypto_recover_note(
    root: String,
    path: String,
    state: tauri::State<'_, CryptoState>,
) -> Result<String, String> {
    crate::vault::assert_within(Path::new(&root), Path::new(&path))?;
    let bytes = fs::read(&path).map_err(|e| e.to_string())?;
    recover_text(&state.keys(), &bytes)
}

/// Salva una copia del keyfile altrove. Il keyfile è oggi un punto singolo di
/// rottura: se si corrompe, le note cifrate sono perse anche sapendo la
/// password. La copia va protetta quanto il vault.
#[tauri::command]
pub fn crypto_export_keyfile(root: String, dest: String) -> Result<(), String> {
    let src = keyfile_path(&root);
    if !src.exists() {
        return Err("Questo vault non ha la cifratura attiva".into());
    }
    // Copying the keyfile onto itself would truncate it: every encrypted note lost.
    if fs::canonicalize(&dest).ok() == fs::canonicalize(&src).ok() {
        return Err("Scegli un file diverso dalla chiave del vault".into());
    }
    let bytes = fs::read(&src).map_err(|e| e.to_string())?;
    crate::vault::write_atomic(Path::new(&dest), &bytes)
}

/// True se la nota su disco è cifrata. Serve alla UI per l'indicatore, e non
/// richiede che il vault sia sbloccato.
#[tauri::command]
pub fn crypto_note_encrypted(path: String) -> bool {
    let mut head = [0u8; HEADER_LEN];
    match fs::File::open(&path) {
        Ok(mut f) => {
            use std::io::Read;
            match f.read_exact(&mut head) {
                Ok(()) => is_encrypted(&head),
                Err(_) => false,
            }
        }
        Err(_) => false,
    }
}

#[tauri::command]
pub fn crypto_encrypt_note(
    root: String,
    path: String,
    state: tauri::State<'_, CryptoState>,
) -> Result<(), String> {
    let keys = state.keys();
    let sk = keys.first().ok_or("Il vault è bloccato")?;
    crate::vault::assert_within(Path::new(&root), Path::new(&path))?;
    let bytes = fs::read(&path).map_err(|e| e.to_string())?;
    if is_encrypted(&bytes) {
        return Ok(()); // già cifrata: non ricifrare, sarebbe solo rumore su git
    }
    let text = String::from_utf8(bytes).map_err(|_| "La nota non è testo".to_string())?;
    let sealed = encrypt_text(sk, &text)?;
    crate::vault::write_atomic(Path::new(&path), &sealed)
}

#[tauri::command]
pub fn crypto_decrypt_note(
    root: String,
    path: String,
    state: tauri::State<'_, CryptoState>,
) -> Result<(), String> {
    let keys = state.keys();
    crate::vault::assert_within(Path::new(&root), Path::new(&path))?;
    let bytes = fs::read(&path).map_err(|e| e.to_string())?;
    if !is_encrypted(&bytes) {
        return Ok(());
    }
    let text = decrypt_any(&keys, &bytes)?;
    crate::vault::write_atomic(Path::new(&path), text.as_bytes())
}

#[cfg(test)]
mod tests;
