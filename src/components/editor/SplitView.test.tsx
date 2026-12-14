import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import SplitView, { type SplitViewProps } from "./SplitView";
import { PaneContext, type PaneCtx } from "./PaneNote";
import type { OpenWhere, SplitDir } from "../../hooks/usePanes";

// jsdom has no layout: Dockview only needs the observer to exist. With
// `area` set it reports that size, so Dockview lays its groups out.
let area: { width: number; height: number } | null = null;
vi.stubGlobal(
  "ResizeObserver",
  class {
    constructor(private cb: (entries: unknown[]) => void) {}
    observe(target: Element) {
      if (area) setTimeout(() => this.cb([{ target, contentRect: area }]));
    }
    unobserve() {}
    disconnect() {}
  }
);

const tab = (path: string) => ({ path, name: path, content: "", dirty: false });

function setup(strict: boolean, over: Partial<SplitViewProps> = {}) {
  let open: ((path: string, where: OpenWhere) => void) | null = null;
  let split: ((dir: SplitDir) => boolean) | null = null;
  const props: SplitViewProps = {
    start: { paths: ["/v/A.md", "/v/B.md"], active: "/v/A.md", split: { path: "/v/A.md", dir: "right" } },
    onLayout: vi.fn(),
    onCollapse: vi.fn(),
    onRestored: vi.fn(),
    onClosePanel: async () => true,
    registerOpen: (fn) => (open = fn),
    registerSplit: (fn) => (split = fn),
    registerFollow: () => {},
    renderNote: () => null,
    ...over,
  };
  const ctx = {
    tabs: [tab("/v/A.md"), tab("/v/B.md"), tab("/v/C.md")],
    pinned: new Set<string>(),
    setPinned: () => {},
    focusedId: null,
    activePath: "/v/A.md",
    canGoBack: false,
    canGoForward: false,
    onNavBack: () => {},
    onNavForward: () => {},
    onNew: () => {},
    area: {},
  } as unknown as PaneCtx;
  const view = (
    <PaneContext.Provider value={ctx}>
      <SplitView {...props} />
    </PaneContext.Provider>
  );
  render(strict ? <StrictMode>{view}</StrictMode> : view);
  return { props, open: () => open, split: () => split };
}

describe("SplitView — layout changes", () => {
  it("reports a layout change after mount", async () => {
    const { props, open } = setup(false);
    await waitFor(() => expect(open()).not.toBeNull());
    vi.mocked(props.onLayout).mockClear();
    act(() => open()!("/v/B.md", "right"));
    await waitFor(() => expect(props.onLayout).toHaveBeenCalled());
  });

  // StrictMode replays effects; a replayed cleanup that disposed the layout
  // subscription lost it, since Dockview keeps its instance and never calls onReady again.
  it("reports a layout change after mount under StrictMode", async () => {
    const { props, open } = setup(true);
    await waitFor(() => expect(open()).not.toBeNull());
    vi.mocked(props.onLayout).mockClear();
    act(() => open()!("/v/B.md", "right"));
    await waitFor(() => expect(props.onLayout).toHaveBeenCalled());
  });
});

describe("SplitView — remembered layout", () => {
  // A layout Dockview could not load used to collapse to its notes instead of
  // handing back to today's tab-list restore.
  it("says so when Dockview cannot load the layout", async () => {
    const onRestored = vi.fn();
    const props = {
      // A group id that is not a string: Dockview's fromJSON throws a TypeError.
      start: {
        paths: [],
        active: null,
        restore: {
          layout: {
            grid: {
              root: { type: "branch", data: [{ type: "leaf", data: { id: 1, views: ["/v/A.md"], activeView: "/v/A.md" }, size: 100 }] },
              width: 900,
              height: 600,
              orientation: "HORIZONTAL",
            },
            panels: { "/v/A.md": { id: "/v/A.md", contentComponent: "note" } },
          },
          drop: [],
        },
      },
      onLayout: vi.fn(),
      onCollapse: vi.fn(),
      onRestored,
      onClosePanel: () => true,
      registerOpen: () => {},
      registerFollow: () => {},
      renderNote: () => null,
    } as unknown as SplitViewProps;
    render(
      <PaneContext.Provider value={{ tabs: [], pinned: new Set(), activePath: null } as unknown as PaneCtx}>
        <SplitView {...props} />
      </PaneContext.Provider>
    );
    await waitFor(() => expect(onRestored).toHaveBeenCalledWith(false));
    expect(props.onCollapse).not.toHaveBeenCalled();
  });
});

