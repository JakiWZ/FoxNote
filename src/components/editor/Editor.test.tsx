import { describe, expect, it, vi } from "vitest";
import { act, render } from "@testing-library/react";
import { useState } from "react";
import { Text } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { undo } from "@codemirror/commands";
import Editor from "./Editor";

const base = {
  path: "/v/a.md",
  dark: true,
  live: false,
  vault: "/v",
  getNoteNames: () => [],
  onSave: () => {},
};

function viewOf(container: HTMLElement): EditorView {
  return EditorView.findFromDOM(container.querySelector(".cm-editor") as HTMLElement)!;
}

describe("Editor — testo esterno e digitazione", () => {
  it("shows text replaced from outside (reload from disk)", () => {
    const { container, rerender } = render(<Editor {...base} content="uno" onChange={() => {}} />);
    rerender(<Editor {...base} content="dal disco" onChange={() => {}} />);
    expect(viewOf(container).state.doc.toString()).toBe("dal disco");
  });

  // Reported as typing, a reload marked the note edited and wrote it again.
  it("text replaced from outside is not reported back as typing", () => {
    const onChange = vi.fn();
    const { rerender } = render(<Editor {...base} content="uno" onChange={onChange} />);
    rerender(<Editor {...base} content="dal disco" onChange={onChange} />);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("keeps the cursor when text is added after it from outside", () => {
    const { container, rerender } = render(<Editor {...base} content="uno due" onChange={() => {}} />);
    const view = viewOf(container);
    act(() => view.dispatch({ selection: { anchor: 3 } }));
    rerender(<Editor {...base} content="uno due tre" onChange={() => {}} />);
    expect(view.state.doc.toString()).toBe("uno due tre");
    expect(view.state.selection.main.head).toBe(3);
  });

  it("typed text reaches the app and stays in the editor", () => {
    const seen: string[] = [];
    function Host() {
      const [text, setText] = useState("ciao");
      return <Editor {...base} content={text} onChange={(t) => { seen.push(t); setText(t); }} />;
    }
    const { container } = render(<Host />);
    const view = viewOf(container);
    act(() => view.dispatch({ changes: { from: 4, insert: " 🦊" } }));
    expect(seen).toEqual(["ciao 🦊"]);
    expect(view.state.doc.toString()).toBe("ciao 🦊");
  });

  it("its own edit coming back is not read again in full", () => {
    function Host() {
      const [text, setText] = useState("ciao");
      return <Editor {...base} content={text} onChange={setText} />;
    }
    const { container } = render(<Host />);
    const view = viewOf(container);
    const toString = vi.spyOn(Text.prototype, "toString");
    act(() => view.dispatch({ changes: { from: 4, insert: "!" } }));
    expect(toString).toHaveBeenCalledTimes(1);
    toString.mockRestore();
  });
  // Same note in two panes: Cmd+Z in one pane reverted the words typed in the other.
  it.fails("undo leaves text that came from outside and undoes the local edit", () => {
    const onChange = vi.fn();
    const { container, rerender } = render(<Editor {...base} content="uno due" onChange={onChange} />);
    const view = viewOf(container);
    act(() => view.dispatch({ changes: { from: 0, insert: "X" } }));
    rerender(<Editor {...base} content="Xuno due tre" onChange={onChange} />);
    act(() => {
      undo(view);
    });
    expect(view.state.doc.toString()).toBe("uno due tre");
    act(() => {
      undo(view);
    });
    expect(view.state.doc.toString()).toBe("uno due tre");
  });
});
