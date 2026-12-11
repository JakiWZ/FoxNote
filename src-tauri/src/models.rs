//! Catalog of the local AI models and their verified, resumable download.

use std::collections::HashMap;
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::crypto::lock_or_recover;

pub struct ModelSpec {
    pub id: &'static str,
    pub file: &'static str,
    pub url: &'static str,
    pub sha256: &'static str,
    pub size: u64,
}

pub const CATALOG: [ModelSpec; 4] = [
    ModelSpec {
        id: "fast",
        file: "gemma-4-E4B-it-Q4_0.gguf",
        url: "https://huggingface.co/ggml-org/gemma-4-E4B-it-GGUF/resolve/main/gemma-4-E4B-it-Q4_0.gguf",
        sha256: "a555b900214b477d8880e7832e0b8925e139b0159640036b09fe472b6f2097f2",
        size: 4_590_807_392,
    },
    ModelSpec {
        id: "light",
        file: "gemma-4-E2B-it-Q4_0.gguf",
        url: "https://huggingface.co/ggml-org/gemma-4-E2B-it-GGUF/resolve/main/gemma-4-E2B-it-Q4_0.gguf",
        sha256: "8e30dff3ac4c8434c49a7036fa15564bdbb6044e42bf04550bf1a096ad7e6a52",
        size: 2_841_481_184,
    },
    ModelSpec {
        id: "agent",
        file: "Qwen3.6-35B-A3B-UD-IQ4_XS.gguf",
        url: "https://huggingface.co/unsloth/Qwen3.6-35B-A3B-GGUF/resolve/main/Qwen3.6-35B-A3B-UD-IQ4_XS.gguf",
        sha256: "649d7508507b84638732c4f52c24c8b15843c6dca2f3ff793ae07c14a67ebbb3",
        size: 17_730_509_792,
    },
    ModelSpec {
        id: "embed",
        file: "Qwen3-Embedding-0.6B-Q8_0.gguf",
        url: "https://huggingface.co/Qwen/Qwen3-Embedding-0.6B-GGUF/resolve/main/Qwen3-Embedding-0.6B-Q8_0.gguf",
        sha256: "06507c7b42688469c4e7298b0a1e16deff06caf291cf0a5b278c308249c3e439",
        size: 639_150_592,
    },
];

pub fn spec(id: &str) -> Option<&'static ModelSpec> {
    CATALOG.iter().find(|m| m.id == id)
}

const GENERIC_ERR: &str = "Download non riuscito. Controlla la connessione e riprova.";

fn part_path(dest: &Path) -> PathBuf {
    let mut p = dest.as_os_str().to_owned();
    p.push(".part");
    p.into()
}

/// A stalled connection must end the download (so the user can retry), but a total
/// budget would kill a legitimate multi-GB transfer: bound only idle time.
const IDLE_TIMEOUT: Duration = Duration::from_secs(60);

fn agent(idle: Duration) -> ureq::Agent {
    ureq::Agent::config_builder()
        .timeout_connect(Some(Duration::from_secs(10)))
        .timeout_recv_response(Some(idle))
        .timeout_per_read(Some(idle))
        .build()
        .into()
}

struct Target<'a> {
    url: &'a str,
    dest: &'a Path,
    sha256: &'a str,
    size: u64,
}

