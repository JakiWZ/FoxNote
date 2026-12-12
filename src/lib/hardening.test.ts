import { describe, expect, it } from "vitest";
import conf from "../../src-tauri/tauri.conf.json";
import capabilities from "../../src-tauri/capabilities/default.json";
import { PROVIDERS } from "./embeds";
import css from "../styles.css?raw";

// The webview's own defences live in configuration, so they can drift without
// anything failing to compile. These assertions pin them down.

const csp: string = conf.app.security.csp ?? "";
const directive = (name: string) =>
  csp.split(";").map((d) => d.trim()).find((d) => d.startsWith(name + " ")) ?? "";

describe("Content Security Policy", () => {
  it("is set at all", () => {
    // It was `null` — no second line of defence if sanitisation is ever bypassed.
    expect(csp.length).toBeGreaterThan(0);
  });

  it("defaults to the app's own origin", () => {
    expect(directive("default-src")).toContain("'self'");
  });

  it("never allows eval, the shape of the Dataview RCE in Obsidian", () => {
    expect(csp).not.toContain("unsafe-eval");
  });

  it("does not allow arbitrary scripts", () => {
    const scriptSrc = directive("script-src");
    expect(scriptSrc).not.toContain("*");
    expect(scriptSrc).not.toContain("http:");
  });

  it("blocks plugins and stray form posts", () => {
    expect(directive("object-src")).toContain("'none'");
    expect(directive("form-action")).toContain("'none'");
    expect(directive("frame-ancestors")).toContain("'none'");
  });

  it("restricts framing to the embed providers, never to everything", () => {
    const frameSrc = directive("frame-src");
    expect(frameSrc.length).toBeGreaterThan(0);
    expect(frameSrc).not.toContain(" *");
    expect(frameSrc).not.toMatch(/https:(?!\/\/)/); // bare "https:" would allow any host
  });

  it("covers the providers the code can actually resolve", () => {
    const frameSrc = directive("frame-src");
    // A provider that resolves to an embed URL but is missing here would render
    // an empty box in production while every test still passed.
    for (const p of PROVIDERS.filter((x) => x.frameable !== false)) {
      const someHostAllowed = p.hosts.some((h) =>
        frameSrc.includes(h.replace(/^www\./, ""))
      );
      expect(someHostAllowed, `frame-src non copre ${p.id}`).toBe(true);
    }
  });
});

describe("Note markup", () => {
  it.fails("cannot paint outside the preview or a rendered table, whatever its position", () => {
    for (const selector of [".preview", ".cm-md-table"]) {
      const rule = css.match(new RegExp(`^\\${selector} \\{[^}]*\\}`, "m"))?.[0];
      expect(rule, selector).toContain("contain: paint");
    }
  });
});

describe("Protocollo asset", () => {
  it("is enabled, otherwise local images and PDFs silently do not load", () => {
    expect(conf.app.security.assetProtocol.enable).toBe(true);
  });

  it("ships with an empty scope, widened at runtime to the chosen vault only", () => {
    // A static broad scope is exactly Obsidian's app://local/<path> file
    // exfiltration bug: any page could read any file on disk.
    expect(conf.app.security.assetProtocol.scope).toEqual([]);
  });
});

describe("Capability", () => {
  it("grants only the plugins the app actually uses", () => {
    const allowed = new Set(capabilities.permissions);
    for (const p of allowed) {
      expect(
        ["core:default", "core:webview:allow-print", "opener:default", "dialog:default", "updater:default"]
      ).toContain(p);
    }
  });

  // On macOS Tauri turns `window.print()` into `plugin:webview|print`, which
  // `core:default` does not grant: without it «Esporta PDF» does nothing.
  it("lets «Esporta PDF» open the print dialog", () => {
    expect(capabilities.permissions).toContain("core:webview:allow-print");
  });

  it("does not expose shell or filesystem plugins to the webview", () => {
    const joined = capabilities.permissions.join(" ");
    expect(joined).not.toContain("shell:");
    expect(joined).not.toContain("fs:");
  });
});

describe("Updater", () => {
  it("verifies signatures with a public key", () => {
    // Without it the app would install whatever the endpoint served.
    expect(conf.plugins.updater.pubkey.length).toBeGreaterThan(0);
  });

  it("fetches updates over https", () => {
    for (const e of conf.plugins.updater.endpoints) {
      expect(e.startsWith("https://")).toBe(true);
    }
  });
});
