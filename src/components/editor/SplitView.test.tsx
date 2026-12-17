import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StrictMode, useState } from "react";
import SplitView, { type SplitViewProps } from "./SplitView";
import { PaneContext, type PaneCtx } from "./PaneNote";
import { usePanes, type OpenWhere, type SplitDir } from "../../hooks/usePanes";
import type { Tab } from "../../hooks/useTabs";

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

// jsdom has no layout: the observer reports `area` while `run` mounts.
async function withSize<T>(width: number, height: number, run: () => Promise<T>): Promise<T> {
  area = { width, height };
  // Dockview skips a resize while the element looks hidden (no offsetParent).
  const shown = vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockReturnValue(document.body);
  try {
    return await run();
  } finally {
    // The observer answers on a timer and Dockview lays out on the next frame.
    await act(() => new Promise((r) => setTimeout(r, 50)));
    area = null;
    shown.mockRestore();
  }
}

// The start splits A to the right: two columns, the copy on the right focused.
const sized = (width: number, height: number) =>
  withSize(width, height, async () => {
    const s = setup(false);
    await waitFor(() => expect(s.open()).not.toBeNull());
    return s;
  });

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

// The real hook and the real Dockview together: where a copy goes depends on
// which comes first, the note becoming active or the copy being added.
async function flow() {
  let panes!: ReturnType<typeof usePanes>;
  let last: unknown;
  let shown: Tab[] = [];
  const closeTab = vi.fn(async () => true);
  function Harness() {
    const [tabs, setTabs] = useState<Tab[]>(["/v/A.md", "/v/B.md", "/v/C.md"].map(tab));
    const [activePath, setActivePath] = useState<string | null>("/v/A.md");
    shown = tabs;
    panes = usePanes({
      vault: "/v",
      tabs,
      setTabs,
      activePath,
      setActivePath,
      // As useTabs on an open note: it only makes the note the active one.
      openFile: async (path) => {
        setActivePath(path);
        return "note";
      },
      closeTab,
    });
    const { start } = panes;
    return (
      <>
        {/* From a click, as in the app: React makes the note active before openToRight goes on. */}
        <button onClick={() => void panes.openToRight("/v/B.md", "beside")}>beside</button>
        <button onClick={() => void panes.openToRight("/v/B.md", "right")}>right</button>
        {start && (
          <PaneContext.Provider value={{ tabs, pinned: new Set<string>(), activePath, area: {} } as unknown as PaneCtx}>
            <SplitView
              start={start}
              onLayout={(s, layout) => {
                last = layout;
                panes.onLayout(s, layout);
              }}
              onCollapse={panes.collapse}
              onRestored={panes.onRestored}
              onClosePanel={panes.closePanel}
              registerOpen={panes.registerOpen}
              registerSplit={panes.registerSplit}
              registerFollow={panes.registerFollow}
              renderNote={() => null}
            />
          </PaneContext.Provider>
        )}
      </>
    );
  }
  const views = () => (last as { grid: { root: { data: Leaf[] } } }).grid.root.data.map((l) => l.data.views);
  const mount = async () => {
    render(<Harness />);
    act(() => panes.startSplit("/v/A.md", "right"));
    // Two groups: A, B and C on the left, a copy of A on the right.
    await waitFor(() => expect(screen.getAllByText("/v/A.md")).toHaveLength(2));
    return { panes: () => panes, views, tabs: () => shown, closeTab };
  };
  return withSize(1200, 800, mount);
}

describe("SplitView — a copy of a note shown in the other group", () => {
  // Bug: openFile made the note active first, the split view followed it to its
  // other pane, and the copy was added to the focused pane, hiding its note.
  it("open beside shows the tab the group next to the focused one already has", async () => {
    const { panes, views } = await flow();
    fireEvent.click(screen.getByText("beside"));
    await waitFor(() => {
      const [next, focused] = views();
      expect(next).toEqual(["/v/A.md", "/v/B.md", "/v/C.md"]);
      expect(focused).toEqual(["/v/A.md#2"]);
    });
    await waitFor(() => expect(panes().focusedId).toBe("/v/B.md"));
  });

  it("open to the right adds a column next to the focused pane", async () => {
    const { views } = await flow();
    fireEvent.click(screen.getByText("right"));
    await waitFor(() => expect(views()).toEqual([["/v/A.md", "/v/B.md", "/v/C.md"], ["/v/A.md#2"], ["/v/B.md#2"]]));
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

// A fresh split: nothing had told the hook yet which panes there were, so
// closing the copy looked like closing the note's last copy.
describe("SplitView — closing the only copy of a pane, right after the split", () => {
  it("keeps the note open in the other pane", async () => {
    const { panes, tabs, closeTab } = await flow();
    fireEvent.click(screen.getAllByRole("button", { name: "Chiudi /v/A.md" }).at(-1)!);
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(closeTab).not.toHaveBeenCalled();
    expect(tabs().map((t) => t.path)).toEqual(["/v/A.md", "/v/B.md", "/v/C.md"]);
    expect(panes().split).toBe(false);
  });
});

describe("SplitView — hidden tabs", () => {
  it("says how many tabs a pane holds, since a narrow one hides some", async () => {
    setup(false);
    await waitFor(() =>
      expect(screen.getAllByLabelText(/^Schede aperte/).map((b) => b.textContent)).toEqual(["2", ""])
    );
  });

  // The label replaces the button's text for screen readers, so the number has to be in it.
  it("reads the count out too", async () => {
    setup(false);
    await waitFor(() => expect(screen.getByLabelText("Schede aperte (2)")).toBeTruthy());
  });
});

describe("SplitView — open beside a pane that has the note", () => {
  it("adds the note to the other pane when it is not there", async () => {
    const { props, open } = setup(false);
    await waitFor(() => expect(open()).not.toBeNull());
    act(() => open()!("/v/C.md", "beside"));
    await waitFor(() =>
      expect(vi.mocked(props.onLayout).mock.lastCall?.[0]).toEqual({
        panelIds: ["/v/A.md", "/v/B.md", "/v/C.md", "/v/A.md#2"],
        focusedId: "/v/C.md",
      })
    );
  });

  it("shows that tab instead of adding a second one", async () => {
    const { props, open } = setup(false);
    await waitFor(() => expect(open()).not.toBeNull());
    // Focus is on the right pane, holding a copy of A; the left one already has B.
    act(() => open()!("/v/B.md", "beside"));
    await waitFor(() =>
      expect(vi.mocked(props.onLayout).mock.lastCall?.[0]).toEqual({
        panelIds: ["/v/A.md", "/v/B.md", "/v/A.md#2"],
        focusedId: "/v/B.md",
      })
    );
  });
});
