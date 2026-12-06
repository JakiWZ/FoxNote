// Local AI through Ollama: replies streamed to the frontend via Tauri events.
use std::collections::HashMap;
use std::io::{BufRead, BufReader};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::crypto::lock_or_recover;

// Fixed host: no user input ever decides where requests go.
const OLLAMA: &str = "http://127.0.0.1:11434";
const UNREACHABLE: &str = "Ollama non risponde: è avviato?";

#[derive(Default)]
pub struct AiManager {
    cancels: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct ChatMessage {
    pub role: String,
    pub content: String,
}

#[derive(Serialize)]
pub struct AiStatus {
    reachable: bool,
    models: Vec<String>,
}

#[derive(Serialize, Clone)]
struct AiChunk {
    id: String,
    content: String,
}

#[derive(Serialize, Clone)]
struct AiDone {
    id: String,
    error: Option<String>,
}

fn agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .timeout_connect(Some(Duration::from_secs(2)))
        .build()
        .into()
}

#[derive(Debug, PartialEq)]
enum Line {
    Chunk(String),
    Done,
    Error(String),
}

/// One NDJSON line of a streamed `/api/chat` reply.
fn parse_line(line: &str) -> Result<Line, String> {
    #[derive(Deserialize)]
    struct Msg {
        #[serde(default)]
        content: String,
    }
    #[derive(Deserialize)]
    struct Raw {
        message: Option<Msg>,
        #[serde(default)]
        done: bool,
        error: Option<String>,
    }
    let raw: Raw = serde_json::from_str(line).map_err(|e| e.to_string())?;
    if let Some(e) = raw.error {
        return Ok(Line::Error(e));
    }
    if raw.done {
        return Ok(Line::Done);
    }
    Ok(Line::Chunk(
        raw.message.map(|m| m.content).unwrap_or_default(),
    ))
}

fn fetch_models(base: &str) -> Result<Vec<String>, String> {
    #[derive(Deserialize)]
    struct Tag {
        name: String,
    }
    #[derive(Deserialize)]
    struct Tags {
        models: Vec<Tag>,
    }
    let tags: Tags = agent()
        .get(format!("{base}/api/tags"))
        .call()
        .map_err(|e| e.to_string())?
        .body_mut()
        .read_json()
        .map_err(|e| e.to_string())?;
    Ok(tags.models.into_iter().map(|t| t.name).collect())
}

/// Streams a chat reply, calling `on_chunk` per piece, until done or cancelled.
fn stream_chat(
    base: &str,
    model: &str,
    messages: &[ChatMessage],
    keep_alive: &str,
    cancel: &AtomicBool,
    mut on_chunk: impl FnMut(String),
) -> Result<(), String> {
    let body =
        json!({ "model": model, "messages": messages, "stream": true, "keep_alive": keep_alive });
    let resp = agent()
        .post(format!("{base}/api/chat"))
        .config()
        .http_status_as_error(false)
        .build()
        .send_json(body)
        .map_err(|e| {
            eprintln!("ai_chat: {e}");
            UNREACHABLE.to_string()
        })?;
    let status = resp.status();
    let reader = BufReader::new(resp.into_body().into_reader());
    for line in reader.lines() {
        // Dropping the connection is what makes Ollama stop generating.
        if cancel.load(Ordering::Relaxed) {
            return Ok(());
        }
        let line = line.map_err(|e| e.to_string())?;
        if line.trim().is_empty() {
            continue;
        }
        match parse_line(&line)? {
            Line::Chunk(c) => on_chunk(c),
            Line::Done => return Ok(()),
            Line::Error(e) => return Err(e),
        }
    }
    if status.is_success() {
        Ok(())
    } else {
        Err(format!("Ollama ha risposto {status}"))
    }
}

fn unload(base: &str, models: &[String]) {
    for model in models.iter().filter(|m| !m.trim().is_empty()) {
        // Off or already unloaded: nothing to free, so errors are ignored.
        let _ = agent()
            .post(format!("{base}/api/generate"))
            .send_json(json!({ "model": model, "keep_alive": 0 }));
    }
}

