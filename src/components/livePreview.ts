// Obsidian-style "live preview": render Markdown formatting inline while
// editing, and hide the syntax markers (#, **, `, >) on every line except the
// one the cursor is on.
import { RangeSetBuilder } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
} from "@codemirror/view";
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

const hideMarksPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = this.build(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.selectionSet || u.viewportChanged) {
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
            if (!MARK_NODES.has(node.name)) return;
            // Keep markers visible on the active line so editing feels natural.
            if (doc.lineAt(node.from).number === cursorLine) return;
            if (node.to > node.from) builder.add(node.from, node.to, hideMark);
          },
        });
      }
      return builder.finish();
    }
  },
  { decorations: (v) => v.decorations }
);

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

export const livePreview = [syntaxHighlighting(mdHighlight), hideMarksPlugin];
