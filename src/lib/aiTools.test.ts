import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  searchVault: vi.fn(),
  readFile: vi.fn(),
  writeFile: vi.fn(),
  createFile: vi.fn(),
  renameNote: vi.fn(),
  movePath: vi.fn(),
  deletePath: vi.fn(),
}));
vi.mock("./api", () => api);

import { TOOLS, prepareCall, toolSchemas, type ToolDeps } from "./aiTools";
import { DEFAULT_SETTINGS } from "./settings";

let deps: ToolDeps;
const ran: string[] = [];

beforeEach(() => {
  for (const f of Object.values(api)) f.mockReset();
  ran.length = 0;
  deps = {
    vault: "/v",
    settings: { ...DEFAULT_SETTINGS },
    setSettings: vi.fn((patch) => Object.assign(deps.settings, patch)),
    commands: [
      { id: "graph", label: "Apri Graph view", run: () => ran.push("graph") },
      { id: "git-push", label: "Git: push", run: () => ran.push("git-push") },
      { id: "new-note", label: "Nuova nota", run: () => ran.push("new-note") },
    ],
    openFile: vi.fn(),
    refreshTree: vi.fn(),
  };
});

const call = (name: string, args: unknown) =>
  prepareCall({ id: "c", name, arguments: typeof args === "string" ? args : JSON.stringify(args) }, deps);

describe("toolSchemas", () => {
  it("describes every tool in the OpenAI form, with the command ids it may run", () => {
    const schemas = toolSchemas(deps.commands);
    expect(schemas.map((s) => s.function.name)).toEqual(TOOLS.map((t) => t.name));
    const run = schemas.find((s) => s.function.name === "run_command")!;
    expect(JSON.stringify(run)).toContain("graph");
    expect(JSON.stringify(run)).not.toContain("new-note"); // asks for input in a dialog
  });
});

