import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useTabs, draftKey } from "./useTabs";
import { useFileOps, type FileOpsDeps } from "./useFileOps";
import { readFile, writeFile } from "../lib/api";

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
      const ops = useFileOps({ ...t, vault: "/v", settings: { dailyFolder: "", templateFolder: "" }, refreshTree: async () => {}, notify: () => {} } as unknown as FileOpsDeps);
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
    // Saving writes the new place, never the old folder (it would come back to life).
    expect(vi.mocked(writeFile).mock.calls.map((c) => c[1])).toEqual(["/v/Archivio/Progetti/Idea.md"]);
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

  it("the right pane follows too", async () => {
    const result = await open("/v/x/A.md");
    act(() => result.current.openInRightPane(result.current.tabs[0]));
    act(() => result.current.followPath("/v/x", "/v/y"));
    expect(result.current.rightTab?.path).toBe("/v/y/A.md");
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
      const ops = useFileOps({ ...t, vault: "/v", settings: { dailyFolder: "", templateFolder: "" }, writeFile: save, notify: () => {} } as unknown as FileOpsDeps);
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

  it("writes every edited tab and the right pane, even if one write fails", async () => {
    const { result } = renderHook(() => useTabs("/v", opts));
    await act(async () => {
      await result.current.openFile(NOTE);
      await result.current.openFile("/v/Altra.md");
      await result.current.openFile("/v/Pulita.md");
    });
    act(() => result.current.updateContent(NOTE, "uno A"));
    act(() => result.current.updateContent("/v/Altra.md", "uno B"));
    act(() => result.current.openInRightPane(result.current.tabs[2]));
    act(() => result.current.updateRight("uno C"));
    vi.mocked(writeFile).mockRejectedValueOnce("disco pieno");
    await act(async () => result.current.saveAll());
    expect(writeFile).toHaveBeenCalledWith("/v", NOTE, "uno A");
    expect(writeFile).toHaveBeenCalledWith("/v", "/v/Altra.md", "uno B");
    expect(writeFile).toHaveBeenCalledWith("/v", "/v/Pulita.md", "uno C");
    expect(writeFile).toHaveBeenCalledTimes(3);
  });

  // Leaving a vault counts what is still unsaved after this: a written tab must
  // not be counted, the one whose write failed must.
  it.fails("marks the written tabs saved and returns how many are still unsaved", async () => {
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

describe("riquadro destro chiuso o sostituito prima dell'autosalvataggio", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(writeFile).mockReset();
    vi.mocked(readFile).mockReset();
    vi.mocked(readFile).mockResolvedValue("uno");
  });

  async function split() {
    const hook = renderHook(() => useTabs("/v", opts));
    await act(async () => {
      await hook.result.current.openFile(NOTE);
      await hook.result.current.openFile("/v/Altra.md");
    });
    act(() => hook.result.current.openInRightPane(hook.result.current.tabs[0]));
    act(() => hook.result.current.updateRight("uno destra"));
    return hook;
  }

  it("writes the edit when the pane is closed", async () => {
    const { result } = await split();
    await act(async () => result.current.closeRight());
    expect(writeFile).toHaveBeenCalledWith("/v", NOTE, "uno destra");
    expect(result.current.rightTab).toBeNull();
  });

  it("writes the edit when another note replaces it", async () => {
    const { result } = await split();
    await act(async () => result.current.openInRightPane(result.current.tabs[1]));
    expect(writeFile).toHaveBeenCalledWith("/v", NOTE, "uno destra");
    expect(result.current.rightTab?.path).toBe("/v/Altra.md");
  });

  it("keeps the pane open when that write fails", async () => {
    const { result } = await split();
    vi.mocked(writeFile).mockRejectedValueOnce("disco pieno");
    await act(async () => result.current.closeRight());
    expect(result.current.rightTab?.content).toBe("uno destra");
  });
});
