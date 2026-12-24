import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import Dashboard from "./Dashboard";
import { codeNotes, gitBranch, gitIsRepo, gitStatus, gitTrusted, lifeData, localRepos, openTasks, repoStates, projects, type GitFile, type SearchHit } from "../../lib/api";

vi.mock("../../lib/api", () => ({
  openTasks: vi.fn(), projects: vi.fn(), codeNotes: vi.fn(), gitIsRepo: vi.fn(), gitTrusted: vi.fn(), gitBranch: vi.fn(), gitStatus: vi.fn(),
  localRepos: vi.fn(), repoStates: vi.fn(), lifeData: vi.fn(),
}));
const tasksMock = vi.mocked(openTasks);
const projectsMock = vi.mocked(projects);
beforeEach(() => {
  tasksMock.mockResolvedValue([]);
  projectsMock.mockResolvedValue([]);
  vi.mocked(codeNotes).mockResolvedValue([]);
  vi.mocked(gitIsRepo).mockResolvedValue(false);
  vi.mocked(gitTrusted).mockResolvedValue(true);
  vi.mocked(gitStatus).mockClear();
  vi.mocked(localRepos).mockResolvedValue([]);
  vi.mocked(repoStates).mockResolvedValue([]);
  vi.mocked(lifeData).mockResolvedValue({ counts: {}, notes: {}, deadlines: [] });
});

const files: [string, string][] = [
  ["Alpha", "/v/Alpha.md"],
  ["Beta 🦊", "/v/sub/Beta 🦊.md"],
];

function setup(recent: string[]) {
  const openFile = vi.fn();
  const openDailyNote = vi.fn();
  const openTerminal = vi.fn();
  render(<Dashboard vault="/v" mdFiles={files} recent={recent} openFile={openFile} openDailyNote={openDailyNote} openTerminal={openTerminal} repoFolders={[]} openRepos={vi.fn()} lifeProps={[]} lifeDays={30} />);
  return { openFile, openDailyNote, openTerminal };
}

