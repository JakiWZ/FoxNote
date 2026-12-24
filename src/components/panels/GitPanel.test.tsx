import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { mockIPC, clearMocks } from "@tauri-apps/api/mocks";
import GitPanel from "./GitPanel";

/** Stand in for the Rust side: `handlers` maps command name → return value. */
function mockGit(handlers: Record<string, unknown>) {
  const calls: { cmd: string; args: Record<string, unknown> }[] = [];
  mockIPC((cmd, args) => {
    calls.push({ cmd, args: (args ?? {}) as Record<string, unknown> });
    if (cmd in handlers) {
      const v = handlers[cmd];
      if (v instanceof Error) throw v;
      return v;
    }
    return null;
  });
  return calls;
}

const AVAILABLE = { available: true, version: "git version 2.55.0", path: "/opt/homebrew/bin/git" };
const BRANCH = { name: "main", ahead: 0, behind: 0, upstream: null };

afterEach(() => clearMocks());

describe("GitPanel — git non disponibile", () => {
  it("says git is missing and suggests how to install it", async () => {
    mockGit({ git_available: { available: false, version: "", path: "" } });
    render(<GitPanel vault="/v" onNotify={() => {}} />);
    expect(await screen.findByText(/git non trovato/i)).toBeTruthy();
    expect(screen.getByText(/git-scm.com/)).toBeTruthy();
  });
});

describe("GitPanel — cartella senza repository", () => {
  it("offers to initialise instead of doing it on its own", async () => {
    mockGit({ git_available: AVAILABLE, git_is_repo: false });
    render(<GitPanel vault="/v" onNotify={() => {}} />);
    expect(await screen.findByText(/non è un repository/i)).toBeTruthy();
    expect(screen.getByRole("button", { name: /inizializza/i })).toBeTruthy();
  });

  it("does not initialise anything before the button is pressed", async () => {
    const calls = mockGit({ git_available: AVAILABLE, git_is_repo: false });
    render(<GitPanel vault="/v" onNotify={() => {}} />);
    await screen.findByRole("button", { name: /inizializza/i });
    expect(calls.some((c) => c.cmd === "git_init")).toBe(false);
  });

  it("runs git_init on the right folder when pressed", async () => {
    const calls = mockGit({ git_available: AVAILABLE, git_is_repo: false, git_init: "ok" });
    render(<GitPanel vault="/mio/vault" onNotify={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: /inizializza/i }));
    await waitFor(() => expect(calls.some((c) => c.cmd === "git_init")).toBe(true));
    expect(calls.find((c) => c.cmd === "git_init")!.args.root).toBe("/mio/vault");
  });

  // `git remote add` fails outside a repository, and this button is shown only there.
  it("setting a remote creates the repository first", async () => {
    const calls = mockGit({ git_available: AVAILABLE, git_is_repo: false, git_init: "ok" });
    render(<GitPanel vault="/mio/vault" onNotify={() => {}} />);
    const url = "git@github.com:ada/note.git";
    fireEvent.change(await screen.findByPlaceholderText(/utente\/repo/), { target: { value: url } });
    fireEvent.click(screen.getByRole("button", { name: /imposta remote/i }));
    await waitFor(() => expect(calls.some((c) => c.cmd === "git_set_remote")).toBe(true));
    const order = calls.map((c) => c.cmd).filter((c) => c === "git_init" || c === "git_set_remote");
    expect(order).toEqual(["git_init", "git_set_remote"]);
  });
});

describe("GitPanel — cambio di vault", () => {
  it("drops the changes of the old vault when they arrive last", async () => {
    let endOld = (_: unknown) => {};
    const file = (path: string) => [{ path, staged: " ", unstaged: "M", untracked: false, original: null }];
    mockIPC((cmd, args) => {
      if (cmd === "git_available") return AVAILABLE;
      if (cmd === "git_is_repo" || cmd === "git_trusted") return true;
      if (cmd === "git_branch") return BRANCH;
      if (cmd !== "git_status") return null;
      return (args as { root: string }).root === "/a" ? new Promise((r) => (endOld = r)) : file("nuovo.md");
    });
    const onNotify = () => {};
    const { rerender } = render(<GitPanel vault="/a" onNotify={onNotify} />);
    await waitFor(() => expect(endOld.length).toBe(1));
    await new Promise((r) => setTimeout(r, 20));
    rerender(<GitPanel vault="/b" onNotify={onNotify} />);
    await screen.findByText("nuovo.md");
    endOld(file("vecchio.md"));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText("vecchio.md")).toBeNull();
    expect(screen.getByText("nuovo.md")).toBeTruthy();
  });
});

describe("GitPanel — cartella non ancora autorizzata", () => {
  it("asks before running git, then works as usual", async () => {
    const handlers: Record<string, unknown> = {
      git_available: AVAILABLE, git_is_repo: true, git_trusted: false, git_branch: BRANCH, git_status: [],
    };
    const calls = mockGit(handlers);
    render(<GitPanel vault="/ricevuto" onNotify={() => {}} />);
    const button = await screen.findByRole("button", { name: /mi fido/i });
    expect(calls.some((c) => c.cmd === "git_status" || c.cmd === "git_branch")).toBe(false);
    handlers.git_trusted = true;
    fireEvent.click(button);
    expect(await screen.findByText("Nessuna modifica.")).toBeTruthy();
    expect(calls.find((c) => c.cmd === "git_trust")!.args.paths).toEqual(["/ricevuto"]);
  });

  it("keeps asking and says why when the choice cannot be saved", async () => {
    const onNotify = vi.fn();
    mockGit({ git_available: AVAILABLE, git_is_repo: true, git_trusted: false, git_trust: new Error("disco pieno") });
    render(<GitPanel vault="/v" onNotify={onNotify} />);
    fireEvent.click(await screen.findByRole("button", { name: /mi fido/i }));
    await waitFor(() => expect(onNotify).toHaveBeenCalledWith(expect.stringContaining("disco pieno")));
    expect(screen.getByText("Ti fidi di questa cartella?")).toBeTruthy();
  });
});

