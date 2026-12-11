import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";

const api = vi.hoisted(() => ({
  allowVaultAssets: vi.fn(async () => {}),
  cryptoLock: vi.fn(async () => {}),
  cryptoStatus: vi.fn(async () => ({ has_keyfile: false, unlocked: false })),
  dirExists: vi.fn(async (_p: string) => true),
  createFolder: vi.fn(async () => {}),
  writeFile: vi.fn(async () => {}),
}));
vi.mock("../lib/api", () => api);
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import { useVaultSession, type VaultSessionDeps } from "./useVaultSession";
import { rememberVault, loadVaults } from "../lib/vaults";

const A = "/Users/me/Lavoro";
const B = "/Users/me/Personale 🦊";

function setup(over: Partial<VaultSessionDeps> = {}) {
  const deps: VaultSessionDeps = {
    autoOpenLastVault: true,
    saveAll: vi.fn(async () => 0),
    askConfirm: vi.fn(async () => true),
    onLeave: vi.fn(),
    onNeedsUnlock: vi.fn(),
    ...over,
  };
  const hook = renderHook((d: VaultSessionDeps) => useVaultSession(d), { initialProps: deps });
  return { ...hook, deps };
}

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  api.dirExists.mockImplementation(async () => true);
  api.cryptoStatus.mockImplementation(async () => ({ has_keyfile: false, unlocked: false }));
});
afterEach(() => localStorage.clear());

describe("useVaultSession: avvio", () => {
  it("reopens the last vault when the setting is on and the folder exists", async () => {
    rememberVault(A);
    const { result } = setup();
    await waitFor(() => expect(result.current.bootstrapped).toBe(true));
    expect(result.current.vault).toBe(A);
  });

  it("shows the welcome screen when the setting is off", async () => {
    rememberVault(A);
    const { result } = setup({ autoOpenLastVault: false });
    await waitFor(() => expect(result.current.bootstrapped).toBe(true));
    expect(result.current.vault).toBeNull();
  });

  it("does not reopen a vault whose folder is gone", async () => {
    rememberVault(A);
    api.dirExists.mockImplementation(async () => false);
    const { result } = setup();
    await waitFor(() => expect(result.current.bootstrapped).toBe(true));
    expect(result.current.vault).toBeNull();
  });

  it("starts on the welcome screen with no recent vault at all", async () => {
    const { result } = setup();
    await waitFor(() => expect(result.current.bootstrapped).toBe(true));
    expect(result.current.vault).toBeNull();
  });
});

describe("useVaultSession: aprire e cambiare vault", () => {
  it("a recent vault whose folder is gone is reported, not opened", async () => {
    const { result } = setup({ autoOpenLastVault: false });
    api.dirExists.mockImplementation(async () => false);
    await act(() => result.current.pickVault(B));
    expect(result.current.vault).toBeNull();
    expect(result.current.missingVault).toBe(B);
  });

  it("switching saves the old tabs, records the vault and asks for the password if it is locked", async () => {
    api.cryptoStatus.mockImplementation(async () => ({ has_keyfile: true, unlocked: false }));
    const { result, deps } = setup({ autoOpenLastVault: false });
    await act(() => result.current.switchVault(B));
    expect(result.current.vault).toBe(B);
    expect(deps.onLeave).toHaveBeenCalledTimes(1);
    expect(loadVaults()[0].path).toBe(B);
    await waitFor(() => expect(deps.onNeedsUnlock).toHaveBeenLastCalledWith(true));
  });

  it("with unsaved notes it asks first, and cancelling keeps the current vault", async () => {
    rememberVault(A);
    const askConfirm = vi.fn(async () => false);
    const { result, deps } = setup({ saveAll: async () => 2, askConfirm });
    await waitFor(() => expect(result.current.vault).toBe(A));
    vi.mocked(deps.onLeave).mockClear();
    await act(() => result.current.switchVault(B));
    expect(askConfirm).toHaveBeenCalledWith(expect.stringContaining("2 note non salvate"));
    expect(result.current.vault).toBe(A);
    expect(deps.onLeave).not.toHaveBeenCalled();
  });

  it("switching to the vault already open does nothing", async () => {
    rememberVault(A);
    const { result, deps } = setup({ saveAll: async () => 1 });
    await waitFor(() => expect(result.current.vault).toBe(A));
    vi.mocked(deps.onLeave).mockClear();
    await act(() => result.current.switchVault(A));
    expect(deps.askConfirm).not.toHaveBeenCalled();
    expect(deps.onLeave).not.toHaveBeenCalled();
  });

  it("a double click on another vault opens it once in the recent list", async () => {
    const { result } = setup({ autoOpenLastVault: false });
    await act(async () => {
      await Promise.all([result.current.switchVault(B), result.current.switchVault(B)]);
    });
    expect(result.current.vault).toBe(B);
    expect(loadVaults().filter((v) => v.path === B)).toHaveLength(1);
  });

  it("uses the latest callbacks, not the ones from the first render", async () => {
    const { result, rerender, deps } = setup({ autoOpenLastVault: false });
    const askConfirm = vi.fn(async () => false);
    rerender({ ...deps, saveAll: async () => 3, askConfirm });
    await act(() => result.current.switchVault(B));
    expect(askConfirm).toHaveBeenCalledWith(expect.stringContaining("3 note non salvate"));
    expect(result.current.vault).toBeNull();
  });
});

