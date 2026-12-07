# FoxNote — local AI built in (design)

## Intent
The user wants an AI inside FoxNote that runs on the Mac, with nothing to install
separately, and that can do the work: the user gives a task ("move November's
meeting notes into a folder and link them to the project"), the AI carries it out
on the vault, on cloned repositories and with git. The model must free its memory
when FoxNote is not being used.

## Goals
- Engine shipped inside FoxNote; models downloaded by FoxNote on first use.
- Four features: commands on the selection, chat about the open note, questions
  about the whole vault, link/tag suggestions on request.
- Agent: vault tasks (search, read, create, edit, move/rename, link), read and
  edit code in repositories from the Repos view, git commit of the vault.
- Memory freed: after N idle minutes; at once when minimized or hidden (cmd-H);
  after a configurable delay (default 60 s) when another app has the focus.

## Non-goals
- Cloud models; Ollama or any other external runtime.
- Agent shell access (llama-server's built-in `--tools` stay off: they include
  `exec_shell_command`).
- Linux/Windows engine builds in this round (CI release is stopped anyway).

## Anti-goals
- Notes leaving the Mac. Encrypted notes in a plaintext index or prompt cache.
- An agent that changes or deletes notes without a way back.

## Approaches considered
| | Chosen? | Why |
|---|---|---|
| Ollama (external) | no | the user wants nothing to install |
| `llama-server` as a Tauri sidecar, built static by us | **yes** | killing the process frees all RAM; a crash does not take FoxNote down; reuses the HTTP client; one 25 MB file with Metal embedded, only system libraries (verified with `otool -L`) |
| `llama-cpp-2` crate in-process | no | a llama.cpp crash closes FoxNote; cmake in every build; harder universal build |
| mistral.rs | no | heaviest build, less proven on Mac |
| Official llama.cpp binaries | no | need 8 dylibs next to the binary (`@loader_path`), signing each |

## Models (measured on the user's M5 32 GB, 6 vault/code/git tasks x 2 runs)
| Role | Model (GGUF) | Size | Peak RAM | Result |
|---|---|---|---|---|
| Fast: selection commands, suggestions | ggml-org gemma-4-E4B-it-Q4_0 | 4.6 GB | 5.5 GB | 10/12, unreliable as agent |
| Agent: agent, chat, vault Q&A, code, git | unsloth Qwen3.6-35B-A3B-UD-IQ4_XS | 17.7 GB | 17.8 GB | 12/12, ~90 s per round |
| Embeddings for vault Q&A | Qwen Qwen3-Embedding-0.6B-Q8_0 | 0.64 GB | — | best multilingual under 1 GB (secondary sources) |

URLs and SHA-256 are pinned in code; a download that does not match is deleted.
Only one chat model is loaded at a time.

## Decisions taken with the user
- HTTP from Rust with `ureq` (now with TLS: Hugging Face downloads).
- Agent autonomy has three modes, set in Settings and per task: **Manual**
  (approve every change), **Auto** (apply all, "Undo all" at the end), **Mixed**
  (default: create/link/append alone; move, rename, merge, delete, code edits
  and commits need approval).
- Encrypted notes are never indexed; the agent can read them only while the
  vault is unlocked, and never writes them to disk in plaintext.
- Suggestions only on request.

## How it works
- **Engine**: `scripts/build-llama-server.sh` clones llama.cpp at a pinned tag
  (`b13034`, commit `04a0341`) and builds `llama-server` static
  (`BUILD_SHARED_LIBS=OFF`, `GGML_METAL_EMBED_LIBRARY=ON`, `LLAMA_OPENSSL=OFF`)
  into `src-tauri/binaries/llama-server-<triple>` (gitignored); universal via
  `lipo`. Declared as `bundle.externalBin`; the release workflow runs the script.
- **Process manager (Rust)**: starts llama-server on demand on 127.0.0.1 with a
  random port and an `--api-key` generated per launch, `--sleep-idle-seconds`
  = idle minutes x 60 (verified: weights freed, 1113 MB to 163 MB, auto reload),
  waits for `/health` 200. Stops it (kill) on unload; restarts when the model
  changes. A second instance with `--embeddings` serves the embedding model.
- **Streaming**: `/v1/chat/completions` SSE (`data: {...delta.content}`,
  `data: [DONE]`), same `ai_chunk`/`ai_done` events as today.
- **Unload hook** (frontend): blur + delay, focus cancels, `visibilitychange`
  hidden unloads at once (to verify in WKWebView during the preview).
- **Agent loop (Rust)**: OpenAI tool calls; tools run in Rust, paths confined to
  the vault or to a repo from the Repos view; each change recorded in a journal
  so "Undo all" can revert it; deletions go to FoxNote's trash.
- **Downloads**: to the app data dir, `.part` file, progress events, resume,
  SHA-256 check, free-space check before starting.

## Decisions added on 2026-12-07 (after PR 1)
- One entry point: a small orange **circle with the fox** at the bottom of the
  left bar, just above the existing Home fox button. It opens a **floating chat
  window** above it (Esc closes). The circle shows a spinning ring while a model
  loads or answers (none with "Reduce motion"). A setting hides the circle.
- The assistant should eventually do everything the user can: notes, vault
  organisation and **all settings, encryption included, each change approved**.
- Roles are fixed: **fast model for chat and selection commands, agent model for
  actions**; the chat shows which one is working. The model radio in Settings
  goes away (both rows keep their download buttons).
- Selection commands (Riassumi, Correggi, Traduci IT↔EN, Continua) show the
  result **as a preview in the chat** with Sostituisci / Inserisci sotto /
  Scarta; nothing changes in the note until the user picks.
- The conversation lives in memory while FoxNote is open (no file on disk,
  so no note text, encrypted or not, is written anywhere); "Nuova chat" clears it.

## Order of work (one PR each)
1. Engine: build script + sidecar + process manager + streaming; replaces the
   Ollama client. Unload hook. Settings: model choice and download.
2. Fox circle + floating chat about the open note + selection commands with preview.
3. (merged into 2)
4. Agent on the vault and settings with Manual / Auto / Mixed and undo.
5. Agent on repositories (read, edit code) and git commit of the vault.
6. Vault Q&A with embeddings; link/tag suggestions.

## Left to the builder
Prompt wording, tool descriptions, UI layout of the approval list (following the
existing panels), context size per model (16k used in the test).

## Risks
- First download is 4.6 GB / 17.7 GB: needs space and time; show it clearly.
- The agent test is small (12 runs per model): Mixed mode is the default for
  this reason.
- App not notarized: a bundled executable may need signing for Gatekeeper.
- `visibilitychange` on minimize/hide in WKWebView is not verified yet.
