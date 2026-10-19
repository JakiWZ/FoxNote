# Memoria di progetto: FoxNote (aggiornata il 19 ottobre 2026)

Documento per le prossime sessioni. Riassume la conversazione, le decisioni, gli scarti, i numeri misurati e cosa resta da fare. Per i dettagli del prototipo nativo vedi anche `/Users/user/Progetti IA/FoxNote-Native/README.md`.

## 1. Cos'è FoxNote e regole dell'utente

- App di note Markdown: **Tauri 2** (WKWebView) + React/TypeScript + CodeMirror 6 + core in Rust (rusqlite FTS5, serde_yaml_ng). Cartella: `/Users/user/IT/Progetti/Progetti IA/03 Produttività/Fox/FoxNote`.
- Obiettivo: unire **Obsidian + Notion**. Il Markdown resta la fonte di verità; SQLite (`<vault>/.foxnote/index.db`) è solo un indice ricostruibile; niente sincronizzazione; cifratura opzionale per nota; database nel formato `.base` di Obsidian Bases.
- Regole dell'utente (da rispettare sempre):
  - chiedere prima di decidere cose di design; fermarsi dopo ogni fase/passo;
  - **mai aprire `/Users/user/Vault`** (vault vero); vault di prova solo nella scratchpad della sessione;
  - commit solo locali, nessun push;
  - riportare cosa è stato provato davvero e cosa no.

## 2. Storia (in ordine)

1. **Fasi 0, 1, 2a, 2b e verifiche** (già fatte, committate localmente, mai pubblicate): WIP committato (v0.2.4), indice SQLite FTS5, tabella dei database con celle modificabili, viste multiple a schede, board con trascinamento, colori delle opzioni, tipo `status`. Verificata la compatibilità con Obsidian 1.14.4 (vedi `docs/ANALISI-NOTION.md` e la memoria di roadmap).
2. **Richiesta di velocità**: l'utente vuole la velocità di Zed / di `/Users/user/Progetti IA/Vitrus` ("punta tutto sulla velocità") e ha chiesto se serva restare su Tauri.
3. **Confronto Tauri / nativo**: lunghe discussioni su RAM, rischi, compromessi (FoxNote è un misto Notion+Obsidian, non un editor semplice come Vitrus).
4. **Prototipo nativo** `FoxNote-Native` in Rust/egui (cartella separata), poi completato fino alla parità e reso graficamente simile a Tauri su richiesta dell'utente.
5. **Misure** su vault di prova da 10k e 100k note e su una nota da 6,7 MB, su entrambe le app; ricerca web sui limiti di Obsidian e Notion con database grandi.
6. **Proposta di fusione** Tauri+nativo → prototipo ibrido (finestra web come figlia in una finestra nativa) → **abbandonato**.
7. **Decisione: strada B** = grafica web identica a oggi (Tauri) + lavoro pesante nel Rust e disegno solo di ciò che si vede. Il nativo resta come riferimento.
8. **Passi 1–2 della strada B fatti** (commit `31adaa9`).
9. **Ricontrollo del nativo** (benchmark e RAM a riposo) e **spike di live preview nel nativo** (commit `8653462`, ramo `spike/live-preview`).
10. Ultima domanda dell'utente: vorrebbe **"full nativo" con interfaccia uguale e identica**; ho spiegato i limiti e fatto il confronto della live preview. **Decisione ancora aperta** (vedi §7).

## 3. Decisioni prese

