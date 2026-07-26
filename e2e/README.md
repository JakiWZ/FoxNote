# Test end-to-end (WebDriver)

Questi test avviano **l'app compilata** e la pilotano davvero, a differenza dei
test in `src/` che girano in jsdom con l'IPC simulato.

## Limite importante: non girano su macOS

Il `tauri-driver` ufficiale **supporta solo Linux e Windows**. Apple non fornisce
un WebDriver per WKWebView, quindi su macOS non esiste un driver nativo con cui
pilotare la finestra dell'app.

Fonte: [Tauri — WebDriver](https://v2.tauri.app/develop/tests/webdriver/).

Conseguenza pratica: su questo Mac `npm run test:e2e` **non parte**, ed è atteso.
La suite serve per Linux e Windows (e per la CI, dove gira su Ubuntu).

Esistono soluzioni di terze parti che incorporano un server WebDriver *dentro*
l'applicazione per aggirare il limite su macOS. Non sono state adottate qui per
una ragione precisa: significherebbe includere un canale di controllo remoto nel
binario. Se un domani si volesse farlo, va abilitato **solo nelle build di
sviluppo**, mai in quelle distribuite.

## Prerequisiti (Linux / Windows)

- I pacchetti WebDriverIO, **non installati di proposito**: aggiungerli a
  `devDependencies` peserebbe per una suite che qui non può girare.
  `npm i -D @wdio/cli @wdio/local-runner @wdio/mocha-framework @wdio/spec-reporter`
- `cargo install tauri-driver`
- Linux: `webkit2gtk-driver` — Windows: `msedgedriver` compatibile con WebView2
- Una build di rilascio: `npm run tauri build`

## Esecuzione

```bash
npm run test:e2e
```

Non è incluso in `npm test`, così una suite che non può girare ovunque non
blocca il lavoro quotidiano.

## Cosa copre

`smoke.e2e.ts` esercita il percorso minimo ma reale che i test in jsdom non
possono toccare, perché coinvolge il processo Rust vero e il filesystem:
avvio → schermata iniziale → apertura di un vault temporaneo → creazione di una
nota → salvataggio → riapertura e verifica che il contenuto sia sul disco.