// The start splits A to the right: two columns, the copy on the right focused.
async function sized(width: number, height: number) {
  area = { width, height };
  // Dockview skips a resize while the element looks hidden (no offsetParent).
  const shown = vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockReturnValue(document.body);
  const s = setup(false);
  await waitFor(() => expect(s.open()).not.toBeNull());
  // The observer answers on a timer and Dockview lays out on the next frame.
  await act(() => new Promise((r) => setTimeout(r, 50)));
  area = null;
  shown.mockRestore();
  return s;
}

type Leaf = { data: { views: string[] } };
const lastLayout = (props: SplitViewProps) =>
  vi.mocked(props.onLayout).mock.calls.at(-1)![1] as { grid: { width: number; root: { data: Leaf[] } } };
const columns = (props: SplitViewProps) => lastLayout(props).grid.root.data.map((l) => l.data.views);

describe("SplitView — minimum pane size", () => {
  it("opens to the right in a new column when both keep the minimum width", async () => {
    const { props, open } = await sized(1200, 800);
    act(() => open()!("/v/C.md", "right"));
    await waitFor(() => expect(columns(props)).toEqual([["/v/A.md", "/v/B.md"], ["/v/A.md#2"], ["/v/C.md"]]));
  });

  // Dockview clamps each pane to its minimum, so the sum overflowed and the last pane was clipped.
  it("opens to the right as a tab of the focused pane when a new column would be too narrow", async () => {
    const { props, open } = await sized(1000, 800);
    act(() => open()!("/v/C.md", "right"));
    await waitFor(() => expect(columns(props)).toEqual([["/v/A.md", "/v/B.md"], ["/v/A.md#2", "/v/C.md"]]));
  });

  it("splits the focused note from the palette only where it fits", async () => {
    const { props, split } = await sized(1200, 700);
    let ok = true;
    act(() => {
      ok = split()!("right");
    });
    expect(ok).toBe(true);
    await waitFor(() => expect(columns(props)).toEqual([["/v/A.md", "/v/B.md"], ["/v/A.md#2"], ["/v/A.md#3"]]));
    act(() => {
      ok = split()!("below");
    });
    expect(ok).toBe(true);
    act(() => {
      ok = split()!("below");
    });
    expect(ok).toBe(false);
  });

  it("offers split below only when both halves keep the minimum height", async () => {
    await sized(1200, 300);
    fireEvent.contextMenu(screen.getAllByText("/v/A.md")[0]);
    expect(screen.getByText("Dividi sotto").closest("button")!.getAttribute("aria-disabled")).toBe("true");
  });
});

describe("SplitView — closing a pane", () => {
  // The focus moved to the neighbour before the tab's save was known; when it
  // failed the note stayed open but lost the focus.
  it("keeps the focus on a pane whose note stays open (its save failed)", async () => {
    const { props, open } = setup(false, { onClosePanel: (() => false) as never });
    await waitFor(() => expect(open()).not.toBeNull());
    act(() => open()!("/v/C.md", "right"));
    await waitFor(() => expect(vi.mocked(props.onLayout).mock.calls.at(-1)![0].focusedId).toBe("/v/C.md"));
    fireEvent.click(screen.getByRole("button", { name: "Chiudi /v/C.md" }));
    await act(() => new Promise((r) => setTimeout(r, 0)));
    expect(vi.mocked(props.onLayout).mock.calls.at(-1)![0].focusedId).toBe("/v/C.md");
  });
});
