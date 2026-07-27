import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import {
  useVaultTabs,
  loadVaultTabs,
  saveVaultTabs,
  clearVaultTabs,
} from "./useVaultTabs";

const VAULT_A = "/Users/me/Work";
const VAULT_B = "/Users/me/Personal";

beforeEach(() => localStorage.clear());
afterEach(() => localStorage.clear());

describe("loadVaultTabs / saveVaultTabs", () => {
  it("ritorna [] quando il vault non è mai stato aperto", () => {
    expect(loadVaultTabs(VAULT_A)).toEqual([]);
  });

  it("salva e rilegge i path", () => {
    saveVaultTabs(VAULT_A, ["/a/note1.md", "/a/note2.md"]);
    expect(loadVaultTabs(VAULT_A)).toEqual(["/a/note1.md", "/a/note2.md"]);
  });

  it("vault diversi hanno storage separato", () => {
    saveVaultTabs(VAULT_A, ["/a/x.md"]);
    saveVaultTabs(VAULT_B, ["/b/y.md"]);
    expect(loadVaultTabs(VAULT_A)).toEqual(["/a/x.md"]);
    expect(loadVaultTabs(VAULT_B)).toEqual(["/b/y.md"]);
  });

  it("clearVaultTabs rimuove la entry", () => {
    saveVaultTabs(VAULT_A, ["/a/x.md"]);
    clearVaultTabs(VAULT_A);
    expect(loadVaultTabs(VAULT_A)).toEqual([]);
  });

  it("loadVaultTabs tollera JSON corrotto senza lanciare", () => {
    localStorage.setItem("foxnote.tabs." + VAULT_A, "{not-json");
    expect(loadVaultTabs(VAULT_A)).toEqual([]);
  });
});

describe("useVaultTabs — saveBeforeLeave", () => {
  it("saveBeforeLeave scrive i path dei tab correnti nel localStorage", () => {
    const tabs = [
      { path: "/a/n1.md", name: "n1", content: "x", dirty: false },
      { path: "/a/n2.md", name: "n2", content: "y", dirty: true },
    ];
    const { result } = renderHook(
      ({ vault, tabs }) => useVaultTabs(vault, tabs, () => {}),
      { initialProps: { vault: VAULT_A, tabs } }
    );
    result.current.saveBeforeLeave();
    expect(loadVaultTabs(VAULT_A)).toEqual(["/a/n1.md", "/a/n2.md"]);
  });

  it("saveBeforeLeave su vault null non fa nulla (nessun crash)", () => {
    const { result } = renderHook(
      ({ vault, tabs }) => useVaultTabs(vault, tabs, () => {}),
      { initialProps: { vault: null as string | null, tabs: [] } }
    );
    expect(() => result.current.saveBeforeLeave()).not.toThrow();
  });
});

describe("useVaultTabs — restore al boot", () => {
  it("al boot chiama openFile per ogni path salvato", () => {
    saveVaultTabs(VAULT_A, ["/a/x.md", "/a/y.md"]);
    const openFile = vi.fn();
    renderHook(
      ({ vault, tabs }) => useVaultTabs(vault, tabs, openFile),
      { initialProps: { vault: VAULT_A, tabs: [] } }
    );
    expect(openFile).toHaveBeenCalledWith("/a/x.md");
    expect(openFile).toHaveBeenCalledWith("/a/y.md");
  });

  it("se non c'è nulla salvato, openFile non viene chiamato", () => {
    const openFile = vi.fn();
    renderHook(
      ({ vault, tabs }) => useVaultTabs(vault, tabs, openFile),
      { initialProps: { vault: VAULT_A, tabs: [] } }
    );
    expect(openFile).not.toHaveBeenCalled();
  });
});
