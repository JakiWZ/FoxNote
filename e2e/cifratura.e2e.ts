// Il giro completo della cifratura contro l'app vera: solo qui si vede se
// backend, IPC e interfaccia sono d'accordo. I test in `src/` girano in jsdom
// con l'IPC simulato, quindi non possono dire niente su questo.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sandboxVault } from "./wdio.conf";

const PASSWORD = "password-di-prova-e2e";

/** Apre il vault di prova senza passare dal dialogo nativo, che WebDriver non sa pilotare. */
async function apriVault() {
  await browser.execute((path: string) => {
    localStorage.setItem("foxnote.vault", path);
    localStorage.setItem(
      "foxnote.vaults",
      JSON.stringify([{ path, name: "e2e", openedAt: Date.now() }])
    );
    const s = JSON.parse(localStorage.getItem("foxnote.settings") || "{}");
    s.autoOpenLastVault = true;
    s.modules = []; // already chosen: the first-launch question would cover the app
    localStorage.setItem("foxnote.settings", JSON.stringify(s));
  }, sandboxVault);
  await browser.refresh();
  await $("//*[contains(text(),'Nessuna nota aperta')]").waitForExist({ timeout: 10_000 });
}

async function apriSezioneCrittografia() {
  await $("[aria-label='Impostazioni']").click();
  await $("//button[contains(., 'Crittografia')]").click();
}

describe("FoxNote — cifratura, giro completo sull'app vera", () => {
  it("attiva la cifratura e scrive un keyfile che non contiene la password", async () => {
    writeFileSync(join(sandboxVault, "segreta.md"), "# Segreta\nparola-cercabile-xyz\n");
    await apriVault();
    await apriSezioneCrittografia();

    await $("//input[@aria-label='Password']").setValue(PASSWORD);
    await $("//input[@aria-label='Ripeti la password']").setValue(PASSWORD);
    await $("//button[text()='Attiva la cifratura']").click();
    await browser.pause(1500); // Argon2id non è istantaneo, ed è voluto

    const keyfile = join(sandboxVault, ".foxnote-key");
    if (!existsSync(keyfile)) throw new Error("il keyfile non è stato creato");
    const raw = readFileSync(keyfile, "utf8");
    if (raw.includes(PASSWORD)) throw new Error("la password è finita nel keyfile");
    const kf = JSON.parse(raw);
    if (kf.v !== 2 || kf.kdf !== "argon2id") {
      throw new Error(`keyfile inatteso: ${raw}`);
    }

    // Nessuna nota è stata cifrata senza consenso.
    const nota = readFileSync(join(sandboxVault, "segreta.md"), "utf8");
    if (!nota.includes("parola-cercabile-xyz")) {
      throw new Error("una nota è stata cifrata senza che nessuno lo chiedesse");
    }
  });

  it("cifra una nota dal menu contestuale e il testo sparisce dal disco", async () => {
    await $("//button[text()='Annulla']").click();

    const riga = await $("//div[contains(@class,'tree-row')]//span[text()='segreta']");
    // WebKitWebDriver on Linux turns a right click into a plain click, which opens
    // the note: fire the event the app listens to, so its real menu still opens.
    await browser.execute((el) => {
      const r = el.getBoundingClientRect();
      el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: r.left + 5, clientY: r.top + 5 }));
    }, riga);
    await $("//div[contains(@class,'tree-row')][contains(., 'Cifra / decifra')]").click();
    await $("//button[text()='Conferma']").click();
    await browser.pause(1000);

    // La verifica che conta: sul disco non si trova più il testo in chiaro.
    const bytes = readFileSync(join(sandboxVault, "segreta.md"));
    if (bytes.includes(Buffer.from("parola-cercabile-xyz"))) {
      throw new Error("il testo in chiaro è ancora leggibile nel file");
    }
    if (bytes.subarray(0, 6).toString() !== "FOXENC") {
      throw new Error(`la nota non ha la busta attesa: ${bytes.subarray(0, 16).toString("hex")}`);
    }
    // Formato v2: il byte dopo il magic.
    if (bytes[6] !== 2) throw new Error(`versione di busta inattesa: ${bytes[6]}`);
  });

  it("mostra il lucchetto sulla nota cifrata", async () => {
    const lucchetto = await $("//span[text()='segreta']/following-sibling::span[@title='Nota cifrata']");
    if (!(await lucchetto.isExisting())) {
      throw new Error("la nota cifrata non ha il lucchetto nell'albero");
    }
  });

  it("riapre la nota cifrata col contenuto identico", async () => {
    await $("//span[text()='segreta']").click();
    const editor = await $(".cm-content");
    await editor.waitForExist({ timeout: 5000 });
    const testo = await editor.getText();
    if (!testo.includes("parola-cercabile-xyz")) {
      throw new Error(`la nota non si è riaperta col suo contenuto: ${testo}`);
    }
  });

  it("dopo il riavvio chiede la password e senza non apre nulla", async () => {
    await browser.refresh();
    await $("//*[contains(text(),'Vault cifrato')]").waitForExist({ timeout: 10_000 });

    // Password errata: resta bloccato e lo dice.
    await $("//input[@aria-label='Password del vault']").setValue("password-sbagliata");
    await $("//button[text()='Sblocca']").click();
    await $("//*[contains(text(),'Password errata')]").waitForExist({ timeout: 5000 });

    // Proseguendo bloccati, la nota cifrata non si apre.
    await $("//button[text()='Continua bloccato']").click();
    await $("//span[text()='segreta']").click();
    await $("//*[contains(text(),'sblocca il vault')]").waitForExist({ timeout: 5000 });
  });

  it("con la password giusta la nota torna leggibile", async () => {
    await $("//input[@aria-label='Password del vault']").setValue(PASSWORD);
    await $("//button[text()='Sblocca']").click();
    await browser.pause(1500);

    await $("//span[text()='segreta']").click();
    const editor = await $(".cm-content");
    await editor.waitForExist({ timeout: 5000 });
    const testo = await editor.getText();
    if (!testo.includes("parola-cercabile-xyz")) {
      throw new Error(`la nota non si legge dopo lo sblocco: ${testo}`);
    }
  });

  it("il cambio password non ricifra le note", async () => {
    const prima = readFileSync(join(sandboxVault, "segreta.md"));

    await apriSezioneCrittografia();
    await $("//input[@aria-label='Password attuale']").setValue(PASSWORD);
    await $("//input[@aria-label='Nuova password']").setValue("password-nuova-e2e");
    await $("//input[@aria-label='Ripeti la nuova password']").setValue("password-nuova-e2e");
    await $("//button[text()='Cambia password']").click();
    await browser.pause(2000);

    const dopo = readFileSync(join(sandboxVault, "segreta.md"));
    if (!prima.equals(dopo)) {
      throw new Error("la nota è stata riscritta: il doppio livello di chiave non funziona");
    }
  });
});

describe("FoxNote — l'albero segue le modifiche esterne", () => {
  it("mostra una nota creata fuori dall'app", async () => {
    // Copre il watcher, che non è verificabile in unit test perché ha bisogno
    // di un AppHandle e di eventi veri del filesystem.
    writeFileSync(join(sandboxVault, "da-fuori.md"), "# Creata da un altro editor\n");
    await $("//span[text()='da-fuori']").waitForExist({ timeout: 10_000 });
  });
});
