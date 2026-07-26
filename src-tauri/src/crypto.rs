// Cifratura opzionale delle note, scelta nota per nota.
//
// Il principio di FoxNote è che le note sono file markdown normali in una
// cartella dell'utente. Cifrare tutto (come fa Joplin, che deve proteggere una
// sincronizzazione su server non fidati) butterebbe via il motivo per cui l'app
// è fatta così. Qui si cifra solo ciò che l'utente sceglie, e il file mantiene
// il suo nome `.md`: è il *contenuto* a diventare una busta binaria.
//
// Due livelli di chiave:
//
//     password → Argon2id(salt) → KEK ──cifra──> master key (32 B) ──cifra──> le note
//
// Il livello intermedio non è decorativo: senza di esso ogni cambio password
// significherebbe ricifrare l'intero vault. Con esso si riavvolge una sola chiave.
//
// Algoritmi: Argon2id (resistente al cracking su GPU, a differenza di PBKDF2) e
// XChaCha20-Poly1305 (nonce da 192 bit, così con molti file il riuso del nonce
// smette di essere un rischio da sorvegliare). Joplin usa PBKDF2 + AES-GCM per
// un vincolo suo — la Web Crypto API — che qui non esiste, perché si cifra in Rust.

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use argon2::Argon2;
use base64::Engine;
use chacha20poly1305::aead::rand_core::RngCore;
use chacha20poly1305::aead::{Aead, OsRng};
use chacha20poly1305::{Key, KeyInit, XChaCha20Poly1305, XNonce};
use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

/// Intestazione di una nota cifrata: `MAGIC` + versione del formato.
/// La sonda è sul contenuto, non sul nome del file, così l'estensione resta `.md`
/// e nulla nel resto dell'app deve sapere della cifratura.
const MAGIC: &[u8] = b"FOXENC";
const VERSION: u8 = 1;
const HEADER_LEN: usize = MAGIC.len() + 1;
const NONCE_LEN: usize = 24;
pub(crate) const KEY_LEN: usize = 32;
const SALT_LEN: usize = 16;

/// Il keyfile del vault. Nome nascosto: `build_tree` e tutte le scansioni
/// `WalkDir` saltano già i nomi che iniziano con `.`, quindi non compare
/// nell'albero né nella ricerca.
const KEYFILE: &str = ".foxnote-key";

/// Lunghezza dell'identificatore di una master key.
pub(crate) const KEY_ID_LEN: usize = 16;

/// Una master key avvolta, con il suo identificatore.
///
/// L'identificatore serve a sapere *quale* chiave ha cifrato una nota, ed è
/// quello che rende possibile ruotare la chiave del vault senza ricifrare
/// niente: le note vecchie continuano a nominare la chiave vecchia, che resta
/// nel keyfile. Joplin fa esattamente così, ed è il motivo per cui riesce a
/// cambiare chiave su archivi enormi.
#[derive(Serialize, Deserialize, Clone)]
struct WrappedKey {
    id: String,
    created: String,
    salt: String,
    nonce: String,
    wrapped: String,
}

/// Contenuto del keyfile v2. **Non contiene né la password né le master key in
/// chiaro**: solo i sali della derivazione e le chiavi avvolte.
#[derive(Serialize, Deserialize)]
struct KeyFile {
    v: u32,
    kdf: String,
    m: u32,
    t: u32,
    p: u32,
    /// La chiave con cui si cifra da adesso in poi.
    active: String,
    /// Tutte le chiavi mai usate: servono a leggere le note vecchie.
    keys: Vec<WrappedKey>,
}

/// Il keyfile v1: una chiave sola, senza identificatore. Si legge ancora, e si
/// migra in memoria alla struttura nuova.
#[derive(Deserialize)]
struct KeyFileV1 {
    v: u32,
    kdf: String,
    salt: String,
    nonce: String,
    wrapped: String,
}

/// Le master key vivono solo qui, in memoria, per la durata della sessione.
/// `Zeroizing` le azzera quando vengono rilasciate.
#[derive(Default)]
pub struct CryptoState {
    inner: Mutex<Session>,
}

#[derive(Default)]
struct Session {
    /// id esadecimale → chiave in chiaro. Tutte quelle che il keyfile conteneva.
    keys: HashMap<String, Zeroizing<[u8; KEY_LEN]>>,
    /// L'id con cui cifrare le note nuove.
    active: Option<String>,
}

#[derive(Serialize)]
pub struct CryptoStatus {
    has_keyfile: bool,
    unlocked: bool,
    /// Quante master key contiene il vault: >1 dopo una rotazione.
    key_count: usize,
}

