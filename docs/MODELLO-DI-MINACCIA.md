# Modello di minaccia di FoxNote

Da cosa questa app protegge, da cosa **non** protegge, e perché alcune difese
che si trovano nelle liste di controllo qui non hanno senso. Serve a decidere
cosa vale la pena costruire, e a rendere le omissioni scelte visibili invece
che dimenticanze.

Aggiornato al 27/07/2026.

---

## 1 · Che cosa è FoxNote

Un'app di note **locale**, opensource, senza server, senza account, senza
sessioni e senza ruoli. Le note sono file markdown in una cartella dell'utente.
L'app va in rete solo per: il controllo aggiornamenti (GitHub), il download dei
modelli IA scelti dall'utente (Hugging Face, verificati con SHA-256), le
anteprime e gli embed dei link nelle note, e Git con `gh`/`glab` quando si
usano. L'IA gira sul computer: il testo delle note non esce.

Questo determina tutto il resto.

## 2 · Beni da proteggere

| Bene | Dove sta | Perché conta |
|---|---|---|
| Le note | file `.md` nel vault | è il lavoro dell'utente |
| Il keyfile `.foxnote-key` | radice del vault | senza, le note cifrate sono perse per sempre |
| La master key in chiaro | solo in memoria | chi la ottiene legge tutte le note cifrate |
| La password del vault | solo nella testa dell'utente | non è scritta da nessuna parte, di proposito |
| Gli artefatti di rilascio | GitHub Releases | un pacchetto manomesso gira sulle macchine altrui |
| La chiave di firma degli aggiornamenti | segreto della CI | chi la ottiene può distribuire un falso aggiornamento |

## 3 · Chi è l'avversario

| Avversario | Cosa può fare | Come lo affrontiamo |
|---|---|---|
| **Chi legge il disco a freddo** — backup, cartella condivisa, sincronizzazione, portatile rubato o venduto | leggere i file, copiarli | cifratura opzionale per singola nota: Argon2id → master key → XChaCha20-Poly1305. È lo scenario principale. |
| **Chi manomette il disco** | modificare o corrompere i file del vault | AEAD su ogni nota: una nota alterata viene rifiutata, non mostrata alterata. Blocchi legati fra loro contro riordino e troncamento. |
| **Una nota ostile** ricevuta da terzi o sincronizzata | markdown, embed o wikilink costruiti per fare danno | contenuto sanificato (DOMPurify), niente iframe dal markup, elenco chiuso di provider per gli embed, CSP restrittiva, protocollo asset limitato alla cartella del vault |
| **Un vault ostile con dentro un `.git`** | nominare comandi che git esegue da solo (`core.fsmonitor`, filtri, hook) | git non parte finché l'utente non autorizza quella cartella; l'elenco sta fuori dai vault |
| **Chi manomette un aggiornamento** in transito o sul mirror | servire un binario falso | firma minisign verificata prima dell'installazione; da questo giro anche i checksum pubblicati per chi scarica a mano |
| **Una dipendenza compromessa** | eseguire codice nostro tramite una libreria | `npm audit`, `cargo audit`, Dependabot su tre ecosistemi, permessi Tauri ridotti al minimo |
| **La webview stessa**, se un difetto la compromette | invocare i comandi Rust con parametri arbitrari | il backend **non si fida della webview**: ogni comando che tocca il filesystem verifica che il percorso resti dentro il vault |

### Chi **non** è l'avversario

**L'utente sulla propria macchina.** Non è una svista: è il principio dell'app.
Le note appartengono a chi le scrive, il formato è documentato apposta perché
siano recuperabili senza FoxNote, e la licenza consente di modificare l'app.

Da qui discendono le esclusioni della sezione 5.

## 4 · Confini di fiducia

```
   rete  ──── aggiornamenti ────►  fidato SOLO dopo verifica della firma
   disco ──── note, keyfile  ────►  MAI fidato: tutto passa dai parser
 webview ──── comandi Tauri  ────►  MAI fidato: percorsi verificati, mai
                                    fuori dal vault
```

