// Split view: open a copy of a note to the right, typing syncs, closing it collapses.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { sandboxVault } from "./wdio.conf";

const vault = join(sandboxVault, "split");

describe("FoxNote — vista divisa", () => {
  before(async () => {
    mkdirSync(vault, { recursive: true });
    await browser.execute(() => localStorage.clear());
    await browser.execute((path: string) => {
      localStorage.setItem("foxnote.vault", path);
      localStorage.setItem(
        "foxnote.vaults",
        JSON.stringify([{ path, name: "e2e", openedAt: Date.now() }])
      );
      const s = JSON.parse(localStorage.getItem("foxnote.settings") || "{}");
      s.autoOpenLastVault = true;
      localStorage.setItem("foxnote.settings", JSON.stringify(s));
    }, vault);
    await browser.refresh();
    await $("//*[contains(text(),'Nessuna nota aperta')]").waitForExist({ timeout: 10_000 });
    // First launch: the app asks what it is for, on top of everything else.
    await $("//button[contains(., 'Solo note')]").click();

    await $("[title='Nuova nota']").click();
    await $(".dialog-input").setValue("nota-split");
    await $("//button[text()='OK']").click();
    await $(".cm-content").waitForExist({ timeout: 10_000 });
  });

  // The saved layout and vault must not leak into the next spec file.
  after(() => browser.execute(() => localStorage.clear()));

  it("«Dividi a destra» apre due pannelli con lo stesso titolo", async () => {
    await $(".tab").click({ button: "right" });
    await $("//button[text()='Dividi a destra']").click();

    await browser.waitUntil(async () => (await $$("[data-pane-note]")).length === 2, {
      timeout: 10_000,
      timeoutMsg: "dopo la divisione servono due pannelli",
    });
    await expect($(".dv-dockview")).toBeExisting();
    const names = await $$(".tab").map((t) => t.getText());
    if (names.length !== 2 || names[0] !== names[1]) {
      throw new Error(`titoli attesi uguali, trovati: ${JSON.stringify(names)}`);
    }
  });

  it("il testo scritto nel primo pannello compare nel secondo", async () => {
    await $$("[data-pane-note] .cm-content")[0].click();
    await browser.keys("testo condiviso");
    // Queried each time: the pane may re-render while the text arrives.
    await browser.waitUntil(async () => {
      const second = (await $$("[data-pane-note] .cm-content"))[1];
      return !!second && (await second.getText()).includes("testo condiviso");
    }, {
      timeout: 10_000,
      timeoutMsg: "il secondo pannello non mostra il testo",
    });
  });

  it("chiudendo la seconda scheda resta un solo pannello senza Dockview", async () => {
    // The copy is the last chip in DOM order (focus moved to it on split).
    const tabs = await $$(".tab");
    await tabs[tabs.length - 1].$("button.close").click();

    await browser.waitUntil(async () => !(await $(".dv-dockview").isExisting()), {
      timeout: 10_000,
      timeoutMsg: "la vista singola doveva sostituire Dockview",
    });
    await $(".cm-content").waitForExist();
    await expect($(".cm-content")).toHaveText(expect.stringContaining("testo condiviso"));
  });
});
