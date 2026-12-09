import { describe, expect, it } from "vitest";
import { EditorState, EditorSelection } from "@codemirror/state";
import { wikilinkField } from "./wikilinkDecorations";

interface Mark {
  from: number;
  to: number;
  cls: string;
  wiki: string;
}
interface Hide {
  from: number;
  to: number;
}

/** Collect mark and hide (replace) decorations for a document. `cursor` places
 *  the editor selection so we can exercise the same-line / different-line rule. */
function decosOf(doc: string, known: string[] = [], cursor = 0) {
  const knownSet = new Set(known.map((k) => k.toLowerCase()));
  const field = wikilinkField(() => knownSet);
  const state = EditorState.create({
    doc,
    extensions: [field],
    selection: EditorSelection.cursor(cursor),
  });
  const marks: Mark[] = [];
  const hides: Hide[] = [];
  state.field(field).between(0, doc.length, (from, to, value) => {
    if (value.spec.class != null) {
      marks.push({
        from,
        to,
        cls: String(value.spec.class),
        wiki: String(value.spec.attributes?.["data-wiki"] ?? ""),
      });
    } else {
      // Decoration.replace({}) — a hidden range (brackets / target|).
      hides.push({ from, to });
    }
  });
  return { marks, hides };
}

describe("wikilinkDecorations — rendered (off cursor line)", () => {
  // Cursor on line 1, link on line 2.
  const DOC = "intro\nvedi [[Foo]] qui";

  it("hides the [[ and ]] brackets, leaving only the label", () => {
    const { marks, hides } = decosOf(DOC, ["foo"], 0);
    expect(marks).toHaveLength(1);
    // The visible label is exactly "Foo" (no brackets).
    expect(DOC.slice(marks[0].from, marks[0].to)).toBe("Foo");
    expect(marks[0].wiki).toBe("Foo");
    expect(marks[0].cls).toBe("cm-wikilink");
    // Two hide ranges: the opening [[ and the closing ]].
    expect(hides).toHaveLength(2);
    expect(DOC.slice(hides[0].from, hides[0].to)).toBe("[[");
    expect(DOC.slice(hides[1].from, hides[1].to)).toBe("]]");
  });

  it("shows only the alias for [[Foo|alias]] and hides Foo| too", () => {
    const doc = "x\n[[Foo|alias]]";
    const { marks, hides } = decosOf(doc, ["foo"], 0);
    expect(doc.slice(marks[0].from, marks[0].to)).toBe("alias");
    expect(marks[0].wiki).toBe("Foo"); // navigation target unchanged
    // 3 hide ranges: [[ , Foo| , ]]
    expect(hides).toHaveLength(3);
    expect(doc.slice(hides[1].from, hides[1].to)).toBe("Foo|");
  });

  it("keeps a #heading in the visible label ([[Foo#sec]] → Foo#sec)", () => {
    const doc = "x\n[[Foo#sec]]";
    const { marks } = decosOf(doc, ["foo"], 0);
    expect(doc.slice(marks[0].from, marks[0].to)).toBe("Foo#sec");
    expect(marks[0].wiki).toBe("Foo");
  });

  it("handles multiple wikilinks", () => {
    const { marks } = decosOf("x\n[[A]] e [[B]]", ["a", "b"], 0);
    expect(marks).toHaveLength(2);
    expect(marks.map((m) => m.wiki).sort()).toEqual(["A", "B"]);
  });
});

describe("wikilinkDecorations — raw (on the cursor's line)", () => {
  it("keeps the whole [[Foo]] visible and marks it raw", () => {
    const doc = "[[Foo]] e testo";
    const { marks, hides } = decosOf(doc, ["foo"], 0);
    expect(hides).toHaveLength(0); // nothing hidden
    expect(marks).toHaveLength(1);
    expect(doc.slice(marks[0].from, marks[0].to)).toBe("[[Foo]]");
    expect(marks[0].cls).toContain("cm-wikilink-raw");
    expect(marks[0].wiki).toBe("Foo");
  });

  it("moving the cursor onto the line flips to raw (brackets reappear)", () => {
    const doc = "prima riga\n[[Foo]] qui";
    const offLine = decosOf(doc, ["foo"], 0);
    const onLine = decosOf(doc, ["foo"], doc.indexOf("[[Foo]]") + 2);
    expect(offLine.hides).toHaveLength(2); // brackets hidden off-line
    expect(onLine.hides).toHaveLength(0); // brackets visible on cursor line
    expect(offLine.marks[0].cls).not.toContain("cm-wikilink-raw");
    expect(onLine.marks[0].cls).toContain("cm-wikilink-raw");
  });
});

