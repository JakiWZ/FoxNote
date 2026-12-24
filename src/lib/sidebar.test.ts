import { describe, expect, it } from "vitest";
import { barViews, parseBarHidden, unhideSwitchedOn } from "./sidebar";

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

describe("unhideSwitchedOn", () => {
  it("shows again every view a module switch-on promises", () => {
    expect(unhideSwitchedOn(["kanban", "base", "graph"], [], [], ["lavoro"], [])).toEqual(["graph"]);
  });

  it("shows again the Dashboard when Diario e abitudini switches on", () => {
    expect(unhideSwitchedOn(["dashboard", "graph"], [], [], ["vita"], [])).toEqual(["graph"]);
  });

  it("shows again a single part switched on inside a module that was already on", () => {
    expect(unhideSwitchedOn(["kanban", "base"], ["lavoro"], ["kanban"], ["lavoro"], [])).toEqual(["base"]);
  });

  it("keeps the part the user left off when its module switches on", () => {
    expect(unhideSwitchedOn(["kanban"], [], ["kanban"], ["lavoro"], ["kanban"])).toEqual(["kanban"]);
  });

  it("changes nothing when nothing switched on, on the first pick, or with nothing hidden", () => {
    expect(unhideSwitchedOn(["repos"], ["dev"], [], ["dev"], [])).toEqual(["repos"]);
    expect(unhideSwitchedOn(["repos"], null, [], ["dev"], [])).toEqual(["repos"]);
    expect(unhideSwitchedOn(["repos"], ["dev"], [], [], [])).toEqual(["repos"]);
    expect(unhideSwitchedOn([], [], [], ["dev", "lavoro", "vita"], [])).toEqual([]);
  });
});
