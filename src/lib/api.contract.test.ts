import { describe, expect, it } from "vitest";
// Vite's `?raw` import keeps this dependency-free: no @types/node needed.
import apiSrc from "./api.ts?raw";
// Reaching into the Rust side on purpose: the point is to compare the two.
import libSrc from "../../src-tauri/src/lib.rs?raw";

// A renamed or forgotten command fails silently at runtime: the invoke simply
// rejects and the button does nothing. This checks the two sides still agree,
// statically, without launching anything.

/** Every command name the frontend invokes. */
function invokedCommands(): string[] {
  const names = [...apiSrc.matchAll(/invoke<[^>]*>\(\s*"([a-z0-9_]+)"/g)].map((m) => m[1]);
  return [...new Set(names)];
}

/** Every command registered in `generate_handler![...]`. */
function registeredCommands(): string[] {
  const block = libSrc.match(/generate_handler!\[([\s\S]*?)\]/);
  if (!block) throw new Error("generate_handler! non trovato in lib.rs");
  return [...block[1].matchAll(/(?:\w+)::(\w+)/g)].map((m) => m[1]);
}

describe("contratto frontend ↔ Rust", () => {
  it("finds commands on both sides", () => {
    // Guards the test itself: if the regexes stop matching, the checks below
    // would pass vacuously.
    expect(invokedCommands().length).toBeGreaterThan(10);
    expect(registeredCommands().length).toBeGreaterThan(10);
  });

  it("every invoked command is registered in Rust", () => {
    const registered = new Set(registeredCommands());
    const missing = invokedCommands().filter((c) => !registered.has(c));
    expect(missing, `comandi invocati ma non registrati: ${missing.join(", ")}`).toEqual([]);
  });

  it("registers no command twice", () => {
    const all = registeredCommands();
    const dupes = all.filter((c, i) => all.indexOf(c) !== i);
    expect(dupes, `comandi registrati due volte: ${dupes.join(", ")}`).toEqual([]);
  });

  it("covers the git commands added tonight", () => {
    const registered = new Set(registeredCommands());
    for (const c of ["git_status", "git_commit", "git_push", "git_pull", "git_init"]) {
      expect(registered.has(c), `${c} non registrato`).toBe(true);
    }
  });

  it("covers the link card command", () => {
    expect(registeredCommands()).toContain("embed_card");
    expect(invokedCommands()).toContain("embed_card");
  });

  it("covers the gist, X post and PDF commands", () => {
    for (const c of ["embed_gist", "embed_post", "embed_pdf"]) {
      expect(registeredCommands()).toContain(c);
      expect(invokedCommands()).toContain(c);
    }
  });
});
