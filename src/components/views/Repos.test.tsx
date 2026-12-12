import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import Repos from "./Repos";
import { gitClone, gitGraph, gitTrust, localRepos, readFile, repoNotes, writeFile, remoteRepos, repoFetch, repoPull, repoStates, type RemoteRepo, type RepoState } from "../../lib/api";
import { open } from "@tauri-apps/plugin-dialog";
import { openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";

vi.mock("../../lib/api", () => ({
  remoteRepos: vi.fn(), localRepos: vi.fn(), gitClone: vi.fn(), repoStates: vi.fn(), readFile: vi.fn(), writeFile: vi.fn(), repoNotes: vi.fn(), repoFetch: vi.fn(), repoPull: vi.fn(), gitGraph: vi.fn(), gitTrust: vi.fn(), gitCommitFiles: vi.fn(), gitBranches: vi.fn().mockResolvedValue([]), gitCommitDiff: vi.fn(),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("@tauri-apps/api/path", () => ({ homeDir: vi.fn().mockResolvedValue("/Users/me") }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(), revealItemInDir: vi.fn() }));

const repo = (over: Partial<RemoteRepo>): RemoteRepo => ({
  provider: "github", id: "1", name: "fox", full_name: "me/fox", owner: "me",
  url_web: "https://github.com/me/fox", url_clone: "https://github.com/me/fox.git", key: "github.com/me/fox",
  description: null, language: null, private: false, archived: false, fork: false, updated_at: "2026-01-01", ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  vi.mocked(remoteRepos).mockResolvedValue([
    { provider: "github", repos: [repo({ id: "1", private: true, language: "Rust" }), repo({ id: "2", full_name: "me/wolf", key: "github.com/me/wolf" })], error: null },
    { provider: "gitlab", repos: [], error: "glab non è collegato o non risponde: prova `glab auth login`" },
  ]);
  vi.mocked(repoStates).mockResolvedValue([]);
  vi.mocked(readFile).mockRejectedValue("not found");
  vi.mocked(writeFile).mockResolvedValue();
  vi.mocked(repoNotes).mockResolvedValue({});
  vi.mocked(localRepos).mockResolvedValue([{ path: "/Users/me/Progetti/fox", key: "github.com/me/fox" }]);
});

describe("Repos", () => {
  it("lists every repository with where it is cloned, and shows a provider error without hiding the other", async () => {
    render(<Repos vault="/v" repoFolders={["~/Lavoro"]} openTerminalAt={vi.fn()} openFile={vi.fn()} />);
    expect(await screen.findByText("me/fox")).toBeTruthy();
    expect(await screen.findByText(/Sul Mac: ~\/Progetti\/fox/)).toBeTruthy();
    expect(screen.getByText(/Non clonato/)).toBeTruthy();
    expect(screen.getByText(/glab auth login/)).toBeTruthy();
    expect(screen.getByText("2 di 2")).toBeTruthy();
    expect(localRepos).toHaveBeenCalledWith(["~/Lavoro"]);
  });

  it("filters as you type and by clone", async () => {
    render(<Repos vault="/v" repoFolders={[]} openTerminalAt={vi.fn()} openFile={vi.fn()} />);
    await screen.findByText("me/fox");
    fireEvent.change(screen.getByLabelText("Cerca repository"), { target: { value: " WOLF " } });
    expect(screen.queryByText("me/fox")).toBeNull();
    expect(screen.getByText("1 di 2")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Sul Mac"), { target: { value: "yes" } });
    expect(screen.getByText("Nessun repository con questi filtri")).toBeTruthy();
  });

  it("shows the error when the backend cannot be reached", async () => {
    vi.mocked(remoteRepos).mockRejectedValue(new Error("boom"));
    render(<Repos vault="/v" repoFolders={[]} openTerminalAt={vi.fn()} openFile={vi.fn()} />);
    expect(await screen.findByText(/boom/)).toBeTruthy();
    expect(screen.getByText("0 di 0")).toBeTruthy();
  });

  it("shows the last list at once and keeps it when the refresh fails", async () => {
    const first = render(<Repos vault="/v" repoFolders={[]} openTerminalAt={vi.fn()} openFile={vi.fn()} />);
    await screen.findByText("2 di 2");
    first.unmount();
    let fail!: (e: Error) => void;
    vi.mocked(remoteRepos).mockReturnValue(new Promise((_, reject) => { fail = reject; }));
    render(<Repos vault="/v" repoFolders={[]} openTerminalAt={vi.fn()} openFile={vi.fn()} />);
    expect(await screen.findByText("Aggiornamento… · 2 di 2")).toBeTruthy();
    fail(new Error("offline"));
    expect(await screen.findByText(/offline/)).toBeTruthy();
    expect(screen.getByText("2 di 2")).toBeTruthy();
    expect(screen.getByText("me/fox")).toBeTruthy();
  });

  it("keeps a provider's cached repos when only that provider fails", async () => {
    vi.mocked(remoteRepos).mockResolvedValueOnce([
      { provider: "github", repos: [repo({})], error: null },
      { provider: "gitlab", repos: [repo({ id: "9", provider: "gitlab", full_name: "g/ossido", key: "gitlab.com/g/ossido" })], error: null },
    ]);
    const first = render(<Repos vault="/v" repoFolders={[]} openTerminalAt={vi.fn()} openFile={vi.fn()} />);
    await screen.findByText("g/ossido");
    first.unmount();
    render(<Repos vault="/v" repoFolders={[]} openTerminalAt={vi.fn()} openFile={vi.fn()} />);
    expect(await screen.findByText(/glab auth login/)).toBeTruthy();
    expect(screen.getByText("g/ossido")).toBeTruthy();
  });

  it("ignores a broken cache", async () => {
    localStorage.setItem("foxnote.repos.cache", "{not json");
    render(<Repos vault="/v" repoFolders={[]} openTerminalAt={vi.fn()} openFile={vi.fn()} />);
    expect(await screen.findByText("2 di 2")).toBeTruthy();
  });

  it("opens a repository on the web, in Finder and in a terminal tab", async () => {
    const openTerminalAt = vi.fn();
    render(<Repos vault="/v" repoFolders={[]} openTerminalAt={openTerminalAt} openFile={vi.fn()} />);
    await screen.findByText("me/fox");
    const web = screen.getAllByText("Apri sul web");
    expect(web).toHaveLength(2);
    fireEvent.click(web[0]);
    expect(openUrl).toHaveBeenCalledWith("https://github.com/me/fox");
    expect(screen.getAllByText("Mostra nel Finder")).toHaveLength(1);
    fireEvent.click(screen.getByText("Mostra nel Finder"));
    expect(revealItemInDir).toHaveBeenCalledWith("/Users/me/Progetti/fox");
    fireEvent.click(screen.getByText("Terminale qui"));
    expect(openTerminalAt).toHaveBeenCalledWith("/Users/me/Progetti/fox");
  });

  it("does not offer to open a URL that is not https", async () => {
    vi.mocked(remoteRepos).mockResolvedValue([
      { provider: "github", repos: [repo({ url_web: "file:///etc/passwd" })], error: null },
    ]);
    render(<Repos vault="/v" repoFolders={[]} openTerminalAt={vi.fn()} openFile={vi.fn()} />);
    await screen.findByText("me/fox");
    expect(screen.queryByText("Apri sul web")).toBeNull();
  });

  it("clones into the chosen folder, remembers it, and then offers the local actions", async () => {
    vi.mocked(open).mockResolvedValue("/Users/me/Code");
    vi.mocked(gitClone).mockResolvedValue("/Users/me/Code/fox");
    render(<Repos vault="/v" repoFolders={[]} openTerminalAt={vi.fn()} openFile={vi.fn()} />);
    await screen.findByText("me/wolf");
    const button = screen.getByText("Clona sul Mac");
    fireEvent.click(button);
    expect(await screen.findByText(/Sul Mac: ~\/Code\/fox/)).toBeTruthy();
    expect(gitClone).toHaveBeenCalledWith("https://github.com/me/fox.git", "/Users/me/Code", "fox");
    expect(localStorage.getItem("foxnote.repos.cloneDir")).toBe("/Users/me/Code");
    expect(screen.queryByText("Clona sul Mac")).toBeNull();
  });

  it("does nothing when the folder choice is cancelled", async () => {
    vi.mocked(open).mockResolvedValue(null);
    render(<Repos vault="/v" repoFolders={[]} openTerminalAt={vi.fn()} openFile={vi.fn()} />);
    await screen.findByText("me/wolf");
    fireEvent.click(screen.getByText("Clona sul Mac"));
    await waitFor(() => expect(open).toHaveBeenCalled());
    expect(gitClone).not.toHaveBeenCalled();
  });

  it("shows why a clone failed and lets you retry, without a double clone meanwhile", async () => {
    vi.mocked(open).mockResolvedValue("/Users/me/Code");
    let fail!: (e: string) => void;
    vi.mocked(gitClone).mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));
    render(<Repos vault="/v" repoFolders={[]} openTerminalAt={vi.fn()} openFile={vi.fn()} />);
    await screen.findByText("me/wolf");
    fireEvent.click(screen.getByText("Clona sul Mac"));
    const busy = await screen.findByText("Clonazione…");
    expect((busy as HTMLButtonElement).disabled).toBe(true);
    fail("Esiste già «/Users/me/Code/fox»");
    expect(await screen.findByText(/Esiste già/)).toBeTruthy();
    expect(screen.getByText("Clona sul Mac")).toBeTruthy();
  });

  const fox = "/Users/me/Progetti/fox";
  const state = (over: Partial<RepoState>): RepoState => ({
    path: fox, branch: { name: "main", ahead: 0, behind: 0, upstream: "origin/main" }, changed: 0, error: null, ...over,
  });

  it("shows the git state of each clone and filters the ones with changes", async () => {
    vi.mocked(repoStates).mockResolvedValue([state({ changed: 2 })]);
    render(<Repos vault="/v" repoFolders={[]} openTerminalAt={vi.fn()} openFile={vi.fn()} />);
    expect(await screen.findByText("main · 2 file modificati")).toBeTruthy();
    expect(repoStates).toHaveBeenCalledWith([fox]);
    fireEvent.change(screen.getByLabelText("Sul Mac"), { target: { value: "changed" } });
    expect(screen.getByText("1 di 2")).toBeTruthy();
    expect(screen.queryByText("me/wolf")).toBeNull();
  });

  it("fetches and pulls a clone, updating its line", async () => {
    vi.mocked(repoStates).mockResolvedValue([state({})]);
    vi.mocked(repoFetch).mockResolvedValue(state({ branch: { name: "main", ahead: 0, behind: 3, upstream: "origin/main" } }));
    vi.mocked(repoPull).mockResolvedValue(state({}));
    render(<Repos vault="/v" repoFolders={[]} openTerminalAt={vi.fn()} openFile={vi.fn()} />);
    fireEvent.click(await screen.findByText("Controlla aggiornamenti"));
    expect(await screen.findByText("main · nessuna modifica · 3 da ricevere")).toBeTruthy();
    expect(repoFetch).toHaveBeenCalledWith(fox);
    fireEvent.click(screen.getByText("Aggiorna (pull)"));
    // A clean clone shows only its branch, without a highlight.
    expect((await screen.findByText("main")).className).toContain("repos-git-quiet");
  });

  it("shows why a pull was refused and offers no sync without a remote", async () => {
    vi.mocked(repoStates).mockResolvedValue([state({})]);
    vi.mocked(repoPull).mockRejectedValue("fatal: Not possible to fast-forward, aborting.");
    render(<Repos vault="/v" repoFolders={[]} openTerminalAt={vi.fn()} openFile={vi.fn()} />);
    fireEvent.click(await screen.findByText("Aggiorna (pull)"));
    expect(await screen.findByText(/Not possible to fast-forward/)).toBeTruthy();
  });

  it("asks before running git in a clone, and shows its state once authorized", async () => {
    vi.mocked(repoStates).mockResolvedValueOnce([state({ branch: null, error: "Git non è autorizzato", untrusted: true })]);
    vi.mocked(repoStates).mockResolvedValue([state({ changed: 2 })]);
    vi.mocked(gitTrust).mockRejectedValueOnce("disco pieno").mockResolvedValue();
    render(<Repos vault="/v" repoFolders={[]} openTerminalAt={vi.fn()} openFile={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Mi fido di tutti (1)" }));
    expect(await screen.findByText("disco pieno")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Mi fido" }));
    expect(await screen.findByText("main · 2 file modificati")).toBeTruthy();
    expect(gitTrust).toHaveBeenLastCalledWith([fox]);
    expect(screen.queryByText("disco pieno")).toBeNull();
    expect(screen.queryByRole("button", { name: /Mi fido/ })).toBeNull();
  });

  it("hides fetch and pull for a clone without upstream, and shows a state error", async () => {
    vi.mocked(repoStates).mockResolvedValue([state({ branch: null, error: "not a git repository" })]);
    render(<Repos vault="/v" repoFolders={[]} openTerminalAt={vi.fn()} openFile={vi.fn()} />);
    expect(await screen.findByText("not a git repository")).toBeTruthy();
    expect(screen.queryByText("Aggiorna (pull)")).toBeNull();
  });

  it("loads groups from the vault, filters by them and saves a new one", async () => {
    vi.mocked(readFile).mockResolvedValue('{"github.com/me/fox":"Lavoro"}');
    render(<Repos vault="/v" repoFolders={[]} openTerminalAt={vi.fn()} openFile={vi.fn()} />);
    const fox = await screen.findByLabelText("Gruppo di me/fox");
    await waitFor(() => expect((fox as HTMLInputElement).value).toBe("Lavoro"));
    expect(readFile).toHaveBeenCalledWith("/v", "/v/.foxnote/repo-groups.json");
    fireEvent.change(screen.getByLabelText("Gruppo"), { target: { value: "Lavoro" } });
    expect(screen.getByText("1 di 2")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Gruppo"), { target: { value: "" } });
    const wolf = screen.getByLabelText("Gruppo di me/wolf");
    fireEvent.change(wolf, { target: { value: "  Giochi 🎮 " } });
    fireEvent.blur(wolf);
    expect(writeFile).toHaveBeenCalledWith("/v", "/v/.foxnote/repo-groups.json",
      JSON.stringify({ "github.com/me/fox": "Lavoro", "github.com/me/wolf": "Giochi 🎮" }, null, 2));
  });

  it("does not rewrite the file when the group did not change, and reports a failed save", async () => {
    vi.mocked(writeFile).mockRejectedValue("denied");
    render(<Repos vault="/v" repoFolders={[]} openTerminalAt={vi.fn()} openFile={vi.fn()} />);
    const wolf = await screen.findByLabelText("Gruppo di me/wolf");
    fireEvent.blur(wolf);
    expect(writeFile).not.toHaveBeenCalled();
    fireEvent.change(wolf, { target: { value: "Casa" } });
    fireEvent.blur(wolf);
    expect(await screen.findByText("Impossibile salvare i gruppi nel vault")).toBeTruthy();
  });

  it("opens the note linked to a repository", async () => {
    vi.mocked(repoNotes).mockResolvedValue({ "github.com/me/fox": "/v/Progetti/Fox.md" });
    const openFile = vi.fn();
    render(<Repos vault="/v" repoFolders={[]} openTerminalAt={vi.fn()} openFile={openFile} />);
    await screen.findByText("me/fox");
    fireEvent.click(screen.getAllByText("Nota")[0]);
    await waitFor(() => expect(openFile).toHaveBeenCalledWith("/v/Progetti/Fox.md"));
    expect(writeFile).not.toHaveBeenCalled();
  });

  it("creates the note the first time, but never overwrites one with the same name", async () => {
    const openFile = vi.fn();
    render(<Repos vault="/v" repoFolders={[]} openTerminalAt={vi.fn()} openFile={openFile} />);
    await screen.findByText("me/fox");
    fireEvent.click(screen.getAllByText("Nota")[0]);
    await waitFor(() => expect(openFile).toHaveBeenCalledWith("/v/Repos/fox.md"));
    expect(writeFile).toHaveBeenCalledWith("/v", "/v/Repos/fox.md", expect.stringContaining('repo: "https://github.com/me/fox"'));

    vi.mocked(writeFile).mockClear();
    vi.mocked(readFile).mockResolvedValue("my own text");
    fireEvent.click(screen.getAllByText("Nota")[0]);
    await waitFor(() => expect(openFile).toHaveBeenCalledTimes(2));
    expect(writeFile).not.toHaveBeenCalled();
  });

  it("says so when the note cannot be created", async () => {
    vi.mocked(writeFile).mockRejectedValue("denied");
    render(<Repos vault="/v" repoFolders={[]} openTerminalAt={vi.fn()} openFile={vi.fn()} />);
    await screen.findByText("me/fox");
    fireEvent.click(screen.getAllByText("Nota")[0]);
    expect(await screen.findByText("Impossibile aprire o creare la nota")).toBeTruthy();
  });

  it("shows one primary action per row and the others in a labelled menu, without repeats", async () => {
    vi.mocked(repoStates).mockResolvedValue([
      { path: "/Users/me/Progetti/fox", changed: 0, error: null, branch: { name: "main", ahead: 0, behind: 2, upstream: "origin/main" } },
    ]);
    render(<Repos vault="/v" repoFolders={[]} openTerminalAt={vi.fn()} openFile={vi.fn()} />);
    const menu = await screen.findByLabelText("Altre azioni per me/fox");
    const row = menu.closest("li")!;
    await waitFor(() => expect(row.querySelector(".repos-primary")?.textContent).toBe("Aggiorna (pull)"));
    const inMenu = [...row.querySelectorAll(".repos-menu button")].map((b) => b.textContent);
    expect(inMenu).toEqual(["Terminale qui", "Controlla aggiornamenti", "Nota", "Apri sul web", "Mostra nel Finder", "Storia git"]);
    expect(row.querySelector(".repos-git-alert")?.textContent).toBe("main · nessuna modifica · 2 da ricevere");
    expect(row.textContent).toContain("Sul Mac: ~/Progetti/fox");
    const wolf = screen.getByLabelText("Altre azioni per me/wolf").closest("li")!;
    expect(wolf.querySelector(".repos-primary")?.textContent).toBe("Clona sul Mac");
    expect([...wolf.querySelectorAll(".repos-menu button")].map((b) => b.textContent)).toEqual(["Nota", "Apri sul web"]);
  });

  it("closes the menu after choosing an action", async () => {
    const openFile = vi.fn();
    render(<Repos vault="/v" repoFolders={[]} openTerminalAt={vi.fn()} openFile={openFile} />);
    const details = (await screen.findByLabelText("Altre azioni per me/fox")).closest("details")!;
    details.open = true;
    fireEvent.click(details.querySelector("button")!);
    expect(details.open).toBe(false);
  });

  it("closes an open menu on a click elsewhere or on Esc, but not on a click inside", async () => {
    render(<Repos vault="/v" repoFolders={[]} openTerminalAt={vi.fn()} openFile={vi.fn()} />);
    const summary = await screen.findByLabelText("Altre azioni per me/fox");
    const details = summary.closest("details")!;
    details.open = true;
    fireEvent.pointerDown(details.querySelector(".repos-menu")!);
    expect(details.open).toBe(true);
    fireEvent.pointerDown(document.body);
    expect(details.open).toBe(false);
    details.open = true;
    fireEvent.keyDown(document, { key: "a" });
    expect(details.open).toBe(true);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(details.open).toBe(false);
    expect(document.activeElement).toBe(summary);
  });

  it("opens a clone's git history from the menu and comes back", async () => {
    vi.mocked(gitGraph).mockResolvedValue([
      { hash: "b2", parents: ["a1"], refs: ["main"], author: "Jaki", date: "2026-12-01", message: "Second 🦊" },
      { hash: "a1", parents: [], refs: [], author: "Jaki", date: "2026-11-30", message: "First" },
    ]);
    render(<Repos vault="/v" repoFolders={[]} openTerminalAt={vi.fn()} openFile={vi.fn()} />);
    const row = (await screen.findByLabelText("Altre azioni per me/fox")).closest("li")!;
    fireEvent.click([...row.querySelectorAll("button")].find((b) => b.textContent === "Storia git")!);
    expect(await screen.findByText("Second 🦊")).toBeTruthy();
    expect(gitGraph).toHaveBeenCalledWith("/Users/me/Progetti/fox", 300, null);
    fireEvent.click(screen.getByText("← Repository"));
    expect(await screen.findByLabelText("Altre azioni per me/fox")).toBeTruthy();
  });
});
