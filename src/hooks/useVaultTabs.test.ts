import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import {
  useVaultTabs,
  loadVaultTabs,
  saveVaultTabs,
  clearVaultTabs,
} from "./useVaultTabs";
import { usePanes } from "./usePanes";

const VAULT_A = "/Users/me/Work";
const VAULT_B = "/Users/me/Personal";

beforeEach(() => localStorage.clear());
afterEach(() => localStorage.clear());

describe("loadVaultTabs / saveVaultTabs", () => {
  it("ritorna paths [] quando il vault non è mai stato aperto", () => {
    expect(loadVaultTabs(VAULT_A)).toEqual({ paths: [], active: null });
  });

  it("salva e rilegge path e tab attivo", () => {
    saveVaultTabs(VAULT_A, ["/a/note1.md", "/a/note2.md"], "/a/note1.md");
    expect(loadVaultTabs(VAULT_A)).toEqual({
      paths: ["/a/note1.md", "/a/note2.md"],
      active: "/a/note1.md",
    });
  });

  it("vault diversi hanno storage separato", () => {
    saveVaultTabs(VAULT_A, ["/a/x.md"], "/a/x.md");
    saveVaultTabs(VAULT_B, ["/b/y.md"], "/b/y.md");
    expect(loadVaultTabs(VAULT_A).paths).toEqual(["/a/x.md"]);
    expect(loadVaultTabs(VAULT_B).paths).toEqual(["/b/y.md"]);
  });

  it("clearVaultTabs rimuove la entry", () => {
    saveVaultTabs(VAULT_A, ["/a/x.md"], "/a/x.md");
    clearVaultTabs(VAULT_A);
    expect(loadVaultTabs(VAULT_A)).toEqual({ paths: [], active: null });
  });

  it("loadVaultTabs tollera JSON corrotto senza lanciare", () => {
    localStorage.setItem("foxnote.tabs." + VAULT_A, "{not-json");
    expect(loadVaultTabs(VAULT_A)).toEqual({ paths: [], active: null });
  });

  it("tollera il vecchio formato (array nudo di path), attivo = ultimo", () => {
    localStorage.setItem(
      "foxnote.tabs." + VAULT_A,
      JSON.stringify(["/a/n1.md", "/a/n2.md"])
    );
    expect(loadVaultTabs(VAULT_A)).toEqual({
      paths: ["/a/n1.md", "/a/n2.md"],
      active: "/a/n2.md",
    });
  });
});

describe("useVaultTabs — saveBeforeLeave", () => {
  it("saveBeforeLeave scrive path e attivo dei tab correnti nel localStorage", () => {
    const tabs = [
      { path: "/a/n1.md", name: "n1", content: "x", dirty: false },
      { path: "/a/n2.md", name: "n2", content: "y", dirty: true },
    ];
    const { result } = renderHook(
      ({ vault, tabs, activePath }) =>
        useVaultTabs(vault, tabs, activePath, () => {}, () => {}),
      { initialProps: { vault: VAULT_A, tabs, activePath: "/a/n2.md" } }
    );
    result.current.saveBeforeLeave();
    expect(loadVaultTabs(VAULT_A)).toEqual({
      paths: ["/a/n1.md", "/a/n2.md"],
      active: "/a/n2.md",
    });
  });

  it("saveBeforeLeave su vault null non fa nulla (nessun crash)", () => {
    const { result } = renderHook(
      ({ vault, tabs, activePath }) =>
        useVaultTabs(vault, tabs, activePath, () => {}, () => {}),
      { initialProps: { vault: null as string | null, tabs: [], activePath: null as string | null } }
    );
    expect(() => result.current.saveBeforeLeave()).not.toThrow();
  });
});

