// Local AI through the bundled llama-server: replies streamed to the frontend via Tauri events.
use std::collections::HashMap;
use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::crypto::lock_or_recover;
use crate::engine::{engine_bin, Engine};
use crate::models::model_path;

const NEED_MODEL: &str = "Scarica il modello nelle impostazioni IA.";
const CHAT_FAILED: &str = "Il motore IA non ha risposto.";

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
    running: bool,
    model: Option<String>,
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

/// One line of the server-sent events of `/v1/chat/completions`.
/// `None` for lines that carry no text: blanks, `: ping` comments, deltas without content.
fn parse_line(line: &str) -> Result<Option<Line>, String> {
    #[derive(Deserialize)]
    struct Delta {
        content: Option<String>,
    }
    #[derive(Deserialize)]
    struct Choice {
        delta: Option<Delta>,
    }
    #[derive(Deserialize)]
    struct Failure {
        message: String,
    }
    #[derive(Deserialize)]
    struct Raw {
        #[serde(default)]
        choices: Vec<Choice>,
        error: Option<Failure>,
    }
    let Some(data) = line.trim().strip_prefix("data:") else {
        return Ok(None);
    };
    let data = data.trim();
    if data == "[DONE]" {
        return Ok(Some(Line::Done));
    }
    let raw: Raw = serde_json::from_str(data).map_err(|e| e.to_string())?;
    if let Some(e) = raw.error {
        return Ok(Some(Line::Error(e.message)));
    }
    Ok(raw
        .choices
        .into_iter()
        .next()
        .and_then(|c| c.delta)
        .and_then(|d| d.content)
        .filter(|c| !c.is_empty())
        .map(Line::Chunk))
}

/// Streams a chat reply, calling `on_chunk` per piece, until done or cancelled.
/// Users only see generic errors; the details go to stderr (never the key or the messages).
fn stream_chat(
    base: &str,
    key: &str,
    model: &str,
    messages: &[ChatMessage],
    cancel: &AtomicBool,
    mut on_chunk: impl FnMut(String),
) -> Result<(), String> {
    let body = json!({ "model": model, "messages": messages, "stream": true });
    let resp = agent()
        .post(format!("{base}/v1/chat/completions"))
        .header("Authorization", format!("Bearer {key}"))
        .config()
        .http_status_as_error(false)
        .build()
        .send_json(body)
        .map_err(|e| {
            eprintln!("ai_chat: {e}");
            CHAT_FAILED.to_string()
        })?;
    let status = resp.status();
    if !status.is_success() {
        eprintln!("ai_chat: engine answered {status}");
        return Err(CHAT_FAILED.to_string());
    }
    let reader = BufReader::new(resp.into_body().into_reader());
    for line in reader.lines() {
        // Dropping the connection is what makes the engine stop generating.
        if cancel.load(Ordering::Relaxed) {
            return Ok(());
        }
        let line = line.map_err(|e| {
            eprintln!("ai_chat: {e}");
            CHAT_FAILED.to_string()
        })?;
        let parsed = parse_line(&line).map_err(|e| {
            eprintln!("ai_chat: bad stream line: {e}");
            CHAT_FAILED.to_string()
        })?;
        match parsed {
            Some(Line::Chunk(c)) => on_chunk(c),
            Some(Line::Done) => return Ok(()),
            Some(Line::Error(e)) => {
                eprintln!("ai_chat: engine error: {e}");
                return Err(CHAT_FAILED.to_string());
            }
            None => {}
        }
    }
    // A clean EOF without [DONE] means the engine died or was replaced mid-reply.
    eprintln!("ai_chat: stream ended without [DONE]");
    Err(CHAT_FAILED.to_string())
}

/// The model file, or a «download it first» error when the id is unknown or not downloaded.
fn resolve_model(path: Option<PathBuf>) -> Result<PathBuf, String> {
    path.ok_or_else(|| NEED_MODEL.to_string())
}

/// Idle time for the engine in seconds; 0 or absurd values are clamped to 1..=60 minutes.
fn idle_secs(minutes: u64) -> u64 {
    minutes.clamp(1, 60) * 60
}

#[tauri::command]
pub fn ai_status(engine: State<'_, Engine>) -> AiStatus {
    let model = engine.running_model();
    AiStatus {
        running: model.is_some(),
        model,
    }
}

