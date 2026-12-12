// WebDriverIO against the built Tauri binary, driven by tauri-driver.
// Linux and Windows only — see README.md.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const projectRoot = resolve(import.meta.dirname, "..");
// FOXNOTE_E2E_APP: an installed app to test instead of the local build.
const binary =
  process.env.FOXNOTE_E2E_APP ??
  join(
    projectRoot,
    "src-tauri/target/release",
    process.platform === "win32" ? "foxnote-app.exe" : "foxnote-app"
  );

let driver: ChildProcess | null = null;
/**
 * Throwaway vault so the tests never touch the user's notes. Created in onPrepare,
 * which runs in the launcher: the spec workers are separate processes that import
 * this file again, so the path reaches them through the environment they inherit.
 */
export const sandboxVault = process.env.FOXNOTE_E2E_VAULT ?? "";

export const config: WebdriverIO.Config = {
  specs: ["./*.e2e.ts"],
  maxInstances: 1,
  // tauri-driver, started in onPrepare: without an explicit address WebdriverIO
  // tries to manage a browser itself and rejects the "wry" browser name.
  hostname: "127.0.0.1",
  port: 4444,
  // `tauri:options` è una capability specifica del fornitore: WebDriver la
  // passa così com'è a tauri-driver, ma non sta nei tipi standard.
  capabilities: [
    {
      "tauri:options": { application: binary },
      browserName: "wry",
      // WebKitWebDriver speaks classic WebDriver only, not BiDi (`webSocketUrl`).
      "wdio:enforceWebDriverClassic": true,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any,
  ],
  reporters: ["spec"],
  framework: "mocha",
  mochaOpts: { ui: "bdd", timeout: 60_000 },

  onPrepare: () => {
    if (process.platform === "darwin") {
      throw new Error(
        "I test e2e non girano su macOS: manca un WebDriver per WKWebView. Vedi e2e/README.md."
      );
    }
    // Fail loudly if the app was never built, instead of timing out later.
    spawnSync("cargo", ["--version"], { stdio: "ignore" });
    process.env.FOXNOTE_E2E_VAULT = mkdtempSync(join(tmpdir(), "foxnote-e2e-"));
    driver = spawn("tauri-driver", [], { stdio: [null, process.stdout, process.stderr] });
  },

  // The CI has no screen: on a failure, log what the app was showing.
  afterTest: async (test, _context, { passed }) => {
    if (passed) return;
    const text = await browser.execute(() => document.body.innerText.slice(0, 1500));
    console.log(`--- schermo durante «${test.title}» ---\n${text}\n---`);
  },

  onComplete: () => {
    driver?.kill();
    const vault = process.env.FOXNOTE_E2E_VAULT;
    if (vault) rmSync(vault, { recursive: true, force: true });
  },
};
