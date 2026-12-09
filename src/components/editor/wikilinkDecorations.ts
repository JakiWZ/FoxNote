// Inline decorations for `[[wikilink]]` in the editor: colour them as links
// and stamp a `data-wiki` attribute so the click handler in Editor.tsx can
// follow them on ⌘/Ctrl+click. Mirrors the regex and target-normalisation used
// by Preview.tsx's `replaceWikilinks` so editor and preview resolve the same
// note for the same syntax.
import { StateField, type EditorState } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView } from "@codemirror/view";

/** `[[Target]]`, `[[Target|alias]]`, `[[Target#heading]]` (heading ignored). */
const WIKI_RE = /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g;

function buildWikilinks(
  state: EditorState,
  knownNotes: Set<string>
): DecorationSet {
  // The line the editor cursor is on: there the link shows its raw syntax
  // (brackets visible, text cursor, plain click edits) — Obsidian live-preview.
  // On every other line the link is rendered: brackets and the "target|" part
  // of an alias are hidden via Decoration.replace, leaving only the visible
  // label coloured + underlined, with a pointer cursor and a plain-click open.
  const cursorLine = state.doc.lineAt(state.selection.main.head).number;
  const decos: ReturnType<Decoration["range"]>[] = [];
  const text = state.doc.toString();
  WIKI_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = WIKI_RE.exec(text))) {
    const from = m.index;
    const to = from + m[0].length;
    const targetRaw = String(m[1]);
    // The link target (alias stripped, #heading stripped) is what we navigate to.
    const target = targetRaw.trim().replace(/#.*$/, "");
    if (!target) continue;
    const exists = knownNotes.has(target.toLowerCase());
    const missingClass = exists ? "" : " missing";
    const onCursorLine = state.doc.lineAt(from).number === cursorLine;

    if (onCursorLine) {
      // Raw: keep the whole `[[...]]` visible and editable.
      decos.push(
        Decoration.mark({
          class: "cm-wikilink cm-wikilink-raw" + missingClass,
          attributes: { "data-wiki": target },
        }).range(from, to)
      );
      continue;
    }

    // Rendered: hide `[[` and `]]`.
    decos.push(Decoration.replace({}).range(from, from + 2));
    decos.push(Decoration.replace({}).range(to - 2, to));

    let labelFrom = from + 2;
    const labelTo = to - 2;
    if (m[2] != null) {
      // `[[Target|Alias]]` → show only the alias. Hide the target text and the
      // pipe that precede it, so the visible label is exactly the alias.
      const targetEnd = from + 2 + targetRaw.length;
      decos.push(Decoration.replace({}).range(from + 2, targetEnd + 1));
      labelFrom = targetEnd + 1;
    }
    decos.push(
      Decoration.mark({
        class: "cm-wikilink" + missingClass,
        attributes: { "data-wiki": target },
      }).range(labelFrom, labelTo)
    );
  }
  // Decoration.set requires sorted, non-overlapping ranges.
  return Decoration.set(
    decos.sort((a, b) => a.from - b.from || a.to - b.to),
    true
  );
}

/**
 * Build a StateField that marks `[[wikilink]]` ranges. `getKnownNotes` returns
 * the set of existing note names (lower-case) so missing links can be tinted
 * differently. The field recomputes on doc changes and on cursor moves (so the
 * "raw" styling on the active line tracks the selection); that is enough for
 * the click target (always read live from the DOM) and keeps the `.missing`
 * hint fresh as the user types.
 */
export function wikilinkField(getKnownNotes: () => Set<string>) {
  return StateField.define<DecorationSet>({
    create: (state) => buildWikilinks(state, getKnownNotes()),
    update: (deco, tr) =>
      tr.docChanged || tr.selection
        ? buildWikilinks(tr.state, getKnownNotes())
        : deco.map(tr.changes),
    provide: (f) => EditorView.decorations.from(f),
  });
}