fn b64(bytes: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

fn unb64(s: &str) -> Result<Vec<u8>, String> {
    base64::engine::general_purpose::STANDARD
        .decode(s)
        .map_err(|_| "Keyfile danneggiato".to_string())
}

fn keyfile_path(root: &str) -> PathBuf {
    Path::new(root).join(KEYFILE)
}

fn random_bytes(buf: &mut [u8]) {
    OsRng.fill_bytes(buf);
}

fn cipher(key: &[u8; KEY_LEN]) -> XChaCha20Poly1305 {
    XChaCha20Poly1305::new(Key::from_slice(key))
}

/// Cifra `plain` con `key` e `nonce`. Il tag Poly1305 è in coda al ciphertext.
fn seal(key: &[u8; KEY_LEN], nonce: &[u8; NONCE_LEN], plain: &[u8]) -> Result<Vec<u8>, String> {
    cipher(key)
        .encrypt(XNonce::from_slice(nonce), plain)
        .map_err(|_| "Cifratura non riuscita".to_string())
}

/// L'inverso di `seal`. Fallisce se il tag non torna: è il punto dell'AEAD, e
/// l'errore è volutamente generico — non deve dire *perché* non torna.
fn open(key: &[u8; KEY_LEN], nonce: &[u8; NONCE_LEN], ct: &[u8]) -> Result<Vec<u8>, String> {
    cipher(key)
        .decrypt(XNonce::from_slice(nonce), ct)
        .map_err(|_| "Dati cifrati non validi o password errata".to_string())
}

/// Deriva la chiave di avvolgimento dalla password con Argon2id.
/// I parametri sono i default del crate, che sono quelli raccomandati da OWASP
/// (19 MiB di memoria, 2 iterazioni, parallelismo 1).
fn derive_kek(password: &str, salt: &[u8]) -> Result<Zeroizing<[u8; KEY_LEN]>, String> {
    let mut kek = Zeroizing::new([0u8; KEY_LEN]);
    Argon2::default()
        .hash_password_into(password.as_bytes(), salt, kek.as_mut())
        .map_err(|_| "Derivazione della chiave non riuscita".to_string())?;
    Ok(kek)
}

fn default_params() -> (u32, u32, u32) {
    let p = argon2::Params::DEFAULT;
    (p.m_cost(), p.t_cost(), p.p_cost())
}

// ---- Formato delle note ----

/// True se il contenuto è una nota cifrata da FoxNote, **di qualunque versione**.
///
/// Deve guardare solo il magic, mai la versione. Se pretendesse la versione
/// esatta, una nota scritta da una FoxNote più recente non risulterebbe cifrata,
/// e `write_note` la sovrascriverebbe in chiaro distruggendola: il file sembra
/// testo, quindi viene trattato come testo. Riconoscere la busta e *poi*
/// rifiutarsi di decifrarla è l'unico ordine sicuro.
pub fn is_encrypted(bytes: &[u8]) -> bool {
    bytes.len() >= HEADER_LEN && bytes.starts_with(MAGIC)
}

/// La versione del formato dichiarata dalla busta.
fn envelope_version(bytes: &[u8]) -> Option<u8> {
    is_encrypted(bytes).then(|| bytes[MAGIC.len()])
}

/// Le versioni di busta che questa build sa leggere **e** riscrivere.
/// Aggiungere qui, mai togliere.
const SUPPORTED_VERSIONS: &[u8] = &[1];

/// True se la busta è di una versione che sappiamo gestire.
///
/// Serve a chi *scrive*: su una nota di versione sconosciuta non si può
/// riscrivere nulla, nemmeno ricifrandola col formato che conosciamo, perché
/// sarebbe comunque distruggere il contenuto originale.
pub fn is_supported(bytes: &[u8]) -> bool {
    envelope_version(bytes).is_some_and(|v| SUPPORTED_VERSIONS.contains(&v))
}

/// Trasforma il testo di una nota nella sua busta cifrata.
/// Il nonce è casuale a ogni scrittura: cifrare due volte lo stesso testo
/// produce byte diversi.
pub fn encrypt_text(key: &[u8; KEY_LEN], text: &str) -> Result<Vec<u8>, String> {
    let mut nonce = [0u8; NONCE_LEN];
    random_bytes(&mut nonce);
    let ct = seal(key, &nonce, text.as_bytes())?;
    let mut out = Vec::with_capacity(HEADER_LEN + NONCE_LEN + ct.len());
    out.extend_from_slice(MAGIC);
    out.push(VERSION);
    out.extend_from_slice(&nonce);
    out.extend_from_slice(&ct);
    Ok(out)
}

/// Le master key aperte in questa sessione, l'attiva per prima.
pub type KeySet = Vec<Zeroizing<[u8; KEY_LEN]>>;

/// Decifra provando ogni chiave disponibile.
///
/// Una nota cifrata prima di una rotazione nomina una chiave che non è più
/// quella attiva, e nel formato v1 non la nomina affatto: si prova finché una
/// autentica. Le chiavi sono poche e il tag scarta subito quelle sbagliate,
/// quindi il costo è trascurabile.
pub fn decrypt_any(keys: &KeySet, bytes: &[u8]) -> Result<String, String> {
    let mut last = "Il vault è bloccato".to_string();
    for k in keys {
        match decrypt_text(k, bytes) {
            Ok(text) => return Ok(text),
            Err(e) => last = e,
        }
    }
    Err(last)
}

/// L'inverso di `encrypt_text`, che smista sulla versione dichiarata dalla busta.
///
/// Ogni versione mai scritta deve restare leggibile per sempre: è il motivo per
/// cui il numero sta dentro il file. Joplin tiene vivi dieci metodi di
/// cifratura per la stessa ragione. Una versione **sconosciuta** non è un errore
/// di dati: è un file scritto da una FoxNote più nuova, e va detto così.
pub fn decrypt_text(key: &[u8; KEY_LEN], bytes: &[u8]) -> Result<String, String> {
    match envelope_version(bytes) {
        Some(1) => decrypt_v1(key, bytes),
        Some(v) => Err(format!(
            "Nota cifrata in formato v{v}: è stata scritta da una versione più \
             recente di FoxNote. Aggiorna l'app per aprirla."
        )),
        None => Err("Non è una nota cifrata".into()),
    }
}

fn decrypt_v1(key: &[u8; KEY_LEN], bytes: &[u8]) -> Result<String, String> {
    if bytes.len() < HEADER_LEN + NONCE_LEN {
        return Err("Nota cifrata danneggiata".into());
    }
    let mut nonce = [0u8; NONCE_LEN];
    nonce.copy_from_slice(&bytes[HEADER_LEN..HEADER_LEN + NONCE_LEN]);
    let plain = open(key, &nonce, &bytes[HEADER_LEN + NONCE_LEN..])?;
    String::from_utf8(plain).map_err(|_| "Nota cifrata danneggiata".to_string())
}

// ---- Keyfile ----

/// Legge il keyfile, migrando in memoria quello v1 alla forma nuova.
/// Il file su disco resta v1 finché non c'è motivo di riscriverlo.
fn read_keyfile(root: &str) -> Result<KeyFile, String> {
    let raw = fs::read_to_string(keyfile_path(root))
        .map_err(|_| "Questo vault non ha la cifratura attiva".to_string())?;

    // v2: l'elenco di chiavi.
    if let Ok(kf) = serde_json::from_str::<KeyFile>(&raw) {
        if kf.v == 2 && kf.kdf == "argon2id" {
            return Ok(kf);
        }
    }
    // v1: chiave sola, senza identificatore. Le si assegna l'id convenzionale
    // di sotto, che è lo stesso che le note v1 non nominano.
    let old: KeyFileV1 =
        serde_json::from_str(&raw).map_err(|_| "Keyfile danneggiato".to_string())?;
    if old.v != 1 || old.kdf != "argon2id" {
        return Err("Keyfile scritto da una versione più recente di FoxNote".into());
    }
    let (m, t, p) = default_params();
    Ok(KeyFile {
        v: 2,
        kdf: "argon2id".into(),
        m,
        t,
        p,
        active: LEGACY_KEY_ID.into(),
        keys: vec![WrappedKey {
            id: LEGACY_KEY_ID.into(),
            created: "0".into(),
            salt: old.salt,
            nonce: old.nonce,
            wrapped: old.wrapped,
        }],
    })
}

/// L'identificatore dato alla chiave che arriva da un keyfile v1, che un
/// identificatore non ce l'aveva.
const LEGACY_KEY_ID: &str = "00000000000000000000000000000000";

fn now_unix() -> String {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs().to_string())
        .unwrap_or_else(|_| "0".into())
}

