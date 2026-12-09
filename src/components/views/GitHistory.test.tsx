import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import GitHistory from "./GitHistory";
import { gitBranches, gitCommitDiff, gitCommitFiles, gitGraph, type GraphCommit } from "../../lib/api";

vi.mock("../../lib/api", () => ({ gitGraph: vi.fn(), gitCommitFiles: vi.fn(), gitBranches: vi.fn(), gitCommitDiff: vi.fn() }));

const c = (hash: string, parents: string[], refs: string[] = []): GraphCommit =>
  ({ hash, parents, refs, author: "Jaki", date: "2026-12-01", message: `msg ${hash}` });

describe("GitHistory", () => {
  beforeEach(() => {
    vi.mocked(gitCommitFiles).mockResolvedValue([]);
    vi.mocked(gitBranches).mockResolvedValue([]);
  });

  it("draws one row per commit with its dot, refs and details", async () => {
    vi.mocked(gitGraph).mockResolvedValue([c("m", ["b", "f"], ["main", "tag: v1"]), c("f", ["a"]), c("b", ["a"]), c("a", [])]);
    const { container } = render(<GitHistory path="/p/fox" title="me/fox" onBack={vi.fn()} />);
    expect(await screen.findByText("msg m")).toBeTruthy();
    expect(container.querySelectorAll(".git-history-row")).toHaveLength(4);
    expect(container.querySelectorAll("circle")).toHaveLength(4);
    expect(screen.getByText("tag: v1").className).toBe("git-history-ref");
    expect(screen.getByText("4 commit")).toBeTruthy();
    expect(gitGraph).toHaveBeenCalledWith("/p/fox", 300, null);
    expect(container.querySelector(".git-history-author")?.textContent).toBe("Jaki");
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

  it("caps the graph at 6 lanes so busy rows do not push the text", async () => {
    const tips = Array.from({ length: 9 }, (_, i) => c(`t${i}`, ["base"]));
    vi.mocked(gitGraph).mockResolvedValue([...tips, c("base", [])]);
    const { container } = render(<GitHistory path="/p" title="t" onBack={vi.fn()} />);
    await screen.findByText("msg base");
    expect(container.querySelector("svg")?.getAttribute("width")).toBe("60");
  });

  it("shows a commit's details on click and hides them on a second click or Chiudi", async () => {
    vi.mocked(gitGraph).mockResolvedValue([
      { ...c("m", ["b", "f"], ["main"]), message: "Merge branch 'feat 🦊' into 'main'" }, c("b", []),
    ]);
    render(<GitHistory path="/p" title="t" onBack={vi.fn()} />);
    const row = (await screen.findByText("Merge feat 🦊")).closest("button")!;
    fireEvent.click(row);
    const details = screen.getByLabelText("Dettagli del commit");
    expect(details.textContent).toContain("Merge branch 'feat 🦊' into 'main'");
    expect(details.textContent).toContain("Jaki · 2026-12-01 · m · merge di b e f · main");
    expect(row.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(row);
    expect(screen.queryByLabelText("Dettagli del commit")).toBeNull();
    fireEvent.click(row);
    fireEvent.click(screen.getByText("Chiudi"));
    expect(screen.queryByLabelText("Dettagli del commit")).toBeNull();
  });

  it("dims merge commits and keeps normal ones in evidence", async () => {
    vi.mocked(gitGraph).mockResolvedValue([c("m", ["b", "f"]), c("f", ["b"]), c("b", [])]);
    render(<GitHistory path="/p" title="t" onBack={vi.fn()} />);
    expect((await screen.findByText("msg m")).className).toContain("git-history-merge");
    expect(screen.getByText("msg f").className).not.toContain("git-history-merge");
  });

  it("lists the picked commit's files by folder, against its first parent", async () => {
    vi.mocked(gitGraph).mockResolvedValue([c("m", ["b", "f"]), c("b", [])]);
    vi.mocked(gitCommitFiles).mockResolvedValue([
      { status: "M", path: "src/app.rs", from: null },
      { status: "R", path: "src/new 🦊.rs", from: "src/old.rs" },
      { status: "A", path: "README.md", from: null },
    ]);
    render(<GitHistory path="/p" title="t" onBack={vi.fn()} />);
    fireEvent.click((await screen.findByText("msg m")).closest("button")!);
    expect(await screen.findByText("3 file")).toBeTruthy();
    expect(gitCommitFiles).toHaveBeenCalledWith("/p", "m", "b");
    expect(screen.getByText("(radice)")).toBeTruthy();
    expect(screen.getByText("new 🦊.rs").title).toBe("src/old.rs → src/new 🦊.rs");
    fireEvent.click(screen.getByText("msg b").closest("button")!);
    expect(gitCommitFiles).toHaveBeenLastCalledWith("/p", "b", null);
  });

  it("says when a commit's files cannot be read", async () => {
    vi.mocked(gitGraph).mockResolvedValue([c("b", [])]);
    vi.mocked(gitCommitFiles).mockRejectedValue("bad");
    render(<GitHistory path="/p" title="t" onBack={vi.fn()} />);
    fireEvent.click((await screen.findByText("msg b")).closest("button")!);
    expect(await screen.findByText("File non disponibili")).toBeTruthy();
  });

  it("shows one branch at a time and back to all of them", async () => {
    vi.mocked(gitBranches).mockResolvedValue(["main", "origin/feat 🦊"]);
    vi.mocked(gitGraph).mockResolvedValue([c("b", [])]);
    render(<GitHistory path="/p" title="t" onBack={vi.fn()} />);
    const select = (await screen.findByLabelText("Branch")) as HTMLSelectElement;
    expect([...select.options].map((o) => o.textContent)).toEqual(["Tutti i branch", "main", "origin/feat 🦊"]);
    fireEvent.change(select, { target: { value: "origin/feat 🦊" } });
    await waitFor(() => expect(gitGraph).toHaveBeenLastCalledWith("/p", 300, "origin/feat 🦊"));
    fireEvent.change(select, { target: { value: "" } });
    await waitFor(() => expect(gitGraph).toHaveBeenLastCalledWith("/p", 300, null));
  });

  it("opens a file's diff in place of the list and goes back to it", async () => {
    vi.mocked(gitGraph).mockResolvedValue([c("m", ["b", "f"]), c("b", [])]);
    vi.mocked(gitCommitFiles).mockResolvedValue([{ status: "R", path: "src/new 🦊.rs", from: "src/old.rs" }]);
    vi.mocked(gitCommitDiff).mockResolvedValue("@@ -1 +1 @@\n-old\n+new");
    render(<GitHistory path="/p" title="t" onBack={vi.fn()} />);
    fireEvent.click((await screen.findByText("msg m")).closest("button")!);
    fireEvent.click(await screen.findByText("new 🦊.rs"));
    expect(await screen.findByText("+new")).toBeTruthy();
    expect(screen.getByText("+new").className).toBe("diff-add");
    expect(screen.getByText("-old").className).toBe("diff-del");
    expect(gitCommitDiff).toHaveBeenCalledWith("/p", "m", "b", "src/new 🦊.rs", "src/old.rs");
    expect(screen.queryByText("msg b")).toBeNull();
    fireEvent.click(screen.getByText("← Commit"));
    expect(screen.getByText("msg b")).toBeTruthy();
  });

  it("says when a diff is empty, fails, or is too long to show whole", async () => {
    vi.mocked(gitGraph).mockResolvedValue([c("b", [])]);
    vi.mocked(gitCommitFiles).mockResolvedValue([{ status: "A", path: "x.png", from: null }]);
    vi.mocked(gitCommitDiff).mockResolvedValueOnce("").mockRejectedValueOnce("bad")
      .mockResolvedValueOnce(Array.from({ length: 3005 }, (_, i) => `+${i}`).join("\n"));
    render(<GitHistory path="/p" title="t" onBack={vi.fn()} />);
    fireEvent.click((await screen.findByText("msg b")).closest("button")!);
    fireEvent.click(await screen.findByText("x.png"));
    expect(await screen.findByText("Nessuna differenza di testo")).toBeTruthy();
    expect(gitCommitDiff).toHaveBeenCalledWith("/p", "b", null, "x.png", null);
    fireEvent.click(screen.getByRole("button", { name: "A x.png" }));
    expect(await screen.findByText("Differenze non disponibili")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "A x.png" }));
    expect(await screen.findByText("… altre 5 righe")).toBeTruthy();
    expect(screen.queryByText("+3000")).toBeNull();
  });
});