describe("prepareCall", () => {
  it("runs a safe tool at once: the theme", async () => {
    const p = call("set_theme", { theme: "light" });
    expect(p.ok && p.risk).toBe("safe");
    if (!p.ok) throw new Error(p.error);
    const out = await p.run();
    expect(deps.setSettings).toHaveBeenCalledWith({ theme: "light" });
    expect(out.result).toMatch(/chiaro/);
    await out.undo?.();
    expect(deps.settings.theme).toBe("dark");
  });

  it("runs an allowed palette command, and asks first for git push", async () => {
    const graph = call("run_command", { id: "graph" });
    if (!graph.ok) throw new Error(graph.error);
    expect(graph.risk).toBe("safe");
    await graph.run();
    const push = call("run_command", { id: "git-push" });
    expect(push.ok && push.risk).toBe("confirm");
    expect(ran).toEqual(["graph"]);
  });

  it("refuses commands that are not offered", () => {
    expect(call("run_command", { id: "new-note" })).toMatchObject({ ok: false });
    expect(call("run_command", { id: "rm -rf" })).toMatchObject({ ok: false });
  });

  it("creates a note after confirmation, adding .md, and undo sends it to the trash", async () => {
    const p = call("create_note", { path: "Idee/Prova 🦊", content: "ciao" });
    if (!p.ok) throw new Error(p.error);
    expect(p.risk).toBe("confirm");
    expect(p.summary).toContain("Idee/Prova 🦊.md");
    const out = await p.run();
    expect(api.createFile).toHaveBeenCalledWith("/v", "/v/Idee/Prova 🦊.md");
    expect(api.writeFile).toHaveBeenCalledWith("/v", "/v/Idee/Prova 🦊.md", "ciao");
    expect(deps.openFile).toHaveBeenCalledWith("/v/Idee/Prova 🦊.md");
    await out.undo!();
    expect(api.deletePath).toHaveBeenCalledWith("/v", "/v/Idee/Prova 🦊.md");
  });

  it("edits a note and undo writes back the old text", async () => {
    api.readFile.mockResolvedValue("vecchio");
    const p = call("edit_note", { path: "a.md", content: "nuovo" });
    if (!p.ok) throw new Error(p.error);
    const out = await p.run();
    expect(api.writeFile).toHaveBeenLastCalledWith("/v", "/v/a.md", "nuovo");
    await out.undo!();
    expect(api.writeFile).toHaveBeenLastCalledWith("/v", "/v/a.md", "vecchio");
  });

  it("renames and moves with an undo that goes back", async () => {
    api.renameNote.mockResolvedValue({ path: "/v/b.md", unresolved_links: [], skipped_locked_notes: 0 });
    const r = call("rename_note", { path: "a.md", new_name: "b" });
    if (!r.ok) throw new Error(r.error);
    await (await r.run()).undo!();
    expect(api.renameNote).toHaveBeenLastCalledWith("/v", "/v/b.md", "a");

    api.movePath.mockResolvedValue("/v/Archivio/a.md");
    const m = call("move_note", { path: "Note/a.md", folder: "Archivio" });
    if (!m.ok) throw new Error(m.error);
    await (await m.run()).undo!();
    expect(api.movePath).toHaveBeenLastCalledWith("/v", "/v/Archivio/a.md", "/v/Note");
  });

  it("deletes to the trash only after confirmation", async () => {
    const p = call("delete_note", { path: "a.md" });
    if (!p.ok) throw new Error(p.error);
    expect(p.risk).toBe("confirm");
    expect(p.summary).toMatch(/[Cc]estino/);
    await p.run();
    expect(api.deletePath).toHaveBeenCalledWith("/v", "/v/a.md");
  });

  it("changes an allowed setting after confirmation and undo restores it", async () => {
    const p = call("set_setting", { key: "editorFontSize", value: 18 });
    if (!p.ok) throw new Error(p.error);
    expect(p.risk).toBe("confirm");
    const out = await p.run();
    expect(deps.settings.editorFontSize).toBe(18);
    await out.undo!();
    expect(deps.settings.editorFontSize).toBe(15);
  });

  it("refuses settings outside the list, of the wrong type or out of range", () => {
    for (const args of [
      { key: "autoLockMinutes", value: 0 }, // encryption: never through the fox
      { key: "gitPushAfterCommit", value: true },
      { key: "editorFontSize", value: "18" },
      { key: "editorFontSize", value: 500 },
      { key: "editorFontSize", value: Number.NaN },
      { key: "accent", value: "red; background:url(x)" },
      { key: "defaultMode", value: "hacker" },
      { key: "__proto__", value: 1 },
    ]) {
      expect(call("set_setting", args), JSON.stringify(args)).toMatchObject({ ok: false });
    }
  });

  it("switches a whole module off after confirmation, and undo brings it back", async () => {
    const p = call("set_module", { target: "git", on: false });
    if (!p.ok) throw new Error(p.error);
    expect(p.risk).toBe("confirm");
    expect(p.summary).toBe("Spegni il modulo Git");
    const out = await p.run();
    expect(deps.settings.modules).toEqual(["dev", "lavoro", "vita"]);
    await out.undo!();
    expect(deps.settings.modules).toBeNull();
  });

  it("switches off one part and leaves the rest of its module on", async () => {
    const p = call("set_module", { target: "terminal", on: false });
    if (!p.ok) throw new Error(p.error);
    expect(p.summary).toBe("Spegni Terminale");
    await p.run();
    expect(deps.settings.featuresOff).toEqual(["terminal"]);
    expect(deps.settings.modules).toBeNull();
  });

  it("turning a part on also turns its module on", async () => {
    deps.settings = { ...deps.settings, modules: ["git"], featuresOff: ["terminal"] };
    const p = call("set_module", { target: "terminal", on: true });
    if (!p.ok) throw new Error(p.error);
    const out = await p.run();
    expect(deps.settings).toMatchObject({ modules: ["git", "dev"], featuresOff: [] });
    await out.undo!();
    expect(deps.settings).toMatchObject({ modules: ["git"], featuresOff: ["terminal"] });
  });

  it("refuses unknown modules and an «on» that is not true or false", () => {
    for (const args of [
      { target: "plugin-x", on: false },
      { target: "git", on: "no" },
      { target: "git" },
      { target: "files", on: false },
    ]) {
      expect(call("set_module", args), JSON.stringify(args)).toMatchObject({ ok: false });
    }
  });

  it("tells the model the names of modules and parts", () => {
    const schema = JSON.stringify(toolSchemas(deps.commands).find((s) => s.function.name === "set_module"));
    for (const word of ["Git", "Sviluppo", "Terminale", "Kanban"]) expect(schema).toContain(word);
  });

  it("searches and reads notes", async () => {
    api.searchVault.mockResolvedValue([{ path: "/v/a.md", name: "a", line: 1, text: "ciao" }]);
    const s = call("search_notes", { query: "ciao" });
    if (!s.ok) throw new Error(s.error);
    expect((await s.run()).result).toContain("a.md");
    api.readFile.mockResolvedValue("testo");
    const r = call("read_note", { path: "a.md" });
    if (!r.ok) throw new Error(r.error);
    expect((await r.run()).result).toContain("testo");
  });

  it("turns bad paths and bad arguments into errors for the model, never a crash", () => {
    for (const [name, args] of [
      ["read_note", { path: "../segreti.md" }],
      ["read_note", { path: "/etc/passwd" }],
      ["read_note", { path: "a/../../b.md" }],
      ["read_note", { path: "   " }],
      ["read_note", { path: "C:\\x.md" }],
      ["read_note", { path: "a\u0000.md" }],
      ["read_note", {}],
      ["create_note", { path: "a.md", content: 3 }],
      ["set_theme", { theme: "rosa" }],
      ["search_notes", { query: "" }],
      ["nonexistent_tool", {}],
    ] as const) {
      expect(call(name, args), `${name} ${JSON.stringify(args)}`).toMatchObject({ ok: false });
    }
    expect(call("read_note", "{non è json")).toMatchObject({ ok: false });
    expect(call("read_note", "[1,2]")).toMatchObject({ ok: false });
  });

  // The Rust vault commands take paths inside the vault root, not relative ones.
  it("hands the vault commands absolute paths and shows the model relative ones", async () => {
    const p = call("create_note", { path: "Idee/x", content: "ciao" });
    if (!p.ok) throw new Error(p.error);
    const out = await p.run();
    expect(api.createFile).toHaveBeenCalledWith("/v", "/v/Idee/x.md");
    expect(api.writeFile).toHaveBeenCalledWith("/v", "/v/Idee/x.md", "ciao");
    expect(deps.openFile).toHaveBeenCalledWith("/v/Idee/x.md");
    expect(out.result).toBe("Creata Idee/x.md.");
  });

  it("trims paths pasted with spaces", async () => {
    api.readFile.mockResolvedValue("x");
    const p = call("read_note", { path: "  a.md \n" });
    if (!p.ok) throw new Error(p.error);
    await p.run();
    expect(api.readFile).toHaveBeenCalledWith("/v", "/v/a.md");
  });

  it("keeps a long note short for the model", async () => {
    api.readFile.mockResolvedValue("x".repeat(50_000));
    const p = call("read_note", { path: "a.md" });
    if (!p.ok) throw new Error(p.error);
    expect((await p.run()).result.length).toBeLessThan(13_000);
  });
});
