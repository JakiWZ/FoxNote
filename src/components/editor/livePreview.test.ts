import { describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { livePreview } from "./livePreview";

// Regression guard. The embed widget is a *block* decoration, and CodeMirror
// requires those to come from a StateField: providing them from a ViewPlugin
// threw at render time and took the whole app down with an error screen.
// Typecheck and the other tests stayed green, so only mounting a real view
// catches it.

const NOTE = [
  "# Nota",
  "",
  "```embed",
  "https://gist.github.com/octocat/aa5a315d61ae9438b18d",
  "```",
  "",
  "Testo dopo.",
].join("\n");

function mount(doc: string) {
  const parent = document.createElement("div");
  document.body.appendChild(parent);
  const view = new EditorView({
    state: EditorState.create({
      doc,
      extensions: livePreview((p) => `asset://localhost/${p}`),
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
        markdown({ base: markdownLanguage }),
        livePreview((p) => `asset://localhost/${p}`),
      ],
    }),
    parent,
  });
  return view;
}

const lines = (view: EditorView) =>
  Array.from(view.contentDOM.querySelectorAll<HTMLElement>(".cm-line"));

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
