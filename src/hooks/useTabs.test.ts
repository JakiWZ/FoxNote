import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useTabs, draftKey } from "./useTabs";
import { useFileOps, type FileOpsDeps } from "./useFileOps";
import { movePath, readFile, writeFile } from "../lib/api";

vi.mock("../lib/api", () => ({
  readFile: vi.fn(async () => ""),
  writeFile: vi.fn(),
  cryptoNoteEncrypted: vi.fn(async () => false),
  cryptoRecoverNote: vi.fn(),
  cryptoStatus: vi.fn(),
  movePath: vi.fn(async (_root: string, from: string, toDir: string) => `${toDir}/${from.split("/").pop()}`),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: vi.fn() }));

const NOTE = "/v/Nota.md";
const opts = { notify: () => {} };

/** A write that finishes only when the test says so. */
function pendingWrite() {
  let finish!: () => void;
  vi.mocked(writeFile).mockImplementationOnce(
    () => new Promise<void>((r) => (finish = r))
  );
  // The write starts only after the disk has been read.
  return () => act(async () => {
    await vi.waitFor(() => expect(finish).toBeDefined());
    finish();
  });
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
    let saving!: Promise<unknown>;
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

  it("senza modifiche durante il salvataggio la nota risulta salvata", async () => {
    const { result } = await openNote();
    act(() => result.current.updateContent(NOTE, "uno"));
    vi.mocked(writeFile).mockResolvedValueOnce(undefined);
    await act(() => result.current.saveTab(NOTE));
    expect(writeFile).toHaveBeenCalledWith("/v", NOTE, "uno");
    expect(result.current.tabs[0].dirty).toBe(false);
    expect(localStorage.getItem(draftKey(NOTE))).toBeNull();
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
  // Home, then reopening the same vault, used to lose its tabs: the restore
  // ran in the same tick as reset() and still saw the old ones.
  it("reopens a note that was open before the reset", async () => {
    const { result } = await openNote();
    await act(async () => {
      result.current.reset();
      await result.current.openFile(NOTE);
    });
    expect(result.current.tabs.map((t) => t.path)).toEqual([NOTE]);
    expect(result.current.activePath).toBe(NOTE);
  });
});

describe("cartella spostata con note aperte", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(writeFile).mockReset();
  });

  // The tabs and the file operations wired as App does.
  function app() {
    return renderHook(() => {
      const t = useTabs("/v", opts);
      const ops = useFileOps({ ...t, saveUnder: t.saveAll, vault: "/v", settings: { dailyFolder: "", templateFolder: "" }, refreshTree: async () => {}, notify: () => {} } as unknown as FileOpsDeps);
      return { t, ops };
    });
  }

  it("the open notes follow the folder, unsaved text included", async () => {
    const { result } = app();
    await act(async () => {
      await result.current.t.openFile("/v/Progetti/Idea.md");
    });
    act(() => result.current.t.updateContent("/v/Progetti/Idea.md", "testo nuovo"));
    await act(() => result.current.ops.moveNode("/v/Progetti", "/v/Archivio"));
    await act(() => result.current.t.saveTab("/v/Archivio/Progetti/Idea.md"));
    expect(result.current.t.tabs.map((t) => [t.path, t.content])).toEqual([["/v/Archivio/Progetti/Idea.md", "testo nuovo"]]);
    expect(result.current.t.activePath).toBe("/v/Archivio/Progetti/Idea.md");
    // The old place is written only before the move; afterwards it would come back to life.
    expect(vi.mocked(writeFile).mock.calls.map((c) => c[1])).toEqual(["/v/Progetti/Idea.md", "/v/Archivio/Progetti/Idea.md"]);
    expect(vi.mocked(writeFile).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(movePath).mock.invocationCallOrder.at(-1)!);
  });
});

