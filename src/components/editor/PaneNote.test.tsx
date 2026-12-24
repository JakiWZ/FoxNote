import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import PaneNote, { PaneContext, type PaneCtx } from "./PaneNote";

vi.mock("./EditorArea", () => ({
  default: ({ mode, setMode }: { mode: string; setMode: (m: string) => void }) => (
    <>
      <span data-testid="mode">{mode}</span>
      <button onClick={() => setMode("preview")}>Anteprima</button>
    </>
  ),
}));

const tab = (path: string) => ({ path, name: path, content: "", dirty: false });

describe("PaneNote — Live/Anteprima per pane", () => {
  it("switching one pane to Anteprima leaves the other in Live", () => {
    const ctx = {
      tabs: [tab("/v/A.md"), tab("/v/B.md")],
      focusedId: null,
      area: { mode: "live", setMode: vi.fn() },
    } as unknown as PaneCtx;
    render(
      <PaneContext.Provider value={ctx}>
        <div data-testid="a"><PaneNote id="/v/A.md" /></div>
        <div data-testid="b"><PaneNote id="/v/B.md" /></div>
      </PaneContext.Provider>
    );
    fireEvent.click(within(screen.getByTestId("a")).getByText("Anteprima"));
    expect(within(screen.getByTestId("a")).getByTestId("mode").textContent).toBe("preview");
    expect(within(screen.getByTestId("b")).getByTestId("mode").textContent).toBe("live");
    expect(ctx.area.setMode).not.toHaveBeenCalled();
  });
});