describe("Dashboard", () => {
  it("lists recent notes by name, newest first, and opens the clicked one", () => {
    const { openFile } = setup(["/v/sub/Beta 🦊.md", "/v/Alpha.md"]);
    const items = screen.getAllByRole("listitem").map((li) => li.textContent);
    expect(items).toEqual(["Beta 🦊", "Alpha"]);
    fireEvent.click(screen.getByText("Alpha"));
    expect(openFile).toHaveBeenCalledWith("/v/Alpha.md");
  });

  it("skips recent paths that are deleted or from another vault", () => {
    setup(["/old/Gone.md", "/v/Alpha.md"]);
    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Alpha"]);
  });

  it("says so when nothing was opened yet", () => {
    setup([]);
    expect(screen.getByText("Nessuna nota aperta di recente")).toBeTruthy();
  });

  it("shows at most 8 recent notes", () => {
    const many: [string, string][] = Array.from({ length: 12 }, (_, i) => [`N${i}`, `/v/N${i}.md`]);
    render(<Dashboard vault="/v" mdFiles={many} recent={many.map(([, p]) => p)} openFile={vi.fn()} openDailyNote={vi.fn()} openTerminal={vi.fn()} repoFolders={[]} openRepos={vi.fn()} lifeProps={[]} lifeDays={30} />);
    expect(screen.getAllByRole("listitem")).toHaveLength(8);
  });

  it("opens today's note, even on a double click", () => {
    const { openDailyNote } = setup([]);
    const button = screen.getByText("Nota di oggi");
    fireEvent.click(button);
    fireEvent.click(button);
    expect(openDailyNote).toHaveBeenCalledTimes(2);
  });

  const hit = (name: string, line: number, text: string): SearchHit =>
    ({ path: `/v/${name}.md`, name, line, text }) as SearchHit;

  it("lists open tasks with their note and opens the note on click", async () => {
    tasksMock.mockResolvedValue([hit("Spesa", 2, "latte")]);
    const { openFile } = setup([]);
    const task = await screen.findByText(/latte/);
    expect(task.textContent).toContain("Spesa");
    fireEvent.click(task);
    expect(openFile).toHaveBeenCalledWith("/v/Spesa.md");
    expect(tasksMock).toHaveBeenCalledWith("/v");
  });

  it("shows 10 tasks and the total when there are more", async () => {
    tasksMock.mockResolvedValue(Array.from({ length: 15 }, (_, i) => hit("N", i, `t${i}`)));
    setup([]);
    expect(await screen.findByText("Task aperti (15)")).toBeTruthy();
    expect(screen.getAllByText(/^☐/)).toHaveLength(10);
  });

  it("says there is nothing to do", async () => {
    setup([]);
    expect(await screen.findByText("Nessun task aperto")).toBeTruthy();
  });

  it("does not break when the vault cannot be read", async () => {
    tasksMock.mockRejectedValue(new Error("no index"));
    setup([]);
    await waitFor(() => expect(screen.getByText("Nessun task aperto")).toBeTruthy());
  });

  it("lists projects with their status and opens the clicked one", async () => {
    projectsMock.mockResolvedValue([
      { path: "/v/App.md", name: "App", status: null },
      { path: "/v/Casa 🏠.md", name: "Casa 🏠", status: "attivo" },
    ]);
    const { openFile } = setup([]);
    const casa = await screen.findByText(/Casa 🏠/);
    expect(casa.textContent).toBe("Casa 🏠 — attivo");
    expect(screen.getByText("App").textContent).toBe("App");
    fireEvent.click(casa);
    expect(openFile).toHaveBeenCalledWith("/v/Casa 🏠.md");
  });

  it("explains how to add a project when there is none or the index is missing", async () => {
    projectsMock.mockRejectedValue(new Error("Indice non disponibile"));
    setup([]);
    expect(await screen.findByText(/Nessun progetto/)).toBeTruthy();
  });

  it("tells when the vault is not a git repository", async () => {
    setup([]);
    expect(await screen.findByText("Il vault non è un repository git")).toBeTruthy();
    expect(gitStatus).not.toHaveBeenCalled();
  });

  it("shows branch, changed files and commits to push or pull", async () => {
    vi.mocked(gitIsRepo).mockResolvedValue(true);
    vi.mocked(gitBranch).mockResolvedValue({ name: "main", ahead: 2, behind: 1, upstream: "origin/main" });
    vi.mocked(gitStatus).mockResolvedValue([{}, {}, {}] as GitFile[]);
    setup([]);
    expect(await screen.findByText("main · 3 file modificati · 2 da inviare · 1 da ricevere")).toBeTruthy();
  });

  it("says a clean repo without remote plainly", async () => {
    vi.mocked(gitIsRepo).mockResolvedValue(true);
    vi.mocked(gitBranch).mockResolvedValue({ name: "main", ahead: 0, behind: 0, upstream: null });
    vi.mocked(gitStatus).mockResolvedValue([]);
    setup([]);
    expect(await screen.findByText("main · nessuna modifica · nessun remoto")).toBeTruthy();
  });

  it("does not run git in a folder the user has not authorized", async () => {
    vi.mocked(gitIsRepo).mockResolvedValue(true);
    vi.mocked(gitTrusted).mockResolvedValue(false);
    setup([]);
    expect(await screen.findByText("Apri il pannello Git per autorizzare questa cartella")).toBeTruthy();
    expect(gitStatus).not.toHaveBeenCalled();
  });

  it("does not break when git fails", async () => {
    vi.mocked(gitIsRepo).mockRejectedValue(new Error("git missing"));
    setup([]);
    expect(await screen.findByText("Il vault non è un repository git")).toBeTruthy();
  });

  it("opens the terminal from the developer tile", () => {
    const { openTerminal } = setup([]);
    fireEvent.click(screen.getByText("Apri terminale"));
    expect(openTerminal).toHaveBeenCalledTimes(1);
  });

  it("lists code notes with why they count and opens the clicked one", async () => {
    vi.mocked(codeNotes).mockResolvedValue([
      { path: "/v/a.md", name: "a", tagged: true, code: false },
      { path: "/v/b 🦊.md", name: "b 🦊", tagged: true, code: true },
      { path: "/v/c.md", name: "c", tagged: false, code: true },
    ]);
    const { openFile } = setup([]);
    const b = await screen.findByText("b 🦊");
    expect(b.closest("button")!.textContent).toBe("b 🦊 — #dev, codice");
    expect(screen.getByText("a").closest("button")!.textContent).toBe("a — #dev");
    expect(screen.getByText("c").closest("button")!.textContent).toBe("c — codice");
    fireEvent.click(b);
    expect(openFile).toHaveBeenCalledWith("/v/b 🦊.md");
  });

  it("shows 10 code notes and the total when there are more", async () => {
    vi.mocked(codeNotes).mockResolvedValue(
      Array.from({ length: 12 }, (_, i) => ({ path: `/v/n${i}.md`, name: `n${i}`, tagged: false, code: true })),
    );
    setup([]);
    expect(await screen.findByText("Note con codice (12)")).toBeTruthy();
    expect(screen.getAllByText(/— codice$/)).toHaveLength(10);
  });

  it("says there are no code notes, also when the index is missing", async () => {
    vi.mocked(codeNotes).mockRejectedValue(new Error("Indice non disponibile"));
    setup([]);
    expect(await screen.findByText(/Nessuna nota con/)).toBeTruthy();
  });

  it("summarizes the clones and opens the Repository view", async () => {
    vi.mocked(localRepos).mockResolvedValue([{ path: "/p/a", key: "k" }, { path: "/p/b", key: null }]);
    vi.mocked(repoStates).mockResolvedValue([
      { path: "/p/a", changed: 2, error: null, branch: { name: "main", ahead: 0, behind: 1, upstream: "origin/main" } },
      { path: "/p/b", changed: 0, error: null, branch: { name: "main", ahead: 0, behind: 0, upstream: null } },
    ]);
    const openRepos = vi.fn();
    render(<Dashboard vault="/v" mdFiles={files} recent={[]} openFile={vi.fn()} openDailyNote={vi.fn()} openTerminal={vi.fn()} repoFolders={["~/Lavoro"]} openRepos={openRepos} lifeProps={[]} lifeDays={30} />);
    expect(await screen.findByText(/2 repo sul Mac · 1 con modifiche · 1 da aggiornare/)).toBeTruthy();
    expect(localRepos).toHaveBeenCalledWith(["~/Lavoro"]);
    expect(repoStates).toHaveBeenCalledWith(["/p/a", "/p/b"]);
    fireEvent.click(screen.getByText("Repository"));
    expect(openRepos).toHaveBeenCalled();
  });

  it("says so when the repository state cannot be read", async () => {
    vi.mocked(localRepos).mockRejectedValue("boom");
    setup([]);
    expect(await screen.findByText(/Stato dei repo non disponibile/)).toBeTruthy();
  });

  describe("with modules", () => {
    // Earlier tests leave calls on the shared mocks; keep their implementations.
    beforeEach(() => vi.clearAllMocks());
    const show = (modules: ("git" | "dev" | "lavoro" | "vita")[], featuresOff: string[] = []) =>
      render(<Dashboard vault="/v" mdFiles={files} recent={[]} openFile={vi.fn()} openDailyNote={vi.fn()} openTerminal={vi.fn()} repoFolders={[]} openRepos={vi.fn()} lifeProps={[]} lifeDays={30} modules={modules} featuresOff={featuresOff} />);

    it("leaves out the Developer tile and its scans when Sviluppo is off", async () => {
      show(["git", "vita"]);
      expect(await screen.findByLabelText("Vita")).toBeTruthy();
      expect(screen.queryByLabelText("Developer")).toBeNull();
      expect(localRepos).not.toHaveBeenCalled();
      expect(codeNotes).not.toHaveBeenCalled();
      expect(gitIsRepo).not.toHaveBeenCalled();
    });

    it("leaves out the vault's git state when Git is off", async () => {
      show(["dev"]);
      expect(screen.getByLabelText("Developer")).toBeTruthy();
      expect(screen.queryByText("Git del vault")).toBeNull();
      await waitFor(() => expect(localRepos).toHaveBeenCalled());
      expect(gitIsRepo).not.toHaveBeenCalled();
    });

    it("keeps the Developer tile without the links of parts switched off, and skips the repo scan", async () => {
      show(["dev"], ["terminal", "repos"]);
      expect(screen.getByLabelText("Developer")).toBeTruthy();
      expect(screen.queryByText("Apri terminale")).toBeNull();
      expect(screen.queryByText(/^Repository/)).toBeNull();
      await waitFor(() => expect(codeNotes).toHaveBeenCalled());
      expect(localRepos).not.toHaveBeenCalled();
    });

    it("keeps the terminal link when only the Repository view is off", () => {
      show(["dev"], ["repos"]);
      expect(screen.getByText("Apri terminale")).toBeTruthy();
      expect(screen.queryByText(/^Repository/)).toBeNull();
    });

    it("leaves out the Vita tile when Vita is off", () => {
      show([]);
      expect(screen.queryByLabelText("Vita")).toBeNull();
      expect(screen.getByLabelText("Oggi e progetti")).toBeTruthy();
    });
  });
});