/// Downloads `url` to `dest`, resuming `<dest>.part`; `dest` appears only once the SHA-256 matches.
fn download(
    t: &Target,
    free_space: u64,
    cancel: &AtomicBool,
    idle: Duration,
    mut progress: impl FnMut(u64),
) -> Result<(), String> {
    let Target {
        url,
        dest,
        sha256,
        size,
    } = *t;
    let part = part_path(dest);
    let mut have = fs::metadata(&part).map(|m| m.len()).unwrap_or(0);
    if have > size {
        let _ = fs::remove_file(&part);
        have = 0;
    }
    let needed = size - have;
    if free_space < needed {
        return Err(format!(
            "Spazio su disco insufficiente: servono circa {:.1} GB.",
            needed as f64 / 1e9
        ));
    }

    let mut hasher = Sha256::new();
    let mut file;
    if have < size {
        let mut req = agent(idle).get(url);
        if have > 0 {
            req = req.header("Range", format!("bytes={have}-"));
        }
        let resp = req.call().map_err(|e| {
            eprintln!("model download request failed: {e}");
            GENERIC_ERR.to_string()
        })?;
        // A plain 200 means the server ignored Range: start over.
        if have > 0 && resp.status().as_u16() != 206 {
            have = 0;
        }
        file = open_part(&part, have > 0)?;
        if have > 0 {
            hash_existing(&part, &mut hasher)?;
        }
        let mut body = resp.into_body();
        let mut reader = body.as_reader();
        let mut buf = vec![0u8; 64 * 1024];
        loop {
            if cancel.load(Ordering::Relaxed) {
                return Err("Download annullato.".into());
            }
            let n = reader.read(&mut buf).map_err(|e| {
                eprintln!("model download read failed: {e}");
                GENERIC_ERR.to_string()
            })?;
            if n == 0 {
                break;
            }
            file.write_all(&buf[..n]).map_err(io_err)?;
            hasher.update(&buf[..n]);
            have += n as u64;
            if have > size {
                eprintln!("model download exceeded expected size");
                return Err(GENERIC_ERR.into());
            }
            progress(have);
        }
        file.flush().map_err(io_err)?;
    } else {
        hash_existing(&part, &mut hasher)?;
    }

    if !hex(&hasher.finalize()).eq_ignore_ascii_case(sha256) {
        let _ = fs::remove_file(&part);
        return Err("Il file scaricato non corrisponde a quello atteso: riprova.".into());
    }
    fs::rename(&part, dest).map_err(io_err)
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn io_err(e: std::io::Error) -> String {
    eprintln!("model file error: {e}");
    "Impossibile scrivere il modello su disco.".into()
}

fn open_part(part: &Path, append: bool) -> Result<File, String> {
    let mut o = OpenOptions::new();
    o.create(true);
    if append {
        o.append(true);
    } else {
        o.write(true).truncate(true);
    }
    o.open(part).map_err(io_err)
}

fn hash_existing(part: &Path, hasher: &mut Sha256) -> Result<(), String> {
    let mut f = File::open(part).map_err(io_err)?;
    let mut buf = vec![0u8; 64 * 1024];
    loop {
        let n = f.read(&mut buf).map_err(io_err)?;
        if n == 0 {
            return Ok(());
        }
        hasher.update(&buf[..n]);
    }
}

fn models_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| {
            eprintln!("app_data_dir failed: {e}");
            "Cartella dati non disponibile.".to_string()
        })?
        .join("models");
    fs::create_dir_all(&dir).map_err(io_err)?;
    Ok(dir)
}

/// Path of the verified model file, only if it exists.
pub fn model_path(app: &AppHandle, id: &str) -> Option<PathBuf> {
    let p = app
        .path()
        .app_data_dir()
        .ok()?
        .join("models")
        .join(spec(id)?.file);
    p.is_file().then_some(p)
}

#[derive(Default)]
pub struct Downloads(Mutex<HashMap<String, Arc<AtomicBool>>>);

#[derive(Serialize)]
pub struct ModelState {
    id: &'static str,
    size: u64,
    downloaded: bool,
}

#[tauri::command]
pub fn ai_models(app: AppHandle) -> Vec<ModelState> {
    CATALOG
        .iter()
        .map(|m| ModelState {
            id: m.id,
            size: m.size,
            downloaded: model_path(&app, m.id).is_some(),
        })
        .collect()
}

#[derive(Serialize, Clone)]
struct Progress<'a> {
    id: &'a str,
    done: u64,
    total: u64,
}

