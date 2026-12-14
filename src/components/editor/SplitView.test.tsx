import { describe, expect, it, vi } from "vitest";
import { act, render, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import SplitView, { type SplitViewProps } from "./SplitView";
import { PaneContext, type PaneCtx } from "./PaneNote";
import type { OpenWhere } from "../../hooks/usePanes";

// jsdom has no layout: Dockview only needs the observer to exist.
vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
);

const tab = (path: string) => ({ path, name: path, content: "", dirty: false });

function setup(strict: boolean) {
  let open: ((path: string, where: OpenWhere) => void) | null = null;
  const props: SplitViewProps = {
    start: { paths: ["/v/A.md", "/v/B.md"], active: "/v/A.md", split: { path: "/v/A.md", dir: "right" } },
    onLayout: vi.fn(),
    onCollapse: vi.fn(),
    onClosePanel: () => true,
    registerOpen: (fn) => (open = fn),
    registerFollow: () => {},
    renderNote: () => null,
  };
  const ctx = {
    tabs: [tab("/v/A.md"), tab("/v/B.md")],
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
  return { props, open: () => open };
}

describe("SplitView — layout changes", () => {
  it("reports a layout change after mount", async () => {
    const { props, open } = setup(false);
    await waitFor(() => expect(open()).not.toBeNull());
    vi.mocked(props.onLayout).mockClear();
    act(() => open()!("/v/B.md", "right"));
    await waitFor(() => expect(props.onLayout).toHaveBeenCalled());
  });

  // Bug: StrictMode replays effects; the replayed cleanup disposed the layout
  // subscription and Dockview, keeping its instance, never called onReady again.
  it.fails("reports a layout change after mount under StrictMode", async () => {
    const { props, open } = setup(true);
    await waitFor(() => expect(open()).not.toBeNull());
    vi.mocked(props.onLayout).mockClear();
    act(() => open()!("/v/B.md", "right"));
    await waitFor(() => expect(props.onLayout).toHaveBeenCalled());
  });
});

describe("SplitView — remembered layout", () => {
  // Bug: a layout Dockview could not load collapsed to its notes instead of
  // handing back to today's tab-list restore.
  it.fails("says so when Dockview cannot load the layout", async () => {
    const onRestored = vi.fn();
    const props = {
      // A group showing a panel that the layout does not list: fromJSON throws.
      start: {
        paths: [],
        active: null,
        restore: {
          layout: {
            grid: {
              root: { type: "branch", data: [{ type: "leaf", data: { id: "1", views: ["/v/A.md"], activeView: "/v/A.md" }, size: 100 }] },
              width: 900,
              height: 600,
              orientation: "HORIZONTAL",
            },
            panels: {},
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

