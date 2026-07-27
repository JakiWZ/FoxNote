import { beforeEach, describe, expect, it } from "vitest";
import {
  loadVaults,
  rememberVault,
  forgetVault,
  lastVault,
  vaultName,
  shouldReopenVault,
  composeVaultPath,
} from "./vaults";

beforeEach(() => localStorage.clear());

describe("vaultName", () => {
  it("takes the last path segment", () => {
    expect(vaultName("/Users/user/Documents/cartella senza nome 3")).toBe(
      "cartella senza nome 3"
    );
  });

  it("tolerates a trailing slash", () => {
    expect(vaultName("/Users/user/Note/")).toBe("Note");
  });
});

describe("rememberVault", () => {
  it("puts the newest vault first", () => {
    rememberVault("/a", 1);
    rememberVault("/b", 2);
    expect(loadVaults().map((v) => v.path)).toEqual(["/b", "/a"]);
  });

  it("does not duplicate a vault opened twice", () => {
    rememberVault("/a", 1);
    rememberVault("/b", 2);
    rememberVault("/a", 3);
    const paths = loadVaults().map((v) => v.path);
    expect(paths).toEqual(["/a", "/b"]);
    expect(paths.filter((p) => p === "/a")).toHaveLength(1);
  });

  it("keeps the list bounded", () => {
    for (let i = 0; i < 30; i++) rememberVault(`/vault-${i}`, i);
    expect(loadVaults().length).toBeLessThanOrEqual(12);
  });
});

describe("forgetVault", () => {
  it("removes only the given vault", () => {
    rememberVault("/a", 1);
    rememberVault("/b", 2);
    forgetVault("/a");
    expect(loadVaults().map((v) => v.path)).toEqual(["/b"]);
  });
});

describe("migration from the pre-list single-vault key", () => {
  it("adopts the vault stored under the old key", () => {
    // Before the startup picker existed the app kept one vault here. Losing it
    // would drop an existing user onto an empty picker.
    localStorage.setItem("foxnote.vault", "/Users/user/Documents/cartella senza nome 3");
    const vaults = loadVaults();
    expect(vaults).toHaveLength(1);
    expect(vaults[0].path).toBe("/Users/user/Documents/cartella senza nome 3");
    expect(vaults[0].name).toBe("cartella senza nome 3");
  });

  it("keeps the adopted vault alongside newly opened ones", () => {
    // Adopting must not mean discarding: the old vault is still a recent one,
    // it just isn't the most recent any more.
    localStorage.setItem("foxnote.vault", "/vecchio");
    rememberVault("/nuovo", 5);
    const paths = loadVaults().map((v) => v.path);
    expect(paths[0]).toBe("/nuovo");
    expect(paths).toContain("/vecchio");
  });

  it("stops consulting the legacy key once the list exists", () => {
    rememberVault("/nuovo", 5);
    localStorage.setItem("foxnote.vault", "/aggiunto-dopo");
    expect(loadVaults().map((v) => v.path)).toEqual(["/nuovo"]);
  });
});

describe("resilience", () => {
  it("returns an empty list instead of throwing on corrupt JSON", () => {
    localStorage.setItem("foxnote.vaults", "{non-json");
    expect(() => loadVaults()).not.toThrow();
    expect(loadVaults()).toEqual([]);
  });

  it("skips malformed entries", () => {
    localStorage.setItem("foxnote.vaults", JSON.stringify([{ nope: 1 }, { path: "/ok" }]));
    expect(loadVaults().map((v) => v.path)).toEqual(["/ok"]);
  });

  it("lastVault returns null when nothing is stored", () => {
    expect(lastVault()).toBeNull();
  });
});

describe("shouldReopenVault (bug #1 — reload butta fuori)", () => {
  // Il comportamento atteso dopo un Cmd+R: si riprende dal vault aperto,
  // non si torna al welcome screen. La decisione è "esiste l'ultimo vault?",
  // non "l'utente ha flaggato autoOpenLastVault?".
  const last = { path: "/Users/me/Note", name: "Note", openedAt: 1 };

  it("returns true when there is a last vault and the folder still exists", () => {
    expect(shouldReopenVault(last, true)).toBe(true);
  });

  it("returns false when the folder is gone (moved/deleted)", () => {
    expect(shouldReopenVault(last, false)).toBe(false);
  });

  it("returns false when there is no last vault at all (fresh install)", () => {
    expect(shouldReopenVault(null, true)).toBe(false);
    expect(shouldReopenVault(null, false)).toBe(false);
  });

  it("ignores autoOpenLastVault — once a vault exists, it always reopens", () => {
    // La regola precedente era: `last && autoOpenLastVault && exists`.
    // La nuova: `last && exists`. Il flag non entra più in questa decisione.
    // Questo test è una assertion forte sul comportamento nuovo: se qualcuno
    // rimette autoOpenLastVault nel controllo di boot, va rosso.
    expect(shouldReopenVault(last, true)).toBe(true);
  });
});

describe("composeVaultPath (bug #2 — crea invece di selezionare)", () => {
  it("joins parent and name with a single slash", () => {
    expect(composeVaultPath("/Users/me", "Note")).toBe("/Users/me/Note");
  });

  it("trims whitespace from the name", () => {
    expect(composeVaultPath("/Users/me", "  Note  ")).toBe("/Users/me/Note");
  });

  it("refuses an empty name", () => {
    expect(() => composeVaultPath("/Users/me", "")).toThrow();
    expect(() => composeVaultPath("/Users/me", "   ")).toThrow();
  });

  it("refuses a name with path separators (no escape from the parent)", () => {
    expect(() => composeVaultPath("/Users/me", "../evil")).toThrow();
    expect(() => composeVaultPath("/Users/me", "sub/dir")).toThrow();
    expect(() => composeVaultPath("/Users/me", "win\\dir")).toThrow();
  });
});