#[derive(Serialize, Clone)]
struct Done<'a> {
    id: &'a str,
    error: Option<String>,
}

#[tauri::command]
pub fn ai_download(app: AppHandle, state: State<'_, Downloads>, id: String) -> Result<(), String> {
    let m = spec(&id).ok_or("Modello sconosciuto.")?;
    // The engine sidecar is only built for macOS, so a model would be useless elsewhere.
    if !cfg!(target_os = "macos") {
        let _ = app.emit(
            "ai_download_done",
            Done {
                id: m.id,
                error: Some("L'IA locale per ora è disponibile solo su macOS.".into()),
            },
        );
        return Ok(());
    }
    if model_path(&app, m.id).is_some() {
        return Ok(());
    }
    let cancel = Arc::new(AtomicBool::new(false));
    {
        let mut map = lock_or_recover(&state.0);
        // Double click: already downloading.
        if map.contains_key(m.id) {
            return Ok(());
        }
        map.insert(m.id.to_string(), cancel.clone());
    }
    std::thread::spawn(move || {
        let result = models_dir(&app).and_then(|dir| {
            let free = fs4::available_space(&dir).map_err(io_err)?;
            let mut last = Instant::now() - Duration::from_secs(1);
            download(
                &Target {
                    url: m.url,
                    dest: &dir.join(m.file),
                    sha256: m.sha256,
                    size: m.size,
                },
                free,
                &cancel,
                IDLE_TIMEOUT,
                |done| {
                    if last.elapsed() >= Duration::from_millis(250) || done == m.size {
                        last = Instant::now();
                        let _ = app.emit(
                            "ai_download_progress",
                            Progress {
                                id: m.id,
                                done,
                                total: m.size,
                            },
                        );
                    }
                },
            )
        });
        lock_or_recover(&app.state::<Downloads>().0).remove(m.id);
        let _ = app.emit(
            "ai_download_done",
            Done {
                id: m.id,
                error: result.err(),
            },
        );
    });
    Ok(())
}

