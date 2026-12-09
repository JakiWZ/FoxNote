import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useTabs, draftKey } from "./useTabs";
import { readFile, writeFile } from "../lib/api";

vi.mock("../lib/api", () => ({
  readFile: vi.fn(async () => ""),
  writeFile: vi.fn(),
  cryptoNoteEncrypted: vi.fn(async () => false),
  cryptoRecoverNote: vi.fn(),
  cryptoStatus: vi.fn(),
}));

const NOTE = "/v/Nota.md";
const opts = { notify: () => {} };

/** A write that finishes only when the test says so. */
function pendingWrite() {
  let finish!: () => void;
  vi.mocked(writeFile).mockImplementationOnce(
    () => new Promise<void>((r) => (finish = r))
  );
  return () => act(async () => finish());
}

async function openNote() {
  const hook = renderHook(() => useTabs("/v", opts));
  await act(async () => {
    await hook.result.current.openFile(NOTE);
  });
  return hook;
}

describe("testo scritto mentre un salvataggio è in corso", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(writeFile).mockReset();
  });

  it("pannello sinistro: resta da salvare, con la sua bozza", async () => {
    const { result } = await openNote();
    act(() => result.current.updateContent(NOTE, "uno"));
    const finish = pendingWrite();
    let saving!: Promise<void>;
    act(() => {
      saving = result.current.saveTab(NOTE);
    });
    act(() => result.current.updateContent(NOTE, "uno due"));
    await finish();
    await act(() => saving);
    const tab = result.current.tabs.find((t) => t.path === NOTE)!;
    expect(tab.content).toBe("uno due");
    expect(tab.dirty).toBe(true);
    expect(localStorage.getItem(draftKey(NOTE))).toBe("uno due");
  });

  it("pannello destro: il testo nuovo non viene sostituito da quello salvato", async () => {
    const { result } = await openNote();
    act(() => result.current.openInRightPane(result.current.tabs[0]));
    act(() => result.current.updateRight("uno"));
    const finish = pendingWrite();
    let saving!: Promise<void>;
    act(() => {
      saving = result.current.saveRight();
    });
    act(() => result.current.updateRight("uno due"));
    await finish();
    await act(() => saving);
    expect(result.current.rightTab?.content).toBe("uno due");
    expect(result.current.rightTab?.dirty).toBe(true);
  });

  it("senza modifiche durante il salvataggio la nota risulta salvata", async () => {
    const { result } = await openNote();
    act(() => result.current.updateContent(NOTE, "uno"));
    vi.mocked(writeFile).mockResolvedValueOnce(undefined);
    await act(() => result.current.saveTab(NOTE));
    expect(writeFile).toHaveBeenCalledWith("/v", NOTE, "uno");
    expect(result.current.tabs[0].dirty).toBe(false);
    expect(localStorage.getItem(draftKey(NOTE))).toBeNull();
  });

  it("salvare a destra non cancella le modifiche non salvate della stessa nota a sinistra", async () => {
    const { result } = await openNote();
    act(() => result.current.openInRightPane(result.current.tabs[0]));
    act(() => result.current.updateContent(NOTE, "scritto a sinistra"));
    act(() => result.current.updateRight("scritto a destra"));
    vi.mocked(writeFile).mockResolvedValueOnce(undefined);
    await act(() => result.current.saveRight());
    const left = result.current.tabs[0];
    expect(left.content).toBe("scritto a sinistra");
    expect(left.dirty).toBe(true);
  });

  it("salvare a destra aggiorna la stessa nota a sinistra se lì non è cambiata", async () => {
    const { result } = await openNote();
    act(() => result.current.openInRightPane(result.current.tabs[0]));
    act(() => result.current.updateRight("scritto a destra"));
    vi.mocked(writeFile).mockResolvedValueOnce(undefined);
    await act(() => result.current.saveRight());
    expect(result.current.tabs[0].content).toBe("scritto a destra");
    expect(result.current.tabs[0].dirty).toBe(false);
  });

  it("un openFile tenuto da prima (es. dal grafo) non riapre dal disco una nota già aperta", async () => {
    const onDraftFound = vi.fn(async () => true);
    const hook = renderHook(() => useTabs("/v", { ...opts, onDraftFound }));
    const openedEarly = hook.result.current.openFile;
    await act(async () => {
      await hook.result.current.openFile(NOTE);
    });
    act(() => hook.result.current.updateContent(NOTE, "non ancora salvato"));
    vi.mocked(readFile).mockClear();
    await act(async () => {
      await openedEarly(NOTE);
    });
    expect(readFile).not.toHaveBeenCalled();
    expect(onDraftFound).not.toHaveBeenCalled();
    expect(hook.result.current.tabs[0].content).toBe("non ancora salvato");
  });
});

describe("reset seguito subito da un'apertura", () => {
  // Bug: Home, then reopening the same vault, lost its tabs. The restore
  // opened the saved note in the same tick as reset(), saw it among the old
  // tabs, only re-activated it, and then the reset emptied the list.
  it.fails("reopens a note that was open before the reset", async () => {
    const { result } = await openNote();
    await act(async () => {
      result.current.reset();
      await result.current.openFile(NOTE);
    });
    expect(result.current.tabs.map((t) => t.path)).toEqual([NOTE]);
    expect(result.current.activePath).toBe(NOTE);
  });
});