La master key attraversa un solo confine: dal keyfile alla memoria, e non torna
mai su disco in chiaro. Viene azzerata al blocco del vault, al cambio di vault e
dopo il tempo di inattività configurato.

## 5 · Fuori ambito, e perché

Sono le difese che **OWASP MASVS-Resilience** raccomanda e che qui sono state
valutate e scartate. MASVS-R nasce per app mobili con backend — banche,
antifrode, DRM — dove il presupposto è che l'utente sia l'avversario.

| Difesa | Perché no |
|---|---|
| **Offuscamento del codice** | il sorgente è pubblico. Offuscare il binario non nasconde nulla, e contraddice `FORMATO-CIFRATURA.md`, che esiste proprio per rendere le note leggibili senza questa app |
| **Anti-debugging, anti-hooking** | impedirebbero all'utente di ispezionare un programma che gli appartiene e che può già leggere riga per riga |
| **Rilevamento di manomissione / resigning** | chi compila da sorgente fallirebbe il controllo. La licenza invita a modificare l'app: rilevarlo come attacco sarebbe incoerente |
| **Root / jailbreak / emulatore** | categorie che su desktop non esistono |
| **Certificate pinning** | non c'è un backend da fissare. Per l'unico endpoint — l'updater — la **firma dell'artefatto è più forte del pinning**: protegge anche se la connessione è integra ma il file è stato sostituito |
| **Validazione lato server** | non c'è un server. Il principio «non fidarsi del client» qui vale come «il Rust non si fida della webview», ed è applicato |

Se un domani FoxNote acquisisse una sincronizzazione con un servizio, **questa
sezione va riaperta**: cambierebbero sia i beni sia gli avversari.

## 6 · Cosa resta scoperto

Dichiarato, non risolto:

- **Un computer già compromesso mentre ci lavori** non è difendibile dall'app:
  le note sono aperte comunque. La cifratura protegge il disco, non la sessione.
- **Password persa = note cifrate perse.** Non esiste recupero, ed è una scelta:
  una via di servizio renderebbe inutile la cifratura.
- **Il keyfile resta un punto singolo di rottura.** Se si corrompe, le note
  cifrate sono irrecuperabili anche conoscendo la password. Aggiunto un
  promemoria non bloccante nelle impostazioni di crittografia, se nessun
  backup è mai stato fatto o se risale a più di 30 giorni: ma il rischio
  non è azzerato, solo mitigato.
- **Il blocco automatico su inattività resta separato da quello su blur.**
  Il nuovo flag `autoLockOnBlur` copre cmd-tab, cambio app e click fuori, ma
  resta opt-in perché cambia molto il comportamento.
- **Prestazioni su vault molto grandi: misurate ora.** Con criterion: a 10.000
  note, su questa macchina, `list_markdown_files` ≈ 5 ms, `search_vault` in
  caso di nessun match ≈ 124 ms (c'è early-exit a 300 hit), `collect_tags`
  ≈ 132 ms. **Indice di ricerca aggiunto**: `<vault>/.foxnote/index.db`
  (SQLite FTS5 a trigrammi, ricostruibile, con `.gitignore` interno) riduce
  ricerca, tag e menzioni a ≈ 21–26 ms sullo stesso vault. Le note cifrate non
  entrano mai nell'indice, né testo né tag (test
  `the_index_never_stores_encrypted_notes_and_ignores_itself`): da sbloccate
  si leggono dal vivo. Resta scoperto che l'indice contiene, in forma di
  trigrammi, il testo delle note *non* cifrate (la stessa esposizione dei file
  originali). Quando una nota già indicizzata diventa cifrata, l'FTS si
  compatta subito e il testo non resta nel file dell'indice (test
  `a_note_that_becomes_encrypted_leaves_no_trace_in_the_index_file`). Se
  `.foxnote/`, il suo `.gitignore` o `index.db` sono link simbolici (vault di
  terzi) l'indice non si usa e non si scrive fuori dal vault; il file si apre
  in modalità difensiva di SQLite. Il file `index.db` resta però dentro il
  vault: chi lo aggiunge a git con `-f` ne pubblica il contenuto.
