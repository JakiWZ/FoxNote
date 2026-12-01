import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import GitHistory from "./GitHistory";
import { gitGraph, type GraphCommit } from "../../lib/api";

vi.mock("../../lib/api", () => ({ gitGraph: vi.fn() }));

const c = (hash: string, parents: string[], refs: string[] = []): GraphCommit =>
  ({ hash, parents, refs, author: "Jaki", date: "2026-12-01", message: `msg ${hash}` });

describe("GitHistory", () => {
  it("draws one row per commit with its dot, refs and details", async () => {
    vi.mocked(gitGraph).mockResolvedValue([c("m", ["b", "f"], ["main", "tag: v1"]), c("f", ["a"]), c("b", ["a"]), c("a", [])]);
    const { container } = render(<GitHistory path="/p/fox" title="me/fox" onBack={vi.fn()} />);
    expect(await screen.findByText("msg m")).toBeTruthy();
    expect(container.querySelectorAll(".git-history-row")).toHaveLength(4);
    expect(container.querySelectorAll("circle")).toHaveLength(4);
    expect(screen.getByText("tag: v1").className).toBe("git-history-ref");
    expect(screen.getByText("4 commit")).toBeTruthy();
    expect(gitGraph).toHaveBeenCalledWith("/p/fox", 300);
    // The branch is two lanes wide only while it is open.
    const widths = [...container.querySelectorAll("svg")].map((svg) => svg.getAttribute("width"));
    expect(widths).toEqual(["28", "28", "28", "28"]);
  });

  it("narrows the graph where fewer lines are open", async () => {
    vi.mocked(gitGraph).mockResolvedValue([c("x", ["a"]), c("y", ["a"]), c("a", []), c("z", [])]);
    const { container } = render(<GitHistory path="/p" title="t" onBack={vi.fn()} />);
    await screen.findByText("msg z");
    expect([...container.querySelectorAll("svg")].map((svg) => svg.getAttribute("width"))).toEqual(["14", "28", "28", "14"]);
  });

  it("says when there are no commits or git fails", async () => {
    vi.mocked(gitGraph).mockResolvedValueOnce([]);
    const { unmount } = render(<GitHistory path="/p" title="t" onBack={vi.fn()} />);
    expect(await screen.findByText("Nessun commit")).toBeTruthy();
    unmount();
    vi.mocked(gitGraph).mockRejectedValueOnce("not a repo");
    render(<GitHistory path="/p" title="t" onBack={vi.fn()} />);
    expect(await screen.findByText("Storia non disponibile")).toBeTruthy();
  });
});
