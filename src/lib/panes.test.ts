import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MIN_PANE_H,
  MIN_PANE_W,
  canDrop,
  canSplit,
  cleanLayout,
  clearPaneLayout,
  followPanels,
  loadPaneLayout,
  panelId,
  pathOf,
  savePaneLayout,
  stillShown,
} from "./panes";

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("panelId", () => {
  it("uses the path itself when no panel shows it yet", () => {
    expect(panelId("/v/a.md", new Set())).toBe("/v/a.md");
  });

  it("adds #2 when the path is already taken", () => {
    expect(panelId("/v/a.md", new Set(["/v/a.md"]))).toBe("/v/a.md#2");
  });

  it("skips the numbers already taken for the same path", () => {
    const taken = new Set(["/v/a.md", "/v/a.md#2"]);
    expect(panelId("/v/a.md", taken)).toBe("/v/a.md#3");
  });
});

describe("pathOf", () => {
  it("returns a plain path unchanged", () => {
    expect(pathOf("/v/a.md")).toBe("/v/a.md");
  });

  it("strips a #<digits> copy suffix", () => {
    expect(pathOf("/v/a.md#2")).toBe("/v/a.md");
  });

  it("keeps a # that belongs to the file name", () => {
    expect(pathOf("/v/C#.md")).toBe("/v/C#.md");
    expect(pathOf("/v/C#.md#2")).toBe("/v/C#.md");
  });
});

describe("canSplit", () => {
  it("refuses a right split just under two minimum widths", () => {
    expect(canSplit("right", { width: 2 * MIN_PANE_W - 1, height: 400 })).toBe(false);
  });

  it("allows a right split at exactly two minimum widths", () => {
    expect(canSplit("right", { width: 2 * MIN_PANE_W, height: 400 })).toBe(true);
  });

  it("refuses a below split just under two minimum heights", () => {
    expect(canSplit("below", { width: 800, height: 2 * MIN_PANE_H - 1 })).toBe(false);
  });

  it("allows a below split at exactly two minimum heights", () => {
    expect(canSplit("below", { width: 800, height: 2 * MIN_PANE_H })).toBe(true);
  });
});

describe("stillShown", () => {
  it("is true when another panel shows the same note", () => {
    expect(stillShown("/v/a.md#2", ["/v/a.md", "/v/a.md#2"])).toBe(true);
    expect(stillShown("/v/a.md", ["/v/a.md", "/v/a.md#2"])).toBe(true);
  });

  it("is false when the closing panel is the only one for that note", () => {
    expect(stillShown("/v/a.md", ["/v/a.md", "/v/b.md"])).toBe(false);
  });

  it("does not confuse a note whose name starts the same way", () => {
    expect(stillShown("/v/a.md", ["/v/a.md.bak"])).toBe(false);
  });
});

describe("pane layout storage", () => {
  const layout = { panels: ["/v/a.md", "/v/a.md#2"], sizes: [0.5, 0.5] };

  it("returns null when nothing was saved for the vault", () => {
    expect(loadPaneLayout("/v")).toBeNull();
  });

  it("returns null for corrupted JSON", () => {
    localStorage.setItem("foxnote.panes./v", "{bad");
    expect(loadPaneLayout("/v")).toBeNull();
  });

  it("returns null for a non-object value", () => {
    localStorage.setItem("foxnote.panes./v", "42");
    expect(loadPaneLayout("/v")).toBeNull();
    localStorage.setItem("foxnote.panes./v", "null");
    expect(loadPaneLayout("/v")).toBeNull();
    localStorage.setItem("foxnote.panes./v", "[1,2]");
    expect(loadPaneLayout("/v")).toBeNull();
  });

  it("gives back what was saved", () => {
    savePaneLayout("/v", layout);
    expect(loadPaneLayout("/v")).toEqual(layout);
  });

  it("keeps each vault separate and clears only the chosen one", () => {
    savePaneLayout("/v1", layout);
    savePaneLayout("/v2", layout);
    clearPaneLayout("/v1");
    expect(loadPaneLayout("/v1")).toBeNull();
    expect(loadPaneLayout("/v2")).toEqual(layout);
  });

  it("does not throw when storage refuses the write", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota exceeded");
    });
    expect(() => savePaneLayout("/v", layout)).not.toThrow();
  });

  it("does not throw when storage refuses the read or the clear", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new Error("denied");
    });
    expect(loadPaneLayout("/v")).toBeNull();
    expect(() => clearPaneLayout("/v")).not.toThrow();
  });
});

// Bug: a renamed or moved note lost its pane in the split view (and a group
// left empty collapsed the split). The new ids keep each pane in place.

