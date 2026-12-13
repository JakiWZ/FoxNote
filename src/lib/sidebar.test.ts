import { describe, expect, it } from "vitest";
import { barViews, parseBarHidden } from "./sidebar";

const keys = (v: { key: string }[]) => v.map((x) => x.key);

describe("barViews", () => {
  it("shows every view when no module choice was made", () => {
    expect(keys(barViews(null, [], []))).toEqual([
      "graph",
      "new-canvas",
      "dashboard",
      "repos",
      "base",
      "kanban",
    ]);
  });
  it("shows only the always-on views with every module off", () => {
    expect(keys(barViews([], [], []))).toEqual([
      "graph",
      "new-canvas",
      "dashboard",
    ]);
  });
  it("drops a view switched off inside its module", () => {
    expect(keys(barViews(["dev"], ["repos"], []))).not.toContain("repos");
  });
  it("drops a hidden view", () => {
    expect(keys(barViews(null, [], ["graph"]))).not.toContain("graph");
  });
});

describe("parseBarHidden", () => {
  it("returns [] for a non-list", () =>
    expect(parseBarHidden("x")).toEqual([]));
  it("keeps known keys once", () =>
    expect(parseBarHidden(["base", "base", "nope"])).toEqual(["base"]));
});
