import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { save } from "@tauri-apps/plugin-dialog";
import { invoke } from "@tauri-apps/api/core";
import { useFileOps, type FileOpsDeps } from "./useFileOps";

vi.mock("@tauri-apps/plugin-dialog", () => ({ save: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => {}) }));

function setup(found?: string) {
  const created = new Set<string>();
  const createFile = vi.fn(async (p: string) => {
    await Promise.resolve();
    if (created.has(p)) throw new Error("exists");
    created.add(p);
  });
  const deps = {
    vault: "/v",
    settings: { dailyFolder: "", templateFolder: "" },
    resolveNotePath: () => found,
    activePath: null,
    createFile,
    writeFile: vi.fn(async () => {}),
    refreshTree: vi.fn(async () => {}),
    notify: vi.fn(),
    openFile: vi.fn(),
    openBeside: vi.fn(),
    changedOutside: vi.fn(async () => false),
    askInput: vi.fn(async () => "Nota"),
    readFile: vi.fn(async () => "{{date}} {{title}}"),
    setMode: vi.fn(),
  } as unknown as FileOpsDeps;
  const { result } = renderHook(() => useFileOps(deps));
  return { ops: result.current, deps, createFile };
}

describe("openDay", () => {
  it("a double trigger creates the daily note once and shows no error", async () => {
    const { ops, deps, createFile } = setup();
    await Promise.all([ops.openDay("2026-12-01"), ops.openDay("2026-12-01")]);
    expect(createFile).toHaveBeenCalledTimes(1);
    expect(deps.notify).not.toHaveBeenCalled();
    expect(deps.openFile).toHaveBeenCalledWith("/v/2026-12-01.md");
  });
});

describe("createCanvas", () => {
  // Writing straight to the path replaced an existing board with an empty one.
  it("a name already taken does not overwrite the existing board", async () => {
    const { ops, deps, createFile } = setup();
    vi.mocked(deps.askInput).mockResolvedValue("Mappa");
    await createFile("/v/Mappa.canvas"); // the board already on disk
    await ops.createCanvas();
    expect(deps.writeFile).not.toHaveBeenCalled();
    expect(deps.notify).toHaveBeenCalled();
  });

  it("a new name creates an empty board and opens it", async () => {
    const { ops, deps } = setup();
    vi.mocked(deps.askInput).mockResolvedValue("Nuova.canvas");
    await ops.createCanvas();
    expect(deps.writeFile).toHaveBeenCalledWith("/v/Nuova.canvas", expect.stringContaining('"nodes": []'));
    expect(deps.openFile).toHaveBeenCalledWith("/v/Nuova.canvas");
  });
});

// "Today" is the user's day, not UTC's: at 00:30 in Rome UTC is still yesterday.
describe("dates are local", () => {
  const tz = process.env.TZ;
  beforeEach(() => {
    process.env.TZ = "Europe/Rome";
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-08T23:30:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
    process.env.TZ = tz;
  });

  it("today's daily note is the local day", async () => {
    const { ops, deps } = setup();
    await ops.openDailyNote();
    expect(deps.openFile).toHaveBeenCalledWith("/v/2026-12-09.md");
  });

  it("{{date}} in a template is the local day", async () => {
    const { ops, deps } = setup();
    await ops.newFromTemplate("/v/T.md");
    expect(deps.writeFile).toHaveBeenCalledWith("/v/Nota.md", "2026-12-09 Nota");
  });
});

describe("newFromTemplate", () => {
  // A name typed with its extension, or pasted with a trailing space.
  it("does not double the extension nor keep stray spaces", async () => {
    const { ops, deps } = setup();
    vi.mocked(deps.askInput).mockResolvedValueOnce(" Riunione.md ");
    await ops.newFromTemplate("/v/T.md");
    expect(deps.openFile).toHaveBeenCalledWith("/v/Riunione.md");
    expect(deps.writeFile).toHaveBeenCalledWith("/v/Riunione.md", expect.stringContaining(" Riunione"));
  });

  // String.replace reads `$&` and `$$` in the replacement as patterns.
  it("puts a name with $ signs into {{title}} as typed", async () => {
    const { ops, deps } = setup();
    vi.mocked(deps.askInput).mockResolvedValueOnce("Prezzi $& $$");
    await ops.newFromTemplate("/v/T.md");
    expect(deps.writeFile).toHaveBeenCalledWith("/v/Prezzi $& $$.md", expect.stringMatching(/ Prezzi \$& \$\$$/));
  });
});

