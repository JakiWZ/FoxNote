// Obsidian-style "live preview": render Markdown formatting inline while
// editing, and hide the syntax markers (#, **, `, >) on every line except the
// one the cursor is on.
import { RangeSetBuilder, StateField, type EditorState, type Text, type Transaction } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from "@codemirror/view";
import { marked } from "marked";
import DOMPurify from "dompurify";
import { EMBED_FENCE, frameSandbox, lastFenceEnd, resolveEmbed } from "../../lib/embeds";
import { browserLink, loadGist, loadLinkCard, loadPdf, loadPost, loadVideoCard } from "./embedCards";
import { syntaxTree, HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { tags as t } from "@lezer/highlight";

// Lezer-markdown node names for the punctuation we want to fold away.
const MARK_NODES = new Set([
  "HeaderMark",
  "EmphasisMark",
  "StrikethroughMark",
  "CodeMark",
  "QuoteMark",
  "LinkMark",
]);

const hideMark = Decoration.replace({});

/** A "[ ]" / "[x]" task marker drawn as a checkbox; a click flips it in the text. */
class TaskWidget extends WidgetType {
  constructor(readonly checked: boolean) {
    super();
  }
  eq(other: TaskWidget) {
    return other.checked === this.checked;
  }
  ignoreEvent() {
    return true;
  }
  toDOM(view: EditorView) {
    const box = document.createElement("input");
    box.type = "checkbox";
    box.className = "cm-task";
    box.checked = this.checked;
    box.addEventListener("mousedown", (event) => {
      event.preventDefault(); // keep the cursor where it is
      const at = view.posAtDOM(box) + 1; // the character between the brackets
      const ticked = /[xX]/.test(view.state.sliceDoc(at, at + 1));
      view.dispatch({ changes: { from: at, to: at + 1, insert: ticked ? " " : "x" } });
    });
    return box;
  }
}
const hrLine = Decoration.line({ class: "cm-hr" });

const hideMarksPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    tree: ReturnType<typeof syntaxTree>;
    constructor(view: EditorView) {
      this.tree = syntaxTree(view.state);
      this.decorations = this.build(view);
    }
    update(u: ViewUpdate) {
      const tree = syntaxTree(u.state);
      // The tree also arrives on its own, after a far jump: as CodeMirror's own highlighter, look again.
      if (u.docChanged || u.selectionSet || u.viewportChanged || tree !== this.tree) {
        this.tree = tree;
        this.decorations = this.build(u.view);
      }
    }
    build(view: EditorView): DecorationSet {
      const builder = new RangeSetBuilder<Decoration>();
      const { doc } = view.state;
      const cursorLine = doc.lineAt(view.state.selection.main.head).number;
      for (const { from, to } of view.visibleRanges) {
        syntaxTree(view.state).iterate({
          from,
          to,
          enter: (node) => {
            const isHr = node.name === "HorizontalRule";
            const isTask = node.name === "TaskMarker";
            if (!isHr && !isTask && !MARK_NODES.has(node.name)) return;
            // Keep markers visible on the active line so editing feels natural.
            const line = doc.lineAt(node.from);
            if (line.number === cursorLine) return;
            if (isTask) {
              const checked = /[xX]/.test(doc.sliceString(node.from + 1, node.from + 2));
              builder.add(node.from, node.to, Decoration.replace({ widget: new TaskWidget(checked) }));
              return;
            }
            if (isHr) builder.add(line.from, line.from, hrLine);
            let end = node.to;
            // "# Title": hide the space too, or the title starts indented.
            if (node.name === "HeaderMark" && doc.sliceString(end, end + 1) === " ") end++;
            if (end > node.from) builder.add(node.from, end, hideMark);
          },
        });
      }
      return builder.finish();
    }
  },
  { decorations: (v) => v.decorations }
);

// ---- Embeds rendered inline while editing ----

