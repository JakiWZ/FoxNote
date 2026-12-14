import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import MainShell, { type MainShellProps } from "./MainShell";
import { DEFAULT_LAYOUT } from "../../lib/panels";
import { DEFAULT_SETTINGS } from "../../lib/settings";
import type { usePanes } from "../../hooks/usePanes";

// The split view keeps the note editors; only whether it stays mounted is checked here.
vi.mock("../editor/SplitView", () => ({
  default: ({ hidden }: { hidden?: boolean }) => <div data-testid="split" data-hidden={String(!!hidden)} />,
}));
vi.mock("../views/CenterView", () => ({ default: ({ center }: { center: string }) => <div>vista {center}</div> }));
vi.mock("../editor/EditorArea", () => ({ default: () => <div data-testid="single" /> }));
vi.mock("../ai/FoxButton", () => ({ default: () => null }));
vi.mock("../panels/ActivityBar", () => ({ default: () => null }));

const panes = (split: boolean) =>
  ({
    start: split ? { paths: ["/v/A.md"], active: "/v/A.md", split: { path: "/v/A.md", dir: "right" } } : null,
    focusedId: null,
  }) as unknown as ReturnType<typeof usePanes>;

const shell = (center: MainShellProps["center"], split: boolean) => {
  const props = {
    layout: { ...DEFAULT_LAYOUT, activeLeft: null, activeRight: null },
    settings: DEFAULT_SETTINGS,
    vaults: [],
    mdFiles: [],
    tabs: [{ path: "/v/A.md", name: "A", content: "", dirty: false }],
    activePath: "/v/A.md",
    activeTab: { path: "/v/A.md", name: "A", content: "", dirty: false },
    pinned: new Set<string>(),
    center,
    panes: panes(split),
    vault: "/v",
  } as unknown as MainShellProps;
  return <MainShell {...props} />;
};

describe("MainShell — centre views while split", () => {
  it("keeps the split view mounted but hidden under Grafo, and shows it again after", async () => {
    const { rerender } = render(shell("editor", true));
    const split = await screen.findByTestId("split");
    expect(split.dataset.hidden).toBe("false");
    rerender(shell("graph", true));
    expect(screen.getByText("vista graph")).toBeTruthy();
    // The same element: unmounting would lose the layout and the editors' state.
    expect(screen.getByTestId("split")).toBe(split);
    expect(split.dataset.hidden).toBe("true");
    rerender(shell("editor", true));
    expect(screen.getByTestId("split")).toBe(split);
    expect(split.dataset.hidden).toBe("false");
  });

  it("without a split, Grafo replaces the single editor as today", () => {
    const { rerender } = render(shell("editor", false));
    expect(screen.getByTestId("single")).toBeTruthy();
    rerender(shell("graph", false));
    expect(screen.queryByTestId("single")).toBeNull();
    expect(screen.queryByTestId("split")).toBeNull();
  });
});
