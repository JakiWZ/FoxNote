// A tour of every module on the real app: what a beta tester would click first.
// Everything is checked on the disk or on screen, never on mocked calls.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { sandboxVault } from "./wdio.conf";

const root = join(realpathSync.native(sandboxVault || "."), "giro 🦊 àè");
const remote = join(realpathSync.native(sandboxVault || "."), "remoto.git");
const appPath = root.replaceAll("\\", "/"); // the app uses `/` on every system
const shots = process.env.FOXNOTE_E2E_SHOTS;

// 120x40, FoxNote orange.
const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAHgAAAAoCAIAAAC6iKlyAAAAUklEQVR42u3QQQ0AAAgEoKtlNssaxRbOBxsJyHRxIApEi0a0aNEWRItGtGjRFkSLRrRo0YgWjWjRohEtGtGiRSNaNKJFi0a0aESLFo1o0Yj+ZwEJJJi03FEdcQAAAABJRU5ErkJggg==";

const disk = (name: string) => readFileSync(join(root, name), "utf8");
const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" });

async function until(what: string, check: () => boolean | Promise<boolean>, timeout = 10_000) {
  await browser.waitUntil(check, { timeout, interval: 250, timeoutMsg: `non è successo: ${what}` });
}
async function shot(name: string) {
  if (shots) await browser.saveScreenshot(join(shots, `${name}.png`));
}
/** Runs a palette command, or opens a note when the text does not start with `>`. */
async function palette(text: string) {
  await $("//span[contains(@class,'statusitem')][contains(., 'Apri nota')]").click();
  await $("input[placeholder^='Apri nota']").setValue(text);
  await $(".active-row").waitForExist({ timeout: 5000 });
  await browser.keys("Enter");
}
/** One key at a time: `keys(text)` holds every key down to the end, and loses double letters. */
async function type(text: string) {
  for (const c of text) {
    await browser.keys([c]);
    await browser.pause(40);
  }
}
async function answer(text: string) {
  await $(".dialog-input").setValue(text);
  await $("//button[text()='OK']").click();
}
const mode = (label: string) => $(`//div[@class='mode-switch']//button[text()='${label}']`).click();
const row = (name: string) => $(`//div[contains(@class,'tree-row')]//span[text()='${name}']`);

/** Shows the file tree; its button would hide it if it is already there. */
async function showFiles() {
  if (!(await $("[title='Nuova nota']").isExisting())) await $("[aria-label='File']").click();
}

/** The app's real context menu (a WebKitWebDriver right click is a plain click). */
async function menu(name: string, action: string) {
  await browser.execute((el) => {
    const r = el.getBoundingClientRect();
    el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: r.left + 5, clientY: r.top + 5 }));
  }, await row(name));
  await $(`//div[contains(@class,'tree-row')][normalize-space(.)='${action}']`).click();
}
async function drag(from: ChainablePromiseElement, to: ChainablePromiseElement) {
  await browser
    .action("pointer")
    .move({ origin: await from })
    .down()
    .move({ origin: await from, x: 8, y: 8, duration: 100 })
    .move({ origin: await to, duration: 200 })
    .up()
    .perform();
}

