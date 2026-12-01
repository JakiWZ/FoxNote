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