#[tauri::command]
pub async fn ai_status() -> Result<AiStatus, String> {
    tauri::async_runtime::spawn_blocking(|| match fetch_models(OLLAMA) {
        Ok(models) => AiStatus {
            reachable: true,
            models,
        },
        Err(_) => AiStatus {
            reachable: false,
            models: vec![],
        },
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn ai_chat(
    app: AppHandle,
    state: State<'_, AiManager>,
    id: String,
    model: String,
    messages: Vec<ChatMessage>,
    keep_alive: String,
) -> Result<(), String> {
    if model.trim().is_empty() {
        return Err("Scegli un modello nelle impostazioni IA.".into());
    }
    let cancel = Arc::new(AtomicBool::new(false));
    lock_or_recover(&state.cancels).insert(id.clone(), cancel.clone());
    std::thread::spawn(move || {
        let result = stream_chat(OLLAMA, &model, &messages, &keep_alive, &cancel, |content| {
            let _ = app.emit(
                "ai_chunk",
                AiChunk {
                    id: id.clone(),
                    content,
                },
            );
        });
        let _ = app.emit(
            "ai_done",
            AiDone {
                id: id.clone(),
                error: result.err(),
            },
        );
        if let Some(m) = app.try_state::<AiManager>() {
            lock_or_recover(&m.cancels).remove(&id);
        }
    });
    Ok(())
}

#[tauri::command]
pub fn ai_cancel(state: State<'_, AiManager>, id: String) {
    // Unknown id: the reply already ended, nothing to stop.
    if let Some(flag) = lock_or_recover(&state.cancels).get(&id) {
        flag.store(true, Ordering::Relaxed);
    }
}

#[tauri::command]
pub async fn ai_unload(models: Vec<String>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || unload(OLLAMA, &models))
        .await
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    /// Serves one canned HTTP response per connection; returns the base URL
    /// and a handle yielding the raw requests received.
    fn fake_ollama(responses: Vec<String>) -> (String, std::thread::JoinHandle<Vec<String>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let handle = std::thread::spawn(move || {
            let mut seen = vec![];
            for body in responses {
                let (mut s, _) = listener.accept().unwrap();
                // Headers and body may arrive in separate packets: read both.
                let mut req = vec![];
                let mut buf = [0u8; 8192];
                loop {
                    let n = s.read(&mut buf).unwrap();
                    req.extend_from_slice(&buf[..n]);
                    let text = String::from_utf8_lossy(&req).to_string();
                    let Some(end) = text.find("\r\n\r\n") else {
                        continue;
                    };
                    let len = text
                        .lines()
                        .find_map(|l| {
                            l.to_lowercase()
                                .strip_prefix("content-length:")
                                .map(|v| v.trim().parse::<usize>().unwrap())
                        })
                        .unwrap_or(0);
                    if n == 0 || req.len() >= end + 4 + len {
                        break;
                    }
                }
                seen.push(String::from_utf8_lossy(&req).to_string());
                let _ = s.write_all(body.as_bytes());
            }
            seen
        });
        (base, handle)
    }

    fn http(status: &str, body: &str) -> String {
        format!(
            "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        )
    }

    /// JSON body of a raw HTTP request captured by the fake server.
    fn req_json(req: &str) -> serde_json::Value {
        serde_json::from_str(req.split("\r\n\r\n").nth(1).unwrap()).unwrap()
    }

    fn msgs() -> Vec<ChatMessage> {
        vec![ChatMessage {
            role: "user".into(),
            content: "ciao".into(),
        }]
    }

    #[test]
    fn parses_chunk_done_and_error_lines() {
        assert_eq!(
            parse_line(r#"{"message":{"role":"assistant","content":"Ciao 🦊"},"done":false}"#),
            Ok(Line::Chunk("Ciao 🦊".into()))
        );
        assert_eq!(
            parse_line(r#"{"message":{"role":"assistant","content":""},"done":true}"#),
            Ok(Line::Done)
        );
        assert_eq!(
            parse_line(r#"{"error":"model 'x' not found"}"#),
            Ok(Line::Error("model 'x' not found".into()))
        );
    }

    #[test]
    fn a_broken_line_is_an_error_not_a_panic() {
        assert!(parse_line(r#"{"message":"#).is_err());
        assert!(parse_line("").is_err());
    }

    #[test]
    fn streams_every_chunk_in_order_and_stops_at_done() {
        let body = concat!(
            r#"{"message":{"content":"Ciao"},"done":false}"#,
            "\n",
            r#"{"message":{"content":", mondo"},"done":false}"#,
            "\n\n",
            r#"{"message":{"content":""},"done":true}"#,
            "\n",
            r#"{"message":{"content":"dopo done"},"done":false}"#,
            "\n"
        );
        let (base, server) = fake_ollama(vec![http("200 OK", body)]);
        let mut got = vec![];
        let r = stream_chat(&base, "m", &msgs(), "5m", &AtomicBool::new(false), |c| {
            got.push(c)
        });
        assert_eq!(r, Ok(()));
        assert_eq!(got, vec!["Ciao", ", mondo"]);
        let req = req_json(&server.join().unwrap()[0]);
        assert_eq!(req["keep_alive"], "5m");
        assert_eq!(req["stream"], true);
        assert_eq!(req["messages"][0]["content"], "ciao");
    }

    #[test]
    fn cancelled_stream_emits_nothing() {
        let body = format!("{}\n", r#"{"message":{"content":"x"},"done":false}"#);
        let (base, _server) = fake_ollama(vec![http("200 OK", &body)]);
        let mut got = vec![];
        let r = stream_chat(&base, "m", &msgs(), "5m", &AtomicBool::new(true), |c| {
            got.push(c)
        });
        assert_eq!(r, Ok(()));
        assert!(got.is_empty());
    }

    #[test]
    fn missing_model_reports_ollama_error() {
        let (base, _server) = fake_ollama(vec![http(
            "404 Not Found",
            r#"{"error":"model 'nope' not found"}"#,
        )]);
        let r = stream_chat(
            &base,
            "nope",
            &msgs(),
            "5m",
            &AtomicBool::new(false),
            |_| {},
        );
        assert_eq!(r, Err("model 'nope' not found".into()));
    }

    #[test]
    fn ollama_off_gives_a_friendly_error() {
        // Bind then drop: the port is (almost surely) closed.
        let port = TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port();
        let r = stream_chat(
            &format!("http://127.0.0.1:{port}"),
            "m",
            &msgs(),
            "5m",
            &AtomicBool::new(false),
            |_| {},
        );
        assert_eq!(r, Err(UNREACHABLE.into()));
    }

    #[test]
    fn lists_installed_models() {
        let (base, _server) = fake_ollama(vec![http(
            "200 OK",
            r#"{"models":[{"name":"qwen3:8b","size":1},{"name":"nomic-embed-text:latest"}]}"#,
        )]);
        assert_eq!(
            fetch_models(&base),
            Ok(vec![
                "qwen3:8b".to_string(),
                "nomic-embed-text:latest".to_string()
            ])
        );
    }

    #[test]
    fn unload_sends_keep_alive_zero_per_model_and_skips_blanks() {
        let ok = http("200 OK", r#"{"done":true}"#);
        let (base, server) = fake_ollama(vec![ok.clone(), ok]);
        unload(&base, &["a".into(), "  ".into(), "b".into()]);
        let seen = server.join().unwrap();
        assert_eq!(seen.len(), 2);
        assert_eq!(req_json(&seen[0]), json!({ "model": "a", "keep_alive": 0 }));
        assert_eq!(req_json(&seen[1])["model"], "b");
    }
}