describe("followPath", () => {
  beforeEach(() => localStorage.clear());

  async function open(...paths: string[]) {
    const hook = renderHook(() => useTabs("/v", opts));
    for (const p of paths) {
      await act(async () => {
        await hook.result.current.openFile(p);
      });
    }
    return hook.result;
  }

  it("a renamed note keeps its text, its draft and stays active, under the new name", async () => {
    const result = await open("/v/a/Idea.md");
    act(() => result.current.updateContent("/v/a/Idea.md", "non salvato"));
    act(() => result.current.followPath("/v/a/Idea.md", "/v/a/Piano.md"));
    expect(result.current.tabs).toMatchObject([{ path: "/v/a/Piano.md", name: "Piano", content: "non salvato", dirty: true }]);
    expect(result.current.activePath).toBe("/v/a/Piano.md");
    expect(localStorage.getItem(draftKey("/v/a/Piano.md"))).toBe("non salvato");
    expect(localStorage.getItem(draftKey("/v/a/Idea.md"))).toBeNull();
  });

  it("a deleted folder closes only its own notes, not a folder with a longer name", async () => {
    const result = await open("/v/Progetti2/B.md", "/v/Progetti/sub/A.md");
    act(() => result.current.followPath("/v/Progetti", null));
    expect(result.current.tabs.map((t) => t.path)).toEqual(["/v/Progetti2/B.md"]);
    expect(result.current.activePath).toBe("/v/Progetti2/B.md");
  });

  it("deleting the last open note leaves no active note", async () => {
    const result = await open("/v/A.md");
    act(() => result.current.followPath("/v/A.md", null));
    expect(result.current.tabs).toEqual([]);
    expect(result.current.activePath).toBeNull();
  });

});

describe("reloadFromDisk: cosa conta come modifica esterna", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(writeFile).mockReset();
    vi.mocked(readFile).mockReset();
  });

  it("unsaved typing alone is not an external change", async () => {
    vi.mocked(readFile).mockResolvedValue("uno");
    const { result } = await openNote();
    act(() => result.current.updateContent(NOTE, "uno due"));
    let status: string | undefined;
    await act(async () => {
      status = await result.current.reloadFromDisk(NOTE);
    });
    expect(status).toBe("no-change");
    expect(result.current.tabs[0]).toMatchObject({ content: "uno due", dirty: true });
  });

  it("a real change on disk with unsaved typing asks the user", async () => {
    vi.mocked(readFile).mockResolvedValue("uno");
    const { result } = await openNote();
    act(() => result.current.updateContent(NOTE, "uno due"));
    vi.mocked(readFile).mockResolvedValue("dal git pull");
    let status: string | undefined;
    await act(async () => {
      status = await result.current.reloadFromDisk(NOTE);
    });
    expect(status).toBe("dirty");
  });

  it("a change on disk replaces a tab with nothing unsaved", async () => {
    vi.mocked(readFile).mockResolvedValue("uno");
    const { result } = await openNote();
    vi.mocked(readFile).mockResolvedValue("Vedi [[A2]]");
    await act(async () => {
      await result.current.reloadFromDisk(NOTE);
    });
    expect(result.current.tabs[0]).toMatchObject({ content: "Vedi [[A2]]", dirty: false });
  });
});

describe("salvataggio automatico", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(writeFile).mockReset();
    vi.mocked(readFile).mockReset();
    vi.mocked(readFile).mockResolvedValue("uno");
  });

  it("saves 1.8 s after the last edit, even if the app re-renders meanwhile", async () => {
    // Like App: fresh options on every render.
    const hook = renderHook(() => useTabs("/v", { notify: () => {} }));
    await act(async () => {
      await hook.result.current.openFile(NOTE);
    });
    vi.useFakeTimers();
    try {
      act(() => hook.result.current.updateContent(NOTE, "uno due"));
      for (let i = 0; i < 4; i++) {
        act(() => vi.advanceTimersByTime(500));
        hook.rerender();
      }
      await act(async () => {});
      expect(writeFile).toHaveBeenCalledWith("/v", NOTE, "uno due");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("casella spuntata subito dopo aver scritto", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(readFile).mockReset();
    vi.mocked(readFile).mockResolvedValue("- [ ] compito");
  });

  it("a checkbox clicked in the same update as typing is still written to disk", async () => {
    const save = vi.fn(async () => {});
    const { result } = renderHook(() => {
      const t = useTabs("/v", opts);
      const ops = useFileOps({ ...t, vault: "/v", settings: { dailyFolder: "", templateFolder: "" }, writeFile: save, changedOutside: t.noteChangedOutside, notify: () => {} } as unknown as FileOpsDeps);
      return { t, ops };
    });
    await act(async () => {
      await result.current.t.openFile(NOTE);
    });
    await act(async () => {
      result.current.t.updateContent(NOTE, "- [ ] compito 🦊");
      await result.current.ops.toggleTask(NOTE, 0);
    });
    expect(result.current.t.tabs[0]).toMatchObject({ content: "- [x] compito 🦊" });
    // Shown as saved, so the text must really be on disk.
    expect(save).toHaveBeenCalledWith(NOTE, "- [x] compito 🦊");
  });
});

