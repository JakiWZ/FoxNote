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
    m.lock().unwrap_or_else(|avvelenato| avvelenato.into_inner())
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
    for p in crate::vault::notes_under(&dir) {
        let bytes = match fs::read(&p) {
            Ok(b) => b,
            Err(_) => continue,
        };
        if is_encrypted(&bytes) {
            continue;
        }
        let Ok(text) = String::from_utf8(bytes) else { continue };
        // Si procede nota per nota: se una fallisce, le altre restano fatte e
        // nessuna resta a metà, perché la scrittura è atomica.
        if crate::vault::write_atomic(&p, &encrypt_text(sk, &text)?).is_ok() {
            fatte += 1;
        }
    }
    Ok(fatte)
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
    for p in crate::vault::notes_under(&dir) {
        let bytes = match fs::read(&p) {
            Ok(b) => b,
            Err(_) => continue,
        };
        if !is_encrypted(&bytes) {
            continue;
        }
        // Una nota che non si decifra viene saltata, non distrutta.
        let Ok(text) = decrypt_any(&keys, &bytes) else { continue };
        if crate::vault::write_atomic(&p, text.as_bytes()).is_ok() {
            fatte += 1;
        }
    }
    Ok(fatte)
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
    fs::copy(&src, &dest).map_err(|e| e.to_string())?;
    Ok(())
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
mod tests {
    //! Test di ciò che vive qui: lo stato in memoria e le operazioni che
    //! toccano il vault. Il formato è provato nel crate `foxnote-crypto`.
    use super::*;
    use foxnote_crypto::{decrypt_any, encrypt_text, init_keyfile, unwrap_all, SessionKey, KEY_ID_LEN};
    use std::path::PathBuf;

    fn tempdir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("foxnote_app_{name}_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn a_poisoned_lock_does_not_lock_the_user_out_of_the_vault() {
        // Si avvelena il mutex per davvero: un thread va in panico mentre tiene
        // il lock. Con `lock().unwrap()` da qui in poi ogni accesso andrebbe in
        // panico e il vault resterebbe inservibile fino al riavvio dell'app.
        let stato = std::sync::Arc::new(CryptoState::default());
        let master = Zeroizing::new([5u8; KEY_LEN]);
        let mut chiavi = HashMap::new();
        chiavi.insert("ab".repeat(KEY_ID_LEN), master);
        stato.store(chiavi, "ab".repeat(KEY_ID_LEN));

        let s2 = std::sync::Arc::clone(&stato);
        let morto = std::thread::spawn(move || {
            let _guardia = lock_or_recover(&s2.inner);
            panic!("panico deliberato mentre si tiene il lock");
        });
        assert!(morto.join().is_err(), "il thread doveva morire");
        assert!(stato.inner.is_poisoned(), "il mutex non risulta avvelenato");

        // Dopo l'avvelenamento il vault deve restare utilizzabile.
        assert_eq!(stato.key_count(), 1, "le chiavi non si leggono più");
        assert!(stato.unlocked(), "il vault risulta bloccato dopo il panico");
        assert_eq!(stato.keys().len(), 1);
        stato.clear();
        assert_eq!(stato.key_count(), 0, "non si riesce nemmeno a bloccare");
    }

    /// Prepara una cartella con note miste e restituisce (root, chiavi).
    fn vault_misto(nome: &str) -> (PathBuf, KeySet) {
        let dir = tempdir(nome);
        let root = dir.to_string_lossy().to_string();
        init_keyfile(&root, "pw").unwrap();
        let (k, a) = unwrap_all(&root, "pw").unwrap().unwrap();
        let set = key_set(&k, &a);

        let sub = dir.join("sotto");
        fs::create_dir_all(&sub).unwrap();
        fs::write(dir.join("prima.md"), "contenuto uno").unwrap();
        fs::write(sub.join("annidata.md"), "contenuto due").unwrap();
        fs::write(dir.join("immagine.png"), b"\x89PNG").unwrap();
        fs::write(
            dir.join("gia-cifrata.md"),
            encrypt_text(&set[0], "gia protetta").unwrap(),
        )
        .unwrap();
        (dir, set)
    }

    #[test]
    fn counting_tells_the_user_how_many_notes_will_change() {
        let (dir, _) = vault_misto("conteggio");
        let (chiare, cifrate) = crypto_count_notes(
            dir.to_string_lossy().into(),
            dir.to_string_lossy().into(),
        )
        .unwrap();
        assert_eq!((chiare, cifrate), (2, 1), "il conteggio non torna");
    }

    #[test]
    fn encrypting_a_folder_covers_subfolders_and_skips_the_rest() {
        let (dir, set) = vault_misto("cartella_cifra");
        let root = dir.to_string_lossy().to_string();

        // Il comando prende lo stato Tauri, quindi si prova la logica per parti:
        // qui si replica ciò che fa, sulle stesse funzioni.
        let mut fatte = 0;
        for p in crate::vault::notes_under(&root) {
            let b = fs::read(&p).unwrap();
            if is_encrypted(&b) {
                continue;
            }
            let t = String::from_utf8(b).unwrap();
            crate::vault::write_atomic(&p, &encrypt_text(&set[0], &t).unwrap()).unwrap();
            fatte += 1;
        }
        assert_eq!(fatte, 2, "non ha cifrato tutte e sole le note in chiaro");

        // Le note sono cifrate, anche quella annidata.
        for p in crate::vault::notes_under(&root) {
            assert!(is_encrypted(&fs::read(&p).unwrap()), "{p:?} non è cifrata");
        }
        // L'immagine non è stata toccata.
        assert_eq!(fs::read(dir.join("immagine.png")).unwrap(), b"\x89PNG");
        // E la nota già cifrata non è stata ricifrata due volte.
        let doppia = fs::read(dir.join("gia-cifrata.md")).unwrap();
        assert_eq!(decrypt_any(&set, &doppia).unwrap(), "gia protetta");
    }

    #[test]
    fn a_note_that_cannot_be_decrypted_is_skipped_not_destroyed() {
        // Il caso pericoloso della decifratura di massa: una nota cifrata con
        // una chiave che non c'è più. Va saltata, mai riscritta.
        let (dir, set) = vault_misto("cartella_decifra");
        let estranea = dir.join("estranea.md");
        let altra = SessionKey {
            id: [0x99; KEY_ID_LEN],
            key: Zeroizing::new([7u8; KEY_LEN]),
        };
        fs::write(&estranea, encrypt_text(&altra, "roba di un altro vault").unwrap()).unwrap();
        let prima = fs::read(&estranea).unwrap();

        let mut fatte = 0;
        for p in crate::vault::notes_under(&dir.to_string_lossy()) {
            let b = fs::read(&p).unwrap();
            if !is_encrypted(&b) {
                continue;
            }
            let Ok(t) = decrypt_any(&set, &b) else { continue };
            crate::vault::write_atomic(&p, t.as_bytes()).unwrap();
            fatte += 1;
        }

        assert_eq!(fatte, 1, "doveva decifrare solo quella che sa aprire");
        assert_eq!(
            fs::read(&estranea).unwrap(),
            prima,
            "una nota non decifrabile è stata riscritta"
        );
    }

}