#[tauri::command]
pub fn ai_download_cancel(state: State<'_, Downloads>, id: String) {
    if let Some(c) = lock_or_recover(&state.0).get(&id) {
        c.store(true, Ordering::Relaxed);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    fn sha(body: &[u8]) -> String {
        hex(&Sha256::digest(body))
    }

    /// Serves `body` once per connection, honouring `Range: bytes=N-` with a 206.
    /// Returns the base URL and a handle yielding the raw requests seen.
    fn fake_server(body: Vec<u8>, conns: usize) -> (String, std::thread::JoinHandle<Vec<String>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/m.gguf", listener.local_addr().unwrap());
        let handle = std::thread::spawn(move || {
            let mut seen = vec![];
            for _ in 0..conns {
                let (mut s, _) = listener.accept().unwrap();
                let mut req = vec![];
                let mut buf = [0u8; 4096];
                while !String::from_utf8_lossy(&req).contains("\r\n\r\n") {
                    let n = s.read(&mut buf).unwrap();
                    if n == 0 {
                        break;
                    }
                    req.extend_from_slice(&buf[..n]);
                }
                let text = String::from_utf8_lossy(&req).to_string();
                let start = text.lines().find_map(|l| {
                    l.to_lowercase()
                        .strip_prefix("range: bytes=")
                        .and_then(|v| v.trim_end_matches('-').parse::<usize>().ok())
                });
                let head = match start {
                    Some(n) => format!(
                        "HTTP/1.1 206 Partial Content\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        body.len() - n
                    ),
                    None => format!(
                        "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        body.len()
                    ),
                };
                let _ = s.write_all(head.as_bytes());
                let _ = s.write_all(&body[start.unwrap_or(0)..]);
                seen.push(text);
            }
            seen
        });
        (url, handle)
    }

    /// Unique scratch dir, so parallel tests never share a `.part`.
    fn tmp() -> TmpDir {
        static N: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        let d = std::env::temp_dir().join(format!(
            "foxnote-models-{}-{}",
            std::process::id(),
            N.fetch_add(1, Ordering::Relaxed)
        ));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        TmpDir(d)
    }

    struct TmpDir(PathBuf);
    impl TmpDir {
        fn join(&self, name: &str) -> PathBuf {
            self.0.join(name)
        }
    }
    impl Drop for TmpDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    const GB: u64 = 1 << 30;
    const IDLE: Duration = Duration::from_secs(5);

    fn run(url: &str, dest: &Path, body: &[u8], cancel: &AtomicBool) -> Result<(), String> {
        download(
            &Target {
                url,
                dest,
                sha256: &sha(body),
                size: body.len() as u64,
            },
            GB,
            cancel,
            IDLE,
            |_| {},
        )
    }

    #[test]
    fn download_writes_file_only_when_hash_matches() {
        let dir = tmp();
        let dest = dir.join("m.gguf");
        let body = b"hello model".to_vec();
        let (url, _s) = fake_server(body.clone(), 1);
        assert_eq!(run(&url, &dest, &body, &AtomicBool::new(false)), Ok(()));
        assert_eq!(fs::read(&dest).unwrap(), body);
        assert!(!part_path(&dest).exists());
    }

    #[test]
    fn wrong_hash_deletes_part_and_errors() {
        let dir = tmp();
        let dest = dir.join("m.gguf");
        let (url, _s) = fake_server(b"corrupted".to_vec(), 1);
        let err = download(
            &Target {
                url: &url,
                dest: &dest,
                sha256: &sha(b"other"),
                size: 9,
            },
            GB,
            &AtomicBool::new(false),
            IDLE,
            |_| {},
        )
        .unwrap_err();
        assert!(err.contains("non corrisponde"), "{err}");
        assert!(!dest.exists() && !part_path(&dest).exists());
    }

    #[test]
    fn empty_body_is_rejected() {
        let dir = tmp();
        let dest = dir.join("m.gguf");
        let (url, _s) = fake_server(vec![], 1);
        let err = download(
            &Target {
                url: &url,
                dest: &dest,
                sha256: &sha(b"x"),
                size: 1,
            },
            GB,
            &AtomicBool::new(false),
            IDLE,
            |_| {},
        )
        .unwrap_err();
        assert!(err.contains("non corrisponde"), "{err}");
        assert!(!dest.exists());
    }

    #[test]
    fn resumes_from_part_with_range_header() {
        let dir = tmp();
        let dest = dir.join("m.gguf");
        let body = b"0123456789abcdef".to_vec();
        fs::write(part_path(&dest), &body[..6]).unwrap();
        let (url, server) = fake_server(body.clone(), 1);
        assert_eq!(run(&url, &dest, &body, &AtomicBool::new(false)), Ok(()));
        assert_eq!(fs::read(&dest).unwrap(), body);
        let req = server.join().unwrap().remove(0).to_lowercase();
        assert!(req.contains("range: bytes=6-"), "{req}");
    }

    #[test]
    fn cancel_keeps_part_for_resume() {
        let dir = tmp();
        let dest = dir.join("m.gguf");
        let body = vec![7u8; 300 * 1024];
        let (url, _s) = fake_server(body.clone(), 1);
        let cancel = AtomicBool::new(false);
        let err = download(
            &Target {
                url: &url,
                dest: &dest,
                sha256: &sha(&body),
                size: body.len() as u64,
            },
            GB,
            &cancel,
            IDLE,
            |_| cancel.store(true, Ordering::Relaxed),
        )
        .unwrap_err();
        assert!(err.contains("annullato"), "{err}");
        assert!(!dest.exists());
        let kept = fs::metadata(part_path(&dest)).unwrap().len();
        assert!(kept > 0 && kept < body.len() as u64);
    }

    #[test]
    fn refuses_when_disk_too_small() {
        let dir = tmp();
        let dest = dir.join("m.gguf");
        let err = download(
            &Target {
                url: "http://127.0.0.1:1/x",
                dest: &dest,
                sha256: "00",
                size: 5 * GB,
            },
            GB,
            &AtomicBool::new(false),
            IDLE,
            |_| {},
        )
        .unwrap_err();
        assert!(err.contains("GB"), "{err}");
        assert!(!part_path(&dest).exists());
    }

    #[test]
    fn unreachable_server_gives_generic_error() {
        let dir = tmp();
        let dest = dir.join("m.gguf");
        let err = run("http://127.0.0.1:1/x", &dest, b"x", &AtomicBool::new(false)).unwrap_err();
        assert!(err.starts_with("Download non riuscito"), "{err}");
    }

    #[test]
    fn stalled_connection_errors_and_keeps_received_bytes() {
        let dir = tmp();
        let dest = dir.join("m.gguf");
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/m.gguf", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let (mut s, _) = listener.accept().unwrap();
            let mut buf = [0u8; 4096];
            let _ = s.read(&mut buf);
            let _ = s.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 100\r\n\r\nabcde");
            // Hold the connection open and silent until the client gives up.
            std::thread::sleep(Duration::from_secs(3));
        });
        let started = Instant::now();
        let err = download(
            &Target {
                url: &url,
                dest: &dest,
                sha256: &sha(b"x"),
                size: 100,
            },
            GB,
            &AtomicBool::new(false),
            Duration::from_millis(300),
            |_| {},
        )
        .unwrap_err();
        assert!(started.elapsed() < Duration::from_secs(2));
        assert!(err.starts_with("Download non riuscito"), "{err}");
        assert_eq!(fs::read(part_path(&dest)).unwrap(), b"abcde");
        assert!(!dest.exists());
        drop(server);
    }

    #[test]
    fn body_larger_than_catalog_size_is_aborted() {
        let dir = tmp();
        let dest = dir.join("m.gguf");
        let body = b"0123456789".to_vec();
        let (url, _s) = fake_server(body.clone(), 1);
        let err = download(
            &Target {
                url: &url,
                dest: &dest,
                sha256: &sha(&body),
                size: 4,
            },
            GB,
            &AtomicBool::new(false),
            IDLE,
            |_| {},
        )
        .unwrap_err();
        assert!(err.starts_with("Download non riuscito"), "{err}");
        assert!(!dest.exists());
    }

    /// Real HTTPS through the production agent (rustls + aws-lc-rs); run with --ignored.
    #[test]
    #[ignore]
    fn https_smoke() {
        let url = "https://huggingface.co/api/models/Qwen/Qwen3-Embedding-0.6B-GGUF";
        let body = agent(Duration::from_secs(20))
            .get(url)
            .call()
            .unwrap()
            .into_body()
            .read_to_string()
            .unwrap();
        assert!(body.contains("Qwen3-Embedding"), "{body:.200}");
    }

    #[test]
    fn unknown_id_is_rejected_and_catalog_files_are_plain_names() {
        assert!(spec("../etc/passwd").is_none());
        assert!(spec("").is_none());
        assert_eq!(spec("embed").unwrap().size, 639_150_592);
        for m in &CATALOG {
            assert!(!m.file.contains('/') && !m.file.contains(".."));
            assert_eq!(m.sha256.len(), 64);
        }
    }

    #[test]
    fn light_chat_model_is_gemma_e2b_from_the_same_publisher_as_fast() {
        let m = spec("light").unwrap();
        assert_eq!(m.file, "gemma-4-E2B-it-Q4_0.gguf");
        assert_eq!(
            m.url,
            "https://huggingface.co/ggml-org/gemma-4-E2B-it-GGUF/resolve/main/gemma-4-E2B-it-Q4_0.gguf"
        );
        assert_eq!(m.size, 2_841_481_184);
        assert!(m.size < spec("fast").unwrap().size);
    }
}