describe("createNoteRoot", () => {
  it("keeps a dot in the name", async () => {
    const { ops, deps } = setup();
    vi.mocked(deps.askInput).mockResolvedValueOnce("Dr. Rossi");
    await ops.createNoteRoot();
    expect(deps.openFile).toHaveBeenCalledWith("/v/Dr. Rossi.md");
  });
});

describe("toggleTask", () => {
  // `index` is the n-th checkbox Preview shows: marked's GFM task list items.
  async function toggle(content: string, index: number) {
    let tabs = [{ path: "/v/n.md", content, dirty: true }];
    const deps = {
      vault: "/v",
      settings: { dailyFolder: "", templateFolder: "" },
      writeFile: vi.fn(async () => {}),
      notify: vi.fn(),
      setTabs: (f: (t: typeof tabs) => typeof tabs) => (tabs = f(tabs)),
      changedOutside: async () => false,
    } as unknown as FileOpsDeps;
    const { result } = renderHook(() => useFileOps(deps));
    await result.current.toggleTask("/v/n.md", index);
    return { content: tabs[0].content, deps };
  }

  it("flips the n-th task and saves the note", async () => {
    const { content, deps } = await toggle("- [ ] uno\n- [x] due\n", 1);
    expect(content).toBe("- [ ] uno\n- [ ] due\n");
    expect(deps.writeFile).toHaveBeenCalledWith("/v/n.md", "- [ ] uno\n- [ ] due\n", expect.any(Array));
  });

  it("skips `- [ ]` inside a code block, which Preview shows as code", async () => {
    const note = "```md\n- [ ] in codice\n```\n\n- [ ] vero\n";
    expect((await toggle(note, 0)).content).toBe("```md\n- [ ] in codice\n```\n\n- [x] vero\n");
  });

  it("counts tasks written with *, + and numbers, and inside quotes", async () => {
    const note = "* [ ] stella\n+ [ ] più\n1. [ ] uno\n> - [ ] citato\n- [ ] trattino\n";
    expect((await toggle(note, 4)).content).toBe(note.replace("- [ ] trattino", "- [x] trattino"));
    expect((await toggle(note, 3)).content).toBe(note.replace("> - [ ] citato", "> - [x] citato"));
  });

  it("skips the front matter, which Preview shows as a table", async () => {
    const note = "---\nlist:\n- [ ] yaml\n---\n- [ ] vero\n";
    expect((await toggle(note, 0)).content).toBe("---\nlist:\n- [ ] yaml\n---\n- [x] vero\n");
  });

  it("an index past the last task changes nothing", async () => {
    const { content, deps } = await toggle("- [ ] uno\n", 3);
    expect(content).toBe("- [ ] uno\n");
    expect(deps.writeFile).not.toHaveBeenCalled();
  });
});

describe("exportNote", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  // The save dialog offers any folder, and the Desktop is outside the vault.
  it("writes the HTML where the user chose, outside the vault", async () => {
    const { ops, deps } = setup();
    // Like the real write_file: it refuses paths outside the vault.
    vi.mocked(deps.writeFile).mockImplementation(async (p: string) => {
      if (!p.startsWith("/v/")) throw "Percorso fuori dal vault";
    });
    document.body.innerHTML = '<div class="preview"><p>ciao</p></div>';
    vi.mocked(save).mockResolvedValueOnce("/Users/me/Desktop/P1.html");
    await ops.exportNote("html", { name: "P1 & <b>" });
    expect(deps.notify).not.toHaveBeenCalled();
    expect(invoke).toHaveBeenCalledWith(
      "export_html",
      expect.objectContaining({ dest: "/Users/me/Desktop/P1.html", html: expect.stringMatching(/<title>P1 &amp; &lt;b&gt;<\/title>.*<p>ciao<\/p>/) })
    );
  });
});

describe("openWiki", () => {
  it("opens the linked note in place, or beside the focused pane when asked", async () => {
    const { ops, deps } = setup("/v/P1.md");
    await ops.openWiki("P1");
    expect(deps.openFile).toHaveBeenCalledWith("/v/P1.md");
    await ops.openWiki("P1", true);
    expect(deps.openBeside).toHaveBeenCalledWith("/v/P1.md");
    expect(deps.openFile).toHaveBeenCalledTimes(1);
  });

  it("creates a missing linked note, then opens it beside when asked", async () => {
    const { ops, deps, createFile } = setup();
    await ops.openWiki("Nuova", true);
    expect(createFile).toHaveBeenCalledWith("/v/Nuova.md");
    expect(deps.openBeside).toHaveBeenCalledWith("/v/Nuova.md");
    expect(deps.openFile).not.toHaveBeenCalled();
  });
});


