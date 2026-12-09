# FoxNote (vecchio)

## Lezioni

- Nelle anteprime, apri le viste e premi i pulsanti con clic a coordinate verificate da uno screenshot appena fatto, invece di inviare tasti globali (palette, testo, Invio): se il fuoco cambia, i tasti finiscono in un'altra app o in una nota.
- Nelle anteprime aspetta con uno `sleep` in un blocco di chiamate e fai lo screenshot nel blocco successivo, invece di metterli nello stesso blocco: le chiamate dello stesso blocco partono insieme e lo screenshot arriva prima dell'attesa (così è nato il falso «caricamento lento» della vista Repository).
- Per provare l'app usa sempre `npx tauri build --no-bundle` e controlla che stampi «Built», invece di `cargo build --release`: il build cargo semplice non incorpora il frontend e mostra una finestra bianca, e un `tauri build` fallito lascia in giro il binario vecchio (così è nata la falsa colpa di mermaid 12).
- Nel terminale dell'app scrivi con `type_text` e una pausa tra i tasti (`delay_ms: 60`), invece che a piena velocità: senza pausa i caratteri si perdono (così `pwd` è arrivato come «p» e un comando intero come «es»).
- Aggiorna le dipendenze Rust con `cargo update -p <crate>` solo per i crate segnalati, invece di un `cargo update` generale: sposta anche i crate di Tauri e li disallinea dai pacchetti npm `@tauri-apps/*`, e `tauri build` si rifiuta di compilare.
- Negli hook React tieni in un `ref` le callback e i valori letti da timer, listener e promesse, invece di catturarli in `useCallback`/`useEffect` con dipendenze incomplete o con funzioni passate inline: così sono nati il modello vecchio della volpe e il toast d'errore che non si chiudeva mai.
- Nelle anteprime con cua-driver fai clic nei campi e digita con `delivery_mode: "foreground"`, invece che in background: in background il testo nei dialoghi si perde e il cursore finisce all'inizio della riga (così una rinomina è sembrata non funzionare).
- Quando un test che deve fallire fallisce, leggi anche «Received»/«Number of calls» e controlla la firma vera della funzione (es. `writeFile(vault, path, testo)`), invece di fermarti alla riga `AssertionError`: due volte un test è fallito per argomenti sbagliati nel test, non per il bug.
- Prima di cliccare a coordinate fai uno screenshot a grandezza piena, invece di riusare le coordinate dopo uno screenshot ridotto con `max_dimension`: il driver legge x,y sull'ultimo screenshot, e il clic finisce altrove (così si è aperto un PDF come testo e la ricerca non si è aperta).
- Per riprodurre un problema con variabili git (`GIT_DIR`, `GIT_INDEX_FILE`…) puntale a un repository esca in una cartella temporanea, invece che al repository vero: i test fanno commit e push, e così quattro commit di prova sono finiti su `main` su GitHub.