| Decisione | Motivo |
|---|---|
| Strada B: UI web identica + Rust per il lavoro pesante | l'utente tiene alla grafica identica e a non rifare tutto; priorità RAM/avvio, tabelle enormi, note grandi |
| Solo macOS | risposta dell'utente |
| Il prototipo egui resta come riferimento, non si modifica (salvo lo spike live preview, su ramo separato) | confronto e misure |
| Markdown fonte di verità, SQLite solo indice | scelta di fondo; conferma Logseq (la versione a DB ha diviso l'app) |
| Formato `.base`: `groupBy` sempre con `direction`; vista `board` | senza `direction` Obsidian rende illeggibile TUTTO il file |
| Obiettivi di prestazione: tabella 100k < 1 s con poche centinaia di MB; nota da 6,7 MB senza lag percepibile | piano approvato |

## 4. Scarti (idee abbandonate)

- **Ibrido con wry** (finestra web figlia nel nativo, editor CodeMirror dentro): abbandonato dopo la decisione per la strada B. Restano file non usati in `FoxNote-Native/editor-web/` (non committati); la modifica a `Cargo.toml`/`Cargo.lock` con wry è stata annullata.
- **TextEdit di egui** per le note grandi: scartato (1,58 GB e secondi di lag su 6,7 MB), sostituito da un editor virtualizzato (ropey + Fenwick).
- **`td` con `display:flex`** nella tabella: rompeva il layout; sostituito da icona `inline-block`.
- Altre tecnologie valutate solo in discussione, non provate: GPUI (Zed), Slint, iced, Skia.

## 5. Misure (release, Mac Apple Silicon)

| | Tauri prima | Tauri ora | Nativo |
|---|---|---|---|
| RAM a riposo | ~211 MB | ~211 MB | **110 MB** |
| Tabella 10k righe | ~1–2 s | n.m. | — |
| Tabella 100k righe | 15–30 s, ~7,6 GB | si apre e scorre fluido, ~0,9 GB | ~1,5 s, 341 MB |
| Board 10k | ~2 s | invariata (passo 3) | — |
| Elenco 100k note | ~10 s (vault in caricamento) | idem | 193 ms |
| Query tabella 100k | 3,5 s a freddo, ~430 ms a caldo | idem | 1,1 s freddo, ~460 ms caldo |
| Ricerca | 230–290 ms | idem | 260–356 ms |
| `set_property` | 5–8 ms | idem | <1 ms |
| Nota 6,7 MB | apre in ~3 s, scrittura a scatti, ~1,4 GB | invariata (passo 5) | fluida, 160–180 MB |

Il motore (indice e query) è lo stesso nei due; le differenze stanno nell'interfaccia. La finestra compare in 160–490 ms in entrambi. Non separato: tempo di apertura del vault 100k tra caricamento elenco e query.

**Ricerca web**: Notion limita a 250.000 righe per database e rallenta già da ~10k con relazioni/rollup; i problemi di Obsidian con vault grandi riguardano soprattutto grafo, plugin (Dataview), suggerimenti `[[` e cache dei metadati.

## 6. Lavoro fatto in questa fase (strada B + nativo)

- **Tauri** (commit `31adaa9`): `src/lib/virtual.ts` (+5 test) per la finestra di righe; `Bases.tsx` con tabella virtualizzata, `ROW_H=34`, `HEAD_H=36`, `<colgroup>`, righe spaziatrici; `patchRow`/`writeProps` (modifica locale senza rileggere tutto; ricarica solo in caso di errore); CSS `table-layout: fixed`. Verifiche: 237 test, typecheck OK, lint con 6 avvisi vecchi.
- **Nativo** (`/Users/user/Progetti IA/FoxNote-Native`): crate `core` (83 + 40 test), app egui con UI simile a Tauri, editor virtualizzato; ramo `spike/live-preview` (`8653462`): modulo `live.rs` con marcatori nascosti fuori dalla riga col cursore, titoli, grassetto, corsivo, codice, wikilink e link, elenchi, caselle, citazioni; mappatura clic→carattere. Non fatti: immagini, tabelle, embed, callout; a capo per parola; interlinea come Tauri.
- Confronto live preview sulla stessa nota (`Prova live.md`, copiata in `vault10k`): resa vicina; il nativo ha elenchi e caselle più curati, Tauri ha a capo per parola e spaziatura più ampia.

## 7. Da fare

**Decisione aperta (chiedere all'utente):** full nativo con grafica identica **oppure** strada B. Prima di decidere, opzione proposta: portare l'editor nativo a una resa praticamente uguale (a capo per parola, interlinea). Costo del full nativo: anteprima Markdown e live preview ricche (immagini, tabelle, embed), grafo, Canvas, terminale, formule, board con trascinamento, le fasi 2c/2d/2e. Limite: la resa dei caratteri (CoreText contro egui) non sarà identica al pixel.

**Se si prosegue con la strada B** (piano `/Users/user/.claude/plans/controlla-lo-stato-del-swift-mitten.md`), fermandosi dopo ogni passo:
1. ~~Tabella virtualizzata~~ fatto
2. ~~Modifica di cella senza ricaricare~~ fatto
3. **Board a carte progressive** (`BaseBoard.tsx`, `boardModel.ts`): prime ~60 carte per colonna con sentinella; `groupsFor` calcolato una volta.
4. Dati impaginati dal Rust (`query_base_rows`, cache, filtro/ordinamento in Rust) solo se serve per scendere sotto i ~300 MB.
5. Note enormi: modalità leggera sopra ~1 MB in `Editor.tsx`, dopo profilo.
6. Avvio e memoria: `[profile.release]` con `lto = "fat"` e `codegen-units = 1` in `src-tauri/Cargo.toml`; chunk all'avvio; indice aggiornato dal watcher.
- Misurare separatamente l'apertura del vault 100k (elenco contro query).
- Verificare nell'app la correzione CSS dell'icona nella colonna Nome (non ancora provata).

**Roadmap funzionale (da `docs/ANALISI-NOTION.md`):** 2c filtri e ordinamenti da interfaccia, 2d gestione colonne e creazione di un `.base`, 2e date con intervallo, calendario e timeline; poi relazioni, calcoli a piè di colonna, rollup/formule, template, side peek.

**Difetti noti non corretti:** anteprima senza immagini del vault su macOS/Linux (DOMPurify toglie `src="asset:…"`); falso avviso "modificata esternamente" dopo l'autosave; Canvas perde la prima modifica; `toggleTask` dipende da un updater eager; `restore_trash` non gestisce il prefisso `N_`; permesso asset perso riaprendo un vault chiuso (non provato).

## 8. Come provare nell'app vera (trappole)

- Il computer use non vede eseguibili nudi: serve il bundle `.app` (per il nativo: copiare il binario in `target/FoxNoteNative.app/Contents/MacOS/` e `codesign --force --sign -`; per Tauri: `npm run tauri build -- --debug --bundles app` o release in `src-tauri/target/release/bundle/macos/FoxNote.app`). Dopo ogni modifica ricompilare e riavviare.
- Il selettore file (`⇧⌘G` + percorso) a volte si blocca e ignora tutto, anche nel nativo: riavviare l'app e aprire un vault dai **recenti** (copiare prima la nota di prova dentro un vault già nei recenti).
- Escape e select native non funzionano col computer use; il drag HTML5 non va (usare pointer events); `<input type=date>` richiede Tab tra i segmenti.
- Strumenti di misura nella scratchpad: `t/launch` (Swift, tempo finestra + RSS), `ps -axo rss,pcpu,comm`, `cargo run --release --example bench <vault>` nel core nativo. Vault di prova: `vault10k`, `vault100k` (con `Compiti.base` e `Grande.md` da 6,7 MB), `vault-test`.

## 9. File di riferimento

- Piano approvato: `/Users/user/.claude/plans/controlla-lo-stato-del-swift-mitten.md`
- Memorie automatiche di Claude: `/Users/user/.claude/projects/-Users-user-IT-Progetti-Progetti-IA-03-Produttivit--Fox-FoxNote/memory/` (roadmap e test nell'app vera)
- Analisi Notion: `docs/ANALISI-NOTION.md`; cifratura: `docs/FORMATO-CIFRATURA.md`, `docs/MODELLO-DI-MINACCIA.md`
- Prototipo nativo: `/Users/user/Progetti IA/FoxNote-Native` (rami `master`, `spike/hybrid` abbandonato, `spike/live-preview`)
