import { afterEach, describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { history, historyKeymap, insertNewline, undo } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { pasteAs } from "./pasteAs";

const views: EditorView[] = [];
afterEach(() => views.splice(0).forEach((v) => v.destroy()));

function setup(doc = "", anchor = doc.length, head = anchor) {
  const view = new EditorView({
    state: EditorState.create({
      doc,
      selection: { anchor, head },
      // The real editor parses Markdown: code detection reads its syntax tree.
      extensions: [history(), keymap.of(historyKeymap), markdown({ base: markdownLanguage }), pasteAs()],
    }),
    parent: document.body,
  });
  views.push(view);
  return view;
}

function paste(view: EditorView, text: string, items: { type: string }[] = []) {
  const ev = new Event("paste", { bubbles: true, cancelable: true }) as Event & {
    clipboardData: unknown;
  };
  ev.clipboardData = { getData: () => text, items };
  view.contentDOM.dispatchEvent(ev);
  return ev;
}

const labels = (v: EditorView) =>
  [...v.dom.querySelectorAll(".cm-paste-menu [role=option]")].map((b) => b.textContent);
const pick = (v: EditorView, label: string) =>
  ([...v.dom.querySelectorAll(".cm-paste-menu [role=option]")].find((b) => b.textContent === label) as HTMLElement).click();

describe("pasteAs", () => {
  it("offers URL, Link, Embed YouTube and Scheda for a YouTube link", () => {
    const v = setup();
    paste(v, "https://youtu.be/dQw4w9WgXcQ");
    expect(v.state.doc.toString()).toBe("https://youtu.be/dQw4w9WgXcQ");
    expect(labels(v)).toEqual(["URL", "Link", "Embed YouTube", "Scheda"]);
  });

  it("has no Embed entry for a GitHub repo or example.com", () => {
    const v = setup();
    paste(v, "https://github.com/foo/bar");
    expect(labels(v)).toEqual(["URL", "Link", "Scheda"]);
    const w = setup();
    paste(w, "  https://example.com/page \n");
    expect(labels(w)).toEqual(["URL", "Link", "Scheda"]);
    expect(w.state.doc.toString()).toBe("https://example.com/page");
  });

  it.each([
    "hello world",
    "https://example.com and more",
    "javascript:alert(1)",
    "ftp://example.com/x",
    "https://a.com\nhttps://b.com",
    "",
  ])("opens no menu for %j", (text) => {
    const v = setup();
    paste(v, text);
    expect(labels(v)).toEqual([]);
  });

  it("opens no menu inside a fenced code or embed block", () => {
    const doc = "```embed\n";
    const v = setup(doc);
    paste(v, "https://example.com");
    expect(labels(v)).toEqual([]);
  });

  it.each([
    ["at the end of the opening fence line", "```embed", 8],
    ["inside a ~~~ block that contains a ``` line", "~~~\n```\n", 8],
    ["inside inline code", "use `ab` here", 6],
  ])("opens no menu %s", (_name, doc, at) => {
    const v = setup(doc, at);
    paste(v, "https://example.com");
    expect(labels(v)).toEqual([]);
  });

  it("opens the menu after a closed fence", () => {
    const v = setup("```\ncode\n```\n");
    paste(v, "https://example.com");
    expect(labels(v)).toEqual(["URL", "Link", "Scheda"]);
  });

  it("opens no menu for a URL with a backtick, which would break the embed block", () => {
    const v = setup();
    paste(v, "https://example.com/a```b");
    expect(labels(v)).toEqual([]);
  });

  it("Link keeps the Markdown valid for IPv6 hosts and parentheses", () => {
    const v = setup();
    paste(v, "http://[::1]:8080/a");
    pick(v, "Link");
    expect(v.state.doc.toString()).toBe("[::1](http://[::1]:8080/a)");
    const w = setup();
    paste(w, "https://en.wikipedia.org/wiki/Foo_(bar");
    pick(w, "Link");
    expect(w.state.doc.toString()).toBe("[en.wikipedia.org](https://en.wikipedia.org/wiki/Foo_%28bar)");
  });

  it("a second paste while the menu is open points assistive tech at the new list", () => {
    const v = setup();
    paste(v, "https://example.com/a");
    paste(v, "https://example.com/b");
    const list = v.dom.querySelector(".cm-paste-menu")!;
    expect(v.contentDOM.getAttribute("aria-controls")).toBe(list.id);
  });

  it("Link wraps the host", () => {
    const v = setup("see ");
    paste(v, "https://www.example.com/a");
    pick(v, "Link");
    expect(v.state.doc.toString()).toBe("see [www.example.com](https://www.example.com/a)");
    expect(labels(v)).toEqual([]);
  });

  // The cursor must leave the closing fence: on it, Live keeps showing the raw source.
  const cursorLine = (v: EditorView) => v.state.doc.lineAt(v.state.selection.main.head);

  it("Embed at the end of the note adds a newline and puts the cursor below the block", () => {
    const v = setup();
    paste(v, "https://youtu.be/dQw4w9WgXcQ");
    pick(v, "Embed YouTube");
    expect(v.state.doc.toString()).toBe("```embed\nhttps://youtu.be/dQw4w9WgXcQ\n```\n");
    expect(cursorLine(v).number).toBe(4);
    undo(v);
    expect(v.state.doc.toString()).toBe("https://youtu.be/dQw4w9WgXcQ");
  });

  it("Embed before an existing newline adds none and puts the cursor on the next line", () => {
    const v = setup("\nafter", 0);
    paste(v, "https://youtu.be/dQw4w9WgXcQ");
    pick(v, "Embed YouTube");
    expect(v.state.doc.toString()).toBe("```embed\nhttps://youtu.be/dQw4w9WgXcQ\n```\nafter");
    expect(cursorLine(v).text).toBe("after");
    expect(v.state.selection.main.head).toBe(cursorLine(v).from);
  });

  it("Scheda produces a card: block, on its own lines inside a paragraph", () => {
    const v = setup("before after", 7);
    paste(v, "https://example.com");
    pick(v, "Scheda");
    expect(v.state.doc.toString()).toBe("before \n```embed\ncard:https://example.com\n```\nafter");
    expect(cursorLine(v).text).toBe("after");
  });

  it("Scheda at the end of a line of text adds a newline after the block", () => {
    const v = setup("see ");
    paste(v, "https://example.com");
    pick(v, "Scheda");
    expect(v.state.doc.toString()).toBe("see \n```embed\ncard:https://example.com\n```\n");
    expect(cursorLine(v).number).toBe(5);
  });

  it("undo restores the plain URL in one step, then removes the paste", () => {
    const v = setup("a ");
    paste(v, "https://example.com");
    pick(v, "Link");
    undo(v);
    expect(v.state.doc.toString()).toBe("a https://example.com");
    undo(v);
    expect(v.state.doc.toString()).toBe("a ");
  });

  it("Escape closes the menu and keeps the URL", () => {
    const v = setup();
    paste(v, "https://example.com");
    v.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(labels(v)).toEqual([]);
    expect(v.state.doc.toString()).toBe("https://example.com");
  });

  it("arrows move and Enter applies", () => {
    const v = setup();
    paste(v, "https://example.com");
    const key = (k: string) =>
      v.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }));
    key("ArrowDown");
    key("Enter");
    expect(v.state.doc.toString()).toBe("[example.com](https://example.com)");
  });

  it("ArrowUp from the first entry wraps to the last", () => {
    const v = setup();
    paste(v, "https://example.com");
    v.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    v.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(v.state.doc.toString()).toBe("```embed\ncard:https://example.com\n```\n");
  });

  it("pasting an image with a URL beside it is left to the editor: no menu", () => {
    const v = setup();
    paste(v, "https://example.com/a.png", [{ type: "image/png" }]);
    expect(labels(v)).toEqual([]);
  });

  // jsdom is not a Mac: Mod-z is Ctrl+Z here, ⌘Z in the app.
  it("Mod-z with the menu open closes it and removes the paste", () => {
    const v = setup("a ");
    paste(v, "https://example.com");
    v.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true }));
    expect(v.state.doc.toString()).toBe("a ");
    expect(labels(v)).toEqual([]);
  });

  it("a click outside closes the menu keeping the URL", () => {
    const v = setup();
    paste(v, "https://example.com");
    document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(labels(v)).toEqual([]);
    expect(v.state.doc.toString()).toBe("https://example.com");
  });

  it("typing after the paste closes the menu", () => {
    const v = setup();
    paste(v, "https://example.com");
    v.dispatch({ changes: { from: v.state.doc.length, insert: "x" } });
    expect(labels(v)).toEqual([]);
  });

  it("pasting over a selection leaves it to lang-markdown, which links the selected text", () => {
    const v = setup("old text", 0, 3);
    paste(v, "https://example.com");
    expect(v.state.doc.toString()).toBe("[old](https://example.com) text");
    expect(labels(v)).toEqual([]);
  });

  it("Enter right after the paste closes the menu and lets the newline through", () => {
    const v = setup();
    paste(v, "https://example.com");
    const ev = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    v.contentDOM.dispatchEvent(ev);
    expect(labels(v)).toEqual([]);
    expect(ev.defaultPrevented).toBe(false);
    expect(v.state.doc.toString()).toBe("https://example.com");
    insertNewline(v);
    expect(v.state.doc.toString()).toBe("https://example.com\n");
  });

  it("choosing URL changes nothing and adds no history entry", () => {
    const v = setup("a ");
    paste(v, "https://example.com");
    pick(v, "URL");
    expect(labels(v)).toEqual([]);
    expect(v.state.doc.toString()).toBe("a https://example.com");
    undo(v);
    expect(v.state.doc.toString()).toBe("a ");
  });

  it("closes when the editor loses focus", () => {
    const v = setup();
    paste(v, "https://example.com");
    v.contentDOM.dispatchEvent(new FocusEvent("blur"));
    expect(v.dom.querySelector(".cm-paste-menu")).toBeNull();
    expect(v.state.doc.toString()).toBe("https://example.com");
  });

  it("exposes a listbox and the active option to assistive tech, removed on close", () => {
    const v = setup();
    paste(v, "https://example.com");
    const list = v.dom.querySelector("[role=listbox]")!;
    const opts = [...v.dom.querySelectorAll("[role=option]")];
    expect(opts.map((o) => o.getAttribute("aria-selected"))).toEqual(["true", "false", "false"]);
    expect(v.contentDOM.getAttribute("aria-activedescendant")).toBe(opts[0].id);
    expect(v.contentDOM.getAttribute("aria-controls")).toBe(list.id);
    v.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    const after = [...v.dom.querySelectorAll("[role=option]")];
    expect(after[1].getAttribute("aria-selected")).toBe("true");
    expect(v.contentDOM.getAttribute("aria-activedescendant")).toBe(after[1].id);
    v.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(v.contentDOM.hasAttribute("aria-activedescendant")).toBe(false);
  });

  it("keeps the same tooltip element while arrowing", () => {
    const v = setup();
    paste(v, "https://example.com");
    const dom = v.dom.querySelector(".cm-paste-menu");
    v.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(v.dom.querySelector(".cm-paste-menu")).toBe(dom);
  });
});