/// Avvolge una master key con una KEK derivata dalla password.
/// Sale e nonce sono nuovi a ogni chiamata, anche a parità di password.
fn wrap_key(
    id: &str,
    created: &str,
    password: &str,
    master: &[u8; KEY_LEN],
) -> Result<WrappedKey, String> {
    let mut salt = [0u8; SALT_LEN];
    random_bytes(&mut salt);
    let mut nonce = [0u8; NONCE_LEN];
    random_bytes(&mut nonce);
    let kek = derive_kek(password, &salt)?;
    Ok(WrappedKey {
        id: id.to_string(),
        created: created.to_string(),
        salt: b64(&salt),
        nonce: b64(&nonce),
        wrapped: b64(&seal(&kek, &nonce, master.as_slice())?),
    })
}

/// Apre una chiave avvolta. `Ok(None)` = password errata, senza altri dettagli.
fn unwrap_key(
    wk: &WrappedKey,
    password: &str,
) -> Result<Option<Zeroizing<[u8; KEY_LEN]>>, String> {
    let salt = unb64(&wk.salt)?;
    let nonce_raw = unb64(&wk.nonce)?;
    let wrapped = unb64(&wk.wrapped)?;
    if nonce_raw.len() != NONCE_LEN {
        return Err("Keyfile danneggiato".into());
    }
    let mut nonce = [0u8; NONCE_LEN];
    nonce.copy_from_slice(&nonce_raw);
    let kek = derive_kek(password, &salt)?;
    let Ok(plain) = open(&kek, &nonce, &wrapped) else {
        return Ok(None);
    };
    if plain.len() != KEY_LEN {
        return Err("Keyfile danneggiato".into());
    }
    let mut master = Zeroizing::new([0u8; KEY_LEN]);
    master.copy_from_slice(&plain);
    Ok(Some(master))
}