#[tauri::command]
pub fn ai_chat(
    app: AppHandle,
    state: State<'_, AiManager>,
    id: String,
    model_id: String,
    messages: Vec<ChatMessage>,
    idle_minutes: u64,
) -> Result<(), String> {
    let cancel = Arc::new(AtomicBool::new(false));
    lock_or_recover(&state.cancels).insert(id.clone(), cancel.clone());
    // Loading the model can take a while: everything happens off the command thread.
    std::thread::spawn(move || {
        let result = resolve_model(model_path(&app, &model_id))
            .and_then(|path| {
                app.state::<Engine>().ensure(
                    // Through the guard, so the engine dies with the app even on SIGKILL.
                    |args| {
                        Command::new(std::env::current_exe()?)
                            .arg("--engine-guard")
                            .arg(engine_bin())
                            .args(args)
                            .stdin(Stdio::piped())
                            .stdout(Stdio::null())
                            .spawn()
                    },
                    &model_id,
                    &path,
                    idle_secs(idle_minutes),
                )
            })
            .and_then(|(port, key)| {
                if cancel.load(Ordering::Relaxed) {
                    return Ok(());
                }
                stream_chat(
                    &format!("http://127.0.0.1:{port}"),
                    &key,
                    &model_id,
                    &messages,
                    &cancel,
                    |content| {
                        let _ = app.emit(
                            "ai_chunk",
                            AiChunk {
                                id: id.clone(),
                                content,
                            },
                        );
                    },
                )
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
pub async fn ai_unload(app: AppHandle) -> Result<(), String> {
    // `stop` may wait about a second for a cancelled load.
    tauri::async_runtime::spawn_blocking(move || app.state::<Engine>().stop())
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
    fn fake_engine(responses: Vec<String>) -> (String, std::thread::JoinHandle<Vec<String>>) {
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

    fn sse(content: &str) -> String {
        format!(
            "data: {}\n\n",
            json!({ "choices": [{ "delta": { "content": content } }] })
        )
    }

    fn run(base: &str, cancel: &AtomicBool, got: &mut Vec<String>) -> Result<(), String> {
        stream_chat(base, "k3y", "fast", &msgs(), cancel, |c| got.push(c))
    }

    #[test]
    fn parses_sse_delta_done_and_error() {
        assert_eq!(
            parse_line(r#"data: {"choices":[{"delta":{"content":"Ciao 🦊"}}]}"#),
            Ok(Some(Line::Chunk("Ciao 🦊".into())))
        );
        assert_eq!(parse_line("data: [DONE]"), Ok(Some(Line::Done)));
        assert_eq!(
            parse_line(r#"data: {"error":{"message":"x"}}"#),
            Ok(Some(Line::Error("x".into())))
        );
    }

    #[test]
    fn lines_without_text_are_skipped() {
        for l in [
            "",
            "   ",
            ": ping",
            "event: message",
            r#"data: {"choices":[{"delta":{"role":"assistant"}}]}"#,
            r#"data: {"choices":[{"delta":{"content":null}}]}"#,
            r#"data: {"choices":[{"delta":{"content":""}}]}"#,
            r#"data: {"choices":[]}"#,
        ] {
            assert_eq!(parse_line(l), Ok(None), "{l:?}");
        }
    }

    #[test]
    fn a_broken_data_line_is_an_error_not_a_panic() {
        assert!(parse_line(r#"data: {"choices":"#).is_err());
        assert!(parse_line("data: ").is_err());
    }

    #[test]
    fn streams_every_chunk_in_order_and_stops_at_done() {
        let body = format!(
            "{}: ping\n\n{}\n{}data: [DONE]\n\n{}",
            sse("Ciao"),
            sse(", mondo"),
            sse(" 🦊"),
            sse("dopo done")
        );
        let (base, server) = fake_engine(vec![http("200 OK", &body)]);
        let mut got = vec![];
        assert_eq!(run(&base, &AtomicBool::new(false), &mut got), Ok(()));
        assert_eq!(got, vec!["Ciao", ", mondo", " 🦊"]);
        let req = req_json(&server.join().unwrap()[0]);
        assert_eq!(req["stream"], true);
        assert_eq!(req["messages"][0]["content"], "ciao");
    }

    #[test]
    fn stream_cut_before_done_is_an_error_but_keeps_received_chunks() {
        let (base, _server) =
            fake_engine(vec![http("200 OK", &format!("{}{}", sse("Ci"), sse("ao")))]);
        let mut got = vec![];
        let r = run(&base, &AtomicBool::new(false), &mut got);
        assert_eq!(r, Err(CHAT_FAILED.into()));
        assert_eq!(got, vec!["Ci", "ao"]);
    }

    #[test]
    fn stream_sends_bearer_key() {
        let (base, server) = fake_engine(vec![http("200 OK", "data: [DONE]\n\n")]);
        run(&base, &AtomicBool::new(false), &mut vec![]).unwrap();
        let req = server.join().unwrap()[0].to_lowercase();
        assert!(req.contains("authorization: bearer k3y\r\n"), "{req}");
        assert!(req.starts_with("post /v1/chat/completions "), "{req}");
    }

    #[test]
    fn cancelled_stream_emits_nothing() {
        let (base, _server) = fake_engine(vec![http("200 OK", &sse("x"))]);
        let mut got = vec![];
        assert_eq!(run(&base, &AtomicBool::new(true), &mut got), Ok(()));
        assert!(got.is_empty());
    }

    #[test]
    fn http_and_stream_errors_are_generic_and_leak_no_details() {
        let secret = "dettaglio-interno";
        let bad = http(
            "401 Unauthorized",
            &format!(r#"{{"error":{{"message":"{secret}"}}}}"#),
        );
        let in_stream = http(
            "200 OK",
            &format!(r#"data: {{"error":{{"message":"{secret}"}}}}"#),
        );
        for resp in [bad, in_stream] {
            let (base, _server) = fake_engine(vec![resp]);
            let r = run(&base, &AtomicBool::new(false), &mut vec![]);
            assert_eq!(r, Err(CHAT_FAILED.into()));
        }
    }

    #[test]
    fn engine_off_gives_a_friendly_error() {
        // Bind then drop: the port is (almost surely) closed.
        let port = TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port();
        let r = run(
            &format!("http://127.0.0.1:{port}"),
            &AtomicBool::new(false),
            &mut vec![],
        );
        assert_eq!(r, Err(CHAT_FAILED.into()));
    }

    #[test]
    fn missing_model_file_says_download_first() {
        let err = resolve_model(None).unwrap_err();
        assert!(err.contains("Scarica il modello"), "{err}");
        assert_eq!(
            resolve_model(Some(PathBuf::from("/m/x.gguf"))),
            Ok(PathBuf::from("/m/x.gguf"))
        );
    }

    #[test]
    fn idle_minutes_are_clamped_to_one_to_sixty() {
        assert_eq!(idle_secs(0), 60);
        assert_eq!(idle_secs(1), 60);
        assert_eq!(idle_secs(12), 720);
        assert_eq!(idle_secs(60), 3600);
        assert_eq!(idle_secs(61), 3600);
        assert_eq!(idle_secs(u64::MAX), 3600);
    }
}
