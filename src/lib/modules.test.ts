import { describe, expect, it } from "vitest";
import { ALL_MODULES, PRESETS, featureOn, isOn, parseModules, toggleModule } from "./modules";

describe("isOn", () => {
  it("keeps every module on until the user has chosen", () => {
    for (const id of ALL_MODULES) expect(isOn(null, id)).toBe(true);
  });

  it("follows the user's choice once made", () => {
    expect(isOn(["git"], "git")).toBe(true);
    expect(isOn(["git"], "dev")).toBe(false);
    expect(isOn([], "vita")).toBe(false);
  });
});

describe("featureOn", () => {
  it("hides what belongs to a module that is off", () => {
    expect(featureOn(["dev"], "git")).toBe(false); // the panel
    expect(featureOn(["dev"], "git-push")).toBe(false);
    expect(featureOn(["git"], "terminal")).toBe(false);
    expect(featureOn(["git"], "repos")).toBe(false);
    expect(featureOn(["vita"], "kanban")).toBe(false);
    expect(featureOn(["vita"], "base")).toBe(false);
  });

  it("shows what belongs to a module that is on", () => {
    expect(featureOn(["git"], "git-commit")).toBe(true);
    expect(featureOn(["dev"], "terminal")).toBe(true);
    expect(featureOn(["lavoro"], "kanban")).toBe(true);
  });

  it("always shows the core features", () => {
    for (const key of ["files", "search", "editor", "graph", "canvas", "dashboard", "new-note", "settings"]) {
      expect(featureOn([], key)).toBe(true);
    }
  });
});

describe("parseModules", () => {
  it("treats a missing or malformed value as not chosen yet", () => {
    expect(parseModules(undefined)).toBeNull();
    expect(parseModules(null)).toBeNull();
    expect(parseModules("git")).toBeNull();
    expect(parseModules({ git: true })).toBeNull();
  });

  it("keeps an empty choice: only notes", () => {
    expect(parseModules([])).toEqual([]);
  });

  it("drops unknown ids and repeats", () => {
    expect(parseModules(["git", "git", "plugin-x", 3, "vita"])).toEqual(["git", "vita"]);
  });
});

describe("PRESETS", () => {
  it("uses only real modules, and «Tutto» turns every one on", () => {
    for (const p of PRESETS) for (const id of p.modules) expect(ALL_MODULES).toContain(id);
    expect(PRESETS.find((p) => p.id === "tutto")?.modules).toEqual(ALL_MODULES);
  });
});

describe("toggleModule", () => {
  it("switches one module off starting from «not chosen» (all on)", () => {
    expect(toggleModule(null, "git", false)).toEqual(["dev", "lavoro", "vita"]);
  });

  it("switches a module on in its usual place", () => {
    expect(toggleModule(["vita", "git"], "dev", true)).toEqual(["git", "dev", "vita"]);
  });

  it("does nothing odd when clicked twice", () => {
    expect(toggleModule(["git"], "git", true)).toEqual(["git"]);
    expect(toggleModule([], "git", false)).toEqual([]);
  });
});
