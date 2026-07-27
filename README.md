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
  App.tsx              orchestrazione: routing viste, palette, menu
  state/               SettingsProvider, ToastProvider, DialogProvider
  hooks/               useTabs, useVaultTree, useCryptoSession,
                       useGitAutomation, useGraph, useBacklinks, ...
  components/
    editor/            Editor, Preview, livePreview, slashComplete
    views/             GraphView, Canvas, Bases, Kanban, Calendar
    panels/            FileTree, GitPanel, StarredPanel, ActivityBar,
                       CommandPalette
    crypto/            CryptoSettings, UnlockPanel
    shell/             Welcome, SettingsModal, TrashModal, Icon, Dialogs
    terminal/          TerminalPanel
  lib/                 api.ts, embeds, panels, settings, vaults
src-tauri/src/
  vault/mod.rs         comandi filesystem + ricerca (test in tests.rs)
  vault/tests.rs       data integrity, confini del vault, write atomic
  crypto/mod.rs        stato della sessione + comandi (test in tests.rs)
  crypto/tests.rs      locked vault, poisoned mutex, folder encrypt/decrypt
  benches/vault.rs     list/search/tags su 1k/5k/10k note
  terminal.rs          sessioni PTY e streaming
  lib.rs               registrazione comandi
```

## Roadmap

Fatte dopo la prima stesura di questo elenco: live preview in-line, backlink e
outline, tag e ricerca per tag, riquadri ridimensionabili, impostazioni
persistenti e tavolozza comandi (`⌘P`), build firmate per macOS, Linux e
Windows, cifratura opzionale delle note (per singola nota, per cartella, con
recupero parziale), blocco automatico del vault su inattività e su blur,
benchmark delle scansioni con criterion, indicatore delle note cifrate
nell'albero, terminale con tab multipli, integrazione Git opzionale.

Da fare:

- **Indice di ricerca** in Rust: oggi ogni scansione (search, tags, graph)
  rilegge tutto il vault. A 10k note le scansioni costano ~130 ms ciascuna
  (vedi `cargo bench --bench vault`). Un indice su disco cambierebbe l'ordine
  di grandezza.
- **Firma dell'updater**: oggi l'updater è verificato da minisign ma le chiavi
  di firma vivono come segreto della CI. Documentare il flusso di ripristino
  in caso di chiave persa.
- **E2E su macOS**: oggi gli E2E girano solo su Ubuntu perché WKWebView non
  ha un driver WebDriver pubblico. Valutare `tauri-driver` su macOS.
- **Sincronizzazione opzionale**: oggi non c'è. Il modello di minaccia cita
  esplicitamente che aggiungerla riaprirebbe la sezione avversari.

## Sicurezza

- [Modello di minaccia](docs/MODELLO-DI-MINACCIA.md) — da cosa l'app protegge, da cosa no, e le prove raccolte.
- [Formato di cifratura](docs/FORMATO-CIFRATURA.md) — la specifica completa, con un decifratore di riferimento indipendente da FoxNote.
- [SECURITY.md](SECURITY.md) — come segnalare una vulnerabilità.

## Licenza

MIT — vedi [LICENSE](LICENSE).
