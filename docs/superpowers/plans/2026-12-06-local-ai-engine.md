# Local AI engine (PR 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** FoxNote downloads a model, starts its bundled `llama-server` on demand, streams replies, and frees the memory when not in use.

**Architecture:** A static `llama-server` built by a repo script ships as a Tauri `externalBin`. Rust (`ai.rs`, `engine.rs`, `models.rs`) owns the process, the downloads and the HTTP calls; the frontend only invokes commands and listens to events. The existing `ai_chunk`/`ai_done` contract and `streamChat` stay.

**Tech Stack:** Rust (Tauri 2, ureq 3 with rustls, sha2 0.11), React/TS, Vitest, cargo test.

**Spec:** `docs/superpowers/specs/2026-12-06-local-ai-design.md`

## Global Constraints

- llama.cpp tag `b13034` (commit `04a0341`); cmake flags `-DBUILD_SHARED_LIBS=OFF -DGGML_METAL=ON -DGGML_METAL_EMBED_LIBRARY=ON -DLLAMA_OPENSSL=OFF -DLLAMA_BUILD_TESTS=OFF -DLLAMA_BUILD_EXAMPLES=OFF`.
- `otool -L` of the built binary lists only `/System/...` and `/usr/lib/...`.
- Engine listens on `127.0.0.1` only, random free port, `--api-key` random per launch, never `--tools` / `--agent`.
- Catalog (exact):
  - `fast`: `https://huggingface.co/ggml-org/gemma-4-E4B-it-GGUF/resolve/main/gemma-4-E4B-it-Q4_0.gguf`, sha256 from the HF API `lfs.oid`, 4 590 807 392 bytes.
  - `agent`: `https://huggingface.co/unsloth/Qwen3.6-35B-A3B-GGUF/resolve/main/Qwen3.6-35B-A3B-UD-IQ4_XS.gguf`, sha256 from the HF API, size from the HF API.
  - `embed`: `https://huggingface.co/Qwen/Qwen3-Embedding-0.6B-GGUF/resolve/main/Qwen3-Embedding-0.6B-Q8_0.gguf`, sha256 `06507c7b42688469c4e7298b0a1e16deff06caf291cf0a5b278c308249c3e439`, 639 150 592 bytes. (Downloaded only in PR 6; listed now so the catalog is complete.)
- Models live in `<app_data_dir>/models/<file>`; partial downloads as `<file>.part`.
- Context size `-c 16384`, `-ngl 99`; `--sleep-idle-seconds` = `aiIdleMinutes * 60`.
- User-facing messages in Italian, generic; details only in `eprintln!` logs.
- macOS only in this PR.

## Review Focus

1. Download interrupted (network drop, app quit): next start resumes from `.part`, never leaves a corrupt `.gguf` that looks complete.
2. Disk too small for the model: refused before downloading, with the needed size in the message.
3. Second request while the engine is still loading: waits for the same launch, never spawns two servers.
4. FoxNote quits or crashes: no orphan `llama-server` left holding 18 GB (kill on exit; on next start, a stale server is not reused).
5. Model switched in Settings while a reply streams: the reply ends with an error, the new model loads next time, no hang.

---

### Task 1: Static engine build and sidecar wiring

**Files:**
- Create: `scripts/build-llama-server.sh`
- Modify: `.gitignore` (add `src-tauri/binaries/`), `src-tauri/tauri.conf.json` (`bundle.externalBin: ["binaries/llama-server"]`), `.github/workflows/release.yml` (run the script before `tauri-action`, macOS job, `universal`)
- Test: manual verification commands below

**Interfaces:**
- Produces: binary at `src-tauri/binaries/llama-server-<target-triple>`; inside the built app it sits next to the main executable as `llama-server` (Tauri strips the triple).

- [ ] **Step 1:** Script usage `scripts/build-llama-server.sh [aarch64-apple-darwin|x86_64-apple-darwin|universal-apple-darwin]` (default: `rustc --print host-tuple`). Clones into `target/llama.cpp-b13034` if absent, checks `git rev-parse HEAD` starts with `04a0341`, builds per arch with `CMAKE_OSX_ARCHITECTURES`, `lipo -create` for universal, copies to `src-tauri/binaries/`. `set -euo pipefail`.
- [ ] **Step 2:** Run `bash scripts/build-llama-server.sh` → file exists; `otool -L` shows only system libraries; `--version` prints `commit 04a0341`.
- [ ] **Step 3:** `npx tauri build --no-bundle` prints «Built» and `src-tauri/target/release/llama-server` exists.
- [ ] **Step 4:** Commit `build: bundle a static llama-server as sidecar`.

