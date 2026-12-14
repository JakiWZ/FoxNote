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
  it("undo leaves text that came from outside and undoes the local edit", () => {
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

// Going from one pane to two (and back) mounts a new editor for the same note.
describe("Editor — cursor kept across a remount", () => {
  it("a note shown again keeps its selection and scroll", () => {
    const props = { ...base, path: "/v/place.md", content: "uno due tre", onChange: () => {} };
    const first = render(<Editor {...props} />);
    const view = viewOf(first.container);
    act(() => view.dispatch({ selection: { anchor: 4, head: 7 } }));
    view.scrollDOM.scrollTop = 40;
    first.unmount();
    const again = viewOf(render(<Editor {...props} />).container);
    expect(again.state.selection.main.anchor).toBe(4);
    expect(again.state.selection.main.head).toBe(7);
    expect(again.scrollDOM.scrollTop).toBe(40);
  });

  it("a note that got shorter meanwhile puts the cursor at its end", () => {
    const props = { ...base, path: "/v/short.md", onChange: () => {} };
    const first = render(<Editor {...props} content="uno due tre" />);
    const view = viewOf(first.container);
    act(() => view.dispatch({ selection: { anchor: 11, head: 2 } }));
    first.unmount();
    const again = viewOf(render(<Editor {...props} content="uno" />).container);
    expect(again.state.selection.main.anchor).toBe(3);
    expect(again.state.selection.main.head).toBe(2);
  });

  it("another note starts at the top", () => {
    const first = render(<Editor {...base} path="/v/one.md" content="uno due" onChange={() => {}} />);
    act(() => viewOf(first.container).dispatch({ selection: { anchor: 5 } }));
    first.unmount();
    const other = viewOf(render(<Editor {...base} path="/v/two.md" content="uno due" onChange={() => {}} />).container);
    expect(other.state.selection.main.head).toBe(0);
  });
});
