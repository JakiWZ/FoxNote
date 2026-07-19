# 🦊 FoxNote

Un editor di note **Markdown locale-first** ispirato a Obsidian, con **terminale integrato** stile VS Code. Open source, costruito in **Rust (Tauri 2)** + **React/TypeScript**. Cross-platform: macOS oggi, Linux e Windows in arrivo.

## Funzionalità

- 📁 **Vault**: apri una cartella qualsiasi; le note sono normali file `.md` su disco.
- 🗂 **File explorer** con menu contestuale (nuova nota/cartella, rinomina, elimina).
- ✎ **Editor Markdown** con CodeMirror 6 (sintassi, undo/redo, `⌘S` per salvare).
- 👁 **Anteprima** renderizzata + modalità **Split** (sorgente | anteprima).
- 🔗 **Wikilink** `[[Nota]]` e `[[Nota|alias]]`: cliccabili, creano la nota se non esiste, evidenziano i link mancanti.
- 🕸 **Graph view**: grafo force-directed dei collegamenti tra note.
- 🔍 **Ricerca full-text** su tutto il vault.
- ⌨️ **Terminale interno reale** con la tua shell (`zsh -l`) e **tab multipli** — lancia `claude`, `opencode` o qualsiasi comando come nel terminale del tuo Mac.
- ☀️/🌙 **Tema chiaro/scuro**.

## Stack

| Livello | Tecnologia |
|--------|-----------|
| Shell desktop | Tauri 2 (Rust) |
| Filesystem / ricerca | Rust (`walkdir`) |
| Terminale | Rust `portable-pty` + `@xterm/xterm` |
| UI | React 19 + TypeScript + Vite |
| Editor | CodeMirror 6 |
| Grafo | `d3-force` su canvas |

## Sviluppo

Prerequisiti: [Rust](https://rustup.rs), Node ≥ 20, e le dipendenze di sistema di [Tauri](https://v2.tauri.app/start/prerequisites/).

```bash
npm install
npm run tauri dev      # avvia in modalità sviluppo
npm run tauri build    # crea il bundle .app / installer
```

## Struttura

```
src/                    frontend React
  components/           FileTree, Editor, Preview, GraphView, TerminalPanel
  lib/api.ts            wrapper tipizzati dei comandi Rust
src-tauri/src/
  vault.rs              comandi filesystem + ricerca
  terminal.rs           sessioni PTY e streaming
  lib.rs                registrazione comandi
```

## Roadmap

- Live preview in-line (stile Obsidian) invece di sorgente/anteprima separati
- Backlink e outline panel
- Tag e ricerca per tag
- Riquadri ridimensionabili con drag
- Impostazioni persistenti e tavolozza comandi (`⌘P`)
- Build firmate per Linux e Windows

## Licenza

MIT — vedi [LICENSE](LICENSE).
