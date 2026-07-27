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
use chacha20poly1305::aead::{Aead, OsRng, Payload};
use chacha20poly1305::{Key, KeyInit, XChaCha20Poly1305, XNonce};
use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

/// Intestazione di una nota cifrata: `MAGIC` + versione del formato.
/// La sonda è sul contenuto, non sul nome del file, così l'estensione resta `.md`
/// e nulla nel resto dell'app deve sapere della cifratura.
const MAGIC: &[u8] = b"FOXENC";
/// La versione con cui si **scrive** oggi. Le precedenti restano leggibili.
const VERSION: u8 = 2;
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

/// Ordina le chiavi aperte con l'attiva per prima: si cifra con la prima e si
/// legge provandole tutte.
fn key_set(keys: &HashMap<String, Zeroizing<[u8; KEY_LEN]>>, active: &str) -> KeySet {
    let mut out = KeySet::new();
    if let Some(k) = keys.get(active) {
        out.push(SessionKey { id: id_bytes(active), key: k.clone() });
    }
    out.extend(
        keys.iter()
            .filter(|(id, _)| id.as_str() != active)
            .map(|(id, k)| SessionKey { id: id_bytes(id), key: k.clone() }),
    );
    out
}

/// Converte l'id esadecimale del keyfile nei 16 byte che finiscono nella busta.
fn id_bytes(hex: &str) -> [u8; KEY_ID_LEN] {
    let mut out = [0u8; KEY_ID_LEN];
    for (i, slot) in out.iter_mut().enumerate() {
        *slot = u8::from_str_radix(hex.get(i * 2..i * 2 + 2).unwrap_or("00"), 16).unwrap_or(0);
    }
    out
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
    seal_aad(key, nonce, plain, &[])
}

/// L'inverso di `seal`. Fallisce se il tag non torna: è il punto dell'AEAD, e
/// l'errore è volutamente generico — non deve dire *perché* non torna.
fn open(key: &[u8; KEY_LEN], nonce: &[u8; NONCE_LEN], ct: &[u8]) -> Result<Vec<u8>, String> {
    open_aad(key, nonce, ct, &[])
}

/// Come `seal`, ma autentica anche `aad`, che resta in chiaro.
fn seal_aad(
    key: &[u8; KEY_LEN],
    nonce: &[u8; NONCE_LEN],
    plain: &[u8],
    aad: &[u8],
) -> Result<Vec<u8>, String> {
    cipher(key)
        .encrypt(XNonce::from_slice(nonce), Payload { msg: plain, aad })
        .map_err(|_| "Cifratura non riuscita".to_string())
}