### Task 2: Model catalog and verified download

**Files:**
- Create: `src-tauri/src/models.rs`
- Modify: `src-tauri/Cargo.toml` (`ureq` features `["json", "rustls"]`, `sha2 = "0.11"`), `src-tauri/src/lib.rs`
- Test: `#[cfg(test)]` in `models.rs` with the fake HTTP server pattern already in `ai.rs` tests

**Interfaces:**
- Produces:
  - `pub struct ModelSpec { pub id: &'static str, pub file: &'static str, pub url: &'static str, pub sha256: &'static str, pub size: u64 }`, `pub const CATALOG: [ModelSpec; 3]`, `pub fn spec(id: &str) -> Option<&'static ModelSpec>`
  - `fn download(url: &str, dest: &Path, sha256: &str, size: u64, cancel: &AtomicBool, progress: impl FnMut(u64)) -> Result<(), String>`
  - commands `ai_models(app) -> Vec<ModelState { id, size, downloaded: bool }>`, `ai_download(app, id)` (emits `ai_download_progress { id, done, total }`, `ai_download_done { id, error: Option<String> }`), `ai_download_cancel(id)`, `pub fn model_path(app, id) -> Option<PathBuf>` (Some only if the final file exists)

- [ ] **Step 1: Failing tests:** `download_writes_file_only_when_hash_matches` (good body → final file present, no `.part`); `wrong_hash_deletes_part_and_errors` (error contains «non corrisponde», neither file left); `resumes_from_part_with_range_header` (pre-existing `.part` of N bytes → request carries `Range: bytes=N-`, final file = whole body); `cancel_keeps_part_for_resume`; `refuses_when_disk_too_small` (inject `free_space` returning less than size → error mentions «GB»); `unknown_id_is_rejected`.
- [ ] **Step 2:** `cargo test models::` → FAIL (not defined).
- [ ] **Step 3:** Implement. Add `fs4 = "1.1"` and read free space with `fs4::available_space(dir)`; `download` takes `free_space: u64` so tests inject it. Hash with `sha2::Sha256` while streaming (feed the existing `.part` bytes first on resume); rename `.part` → final only after the hash matches.
- [ ] **Step 4:** `cargo test models::` → PASS; clippy clean.
- [ ] **Step 5:** Commit `feat(ai): model catalog with resumable, verified downloads`.

### Task 3: Engine process manager

**Files:**
- Create: `src-tauri/src/engine.rs`
- Modify: `src-tauri/src/lib.rs` (`.manage(Engine::default())`, kill on `RunEvent::Exit` via `.build(...).run(|app, e| ...)`)
- Test: `#[cfg(test)]` in `engine.rs`; a fake engine script for the process tests

**Interfaces:**
- Consumes: `models::model_path`.
- Produces:
  - `pub struct Engine` (Default) holding `Mutex<Option<Running { child: Child, port: u16, key: String, model: String }>>`
  - `pub fn args(model: &Path, port: u16, key: &str, idle_secs: u64) -> Vec<String>`
  - `pub fn ensure(&self, spawn: impl Fn(&[String]) -> io::Result<Child>, model_id: &str, model: &Path, idle_secs: u64) -> Result<(u16, String), String>` — reuses the running server if same model and alive, otherwise stops it and starts a new one, waits for `/health` 200 (timeout 120 s)
  - `pub fn stop(&self)`
  - `pub fn engine_bin() -> PathBuf` = `current_exe().parent().join("llama-server")`

- [ ] **Step 1: Failing tests:** `args_bind_loopback_with_key_and_idle` (contains `--host 127.0.0.1`, `--port`, `--api-key`, `--sleep-idle-seconds 300` for 5 min, never `--tools`/`--agent`); `free_port_is_nonzero_and_bindable`; `ensure_reuses_live_server_for_same_model`, `ensure_restarts_on_model_change`; `concurrent_ensure_starts_once`; `stop_kills_child` (`try_wait` returns Some).
- [ ] **Step 2:** `cargo test engine::` → FAIL.
- [ ] **Step 3:** Implement. Port: bind `127.0.0.1:0`, read it, drop the listener. Key: 16 bytes from `getrandom = "0.4"` (already used by `foxnote-crypto`), hex-encoded. Child stdout/stderr → `Stdio::null()`. Fake engine in tests: `ensure` takes a `spawn: impl Fn(&[String]) -> io::Result<Child>`; tests pass a closure starting `sleep 30` and serve `/health` from a test `TcpListener` thread on the chosen port.
- [ ] **Step 4:** `cargo test engine::` → PASS.
- [ ] **Step 5:** Commit `feat(ai): start and stop the bundled engine on demand`.

