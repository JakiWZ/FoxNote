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
- **Aggiornamenti firmati** e verificati con chiave pubblica.

## Cosa NON protegge

- Le note **non sono cifrate**: chi accede al disco le legge. Usa la cifratura
  del disco del sistema operativo.
- Il **terminale integrato** esegue ciò che digiti, con i tuoi permessi.
- Un computer già compromesso mentre lavori non è difendibile dall'app.

## Per chi contribuisce

Regole non negoziabili nelle pull request:

- niente `eval` o equivalenti su contenuto proveniente dalle note;
- nessun HTML inserito nel DOM senza passare dal sanificatore;
- non allargare le capability Tauri o lo scope del protocollo asset senza
  spiegare nella PR perché serve;
- ogni protezione va accompagnata da un test che fallisce se la si rimuove.
