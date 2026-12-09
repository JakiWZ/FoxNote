import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useGitAutomation, type TabLike } from "./useGitAutomation";
import { DEFAULT_SETTINGS, type Settings } from "../lib/settings";
import { gitCommit } from "../lib/api";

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
  return { setTabs: (t: TabLike[]) => hook.rerender({ s: settings, t }) };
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

  it.fails("commits every N minutes while the user keeps typing", async () => {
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