### Task 4: Chat over the engine (replaces the Ollama client)

**Files:**
- Modify: `src-tauri/src/ai.rs` (SSE instead of NDJSON; `ai_chat(app, state, id, model_id, messages, idle_minutes)`; `ai_status` → `{ running: bool, model: Option<String> }`; `ai_unload()` → `Engine::stop`), `src/lib/api.ts`, `src/lib/ai.ts`, `src/lib/ai.test.ts`
- Test: existing `ai.rs` tests rewritten for SSE; `ai.test.ts`

**Interfaces:**
- Consumes: `Engine::ensure`, `models::model_path`.
- Produces: frontend `aiChat(id, modelId, messages, idleMinutes)`, `aiUnload()`, `aiModels()`, `aiDownload(id)`, `aiDownloadCancel(id)`; events unchanged (`ai_chunk`, `ai_done`) plus download events from Task 2.

- [ ] **Step 1: Failing tests (Rust):** `parses_sse_delta_done_and_error` (`data: {"choices":[{"delta":{"content":"Ciao 🦊"}}]}` → Chunk; `data: [DONE]` → Done; `data: {"error":{"message":"x"}}` → Error("x"); blank and `: ping` lines skipped); `stream_sends_bearer_key`; `missing_model_file_says_download_first` (error contains «Scarica il modello»). Keep the existing cancel and «server off» tests adapted.
- [ ] **Step 2:** `cargo test ai::` → FAIL.
- [ ] **Step 3:** Implement; `ai_chat` resolves model path, calls `ensure` inside the worker thread (loading must not block the command), then streams.
- [ ] **Step 4:** Update `api.ts` wrappers and `streamChat` options (`modelId`, `idleMinutes` instead of `model`, `keepAlive`); remove `keepAlive()`; update `ai.test.ts` expectations accordingly (behaviour change requested by the user: Ollama → bundled engine).
- [ ] **Step 5:** `cargo test`, `npx vitest run`, `npm run lint`, `npm run typecheck` → green. Commit `feat(ai): stream chat from the bundled engine`.

### Task 5: Settings, download UI and memory release

**Files:**
- Modify: `src/lib/settings.ts` (`aiModel` default `"fast"`, values `"fast" | "agent"`; keep `aiEnabled`, `aiIdleMinutes`, `aiBackgroundSeconds`), `src/components/shell/SettingsModal.tsx` (IA section: model radio with size and RAM, «Scarica» / progress / «Annulla» per model), `src/hooks/useAiUnload.ts` (+ test, already written: `aiUnload()` now takes no args), `src/App.tsx` (already mounts the hook)
- Test: `src/hooks/useAiUnload.test.ts`, `src/components/shell/SettingsModal.ai.test.tsx`

**Interfaces:**
- Consumes: `aiModels`, `aiDownload`, `aiDownloadCancel`, `aiUnload`.

- [ ] **Step 1: Failing tests:** `shows_size_and_download_button_for_missing_model`; `progress_updates_from_events` (mock `listen`, emit `ai_download_progress` → «45%»); `double_click_on_download_starts_once`; `download_error_shows_generic_message`; existing `useAiUnload` tests adapted to `aiUnload()`.
- [ ] **Step 2:** `npx vitest run` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** All checks green; `npx tauri build --no-bundle` → «Built».
- [ ] **Step 5: Preview (real app):** download `fast`, ask a chat question via a temporary dev path (selection commands come in PR 2: use the Settings «Prova» button that sends «Rispondi solo: ok» and shows the reply), then measure `ps -o rss= -p $(pgrep -x llama-server)`: after reply (~5 GB), after cmd-M (process gone), after cmd-H (gone), after cmd-Tab under/over the delay. Clicks at coordinates from fresh screenshots; `sleep` and screenshot in separate blocks.
- [ ] **Step 6:** Commit `feat(ai): download models and free memory when FoxNote is idle`.
