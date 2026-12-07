# FoxNote (vecchio)

## Lezioni

- Nelle anteprime, apri le viste e premi i pulsanti con clic a coordinate verificate da uno screenshot appena fatto, invece di inviare tasti globali (palette, testo, Invio): se il fuoco cambia, i tasti finiscono in un'altra app o in una nota.
- Nelle anteprime aspetta con uno `sleep` in un blocco di chiamate e fai lo screenshot nel blocco successivo, invece di metterli nello stesso blocco: le chiamate dello stesso blocco partono insieme e lo screenshot arriva prima dell'attesa (così è nato il falso «caricamento lento» della vista Repository).
- Per provare l'app usa sempre `npx tauri build --no-bundle` e controlla che stampi «Built», invece di `cargo build --release`: il build cargo semplice non incorpora il frontend e mostra una finestra bianca, e un `tauri build` fallito lascia in giro il binario vecchio (così è nata la falsa colpa di mermaid 12).
- Nel terminale dell'app scrivi con `type_text` e una pausa tra i tasti (`delay_ms: 60`), invece che a piena velocità: senza pausa i caratteri si perdono (così `pwd` è arrivato come «p» e un comando intero come «es»).
- Negli script che dividono variabili in parole (`set -- $x`, `for a in $x`) usa `bash` (file `.sh` o `bash -c`) o un array, invece della shell zsh di default: zsh non divide `$x` in parole e lo script fallisce (così sono falliti lo script di misura per processo e quello dei download dei modelli).
- Aggiorna le dipendenze Rust con `cargo update -p <crate>` solo per i crate segnalati, invece di un `cargo update` generale: sposta anche i crate di Tauri e li disallinea dai pacchetti npm `@tauri-apps/*`, e `tauri build` si rifiuta di compilare.