// Locking the vault must not leave decrypted notes on screen or in memory,
// and must not lose what was typed in them.
describe("note cifrate quando il vault si blocca", () => {
  const SECRET = "/v/Segreto.md";
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(writeFile).mockReset();
    vi.mocked(readFile).mockReset();
    vi.mocked(readFile).mockImplementation(async (_v: string, p: string) => (p === SECRET ? "segreto" : "chiaro"));
  });

  async function openBoth() {
    const hook = renderHook(() => useTabs("/v", opts));
    await act(async () => {
      await hook.result.current.openFile(NOTE);
      await hook.result.current.openFile(SECRET);
    });
    return hook;
  }

  it("saves unsaved typing in an encrypted note, then closes it; plain notes stay open", async () => {
    const hook = await openBoth();
    act(() => hook.result.current.updateContent(SECRET, "segreto e nuovo"));
    let closed: string[] = [];
    await act(async () => {
      closed = await hook.result.current.sealTabs(new Set([SECRET]));
    });
    expect(writeFile).toHaveBeenCalledWith("/v", SECRET, "segreto e nuovo");
    expect(closed).toEqual([SECRET]);
    expect(hook.result.current.tabs.map((t) => t.path)).toEqual([NOTE]);
    expect(hook.result.current.activePath).toBe(NOTE);
  });

  it("keeps a note open when its save fails, so nothing typed is lost", async () => {
    const hook = await openBoth();
    act(() => hook.result.current.updateContent(SECRET, "non perdermi"));
    vi.mocked(writeFile).mockRejectedValueOnce(new Error("disco pieno"));
    let closed: string[] = [];
    await act(async () => {
      closed = await hook.result.current.sealTabs(new Set([SECRET]));
    });
    expect(closed).toEqual([]);
    expect(hook.result.current.tabs.find((t) => t.path === SECRET)?.content).toBe("non perdermi");
  });

  it("keeps an edited recovered note open: it is never saved on its own", async () => {
    const hook = await openBoth();
    act(() => {
      hook.result.current.setTabs((ts) => ts.map((t) => (t.path === SECRET ? { ...t, recovered: true } : t)));
      hook.result.current.updateContent(SECRET, "riparato a mano");
    });
    let closed: string[] = ["x"];
    await act(async () => {
      closed = await hook.result.current.sealTabs(new Set([SECRET]));
    });
    expect(closed).toEqual([]);
    expect(writeFile).not.toHaveBeenCalled();
    expect(hook.result.current.tabs.find((t) => t.path === SECRET)?.content).toBe("riparato a mano");
  });

  it("with no encrypted note open, nothing is written or closed", async () => {
    const hook = await openBoth();
    let closed: string[] = ["x"];
    await act(async () => {
      closed = await hook.result.current.sealTabs(new Set());
    });
    expect(closed).toEqual([]);
    expect(writeFile).not.toHaveBeenCalled();
    expect(hook.result.current.tabs).toHaveLength(2);
  });
});

