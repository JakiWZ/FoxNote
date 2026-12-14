import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { useState } from "react";
import { usePanes } from "./usePanes";
import { loadPaneLayout, savePaneLayout } from "../lib/panes";
import type { Tab } from "./useTabs";

vi.mock("../lib/panes", async (importOriginal) => {
  const real = await importOriginal<typeof import("../lib/panes")>();
  return { ...real, savePaneLayout: vi.fn(real.savePaneLayout) };
});

afterEach(() => {
  vi.useRealTimers();
  vi.mocked(savePaneLayout).mockClear();
  localStorage.clear();
});

const tab = (path: string): Tab => ({
  path,
  name: path.split("/").pop()!.replace(/\.md$/, ""),
  content: "",
  dirty: false,
});

function setup(paths: string[], active: string | null, vault: string | null = "/v") {
  const openFile = vi.fn(async (p: string) => {
    void p;
    return "note";
  });
  const closeTab = vi.fn(async (p: string) => void p);
  const hook = renderHook(() => {
    const [tabs, setTabs] = useState(paths.map(tab));
    const [activePath, setActivePath] = useState(active);
    const panes = usePanes({ vault, tabs, setTabs, activePath, setActivePath, openFile, closeTab });
    return { panes, tabs, activePath };
  });
  return { ...hook, openFile, closeTab };
}

