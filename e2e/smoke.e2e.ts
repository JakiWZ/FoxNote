// The one path jsdom cannot cover: the real Rust process writing real files.
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { sandboxVault } from "./wdio.conf";

describe("FoxNote — percorso minimo", () => {
  it("mostra la schermata iniziale all'avvio", async () => {
    await expect($("//*[contains(text(),'Crea nuovo vault')]")).toBeExisting();
    await expect($("//*[contains(text(),'Apri cartella come vault')]")).toBeExisting();
  });

  it("crea una nota e la scrive davvero su disco", async () => {
    // The picker uses a native dialog, which WebDriver cannot drive; seed the
    // vault through the app's own storage instead, then reload.
    await browser.execute((path: string) => {
      localStorage.setItem("foxnote.vault", path);
      localStorage.setItem(
        "foxnote.vaults",
        JSON.stringify([{ path, name: "e2e", openedAt: Date.now() }])
      );
      const s = JSON.parse(localStorage.getItem("foxnote.settings") || "{}");
      s.autoOpenLastVault = true;
      localStorage.setItem("foxnote.settings", JSON.stringify(s));
    }, sandboxVault);
    await browser.refresh();

    await $("//*[contains(text(),'Nessuna nota aperta')]").waitForExist({ timeout: 10_000 });

    // Create a note through the UI, type into it, save with the real shortcut.
    await $("[title='Nuova nota']").click();
    await $(".dialog-input").setValue("nota-e2e");
    await $("//button[text()='OK']").click();

    const editor = await $(".cm-content");
    await editor.click();
    await browser.keys("Contenuto scritto dal test end-to-end");
    await browser.keys([process.platform === "darwin" ? "Command" : "Control", "s"]);

    await browser.pause(500);
    const file = join(sandboxVault, "nota-e2e.md");
    if (!existsSync(file)) throw new Error(`la nota non è stata scritta: ${file}`);
    const content = readFileSync(file, "utf8");
    if (!content.includes("end-to-end")) {
      throw new Error(`contenuto inatteso sul disco: ${content}`);
    }
  });
});