describe("scheda lasciata o chiusa prima dell'autosalvataggio", () => {
  const OTHER = "/v/Altra.md";
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(writeFile).mockReset();
    vi.mocked(readFile).mockReset();
    vi.mocked(readFile).mockResolvedValue("uno");
  });

  async function twoNotes() {
    const hook = renderHook(() => useTabs("/v", opts));
    await act(async () => {
      await hook.result.current.openFile(NOTE);
      await hook.result.current.openFile(OTHER);
      hook.result.current.setActivePath(NOTE);
    });
    return hook;
  }

  it("saves a note edited just before switching to another tab", async () => {
    const { result } = await twoNotes();
    vi.useFakeTimers();
    try {
      act(() => result.current.updateContent(NOTE, "uno due"));
      act(() => result.current.setActivePath(OTHER));
      act(() => vi.advanceTimersByTime(2000));
      await act(async () => {});
      expect(writeFile).toHaveBeenCalledWith("/v", NOTE, "uno due");
    } finally {
      vi.useRealTimers();
    }
  });

  it("saves a note edited just before its tab is closed", async () => {
    const { result } = await twoNotes();
    act(() => result.current.updateContent(NOTE, "uno due"));
    await act(async () => result.current.closeTab(NOTE));
    expect(writeFile).toHaveBeenCalledWith("/v", NOTE, "uno due");
  });

  it("keeps the tab open when that save fails", async () => {
    const { result } = await twoNotes();
    act(() => result.current.updateContent(NOTE, "uno due"));
    vi.mocked(writeFile).mockRejectedValueOnce("disco pieno");
    await act(async () => result.current.closeTab(NOTE));
    expect(result.current.tabs.map((t) => t.path)).toContain(NOTE);
    expect(localStorage.getItem(draftKey(NOTE))).toBe("uno due");
  });

  // A read-only file would otherwise keep its edited tab open for good.
  async function lockedTab(askConfirm: () => Promise<boolean>) {
    const hook = renderHook(() => useTabs("/v", { ...opts, askConfirm } as typeof opts));
    await act(async () => {
      await hook.result.current.openFile(NOTE);
    });
    act(() => hook.result.current.updateContent(NOTE, "uno due"));
    vi.mocked(writeFile).mockRejectedValue("il file è in sola lettura");
    return hook.result;
  }

  it("closes a tab that cannot be saved once the loss is confirmed", async () => {
    const askConfirm = vi.fn(async () => true);
    const result = await lockedTab(askConfirm);
    await act(async () => void (await result.current.closeTab(NOTE)));
    expect(askConfirm).toHaveBeenCalledWith(
      "Chiudere senza salvare?",
      expect.stringContaining("andranno perse"),
      { destructive: true }
    );
    expect(result.current.tabs).toEqual([]);
    expect(localStorage.getItem(draftKey(NOTE))).toBeNull();
  });

  it("asks once when the close is clicked twice, and keeps the tab on no", async () => {
    let answer: (ok: boolean) => void = () => {};
    const askConfirm = vi.fn(() => new Promise<boolean>((r) => (answer = r)));
    const result = await lockedTab(askConfirm);
    await act(async () => {
      const first = result.current.closeTab(NOTE);
      const second = result.current.closeTab(NOTE);
      expect(await second).toBe(false);
      answer(false);
      expect(await first).toBe(false);
    });
    expect(askConfirm).toHaveBeenCalledTimes(1);
    expect(result.current.tabs.map((t) => t.path)).toEqual([NOTE]);
  });

  it("says whether the tab closed", async () => {
    const { result } = await twoNotes();
    act(() => result.current.updateContent(NOTE, "uno due"));
    vi.mocked(writeFile).mockRejectedValueOnce("disco pieno");
    let closed: boolean | undefined;
    await act(async () => {
      closed = await result.current.closeTab(NOTE);
    });
    expect(closed).toBe(false);
    await act(async () => {
      closed = await result.current.closeTab(NOTE);
    });
    expect(closed).toBe(true);
  });

  it("closes a saved tab without writing", async () => {
    const { result } = await twoNotes();
    await act(async () => result.current.closeTab(NOTE));
    expect(writeFile).not.toHaveBeenCalled();
    expect(result.current.tabs.map((t) => t.path)).toEqual([OTHER]);
  });
});