/** Replaces a ```embed block with the live content, like Preview does. */
class EmbedWidget extends WidgetType {
  constructor(
    readonly url: string,
    readonly toLocalSrc: (p: string) => string,
    // URLs the user already loaded in this editor: they come back loaded when
    // the widget is rebuilt (cursor in and out of the block).
    readonly loaded: Set<string>,
    readonly memorySaver: boolean
  ) {
    super();
  }
  eq(other: EmbedWidget) {
    return other.url === this.url;
  }
  // Iframes must not be torn down and rebuilt on unrelated updates: that would
  // reload the remote content (and restart any video) while typing.
  ignoreEvent() {
    return true;
  }
  toDOM() {
    const r = resolveEmbed(this.url, this.toLocalSrc);
    const wrap = document.createElement("div");
    if (!r) {
      wrap.className = "embed-card embed-invalid";
      wrap.textContent = `Embed non valido: ${this.url}`;
      return wrap;
    }
    const load = () => {
      this.loaded.add(this.url);
      // A PDF is framed only from a file Rust checked: a copy in the app cache.
      if (r.kind === "pdf") return void loadPdf(wrap, r.href);
      const frame = document.createElement("iframe");
      frame.src = r.src;
      frame.loading = "lazy";
      frame.setAttribute("sandbox", frameSandbox(r));
      frame.setAttribute("allow", "fullscreen; clipboard-write");
      wrap.replaceChildren(frame);
    };
    if (r.kind === "post") {
      wrap.className = "embed-card embed-post";
      void loadPost(wrap, r.src, r.href);
      return wrap;
    }
    if (r.kind === "gist") {
      wrap.className = "embed-card embed-gist";
      void loadGist(wrap, r.src, r.href);
      return wrap;
    }
    if (r.kind === "link-card" || r.kind === "video-card") {
      const card = document.createElement("div");
      card.className = `embed-card ${r.kind === "video-card" ? "embed-video-card" : "embed-link"}`;
      void (r.kind === "video-card" ? loadVideoCard(card, r.href, r.src) : loadLinkCard(card, r.href));
      if (!r.src || r.kind === "video-card") return card;
      // Unknown domain: CSP frame-src would block it in a frame, so it opens outside.
      wrap.className = "embed-unknown";
      wrap.append(card, browserLink("embed-load", "Apri nel browser", r.href));
      return wrap;
    }
    wrap.className = `embed-box embed-${r.aspect}`;
    // With memory saver on, nothing is fetched until the user asks.
    if (!this.memorySaver || this.loaded.has(this.url)) load();
    else wrap.appendChild(embedPlaceholder(r.provider, this.url, load));
    return wrap;
  }
}

function embedPlaceholder(provider: string, url: string, onLoad: () => void) {
  const box = document.createElement("div");
  box.className = "embed-placeholder";
  const title = document.createElement("div");
  title.className = "embed-card-title";
  title.textContent = provider;
  const host = document.createElement("div");
  host.className = "embed-card-host";
  host.textContent = url.length > 60 ? url.slice(0, 57) + "…" : url;
  const btn = document.createElement("button");
  btn.className = "embed-load";
  btn.textContent = `Carica ${provider}`;
  btn.addEventListener("click", onLoad, { once: true });
  box.append(title, host, btn);
  return box;
}

interface EmbedBlock {
  from: number;
  to: number;
  /** null for a block with nothing to show; kept so edits inside it rescan. */
  url: string | null;
}

function scanEmbeds(state: EditorState): EmbedBlock[] {
  const blocks: EmbedBlock[] = [];
  const doc = state.doc.toString();
  const text = doc.slice(0, lastFenceEnd(doc));
  EMBED_FENCE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = EMBED_FENCE.exec(text))) {
    const url = m[1].split("\n").map((l) => l.trim()).find(Boolean);
    const shown = url && url.toLowerCase() !== "html" ? url : null;
    blocks.push({ from: m.index, to: m.index + m[0].length, url: shown });
  }
  return blocks;
}

/** Can this edit create, end or change an embed block? Otherwise blocks only shift. */
function touchesEmbeds(tr: Transaction, blocks: EmbedBlock[]): boolean {
  let hit = false;
  tr.changes.iterChangedRanges((fromA, toA, fromB, toB) => {
    if (hit) return;
    const lines = (doc: Text, from: number, to: number) => doc.sliceString(doc.lineAt(from).from, doc.lineAt(to).to);
    hit =
      blocks.some((b) => fromA <= b.to && toA >= b.from) ||
      lines(tr.startState.doc, fromA, toA).includes("```") ||
      lines(tr.state.doc, fromB, toB).includes("```");
  });
  return hit;
}

interface EmbedState {
  blocks: EmbedBlock[];
  /** The block holding the cursor, which shows its source; -1 for none. */
  inside: number;
  deco: DecorationSet;
}

/**
 * Block decorations change line heights, so CodeMirror requires them to come
 * from a state field — providing them from a ViewPlugin throws at render time.
 */
