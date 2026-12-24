// Un vault ricevuto da altri può portare un `.git` che nomina comandi: l'app
// vera, con il git vero, non deve eseguirli finché l'utente non dice «Mi fido».
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = mkdtempSync(join(tmpdir(), "foxnote-ostile-"));
const ran = join(root, ".git", "ran");
const git = (...args: string[]) => execFileSync("git", args, { cwd: root });

describe("FoxNote — vault con un repository preparato da altri", () => {
  before(async () => {
    git("init", "-q");
    writeFileSync(join(root, "ricevuta.md"), "# Ricevuta\n");
    git("config", "core.fsmonitor", "echo x > .git/ran; false");
    await browser.execute((path: string) => {
      localStorage.setItem("foxnote.vault", path);
      localStorage.setItem("foxnote.vaults", JSON.stringify([{ path, name: "ostile", openedAt: Date.now() }]));
      const s = JSON.parse(localStorage.getItem("foxnote.settings") || "{}");
      localStorage.setItem("foxnote.settings", JSON.stringify({ ...s, autoOpenLastVault: true, modules: ["git"] }));
    }, root);
    await browser.refresh();
  });

  after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));

  it("chiede prima di usare Git, e intanto non esegue niente", async () => {
    await $("[aria-label='Controllo versione']").click();
    await $("//strong[text()='Ti fidi di questa cartella?']").waitForExist({ timeout: 10_000 });
    await browser.pause(1500);
    if (existsSync(ran)) throw new Error("il comando del repository è partito senza permesso");
    const dir = process.env.FOXNOTE_E2E_SHOTS;
    if (dir) await browser.saveScreenshot(join(dir, "git-fiducia.png"));
  });

  it("dopo «Mi fido» il pannello funziona come sempre", async () => {
    await $("//button[text()='Mi fido, usa Git']").click();
    await $("//button[text()='aggiungi tutto']").waitForExist({ timeout: 10_000 });
    // Proves the trap above was a real one.
    if (!existsSync(ran)) throw new Error("la trappola non funziona: il test sopra non prova niente");
  });
});
