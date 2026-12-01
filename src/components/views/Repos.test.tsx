import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import Repos from "./Repos";
import { localRepos, remoteRepos, type RemoteRepo } from "../../lib/api";

vi.mock("../../lib/api", () => ({ remoteRepos: vi.fn(), localRepos: vi.fn() }));

const repo = (over: Partial<RemoteRepo>): RemoteRepo => ({
  provider: "github", id: "1", name: "fox", full_name: "me/fox", owner: "me",
  url_web: "https://github.com/me/fox", url_clone: "https://github.com/me/fox.git", key: "github.com/me/fox",
  description: null, language: null, private: false, archived: false, fork: false, updated_at: "2026-01-01", ...over,
});

beforeEach(() => {
  vi.mocked(remoteRepos).mockResolvedValue([
    { provider: "github", repos: [repo({ id: "1", private: true, language: "Rust" }), repo({ id: "2", full_name: "me/wolf", key: "github.com/me/wolf" })], error: null },
    { provider: "gitlab", repos: [], error: "glab non è collegato o non risponde: prova `glab auth login`" },
  ]);
  vi.mocked(localRepos).mockResolvedValue([{ path: "/Users/me/Progetti/fox", key: "github.com/me/fox" }]);
});

describe("Repos", () => {
  it("lists every repository with where it is cloned, and shows a provider error without hiding the other", async () => {
    render(<Repos repoFolders={["~/Lavoro"]} />);
    expect(await screen.findByText("me/fox")).toBeTruthy();
    expect(screen.getByText(/Sul Mac: \/Users\/me\/Progetti\/fox/)).toBeTruthy();
    expect(screen.getByText(/Non clonato/)).toBeTruthy();
    expect(screen.getByText(/glab auth login/)).toBeTruthy();
    expect(screen.getByText("2 di 2")).toBeTruthy();
    expect(localRepos).toHaveBeenCalledWith(["~/Lavoro"]);
  });

  it("filters as you type and by clone", async () => {
    render(<Repos repoFolders={[]} />);
    await screen.findByText("me/fox");
    fireEvent.change(screen.getByLabelText("Cerca repository"), { target: { value: " WOLF " } });
    expect(screen.queryByText("me/fox")).toBeNull();
    expect(screen.getByText("1 di 2")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Sul Mac"), { target: { value: "yes" } });
    expect(screen.getByText("Nessun repository con questi filtri")).toBeTruthy();
  });

  it("shows the error when the backend cannot be reached", async () => {
    vi.mocked(remoteRepos).mockRejectedValue(new Error("boom"));
    render(<Repos repoFolders={[]} />);
    expect(await screen.findByText(/boom/)).toBeTruthy();
    expect(screen.getByText("0 di 0")).toBeTruthy();
  });
});
