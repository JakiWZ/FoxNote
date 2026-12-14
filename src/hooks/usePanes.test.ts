import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useState } from "react";
import { usePanes } from "./usePanes";
import type { Tab } from "./useTabs";

const tab = (path: string): Tab => ({
  path,
  name: path.split("/").pop()!.replace(/\.md$/, ""),
  content: "",
  dirty: false,
});

function setup(paths: string[], active: string | null) {
  const openFile = vi.fn(async (p: string) => {
    void p;
    return "note";
  });
  const closeTab = vi.fn(async (p: string) => void p);
  const hook = renderHook(() => {
    const [tabs, setTabs] = useState(paths.map(tab));
    const [activePath, setActivePath] = useState(active);
    const panes = usePanes({ tabs, setTabs, activePath, setActivePath, openFile, closeTab });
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
});