describe("wikilinkDecorations — missing tint", () => {
  it("marks a link whose target does not exist as missing", () => {
    const { marks } = decosOf("x\n[[Foo]]", [], 0);
    expect(marks[0].cls).toContain("missing");
  });

  it("leaves an existing note without the missing class", () => {
    const { marks } = decosOf("x\n[[Foo]]", ["foo"], 0);
    expect(marks[0].cls).not.toContain("missing");
  });

  it("matches the target case-insensitively", () => {
    const { marks } = decosOf("x\n[[FOO]]", ["foo"], 0);
    expect(marks[0].cls).not.toContain("missing");
  });

  // Clicking [[Foo.md]] opens Foo: it is not a missing note.
  it.fails("takes a target written with .md for the note", () => {
    const { marks } = decosOf("x\n[[Foo.MD|alias]]", ["foo"], 0);
    expect(marks[0].cls).not.toContain("missing");
  });
});

describe("wikilinkDecorations — after edits and cursor moves", () => {
  type Deco = [number, number, string];
  const list = (state: EditorState, field: ReturnType<typeof wikilinkField>) => {
    const out: Deco[] = [];
    state.field(field).between(0, state.doc.length, (from, to, v) => {
      out.push([from, to, `${v.spec.class ?? "hide"}|${v.spec.attributes?.["data-wiki"] ?? ""}`]);
    });
    return out.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2].localeCompare(b[2]));
  };
  const fresh = (state: EditorState, known: Set<string>) => {
    const field = wikilinkField(() => known);
    return list(EditorState.create({ doc: state.doc, selection: state.selection, extensions: [field] }), field);
  };

  it("match a fresh build after many random edits and cursor moves", () => {
    let seed = 42;
    const rnd = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    const pieces = ["[[Foo]]", "[[Bar|alias]]", "[[", "]]", "|", "\n", " testo ", "#", "[[Città 🦊]]", "x"];
    const known = new Set(["foo", "città 🦊"]);
    const field = wikilinkField(() => known);
    let state = EditorState.create({ doc: "uno [[Foo]]\ndue [[Bar|b]]\ntre", extensions: [field] });
    for (let i = 0; i < 400; i++) {
      const len = state.doc.length;
      const a = rnd(len + 1);
      const kind = rnd(3);
      if (kind === 0) {
        state = state.update({ changes: { from: a, insert: pieces[rnd(pieces.length)] } }).state;
      } else if (kind === 1 && len > 0) {
        const b = Math.min(len, a + rnd(6));
        state = state.update({ changes: { from: a, to: b } }).state;
      } else {
        state = state.update({ selection: EditorSelection.cursor(a) }).state;
      }
      expect(list(state, field), `step ${i}: ${JSON.stringify(state.doc.toString())}`).toEqual(fresh(state, known));
    }
  });

  it("a new note list updates the missing tint on the next change", () => {
    let known = new Set<string>();
    const field = wikilinkField(() => known);
    let state = EditorState.create({ doc: "a\n[[Foo]]\nb", extensions: [field] });
    expect(list(state, field).some(([, , c]) => c.includes("missing"))).toBe(true);
    known = new Set(["foo"]);
    state = state.update({ selection: EditorSelection.cursor(state.doc.length) }).state;
    expect(list(state, field).some(([, , c]) => c.includes("missing"))).toBe(false);
  });

  it("a link does not span lines", () => {
    const { marks } = decosOf("x\n[[Fo\no]]", ["foo"], 0);
    expect(marks).toHaveLength(0);
  });
});
