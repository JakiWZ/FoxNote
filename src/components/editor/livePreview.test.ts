import { describe, expect, it, vi } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { syntaxTree } from "@codemirror/language";
import { noteLanguage } from "./noteLanguage";
import { cellOffset, livePreview } from "./livePreview";
import { PROVIDER_SANDBOX } from "../../lib/embeds";
import { resetCardCache } from "./embedCards";

const api = vi.hoisted(() => ({
  embedPost: vi.fn(async (_url: string) => ({ author: "jack", handle: "@jack", text: "just setting up my twttr", date: "March 21, 2006", url: "https://x.com/jack/status/20" })),
  embedGist: vi.fn(async (_id: string) => [{ name: "hello_world.rb", language: "Ruby", content: "puts 1", truncated: false }]),
  embedCard: vi.fn(async (url: string) => ({
    title: `Titolo di ${url}`,
    description: "",
    site: "Sito",
    image: null,
    url,
  })),
  embedPdf: vi.fn(async (_url: string) => "/cache/embeds/pdf/1.pdf"),
  vaultPdf: vi.fn(async (_path: string): Promise<string> => "/v/foo.pdf"),
}));
vi.mock("../../lib/api", () => api);
vi.mock("@tauri-apps/api/core", () => ({ convertFileSrc: (p: string) => `asset://localhost/${encodeURIComponent(p)}` }));
const opener = vi.hoisted(() => ({ openUrl: vi.fn(async () => {}) }));
vi.mock("@tauri-apps/plugin-opener", () => opener);

// Regression guard. The embed widget is a *block* decoration, and CodeMirror
// requires those to come from a StateField: providing them from a ViewPlugin
// threw at render time and took the whole app down with an error screen.
// Typecheck and the other tests stayed green, so only mounting a real view
// catches it.

const NOTE = [
  "# Nota",
  "",
  "```embed",
  "https://www.figma.com/design/abc123/Design",
  "```",
  "",
  "Testo dopo.",
].join("\n");

function mount(doc: string, memorySaver = false, toLocalSrc = (p: string) => `asset://localhost/${p}`) {
  const parent = document.createElement("div");
  document.body.appendChild(parent);
  const view = new EditorView({
    state: EditorState.create({
      doc,
      extensions: livePreview(toLocalSrc, memorySaver),
    }),
    parent,
  });
  return { view, parent };
}

