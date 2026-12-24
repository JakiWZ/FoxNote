import { describe, expect, it } from "vitest";
import {
  DEFAULT_LAYOUT,
  PANELS,
  loadLayout,
  movePanel,
  normalize,
  saveLayout,
  togglePanel,
  sideOf,
  visibleLayout,
  type PanelLayout,
} from "./panels";

describe("movePanel", () => {
  it("moves a panel to the right and removes it from the left", () => {
    const start: PanelLayout = {
      left: ["files", "search", "starred", "outline"],
      right: ["tags"],
      activeLeft: "outline",
      activeRight: null,
    };
    const next = movePanel(start, "outline", "right");
    expect(next.right).toContain("outline");
    expect(next.left).not.toContain("outline");
  });

  it("brings the moved panel into view on its new side", () => {
    const next = movePanel(DEFAULT_LAYOUT, "outline", "left");
    expect(next.activeLeft).toBe("outline");
  });

  it("does not leave the panel active on the side it left", () => {
    const start: PanelLayout = {
      left: ["files", "search", "starred", "outline"],
      right: ["tags", "calendar", "git"],
      activeLeft: "outline",
      activeRight: null,
    };
    const next = movePanel(start, "outline", "right");
    expect(next.activeLeft).not.toBe("outline");
  });

  it("refuses to move a pinned panel to the right", () => {
    const next = movePanel(DEFAULT_LAYOUT, "files", "right");
    expect(next).toEqual(DEFAULT_LAYOUT);
    expect(next.right).not.toContain("files");
  });

  it("moves a panel back to the left", () => {
    const next = movePanel(DEFAULT_LAYOUT, "git", "left");
    expect(next.left).toContain("git");
    expect(next.right).not.toContain("git");
  });
});

describe("normalize", () => {
  it("repairs a stored layout that put a pinned panel on the right", () => {
    const broken = {
      left: ["search", "starred"],
      right: ["files", "tags"],
      activeLeft: null,
      activeRight: "files",
    } as unknown as PanelLayout;
    const fixed = normalize(broken);
    expect(fixed.left).toContain("files");
    expect(fixed.right).not.toContain("files");
    // The active id pointed at a panel that is no longer on that side.
    expect(fixed.activeRight).not.toBe("files");
  });

  it("adds panels missing from a layout saved by an older version", () => {
    const old = { left: ["files"], right: ["tags"], activeLeft: "files", activeRight: null };
    const fixed = normalize(old as Partial<PanelLayout>);
    const all = [...fixed.left, ...fixed.right];
    for (const p of PANELS) expect(all).toContain(p.id);
  });

  it("never lists a panel twice", () => {
    const fixed = normalize({ left: ["outline"], right: ["outline"] });
    const all = [...fixed.left, ...fixed.right];
    expect(new Set(all).size).toBe(all.length);
    expect(all).toHaveLength(PANELS.length);
  });

  it("clears an active panel that is not in its sidebar", () => {
    const fixed = normalize({ left: ["files"], right: [], activeRight: "git" });
    expect(fixed.activeRight).toBeNull();
  });
});

describe("togglePanel", () => {
  it("collapses the sidebar when the active panel is clicked again", () => {
    const next = togglePanel(DEFAULT_LAYOUT, "files");
    expect(next.activeLeft).toBeNull();
  });

  it("opens a panel on the correct side", () => {
    const next = togglePanel(DEFAULT_LAYOUT, "git");
    expect(next.activeRight).toBe("git");
    expect(next.activeLeft).toBe(DEFAULT_LAYOUT.activeLeft);
  });
});

describe("sideOf", () => {
  it("reports where a panel currently lives", () => {
    expect(sideOf(DEFAULT_LAYOUT, "files")).toBe("left");
    expect(sideOf(DEFAULT_LAYOUT, "git")).toBe("right");
  });
});

describe("visibleLayout", () => {
  const noGit = (id: string) => id !== "git";

  it("leaves hidden panels out of both sidebars", () => {
    const v = visibleLayout(DEFAULT_LAYOUT, noGit);
    expect(v.right).toEqual(["outline", "tags", "calendar"]);
    expect(v.left).toEqual(DEFAULT_LAYOUT.left);
  });

  it("collapses a sidebar whose open panel is hidden", () => {
    const v = visibleLayout({ ...DEFAULT_LAYOUT, activeRight: "git" }, noGit);
    expect(v.activeRight).toBeNull();
    expect(v.activeLeft).toBe("files");
  });

  it("does not change the stored layout, so the panel comes back in place", () => {
    const layout = { ...DEFAULT_LAYOUT, activeRight: "git" as const };
    visibleLayout(layout, noGit);
    expect(layout.right).toContain("git");
    expect(layout.activeRight).toBe("git");
  });
});

describe("loadLayout", () => {
  it("restores the left panel and the right order but starts with the right panel closed", () => {
    const saved = movePanel(movePanel(DEFAULT_LAYOUT, "tags", "right"), "git", "right");
    saveLayout({ ...saved, activeLeft: "files", activeRight: "tags" });
    const loaded = loadLayout();
    expect(loaded.activeRight).toBeNull();
    expect(loaded.activeLeft).toBe("files");
    expect(loaded.right).toEqual(saved.right);
    localStorage.clear();
  });
});