describe("saveCanvas", () => {
  it("says whether the board was written", async () => {
    const { ops, deps } = setup();
    const data = { nodes: [], edges: [] };
    expect(await ops.saveCanvas(data, "/v/a.canvas")).toBe(true);
    vi.mocked(deps.writeFile).mockRejectedValueOnce(new Error("read only"));
    expect(await ops.saveCanvas(data, "/v/a.canvas")).toBe(false);
  });
});

describe("toggleTask", () => {
  function withTab(extra: object, write = async () => {}) {
    const { deps } = setup();
    let tabs = [{ path: "/v/a.md", name: "a", content: "- [ ] uno\ntesto", dirty: true, saved: "- [ ] uno", ...extra }];
    Object.assign(deps, {
      setTabs: (update: (ts: typeof tabs) => typeof tabs) => (tabs = update(tabs)),
      writeFile: vi.fn(write),
    });
    const { result } = renderHook(() => useFileOps(deps));
    return { run: () => result.current.toggleTask("/v/a.md", 0), tab: () => tabs[0], deps };
  }

  it("writes the ticked box and the note is saved", async () => {
    const { run, tab } = withTab({});
    await run();
    expect(tab()).toMatchObject({ content: "- [x] uno\ntesto", dirty: false, saved: "- [x] uno\ntesto" });
  });

  it("stays unsaved when the write fails", async () => {
    const { run, tab } = withTab({}, async () => Promise.reject(new Error("read only")));
    await run();
    expect(tab()).toMatchObject({ content: "- [x] uno\ntesto", dirty: true, saved: "- [ ] uno" });
  });

  it("never writes a recovered note on its own", async () => {
    const { run, tab, deps } = withTab({ recovered: true });
    await run();
    expect(deps.writeFile).not.toHaveBeenCalled();
    expect(tab()).toMatchObject({ content: "- [x] uno\ntesto", dirty: true });
  });
});

describe("note mancanti e modelli", () => {
  it("a link written with .md creates that note, not one ending in .md.md", async () => {
    const { ops, createFile } = setup();
    await ops.openWiki("Idee.md");
    expect(createFile).toHaveBeenCalledWith("/v/Idee.md");
  });

  it("an unreadable template says so instead of failing silently", async () => {
    const { ops, deps, createFile } = setup();
    vi.mocked(deps.readFile).mockRejectedValueOnce("modello cifrato");
    await ops.newFromTemplate("/v/t.md").catch(() => {});
    expect(deps.notify).toHaveBeenCalledWith(expect.stringContaining("modello cifrato"));
    expect(createFile).not.toHaveBeenCalled();
  });
});

// An autosave firing during the move would recreate the note at its old path.
it("writes the unsaved text before moving a dragged note", async () => {
  const order: string[] = [];
  const { deps } = setup();
  Object.assign(deps, {
    saveUnder: vi.fn(async (p: string) => (order.push(`save ${p}`), 0)),
    followPath: vi.fn(),
  });
  vi.mocked(invoke).mockImplementationOnce(async () => (order.push("move"), "/v/D/a.md"));
  const { result } = renderHook(() => useFileOps(deps));
  await result.current.moveNode("/v/a.md", "/v/D");
  expect(order).toEqual(["save /v/a.md", "move"]);
});

it("does not write a ticked box over a note another program changed", async () => {
  const { deps } = setup();
  let tabs = [{ path: "/v/a.md", name: "a", content: "- [ ] uno", dirty: false, saved: "- [ ] uno" }];
  Object.assign(deps, {
    setTabs: (update: (ts: typeof tabs) => typeof tabs) => (tabs = update(tabs)),
    writeFile: vi.fn(async () => {}),
    changedOutside: async () => true,
  });
  const { result } = renderHook(() => useFileOps(deps));
  await result.current.toggleTask("/v/a.md", 0);
  expect(deps.writeFile).not.toHaveBeenCalled();
  expect(tabs[0]).toMatchObject({ content: "- [x] uno", dirty: true });
});