describe("livePreview con blocchi embed", () => {
  it("mounts a document containing an embed block without throwing", () => {
    let view: EditorView | null = null;
    expect(() => {
      view = mount(NOTE).view;
    }).not.toThrow();
    view!.destroy();
  });

  it("loads the iframe at once, with no button, while memory saver is off", () => {
    const { view, parent } = mount(NOTE);
    expect(parent.querySelectorAll("iframe")).toHaveLength(1);
    expect(parent.querySelector("button.embed-load")).toBeNull();
    view.destroy();
  });

  it("with memory saver on, shows a placeholder, loads one iframe on click, and keeps it when the cursor moves in and out", () => {
    const { view, parent } = mount(NOTE, true);
    expect(parent.querySelector("iframe")).toBeNull();
    const btn = parent.querySelector<HTMLButtonElement>("button.embed-load");
    expect(btn?.textContent).toBe("Carica Figma");
    btn!.click();
    expect(parent.querySelectorAll("iframe")).toHaveLength(1);
    view.dispatch({ selection: { anchor: NOTE.indexOf("https://") } });
    view.dispatch({ selection: { anchor: 0 } });
    expect(parent.querySelectorAll("iframe")).toHaveLength(1);
    view.destroy();
  });

  it("renders a gist as code, not as an iframe", async () => {
    const gist = NOTE.replace("https://www.figma.com/design/abc123/Design", "https://gist.github.com/octocat/6cad326836d38bd3a7ae");
    const { view, parent } = mount(gist, true);
    await vi.waitFor(() => expect(parent.querySelector("pre > code.hljs")).toBeTruthy());
    expect(parent.querySelector("iframe")).toBeNull();
    expect(parent.querySelector(".gist-name")?.textContent).toBe("hello_world.rb");
    view.destroy();
  });

  it("renders an X post as a card, not as an iframe", async () => {
    const post = NOTE.replace("https://www.figma.com/design/abc123/Design", "https://x.com/jack/status/20");
    const { view, parent } = mount(post, true);
    await vi.waitFor(() => expect(parent.querySelector(".post-text")).toBeTruthy());
    expect(parent.querySelector("iframe")).toBeNull();
    expect(parent.querySelector(".post-handle")?.textContent).toBe("@jack");
    view.destroy();
  });

  it("frames the local copy of a remote PDF, never the remote URL", async () => {
    const pdf = NOTE.replace("https://www.figma.com/design/abc123/Design", "https://example.com/paper.pdf");
    const { view, parent } = mount(pdf);
    await vi.waitFor(() => expect(parent.querySelector("iframe")).toBeTruthy());
    expect(api.embedPdf).toHaveBeenCalledWith("https://example.com/paper.pdf");
    expect(parent.querySelector("iframe")?.getAttribute("src")).toBe(`asset://localhost/${encodeURIComponent("/cache/embeds/pdf/1.pdf")}`);
    view.destroy();
  });

  it("frames a vault PDF Rust checked, without a sandbox (WebKit's PDF plugin needs none)", async () => {
    api.vaultPdf.mockClear();
    const { view, parent } = mount(NOTE.replace("https://www.figma.com/design/abc123/Design", "foo.pdf"));
    await vi.waitFor(() => expect(parent.querySelector("iframe")).toBeTruthy());
    expect(api.vaultPdf).toHaveBeenCalledWith("foo.pdf");
    const frame = parent.querySelector("iframe")!;
    expect(frame.getAttribute("src")).toBe(`asset://localhost/${encodeURIComponent("/v/foo.pdf")}`);
    expect(frame.hasAttribute("sandbox")).toBe(false);
    view.destroy();
  });

  it("shows «Anteprima non disponibile» and no frame when Rust refuses the vault PDF", async () => {
    api.vaultPdf.mockRejectedValueOnce("Anteprima non disponibile");
    const { view, parent } = mount(NOTE.replace("https://www.figma.com/design/abc123/Design", "evil.pdf"));
    await vi.waitFor(() => expect(parent.textContent).toContain("Anteprima non disponibile"));
    expect(parent.querySelector("iframe")).toBeNull();
    view.destroy();
  });

  it("sends a vault PDF to vaultPdf and a remote one to embedPdf, even with Windows asset URLs", async () => {
    resetCardCache();
    api.embedPdf.mockClear();
    api.vaultPdf.mockClear();
    const windows = (p: string) => `http://asset.localhost/${p}`;
    const vault = mount(NOTE.replace("https://www.figma.com/design/abc123/Design", "foo.pdf"), false, windows);
    await vi.waitFor(() => expect(api.vaultPdf).toHaveBeenCalledWith("foo.pdf"));
    expect(api.embedPdf).not.toHaveBeenCalled();
    vault.view.destroy();
    const remote = mount(NOTE.replace("https://www.figma.com/design/abc123/Design", "https://example.com/paper.pdf"), false, windows);
    await vi.waitFor(() => expect(api.embedPdf).toHaveBeenCalledWith("https://example.com/paper.pdf"));
    remote.view.destroy();
  });

  it("survives an edit inside the document", () => {
    const { view } = mount(NOTE);
    expect(() =>
      view.dispatch({ changes: { from: 0, insert: "x" } })
    ).not.toThrow();
    view.destroy();
  });

  it("survives moving the cursor into the embed block", () => {
    const { view } = mount(NOTE);
    const pos = NOTE.indexOf("https://");
    expect(() => view.dispatch({ selection: { anchor: pos } })).not.toThrow();
    view.destroy();
  });

  it("handles several embed blocks in one note", () => {
    const many = [NOTE, NOTE, NOTE].join("\n\n");
    let view: EditorView | null = null;
    expect(() => {
      view = mount(many).view;
    }).not.toThrow();
    view!.destroy();
  });

  it("handles an empty or malformed embed block", () => {
    const odd = "```embed\n```\n\n```embed\nnon-un-url\n```\n";
    let view: EditorView | null = null;
    expect(() => {
      view = mount(odd).view;
    }).not.toThrow();
    view!.destroy();
  });

  // The cursor starts at 0, so each note opens with a line of text: a block
  // under the cursor shows its source instead of the widget.
  it("shows a link card for a provider that cannot be framed", async () => {
    const { view, parent } = mount("Testo\n\n```embed\nhttps://github.com/tauri-apps/tauri\n```\n\nx");
    await vi.waitFor(() =>
      expect(parent.querySelector(".embed-card-title")?.textContent).toBe(
        "Titolo di https://github.com/tauri-apps/tauri"
      )
    );
    expect(parent.querySelector("iframe")).toBeNull();
    view.destroy();
  });

  it("a card that answers after a note switch writes into neither note", async () => {
    let resolve!: (c: Awaited<ReturnType<typeof api.embedCard>>) => void;
    api.embedCard.mockReturnValueOnce(new Promise((r) => (resolve = r)));
    const first = mount("Prima\n\n```embed\nhttps://github.com/a/lenta\n```\n");
    await vi.waitFor(() => expect(first.parent.querySelector(".embed-card-skeleton")).toBeTruthy());
    // The app destroys the view on a note switch and builds a new one.
    first.view.destroy();
    const second = mount("Altra nota\n");
    resolve({ title: "Vecchia scheda", description: "", site: "", image: null, url: "https://github.com/a/lenta" });
    await new Promise((r) => setTimeout(r, 0));
    expect(document.body.textContent).not.toContain("Vecchia scheda");
    second.view.destroy();
  });

  it("a card that answers after the note was replaced (external reload) is not drawn", async () => {
    let resolve!: (c: Awaited<ReturnType<typeof api.embedCard>>) => void;
    api.embedCard.mockReturnValueOnce(new Promise((r) => (resolve = r)));
    const { view, parent } = mount("Prima\n\n```embed\nhttps://github.com/a/ricarica\n```\n");
    await vi.waitFor(() => expect(parent.querySelector(".embed-card-skeleton")).toBeTruthy());
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: "Testo nuovo\n" } });
    resolve({ title: "Scheda vecchia", description: "", site: "", image: null, url: "https://github.com/a/ricarica" });
    await new Promise((r) => setTimeout(r, 0));
    expect(parent.textContent).not.toContain("Scheda vecchia");
    expect(parent.textContent).toContain("Testo nuovo");
    view.destroy();
  });

  it("shows YouTube as a video card, never as an iframe", async () => {
    const { view, parent } = mount("Testo\n\n```embed\nhttps://youtu.be/aqz-KE-bpKQ\n```\n\nx");
    await vi.waitFor(() => expect(parent.textContent).toContain("Guarda su YouTube"));
    expect(parent.querySelector("iframe")).toBeNull();
    view.destroy();
  });

  it("an unknown domain shows a card with «Apri nel browser», never an iframe", async () => {
    const { view, parent } = mount("Testo\n\n```embed\nhttps://example.com\n```\n\nx");
    await vi.waitFor(() => expect(parent.querySelector(".embed-card-title")).toBeTruthy());
    const open = [...parent.querySelectorAll("a")].find((a) => a.textContent === "Apri nel browser");
    open!.click();
    expect(opener.openUrl).toHaveBeenCalledWith("https://example.com");
    expect(parent.querySelector("iframe")).toBeNull();
    expect(parent.textContent).not.toContain("Carica sito");
    view.destroy();
  });

  it("sandboxes provider iframes like Preview", () => {
    const { view, parent } = mount(NOTE);
    expect(parent.querySelector("iframe")?.getAttribute("sandbox")).toBe(PROVIDER_SANDBOX);
    view.destroy();
  });

  it("still mounts a plain note with no embeds", () => {
    let view: EditorView | null = null;
    expect(() => {
      view = mount("# Solo testo\n\nNiente embed.\n").view;
    }).not.toThrow();
    view!.destroy();
  });
});