function embedField(toLocalSrc: (p: string) => string, memorySaver: boolean) {
  const loaded = new Set<string>();
  const make = (blocks: EmbedBlock[], cursor: number): EmbedState => {
    const inside = blocks.findIndex((b) => cursor >= b.from && cursor <= b.to);
    const builder = new RangeSetBuilder<Decoration>();
    blocks.forEach((b, i) => {
      if (i === inside || !b.url) return;
      const widget = new EmbedWidget(b.url, toLocalSrc, loaded, memorySaver);
      builder.add(b.from, b.to, Decoration.replace({ widget, block: true }));
    });
    return { blocks, inside, deco: builder.finish() };
  };
  const field = StateField.define<EmbedState>({
    create: (state) => make(scanEmbeds(state), state.selection.main.head),
    update: (value, tr) => {
      const cursor = tr.state.selection.main.head;
      if (!tr.docChanged) {
        const inside = value.blocks.findIndex((b) => cursor >= b.from && cursor <= b.to);
        return inside === value.inside ? value : make(value.blocks, cursor);
      }
      // Rescanning reads the whole note: on a big one that is most of a keystroke.
      const blocks = touchesEmbeds(tr, value.blocks)
        ? scanEmbeds(tr.state)
        : value.blocks.map((b) => ({ ...b, from: tr.changes.mapPos(b.from), to: tr.changes.mapPos(b.to) }));
      return make(blocks, cursor);
    },
    provide: (f) => EditorView.decorations.from(f, (v) => v.deco),
  });
  return field;
}

// ---- Tables rendered while editing ----

/** Draws a GFM table with the same Markdown + sanitizer as Preview. */
class TableWidget extends WidgetType {
  constructor(readonly src: string) {
    super();
  }
  eq(other: TableWidget) {
    return other.src === this.src;
  }
  // Clicks are handled in toDOM, so the editor must not move the cursor too.
  ignoreEvent() {
    return true;
  }
  toDOM(view: EditorView) {
    const wrap = document.createElement("div");
    wrap.className = "cm-md-table";
    wrap.innerHTML = DOMPurify.sanitize(marked.parse(this.src, { async: false }) as string, {
      FORBID_TAGS: ["style", "form"], // as in Preview
    });
    // A click puts the cursor in the clicked cell's source, which makes the
    // table show its Markdown for editing.
    wrap.addEventListener("mousedown", (event) => {
      if (!wrap.isConnected) return;
      event.preventDefault();
      const { doc } = view.state;
      const first = doc.lineAt(view.posAtDOM(wrap));
      let anchor = first.from;
      const cell = (event.target as HTMLElement).closest("td, th") as HTMLTableCellElement | null;
      const row = cell?.parentElement as HTMLTableRowElement | undefined;
      if (cell && row) {
        // Rendered row 1 is source line 3: line 2 is the "| --- |" delimiter.
        const n = first.number + (row.rowIndex === 0 ? 0 : row.rowIndex + 1);
        if (n <= doc.lines) {
          const line = doc.line(n);
          anchor = line.from + cellOffset(line.text, cell.cellIndex);
        }
      }
      view.dispatch({ selection: { anchor } });
      view.focus();
    });
    return wrap;
  }
}

/** Offset in a table row's source where cell `col` starts (end of line if absent). */
export function cellOffset(text: string, col: number): number {
  const pipes: number[] = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\\") i++;
    else if (text[i] === "|") pipes.push(i);
  }
  const leading = /^\s*\|/.test(text);
  const index = leading ? col : col - 1;
  let start = index < 0 ? 0 : index < pipes.length ? pipes[index] + 1 : text.length;
  // Skip padding, but stop at the next pipe so an empty cell can be typed into.
  while (start < text.length && /[ \t]/.test(text[start])) start++;
  return start;
}

// Blocks that never hold a table: walking their inline nodes was half the
// cost of a scan, paid on every key and cursor move.
const NO_TABLES = new Set([
  "Paragraph", "ATXHeading1", "ATXHeading2", "ATXHeading3", "ATXHeading4", "ATXHeading5",
  "ATXHeading6", "SetextHeading1", "SetextHeading2", "FencedCode", "CodeBlock", "HTMLBlock",
  "CommentBlock", "LinkReference", "HorizontalRule",
]);

