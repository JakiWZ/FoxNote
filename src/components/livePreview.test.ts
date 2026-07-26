import { describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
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