// The cases below need a real Markdown syntax tree, so they mount the same
// language Editor.tsx uses.
function mountMd(doc: string, cursor = doc.length) {
  const parent = document.createElement("div");
  document.body.appendChild(parent);
  const view = new EditorView({
    state: EditorState.create({
      doc,
      selection: { anchor: cursor },
      extensions: [
        noteLanguage(),
        livePreview((p) => `asset://localhost/${p}`),
      ],
    }),
    parent,
  });
  return view;
}

const lines = (view: EditorView) =>
  Array.from(view.contentDOM.querySelectorAll<HTMLElement>(".cm-line"));

describe("livePreview: frontmatter", () => {
  it("the frontmatter is not drawn as a heading, and the note below still is", () => {
    const view = mountMd("---\ntags: [lavoro]\n---\n# Titolo\n\naltro");
    expect(lines(view)[1].querySelector(".cm-md-heading")).toBeNull();
    expect(lines(view)[3].querySelector(".cm-md-heading")).not.toBeNull();
    view.destroy();
  });

  it("an unclosed frontmatter does not break the editor", () => {
    expect(() => mountMd("---\ntags: [a]\n# Titolo").destroy()).not.toThrow();
  });
});

describe("livePreview: titoli", () => {
  it("hides the # and the space after it, so the title starts aligned", () => {
    const view = mountMd("# Titolo\n\naltro");
    expect(lines(view)[0].textContent).toBe("Titolo");
    view.destroy();
  });

  it("hides deeper heading marks with their space too", () => {
    const view = mountMd("### Sotto titolo\n\naltro");
    expect(lines(view)[0].textContent).toBe("Sotto titolo");
    view.destroy();
  });

  it.each(["#", "##", "###", "####"])("marks %s headings for the text colour", (h) => {
    const view = mountMd(`${h} Titolo\n\naltro`);
    expect(lines(view)[0].querySelector(".cm-md-heading")).not.toBeNull();
    view.destroy();
  });

  it("shows the raw heading on the cursor line", () => {
    const view = mountMd("# Titolo\n\naltro", 3);
    expect(lines(view)[0].textContent).toBe("# Titolo");
    view.destroy();
  });

  it("survives an empty heading and a heading with emoji", () => {
    const view = mountMd("#\n\n# 🦊 Volpe\n\naltro");
    expect(lines(view)[0].textContent).toBe("");
    expect(lines(view)[2].textContent).toBe("🦊 Volpe");
    view.destroy();
  });
});

