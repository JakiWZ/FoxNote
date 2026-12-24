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
use crate::engine::Engine;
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
    /// On an assistant turn that asked for tools: the calls, as the engine sent them.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tool_calls: Option<serde_json::Value>,
    /// On a `tool` turn: which call this is the result of.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tool_call_id: Option<String>,
}

/// A tool call the model asked for; `arguments` is the JSON text, checked by the frontend.
#[derive(Serialize, Clone, Debug, PartialEq, Default)]
pub struct ToolCall {
    id: String,
    name: String,
    arguments: String,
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
#[serde(rename_all = "camelCase")]
struct AiDone {
    id: String,
    error: Option<String>,
    tool_calls: Vec<ToolCall>,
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
    /// Pieces of tool calls: (index, id, name, arguments fragment).
    Tools(Vec<(usize, Option<String>, Option<String>, String)>),
    Done,
    Error(String),
}

/// One line of the server-sent events of `/v1/chat/completions`.
/// `None` for lines that carry no text: blanks, `: ping` comments, deltas without content.
fn parse_line(line: &str) -> Result<Option<Line>, String> {
    #[derive(Deserialize)]
    struct Function {
        name: Option<String>,
        arguments: Option<String>,
    }
    #[derive(Deserialize)]
    struct ToolDelta {
        #[serde(default)]
        index: usize,
        id: Option<String>,
        function: Option<Function>,
    }
    #[derive(Deserialize)]
    struct Delta {
        content: Option<String>,
        #[serde(default)]
        tool_calls: Vec<ToolDelta>,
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
    let Some(delta) = raw.choices.into_iter().next().and_then(|c| c.delta) else {
        return Ok(None);
    };
    if !delta.tool_calls.is_empty() {
        return Ok(Some(Line::Tools(
            delta
                .tool_calls
                .into_iter()
                .map(|t| {
                    let f = t.function.unwrap_or(Function {
                        name: None,
                        arguments: None,
                    });
                    (t.index, t.id, f.name, f.arguments.unwrap_or_default())
                })
                .collect(),
        )));
    }
    Ok(delta.content.filter(|c| !c.is_empty()).map(Line::Chunk))
}

/// Joins streamed pieces into whole calls, by their index.
fn add_tool_pieces(
    calls: &mut Vec<ToolCall>,
    pieces: Vec<(usize, Option<String>, Option<String>, String)>,
) {
    for (index, id, name, args) in pieces {
        // A broken engine could send a huge index: drop it rather than allocate.
        if index > 32 {
            continue;
        }
        if calls.len() <= index {
            calls.resize(index + 1, ToolCall::default());
        }
        let call = &mut calls[index];
        if let Some(id) = id {
            call.id = id;
        }
        if let Some(name) = name {
            call.name = name;
        }
        call.arguments.push_str(&args);
    }
}

/// Streams a chat reply, calling `on_chunk` per piece, until done or cancelled;
/// returns the tool calls the model asked for (none when `tools` is None).
/// Users only see generic errors; the details go to stderr (never the key or the messages).
fn stream_chat(
    base: &str,
    key: &str,
    model: &str,
    messages: &[ChatMessage],
    tools: Option<&serde_json::Value>,
    cancel: &AtomicBool,
    mut on_chunk: impl FnMut(String),
) -> Result<Vec<ToolCall>, String> {
    let mut body = json!({ "model": model, "messages": messages, "stream": true });
    if let Some(tools) = tools {
        body["tools"] = tools.clone();
    }
    let mut calls = Vec::new();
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
            return Ok(Vec::new());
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
            Some(Line::Tools(pieces)) => add_tool_pieces(&mut calls, pieces),
            Some(Line::Done) => return Ok(calls),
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
    tools: Option<serde_json::Value>,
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
                    return Ok(Vec::new());
                }
                stream_chat(
                    &format!("http://127.0.0.1:{port}"),
                    &key,
                    &model_id,
                    &messages,
                    tools.as_ref(),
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
        let (tool_calls, error) = match result {
            Ok(calls) => (calls, None),
            Err(e) => (Vec::new(), Some(e)),
        };
        let _ = app.emit(
            "ai_done",
            AiDone {
                id: id.clone(),
                error,
                tool_calls,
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
            tool_calls: None,
            tool_call_id: None,
        }]
    }

    fn sse(content: &str) -> String {
        format!(
            "data: {}\n\n",
            json!({ "choices": [{ "delta": { "content": content } }] })
        )
    }

    fn run(base: &str, cancel: &AtomicBool, got: &mut Vec<String>) -> Result<(), String> {
        stream_chat(base, "k3y", "fast", &msgs(), None, cancel, |c| got.push(c)).map(|_| ())
    }

    /// One streamed piece of a tool call, as llama-server sends it.
    fn tool_sse(index: usize, id: Option<&str>, name: Option<&str>, args: &str) -> String {
        let mut f = json!({ "arguments": args });
        if let Some(n) = name {
            f["name"] = json!(n);
        }
        let mut t = json!({ "index": index, "function": f });
        if let Some(i) = id {
            t["id"] = json!(i);
        }
        format!(
            "data: {}\n\n",
            json!({ "choices": [{ "delta": { "tool_calls": [t] } }] })
        )
    }

    #[test]
    fn joins_streamed_tool_calls_and_sends_the_tools() {
        let body = format!(
            "{}{}{}{}{}data: [DONE]\n\n",
            sse("Va bene"),
            tool_sse(0, Some("c1"), Some("set_theme"), "{\"theme"),
            tool_sse(0, None, None, "\":\"light\"}"),
            tool_sse(1, Some("c2"), Some("open_view"), "{\"view\":\"graph\"}"),
            r#"data: {"choices":[{"finish_reason":"tool_calls","delta":{}}]}"#.to_string() + "\n\n",
        );
        let (base, server) = fake_engine(vec![http("200 OK", &body)]);
        let tools = json!([{ "type": "function", "function": { "name": "set_theme" } }]);
        let mut got = vec![];
        let calls = stream_chat(
            &base,
            "k",
            "fast",
            &msgs(),
            Some(&tools),
            &AtomicBool::new(false),
            |c| got.push(c),
        )
        .unwrap();
        assert_eq!(got, vec!["Va bene"]);
        assert_eq!(
            calls,
            vec![
                ToolCall {
                    id: "c1".into(),
                    name: "set_theme".into(),
                    arguments: r#"{"theme":"light"}"#.into()
                },
                ToolCall {
                    id: "c2".into(),
                    name: "open_view".into(),
                    arguments: r#"{"view":"graph"}"#.into()
                },
            ]
        );
        let req = req_json(&server.join().unwrap()[0]);
        assert_eq!(req["tools"][0]["function"]["name"], "set_theme");
    }

    #[test]
    fn without_tools_the_request_has_no_tools_field() {
        let (base, server) = fake_engine(vec![http("200 OK", "data: [DONE]\n\n")]);
        run(&base, &AtomicBool::new(false), &mut vec![]).unwrap();
        let req = req_json(&server.join().unwrap()[0]);
        assert!(req.get("tools").is_none(), "{req}");
    }

    #[test]
    fn tool_turns_reach_the_engine_with_their_ids() {
        let (base, server) = fake_engine(vec![http("200 OK", "data: [DONE]\n\n")]);
        let turns = vec![
            ChatMessage {
                role: "assistant".into(),
                content: String::new(),
                tool_calls: Some(json!([{ "id": "c1", "type": "function",
                    "function": { "name": "set_theme", "arguments": "{}" } }])),
                tool_call_id: None,
            },
            ChatMessage {
                role: "tool".into(),
                content: "fatto".into(),
                tool_calls: None,
                tool_call_id: Some("c1".into()),
            },
        ];
        stream_chat(
            &base,
            "k",
            "fast",
            &turns,
            None,
            &AtomicBool::new(false),
            |_| {},
        )
        .unwrap();
        let req = req_json(&server.join().unwrap()[0]);
        assert_eq!(req["messages"][0]["tool_calls"][0]["id"], "c1");
        assert_eq!(req["messages"][1]["tool_call_id"], "c1");
        assert!(req["messages"][1].get("tool_calls").is_none());
    }

    #[test]
    fn an_absurd_tool_index_is_dropped() {
        let mut calls = vec![];
        add_tool_pieces(
            &mut calls,
            vec![(1_000_000, Some("x".into()), None, "{}".into())],
        );
        assert!(calls.is_empty());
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