fn write_keyfile(root: &str, kf: &KeyFile) -> Result<(), String> {
    let json = serde_json::to_string_pretty(kf).map_err(|e| e.to_string())?;
    fs::write(keyfile_path(root), json).map_err(|e| e.to_string())
}

fn new_key_id() -> String {
    let mut id = [0u8; KEY_ID_LEN];
    random_bytes(&mut id);
    id.iter().map(|b| format!("{b:02x}")).collect()
}

/// Crea la cifratura per il vault: master key casuale, avvolta con la password.
/// **Non cifra nessuna nota**: quella è una scelta che l'utente fa nota per nota.
pub fn init_keyfile(root: &str, password: &str) -> Result<(), String> {
    if password.is_empty() {
        return Err("La password non può essere vuota".into());
    }
    if keyfile_path(root).exists() {
        return Err("La cifratura è già attiva su questo vault".into());
    }
    if !Path::new(root).is_dir() {
        return Err("Il vault non esiste".into());
    }
    let mut master = Zeroizing::new([0u8; KEY_LEN]);
    random_bytes(master.as_mut());
    let id = new_key_id();
    let (m, t, p) = default_params();
    let kf = KeyFile {
        v: 2,
        kdf: "argon2id".into(),
        m,
        t,
        p,
        active: id.clone(),
        keys: vec![wrap_key(&id, &now_unix(), password, &master)?],
    };
    write_keyfile(root, &kf)
}

/// Apre **tutte** le chiavi del vault con la password. `Ok(None)` = password
/// errata. Le chiavi vecchie servono a leggere le note cifrate prima di una
/// rotazione: è per questo che non si buttano via.
pub fn unwrap_all(
    root: &str,
    password: &str,
) -> Result<Option<(HashMap<String, Zeroizing<[u8; KEY_LEN]>>, String)>, String> {
    let kf = read_keyfile(root)?;
    let mut keys = HashMap::new();
    for wk in &kf.keys {
        match unwrap_key(wk, password)? {
            Some(k) => {
                keys.insert(wk.id.clone(), k);
            }
            // Una chiave che non si apre con questa password non è
            // necessariamente un errore fatale: la si salta e si va avanti,
            // così una chiave rovinata non rende inaccessibili le altre.
            None => continue,
        }
    }
    if keys.is_empty() {
        return Ok(None);
    }
    Ok(Some((keys, kf.active)))
}

/// La master key attiva, per chi deve solo cifrare. Comoda nei test.
pub fn unwrap_master(
    root: &str,
    password: &str,
) -> Result<Option<Zeroizing<[u8; KEY_LEN]>>, String> {
    Ok(unwrap_all(root, password)?.and_then(|(keys, active)| keys.get(&active).cloned()))
}

/// Cambia la password riavvolgendo **tutte** le chiavi: le note non vengono
/// toccate, ed è esattamente il motivo per cui esiste il doppio livello.
pub fn rewrap(root: &str, old_password: &str, new_password: &str) -> Result<(), String> {
    if new_password.is_empty() {
        return Err("La nuova password non può essere vuota".into());
    }
    let Some((keys, active)) = unwrap_all(root, old_password)? else {
        return Err("Password attuale errata".into());
    };
    let old = read_keyfile(root)?;
    let mut wrapped = Vec::with_capacity(keys.len());
    for wk in &old.keys {
        if let Some(k) = keys.get(&wk.id) {
            wrapped.push(wrap_key(&wk.id, &wk.created, new_password, k)?);
        }
    }
    let (m, t, p) = default_params();
    write_keyfile(
        root,
        &KeyFile { v: 2, kdf: "argon2id".into(), m, t, p, active, keys: wrapped },
    )
}