describe("livePreview: linea orizzontale", () => {
  it.each(["---", "----", "***", "___"])("renders %s as a rule off the cursor line", (hr) => {
    const view = mountMd(`sopra\n\n${hr}\n\nsotto`);
    const line = lines(view)[2];
    expect(line.classList.contains("cm-hr")).toBe(true);
    expect(line.textContent).toBe("");
    view.destroy();
  });

  it("shows the raw dashes on the cursor line", () => {
    const view = mountMd("sopra\n\n---\n\nsotto", 8);
    const line = lines(view)[2];
    expect(line.classList.contains("cm-hr")).toBe(false);
    expect(line.textContent).toBe("---");
    view.destroy();
  });

  it("does not treat dashes under a paragraph (setext heading) as a rule", () => {
    const view = mountMd("Titolo\n---\n\naltro");
    expect(lines(view)[1].classList.contains("cm-hr")).toBe(false);
    view.destroy();
  });
});

describe("livePreview: tabelle", () => {
  const TABLE = [
    "Sopra",
    "",
    "| Comando | Cosa fa |",
    "| --- | --- |",
    "| `cat file.txt` | Mostra il **contenuto** |",
    "| `a \\| b` | 🦊 pipe |",
    "",
    "Sotto",
  ].join("\n");

  const table = (view: EditorView) => view.contentDOM.querySelector(".cm-md-table table");

  it("renders a table with headers and formatted cells off the cursor", () => {
    const view = mountMd(TABLE, 0);
    const t = table(view)!;
    expect(t).not.toBeNull();
    expect(Array.from(t.querySelectorAll("th")).map((th) => th.textContent)).toEqual([
      "Comando",
      "Cosa fa",
    ]);
    expect(t.querySelector("td code")?.textContent).toBe("cat file.txt");
    expect(t.querySelector("td strong")?.textContent).toBe("contenuto");
    expect(t.querySelectorAll("tbody tr")[1].textContent).toContain("a | b");
    expect(t.textContent).toContain("🦊");
    view.destroy();
  });

  it("drops a <style> written in a cell", () => {
    const view = mountMd(TABLE.replace("Cosa fa", "<style>.git-panel{display:none}</style>Cosa fa"), 0);
    expect(table(view)).not.toBeNull();
    expect(view.contentDOM.querySelector("style")).toBeNull();
    view.destroy();
  });

  it("shows the raw pipes while the cursor is inside the table", () => {
    const view = mountMd(TABLE, TABLE.indexOf("Cosa fa"));
    expect(table(view)).toBeNull();
    expect(view.contentDOM.textContent).toContain("| Comando | Cosa fa |");
    view.destroy();
  });

  it("renders the table again when the cursor leaves it", () => {
    const view = mountMd(TABLE, TABLE.indexOf("Cosa fa"));
    view.dispatch({ selection: { anchor: TABLE.length } });
    expect(table(view)).not.toBeNull();
    view.destroy();
  });

  it("strips scripts and event handlers from cell HTML", () => {
    const evil = "| a |\n| - |\n| <img src=x onerror=alert(1)><script>alert(2)</script> |\n\nfine";
    const view = mountMd(evil, evil.length);
    const t = table(view)!;
    expect(t).not.toBeNull();
    expect(t.querySelector("script")).toBeNull();
    expect(t.querySelector("img")?.getAttribute("onerror")).toBeNull();
    view.destroy();
  });

  it("leaves pipe text without a delimiter row as plain text", () => {
    const doc = "| non | tabella |\n\naltro";
    const view = mountMd(doc, doc.length);
    expect(table(view)).toBeNull();
    view.destroy();
  });

  it("handles a table at the very end of the note and an edit inside it", () => {
    const doc = "Sopra\n\n| a | b |\n| - | - |\n| 1 | 2 |";
    const view = mountMd(doc, 0);
    expect(table(view)).not.toBeNull();
    expect(() =>
      view.dispatch({
        changes: { from: doc.length - 2, insert: "3" },
        selection: { anchor: doc.length - 1 },
      })
    ).not.toThrow();
    expect(view.state.doc.toString().endsWith("| 23 |")).toBe(true);
    view.destroy();
  });
});

