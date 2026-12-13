<p align="center"><img src="assets/logo/foxnote-icon.svg" width="96" alt="FoxNote logo"></p>

<h1 align="center">FoxNote</h1>

<p align="center">
  <a href="https://github.com/JakiWZ/FoxNote/releases/latest"><img src="https://img.shields.io/github/v/release/JakiWZ/FoxNote" alt="Latest release"></a>
  <a href="https://github.com/JakiWZ/FoxNote/actions/workflows/analisi.yml"><img src="https://github.com/JakiWZ/FoxNote/actions/workflows/analisi.yml/badge.svg" alt="Static analysis"></a>
  <a href="https://github.com/JakiWZ/FoxNote/actions/workflows/e2e.yml"><img src="https://github.com/JakiWZ/FoxNote/actions/workflows/e2e.yml/badge.svg" alt="E2E tests"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-all%20rights%20reserved-lightgrey.svg" alt="License: all rights reserved"></a>
  <img src="https://img.shields.io/badge/Rust-Tauri%202-orange?logo=rust" alt="Rust + Tauri 2">
  <img src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black" alt="React 19">
</p>

A **local-first Markdown notes app** inspired by Obsidian, with a real **integrated terminal** in the style of VS Code. Built with **Rust (Tauri 2)** and **React + TypeScript**. Runs on macOS, with Windows and Linux in beta.

*Leggi in italiano: [README.it.md](README.it.md).*

## Features

- **Vault**: open any folder; notes are plain `.md` files on disk.
- **File explorer** with a context menu (new note/folder, rename, delete).
- **Markdown editor** on CodeMirror 6, with live preview and a split source/preview mode.
- **Wikilinks** `[[Note]]` and `[[Note|alias]]`: clickable, create the note if missing, highlight broken links. Backlinks and outline.
- **Graph view**: force-directed graph of the links between notes.
- **Full-text search** backed by an on-disk SQLite FTS5 index (~25 ms on 10k notes), plus tags and mentions.
- **Real terminal** running your own shell (`zsh -l`) with multiple tabs: run `claude`, `opencode` or any command.
- **Optional per-note encryption**: Argon2id + XChaCha20-Poly1305. Files stay `.md`, unencrypted notes stay readable anywhere. The [format is fully documented](docs/FORMATO-CIFRATURA.md), with an independent reference decryptor.
- **Optional Git integration**, command palette (`⌘P`), light/dark theme, auto-update verified with a signature.

## Install

Download the latest build from [Releases](https://github.com/JakiWZ/FoxNote/releases/latest).

The apps are not signed with an Apple or Microsoft certificate, so the system warns you the first time you open them. Each release comes with SHA-256 checksums.

## Development

Requirements: [Rust](https://rustup.rs), Node ≥ 20 and the [Tauri system dependencies](https://v2.tauri.app/start/prerequisites/).

```bash
npm install
npm run tauri dev      # run in development mode
npm run tauri build    # build the .app bundle / installer
npm test               # unit tests (Vitest)
npm run lint && npm run typecheck
cd src-tauri && cargo test
```

`npm install` also points git at `.githooks/`, so the checks run locally:

- before every commit: a search for secrets (needs [gitleaks](https://github.com/gitleaks/gitleaks)), lint, typecheck and tests, plus the Rust checks when Rust files are staged;
- before every push: `npm audit`, `cargo audit` and a production build of the frontend.

`--no-verify` skips them once. On GitHub, Actions only builds releases (on a tag) and runs a weekly audit. The other workflows (tests, static analysis, cross-platform build check, e2e, fuzzing) start by hand from *Actions → Run workflow*: run the build check before tagging a release.

The app bundles a local AI engine (`llama-server`). Run `bash scripts/build-llama-server.sh` once (needs `cmake`) before `tauri dev` or `tauri build`.

## Tech stack

| Layer | Technology |
|---|---|
| Desktop shell | Tauri 2 (Rust) |
| Filesystem / search | Rust (`walkdir`, SQLite FTS5) |
| Terminal | Rust `portable-pty` + `@xterm/xterm` |
| UI | React 19 + TypeScript + Vite |
| Editor | CodeMirror 6 |
| Graph | `d3-force` on canvas |

## Project structure

```
src/                 React frontend
  App.tsx            view routing, palette, menus
  state/             settings, toast and dialog providers
  hooks/             tabs, vault tree, crypto session, git automation, graph, backlinks
  components/        editor, views (graph, canvas, kanban, calendar), panels, crypto, terminal
  lib/               API bindings, embeds, settings, vaults
src-tauri/src/
  vault/             filesystem + search commands (tests: data integrity, vault boundaries, atomic writes)
  crypto/            encryption session and commands
  terminal.rs        PTY sessions and streaming
  benches/vault.rs   list/search/tags benchmarks on 1k/5k/10k notes
e2e/                 end-to-end tests
```

## Security

- [Threat model](docs/MODELLO-DI-MINACCIA.md) — what the app protects against, what it doesn't, and the evidence collected.
- [Encryption format](docs/FORMATO-CIFRATURA.md) — full specification with a reference decryptor.
- [SECURITY.md](SECURITY.md) — how to report a vulnerability.

CI audits the dependencies every week; static analysis, E2E tests and fuzzing are started by hand.

## Roadmap

- Document the recovery flow for the updater signing key.
- E2E tests on macOS (today they run on Linux and Windows: WKWebView has no public WebDriver).
- Optional sync (would reopen the adversary section of the threat model).

## License

All rights reserved: the code can be read, but not copied or reused without permission (see [LICENSE](LICENSE)). FoxNote is an independent project, not affiliated with Obsidian.