/// Aggiunge una master key nuova e la rende attiva, **senza toccare le note**:
/// quelle vecchie continuano a nominare la chiave vecchia, che resta nel
/// keyfile e continua ad aprirle. È la rotazione che Joplin permette e che
/// senza identificatore nella busta sarebbe impossibile.
pub fn rotate_key(root: &str, password: &str) -> Result<String, String> {
    let Some((keys, _)) = unwrap_all(root, password)? else {
        return Err("Password errata".into());
    };
    let mut old = read_keyfile(root)?;
    let mut master = Zeroizing::new([0u8; KEY_LEN]);
    random_bytes(master.as_mut());
    let id = new_key_id();
    // Riavvolge le esistenti con la stessa password e aggiunge la nuova.
    let mut wrapped = Vec::with_capacity(old.keys.len() + 1);
    for wk in old.keys.drain(..) {
        if keys.contains_key(&wk.id) {
            wrapped.push(wk);
        }
    }
    wrapped.push(wrap_key(&id, &now_unix(), password, &master)?);
    let (m, t, p) = default_params();
    write_keyfile(
        root,
        &KeyFile {
            v: 2,
            kdf: "argon2id".into(),
            m,
            t,
            p,
            active: id.clone(),
            keys: wrapped,
        },
    )?;
    Ok(id)
}

// ---- Stato di sessione ----

impl CryptoState {
    fn store(&self, keys: HashMap<String, Zeroizing<[u8; KEY_LEN]>>, active: String) {
        let mut s = self.inner.lock().unwrap();
        s.keys = keys;
        s.active = Some(active);
    }

    /// Azzera le chiavi: `Zeroizing` sovrascrive la memoria quando i valori
    /// sostituiti vengono rilasciati.
    fn clear(&self) {
        let mut s = self.inner.lock().unwrap();
        s.keys.clear();
        s.active = None;
    }

    /// La chiave con cui cifrare le note nuove, se il vault è sbloccato.
    pub fn key(&self) -> Option<Zeroizing<[u8; KEY_LEN]>> {
        let s = self.inner.lock().unwrap();
        s.active.as_ref().and_then(|a| s.keys.get(a).cloned())
    }

    /// L'insieme delle chiavi aperte: serve a *leggere* note cifrate con una
    /// chiave che non è più quella attiva.
    pub fn keys(&self) -> Vec<Zeroizing<[u8; KEY_LEN]>> {
        let s = self.inner.lock().unwrap();
        // L'attiva per prima: è quella che aprirà quasi tutte le note.
        let mut out: Vec<_> = s.active.as_ref().and_then(|a| s.keys.get(a).cloned()).into_iter().collect();
        out.extend(
            s.keys
                .iter()
                .filter(|(id, _)| Some(*id) != s.active.as_ref())
                .map(|(_, k)| k.clone()),
        );
        out
    }

    fn key_count(&self) -> usize {
        self.inner.lock().unwrap().keys.len()
    }
}

// ---- Comandi ----

