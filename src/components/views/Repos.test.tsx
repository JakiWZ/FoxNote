import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import Repos from "./Repos";
import { localRepos, remoteRepos, type RemoteRepo } from "../../lib/api";
import { openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";

vi.mock("../../lib/api", () => ({ remoteRepos: vi.fn(), localRepos: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(), revealItemInDir: vi.fn() }));

const repo = (over: Partial<RemoteRepo>): RemoteRepo => ({
  provider: "github", id: "1", name: "fox", full_name: "me/fox", owner: "me",
  url_web: "https://github.com/me/fox", url_clone: "https://github.com/me/fox.git", key: "github.com/me/fox",
  description: null, language: null, private: false, archived: false, fork: false, updated_at: "2026-01-01", ...over,
});

beforeEach(() => {
  localStorage.clear();
  vi.mocked(remoteRepos).mockResolvedValue([
    { provider: "github", repos: [repo({ id: "1", private: true, language: "Rust" }), repo({ id: "2", full_name: "me/wolf", key: "github.com/me/wolf" })], error: null },
    { provider: "gitlab", repos: [], error: "glab non è collegato o non risponde: prova `glab auth login`" },
  ]);
  vi.mocked(localRepos).mockResolvedValue([{ path: "/Users/me/Progetti/fox", key: "github.com/me/fox" }]);
});

describe("Repos", () => {
  it("lists every repository with where it is cloned, and shows a provider error without hiding the other", async () => {
    render(<Repos repoFolders={["~/Lavoro"]} openTerminalAt={vi.fn()} />);
    expect(await screen.findByText("me/fox")).toBeTruthy();
    expect(screen.getByText(/Sul Mac: \/Users\/me\/Progetti\/fox/)).toBeTruthy();
    expect(screen.getByText(/Non clonato/)).toBeTruthy();
    expect(screen.getByText(/glab auth login/)).toBeTruthy();
    expect(screen.getByText("2 di 2")).toBeTruthy();
    expect(localRepos).toHaveBeenCalledWith(["~/Lavoro"]);
  });

  it("filters as you type and by clone", async () => {
    render(<Repos repoFolders={[]} openTerminalAt={vi.fn()} />);
    await screen.findByText("me/fox");
    fireEvent.change(screen.getByLabelText("Cerca repository"), { target: { value: " WOLF " } });
    expect(screen.queryByText("me/fox")).toBeNull();
    expect(screen.getByText("1 di 2")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Sul Mac"), { target: { value: "yes" } });
    expect(screen.getByText("Nessun repository con questi filtri")).toBeTruthy();
  });

  it("shows the error when the backend cannot be reached", async () => {
    vi.mocked(remoteRepos).mockRejectedValue(new Error("boom"));
    render(<Repos repoFolders={[]} openTerminalAt={vi.fn()} />);
    expect(await screen.findByText(/boom/)).toBeTruthy();
    expect(screen.getByText("0 di 0")).toBeTruthy();
  });

  it("shows the last list at once and keeps it when the refresh fails", async () => {
    const first = render(<Repos repoFolders={[]} openTerminalAt={vi.fn()} />);
    await screen.findByText("2 di 2");
    first.unmount();
    let fail!: (e: Error) => void;
    vi.mocked(remoteRepos).mockReturnValue(new Promise((_, reject) => { fail = reject; }));
    render(<Repos repoFolders={[]} openTerminalAt={vi.fn()} />);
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
    const first = render(<Repos repoFolders={[]} openTerminalAt={vi.fn()} />);
    await screen.findByText("g/ossido");
    first.unmount();
    render(<Repos repoFolders={[]} openTerminalAt={vi.fn()} />);
    expect(await screen.findByText(/glab auth login/)).toBeTruthy();
    expect(screen.getByText("g/ossido")).toBeTruthy();
  });

  it("ignores a broken cache", async () => {
    localStorage.setItem("foxnote.repos.cache", "{not json");
    render(<Repos repoFolders={[]} openTerminalAt={vi.fn()} />);
    expect(await screen.findByText("2 di 2")).toBeTruthy();
  });

  it("opens a repository on the web, in Finder and in a terminal tab", async () => {
    const openTerminalAt = vi.fn();
    render(<Repos repoFolders={[]} openTerminalAt={openTerminalAt} />);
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
    render(<Repos repoFolders={[]} openTerminalAt={vi.fn()} />);
    await screen.findByText("me/fox");
    expect(screen.queryByText("Apri sul web")).toBeNull();
  });
});
