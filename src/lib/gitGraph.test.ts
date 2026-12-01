import { describe, expect, it } from "vitest";
import { byFolder, diffLineClass, layoutGraph, shortDate, shortMerge } from "./gitGraph";

const c = (hash: string, ...parents: string[]) => ({ hash, parents });

describe("layoutGraph", () => {
  it("keeps a straight history in one lane", () => {
    const rows = layoutGraph([c("c", "b"), c("b", "a"), c("a")]);
    expect(rows).toEqual([
      { col: 0, up: [], down: [0], through: [] },
      { col: 0, up: [0], down: [0], through: [] },
      { col: 0, up: [0], down: [], through: [] },
    ]);
  });

  it("draws a branch beside main and joins it at the merge", () => {
    //  m = merge of main (b) and feat (f); both start from a.
    const rows = layoutGraph([c("m", "b", "f"), c("f", "a"), c("b", "a"), c("a")]);
    expect(rows[0]).toEqual({ col: 0, up: [], down: [0, 1], through: [] });
    expect(rows[1]).toEqual({ col: 1, up: [1], down: [1], through: [0] });
    expect(rows[2]).toEqual({ col: 0, up: [0], down: [0], through: [1] });
    // Both lines wait for a: they meet in its dot.
    expect(rows[3]).toEqual({ col: 0, up: [0, 1], down: [], through: [] });
  });

  it("gives two branch tips their own lanes and reuses freed ones", () => {
    const rows = layoutGraph([c("x", "a"), c("y", "a"), c("a"), c("z")]);
    expect(rows.map((r) => r.col)).toEqual([0, 1, 0, 0]);
    expect(rows[1].through).toEqual([0]);
    expect(rows[2].up).toEqual([0, 1]);
    expect(rows[3]).toEqual({ col: 0, up: [], down: [], through: [] });
  });

  it("keeps lines to parents that are not loaded", () => {
    expect(layoutGraph([c("b", "a")])).toEqual([{ col: 0, up: [], down: [0], through: [] }]);
    expect(layoutGraph([])).toEqual([]);
  });
});

describe("shortMerge", () => {
  it("keeps only the merged branch name", () => {
    expect(shortMerge("Merge branch 'debug-ia-86' into 'main'")).toBe("Merge debug-ia-86");
    expect(shortMerge("Merge branch 'feat 🦊'")).toBe("Merge feat 🦊");
    expect(shortMerge("Merge remote-tracking branch 'origin/main' into debug-appunti-86b")).toBe("Merge origin/main");
    expect(shortMerge("Merge pull request #12 from me/fox")).toBe("Merge pull request #12 from me/fox");
    expect(shortMerge("fix: merge branch names")).toBe("fix: merge branch names");
    expect(shortMerge("")).toBe("");
  });
});

describe("shortDate", () => {
  it("writes day and month, and the year only when it differs", () => {
    expect(shortDate("2026-11-29", 2026)).toBe("29 nov");
    expect(shortDate("2025-01-03", 2026)).toBe("3 gen 2025");
    expect(shortDate("non è una data", 2026)).toBe("non è una data");
  });
});

describe("byFolder", () => {
  it("groups files under their folder, root first, both sorted", () => {
    const g = byFolder([{ path: "src/b.rs" }, { path: "README.md" }, { path: "src/a 🦊.rs" }, { path: "crates/x/y.rs" }]);
    expect(g.map(([f, l]) => [f, l.map((x) => x.name)])).toEqual([
      ["", ["README.md"]], ["crates/x", ["y.rs"]], ["src", ["a 🦊.rs", "b.rs"]],
    ]);
    expect(byFolder([])).toEqual([]);
  });
});

describe("diffLineClass", () => {
  it("colors added, removed and hunk lines, not the file headers", () => {
    expect(["+a", "-b", "@@ -1 +1 @@", "+++ b/x", "--- a/x", " c", ""].map(diffLineClass))
      .toEqual(["diff-add", "diff-del", "diff-hunk", "", "", "", ""]);
  });
});