describe("saveAll, prima di uscire dall'app", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(writeFile).mockReset();
    vi.mocked(readFile).mockReset();
    vi.mocked(readFile).mockResolvedValue("uno");
  });

  // Leaving a vault counts what is still unsaved after this: a written tab must
  // not be counted, the one whose write failed must.
  it("marks the written tabs saved and returns how many are still unsaved", async () => {
    const { result } = renderHook(() => useTabs("/v", opts));
    await act(async () => {
      await result.current.openFile(NOTE);
      await result.current.openFile("/v/Altra.md");
    });
    act(() => result.current.updateContent(NOTE, "uno A"));
    act(() => result.current.updateContent("/v/Altra.md", "uno B"));
    vi.mocked(writeFile).mockRejectedValueOnce("disco pieno");
    let left: unknown;
    await act(async () => {
      left = await result.current.saveAll();
    });
    expect(left).toBe(1);
    expect(result.current.tabs.map((t) => [t.path, t.dirty])).toEqual([
      [NOTE, true],
      ["/v/Altra.md", false],
    ]);
  });
});

describe("testo che rischia di sparire", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(writeFile).mockReset();
    vi.mocked(readFile).mockReset();
    vi.mocked(readFile).mockResolvedValue("uno");
  });

  /** A damaged encrypted note, opened through recovery, then edited. */
  async function editedRecovered(askConfirm: () => Promise<boolean>) {
    const api = await import("../lib/api");
    vi.mocked(readFile).mockRejectedValue("danneggiata");
    vi.mocked(api.cryptoNoteEncrypted).mockResolvedValueOnce(true);
    vi.mocked(api.cryptoStatus).mockResolvedValueOnce({ unlocked: true } as never);
    vi.mocked(api.cryptoRecoverNote).mockResolvedValueOnce("pezzi");
    const options = { ...opts, askConfirm, onCorrupted: async () => true };
    const hook = renderHook(() => useTabs("/v", options));
    await act(async () => {
      await hook.result.current.openFile(NOTE);
    });
    act(() => hook.result.current.updateContent(NOTE, "pezzi corretti"));
    return hook.result;
  }

  it("asks before closing an edited recovered note, without writing it", async () => {
    const askConfirm = vi.fn(async () => false);
    const result = await editedRecovered(askConfirm);
    await act(async () => void (await result.current.closeTab(NOTE)));
    expect(askConfirm).toHaveBeenCalledTimes(1);
    expect(writeFile).not.toHaveBeenCalled();
    expect(result.current.tabs).toHaveLength(1);
  });

  it("after an explicit save a recovered note is an ordinary one again", async () => {
    const result = await editedRecovered(async () => false);
    await act(async () => void (await result.current.saveTab(NOTE)));
    expect(result.current.tabs[0].recovered).toBe(false);
  });

  it("writes what was typed while the close was saving", async () => {
    const { result } = await openNote();
    act(() => result.current.updateContent(NOTE, "uno due"));
    const finish = pendingWrite();
    let closing!: Promise<boolean>;
    act(() => void (closing = result.current.closeTab(NOTE)));
    act(() => result.current.updateContent(NOTE, "uno due tre"));
    await finish();
    await act(async () => void (await closing));
    expect(vi.mocked(writeFile).mock.calls.at(-1)).toEqual(["/v", NOTE, "uno due tre"]);
    expect(result.current.tabs).toEqual([]);
  });

  it("keeps what was typed while the disk was being read again", async () => {
    const { result } = await openNote();
    let answer!: (text: string) => void;
    vi.mocked(readFile).mockImplementationOnce(() => new Promise<string>((r) => (answer = r)));
    let outcome!: Promise<string>;
    act(() => void (outcome = result.current.reloadFromDisk(NOTE)));
    act(() => result.current.updateContent(NOTE, "uno e il mio testo"));
    await act(async () => answer("cambiato da fuori"));
    expect(await outcome).toBe("dirty");
    expect(result.current.tabs[0].content).toBe("uno e il mio testo");
  });

  it("locking keeps a note typed into while it was being saved", async () => {
    const { result } = await openNote();
    act(() => result.current.updateContent(NOTE, "uno due"));
    const finish = pendingWrite();
    let sealing!: Promise<string[]>;
    act(() => void (sealing = result.current.sealTabs(new Set([NOTE]))));
    act(() => result.current.updateContent(NOTE, "uno due tre"));
    await finish();
    await act(async () => void (await sealing));
    expect(result.current.tabs.map((t) => t.content)).toEqual(["uno due tre"]);
  });
});