- **`sync_all` non è coperto da test**: la sua assenza si vedrebbe solo dopo un
  crash del sistema. **Corretto**: cinque test su `write_atomic` verificano
  atomicità, cleanup dei temporanei, visibilità e il caso di failure (cartella
  read-only: l'originale resta intatto).
- **I test end-to-end non sono mai stati eseguiti** su questa macchina: su macOS
  non esiste un WebDriver per WKWebView. Girano in CI su Ubuntu.

## 7 · Tabella delle prove

Le liste di controllo chiedono «evidenza ripetibile di pass/fail». Questa è la
nostra, e si aggiorna a ogni giro invece di vivere in una chat.

Il metodo è **la mutazione deliberata**: si rompe di proposito ogni protezione e
si controlla che il test corrispondente diventi rosso. In questo progetto è
servito: tre volte i test scritti a tavolino sono passati indisturbati mentre la
protezione era disattivata, e sono stati riscritti.

| # | Difetto | Prova | Esito | Stato |
|---|---|---|---|---|
| F1 | `parse_v2` dimensionava un `Vec` con il numero di blocchi letto dal file: 137 GB richiesti con il campo a `0xFFFFFFFF` | busta costruita con quel campo; misurato che su macOS la riserva è virtuale e non provoca crash, ma su Windows — che non fa overcommit — l'allocazione fallisce e il processo aborte | **corretto**: rifiutata prima di allocare | test + proprietà |
| F2 | `lock().unwrap()` in 13 punti: un panico avvelenava il mutex e rendeva il vault inservibile | mutex avvelenato davvero, con un thread che va in panico tenendo il lock | **corretto**: la guardia viene recuperata | test |
| F3 | 40 222 simboli e 703 percorsi assoluti nel binario pubblicato | `nm` e `strings` sul binario di rilascio | **corretto**: 329 simboli, binario da 19,21 a 14,33 MB; percorsi rimappati in CI | misurato |
| F4 | Nessun checksum accanto agli artefatti | ispezione di `release.yml` | **corretto**: SHA-256 pubblicati | in CI |
| F5 | Nessun SAST né scansione segreti sul codice nostro | ispezione dei workflow | **corretto**: clippy, gitleaks, semgrep | in CI |
| F6 | Nessun modello di minaccia scritto | — | **corretto**: questo documento | — |
| F7 | Recupero parziale implementato ma irraggiungibile dall'app | ricerca dei comandi registrati | **corretto**: comando, offerta esplicita, nessun salvataggio automatico | test |

### Copertura al 27/07/2026

- **91 test Rust** (40 nel crate di cifratura, 51 nell'app: 5 nuovi su
  `write_atomic`) e **153 JS**.
- **10 proprietà** con proptest, che hanno trovato e ridotto al minimo un caso
  che nessuno aveva scritto a mano: una nota vuota che dichiara un blocco.
- **Fuzzing guidato dalla copertura**: 19 milioni di esecuzioni su busta e
  keyfile, nessun crash. Con i semi la copertura passa da 90 a 518 sulla busta e
  da 387 a 1885 sul keyfile — senza semi il fuzzer non supera nemmeno il magic.
- **Compatibilità all'indietro provata su dati reali**: un vault creato dalla
  versione precedente viene aperto dalla nuova, nell'app installata.

## 8 · Quando riaprire questo documento

- se arriva una sincronizzazione o un qualunque servizio remoto;
- se l'app inizia a eseguire codice contenuto nelle note (plugin, script);
- se cambia il formato di cifratura;
- se viene aggiunto un permesso Tauri oltre `core`, `opener`, `dialog`, `updater`.