describe("livePreview: tabelle dopo modifiche e spostamenti del cursore", () => {
  const tables = (view: EditorView) =>
    [...view.contentDOM.querySelectorAll(".cm-md-table")].map((t) => t.textContent);

  it("draw the same tables as a freshly opened note", () => {
    let seed = 7;
    const rnd = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    const pieces = ["| a | b |\n", "| --- | --- |\n", "| 1 | 2 |", "\n", "\n\n", "x", "> ", "- ", "**c**", "```\n", "~~~\n", "<div>\n", "---\n", "    ", "|"];
    const start = "Testo\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n> | q |\n> | - |\n> | r |\n\nfine";
    const view = mountMd(start, 0);
    for (let i = 0; i < 300; i++) {
      const len = view.state.doc.length;
      const a = rnd(len + 1);
      // Past ~300 characters jsdom draws only part of the note: shrink it instead.
      const kind = len > 300 ? 1 : rnd(3);
      if (kind === 0) view.dispatch({ changes: { from: a, insert: pieces[rnd(pieces.length)] } });
      else if (kind === 1 && len > 0) view.dispatch({ changes: { from: a, to: Math.min(len, a + rnd(5)) } });
      else view.dispatch({ selection: { anchor: a, head: Math.min(len, a + rnd(3)) } });
      const sel = view.state.selection.main;
      const fresh = mountMd(view.state.doc.toString(), 0);
      fresh.dispatch({ selection: { anchor: sel.anchor, head: sel.head } });
      expect(tables(view), `step ${i}: ${JSON.stringify(view.state.doc.toString())}`).toEqual(tables(fresh));
      fresh.destroy();
    }
    view.destroy();
  });

  it("typing away from tables does not walk the whole note", () => {
    const filler = Array.from({ length: 40 }, (_, k) => `riga ${k}`).join("\n");
    const view = mountMd(`| a |\n| - |\n| 1 |\n\n${filler}`, 30);
    // Tree.prototype, without importing @lezer/common, which is not a direct dependency.
    const walk = vi.spyOn(Object.getPrototypeOf(syntaxTree(view.state)), "iterate");
    const at = view.state.doc.length;
    view.dispatch({ changes: { from: at, insert: "x" }, selection: { anchor: at + 1 } });
    view.dispatch({ changes: { from: 25, insert: "y" }, selection: { anchor: 26 } });
    const whole = walk.mock.calls.filter(([spec]) => (spec as { from?: number }).from === undefined);
    expect(whole).toHaveLength(0);
    expect(tables(view)).toHaveLength(1);
    walk.mockRestore();
    view.destroy();
  });
});

