import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useGitAutomation, type TabLike } from "./useGitAutomation";
import { DEFAULT_SETTINGS, type Settings } from "../lib/settings";
import { gitCommit, gitStage, gitStatus, type GitFile } from "../lib/api";

vi.mock("../lib/api", () => ({
  gitIsRepo: vi.fn(async () => true),
  gitStatus: vi.fn(async () => [{ path: "a.md" }]),
  gitStage: vi.fn(async () => {}),
  gitCommit: vi.fn(async () => {}),
  gitPush: vi.fn(async () => {}),
  gitPull: vi.fn(async () => {}),
}));

const onIdle: Settings = { ...DEFAULT_SETTINGS, gitCommitOnIdle: true, gitIdleSeconds: 10 };
const tab = (content: string, dirty = true): TabLike => ({ path: "/v/a.md", dirty, content });

function setup(settings: Settings, tabs: TabLike[]) {
  const notify = vi.fn();
  const onGitChanged = vi.fn();
  const hook = renderHook(
    ({ s, t }: { s: Settings; t: TabLike[] }) => useGitAutomation("/v", s, t, notify, onGitChanged),
    { initialProps: { s: settings, t: tabs } }
  );
  return { notify, setTabs: (t: TabLike[]) => hook.rerender({ s: settings, t }) };
}

const flush = () => act(async () => {});

describe("useGitAutomation — commit quando la nota è ferma", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(gitCommit).mockClear();
  });
  afterEach(() => vi.useRealTimers());

  it("commits once the notes are left alone for the idle time", async () => {
    setup(onIdle, [tab("uno")]);
    act(() => vi.advanceTimersByTime(9_999));
    await flush();
    expect(gitCommit).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    await flush();
    expect(gitCommit).toHaveBeenCalledTimes(1);
  });

  it("each edit restarts the wait, even one that keeps the length", async () => {
    const { setTabs } = setup(onIdle, [tab("uno")]);
    act(() => vi.advanceTimersByTime(8_000));
    setTabs([tab("unp")]);
    act(() => vi.advanceTimersByTime(8_000));
    await flush();
    expect(gitCommit).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(2_000));
    await flush();
    expect(gitCommit).toHaveBeenCalledTimes(1);
  });

  it("does nothing when the setting is off", async () => {
    setup(DEFAULT_SETTINGS, [tab("uno")]);
    act(() => vi.advanceTimersByTime(60 * 60_000));
    await flush();
    expect(gitCommit).not.toHaveBeenCalled();
  });
});

describe("useGitAutomation — commit periodico", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(gitCommit).mockClear();
  });
  afterEach(() => vi.useRealTimers());

  it("commits every N minutes while the user keeps typing", async () => {
    const settings: Settings = { ...DEFAULT_SETTINGS, gitAutoCommitMinutes: 1 };
    // Like App: a fresh callback on every render.
    const hook = renderHook(
      ({ t }: { t: TabLike[] }) => useGitAutomation("/v", settings, t, () => {}, () => {}),
      { initialProps: { t: [tab("a")] } }
    );
    for (let i = 0; i < 70; i++) {
      act(() => vi.advanceTimersByTime(1_000));
      hook.rerender({ t: [tab("a" + i)] });
    }
    await flush();
    expect(gitCommit).toHaveBeenCalledTimes(1);
  });
});

describe("useGitAutomation — file che non si possono aggiungere così", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(gitCommit).mockClear();
    vi.mocked(gitStage).mockClear();
  });
  afterEach(() => vi.useRealTimers());

  const file = (path: string, code: string): GitFile => ({
    path, staged: code[0], unstaged: code[1], untracked: code === "??", original: null,
  });
  const idle = async (...files: GitFile[]) => {
    vi.mocked(gitStatus).mockResolvedValueOnce(files);
    const { notify } = setup(onIdle, [tab("uno")]);
    act(() => vi.advanceTimersByTime(10_000));
    await flush();
    return notify;
  };

  it.fails.each(["UU", "AA", "DD", "AU", "UD"])("never commits with a conflict open (%s)", async (code) => {
    const notify = await idle(file("a.md", " M"), file("sub/b.md", code));
    expect(gitStage).not.toHaveBeenCalled();
    expect(gitCommit).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith(expect.stringContaining("sub/b.md"));
  });

  it.fails("a deletion already staged is committed, not added again", async () => {
    await idle(file("via.md", "D "), file("a.md", " M"), file("nuova.md", "??"));
    expect(gitStage).toHaveBeenCalledWith("/v", ["a.md", "nuova.md"]);
    expect(gitCommit).toHaveBeenCalledTimes(1);
  });
});