describe("useVaultTabs — restore al boot", () => {
  it("al boot chiama openFile per ogni path salvato, in ordine", async () => {
    saveVaultTabs(VAULT_A, ["/a/x.md", "/a/y.md"], "/a/y.md");
    const openFile = vi.fn().mockResolvedValue(undefined);
    renderHook(
      ({ vault, tabs }) => useVaultTabs(vault, tabs, null, openFile, () => {}),
      { initialProps: { vault: VAULT_A, tabs: [] } }
    );
    await waitFor(() => expect(openFile).toHaveBeenCalledTimes(2));
    expect(openFile.mock.calls[0][0]).toBe("/a/x.md");
    expect(openFile.mock.calls[1][0]).toBe("/a/y.md");
  });

  it("se non c'è nulla salvato, openFile non viene chiamato", () => {
    const openFile = vi.fn();
    renderHook(
      ({ vault, tabs }) => useVaultTabs(vault, tabs, null, openFile, () => {}),
      { initialProps: { vault: VAULT_A, tabs: [] } }
    );
    expect(openFile).not.toHaveBeenCalled();
  });

  it("riattiva il tab che era a fuoco quando il vault fu lasciato, non l'ultimo aperto (bug fix)", async () => {
    // Se il primo file impiega più tempo a "caricare" del secondo, un
    // restore fire-and-forget farebbe vincere il secondo come attivo anche
    // se l'utente aveva a fuoco il primo. Qui simuliamo l'inverso apposta:
    // x.md risolve per ultima, eppure l'attivo salvato è y.md e deve vincere.
    saveVaultTabs(VAULT_A, ["/a/x.md", "/a/y.md"], "/a/y.md");
    const order: string[] = [];
    const openFile = vi.fn(async (p: string) => {
      if (p === "/a/x.md") await new Promise((r) => setTimeout(r, 10));
      order.push(p);
    });
    const setActivePath = vi.fn();
    renderHook(
      ({ vault, tabs }) =>
        useVaultTabs(vault, tabs, null, openFile, setActivePath),
      { initialProps: { vault: VAULT_A, tabs: [] } }
    );
    await waitFor(() => expect(setActivePath).toHaveBeenCalled());
    expect(setActivePath).toHaveBeenCalledWith("/a/y.md");
    expect(order).toEqual(["/a/x.md", "/a/y.md"]);
  });
});

// Quitting the app (Cmd+Q) never calls saveBeforeLeave: the list must already
// be stored by then.
describe("useVaultTabs — salvataggio continuo", () => {
  const tab = (path: string) => ({ path, name: path, content: "", dirty: false });
  const render = (vault: string, tabs: ReturnType<typeof tab>[], active: string | null, openFile = vi.fn().mockResolvedValue(undefined)) =>
    renderHook(
      ({ vault, tabs, active }) => useVaultTabs(vault, tabs, active, openFile, () => {}),
      { initialProps: { vault, tabs, active } }
    );

  it("stores the open tabs as they change, without leaving the vault", async () => {
    const h = render(VAULT_A, [], null);
    h.rerender({ vault: VAULT_A, tabs: [tab(`${VAULT_A}/n1.md`)], active: `${VAULT_A}/n1.md` });
    await waitFor(() =>
      expect(loadVaultTabs(VAULT_A)).toEqual({ paths: [`${VAULT_A}/n1.md`], active: `${VAULT_A}/n1.md` })
    );
  });

  it("does not wipe the stored tabs before they are restored", async () => {
    saveVaultTabs(VAULT_A, [`${VAULT_A}/x.md`], `${VAULT_A}/x.md`);
    let finish!: () => void;
    const openFile = vi.fn(() => new Promise<void>((r) => (finish = r)));
    render(VAULT_A, [], null, openFile);
    await waitFor(() => expect(openFile).toHaveBeenCalled());
    expect(loadVaultTabs(VAULT_A).paths).toEqual([`${VAULT_A}/x.md`]);
    finish();
  });

  it("never stores the previous vault's tabs under the new one", async () => {
    const h = render(VAULT_A, [tab(`${VAULT_A}/n1.md`)], `${VAULT_A}/n1.md`);
    h.rerender({ vault: VAULT_B, tabs: [tab(`${VAULT_A}/n1.md`)], active: `${VAULT_A}/n1.md` });
    await new Promise((r) => setTimeout(r, 0));
    expect(loadVaultTabs(VAULT_B).paths).not.toContain(`${VAULT_A}/n1.md`);
  });
});

// A note deleted while the app was closed: its tab cannot come back, and
// making it the active one left the editor blank beside the restored tabs.
describe("useVaultTabs — nota sparita al ripristino", () => {
  it("does not activate a saved tab that failed to open", async () => {
    saveVaultTabs(VAULT_A, ["/a/x.md", "/a/gone.md"], "/a/gone.md");
    const openFile = vi.fn(async (p: string) => (p === "/a/gone.md" ? "error" : "note"));
    const setActivePath = vi.fn();
    renderHook(() => useVaultTabs(VAULT_A, [], null, openFile, setActivePath));
    await waitFor(() => expect(openFile).toHaveBeenCalledTimes(2));
    await new Promise((r) => setTimeout(r, 0));
    expect(setActivePath).not.toHaveBeenCalledWith("/a/gone.md");
  });

  it("does not activate a stored active path that is not among the saved tabs", async () => {
    saveVaultTabs(VAULT_A, ["/a/x.md"], "/a/stale.md");
    const openFile = vi.fn(async () => "note");
    const setActivePath = vi.fn();
    renderHook(() => useVaultTabs(VAULT_A, [], null, openFile, setActivePath));
    await waitFor(() => expect(openFile).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 0));
    expect(setActivePath).not.toHaveBeenCalledWith("/a/stale.md");
  });
});

