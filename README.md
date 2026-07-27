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
- 🔒 **Cifratura opzionale, nota per nota**: Argon2id + XChaCha20-Poly1305, il file resta `.md` e le note non cifrate restano leggibili ovunque. Formato [documentato per intero](docs/FORMATO-CIFRATURA.md), con decifratore di riferimento indipendente dall'app.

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

Fatti dopo la prima stesura di questo elenco: live preview in-line, backlink e
outline, tag e ricerca per tag, riquadri ridimensionabili, impostazioni
persistenti e tavolozza comandi (`⌘P`), build firmate per macOS, Linux e
Windows, cifratura opzionale delle note.

Da fare:

- Blocco automatico del vault dopo inattività
- Indicatore delle note cifrate nell'albero
- Cifratura di un'intera cartella in un colpo solo
- Prestazioni su vault molto grandi (migliaia di note): mai misurate

## Sicurezza

- [Modello di minaccia](docs/MODELLO-DI-MINACCIA.md) — da cosa l'app protegge, da cosa no, e le prove raccolte.
- [Formato di cifratura](docs/FORMATO-CIFRATURA.md) — la specifica completa, con un decifratore di riferimento indipendente da FoxNote.
- [SECURITY.md](SECURITY.md) — come segnalare una vulnerabilità.

## Licenza

MIT — vedi [LICENSE](LICENSE).