/** Does a table overlap `from`..`to`, edges included? */
function touchesTable(state: EditorState, from: number, to: number): boolean {
  let hit = false;
  syntaxTree(state).iterate({
    from: Math.max(0, from - 1),
    to: Math.min(state.doc.length, to + 1),
    enter: (node) => {
      if (hit || NO_TABLES.has(node.name)) return false;
      if (node.name === "Table") {
        hit = node.from <= to && node.to >= from;
        return false;
      }
    },
  });
  return hit;
}

function buildTableDecos(state: EditorState): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const { from: selFrom, to: selTo } = state.selection.main;
  syntaxTree(state).iterate({
    enter: (node) => {
      if (NO_TABLES.has(node.name)) return false;
      if (node.name !== "Table") return;
      // Show the source again when the cursor or selection touches the table.
      if (selFrom <= node.to && selTo >= node.from) return false;
      const src = state.doc.sliceString(node.from, node.to);
      builder.add(
        node.from,
        node.to,
        Decoration.replace({ widget: new TableWidget(src), block: true })
      );
      return false;
    },
  });
  return builder.finish();
}

/**
 * Can this edit make, change or swallow a table? Tables are rows with pipes;
 * a fence, an HTML block or front matter ("---" on line 1) can swallow one.
 * The line before and after count too: a row next to the edit may join it.
 */
function touchesTables(tr: Transaction): boolean {
  let hit = false;
  const near = (doc: Text, from: number, to: number) => {
    const first = Math.max(1, doc.lineAt(from).number - 1);
    const last = Math.min(doc.lines, doc.lineAt(to).number + 1);
    return first === 1 || /[|`~<]/.test(doc.sliceString(doc.line(first).from, doc.line(last).to));
  };
  tr.changes.iterChangedRanges((fromA, toA, fromB, toB) => {
    hit ||= near(tr.startState.doc, fromA, toA) || near(tr.state.doc, fromB, toB);
  });
  return hit;
}

// A state field for the same reason as embedField: block decorations.
const tableField = StateField.define<DecorationSet>({
  create: buildTableDecos,
  update: (deco, tr) => {
    // An edit away from tables only shifts them: walking the whole tree for
    // them was a large part of every keystroke on a big note.
    if (tr.docChanged && !touchesTables(tr)) deco = deco.map(tr.changes);
    // The tree also grows without edits, as the background parser advances.
    else if (tr.docChanged || syntaxTree(tr.startState) !== syntaxTree(tr.state)) {
      return buildTableDecos(tr.state);
    }
    // A cursor move changes something only when it enters or leaves a table.
    const was = tr.startState.selection.main.map(tr.changes); // in the new document
    const is = tr.state.selection.main;
    return tr.selection &&
      (touchesTable(tr.state, was.from, was.to) || touchesTable(tr.state, is.from, is.to))
      ? buildTableDecos(tr.state)
      : deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

// Visual styling for the rendered formatting.
const mdHighlight = HighlightStyle.define([
  { tag: t.heading1, fontSize: "1.8em", fontWeight: "700", lineHeight: "1.4" },
  { tag: t.heading2, fontSize: "1.5em", fontWeight: "700", lineHeight: "1.4" },
  { tag: t.heading3, fontSize: "1.25em", fontWeight: "700" },
  { tag: [t.heading4, t.heading5, t.heading6], fontWeight: "700" },
  { tag: t.strong, fontWeight: "700" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.strikethrough, textDecoration: "line-through" },
  { tag: t.monospace, fontFamily: "var(--font-mono)", fontSize: ".9em" },
  { tag: t.link, color: "var(--link)" },
  { tag: t.url, color: "var(--text-muted)" },
  { tag: t.quote, color: "var(--text-muted)", fontStyle: "italic" },
  { tag: t.list, color: "var(--text)" },
]);

// Obsidian keeps headings in the text colour. A separate style because within
// one style only the most specific tag rule applies (heading1 beats heading),
// and a class because an inline colour ties with oneDark's red and loses.
const headingColour = HighlightStyle.define([
  {
    tag: [t.heading, t.heading1, t.heading2, t.heading3, t.heading4, t.heading5, t.heading6],
    class: "cm-md-heading",
  },
]);

/** `toLocalSrc` resolves vault-relative paths (PDFs) for the WebView. */
export const livePreview = (toLocalSrc: (p: string) => string, memorySaver = false) => [
  syntaxHighlighting(mdHighlight),
  syntaxHighlighting(headingColour),
  hideMarksPlugin,
  embedField(toLocalSrc, memorySaver),
  tableField,
];