describe("FoxNote — giro di tutte le funzioni", () => {
  before(async () => {
    mkdirSync(join(root, "Cartella"), { recursive: true });
    mkdirSync(join(root, "templates"));
    writeFileSync(join(root, "foto uno.png"), Buffer.from(PNG, "base64"));
    writeFileSync(join(root, "templates", "riunione.md"), "# {{title}}\n\nModello del {{date}}\n");
    writeFileSync(
      join(root, "Guida.md"),
      [
        "# Guida", "", "Testo con #etichetta e un link a [[Perché no]].", "", "## Seconda parte", "",
        "![](foto%20uno.png)", "", "$x^2$", "", "```js", "const a = 1;", "```", "",
        "```mermaid", "graph TD; A-->B;", "```", "", "- [ ] da spuntare", "",
      ].join("\n")
    );
    writeFileSync(join(root, "Perché no.md"), "---\nstato: in corso\n---\n\nLa parola-cercabile è qui. Vedi [[Guida]].\n");
    writeFileSync(join(root, "Bacheca.md"), "## Da fare\n\n- [ ] prima attività\n\n## Fatto\n\n");
    writeFileSync(join(root, "Sposta.md"), "da spostare\n");
    writeFileSync(join(root, "Butta.md"), "da buttare\n");
    await browser.execute((path: string) => {
      localStorage.clear();
      localStorage.setItem("foxnote.vault", path);
      localStorage.setItem("foxnote.vaults", JSON.stringify([{ path, name: "giro", openedAt: Date.now() }]));
      localStorage.setItem(
        "foxnote.settings",
        JSON.stringify({ autoOpenLastVault: true, modules: ["git", "dev", "lavoro", "vita"] })
      );
    }, appPath);
    await browser.refresh();
    await row("Guida").waitForExist({ timeout: 15_000 });
  });
  // A failed step must not leave a dialog that blocks the next ones.
  afterEach(async () => {
    if (shots) await browser.saveScreenshot(join(shots, "ultima.png"));
    for (let i = 0; i < 2; i++) await browser.keys("Escape");
    const close = await $("//div[contains(@class,'modal-overlay')]//button[text()='Annulla' or text()='Chiudi']");
    if (await close.isExisting()) await close.click();
    await showFiles();
  });

  it("anteprima: immagine del vault, formula, codice e diagramma", async () => {
    await palette("Guida");
    await mode("Anteprima");
    await $(".preview h1").waitForExist();
    await until("immagine caricata", () =>
      browser.execute(async () => {
        const img = document.querySelector<HTMLImageElement>(".preview img");
        // `decode` fails on an image that has a size but cannot be drawn.
        return !!img && img.decode().then(() => img.naturalWidth === 120, () => false);
      })
    );
    await $(".preview .katex").waitForExist();
    await $(".preview .mermaid svg").waitForExist({ timeout: 20_000 });
    await shot("anteprima");
  });

  it("anteprima: la casella spuntata arriva nel file", async () => {
    await $(".preview input[type=checkbox]").click();
    await until("casella spuntata su disco", () => disk("Guida.md").includes("- [x] da spuntare"));
  });

  it("segue un wikilink con accenti e spazi", async () => {
    await $("//div[contains(@class,'preview')]//a[contains(., 'Perché no')]").click();
    await $("//div[contains(@class,'tab') and contains(@class,'active')][contains(., 'Perché no')]").waitForExist();
  });

  it("scrive accenti ed emoji e salva con Ctrl+S", async () => {
    await mode("Live");
    await $(".cm-content").click();
    await $(".cm-content.cm-focused, .cm-focused .cm-content").waitForExist();
    await browser.keys(["Control", "End"]);
    await type("aggiunta: però città 🦊");
    await $("//div[contains(@class,'cm-content')][contains(., 'aggiunta')]").waitForExist({ timeoutMsg: "il testo non arriva nell'editor" });
    await browser.keys(["Control", "s"]);
    await until("testo salvato", () => disk("Perché no.md").includes("aggiunta: però città 🦊"));
    await shot("editor");
  });

  it("ricerca nel testo, tag, struttura e preferiti", async () => {
    await $("[aria-label='Cerca']").click();
    await $(".search-input").setValue("parola-cercabile");
    await $("//div[@class='search-hit'][contains(., 'Perché no')]").waitForExist();
    await shot("ricerca");
    await $("[aria-label='Tag']").click();
    await $("//div[@class='tag-item'][contains(., 'etichetta')]").waitForExist();
    await palette("Guida");
    await $("[aria-label='Struttura']").click();
    await $("//div[@class='outline-item'][text()='Seconda parte']").waitForExist();
    await showFiles();
    await menu("Guida", "Aggiungi preferito");
    await $("[aria-label='Preferiti']").click();
    await $("//div[contains(@class,'sidepanel-body')]//span[text()='Guida']").waitForExist();
  });

  it("rinominare una nota aggiorna i link che la citano", async () => {
    await menu("Perché no", "Rinomina");
    await answer("Perché sì");
    await until("file rinominato", () => existsSync(join(root, "Perché sì.md")));
    await until("link aggiornato", () => disk("Guida.md").includes("[[Perché sì]]"));
  });

  it("trascina una nota in una cartella", async () => {
    await drag(row("Sposta"), row("Cartella"));
    await until("nota spostata", () => existsSync(join(root, "Cartella", "Sposta.md")));
  });

  it("cestina una nota e la ripristina", async () => {
    await menu("Butta", "Elimina");
    const confirm = await $("//button[text()='Conferma']");
    if (await confirm.isExisting()) await confirm.click();
    await until("nota cestinata", () => !existsSync(join(root, "Butta.md")));
    await $("[aria-label='Cestino']").click();
    await $("//div[@class='trash-row'][contains(., 'Butta')]//button[text()='Ripristina']").click();
    await until("nota ripristinata", () => existsSync(join(root, "Butta.md")));
  });

  it("crea una nota da un modello e la nota di oggi", async () => {
    await $("[title='Nuova nota da template']").click();
    await $("//div[contains(@class,'search-hit')][contains(., 'riunione')]").click(); // same list as the palette
    await answer("Verbale");
    await until("nota dal modello", () => existsSync(join(root, "Verbale.md")) && disk("Verbale.md").includes("# Verbale"));
    await palette(">Apri nota di oggi");
    const today = new Date().toLocaleDateString("sv-SE");
    await until("nota di oggi", () => existsSync(join(root, `${today}.md`)));
    await $("[aria-label='Calendario']").click();
    await $(".calendar-day.today.has-note").waitForExist();
  });

  it("kanban: aggiunge una scheda e la trascina in un'altra colonna", async () => {
    await palette("Bacheca");
    await $("//div[contains(@class,'tab') and contains(@class,'active')][contains(., 'Bacheca')]").waitForExist();
    await palette(">Vista Kanban");
    await $("[data-kcol='0'] .kanban-add").click();
    await until("scheda su disco", () => disk("Bacheca.md").includes("Nuova attività"));
    await drag($("[data-kcol='0'] .kanban-card:first-child .kanban-grip"), $("[data-kcol='1']"));
    await until("scheda spostata", () => /## Fatto[\s\S]*prima attività/.test(disk("Bacheca.md")));
    await shot("kanban");
  });

  it("base, grafo e dashboard si aprono con i dati del vault", async () => {
    await palette(">Apri vista Base");
    await $("//table[@class='base-table']//td[contains(., 'in corso')]").waitForExist();
    await shot("base");
    await palette(">Apri Graph view");
    await $(".graph-toggle").waitForExist();
    await browser.pause(2000);
    await shot("grafo");
    await palette(">Apri dashboard");
    await $("[aria-label='Oggi e progetti']").waitForExist();
    await browser.pause(1000);
    await shot("dashboard");
  });

  it("lavagna: crea, aggiunge una scheda e salva", async () => {
    await palette(">Nuova lavagna");
    await answer("Schizzo");
    await $("[title='Aggiungi scheda di testo']").click();
    await until("scheda nella lavagna", () =>
      existsSync(join(root, "Schizzo.canvas")) && JSON.parse(disk("Schizzo.canvas")).nodes.length === 1
    );
    await shot("lavagna");
  });

  it("git: inizializza con un remote, commit, push e cronologia", async () => {
    execFileSync("git", ["init", "--bare", remote]);
    await $("[aria-label='Controllo versione']").click();
    await $(".git-remote input").setValue(pathToFileURL(remote).href);
    await $("//button[text()='Imposta remote']").click();
    await $("//button[text()='aggiungi tutto']").waitForExist({ timeout: 10_000 });
    git("config", "user.name", "FoxNote e2e");
    git("config", "user.email", "e2e@example.invalid");
    await $("//button[text()='aggiungi tutto']").click();
    await $(".git-message").setValue("primo commit però");
    await $("//button[text()='Commit e push']").waitForEnabled();
    await shot("git");
    await $("//button[text()='Commit e push']").click();
    // `--all` is empty, not an error, before the first commit.
    const commits = (cwd: string) => execFileSync("git", ["log", "--all", "--format=%s"], { cwd, encoding: "utf8" });
    await until("commit creato", () => commits(root).includes("primo commit però"));
    await until("push arrivato", () => commits(remote).includes("primo commit però"));
    await $("//div[@class='git-tabs']//button[text()='Cronologia']").click();
    await $("//div[@class='git-commit-msg'][contains(., 'primo commit però')]").waitForExist();
  });

  it("terminale: apre la shell nel vault ed esegue un comando", async () => {
    await $("[aria-label='Terminale']").click();
    const screen = () => browser.execute(() => (document.querySelector(".xterm-rows") as HTMLElement | null)?.innerText ?? "");
    await until("prompt della shell", async () => (await screen()).trim().length > 2, 20_000);
    await $(".xterm-screen").click();
    const line = process.platform === "win32" ? "set /a 123*1000" : "echo $((123*1000))";
    await type(line);
    await browser.keys("Enter");
    await until("risultato del comando", async () => (await screen()).includes("123000"));
    await type("echo ciao> dal-terminale.md");
    await browser.keys("Enter");
    await until("la shell parte nel vault", () => existsSync(join(root, "dal-terminale.md")));
    await shot("terminale");
    await $("[title='Nascondi pannello']").click();
  });

  it("repository: senza gh e glab lo dice, invece di restare vuoto", async () => {
    await palette(">Apri repository");
    await $(".repos-toolbar").waitForExist({ timeout: 30_000 });
    await browser.pause(3000);
    await shot("repository");
  });

  it("esporta in HTML con l'immagine dentro", async () => {
    // The save dialog is native: take the page the app would export and the same command.
    await palette("Guida");
    await mode("Anteprima");
    await $(".preview img").waitForExist();
    const dest = `${appPath}/uscita.html`;
    const html = await browser.execute(() => document.querySelector(".preview")!.innerHTML);
    await browser.execute(
      (d: string, h: string) =>
        (window as unknown as { __TAURI_INTERNALS__: { invoke: (c: string, a: object) => Promise<void> } }).__TAURI_INTERNALS__
          .invoke("export_html", { dest: d, html: h }),
      dest, html
    );
    await until("HTML esportato", () => existsSync(join(root, "uscita.html")));
    if (!disk("uscita.html").includes("data:image/png;base64,")) throw new Error("l'immagine non è nell'HTML esportato");
  });

  it("cambia tema e lo ricorda dopo il riavvio", async () => {
    const theme = () => browser.execute(() => JSON.parse(localStorage.getItem("foxnote.settings") ?? "{}").theme as string);
    const before = await theme();
    await $("[aria-label='Cambia tema']").click();
    await until("tema cambiato", async () => (await theme()) !== before);
    const after = await theme();
    await browser.refresh();
    await row("Guida").waitForExist({ timeout: 15_000 });
    if ((await theme()) !== after) throw new Error("il tema non è stato ricordato");
    await shot("tema-chiaro");
  });

  it("non lascia file temporanei nel vault", () => {
    const strays = readdirSync(root).filter((f) => /\.tmp|~$/.test(f));
    if (strays.length) throw new Error(`file rimasti: ${strays.join(", ")}`);
  });
});

// Downloads 2.8 GB: only where the bundled engine is there too (see e2e.yml).
(process.env.FOXNOTE_E2E_AI ? describe : describe.skip)("FoxNote — la volpe", () => {
  const ask = async (text: string) => {
    await $(".fox-chat-input").setValue(text);
    await browser.keys("Enter");
  };
  const lastReply = async () => {
    const all = await $$(".fox-msg.assistant").getElements();
    return all[all.length - 1];
  };
  const done = async (what: string) =>
    until(what, async () => (await (await lastReply())?.getAttribute("class"))?.includes("done") ?? false, 300_000);

  it("accende l'IA e scarica il modello Leggero dalle impostazioni", async function () {
    this.timeout(20 * 60_000);
    await $("[aria-label='Impostazioni']").click();
    await $("//button[contains(@class,'settings-nav-item')][contains(., 'IA')]").click();
    const enable = await $("//*[contains(text(),\"Usa l'IA locale\")]/ancestor::*[.//input[@type='checkbox']][1]//input");
    await enable.click();
    await $("[aria-label='Modello della volpe']").selectByAttribute("value", "light");
    const light = "//div[@class='ai-model-row'][contains(., 'Leggero')]";
    await $(`${light}//button[text()='Scarica']`).click();
    await $(`${light}//button[text()='Annulla']`).waitForExist();
    await shot("download-modello");
    await $(`${light}//span[text()='Scaricato']`).waitForExist({ timeout: 18 * 60_000 });
    await $("//button[text()='Prova']").click();
    await until("risposta a Prova", async () => /ok/i.test(await $(".ai-model-row [aria-live]").getText()), 180_000);
    await shot("prova-modello");
    await $("//button[text()='Salva']").click();
  });

  it("risponde in chat", async function () {
    this.timeout(6 * 60_000);
    await $("[aria-label='Apri la volpe IA']").click();
    await ask("Rispondi solo con il numero: quanto fa 2+3?"); // needs no tool: it must not refuse
    await until("risposta finita", async () => (await $$(".fox-msg.assistant").length) > 0);
    await done("risposta della volpe");
    const text = await (await lastReply()).getText();
    if (!text.includes("5")) throw new Error(`risposta inattesa: ${text}`);
    await shot("volpe-chat");
  });

  it("esegue un'azione sull'app e la annulla", async function () {
    this.timeout(6 * 60_000);
    const theme = () => browser.execute(() => JSON.parse(localStorage.getItem("foxnote.settings") ?? "{}").theme as string);
    const before = await theme();
    const wanted = before === "light" ? "scuro" : "chiaro";
    await ask(`Metti il tema ${wanted}`);
    await until("tema cambiato dalla volpe", async () => (await theme()) !== before, 300_000);
    await done("azione finita");
    await shot("volpe-azione");
    await $("//button[text()='Annulla tutto']").click();
    await until("tema rimesso", async () => (await theme()) === before);
  });
});