describe("followPanels", () => {
  it("gives every pane of a renamed note an id for the new path", () => {
    const ids = ["/v/A.md", "/v/B.md", "/v/A.md#2"];
    expect(followPanels(ids, "/v/A.md", "/v/C.md")).toEqual(
      new Map([["/v/A.md", "/v/C.md"], ["/v/A.md#2", "/v/C.md#2"]])
    );
  });

  it("moves the panes of every note inside a moved folder, not of look-alike names", () => {
    const ids = ["/v/f/A.md", "/v/f/sub/B.md", "/v/fx.md", "/v/f.md"];
    expect(followPanels(ids, "/v/f", "/v/g/f")).toEqual(
      new Map([["/v/f/A.md", "/v/g/f/A.md"], ["/v/f/sub/B.md", "/v/g/f/sub/B.md"]])
    );
  });

  it("leaves the panes alone when no pane shows the moved path", () => {
    expect(followPanels(["/v/B.md"], "/v/A.md", "/v/C.md")).toEqual(new Map());
    expect(followPanels([], "/v/A.md", "/v/C.md")).toEqual(new Map());
  });
});

// What Dockview's toJSON gives for two groups side by side, with the panel
// fields FoxNote must never store.
const dockJson = () => ({
  grid: {
    root: {
      type: "branch",
      data: [
        { type: "leaf", data: { id: "1", views: ["/v/A.md", "/v/B.md"], activeView: "/v/B.md" }, size: 400 },
        { type: "leaf", data: { id: "2", views: ["/v/A.md#2"], activeView: "/v/A.md#2", hideHeader: false }, size: 500 },
      ],
      size: 600,
    },
    width: 900,
    height: 600,
    orientation: "HORIZONTAL",
  },
  panels: {
    "/v/A.md": { id: "/v/A.md", contentComponent: "note", title: "segreto", params: { text: "testo in chiaro" } },
    "/v/B.md": { id: "/v/B.md", contentComponent: "note", renderer: "always" },
    "/v/A.md#2": { id: "/v/A.md#2", contentComponent: "note", pinned: true },
  },
  activeGroup: "2",
  floatingGroups: [],
});

describe("cleanLayout", () => {
  it("keeps only group ids, panel ids and sizes", () => {
    const clean = cleanLayout(dockJson());
    expect(clean?.ids).toEqual(["/v/A.md", "/v/B.md", "/v/A.md#2"]);
    expect(clean?.active).toBe("/v/A.md#2");
    expect(clean?.layout.panels["/v/A.md"]).toEqual({ id: "/v/A.md", contentComponent: "note" });
    expect(clean?.layout.grid.root.data[1]).toEqual({
      type: "leaf",
      data: { id: "2", views: ["/v/A.md#2"], activeView: "/v/A.md#2" },
      size: 500,
    });
    expect(JSON.stringify(clean?.layout)).not.toMatch(/segreto|chiaro|renderer|pinned|floating/);
  });

  it("reads back what it gives", () => {
    const once = cleanLayout(dockJson())!.layout;
    expect(cleanLayout(JSON.parse(JSON.stringify(once)))?.layout).toEqual(JSON.parse(JSON.stringify(once)));
  });

  it.each([
    ["nothing", null],
    ["a string", "layout"],
    ["no grid", { panels: {} }],
    ["a leaf as root", { ...dockJson(), grid: { ...dockJson().grid, root: { type: "leaf", data: { id: "1", views: ["/v/A.md"] } } } }],
    ["no width", { ...dockJson(), grid: { ...dockJson().grid, width: "900" } }],
    ["a view that is not a string", { ...dockJson(), grid: { ...dockJson().grid, root: { type: "branch", data: [{ type: "leaf", data: { id: "1", views: [7] } }] } } }],
    ["an empty group", { ...dockJson(), grid: { ...dockJson().grid, root: { type: "branch", data: [{ type: "leaf", data: { id: "1", views: [] } }] } } }],
    ["no panels at all", { ...dockJson(), grid: { ...dockJson().grid, root: { type: "branch", data: [] } } }],
    ["the same panel twice", { ...dockJson(), grid: { ...dockJson().grid, root: { type: "branch", data: [{ type: "leaf", data: { id: "1", views: ["/v/A.md", "/v/A.md"] } }] } } }],
  ])("is null for %s", (_, raw) => {
    expect(cleanLayout(raw)).toBeNull();
  });

  it("falls back to the first panel of the group when its shown one is not in it", () => {
    const json = dockJson();
    json.grid.root.data[1].data.activeView = "/v/C.md";
    expect(cleanLayout(json)?.active).toBe("/v/A.md#2");
  });
});

describe("canDrop", () => {
  const wide = { width: 2 * MIN_PANE_W, height: 2 * MIN_PANE_H };
  const narrow = { width: 2 * MIN_PANE_W - 1, height: 2 * MIN_PANE_H - 1 };

  it("always allows a drop on the tab strip or the middle of a pane", () => {
    expect(canDrop("tab", "center", narrow)).toBe(true);
    expect(canDrop("header_space", "left", narrow)).toBe(true);
    expect(canDrop("content", "center", narrow)).toBe(true);
  });

  it("allows a side drop only where both halves keep the minimum width", () => {
    expect(canDrop("content", "left", wide)).toBe(true);
    expect(canDrop("content", "right", narrow)).toBe(false);
    expect(canDrop("edge", "left", narrow)).toBe(false);
  });

  it("allows a top or bottom drop only where both halves keep the minimum height", () => {
    expect(canDrop("content", "bottom", wide)).toBe(true);
    expect(canDrop("content", "top", { width: 9999, height: narrow.height })).toBe(false);
  });
});