describe("cellOffset", () => {
  it("finds each cell after a leading pipe", () => {
    const row = "| ab | cd | ef |";
    expect(cellOffset(row, 0)).toBe(row.indexOf("ab"));
    expect(cellOffset(row, 1)).toBe(row.indexOf("cd"));
    expect(cellOffset(row, 2)).toBe(row.indexOf("ef"));
  });

  it("handles rows without a leading pipe", () => {
    const row = "ab | cd";
    expect(cellOffset(row, 0)).toBe(0);
    expect(cellOffset(row, 1)).toBe(row.indexOf("cd"));
  });

  it("skips escaped pipes inside a cell", () => {
    const row = "| `a \\| b` | cd |";
    expect(cellOffset(row, 1)).toBe(row.indexOf("cd"));
  });

  it("lands inside an empty cell", () => {
    const row = "| ab | |";
    // Right before the closing pipe, so typing fills the cell.
    expect(cellOffset(row, 1)).toBe(row.length - 1);
  });

  it("falls back to the end of the line past the last cell", () => {
    const row = "| ab |";
    expect(cellOffset(row, 5)).toBe(row.length);
    expect(cellOffset("", 0)).toBe(0);
  });

  it("copes with emoji, tabs and indentation", () => {
    const row = "  |\t🦊 volpe\t| cd |";
    expect(cellOffset(row, 0)).toBe(row.indexOf("🦊"));
    expect(cellOffset(row, 1)).toBe(row.indexOf("cd"));
  });
});

describe("livePreview: clic su una cella", () => {
  const DOC = ["Sopra", "", "| Comando | Cosa fa |", "| --- | --- |", "| `cp a b` | Copia |", "| `mv a b` | Sposta |", "", "Sotto"].join("\n");

  const press = (view: EditorView, selector: string) => {
    const el = view.contentDOM.querySelectorAll<HTMLElement>(selector);
    return (i: number) =>
      el[i].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
  };

  it("puts the cursor in the clicked body cell and shows the source", () => {
    const view = mountMd(DOC, 0);
    press(view, ".cm-md-table td")(3); // second body row, second column
    expect(view.state.selection.main.head).toBe(DOC.indexOf("Sposta"));
    expect(view.contentDOM.querySelector(".cm-md-table")).toBeNull();
    view.destroy();
  });

  it("puts the cursor in the clicked header cell", () => {
    const view = mountMd(DOC, 0);
    press(view, ".cm-md-table th")(1);
    expect(view.state.selection.main.head).toBe(DOC.indexOf("Cosa fa"));
    view.destroy();
  });

  it("survives a double click on the same cell", () => {
    const view = mountMd(DOC, 0);
    const click = press(view, ".cm-md-table td");
    click(0);
    // The table is now source text: the second press hits a detached cell.
    expect(() => click(0)).not.toThrow();
    expect(view.state.selection.main.head).toBe(DOC.indexOf("`cp a b`"));
    view.destroy();
  });
});

describe("livePreview: task checkboxes", () => {
  const DOC = "- [ ] uno\n- [x] due\n- [X] tre\n\nfine";
  const boxes = (view: EditorView) =>
    Array.from(view.contentDOM.querySelectorAll<HTMLInputElement>("input.cm-task"));

  it("draws a checkbox for each task off the cursor line, ticked as in the text", () => {
    const view = mountMd(DOC);
    expect(boxes(view).map((b) => b.checked)).toEqual([false, true, true]);
    view.destroy();
  });

  it("a click ticks the task in the text, and a second click unticks it", () => {
    const view = mountMd(DOC);
    boxes(view)[0].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    expect(view.state.doc.line(1).text).toBe("- [x] uno");
    boxes(view)[0].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    expect(view.state.doc.line(1).text).toBe("- [ ] uno");
    // The capital X counts as ticked too, and unticking writes a space.
    boxes(view)[2].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    expect(view.state.doc.line(3).text).toBe("- [ ] tre");
    view.destroy();
  });

  it("the cursor's line keeps the brackets so they can be edited", () => {
    const view = mountMd(DOC, 3);
    expect(boxes(view)).toHaveLength(2);
    expect(lines(view)[0].textContent).toBe("- [ ] uno");
    view.destroy();
  });

  it("brackets that are not a task stay text", () => {
    const view = mountMd("testo [ ] qui\n\n`- [ ] codice`\n\nfine");
    expect(boxes(view)).toHaveLength(0);
    view.destroy();
  });
});