describe("chiusura confermata di una nota recuperata", () => {
  it("closes it without writing", async () => {
    const api = await import("../lib/api");
    localStorage.clear();
    vi.mocked(writeFile).mockReset();
    vi.mocked(readFile).mockReset();
    vi.mocked(readFile).mockRejectedValue("danneggiata");
    vi.mocked(api.cryptoNoteEncrypted).mockResolvedValueOnce(true);
    vi.mocked(api.cryptoStatus).mockResolvedValueOnce({ unlocked: true } as never);
    vi.mocked(api.cryptoRecoverNote).mockResolvedValueOnce("pezzi");
    const options = { ...opts, askConfirm: async () => true, onCorrupted: async () => true };
    const { result } = renderHook(() => useTabs("/v", options));
    await act(async () => void (await result.current.openFile(NOTE)));
    act(() => result.current.updateContent(NOTE, "pezzi corretti"));
    await act(async () => void (await result.current.closeTab(NOTE)));
    expect(result.current.tabs).toEqual([]);
    expect(writeFile).not.toHaveBeenCalled();
  });
});

describe("testo scritto mentre saveAll salva", () => {
  it("is counted as still unsaved", async () => {
    localStorage.clear();
    vi.mocked(writeFile).mockReset();
    vi.mocked(readFile).mockReset();
    vi.mocked(readFile).mockResolvedValue("uno");
    const { result } = await openNote();
    act(() => result.current.updateContent(NOTE, "uno due"));
    const finish = pendingWrite();
    let left!: Promise<number>;
    act(() => void (left = result.current.saveAll()));
    act(() => result.current.updateContent(NOTE, "uno due tre"));
    await finish();
    expect(await left).toBe(1);
  });
});

describe("saveAll di una sola cartella", () => {
  it("writes only the notes at or under the path", async () => {
    localStorage.clear();
    vi.mocked(writeFile).mockReset();
    vi.mocked(readFile).mockReset();
    vi.mocked(readFile).mockResolvedValue("uno");
    const paths = ["/v/D/a.md", "/v/Da.md"];
    const { result } = renderHook(() => useTabs("/v", opts));
    for (const p of paths) await act(async () => void (await result.current.openFile(p)));
    for (const p of paths) act(() => result.current.updateContent(p, "due"));
    const saveAll = result.current.saveAll as (under?: string) => Promise<number>;
    let left: unknown;
    await act(async () => void (left = await saveAll("/v/D")));
    expect(left).toBe(0);
    expect(vi.mocked(writeFile).mock.calls.map((c) => c[1])).toEqual(["/v/D/a.md"]);
  });
});

