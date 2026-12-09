import { describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import type { CompletionContext } from "@codemirror/autocomplete";
import { wikilinkComplete } from "./wikilinkComplete";

function makeContext(doc: string, pos: number = doc.length): CompletionContext {
  const state = EditorState.create({ doc });
  return {
    state,
    pos,
    explicit: false,
    matchBefore(re: RegExp) {
      const line = state.doc.lineAt(pos);
      const text = line.text.slice(0, pos - line.from);
      const match = re.exec(text);
      if (!match) return null;
      return { from: line.from + match.index, to: pos, text: match[0] };
    },
  } as unknown as CompletionContext;
}

describe("wikilinkComplete", () => {
  const names = ["Daily Note", "Project Plan", "Meeting Notes", "Recipe Ideas"];

  it("returns null with no [[ trigger", () => {
    const source = wikilinkComplete(() => names);
    expect(source(makeContext("hello world"))).toBeNull();
  });

  it("triggers on [[ and lists all notes", () => {
    const source = wikilinkComplete(() => names);
    const result = source(makeContext("[["));
    expect(result).not.toBeNull();
    expect(result!.options.length).toBe(names.length);
  });

  it("filters by typed note name (case-insensitive)", () => {
    const source = wikilinkComplete(() => names);
    const result = source(makeContext("[[proj"));
    expect(result).not.toBeNull();
    expect(result!.options.map((o) => o.label)).toEqual(["Project Plan"]);
  });

  it("returns null once a closing ]] is present", () => {
    const source = wikilinkComplete(() => names);
    const result = source(makeContext("[[Daily Note]]"));
    expect(result).toBeNull();
  });

  it("returns null when nothing matches the typed text", () => {
    const source = wikilinkComplete(() => names);
    const result = source(makeContext("[[zzznotexists"));
    expect(result).toBeNull();
  });
});