describe("livePreview: embed dopo modifiche e spostamenti del cursore", () => {
  const embeds = (view: EditorView) =>
    [...view.contentDOM.querySelectorAll<HTMLElement>(":scope > [class*='embed']")].map(
      (e) => `${e.className}|${e.querySelector("iframe")?.getAttribute("src") ?? e.textContent}`
    );

  it("draw the same embeds as a freshly opened note", () => {
    let seed = 11;
    const rnd = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    const pieces = ["```embed\n", "https://www.figma.com/design/abc/X\n", "```\n", "```", "\n", "x", "html\n", "embed"];
    const start = "Testo\n\n```embed\nhttps://www.figma.com/design/abc/Uno\n```\n\nmezzo\n\n```embed\nnon un url\n```\nfine";
    const { view } = mount(start);
    for (let i = 0; i < 300; i++) {
      const len = view.state.doc.length;
      const a = rnd(len + 1);
      // Past ~300 characters jsdom draws only part of the note: shrink it instead.
      const kind = len > 300 ? 1 : rnd(3);
      if (kind === 0) view.dispatch({ changes: { from: a, insert: pieces[rnd(pieces.length)] } });
      else if (kind === 1 && len > 0) view.dispatch({ changes: { from: a, to: Math.min(len, a + rnd(6)) } });
      else view.dispatch({ selection: { anchor: a } });
      const fresh = mount(view.state.doc.toString()).view;
      fresh.dispatch({ selection: { anchor: view.state.selection.main.head } });
      expect(embeds(view), `step ${i}: ${JSON.stringify(view.state.doc.toString())}`).toEqual(embeds(fresh));
      fresh.destroy();
    }
    view.destroy();
  });

  it("a cursor move does not read the whole note again", () => {
    const { view } = mount(NOTE + "\n\naltro\n\npiù sotto");
    const read = vi.spyOn(view.state.doc, "toString");
    view.dispatch({ selection: { anchor: view.state.doc.length } });
    view.dispatch({ selection: { anchor: view.state.doc.length - 3 } });
    view.dispatch({ selection: { anchor: NOTE.indexOf("https://") } }); // into the block: source shows
    expect(embeds(view)).toEqual([]);
    view.dispatch({ selection: { anchor: 0 } });
    expect(embeds(view)).toHaveLength(1);
    expect(read).not.toHaveBeenCalled();
    view.destroy();
  });
});

describe("livePreview con i titoli", () => {
  // Bug: after a far jump (a split that restores the scroll, the outline) the
  // marks of the headings showed. The plugin had built its decorations before
  // the parser reached that part of the note, and did not look again when the
  // tree arrived, on a transaction of its own.
  it.fails("hides the marks of a heading the parser reaches after the editor is shown", async () => {
    // jsdom has no layout: CodeMirror's measure cycle throws without the first,
    // and sees no line without the second.
    Object.defineProperty(Range.prototype, "getClientRects", { configurable: true, value: () => [] });
    const rect = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      return this.classList.contains("cm-content") ? new DOMRect(0, 0, 500, 300) : new DOMRect();
    });
    // Long lines, so that the heading is in view and past the first 3000 characters.
    const doc = ["# Nota", ...Array.from({ length: 10 }, () => "x".repeat(310)), "## In ritardo", "testo", "fine"].join("\n");
    const parent = document.createElement("div");
    document.body.appendChild(parent);
    const view = new EditorView({
      state: EditorState.create({ doc, extensions: [noteLanguage(), ...livePreview(() => "")] }),
      parent,
    });
    const heading = () =>
      [...view.dom.querySelectorAll(".cm-line")].map((l) => l.textContent).find((t) => t?.includes("In ritardo"));
    try {
      // CodeMirror parses only the first 3000 characters before showing
      // anything: the heading is in view, but its mark still shows.
      expect(heading()).toContain("##");
      await vi.waitFor(() => expect(syntaxTree(view.state).length).toBe(doc.length), { timeout: 3000 });
      expect(heading()).not.toContain("##");
    } finally {
      view.destroy();
      delete (Range.prototype as unknown as Record<string, unknown>).getClientRects;
      rect.mockRestore();
    }
  });
});
