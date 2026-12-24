//! Test di ciò che vive nel modulo crypto: lo stato in memoria e le
//! operazioni che toccano il vault. Il formato è provato nel crate
//! `foxnote-crypto`, separato e fuzzato; qui si prova l'integrazione.
use super::*;
use crate::test_dir::TestDir;
use foxnote_crypto::{decrypt_any, encrypt_text, init_keyfile, unwrap_all, SessionKey, KEY_ID_LEN};

fn tempdir(name: &str) -> TestDir {
    TestDir::new(&format!("foxnote_app_{name}"))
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
fn vault_misto(nome: &str) -> (TestDir, KeySet) {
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
    let (chiare, cifrate) =
        crypto_count_notes(dir.to_string_lossy().into(), dir.to_string_lossy().into()).unwrap();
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
    fs::write(
        &estranea,
        encrypt_text(&altra, "roba di un altro vault").unwrap(),
    )
    .unwrap();
    let prima = fs::read(&estranea).unwrap();

    let mut fatte = 0;
    for p in crate::vault::notes_under(&dir) {
        let b = fs::read(&p).unwrap();
        if !is_encrypted(&b) {
            continue;
        }
        let Ok(t) = decrypt_any(&set, &b) else {
            continue;
        };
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

// The save dialog lets the user pick any file, the keyfile itself included:
// copying a file onto itself may truncate it, and the key is then gone.
#[test]
fn exporting_the_keyfile_onto_itself_keeps_it() {
    let root = tempdir("export_onto_itself");
    let r = root.to_string_lossy().to_string();
    init_keyfile(&r, "pw").unwrap();
    let before = fs::read(keyfile_path(&r)).unwrap();
    let dest = keyfile_path(&r).to_string_lossy().to_string();
    let res = crypto_export_keyfile(r.clone(), dest);
    assert_eq!(
        fs::read(keyfile_path(&r)).unwrap(),
        before,
        "keyfile damaged"
    );
    assert!(res.is_err());
}

#[test]
fn exporting_the_keyfile_writes_an_identical_copy() {
    let root = tempdir("export_copy");
    let r = root.to_string_lossy().to_string();
    init_keyfile(&r, "pw").unwrap();
    let dest = root.join("backup.json");
    fs::write(&dest, "vecchio backup").unwrap();
    crypto_export_keyfile(r.clone(), dest.to_string_lossy().into()).unwrap();
    assert_eq!(
        fs::read(&dest).unwrap(),
        fs::read(keyfile_path(&r)).unwrap()
    );
}

#[test]
fn a_folder_with_a_note_left_behind_is_not_reported_as_done() {
    assert_eq!(super::folder_outcome(3, 0, "restano in chiaro"), Ok(3));
    let err = super::folder_outcome(2, 1, "restano in chiaro").unwrap_err();
    assert!(err.contains("1 restano in chiaro"), "{err}");
}
