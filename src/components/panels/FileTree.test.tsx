import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import FileTree from "./FileTree";
import type { FileNode } from "../../lib/api";

const file = (path: string): FileNode => ({
  name: path.split("/").pop()!,
  path,
  is_dir: false,
  children: [],
});
const dir = (path: string, children: FileNode[]): FileNode => ({
  name: path.split("/").pop()!,
  path,
  is_dir: true,
  children,
});

const pad = (i: number) => String(i).padStart(4, "0");
const BIG = dir(
  "/v/grande",
  Array.from({ length: 5000 }, (_, i) => file(`/v/grande/nota-${pad(i + 1)}.md`))
);

const noop = () => {};

function renderTree(nodes: FileNode[], extra: Partial<Parameters<typeof FileTree>[0]> = {}) {
  const props = {
    nodes,
    activePath: null,
    onOpen: vi.fn(),
    onOpenRight: vi.fn(),
    onContextMenu: vi.fn(),
    onMove: noop,
    ...extra,
  };
  const utils = render(
    <div className="sidepanel-body" data-folder-path="/v">
      <FileTree {...props} />
    </div>
  );
  const scroller = utils.container.querySelector(".sidepanel-body") as HTMLElement;
  return { ...utils, props, scroller };
}

const rows = (c: HTMLElement) => c.querySelectorAll(".tree-row");

