import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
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

// jsdom has no layout. These stand in for the shapes CodeMirror measures, as
// a page of 20-pixel lines, so that its measure cycle runs: that is where it
// restores a scroll.
function pageOfLines() {
  const top = (node: Node | Range) => {
    const origin = node instanceof Range ? node.startContainer : node;
    const line = (origin instanceof Element ? origin : origin.parentElement)?.closest(".cm-line");
    return line?.parentElement ? 20 * [...line.parentElement.children].indexOf(line) : 0;
  };
  const rect = (node: Node | Range) => new DOMRect(0, top(node), 500, 20);
  Object.defineProperty(Range.prototype, "getClientRects", {
    configurable: true,
    value(this: Range) {
      return [rect(this)];
    },
  });
  const shapes = vi
    .spyOn(Element.prototype, "getBoundingClientRect")
    .mockImplementation(function (this: Element) {
      return rect(this);
    });
  const height = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(300);
  return () => {
    delete (Range.prototype as unknown as Record<string, unknown>).getClientRects;
    shapes.mockRestore();
    height.mockRestore();
  };
}

// Going from one pane to two (and back) mounts a new editor for the same note.
describe("Editor — cursor kept across a remount", () => {
  // Long enough to scroll.
  const longNote = "uno\ndue\ntre\nquattro\ncinque\nsei\nsette\notto";
  let closePage: () => void;
  beforeAll(() => (closePage = pageOfLines()));
  afterAll(() => closePage());
  afterEach(() => vi.unstubAllGlobals());
  // The browser scrolls, then tells the editor.
  const scroll = (view: EditorView, top: number) => {
    view.scrollDOM.scrollTop = top;
    view.scrollDOM.dispatchEvent(new Event("scroll"));
  };
  // CodeMirror restores a scroll in its measure cycle, on a later frame.
  const frames = () =>
    act(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));

  it("a note shown again keeps its selection and scroll", async () => {
    const props = { ...base, path: "/v/place.md", content: longNote, onChange: () => {} };
    const first = render(<Editor {...props} />);
    const view = viewOf(first.container);
    act(() => view.dispatch({ selection: { anchor: 4, head: 7 } }));
    // CodeMirror keeps the place in the text, from measured lines.
    await frames();
    scroll(view, 50);
    first.unmount();
    const again = viewOf(render(<Editor {...props} />).container);
    await frames();
    expect(again.state.selection.main.anchor).toBe(4);
    expect(again.state.selection.main.head).toBe(7);
    expect(again.scrollDOM.scrollTop).toBe(50);
  });

  // Bug: the scroll was read in the effect's cleanup, which React runs once
  // the editor is off the page, where a browser reports scrollTop 0.
  it("keeps the scroll seen while the editor was shown", async () => {
    const props = { ...base, path: "/v/away.md", content: longNote, onChange: () => {} };
    const first = render(<Editor {...props} />);
    const view = viewOf(first.container);
    await frames();
    scroll(view, 50);
    // What a browser reports once React has taken the editor off the page.
    view.scrollDOM.scrollTop = 0;
    first.unmount();
    const again = viewOf(render(<Editor {...props} />).container);
    await frames();
    expect(again.scrollDOM.scrollTop).toBe(50);
  });

  // Bug: on the way to a split, the single editor's box closes before it is
  // unmounted; CodeMirror then reports a scroll of 0, which was kept.
  it("ignores the scroll of an editor with nothing left to show", async () => {
    // CodeMirror asks an IntersectionObserver whether the editor is on screen; jsdom has none.
    const onScreen = new Map<Element, (entries: { intersectionRatio: number }[]) => void>();
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(private cb: (entries: { intersectionRatio: number }[]) => void) {}
        observe(el: Element) {
          onScreen.set(el, this.cb);
        }
        unobserve() {}
        disconnect() {}
      }
    );
    const props = { ...base, path: "/v/closing.md", content: longNote, onChange: () => {} };
    const first = render(<Editor {...props} />);
    const view = viewOf(first.container);
    await frames();
    onScreen.get(view.contentDOM)!([{ intersectionRatio: 1 }]);
    scroll(view, 50);
    // Its box closing: no height and the scroll back to 0. CodeMirror notices, and tells its handlers.
    Object.defineProperty(view.scrollDOM, "clientHeight", { configurable: true, get: () => 0 });
    view.scrollDOM.scrollTop = 0;
    onScreen.get(view.contentDOM)!([{ intersectionRatio: 0 }]);
    first.unmount();
    const again = viewOf(render(<Editor {...props} />).container);
    await frames();
    expect(again.scrollDOM.scrollTop).toBe(50);
  });

  it("a note shown again that never scrolled starts at the top", async () => {
    const props = { ...base, path: "/v/top.md", content: "uno due tre", onChange: () => {} };
    const first = render(<Editor {...props} />);
    act(() => viewOf(first.container).dispatch({ selection: { anchor: 5 } }));
    first.unmount();
    const again = viewOf(render(<Editor {...props} />).container);
    await frames();
    expect(again.state.selection.main.head).toBe(5);
    expect(again.scrollDOM.scrollTop).toBe(0);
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