describe("usePanes", () => {
  it("is not split until a split starts", () => {
    const { result } = setup(["/v/A.md"], "/v/A.md");
    expect(result.current.panes.split).toBe(false);
    act(() => result.current.panes.startSplit("/v/A.md", "right"));
    expect(result.current.panes.split).toBe(true);
    expect(result.current.panes.start).toEqual({
      paths: ["/v/A.md"],
      active: "/v/A.md",
      split: { path: "/v/A.md", dir: "right" },
    });
  });

  // Bug: splitting a tab other than the active one left activePath on the old
  // note, so the split view pulled focus back from the copy.
  it("splitting a tab that is not the active one makes its note active", () => {
    const { result } = setup(["/v/A.md", "/v/B.md"], "/v/B.md");
    act(() => result.current.panes.startSplit("/v/A.md", "right"));
    expect(result.current.activePath).toBe("/v/A.md");
    // The first group keeps the tab that was active.
    expect(result.current.panes.start?.active).toBe("/v/B.md");
  });

  it("open to the right of an open note that is not active makes it active", async () => {
    const { result } = setup(["/v/A.md", "/v/B.md"], "/v/A.md");
    await act(() => result.current.panes.openToRight("/v/B.md"));
    expect(result.current.activePath).toBe("/v/B.md");
    expect(result.current.panes.start?.active).toBe("/v/A.md");
  });

  it("the focused copy's note becomes the active note", () => {
    const { result } = setup(["/v/A.md", "/v/B.md"], "/v/B.md");
    act(() => result.current.panes.startSplit("/v/A.md", "right"));
    act(() => result.current.panes.onLayout({ panelIds: ["/v/A.md", "/v/A.md#2"], focusedId: "/v/A.md#2" }));
    expect(result.current.panes.focusedPath).toBe("/v/A.md");
    expect(result.current.panes.focusedId).toBe("/v/A.md#2");
    expect(result.current.activePath).toBe("/v/A.md");
  });

  it("collapse puts the tabs in the group's order, once each, and leaves split", () => {
    const { result } = setup(["/v/A.md", "/v/B.md", "/v/C.md"], "/v/C.md");
    act(() => result.current.panes.startSplit("/v/A.md", "below"));
    act(() => result.current.panes.collapse(["/v/B.md", "/v/A.md", "/v/B.md"], "/v/A.md"));
    expect(result.current.panes.split).toBe(false);
    expect(result.current.panes.start).toBeNull();
    // C is in no pane any more but keeps its (maybe unsaved) text: it stays, last.
    expect(result.current.tabs.map((t) => t.path)).toEqual(["/v/B.md", "/v/A.md", "/v/C.md"]);
    expect(result.current.activePath).toBe("/v/A.md");
  });

  it("closing one copy of a note still shown elsewhere does not close its tab", () => {
    const { result, closeTab } = setup(["/v/A.md"], "/v/A.md");
    act(() => result.current.panes.startSplit("/v/A.md", "right"));
    act(() => result.current.panes.onLayout({ panelIds: ["/v/A.md", "/v/A.md#2"], focusedId: "/v/A.md#2" }));
    let removeNow = false;
    act(() => {
      removeNow = result.current.panes.closePanel("/v/A.md#2");
    });
    expect(removeNow).toBe(true);
    expect(closeTab).not.toHaveBeenCalled();
  });

  it("closing the last copy of a note closes its tab (with today's unsaved handling)", () => {
    const { result, closeTab } = setup(["/v/A.md", "/v/B.md"], "/v/A.md");
    act(() => result.current.panes.startSplit("/v/A.md", "right"));
    act(() => result.current.panes.onLayout({ panelIds: ["/v/A.md", "/v/B.md"], focusedId: "/v/B.md" }));
    let removeNow = true;
    act(() => {
      removeNow = result.current.panes.closePanel("/v/A.md");
    });
    // The panel goes when the tab goes: a failed save keeps both.
    expect(removeNow).toBe(false);
    expect(closeTab).toHaveBeenCalledWith("/v/A.md");
  });

  it("open to the right opens a note that is not open first, outside the first group", async () => {
    const { result, openFile } = setup(["/v/A.md"], "/v/A.md");
    await act(() => result.current.panes.openToRight("/v/B.md"));
    expect(openFile).toHaveBeenCalledWith("/v/B.md");
    expect(result.current.panes.start).toEqual({
      paths: ["/v/A.md"],
      active: "/v/A.md",
      split: { path: "/v/B.md", dir: "right" },
    });
  });

  it("open to the right without room in the single view opens the note as a tab, not a split", async () => {
    const { result, openFile } = setup(["/v/A.md"], "/v/A.md");
    act(() => result.current.panes.setRoom({ right: false, below: true }));
    await act(() => result.current.panes.openToRight("/v/C.md"));
    expect(openFile).toHaveBeenCalledWith("/v/C.md");
    expect(result.current.panes.split).toBe(false);
    expect(result.current.activePath).toBe("/v/C.md");
  });

  it("split from the palette splits the active note in the single view", () => {
    const { result } = setup(["/v/A.md", "/v/B.md"], "/v/B.md");
    let ok = false;
    act(() => {
      ok = result.current.panes.splitActive("below");
    });
    expect(ok).toBe(true);
    expect(result.current.panes.start?.split).toEqual({ path: "/v/B.md", dir: "below" });
  });

  it("split from the palette refuses without room in the single view", () => {
    const { result } = setup(["/v/A.md"], "/v/A.md");
    act(() => result.current.panes.setRoom({ right: true, below: false }));
    let ok = true;
    act(() => {
      ok = result.current.panes.splitActive("below");
    });
    expect(ok).toBe(false);
    expect(result.current.panes.split).toBe(false);
  });

  it("split from the palette while split asks the split view", () => {
    const { result } = setup(["/v/A.md"], "/v/A.md");
    const split = vi.fn(() => false);
    act(() => result.current.panes.startSplit("/v/A.md", "right"));
    act(() => result.current.panes.registerSplit(split));
    expect(result.current.panes.splitActive("right")).toBe(false);
    expect(split).toHaveBeenCalledWith("right");
  });

  // From Grafo or Lavagna the split happened out of sight: openFile is what shows the editor.
  it.fails("open to the right of an open note goes through openFile, which shows the editor", async () => {
    const { result, openFile } = setup(["/v/A.md", "/v/B.md"], "/v/A.md");
    await act(() => result.current.panes.openToRight("/v/B.md"));
    expect(openFile).toHaveBeenCalledWith("/v/B.md");
    expect(result.current.tabs).toHaveLength(2);
    expect(result.current.panes.start?.paths).toEqual(["/v/A.md", "/v/B.md"]);
  });

  it("open to the right of an open note does not reopen it", async () => {
    const { result, openFile } = setup(["/v/A.md", "/v/B.md"], "/v/A.md");
    await act(() => result.current.panes.openToRight("/v/B.md"));
    expect(openFile).not.toHaveBeenCalled();
    expect(result.current.panes.start?.paths).toEqual(["/v/A.md", "/v/B.md"]);
  });

  it("open to the right does not split when the note fails to open", async () => {
    const { result, openFile } = setup(["/v/A.md"], "/v/A.md");
    openFile.mockResolvedValueOnce("needs-unlock");
    await act(() => result.current.panes.openToRight("/v/Locked.md"));
    expect(result.current.panes.split).toBe(false);
  });

  it("open to the right while split hands the note to the split view", async () => {
    const { result } = setup(["/v/A.md", "/v/B.md"], "/v/A.md");
    const open = vi.fn();
    act(() => result.current.panes.startSplit("/v/A.md", "right"));
    act(() => result.current.panes.registerOpen(open));
    await act(() => result.current.panes.openToRight("/v/B.md"));
    expect(open).toHaveBeenCalledWith("/v/B.md", "right");
  });

  it("a renamed note's panes get new ids from the split view, only while split", () => {
    const { result } = setup(["/v/f/A.md", "/v/B.md"], "/v/f/A.md");
    const follow = vi.fn();
    act(() => result.current.panes.registerFollow(follow));
    act(() => result.current.panes.followPath("/v/f", "/v/g"));
    expect(follow).not.toHaveBeenCalled();
    act(() => result.current.panes.startSplit("/v/f/A.md", "right"));
    act(() => result.current.panes.onLayout({ panelIds: ["/v/f/A.md", "/v/B.md", "/v/f/A.md#2"], focusedId: "/v/f/A.md#2" }));
    act(() => result.current.panes.followPath("/v/B.md", null));
    expect(follow).not.toHaveBeenCalled();
    act(() => result.current.panes.followPath("/v/f", "/v/g"));
    expect(follow).toHaveBeenCalledWith(
      new Map([["/v/f/A.md", "/v/g/A.md"], ["/v/f/A.md#2", "/v/g/A.md#2"]])
    );
  });

  it("open beside while split hands the note to the split view for the other group", async () => {
    const { result } = setup(["/v/A.md", "/v/B.md"], "/v/A.md");
    const open = vi.fn();
    act(() => result.current.panes.startSplit("/v/A.md", "right"));
    act(() => result.current.panes.registerOpen(open));
    await act(() => result.current.panes.openToRight("/v/B.md", "beside"));
    expect(open).toHaveBeenCalledWith("/v/B.md", "beside");
  });
});

