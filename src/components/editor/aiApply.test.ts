import { describe, it, expect } from "vitest";
import { EditorState } from "@codemirror/state";
import { selectionTarget, applyAiResult } from "./aiApply";

const make = (doc: string, from = 0, to = from) =>
  EditorState.create({ doc, selection: { anchor: from, head: to } });

describe("aiApply", () => {
  it("selection_target_returns_range_and_text", () => {
    expect(selectionTarget(make("ciao mondo", 5, 10))).toEqual({ from: 5, to: 10, text: "mondo" });
  });

  it("empty_or_blank_selection_is_null", () => {
    expect(selectionTarget(make("ciao mondo", 3))).toBeNull();
    expect(selectionTarget(make("a   \nb", 1, 5))).toBeNull();
  });

  it("replace_swaps_only_the_target", () => {
    const state = make("ciao mondo");
    const spec = applyAiResult(state, { from: 5, to: 10, text: "mondo" }, "🦊 volpe", "replace");
    expect(spec).not.toBeNull();
    const next = state.update(spec!).state;
    expect(next.doc.toString()).toBe("ciao 🦊 volpe");
    expect(next.selection.main.head).toBe(next.doc.length);
  });

  it("below_inserts_after_the_line_with_blank_line", () => {
    const state = make("a\nb c\nd");
    const spec = applyAiResult(state, { from: 2, to: 3, text: "b" }, "RISULTATO", "below");
    const next = state.update(spec!).state;
    expect(next.doc.toString()).toBe("a\nb c\n\nRISULTATO\nd");
    expect(next.selection.main.head).toBe("a\nb c\n\nRISULTATO".length);
  });

  it("apply_refuses_when_text_changed", () => {
    const state = make("ciao mondi");
    expect(applyAiResult(state, { from: 5, to: 10, text: "mondo" }, "x", "replace")).toBeNull();
  });
});
