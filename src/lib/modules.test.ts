import { describe, expect, it, vi } from "vitest";
import { ALL_MODULES, PRESETS, featureOn, gateCommands, isOn, parseModules, toggleModule } from "./modules";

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

describe("gateCommands", () => {
  const cmd = (id: string, label: string) => ({ id, label, run: vi.fn() });

  it("keeps commands of a switched-off module findable, saying which module they need", () => {
    const [push] = gateCommands([cmd("git-push", "Git: push")], ["dev"], vi.fn());
    expect(push.label).toBe("Git: push (attiva il modulo Git)");
  });

  it("turns the module on, then runs the command", () => {
    const order: string[] = [];
    const term = { id: "terminal", label: "Terminale", run: () => order.push("run") };
    const [gated] = gateCommands([term], [], (id) => order.push(`enable ${id}`));
    gated.run();
    expect(order).toEqual(["enable dev", "run"]);
  });

  it("leaves core commands and those of modules that are on untouched", () => {
    const list = [cmd("new-note", "Nuova nota"), cmd("kanban", "Kanban")];
    const out = gateCommands(list, ["lavoro"], vi.fn());
    expect(out[0]).toBe(list[0]);
    expect(out[1]).toBe(list[1]);
    expect(gateCommands(list, null, vi.fn())[1]).toBe(list[1]);
  });
});

describe("shownView", () => {
  // The view drawn must also be the one the disk reconcile sees: a Base left
  // open while its module is switched off would otherwise keep a stale note.
  it.fails("falls back to the editor when the view's module is off", async () => {
    const m = (await import("./modules")) as unknown as Record<string, (...a: unknown[]) => string>;
    expect(m.shownView(["git"], "base")).toBe("editor");
    expect(m.shownView(["git"], "graph")).toBe("graph");
    expect(m.shownView(null, "kanban")).toBe("kanban");
  });
});
