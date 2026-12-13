// Inline decorations for `[[wikilink]]` in the editor: colour them as links
// and stamp a `data-wiki` attribute so the click handler in Editor.tsx can
// follow them on ⌘/Ctrl+click. Uses the same target normalisation as
// Preview.tsx's `replaceWikilinks`, so editor and preview resolve the same note.
import { StateField, type EditorState, type Range } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView } from "@codemirror/view";

/** `[[Target]]`, `[[Target|alias]]`, `[[Target#heading]]` (heading ignored).
 *  Unlike the preview, a link never spans lines: that is what lets an edit
 *  rescan only the lines it touched. */
const WIKI_RE = /\[\[([^[\]|\n]+)(?:\|([^[\]\n]+))?\]\]/g;

const raw = (cls: string, target: string) =>
  Decoration.mark({ class: "cm-wikilink cm-wikilink-raw" + cls, attributes: { "data-wiki": target } });
const label = (cls: string, target: string) =>
  Decoration.mark({ class: "cm-wikilink" + cls, attributes: { "data-wiki": target } });
const hide = Decoration.replace({});

/** Decorations for the whole lines covering `from`..`to`. */
function buildLines(
  state: EditorState,
  from: number,
  to: number,
  knownNotes: Set<string>
): Range<Decoration>[] {
  // The line the editor cursor is on: there the link shows its raw syntax
  // (brackets visible, text cursor, plain click edits) — Obsidian live-preview.
  // On every other line the link is rendered: brackets and the "target|" part
  // of an alias are hidden via Decoration.replace, leaving only the visible
  // label coloured + underlined, with a pointer cursor and a plain-click open.
  const cursorLine = state.doc.lineAt(state.selection.main.head).number;
  const decos: Range<Decoration>[] = [];
  for (let pos = from; pos <= to; ) {
    const line = state.doc.lineAt(pos);
    pos = line.to + 1;
    WIKI_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = WIKI_RE.exec(line.text))) {
      const start = line.from + m.index;
      const end = start + m[0].length;
      const targetRaw = String(m[1]);
      // The link target (alias stripped, #heading stripped) is what we navigate to.
      const target = targetRaw.trim().replace(/#.*$/, "");
      if (!target) continue;
      const cls = knownNotes.has(target.toLowerCase().replace(/\.md$/, "")) ? "" : " missing";
      if (line.number === cursorLine) {
        // Raw: keep the whole `[[...]]` visible and editable.
        decos.push(raw(cls, target).range(start, end));
        continue;
      }
      // Rendered: hide `[[` and `]]`.
      decos.push(hide.range(start, start + 2), hide.range(end - 2, end));
      let labelFrom = start + 2;
      if (m[2] != null) {
        // `[[Target|Alias]]` → show only the alias: hide "Target|" too.
        labelFrom = start + 2 + targetRaw.length + 1;
        decos.push(hide.range(start + 2, labelFrom));
      }
      decos.push(label(cls, target).range(labelFrom, end - 2));
    }
  }
  return decos;
}

/**
 * Build a StateField that marks `[[wikilink]]` ranges. `getKnownNotes` returns
 * the set of existing note names (lower-case) so missing links can be tinted
 * differently. A keystroke or a cursor move rescans only the lines it touched
 * (and the lines the cursor left and entered, for the raw styling); a new set
 * of known notes rebuilds the whole note.
 */
export function wikilinkField(getKnownNotes: () => Set<string>) {
  let known = getKnownNotes();
  const all = (state: EditorState) =>
    Decoration.set(buildLines(state, 0, state.doc.length, known), true);
  return StateField.define<DecorationSet>({
    create: (state) => {
      known = getKnownNotes();
      return all(state);
    },
    update: (deco, tr) => {
      const now = getKnownNotes();
      if (now !== known) {
        known = now;
        return all(tr.state);
      }
      const doc = tr.state.doc;
      const oldLine = tr.startState.doc.lineAt(tr.startState.selection.main.head);
      const head = tr.state.selection.main.head;
      if (!tr.docChanged && oldLine.number === doc.lineAt(head).number) return deco;
      const touched: [number, number][] = [[head, head]];
      tr.changes.iterChangedRanges((_fa, _ta, fromB, toB) => touched.push([fromB, toB]));
      touched.push([tr.changes.mapPos(oldLine.from, -1), tr.changes.mapPos(oldLine.to, 1)]);
      deco = deco.map(tr.changes);
      for (const [a, b] of touched) {
        const from = doc.lineAt(a).from;
        const to = doc.lineAt(b).to;
        deco = deco.update({
          filterFrom: from,
          filterTo: to,
          filter: () => false,
          add: buildLines(tr.state, from, to, known),
          sort: true,
        });
      }
      return deco;
    },
    provide: (f) => EditorView.decorations.from(f),
  });
}