describe("useVaultSession: modifiche non ancora salvate", () => {
  // The autosave waits 1.8 s: leaving right after typing must write first, not
  // ask, since encrypted notes keep no draft to bring the text back.
  // saveAll writes the note typed a moment ago: nothing is left unsaved.
  const typedJustNow = () => vi.fn(async () => 0);

  it("switching vault writes the edits first and then switches without asking", async () => {
    rememberVault(A);
    const saveAll = typedJustNow();
    const { result, deps } = setup({ saveAll });
    await waitFor(() => expect(result.current.vault).toBe(A));
    await act(() => result.current.switchVault(B));
    expect(saveAll).toHaveBeenCalledTimes(1);
    expect(deps.askConfirm).not.toHaveBeenCalled();
    expect(result.current.vault).toBe(B);
  });

  it("going home writes the edits first and then leaves without asking", async () => {
    rememberVault(A);
    const saveAll = typedJustNow();
    const { result, deps } = setup({ saveAll });
    await waitFor(() => expect(result.current.vault).toBe(A));
    await act(() => result.current.goHome());
    expect(saveAll).toHaveBeenCalledTimes(1);
    expect(deps.askConfirm).not.toHaveBeenCalled();
    expect(result.current.vault).toBeNull();
  });
});

describe("useVaultSession: Home e creazione", () => {
  it("going home with unsaved notes asks, and only leaves on yes", async () => {
    rememberVault(A);
    const askConfirm = vi.fn(async () => false);
    const { result, rerender, deps } = setup({ saveAll: async () => 1, askConfirm });
    await waitFor(() => expect(result.current.vault).toBe(A));
    await act(() => result.current.goHome());
    expect(askConfirm).toHaveBeenCalledWith(expect.stringContaining("1 nota non salvata"));
    expect(result.current.vault).toBe(A);

    rerender({ ...deps, saveAll: async () => 1, askConfirm: vi.fn(async () => true) });
    await act(() => result.current.goHome());
    expect(result.current.vault).toBeNull();
  });

  it.each(["", "   ", "a/b", ".."])("refuses the vault name %j without touching the disk", async (name) => {
    const { result } = setup({ autoOpenLastVault: false });
    let msg: string | null = null;
    await act(async () => {
      msg = await result.current.createVaultAt("/Users/me", name);
    });
    expect(msg).toMatch(/^Nome non valido/);
    expect(api.createFolder).not.toHaveBeenCalled();
    expect(result.current.vault).toBeNull();
  });

  it("creates the folder and the welcome note, then opens the new vault", async () => {
    api.dirExists.mockImplementation(async () => false);
    const { result } = setup({ autoOpenLastVault: false });
    let msg: string | null = "x";
    await act(async () => {
      msg = await result.current.createVaultAt("/Users/me", "  Appunti 🦊 ");
    });
    expect(msg).toBeNull();
    expect(api.writeFile).toHaveBeenCalledWith(
      "/Users/me/Appunti 🦊",
      "/Users/me/Appunti 🦊/Benvenuto.md",
      expect.any(String)
    );
    expect(result.current.vault).toBe("/Users/me/Appunti 🦊");
  });

  // The folder was accepted as it was, and its Benvenuto.md written over.
  it("a folder that already exists is refused, and nothing in it is written", async () => {
    api.dirExists.mockImplementation(async () => true);
    const { result } = setup({ autoOpenLastVault: false });
    let msg: string | null = null;
    await act(async () => {
      msg = await result.current.createVaultAt("/Users/me", "Appunti");
    });
    expect(msg).toContain("Apri cartella come vault");
    expect(api.writeFile).not.toHaveBeenCalled();
    expect(result.current.vault).toBeNull();
  });

  it("a disk error while creating is shown in the form and opens nothing", async () => {
    api.dirExists.mockImplementation(async () => false);
    api.createFolder.mockImplementationOnce(async () => {
      throw new Error("permesso negato");
    });
    const { result } = setup({ autoOpenLastVault: false });
    let msg: string | null = null;
    await act(async () => {
      msg = await result.current.createVaultAt("/Users/me", "Nuovo");
    });
    expect(msg).toContain("permesso negato");
    expect(result.current.vault).toBeNull();
  });
});