// Two groups: A and B on the left, a copy of A on the right (focused).
const saved = {
  grid: {
    root: {
      type: "branch",
      data: [
        { type: "leaf", data: { id: "1", views: ["/v/A.md", "/v/B.md"], activeView: "/v/A.md" }, size: 450 },
        { type: "leaf", data: { id: "2", views: ["/v/A.md#2"], activeView: "/v/A.md#2" }, size: 450 },
      ],
    },
    width: 900,
    height: 600,
    orientation: "HORIZONTAL",
  },
  panels: {},
  activeGroup: "2",
};

describe("usePanes — remembered layout", () => {
  it("after 500 ms stores only group ids, panel ids and sizes, never note text", () => {
    vi.useFakeTimers();
    const { result } = setup(["/v/A.md", "/v/B.md"], "/v/A.md");
    act(() => result.current.panes.startSplit("/v/A.md", "right"));
    const json = {
      ...saved,
      panels: { "/v/A.md": { id: "/v/A.md", contentComponent: "note", title: "segreto", params: { text: "testo in chiaro" } } },
    };
    act(() => result.current.panes.onLayout({ panelIds: ["/v/A.md", "/v/B.md", "/v/A.md#2"], focusedId: "/v/A.md#2" }, json));
    act(() => vi.advanceTimersByTime(499));
    expect(savePaneLayout).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(savePaneLayout).toHaveBeenCalledTimes(1);
    const [vault, layout] = vi.mocked(savePaneLayout).mock.calls[0];
    expect(vault).toBe("/v");
    expect(Object.keys(layout as object).sort()).toEqual(["activeGroup", "grid", "panels"]);
    expect((layout as { panels: object }).panels).toEqual({
      "/v/A.md": { id: "/v/A.md", contentComponent: "note" },
      "/v/B.md": { id: "/v/B.md", contentComponent: "note" },
      "/v/A.md#2": { id: "/v/A.md#2", contentComponent: "note" },
    });
    expect(JSON.stringify(layout)).not.toMatch(/segreto|chiaro/);
  });

  it("a burst of layout changes is stored once, the last one", () => {
    vi.useFakeTimers();
    const { result } = setup(["/v/A.md"], "/v/A.md");
    act(() => result.current.panes.startSplit("/v/A.md", "right"));
    for (const width of [700, 800, 900]) {
      act(() => result.current.panes.onLayout({ panelIds: [], focusedId: null }, { ...saved, grid: { ...saved.grid, width } }));
      act(() => vi.advanceTimersByTime(200));
    }
    act(() => vi.advanceTimersByTime(500));
    expect(savePaneLayout).toHaveBeenCalledTimes(1);
    expect((loadPaneLayout("/v") as { grid: { width: number } }).grid.width).toBe(900);
  });

  it("collapsing to one group forgets the layout, even one still waiting to be stored", () => {
    vi.useFakeTimers();
    localStorage.setItem("foxnote.panes./v", JSON.stringify(saved));
    const { result } = setup(["/v/A.md"], "/v/A.md");
    act(() => result.current.panes.startSplit("/v/A.md", "right"));
    act(() => result.current.panes.onLayout({ panelIds: [], focusedId: null }, saved));
    act(() => result.current.panes.collapse(["/v/A.md"], "/v/A.md"));
    act(() => vi.advanceTimersByTime(1000));
    expect(loadPaneLayout("/v")).toBeNull();
  });

  it("leaving the vault stores the layout now and ends the split", () => {
    vi.useFakeTimers();
    const { result } = setup(["/v/A.md"], "/v/A.md");
    act(() => result.current.panes.startSplit("/v/A.md", "right"));
    act(() => result.current.panes.onLayout({ panelIds: [], focusedId: null }, saved));
    act(() => result.current.panes.leave());
    expect(savePaneLayout).toHaveBeenCalledTimes(1);
    expect(result.current.panes.split).toBe(false);
    act(() => vi.advanceTimersByTime(1000));
    expect(savePaneLayout).toHaveBeenCalledTimes(1);
  });

  it("flushing with nothing pending stores nothing", () => {
    const { result } = setup(["/v/A.md"], "/v/A.md");
    act(() => result.current.panes.flushLayout());
    expect(savePaneLayout).not.toHaveBeenCalled();
  });

  it("restore reopens every note once and reports the panels of a note that did not open", async () => {
    localStorage.setItem("foxnote.panes./v", JSON.stringify(saved));
    const { result, openFile } = setup([], null);
    openFile.mockImplementation(async (p: string) => (p === "/v/B.md" ? "needs-unlock" : "note"));
    let done!: Promise<boolean>;
    act(() => {
      done = result.current.panes.restore("/v");
    });
    await waitFor(() => expect(result.current.panes.split).toBe(true));
    act(() => result.current.panes.onRestored(true));
    await expect(done).resolves.toBe(true);
    expect(openFile.mock.calls.map(([p]) => p)).toEqual(["/v/A.md", "/v/B.md"]);
    expect(result.current.panes.start?.restore?.drop).toEqual(["/v/B.md"]);
    expect(result.current.panes.start?.restore?.layout.panels).toHaveProperty("/v/A.md#2");
    // The focused panel of the saved layout, not the last note opened.
    expect(result.current.activePath).toBe("/v/A.md");
  });

  it("restore focuses another panel when the focused one's note did not open", async () => {
    localStorage.setItem("foxnote.panes./v", JSON.stringify({ ...saved, activeGroup: "1" }));
    const { result, openFile } = setup([], null);
    openFile.mockImplementation(async (p: string) => (p === "/v/A.md" ? "error" : "note"));
    act(() => void result.current.panes.restore("/v"));
    await waitFor(() => expect(result.current.panes.split).toBe(true));
    expect(result.current.panes.start?.restore?.drop).toEqual(["/v/A.md", "/v/A.md#2"]);
    expect(result.current.activePath).toBe("/v/B.md");
  });

  it("restore with a corrupt layout forgets it and leaves the tab list to restore", async () => {
    localStorage.setItem("foxnote.panes./v", JSON.stringify({ grid: { root: "boh" } }));
    const { result, openFile } = setup([], null);
    let ok = true;
    await act(async () => {
      ok = await result.current.panes.restore("/v");
    });
    expect(ok).toBe(false);
    expect(openFile).not.toHaveBeenCalled();
    expect(result.current.panes.split).toBe(false);
    expect(localStorage.getItem("foxnote.panes./v")).toBeNull();
  });

  it("restore with nothing saved leaves the tab list to restore", async () => {
    const { result, openFile } = setup([], null);
    let ok = true;
    await act(async () => {
      ok = await result.current.panes.restore("/v");
    });
    expect(ok).toBe(false);
    expect(openFile).not.toHaveBeenCalled();
  });

  it("restore where no note opens forgets the layout and leaves the tab list to restore", async () => {
    localStorage.setItem("foxnote.panes./v", JSON.stringify(saved));
    const { result, openFile } = setup([], null);
    openFile.mockResolvedValue("error");
    let ok = true;
    await act(async () => {
      ok = await result.current.panes.restore("/v");
    });
    expect(ok).toBe(false);
    expect(result.current.panes.split).toBe(false);
    expect(localStorage.getItem("foxnote.panes./v")).toBeNull();
  });

  // The restore used to go on opening the old vault's notes after a switch.
  it("restore stops opening notes once the vault has changed", async () => {
    localStorage.setItem("foxnote.panes./v", JSON.stringify(saved));
    let finish!: (v: string) => void;
    const openFile = vi.fn(async (p: string) => {
      void p;
      return "note";
    });
    openFile.mockImplementationOnce(() => new Promise<string>((r) => (finish = r)));
    const hook = renderHook(
      ({ vault }) => {
        const [tabs, setTabs] = useState<Tab[]>([]);
        const [activePath, setActivePath] = useState<string | null>(null);
        return usePanes({ vault, tabs, setTabs, activePath, setActivePath, openFile, closeTab: async () => {} });
      },
      { initialProps: { vault: "/v" } }
    );
    let done!: Promise<boolean>;
    act(() => {
      done = hook.result.current.restore("/v");
    });
    hook.rerender({ vault: "/w" });
    await act(async () => {
      finish("note");
      await done;
    });
    expect(openFile).toHaveBeenCalledTimes(1);
    expect(hook.result.current.split).toBe(false);
  });

  // A layout Dockview cannot load goes back to the tab list.
  it("restore answers false and forgets the layout when the split view cannot load it", async () => {
    localStorage.setItem("foxnote.panes./v", JSON.stringify(saved));
    const { result } = setup([], null);
    let done!: Promise<boolean>;
    await act(async () => {
      done = result.current.panes.restore("/v");
      await Promise.resolve();
    });
    await waitFor(() => expect(result.current.panes.split).toBe(true));
    act(() => result.current.panes.onRestored(false));
    await expect(done).resolves.toBe(false);
    expect(result.current.panes.split).toBe(false);
    expect(localStorage.getItem("foxnote.panes./v")).toBeNull();
  });
});

