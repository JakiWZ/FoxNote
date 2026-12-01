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
    expect(screen.getByText("msg m").title).toBe("msg m\nJaki · m");
  });

  it("keeps the text aligned: every row is as wide as the widest one", async () => {
    vi.mocked(gitGraph).mockResolvedValue([
      { ...c("x", ["a"]), message: "Merge branch 'feat' into 'main'", date: "2026-11-29" }, c("y", ["a"]), c("a", []), c("z", []),
    ]);
    const { container } = render(<GitHistory path="/p" title="t" onBack={vi.fn()} />);
    expect(await screen.findByText("Merge feat")).toBeTruthy();
    expect([...container.querySelectorAll("svg")].map((svg) => svg.getAttribute("width"))).toEqual(["20", "20", "20", "20"]);
    expect(container.querySelector(".git-history-date")?.textContent).toMatch(/^29 nov/);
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
