import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MIN_PANE_H,
  MIN_PANE_W,
  canSplit,
  clearPaneLayout,
  loadPaneLayout,
  panelId,
  pathOf,
  savePaneLayout,
  stillShown,
} from "./panes";
import * as panes from "./panes";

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
const followPanels = (panes as unknown as {
  followPanels: (ids: readonly string[], from: string, to: string) => Map<string, string>;
}).followPanels;

describe("followPanels", () => {
  it.fails("gives every pane of a renamed note an id for the new path", () => {
    const ids = ["/v/A.md", "/v/B.md", "/v/A.md#2"];
    expect(followPanels(ids, "/v/A.md", "/v/C.md")).toEqual(
      new Map([["/v/A.md", "/v/C.md"], ["/v/A.md#2", "/v/C.md#2"]])
    );
  });

  it.fails("moves the panes of every note inside a moved folder, not of look-alike names", () => {
    const ids = ["/v/f/A.md", "/v/f/sub/B.md", "/v/fx.md", "/v/f.md"];
    expect(followPanels(ids, "/v/f", "/v/g/f")).toEqual(
      new Map([["/v/f/A.md", "/v/g/f/A.md"], ["/v/f/sub/B.md", "/v/g/f/sub/B.md"]])
    );
  });

  it.fails("leaves the panes alone when no pane shows the moved path", () => {
    expect(followPanels(["/v/B.md"], "/v/A.md", "/v/C.md")).toEqual(new Map());
    expect(followPanels([], "/v/A.md", "/v/C.md")).toEqual(new Map());
  });
});
