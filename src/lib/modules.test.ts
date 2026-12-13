import { describe, expect, it, vi } from "vitest";
import {
  ALL_MODULES, FEATURES, PRESETS, enableFeature, featureOn, gateCommands, isOn, newlyOn, parseFeaturesOff, parseModules,
  shownView, toggleFeature, toggleModule,
} from "./modules";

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

  it("hides a feature switched off on its own, leaving the rest of its module", () => {
    expect(featureOn(["dev"], "terminal", ["terminal"])).toBe(false);
    expect(featureOn(["dev"], "repos", ["terminal"])).toBe(true);
    expect(featureOn(null, "kanban", ["kanban"])).toBe(false);
  });

  it("keeps a module that is off hidden even if its feature is not in the list", () => {
    expect(featureOn(["git"], "terminal", [])).toBe(false);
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
    const [gated] = gateCommands([term], [], (key) => order.push(`enable ${key}`));
    gated.run();
    expect(order).toEqual(["enable terminal", "run"]);
  });

  it("keeps a command whose feature is off findable, and turns that feature on", () => {
    const order: string[] = [];
    const term = { id: "terminal", label: "Terminale", run: () => order.push("run") };
    const [gated] = gateCommands([term], ["dev"], (key) => order.push(`enable ${key}`), ["terminal"]);
    expect(gated.label).toBe("Terminale (attiva Terminale)");
    gated.run();
    expect(order).toEqual(["enable terminal", "run"]);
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
  it("falls back to the editor when the view's module is off", () => {
    expect(shownView(["lavoro"], "kanban", ["kanban"])).toBe("editor");
    expect(shownView(["git"], "base")).toBe("editor");
    expect(shownView(["git"], "graph")).toBe("graph");
    expect(shownView(null, "kanban")).toBe("kanban");
  });
});

describe("FEATURES", () => {
  it("lists sub-items only of real modules, with keys that belong to them", () => {
    for (const f of FEATURES) {
      expect(ALL_MODULES).toContain(f.module);
      expect(featureOn([f.module], f.key)).toBe(true);
      expect(featureOn([], f.key)).toBe(false);
    }
  });
});

describe("parseFeaturesOff", () => {
  it("treats a missing or malformed value as nothing switched off", () => {
    expect(parseFeaturesOff(undefined)).toEqual([]);
    expect(parseFeaturesOff("terminal")).toEqual([]);
    expect(parseFeaturesOff({ terminal: true })).toEqual([]);
  });

  it("drops unknown keys, core features and repeats", () => {
    expect(parseFeaturesOff(["terminal", "terminal", "files", "git", 3, "kanban"])).toEqual(["terminal", "kanban"]);
  });
});

describe("toggleFeature", () => {
  it("switches one feature off and back on", () => {
    const off = toggleFeature([], "terminal", false);
    expect(off).toEqual(["terminal"]);
    expect(toggleFeature(off, "terminal", true)).toEqual([]);
  });

  it("does nothing odd when clicked twice", () => {
    expect(toggleFeature(["terminal"], "terminal", false)).toEqual(["terminal"]);
    expect(toggleFeature([], "repos", true)).toEqual([]);
  });
});

describe("enableFeature", () => {
  it("turns on the feature and, when needed, its module", () => {
    expect(enableFeature(["git"], ["terminal", "kanban"], "terminal")).toEqual({
      modules: ["git", "dev"],
      featuresOff: ["kanban"],
    });
  });

  it("turns on a whole module for a key without its own switch", () => {
    expect(enableFeature([], [], "git-push")).toEqual({ modules: ["git"], featuresOff: [] });
  });

  it("leaves a core key as it is", () => {
    expect(enableFeature(["vita"], ["repos"], "new-note")).toEqual({ modules: ["vita"], featuresOff: ["repos"] });
  });
});

describe("newlyOn", () => {
  it("does not treat the first pick as a switch-on", () => {
    expect(newlyOn(null, [], ["vita"], [])).toEqual([]);
  });

  it("says where a module just switched on lives", () => {
    expect(newlyOn([], [], ["vita"], [])).toEqual([
      { key: "dashboard", message: "Acceso: Diario e abitudini. Nella Dashboard, pulsante nella barra di sinistra." },
    ]);
  });

  it("reports a part switched on inside a module that was already on", () => {
    const r = newlyOn(["dev"], ["terminal"], ["dev"], []);
    expect(r).toHaveLength(1);
    expect(r[0].key).toBe("");
    expect(r[0].message.startsWith("Acceso: Terminale.")).toBe(true);
  });

  it("stays silent when something is switched off", () => {
    expect(newlyOn(["vita"], [], [], [])).toEqual([]);
    expect(newlyOn(["dev"], [], ["dev"], ["kanban"])).toEqual([]);
  });

  it("gives one message for a module, not one per part", () => {
    const r = newlyOn(["dev"], [], ["dev", "lavoro"], []);
    expect(r).toHaveLength(1);
    expect(r[0].key).toBe("base");
  });

  it("says nothing about a part that stays off in a module just switched on", () => {
    const r = newlyOn([], ["kanban"], ["lavoro"], ["kanban"]);
    expect(r).toHaveLength(1);
    expect(r[0].message.startsWith("Acceso: Database e bacheche.")).toBe(true);
  });

  it("is silent when nothing changed", () => {
    expect(newlyOn(["git"], [], ["git"], [])).toEqual([]);
  });
});