fn open_aad(
    key: &[u8; KEY_LEN],
    nonce: &[u8; NONCE_LEN],
    ct: &[u8],
    aad: &[u8],
) -> Result<Vec<u8>, String> {
    cipher(key)
        .decrypt(XNonce::from_slice(nonce), Payload { msg: ct, aad })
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
const SUPPORTED_VERSIONS: &[u8] = &[1, 2];

/// Dimensione di un blocco nel formato v2. Come `StringV1` di Joplin.
const CHUNK_SIZE: usize = 64 * 1024;

/// Byte fissi della busta v2, prima dei blocchi:
/// magic(6) + versione(1) + id chiave(16) + numero blocchi(4) + nonce base(24).
const V2_HEADER_LEN: usize = HEADER_LEN + KEY_ID_LEN + 4 + NONCE_LEN;

/// L'identificatore di chiave dichiarato dalla busta, se il formato ce l'ha.
fn envelope_key_id(bytes: &[u8]) -> Option<[u8; KEY_ID_LEN]> {
    if envelope_version(bytes)? != 2 || bytes.len() < V2_HEADER_LEN {
        return None;
    }
    let mut id = [0u8; KEY_ID_LEN];
    id.copy_from_slice(&bytes[HEADER_LEN..HEADER_LEN + KEY_ID_LEN]);
    Some(id)
}

/// Il nonce del blocco `i`: prefisso casuale della busta, ultimi 4 byte usati
/// come contatore. Il prefisso è nuovo a ogni salvataggio, quindi nessun nonce
/// viene mai riusato con la stessa chiave.
fn block_nonce(base: &[u8; NONCE_LEN], i: u32) -> [u8; NONCE_LEN] {
    let mut n = *base;
    n[NONCE_LEN - 4..].copy_from_slice(&i.to_be_bytes());
    n
}

/// I dati autenticati ma non cifrati che accompagnano ogni blocco.
///
/// Blocchi indipendenti aprono un buco che il blocco unico non aveva: ognuno
/// autentica se stesso, quindi si potrebbero riordinare, duplicare o
/// **troncare** senza che nessun tag se ne accorga. Chi para cosa, verificato
/// una mutazione alla volta:
///
/// - **riordino e duplicazione**: li ferma già il nonce, che dipende dalla
///   posizione del blocco. L'indice qui è ridondanza voluta, non il meccanismo
///   principale: serve se un domani la derivazione del nonce cambia.
/// - **rimozione di blocchi in coda**: la ferma il confronto fra i blocchi
///   trovati e il totale dichiarato, in `decrypt_v2`.
/// - **rimozione + totale corretto nell'intestazione**: questo lo ferma solo
///   l'AAD, perché i tag dei blocchi rimasti sarebbero tutti ancora validi.
///   È l'attacco per cui l'AAD esiste davvero.
///
/// Joplin i blocchi li ha ma non li lega così; è il punto in cui conviene non
/// copiarlo.
fn block_aad(key_id: &[u8; KEY_ID_LEN], index: u32, total: u32) -> Vec<u8> {
    let mut aad = Vec::with_capacity(HEADER_LEN + KEY_ID_LEN + 8);
    aad.extend_from_slice(MAGIC);
    aad.push(2);
    aad.extend_from_slice(key_id);
    aad.extend_from_slice(&index.to_be_bytes());
    aad.extend_from_slice(&total.to_be_bytes());
    aad
}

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
pub fn encrypt_text(sk: &SessionKey, text: &str) -> Result<Vec<u8>, String> {
    let data = text.as_bytes();
    let total: u32 = data
        .chunks(CHUNK_SIZE)
        .count()
        .try_into()
        .map_err(|_| "Nota troppo grande".to_string())?;

    let mut base = [0u8; NONCE_LEN];
    random_bytes(&mut base);

    let mut out = Vec::with_capacity(V2_HEADER_LEN + data.len() + 16 * total as usize);
    out.extend_from_slice(MAGIC);
    out.push(VERSION);
    out.extend_from_slice(&sk.id);
    out.extend_from_slice(&total.to_be_bytes());
    out.extend_from_slice(&base);

    for (i, chunk) in data.chunks(CHUNK_SIZE).enumerate() {
        let i = i as u32;
        let ct = seal_aad(
            &sk.key,
            &block_nonce(&base, i),
            chunk,
            &block_aad(&sk.id, i, total),
        )?;
        let len: u32 = ct.len().try_into().map_err(|_| "Blocco troppo grande".to_string())?;
        out.extend_from_slice(&len.to_be_bytes());
        out.extend_from_slice(&ct);
    }
    Ok(out)
}

/// Un blocco della busta v2, già individuato ma non ancora decifrato.
struct Block {
    index: u32,
    ct: Vec<u8>,
}

/// Scorre l'intestazione e i blocchi di una busta v2 senza decifrare nulla.
fn parse_v2(bytes: &[u8]) -> Result<([u8; KEY_ID_LEN], [u8; NONCE_LEN], u32, Vec<Block>), String> {
    if bytes.len() < V2_HEADER_LEN {
        return Err("Nota cifrata danneggiata".into());
    }
    let mut key_id = [0u8; KEY_ID_LEN];
    key_id.copy_from_slice(&bytes[HEADER_LEN..HEADER_LEN + KEY_ID_LEN]);
    let n_off = HEADER_LEN + KEY_ID_LEN;
    let total = u32::from_be_bytes(bytes[n_off..n_off + 4].try_into().unwrap());
    let mut base = [0u8; NONCE_LEN];
    base.copy_from_slice(&bytes[n_off + 4..V2_HEADER_LEN]);

    // Il numero di blocchi arriva dal file e **non è fidato**: non va mai usato
    // per dimensionare un'allocazione. Ogni blocco occupa almeno 4 byte di
    // lunghezza più 16 di tag Poly1305, quindi oltre questa soglia il file
    // dichiara più di quanto possa contenere ed è malformato.
    //
    // Prima si passava `total` a `Vec::with_capacity`: con il campo a
    // 0xFFFFFFFF venivano chiesti 137 GB. Su macOS la riserva è virtuale e non
    // si nota, ma su Windows — che non fa overcommit — l'allocazione fallisce e
    // Rust abortisce il processo. Bastava un byte corrotto in una nota.
    let max_blocchi = (bytes.len() - V2_HEADER_LEN) / (4 + 16);
    if total as usize > max_blocchi {
        return Err("Nota cifrata danneggiata".into());
    }

    let mut blocks = Vec::new();
    let mut pos = V2_HEADER_LEN;
    let mut index = 0u32;
    while pos < bytes.len() {
        if pos + 4 > bytes.len() {
            return Err("Nota cifrata troncata".into());
        }
        let len = u32::from_be_bytes(bytes[pos..pos + 4].try_into().unwrap()) as usize;
        pos += 4;
        if pos + len > bytes.len() {
            return Err("Nota cifrata troncata".into());
        }
        blocks.push(Block { index, ct: bytes[pos..pos + len].to_vec() });
        pos += len;
        index += 1;
    }
    Ok((key_id, base, total, blocks))
}

fn decrypt_v2(key: &[u8; KEY_LEN], bytes: &[u8]) -> Result<String, String> {
    let (key_id, base, total, blocks) = parse_v2(bytes)?;
    // Il numero di blocchi trovati deve corrispondere a quello dichiarato:
    // è la prima difesa contro il troncamento, prima ancora dei tag.
    if blocks.len() as u32 != total {
        return Err("Nota cifrata troncata".into());
    }
    let mut plain = Vec::new();
    for b in &blocks {
        plain.extend_from_slice(&open_aad(
            key,
            &block_nonce(&base, b.index),
            &b.ct,
            &block_aad(&key_id, b.index, total),
        )?);
    }
    String::from_utf8(plain).map_err(|_| "Nota cifrata danneggiata".to_string())
}

/// Una master key aperta, col suo identificatore.
#[derive(Clone)]
pub struct SessionKey {
    pub id: [u8; KEY_ID_LEN],
    pub key: Zeroizing<[u8; KEY_LEN]>,
}

/// Le master key aperte in questa sessione, **l'attiva per prima**.
pub type KeySet = Vec<SessionKey>;

/// Decifra scegliendo la chiave giusta.
///
/// Una busta v2 dice quale chiave l'ha cifrata, quindi si va diretti. Una v1
/// non lo dice, e le note cifrate prima di una rotazione possono nominare una
/// chiave che non è più l'attiva: si prova finché una autentica. Le chiavi sono
/// poche e il tag scarta subito quelle sbagliate, quindi il costo è nullo.
pub fn decrypt_any(keys: &KeySet, bytes: &[u8]) -> Result<String, String> {
    if keys.is_empty() {
        return Err("Il vault è bloccato".into());
    }
    // Se la busta nomina una chiave, quella per prima.
    if let Some(id) = envelope_key_id(bytes) {
        if let Some(sk) = keys.iter().find(|sk| sk.id == id) {
            return decrypt_text(&sk.key, bytes);
        }
        return Err(
            "Questa nota è cifrata con una chiave che non è in questo vault: \
             serve il keyfile con cui è stata scritta."
                .into(),
        );
    }
    let mut last = "Nota cifrata non apribile".to_string();
    for sk in keys {
        match decrypt_text(&sk.key, bytes) {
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
        Some(2) => decrypt_v2(key, bytes),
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

/// Recupera quanto è possibile da una nota v2 danneggiata.
///
/// `decrypt_text` su una nota corrotta fallisce e basta, ed è giusto così:
/// mostrare una nota silenziosamente monca sarebbe peggio del fallimento.
/// Questo invece è un atto esplicito dell'utente, che accetta di vedere un
/// testo con dei buchi — ed è il motivo per cui i blocchi esistono: con la
/// busta unica del formato v1 un solo bit girato faceva perdere tutta la nota,
/// qui se ne perdono al massimo 64 KB.
pub fn recover_text(keys: &KeySet, bytes: &[u8]) -> Result<String, String> {
    if envelope_version(bytes) != Some(2) {
        return Err("Il recupero parziale funziona solo sulle note in formato v2".into());
    }
    let (key_id, base, total, blocks) = parse_v2(bytes)?;
    let sk = keys
        .iter()
        .find(|sk| sk.id == key_id)
        .ok_or("Nessuna chiave di questo vault apre la nota")?;

    let mut out = String::new();
    let mut persi = 0;
    for b in &blocks {
        match open_aad(
            &sk.key,
            &block_nonce(&base, b.index),
            &b.ct,
            &block_aad(&key_id, b.index, total),
        ) {
            Ok(p) => out.push_str(&String::from_utf8_lossy(&p)),
            Err(_) => {
                persi += 1;
                out.push_str(&format!("\n⟨blocco {} illeggibile⟩\n", b.index + 1));
            }
        }
    }
    if persi == 0 && blocks.len() as u32 != total {
        out.push_str("\n⟨la nota è troncata: mancano dei blocchi⟩\n");
    }
    Ok(out)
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

/// Espone l'analisi della busta v2 ai test di proprietà: è il punto dove entra
/// input non fidato, quindi è quello che va messo alla prova.
/// Restituisce (numero dichiarato, numero trovato).
#[cfg(test)]
pub(crate) fn parse_v2_for_test(bytes: &[u8]) -> Result<(u32, usize, usize), String> {
    let (_, _, total, blocks) = parse_v2(bytes)?;
    Ok((total, blocks.len(), V2_HEADER_LEN))
}

#[cfg(test)]
pub(crate) fn unwrap_all_for_test(
    root: &str,
    password: &str,
) -> Result<Option<(HashMap<String, Zeroizing<[u8; KEY_LEN]>>, String)>, String> {
    unwrap_all(root, password)
}

/// La master key attiva, per chi deve solo cifrare. Serve solo ai test: il
/// codice vero passa sempre da `unwrap_all`, perché per *leggere* servono
/// anche le chiavi non più attive.
#[cfg(test)]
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

    /// L'id di prova: le buste v2 lo scrivono e `decrypt_any` lo cerca.
    const TEST_ID: [u8; KEY_ID_LEN] = [0xAB; KEY_ID_LEN];

    /// Impacchetta una chiave grezza nella forma che serve per cifrare.
    fn sk(key: [u8; KEY_LEN]) -> SessionKey {
        SessionKey { id: TEST_ID, key: Zeroizing::new(key) }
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
            encrypt_text(&sk(key), &fixture_plaintext()).unwrap(),
        )
        .unwrap();
    }

    /// Il testo esatto che il fixture v1 deve restituire, per sempre.
    fn fixture_plaintext() -> String {
        "# Nota storica\nAccenti àèìòù, emoji 🦊, apostrofo dell'utente.\nRiga finale.\n".into()
    }

    /// Genera i fixture v2 (keyfile multi-chiave + nota a blocchi), da eseguire
    /// una volta sola come il gemello v1:
    /// `cargo test genera_fixture_v2 -- --ignored`.
    #[test]
    #[ignore]
    fn genera_fixture_v2() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/v2");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let root = dir.to_string_lossy().to_string();
        init_keyfile(&root, "password-del-fixture").unwrap();
        // Due chiavi, così il fixture copre anche la rotazione.
        rotate_key(&root, "password-del-fixture").unwrap();
        let (keys, active) = unwrap_all(&root, "password-del-fixture").unwrap().unwrap();
        let set = key_set(&keys, &active);
        // Nota lunga: più di un blocco, così il fixture esercita la divisione.
        fs::write(
            dir.join("nota-v2.bin"),
            encrypt_text(&set[0], &testo_multiblocco()).unwrap(),
        )
        .unwrap();
    }

    #[test]
    fn encrypt_then_decrypt_returns_the_exact_same_text() {
        let key = [7u8; KEY_LEN];
        let text = tricky_content();
        let sealed = encrypt_text(&sk(key), &text).unwrap();
        assert_eq!(
            decrypt_text(&key, &sealed).unwrap(),
            text,
            "il contenuto è cambiato durante il giro"
        );
    }

    #[test]
    fn the_ciphertext_does_not_contain_the_plaintext() {
        let key = [9u8; KEY_LEN];
        let sealed = encrypt_text(&sk(key), "parola d'ordine segretissima").unwrap();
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
        let sealed = encrypt_text(&sk(key), "contenuto autentico").unwrap();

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
        let sealed = encrypt_text(&sk([1u8; KEY_LEN]), "roba mia").unwrap();
        assert!(decrypt_text(&[2u8; KEY_LEN], &sealed).is_err());
    }

    #[test]
    fn every_write_uses_a_fresh_nonce() {
        let key = [5u8; KEY_LEN];
        let a = encrypt_text(&sk(key), "stesso identico testo").unwrap();
        let b = encrypt_text(&sk(key), "stesso identico testo").unwrap();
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
        let sealed = encrypt_text(&sk(key_of(&root, "vecchia")), &text).unwrap();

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

    // ---- Mutex avvelenati ----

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

    // ---- Formato v2 a blocchi ----

    /// Un testo abbastanza lungo da occupare più di un blocco da 64 KB.
    fn testo_multiblocco() -> String {
        let mut s = String::new();
        for i in 0..4000 {
            s.push_str(&format!("Riga {i} con accenti àèì ed emoji 🦊 per fare volume.\n"));
        }
        assert!(s.len() > CHUNK_SIZE * 2, "il fixture non riempie due blocchi");
        s
    }

    /// Sostituisce il campo «numero di blocchi» nell'intestazione di una busta v2.
    fn dichiara_blocchi(busta: &mut [u8], n: u32) {
        let off = HEADER_LEN + KEY_ID_LEN;
        busta[off..off + 4].copy_from_slice(&n.to_be_bytes());
    }

    #[test]
    fn an_envelope_claiming_impossible_blocks_is_rejected_before_allocating() {
        // Il numero di blocchi viene dal file. Passandolo a `Vec::with_capacity`
        // un campo a 0xFFFFFFFF chiedeva 137 GB (un Block pesa 32 byte): su
        // macOS la riserva è virtuale e passa inosservata, su Windows — che non
        // fa overcommit — l'allocazione fallisce e il processo abortisce.
        // Bastava un byte corrotto in una nota.
        //
        // `parse_v2` deve rifiutare **da solo**, prima di allocare: non basta
        // che se ne accorga `decrypt_v2` dopo, con il Vec già riservato.
        let k = sk([1u8; KEY_LEN]);
        let mut busta = encrypt_text(&k, "una nota qualunque").unwrap();

        for assurdo in [u32::MAX, u32::MAX / 2, 100_000] {
            dichiara_blocchi(&mut busta, assurdo);
            assert!(
                parse_v2(&busta).is_err(),
                "parse_v2 ha accettato una busta che dichiara {assurdo} blocchi"
            );
            assert!(decrypt_text(&k.key, &busta).is_err());
        }
    }

    #[test]
    fn an_empty_note_claiming_one_block_is_rejected() {
        // Caso minimo trovato da proptest e ridotto da lui: una nota vuota che
        // dichiara un blocco. Non l'avrei scritto a mano — pensavo ai valori
        // enormi, non a `1` su un file che non ne contiene nemmeno uno.
        let k = sk([31u8; KEY_LEN]);
        let mut busta = encrypt_text(&k, "").unwrap();
        dichiara_blocchi(&mut busta, 1);
        assert!(
            parse_v2(&busta).is_err(),
            "accettata una nota vuota che dichiara un blocco"
        );
    }

    #[test]
    fn a_truthful_block_count_is_still_accepted() {
        // Il limite non deve tagliare fuori le note legittime, comprese quelle
        // vuote (zero blocchi) e quelle su più blocchi.
        let k = sk([2u8; KEY_LEN]);
        for testo in ["", "corta", &testo_multiblocco()] {
            let busta = encrypt_text(&k, testo).unwrap();
            assert!(
                parse_v2(&busta).is_ok(),
                "una busta legittima da {} byte è stata rifiutata",
                busta.len()
            );
            assert_eq!(decrypt_text(&k.key, &busta).unwrap(), testo);
        }
    }

    #[test]
    fn a_long_note_is_split_into_blocks_and_comes_back_whole() {
        let k = sk([11u8; KEY_LEN]);
        let testo = testo_multiblocco();
        let busta = encrypt_text(&k, &testo).unwrap();

        assert_eq!(envelope_version(&busta), Some(2));
        let (_, _, total, blocks) = parse_v2(&busta).unwrap();
        assert!(total >= 3, "atteso più di un blocco, trovati {total}");
        assert_eq!(blocks.len() as u32, total);

        assert_eq!(decrypt_text(&k.key, &busta).unwrap(), testo);
    }

    #[test]
    fn the_envelope_names_the_key_that_encrypted_it() {
        let k = sk([12u8; KEY_LEN]);
        let busta = encrypt_text(&k, "roba").unwrap();
        assert_eq!(envelope_key_id(&busta), Some(TEST_ID));

        // Con la chiave giusta si apre, con un'altra il vault dice che non ce l'ha.
        assert_eq!(decrypt_any(&vec![k.clone()], &busta).unwrap(), "roba");
        let altra = SessionKey { id: [0xCD; KEY_ID_LEN], key: Zeroizing::new([13u8; KEY_LEN]) };
        let err = decrypt_any(&vec![altra], &busta).unwrap_err();
        assert!(err.contains("non è in questo vault"), "{err}");
    }

    #[test]
    fn reordering_the_blocks_is_detected() {
        // È il buco che i blocchi indipendenti aprirebbero senza i dati
        // associati: ogni blocco autentica se stesso, quindi scambiarli di
        // posto passerebbe inosservato. L'indice legato nell'AAD lo impedisce.
        let k = sk([14u8; KEY_LEN]);
        let busta = encrypt_text(&k, &testo_multiblocco()).unwrap();
        let (_, base, total, blocks) = parse_v2(&busta).unwrap();
        assert!(total >= 2);

        let mut scambiata = busta[..V2_HEADER_LEN].to_vec();
        let mut ordine: Vec<&Block> = blocks.iter().collect();
        ordine.swap(0, 1);
        for b in ordine {
            scambiata.extend_from_slice(&(b.ct.len() as u32).to_be_bytes());
            scambiata.extend_from_slice(&b.ct);
        }
        let _ = base;
        assert!(
            decrypt_text(&k.key, &scambiata).is_err(),
            "blocchi riordinati accettati"
        );
    }

    #[test]
    fn truncating_the_note_is_detected() {
        // Togliere gli ultimi blocchi lascerebbe tutti i tag validi: è il
        // totale dichiarato e legato nell'AAD a smascherarlo.
        let k = sk([15u8; KEY_LEN]);
        let busta = encrypt_text(&k, &testo_multiblocco()).unwrap();
        let (_, _, total, blocks) = parse_v2(&busta).unwrap();
        assert!(total >= 3);

        let mut tronca = busta[..V2_HEADER_LEN].to_vec();
        for b in blocks.iter().take(total as usize - 1) {
            tronca.extend_from_slice(&(b.ct.len() as u32).to_be_bytes());
            tronca.extend_from_slice(&b.ct);
        }
        assert!(decrypt_text(&k.key, &tronca).is_err(), "nota troncata accettata");
    }

    #[test]
    fn truncating_and_fixing_the_header_count_is_still_detected() {
        // L'attacco serio: si tolgono gli ultimi blocchi *e* si corregge il
        // totale dichiarato, così il conteggio torna. Qui i tag dei blocchi
        // rimasti sarebbero ancora tutti validi — è solo il totale legato
        // nell'AAD a non tornare più. Questo è ciò che l'AAD compra davvero.
        let k = sk([19u8; KEY_LEN]);
        let busta = encrypt_text(&k, &testo_multiblocco()).unwrap();
        let (_, _, total, blocks) = parse_v2(&busta).unwrap();
        assert!(total >= 3);

        let rimasti = total - 1;
        let mut tronca = busta[..V2_HEADER_LEN].to_vec();
        // riscrive il totale nell'intestazione perché combaci
        let off = HEADER_LEN + KEY_ID_LEN;
        tronca[off..off + 4].copy_from_slice(&rimasti.to_be_bytes());
        for b in blocks.iter().take(rimasti as usize) {
            tronca.extend_from_slice(&(b.ct.len() as u32).to_be_bytes());
            tronca.extend_from_slice(&b.ct);
        }

        assert!(
            decrypt_text(&k.key, &tronca).is_err(),
            "troncamento con totale corretto accettato"
        );
    }

    #[test]
    fn every_block_uses_a_different_nonce() {
        let k = sk([16u8; KEY_LEN]);
        let busta = encrypt_text(&k, &testo_multiblocco()).unwrap();
        let (_, base, total, _) = parse_v2(&busta).unwrap();
        let nonces: std::collections::HashSet<_> =
            (0..total).map(|i| block_nonce(&base, i)).collect();
        assert_eq!(nonces.len(), total as usize, "nonce riusato fra blocchi");
    }

    #[test]
    fn a_damaged_block_only_costs_that_block() {
        // Il guadagno dei blocchi: con la busta unica del v1 un bit girato
        // faceva perdere tutta la nota, qui si perdono 64 KB e il resto torna.
        let k = sk([17u8; KEY_LEN]);
        let testo = testo_multiblocco();
        let mut busta = encrypt_text(&k, &testo).unwrap();
        let (_, _, total, _) = parse_v2(&busta).unwrap();
        assert!(total >= 3);

        // Guasta un byte dentro il primo blocco.
        busta[V2_HEADER_LEN + 10] ^= 0x01;

        // La lettura normale rifiuta: una nota monca non va mostrata di nascosto.
        assert!(decrypt_text(&k.key, &busta).is_err());

        // Il recupero esplicito invece restituisce tutto il resto.
        let recuperato = recover_text(&vec![k.clone()], &busta).unwrap();
        assert!(recuperato.contains("blocco 1 illeggibile"), "buco non segnalato");
        assert!(
            recuperato.contains("Riga 3999"),
            "i blocchi integri non sono stati recuperati"
        );
        assert!(
            recuperato.len() > testo.len() / 2,
            "recuperato troppo poco: {} su {}",
            recuperato.len(),
            testo.len()
        );
    }

    #[test]
    fn recovering_refuses_a_note_it_cannot_help_with() {
        // Il recupero parziale esiste solo per il formato a blocchi: su una
        // busta v1 non c'è niente da salvare, ed è meglio dirlo che restituire
        // una stringa vuota facendo credere che la nota fosse vuota.
        let k = sk([21u8; KEY_LEN]);
        let mut v1 = Vec::new();
        v1.extend_from_slice(MAGIC);
        v1.push(1);
        v1.extend_from_slice(&[0u8; NONCE_LEN]);
        v1.extend_from_slice(&[9u8; 32]);
        let err = recover_text(&vec![k.clone()], &v1).unwrap_err();
        assert!(err.contains("v2"), "errore poco chiaro: {err}");

        // E su una nota cifrata con una chiave che non abbiamo, idem.
        let altra = SessionKey { id: [7u8; KEY_ID_LEN], key: Zeroizing::new([8u8; KEY_LEN]) };
        let busta = encrypt_text(&altra, "roba").unwrap();
        assert!(recover_text(&vec![k], &busta).is_err());
    }

    #[test]
    fn an_empty_note_round_trips() {
        let k = sk([18u8; KEY_LEN]);
        let busta = encrypt_text(&k, "").unwrap();
        assert_eq!(decrypt_text(&k.key, &busta).unwrap(), "");
    }

    // ---- Operazioni su un'intera cartella ----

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

    // ---- Più chiavi e rotazione ----

    #[test]
    fn rotating_the_key_leaves_the_old_notes_readable() {
        // È tutto il punto del multi-chiave: si cambia la chiave con cui si
        // cifra da adesso in poi, senza ricifrare niente di ciò che c'è già.
        let dir = tempdir("rotazione");
        let root = dir.to_string_lossy().to_string();
        init_keyfile(&root, "pw").unwrap();

        // Si cifra con la chiave vera del vault, id compreso: è quello che
        // la busta v2 scrive e che dopo la rotazione dovrà ancora ritrovare.
        let (k0, a0) = unwrap_all(&root, "pw").unwrap().unwrap();
        let vecchia = *k0.get(&a0).unwrap().clone();
        let testo = tricky_content();
        let nota_prima = encrypt_text(&key_set(&k0, &a0)[0], &testo).unwrap();

        let nuovo_id = rotate_key(&root, "pw").unwrap();

        let (keys, active) = unwrap_all(&root, "pw").unwrap().unwrap();
        assert_eq!(active, nuovo_id, "la chiave nuova non è quella attiva");
        assert_eq!(keys.len(), 2, "la chiave vecchia è stata buttata via");

        let set = key_set(&keys, &active);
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
        let (k0, a0) = unwrap_all(&root, "prima").unwrap().unwrap();
        let nota = encrypt_text(&key_set(&k0, &a0)[0], "roba di prima").unwrap();

        rotate_key(&root, "prima").unwrap();
        rewrap(&root, "prima", "dopo").unwrap();

        let (keys, active) = unwrap_all(&root, "dopo").unwrap().unwrap();
        assert_eq!(keys.len(), 2, "una chiave si è persa nel cambio password");
        let set = key_set(&keys, &active);
        assert_eq!(decrypt_any(&set, &nota).unwrap(), "roba di prima");
    }

    #[test]
    fn a_v2_note_from_an_older_foxnote_still_opens() {
        // Gemello del fixture v1, per il formato a blocchi e il keyfile a due
        // chiavi. Ogni versione del formato deve avere il suo, per sempre.
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/v2");
        let root = dir.to_string_lossy().to_string();
        let (keys, active) = unwrap_all(&root, "password-del-fixture")
            .expect("keyfile v2 del fixture illeggibile")
            .expect("la password del fixture non apre più il keyfile v2");
        assert_eq!(keys.len(), 2, "il fixture doveva avere due chiavi");

        let bytes = fs::read(dir.join("nota-v2.bin")).unwrap();
        assert_eq!(envelope_version(&bytes), Some(2), "il fixture non è più v2");

        let testo = decrypt_any(&key_set(&keys, &active), &bytes)
            .expect("una nota v2 non si legge più: compatibilità all'indietro rotta");
        assert_eq!(testo, testo_multiblocco());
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
        let set = key_set(&keys, &active);
        assert_eq!(decrypt_any(&set, &bytes).unwrap(), fixture_plaintext());
    }

    #[test]
    fn decrypt_any_gives_up_cleanly_when_no_key_fits() {
        let sealed = encrypt_text(&sk([1u8; KEY_LEN]), "roba").unwrap();
        let sbagliate: KeySet = vec![sk([2u8; KEY_LEN]), sk([3u8; KEY_LEN])];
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
        fs::write(&note, encrypt_text(&sk(key), &text).unwrap()).unwrap();

        let bytes = fs::read(&note).unwrap();
        assert!(is_encrypted(&bytes));
        assert_eq!(decrypt_text(&key, &bytes).unwrap(), text);
    }
}