describe("GitPanel — repository con modifiche", () => {
  const withChanges = (files: unknown[]) => ({
    git_available: AVAILABLE,
    git_is_repo: true,
    git_trusted: true,
    git_branch: BRANCH,
    git_status: files,
  });
  const file = (path: string, staged = " ", unstaged = "M") => ({
    path,
    staged,
    unstaged,
    untracked: staged === "?",
    original: null,
  });

  it("lists changed files, including names with spaces", async () => {
    mockGit(withChanges([file("cartella senza nome 3/nota.md")]));
    render(<GitPanel vault="/v" onNotify={() => {}} />);
    expect(await screen.findByText("nota.md")).toBeTruthy();
  });

  it("shows the current branch", async () => {
    mockGit(withChanges([]));
    render(<GitPanel vault="/v" onNotify={() => {}} />);
    expect(await screen.findByText("main")).toBeTruthy();
  });

  it("keeps commit disabled with nothing staged", async () => {
    mockGit(withChanges([file("a.md")]));
    render(<GitPanel vault="/v" onNotify={() => {}} />);
    const commit = (await screen.findByRole("button", { name: /^Commit$/ })) as HTMLButtonElement;
    expect(commit.disabled).toBe(true);
  });

  it("keeps commit disabled while the message is empty", async () => {
    mockGit(withChanges([file("a.md", "M", " ")]));
    render(<GitPanel vault="/v" onNotify={() => {}} />);
    const commit = (await screen.findByRole("button", { name: /^Commit$/ })) as HTMLButtonElement;
    expect(commit.disabled).toBe(true);
  });

  it("commits with the typed message once something is staged", async () => {
    const calls = mockGit({ ...withChanges([file("a.md", "M", " ")]), git_commit: "ok" });
    render(<GitPanel vault="/v" onNotify={() => {}} />);
    const box = await screen.findByPlaceholderText(/messaggio di commit/i);
    fireEvent.change(box, { target: { value: "prova" } });
    fireEvent.click(screen.getByRole("button", { name: /^Commit$/ }));
    await waitFor(() => expect(calls.some((c) => c.cmd === "git_commit")).toBe(true));
    expect(calls.find((c) => c.cmd === "git_commit")!.args.message).toBe("prova");
  });

  it("does not push unless the user asks for it", async () => {
    const calls = mockGit({ ...withChanges([file("a.md", "M", " ")]), git_commit: "ok" });
    render(<GitPanel vault="/v" onNotify={() => {}} />);
    const box = await screen.findByPlaceholderText(/messaggio di commit/i);
    fireEvent.change(box, { target: { value: "prova" } });
    fireEvent.click(screen.getByRole("button", { name: /^Commit$/ }));
    await waitFor(() => expect(calls.some((c) => c.cmd === "git_commit")).toBe(true));
    expect(calls.some((c) => c.cmd === "git_push")).toBe(false);
  });

  it("after a commit whose push failed, shows what is left to commit", async () => {
    const handlers: Record<string, unknown> = {
      ...withChanges([file("a.md", "M", " ")]),
      git_commit: "ok",
      git_push: new Error("nessun remote"),
    };
    mockGit(handlers);
    render(<GitPanel vault="/v" onNotify={() => {}} />);
    fireEvent.change(await screen.findByPlaceholderText(/messaggio di commit/i), { target: { value: "prova" } });
    handlers.git_status = [];
    fireEvent.click(screen.getByRole("button", { name: "Commit e push" }));
    expect(await screen.findByText("Nessuna modifica.")).toBeTruthy();
  });

  it("reports a failure instead of swallowing it", async () => {
    const notify = vi.fn();
    mockGit({
      git_available: AVAILABLE,
      git_is_repo: true,
      git_branch: BRANCH,
      git_status: [],
      git_pull: new Error("conflitto"),
    });
    render(<GitPanel vault="/v" onNotify={notify} />);
    fireEvent.click(await screen.findByTitle("Pull"));
    await waitFor(() => expect(notify).toHaveBeenCalled());
  });
});

describe("GitPanel — conflitto dopo un pull", () => {
  it.fails("shows the conflict among the changes, to add once solved, and out of «aggiungi tutto»", async () => {
    const calls = mockGit({
      git_available: AVAILABLE, git_is_repo: true, git_trusted: true, git_branch: BRANCH,
      git_status: [
        { path: "conflitto.md", staged: "A", unstaged: "A", untracked: false, original: null },
        { path: "altra.md", staged: " ", unstaged: "M", untracked: false, original: null },
      ],
    });
    render(<GitPanel vault="/v" onNotify={() => {}} />);
    await screen.findByText("conflitto.md");
    expect(screen.queryByText(/In stage/)).toBeNull();
    fireEvent.click(screen.getByText("aggiungi tutto"));
    await waitFor(() => expect(calls.find((c) => c.cmd === "git_stage")?.args.paths).toEqual(["altra.md"]));
  });
});