describe("FileTree — virtual rows", () => {
  beforeEach(() => {
    // jsdom has no layout: give the sidebar a realistic visible height.
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    delete (document as Partial<Document>).elementFromPoint;
  });

  it("draws only a few dozen rows for a folder with 5000 notes", () => {
    const { container } = renderTree([BIG]);
    fireEvent.click(screen.getByText("grande"));
    expect(screen.getByText("nota-0001")).toBeTruthy();
    expect(rows(container).length).toBeGreaterThan(20);
    expect(rows(container).length).toBeLessThan(80);
  });

  it("keeps the full scroll height so the scrollbar matches all rows", () => {
    const { container } = renderTree([BIG]);
    fireEvent.click(screen.getByText("grande"));
    const list = container.querySelector(".sidepanel-body > div") as HTMLElement;
    const drawn = rows(container).length;
    const pads =
      parseFloat(list.style.paddingTop || "0") + parseFloat(list.style.paddingBottom || "0");
    expect(pads + drawn * 23).toBe(5001 * 23);
  });

  it("scrolling shows later rows and drops the first ones", async () => {
    const { container, scroller } = renderTree([BIG]);
    fireEvent.click(screen.getByText("grande"));
    scroller.scrollTop = 4000 * 23;
    fireEvent.scroll(scroller);
    await waitFor(() => expect(screen.getByText("nota-4000")).toBeTruthy());
    expect(screen.queryByText("nota-0001")).toBeNull();
    expect(screen.queryByText("grande")).toBeNull();
    expect(rows(container).length).toBeLessThan(80);
  });

  it("when the tree shrinks while scrolled deep it is still drawn", async () => {
    const after = file("/v/after.md");
    const { scroller, rerender, props } = renderTree([BIG, after]);
    fireEvent.click(screen.getByText("grande"));
    scroller.scrollTop = 4000 * 23;
    fireEvent.scroll(scroller);
    await waitFor(() => expect(screen.getByText("nota-4000")).toBeTruthy());
    // The watcher empties the folder before any scroll event reports the new position.
    rerender(
      <div className="sidepanel-body" data-folder-path="/v">
        <FileTree {...props} nodes={[dir("/v/grande", []), after]} />
      </div>
    );
    expect(screen.getByText("grande")).toBeTruthy();
    expect(screen.getByText("after")).toBeTruthy();
  });

  it("indents rows by 12px per depth level", () => {
    renderTree([dir("/v/a", [dir("/v/a/b", [file("/v/a/b/deep.md")])])]);
    fireEvent.click(screen.getByText("a"));
    fireEvent.click(screen.getByText("b"));
    const indent = (t: string) => screen.getByText(t).closest(".tree-row") as HTMLElement;
    expect(indent("a").style.marginLeft).toBe("0px");
    expect(indent("b").style.marginLeft).toBe("12px");
    expect(indent("deep").style.marginLeft).toBe("24px");
  });

  it("collapses and expands a folder", () => {
    renderTree([dir("/v/a", [file("/v/a/x.md")])]);
    expect(screen.queryByText("x")).toBeNull();
    fireEvent.click(screen.getByText("a"));
    expect(screen.getByText("x")).toBeTruthy();
    fireEvent.click(screen.getByText("a"));
    expect(screen.queryByText("x")).toBeNull();
  });

  it("children of a closed folder stay hidden even if a subfolder is open", () => {
    renderTree([dir("/v/a", [dir("/v/a/b", [file("/v/a/b/x.md")])])]);
    fireEvent.click(screen.getByText("a"));
    fireEvent.click(screen.getByText("b"));
    expect(screen.getByText("x")).toBeTruthy();
    fireEvent.click(screen.getByText("a"));
    expect(screen.queryByText("b")).toBeNull();
    expect(screen.queryByText("x")).toBeNull();
  });

  it("click opens a note, highlights the active one and shows the lock", () => {
    const { props } = renderTree([file("/v/one.md"), file("/v/two.md")], {
      activePath: "/v/two.md",
      encrypted: new Set(["/v/one.md"]),
    });
    fireEvent.click(screen.getByText("one"));
    expect(props.onOpen).toHaveBeenCalledWith("/v/one.md");
    expect(screen.getByText("two").closest(".tree-row")!.classList.contains("active")).toBe(true);
    expect(screen.getByText("one").closest(".tree-row")!.querySelector(".tree-lock")).toBeTruthy();
    expect(screen.getByText("two").closest(".tree-row")!.querySelector(".tree-lock")).toBeNull();
  });

  it("right click opens the context menu for that node", () => {
    const node = file("/v/one.md");
    const { props } = renderTree([node]);
    fireEvent.contextMenu(screen.getByText("one"), { clientX: 10, clientY: 20 });
    expect(props.onContextMenu).toHaveBeenCalledWith(node, 10, 20);
  });

  it("folder rows carry the drag target attribute, note rows do not", () => {
    renderTree([dir("/v/a", []), file("/v/one.md")]);
    expect(screen.getByText("a").closest(".tree-row")!.getAttribute("data-folder-path")).toBe("/v/a");
    expect(screen.getByText("one").closest(".tree-row")!.hasAttribute("data-folder-path")).toBe(false);
  });

  it("dragging a note onto a folder moves it and reveals the folder", () => {
    const onMove = vi.fn();
    renderTree([dir("/v/a", [file("/v/a/inside.md")]), file("/v/one.md")], { onMove });
    const folderRow = screen.getByText("a").closest(".tree-row") as HTMLElement;
    // jsdom has no elementFromPoint; give it one for this test only.
    document.elementFromPoint = () => folderRow;
    fireEvent.mouseDown(screen.getByText("one"), { button: 0, clientX: 0, clientY: 50 });
    fireEvent.mouseMove(window, { clientX: 0, clientY: 0 });
    fireEvent.mouseUp(window);
    expect(onMove).toHaveBeenCalledWith("/v/one.md", "/v/a");
    expect(screen.getByText("inside")).toBeTruthy();
  });

  it("empty vault shows «Cartella vuota»", () => {
    renderTree([]);
    expect(screen.getByText("Cartella vuota")).toBeTruthy();
  });
});

describe("FileTree — open to the right", () => {
  it("Cmd+click or Ctrl+click on a note opens it to the right, a plain click as today", () => {
    const { props } = renderTree([file("/v/P1.md")]);
    fireEvent.click(screen.getByText("P1"), { metaKey: true });
    fireEvent.click(screen.getByText("P1"), { ctrlKey: true });
    expect(props.onOpenRight).toHaveBeenCalledTimes(2);
    expect(props.onOpenRight).toHaveBeenCalledWith("/v/P1.md");
    expect(props.onOpen).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("P1"));
    expect(props.onOpen).toHaveBeenCalledWith("/v/P1.md");
    expect(props.onOpenRight).toHaveBeenCalledTimes(2);
  });

  it("Cmd+click on a folder only opens the folder", () => {
    const { props } = renderTree([dir("/v/f", [file("/v/f/a.md")])]);
    fireEvent.click(screen.getByText("f"), { metaKey: true });
    expect(screen.getByText("a")).toBeTruthy();
    expect(props.onOpenRight).not.toHaveBeenCalled();
  });
});
