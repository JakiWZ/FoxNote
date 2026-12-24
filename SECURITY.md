# Sicurezza

FoxNote è un'app locale: le note restano file sul tuo disco e l'app non ha un
server. Il modello di rischio principale è quindi il **contenuto non fidato**:
le note arrivano da vault condivisi, `git pull`, modelli scaricati.

## Segnalare una vulnerabilità

**Non aprire una issue pubblica.** Usa le
[GitHub Security Advisories](https://github.com/JakiWZ/FoxNote/security/advisories/new)
per una segnalazione privata.

Indica: versione di FoxNote, sistema operativo, passi per riprodurre e, se
possibile, una nota di esempio che dimostri il problema.

Risposta indicativa entro 7 giorni; correzione concordata prima della
divulgazione.

## Versioni supportate

Solo l'ultima versione rilasciata riceve correzioni di sicurezza.

Il **[modello di minaccia](docs/MODELLO-DI-MINACCIA.md)** dice da chi l'app
protegge, da chi no, e quali difese sono state valutate e scartate — con il
perché. Leggerlo prima di proporre irrobustimenti: alcune raccomandazioni
diffuse (offuscamento, anti-debugging, certificate pinning) qui non si
applicano, e il documento spiega la ragione.

## Cosa protegge l'app

- **Contenuto delle note sanificato** (DOMPurify) prima di essere reso.
- **Nessun iframe dal markup**: gli embed sono costruiti in codice e portano un
  nonce per render, così un `<iframe>` scritto in una nota non carica nulla.
- **Elenco provider** per gli embed, imposto sia dal codice sia dalla CSP
  (`frame-src`); i domini fuori elenco chiedono conferma esplicita.
- **CSP restrittiva**, senza `unsafe-eval`.
- **Protocollo asset limitato alla cartella del vault**, concesso a runtime.
- **Link esterni** aperti nel browser di sistema, mai nella webview.
- **Comandi Rust** con guardie contro i percorsi che escono dal vault; git è
  invocato con argomenti separati, mai tramite shell.
- **Git solo nelle cartelle autorizzate**: un repository può nominare comandi che
  git esegue da solo (`core.fsmonitor`, filtri, hook). Finché non scegli «Mi
  fido», FoxNote non esegue git in un vault che ne contiene uno. La scelta è
  salvata fuori dal vault. Il terminale integrato non è coperto: se la tua shell
  esegue git per disegnare il prompt, lo fa anche lì.
- **Aggiornamenti firmati** e verificati con chiave pubblica.
- **Cifratura opzionale delle note**, scelta nota per nota: Argon2id per
  derivare la chiave dalla password, XChaCha20-Poly1305 per le note, master key
  solo in memoria e azzerata al blocco del vault. Il formato è documentato per
  intero in [`docs/FORMATO-CIFRATURA.md`](docs/FORMATO-CIFRATURA.md), con un
  decifratore di riferimento indipendente da FoxNote.

## Cosa NON protegge

- Le note **non sono cifrate per impostazione predefinita**: restano file
  markdown leggibili, ed è voluto. Chi accede al disco le legge, a meno che non
  si attivi la cifratura dalle impostazioni o quella del sistema operativo.
- La cifratura protegge il **disco letto da altri** — un backup, una cartella
  condivisa, un portatile rubato. Non protegge un computer compromesso mentre ci
  lavori: lì le note sono aperte comunque.
- **Password persa = note cifrate perse.** Non esiste recupero, ed è una scelta
  di progetto: una porta di servizio renderebbe inutile la cifratura.
- Il **keyfile** (`.foxnote-key`) è un punto singolo di rottura: se si corrompe,
  le note cifrate sono irrecuperabili anche conoscendo la password. Tienine una
  copia, protetta quanto il vault.
- Il **terminale integrato** esegue ciò che digiti, con i tuoi permessi.
- Un computer già compromesso mentre lavori non è difendibile dall'app.

## Per chi contribuisce

Regole non negoziabili nelle pull request:

- niente `eval` o equivalenti su contenuto proveniente dalle note;
- nessun HTML inserito nel DOM senza passare dal sanificatore;
- non allargare le capability Tauri o lo scope del protocollo asset senza
  spiegare nella PR perché serve;
- ogni protezione va accompagnata da un test che fallisce se la si rimuove.