// With a remembered split layout the panes bring the notes back; the tab list
// is the fallback when there is none or it cannot be read.
describe("useVaultTabs — layout diviso ricordato", () => {
  it("does not reopen the tab list when the split layout came back", async () => {
    saveVaultTabs(VAULT_A, ["/a/x.md"], "/a/x.md");
    const openFile = vi.fn(async () => "note");
    const restoreLayout = vi.fn(async () => true);
    renderHook(() => useVaultTabs(VAULT_A, [], null, openFile, () => {}, restoreLayout));
    await waitFor(() => expect(restoreLayout).toHaveBeenCalledWith(VAULT_A));
    await new Promise((r) => setTimeout(r, 0));
    expect(openFile).not.toHaveBeenCalled();
  });

  it("reopens the tab list when a corrupt split layout cannot come back", async () => {
    saveVaultTabs(VAULT_A, ["/a/x.md", "/a/y.md"], "/a/x.md");
    localStorage.setItem("foxnote.panes." + VAULT_A, "{\"grid\":");
    const openFile = vi.fn(async () => "note");
    const setActivePath = vi.fn();
    renderHook(() => {
      const panes = usePanes({
        vault: VAULT_A, tabs: [], setTabs: () => {}, activePath: null, setActivePath, openFile, closeTab: async () => {},
      });
      useVaultTabs(VAULT_A, [], null, openFile, setActivePath, panes.restore);
      return panes;
    });
    await waitFor(() => expect(setActivePath).toHaveBeenCalledWith("/a/x.md"));
    expect(openFile.mock.calls.map((c) => (c as unknown[])[0])).toEqual(["/a/x.md", "/a/y.md"]);
    expect(localStorage.getItem("foxnote.panes." + VAULT_A)).toBeNull();
  });

  it("stores the tab list once the split layout is back", async () => {
    const tab = { path: `${VAULT_A}/n1.md`, name: "n1", content: "", dirty: false };
    const h = renderHook(
      ({ tabs }) => useVaultTabs(VAULT_A, tabs, null, vi.fn(), () => {}, async () => true),
      { initialProps: { tabs: [] as (typeof tab)[] } }
    );
    await new Promise((r) => setTimeout(r, 0));
    h.rerender({ tabs: [tab] });
    await waitFor(() => expect(loadVaultTabs(VAULT_A).paths).toEqual([tab.path]));
  });

  // Bug: a layout Dockview could not load left the tab list unrestored.
  it.fails("reopens the tab list when the split view cannot load the remembered layout", async () => {
    saveVaultTabs(VAULT_A, ["/a/x.md", "/a/y.md"], "/a/y.md");
    const layout = {
      grid: {
        root: { type: "branch", data: [{ type: "leaf", data: { id: "1", views: ["/a/z.md"], activeView: "/a/z.md" }, size: 900 }] },
        width: 900,
        height: 600,
        orientation: "HORIZONTAL",
      },
      panels: {},
    };
    localStorage.setItem("foxnote.panes." + VAULT_A, JSON.stringify(layout));
    const openFile = vi.fn(async () => "note");
    const setActivePath = vi.fn();
    const { result } = renderHook(() => {
      const panes = usePanes({
        vault: VAULT_A, tabs: [], setTabs: () => {}, activePath: null, setActivePath, openFile, closeTab: async () => {},
      });
      useVaultTabs(VAULT_A, [], null, openFile, setActivePath, panes.restore);
      return panes;
    });
    await waitFor(() => expect(result.current.split).toBe(true));
    act(() => (result.current as unknown as { onRestored: (ok: boolean) => void }).onRestored(false));
    await waitFor(() => expect(setActivePath).toHaveBeenLastCalledWith("/a/y.md"));
    expect(openFile.mock.calls.map((c) => (c as unknown[])[0])).toEqual(["/a/z.md", "/a/x.md", "/a/y.md"]);
    expect(localStorage.getItem("foxnote.panes." + VAULT_A)).toBeNull();
  });
});