describe("modifica esterna in attesa di risposta", () => {
  it("is not overwritten by the autosave until the user answers", async () => {
    localStorage.clear();
    vi.mocked(writeFile).mockReset();
    vi.mocked(readFile).mockReset();
    vi.mocked(readFile).mockResolvedValue("uno");
    const { result } = await openNote();
    vi.useFakeTimers();
    try {
      act(() => result.current.updateContent(NOTE, "uno mio"));
      vi.mocked(readFile).mockResolvedValue("da fuori");
      await act(async () => void (await result.current.reloadFromDisk(NOTE)));
      await act(async () => void vi.advanceTimersByTime(5000));
      expect(writeFile).not.toHaveBeenCalled();
      const { releaseDisk } = result.current as unknown as { releaseDisk: (p: string) => void };
      act(() => releaseDisk(NOTE));
      await act(async () => void vi.advanceTimersByTime(2000));
      expect(writeFile).toHaveBeenCalledWith("/v", NOTE, "uno mio");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("nota in attesa di risposta, quando si esce o si chiude", () => {
  async function heldNote() {
    localStorage.clear();
    vi.mocked(writeFile).mockReset();
    vi.mocked(readFile).mockReset();
    vi.mocked(readFile).mockResolvedValue("uno");
    const askConfirm = vi.fn(async () => false);
    const hook = renderHook(() => useTabs("/v", { ...opts, askConfirm }));
    await act(async () => void (await hook.result.current.openFile(NOTE)));
    act(() => hook.result.current.updateContent(NOTE, "uno mio"));
    vi.mocked(readFile).mockResolvedValue("da fuori");
    await act(async () => void (await hook.result.current.reloadFromDisk(NOTE)));
    return { ...hook, askConfirm };
  }

  it("saveAll leaves it alone and counts it as unsaved", async () => {
    const { result } = await heldNote();
    let left = 0;
    await act(async () => void (left = await result.current.saveAll()));
    expect(writeFile).not.toHaveBeenCalled();
    expect(left).toBe(1);
  });

  it("closing it asks first and never writes it", async () => {
    const { result, askConfirm } = await heldNote();
    await act(async () => void (await result.current.closeTab(NOTE)));
    expect(askConfirm).toHaveBeenCalled();
    expect(writeFile).not.toHaveBeenCalled();
    expect(result.current.tabs).toHaveLength(1);
  });
});

describe("modifica esterna non ancora segnalata", () => {
  async function editedOutside() {
    localStorage.clear();
    vi.mocked(writeFile).mockReset();
    vi.mocked(readFile).mockReset();
    vi.mocked(readFile).mockResolvedValue("uno");
    const hook = await openNote();
    act(() => hook.result.current.updateContent(NOTE, "uno mio"));
    vi.mocked(readFile).mockResolvedValue("da fuori");
    return hook;
  }

  it("saveTab does not write over it", async () => {
    const { result } = await editedOutside();
    let ok: unknown;
    await act(async () => void (ok = await result.current.saveTab(NOTE)));
    expect(writeFile).not.toHaveBeenCalled();
    expect(ok).toBe(false);
  });

  it("saveAll does not write over it and counts it", async () => {
    const { result } = await editedOutside();
    let left = 0;
    await act(async () => void (left = await result.current.saveAll()));
    expect(writeFile).not.toHaveBeenCalled();
    expect(left).toBe(1);
  });

  it("closing the tab does not write over it", async () => {
    const { result } = await editedOutside();
    await act(async () => void (await result.current.closeTab(NOTE)));
    expect(writeFile).not.toHaveBeenCalled();
    expect(result.current.tabs).toHaveLength(1);
  });

  it("keeping my text lets the next save through", async () => {
    const { result } = await editedOutside();
    await act(async () => void (await result.current.reloadFromDisk(NOTE)));
    act(() => result.current.releaseDisk(NOTE));
    await act(async () => void (await result.current.saveTab(NOTE)));
    expect(writeFile).toHaveBeenCalledWith("/v", NOTE, "uno mio");
  });
});

it("says why a note changed by another program was not saved", async () => {
  localStorage.clear();
  vi.mocked(readFile).mockReset();
  vi.mocked(readFile).mockResolvedValue("uno");
  const notify = vi.fn();
  const { result } = renderHook(() => useTabs("/v", { ...opts, notify }));
  await act(async () => void (await result.current.openFile(NOTE)));
  act(() => result.current.updateContent(NOTE, "uno mio"));
  vi.mocked(readFile).mockResolvedValue("da fuori");
  await act(async () => void (await result.current.saveTab(NOTE)));
  expect(notify).toHaveBeenCalledWith(expect.stringContaining("altro programma"));
});

it("a restored draft can still be saved", async () => {
  localStorage.clear();
  localStorage.setItem("foxnote.draft." + NOTE, "bozza");
  vi.mocked(writeFile).mockReset();
  vi.mocked(readFile).mockReset();
  vi.mocked(readFile).mockResolvedValue("uno");
  const { result } = renderHook(() => useTabs("/v", { ...opts, onDraftFound: async () => true }));
  await act(async () => void (await result.current.openFile(NOTE)));
  await act(async () => void (await result.current.saveTab(NOTE)));
  expect(writeFile).toHaveBeenCalled();
});

it.fails("counts a blocked save, so the question can be asked", async () => {
  localStorage.clear();
  vi.mocked(readFile).mockReset();
  vi.mocked(readFile).mockResolvedValue("uno");
  const { result } = await openNote();
  act(() => result.current.updateContent(NOTE, "uno mio"));
  vi.mocked(readFile).mockResolvedValue("da fuori");
  await act(async () => void (await result.current.saveTab(NOTE)));
  expect((result.current as unknown as { blockedSaves: number }).blockedSaves).toBe(1);
});