#[tauri::command]
pub fn crypto_status(root: String, state: tauri::State<'_, CryptoState>) -> CryptoStatus {
    CryptoStatus {
        has_keyfile: keyfile_path(&root).exists(),
        unlocked: state.key().is_some(),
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
    let key = state.key().ok_or("Il vault è bloccato")?;
    crate::vault::assert_within(Path::new(&root), Path::new(&path))?;
    let bytes = fs::read(&path).map_err(|e| e.to_string())?;
    if is_encrypted(&bytes) {
        return Ok(()); // già cifrata: non ricifrare, sarebbe solo rumore su git
    }
    let text = String::from_utf8(bytes).map_err(|_| "La nota non è testo".to_string())?;
    let sealed = encrypt_text(&key, &text)?;
    fs::write(&path, sealed).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn crypto_decrypt_note(
    root: String,
    path: String,
    state: tauri::State<'_, CryptoState>,
) -> Result<(), String> {
    let key = state.key().ok_or("Il vault è bloccato")?;
    crate::vault::assert_within(Path::new(&root), Path::new(&path))?;
    let bytes = fs::read(&path).map_err(|e| e.to_string())?;
    if !is_encrypted(&bytes) {
        return Ok(());
    }
    let text = decrypt_text(&key, &bytes)?;
    fs::write(&path, text).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tempdir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("foxnote_crypto_{name}_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// Lo stesso fixture ostile usato in vault.rs: accenti, emoji, apostrofi,
    /// CRLF e un corpo abbastanza lungo da attraversare più blocchi del cifrario.
    fn tricky_content() -> String {
        format!(
            "# Città più però\r\nRiga con spazi in fondo   \nEmoji 🦊 e apostrofo dell'utente\n{}\n",
            "x".repeat(5000)
        )
    }

    fn key_of(root: &str, password: &str) -> [u8; KEY_LEN] {
        *unwrap_master(root, password).unwrap().unwrap()
    }

    /// Genera i fixture v1 con il codice *attuale*. Da eseguire una volta sola
    /// con `cargo test genera_fixture_v1 -- --ignored`, prima di cambiare il
    /// formato: dopo non sarebbe più possibile produrre un v1 autentico.
    #[test]
    #[ignore]
    fn genera_fixture_v1() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures");
        fs::create_dir_all(&dir).unwrap();
        let root = dir.to_string_lossy().to_string();
        let _ = fs::remove_file(keyfile_path(&root));
        init_keyfile(&root, "password-del-fixture").unwrap();
        let key = key_of(&root, "password-del-fixture");
        fs::write(
            dir.join("nota-v1.bin"),
            encrypt_text(&key, &fixture_plaintext()).unwrap(),
        )
        .unwrap();
    }

    /// Il testo esatto che il fixture v1 deve restituire, per sempre.
    fn fixture_plaintext() -> String {
        "# Nota storica\nAccenti àèìòù, emoji 🦊, apostrofo dell'utente.\nRiga finale.\n".into()
    }

    #[test]
    fn encrypt_then_decrypt_returns_the_exact_same_text() {
        let key = [7u8; KEY_LEN];
        let text = tricky_content();
        let sealed = encrypt_text(&key, &text).unwrap();
        assert_eq!(
            decrypt_text(&key, &sealed).unwrap(),
            text,
            "il contenuto è cambiato durante il giro"
        );
    }

    #[test]
    fn the_ciphertext_does_not_contain_the_plaintext() {
        let key = [9u8; KEY_LEN];
        let sealed = encrypt_text(&key, "parola d'ordine segretissima").unwrap();
        let needle = b"segretissima";
        assert!(
            !sealed.windows(needle.len()).any(|w| w == needle),
            "il testo in chiaro si legge dentro il file cifrato"
        );
    }

    #[test]
    fn a_tampered_ciphertext_is_rejected() {
        // È il punto dell'AEAD: se il tag non protegge, la cifratura non serve a
        // niente. Si prova sia sul corpo sia sul tag in coda.
        let key = [3u8; KEY_LEN];
        let sealed = encrypt_text(&key, "contenuto autentico").unwrap();

        let mut body = sealed.clone();
        let mid = HEADER_LEN + NONCE_LEN + 2;
        body[mid] ^= 0x01;
        assert!(decrypt_text(&key, &body).is_err(), "corpo manomesso accettato");

        let mut tag = sealed.clone();
        let last = tag.len() - 1;
        tag[last] ^= 0x01;
        assert!(decrypt_text(&key, &tag).is_err(), "tag manomesso accettato");

        let mut nonce = sealed.clone();
        nonce[HEADER_LEN] ^= 0x01;
        assert!(decrypt_text(&key, &nonce).is_err(), "nonce manomesso accettato");
    }

    #[test]
    fn a_different_key_cannot_read_the_note() {
        let sealed = encrypt_text(&[1u8; KEY_LEN], "roba mia").unwrap();
        assert!(decrypt_text(&[2u8; KEY_LEN], &sealed).is_err());
    }

    #[test]
    fn every_write_uses_a_fresh_nonce() {
        let key = [5u8; KEY_LEN];
        let a = encrypt_text(&key, "stesso identico testo").unwrap();
        let b = encrypt_text(&key, "stesso identico testo").unwrap();
        assert_ne!(a, b, "due cifrature dello stesso testo sono uguali");
        assert_ne!(
            a[HEADER_LEN..HEADER_LEN + NONCE_LEN],
            b[HEADER_LEN..HEADER_LEN + NONCE_LEN],
            "nonce riusato"
        );
    }

    #[test]
    fn is_encrypted_does_not_mistake_a_markdown_note() {
        assert!(!is_encrypted(b"# Una nota normale\n"));
        assert!(!is_encrypted(b""));
        assert!(!is_encrypted(b"FOXENC")); // magic senza byte di versione
        assert!(is_encrypted(b"FOXENC\x01........"));
    }

    #[test]
    fn a_note_from_a_newer_foxnote_is_recognised_as_encrypted() {
        // Il punto: una busta di versione futura deve risultare CIFRATA, non
        // testo. Se `is_encrypted` la rifiutasse, `write_note` la scriverebbe in
        // chiaro sopra e la distruggerebbe.
        let futura = b"FOXENC\x7f qualunque cosa venga dopo";
        assert!(is_encrypted(futura), "una busta futura non è stata riconosciuta");

        let err = decrypt_text(&[0u8; KEY_LEN], futura).unwrap_err();
        assert!(
            err.contains("più recente"),
            "l'errore non spiega che serve aggiornare: {err}"
        );
    }

    #[test]
    fn a_v1_note_written_by_an_older_foxnote_still_opens() {
        // Fixture generato con il codice di v0.2.0 e messo sotto controllo di
        // versione: è la sola prova che il formato v1 resta leggibile. Va
        // aggiunto un fixture nuovo a ogni versione del formato, mai sostituito.
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures");
        let root = dir.to_string_lossy().to_string();
        let master = unwrap_master(&root, "password-del-fixture")
            .expect("keyfile del fixture illeggibile")
            .expect("la password del fixture non apre più il keyfile");
        let bytes = fs::read(dir.join("nota-v1.bin")).unwrap();

        assert_eq!(envelope_version(&bytes), Some(1), "il fixture non è più v1");
        assert_eq!(
            decrypt_text(&master, &bytes).unwrap(),
            fixture_plaintext(),
            "una nota v1 non si legge più: compatibilità all'indietro rotta"
        );
    }

    #[test]
    fn a_wrong_password_reveals_nothing() {
        let dir = tempdir("wrong_password");
        let root = dir.to_string_lossy().to_string();
        init_keyfile(&root, "quella giusta").unwrap();

        let got = unwrap_master(&root, "quella sbagliata").unwrap();
        assert!(got.is_none(), "password errata accettata");

        // Il keyfile su disco non deve contenere né la password né la chiave.
        let raw = fs::read_to_string(keyfile_path(&root)).unwrap();
        assert!(!raw.contains("quella giusta"), "la password è finita nel keyfile");
        let master = key_of(&root, "quella giusta");
        assert!(
            !raw.contains(&b64(&master)),
            "la master key è nel keyfile in chiaro"
        );
    }

    #[test]
    fn init_refuses_to_overwrite_an_existing_keyfile() {
        // Sovrascrivere il keyfile renderebbe illeggibili tutte le note già cifrate.
        let dir = tempdir("no_overwrite");
        let root = dir.to_string_lossy().to_string();
        init_keyfile(&root, "prima").unwrap();
        assert!(init_keyfile(&root, "seconda").is_err());
        assert!(unwrap_master(&root, "prima").unwrap().is_some());
    }

    #[test]
    fn notes_survive_a_password_change() {
        // La prova che il doppio livello di chiave funziona: si riavvolge solo la
        // master key, quindi le note cifrate prima restano leggibili dopo.
        let dir = tempdir("cambio password");
        let root = dir.to_string_lossy().to_string();
        init_keyfile(&root, "vecchia").unwrap();

        let text = tricky_content();
        let sealed = encrypt_text(&key_of(&root, "vecchia"), &text).unwrap();

        rewrap(&root, "vecchia", "nuova").unwrap();

        assert!(
            unwrap_master(&root, "vecchia").unwrap().is_none(),
            "la vecchia password apre ancora il vault"
        );
        assert_eq!(
            decrypt_text(&key_of(&root, "nuova"), &sealed).unwrap(),
            text,
            "dopo il cambio password la nota non si legge più"
        );
    }

    // ---- Più chiavi e rotazione ----

    #[test]
    fn rotating_the_key_leaves_the_old_notes_readable() {
        // È tutto il punto del multi-chiave: si cambia la chiave con cui si
        // cifra da adesso in poi, senza ricifrare niente di ciò che c'è già.
        let dir = tempdir("rotazione");
        let root = dir.to_string_lossy().to_string();
        init_keyfile(&root, "pw").unwrap();

        let vecchia = key_of(&root, "pw");
        let testo = tricky_content();
        let nota_prima = encrypt_text(&vecchia, &testo).unwrap();

        let nuovo_id = rotate_key(&root, "pw").unwrap();

        let (keys, active) = unwrap_all(&root, "pw").unwrap().unwrap();
        assert_eq!(active, nuovo_id, "la chiave nuova non è quella attiva");
        assert_eq!(keys.len(), 2, "la chiave vecchia è stata buttata via");

        let set: KeySet = {
            let mut v = vec![keys.get(&active).unwrap().clone()];
            v.extend(keys.iter().filter(|(k, _)| **k != active).map(|(_, k)| k.clone()));
            v
        };
        assert_eq!(
            decrypt_any(&set, &nota_prima).unwrap(),
            testo,
            "dopo la rotazione le note vecchie non si leggono più"
        );

        // E la chiave attiva è davvero diversa da prima.
        assert_ne!(*keys.get(&active).unwrap().as_ref(), vecchia);
    }

    #[test]
    fn notes_survive_a_password_change_after_a_rotation() {
        // Il cambio password deve riavvolgere *tutte* le chiavi, non solo
        // l'attiva: altrimenti le note pre-rotazione diventano illeggibili.
        let dir = tempdir("rotazione e password");
        let root = dir.to_string_lossy().to_string();
        init_keyfile(&root, "prima").unwrap();
        let vecchia = key_of(&root, "prima");
        let nota = encrypt_text(&vecchia, "roba di prima").unwrap();

        rotate_key(&root, "prima").unwrap();
        rewrap(&root, "prima", "dopo").unwrap();

        let (keys, active) = unwrap_all(&root, "dopo").unwrap().unwrap();
        assert_eq!(keys.len(), 2, "una chiave si è persa nel cambio password");
        let set: KeySet = {
            let mut v = vec![keys.get(&active).unwrap().clone()];
            v.extend(keys.iter().filter(|(k, _)| **k != active).map(|(_, k)| k.clone()));
            v
        };
        assert_eq!(decrypt_any(&set, &nota).unwrap(), "roba di prima");
    }

    #[test]
    fn a_v1_keyfile_is_migrated_and_keeps_working() {
        // Il keyfile del fixture è v1: deve aprirsi, ricevere l'id
        // convenzionale, e la sua nota deve restare leggibile.
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures");
        let root = dir.to_string_lossy().to_string();
        let (keys, active) = unwrap_all(&root, "password-del-fixture").unwrap().unwrap();
        assert_eq!(keys.len(), 1);
        assert_eq!(active, LEGACY_KEY_ID, "la chiave v1 non ha l'id convenzionale");

        let bytes = fs::read(dir.join("nota-v1.bin")).unwrap();
        let set: KeySet = vec![keys.get(&active).unwrap().clone()];
        assert_eq!(decrypt_any(&set, &bytes).unwrap(), fixture_plaintext());
    }

    #[test]
    fn decrypt_any_gives_up_cleanly_when_no_key_fits() {
        let sealed = encrypt_text(&[1u8; KEY_LEN], "roba").unwrap();
        let sbagliate: KeySet = vec![
            Zeroizing::new([2u8; KEY_LEN]),
            Zeroizing::new([3u8; KEY_LEN]),
        ];
        assert!(decrypt_any(&sbagliate, &sealed).is_err());
        assert!(decrypt_any(&Vec::new(), &sealed).is_err(), "vault bloccato");
    }

    #[test]
    fn changing_the_password_with_the_wrong_old_one_fails() {
        let dir = tempdir("cambio errato");
        let root = dir.to_string_lossy().to_string();
        init_keyfile(&root, "vera").unwrap();
        assert!(rewrap(&root, "falsa", "nuova").is_err());
        assert!(
            unwrap_master(&root, "vera").unwrap().is_some(),
            "il keyfile è stato riscritto malgrado la password errata"
        );
    }

    #[test]
    fn the_master_key_is_random_for_every_vault() {
        let a = tempdir("random_a");
        let b = tempdir("random_b");
        let (ra, rb) = (a.to_string_lossy().to_string(), b.to_string_lossy().to_string());
        init_keyfile(&ra, "stessa password").unwrap();
        init_keyfile(&rb, "stessa password").unwrap();
        assert_ne!(
            key_of(&ra, "stessa password"),
            key_of(&rb, "stessa password"),
            "due vault con la stessa password condividono la master key"
        );
    }

    #[test]
    fn an_empty_password_is_refused() {
        let dir = tempdir("vuota");
        let root = dir.to_string_lossy().to_string();
        assert!(init_keyfile(&root, "").is_err());
        init_keyfile(&root, "buona").unwrap();
        assert!(rewrap(&root, "buona", "").is_err());
    }

    #[test]
    fn a_note_with_a_spaced_filename_round_trips_on_disk() {
        // Il vault reale dell'utente si chiama «cartella senza nome 3».
        let dir = tempdir("cartella senza nome 3");
        let root = dir.to_string_lossy().to_string();
        init_keyfile(&root, "pw").unwrap();
        let key = key_of(&root, "pw");

        let note = dir.join("Nota con spazi e àccenti.md");
        let text = tricky_content();
        fs::write(&note, encrypt_text(&key, &text).unwrap()).unwrap();

        let bytes = fs::read(&note).unwrap();
        assert!(is_encrypted(&bytes));
        assert_eq!(decrypt_text(&key, &bytes).unwrap(), text);
    }
}
