import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";

const aiUnload = vi.fn();
vi.mock("../lib/api", () => ({ aiUnload: (...a: unknown[]) => aiUnload(...a) }));

import { useAiUnload } from "./useAiUnload";
import { DEFAULT_SETTINGS, type Settings } from "../lib/settings";

const on: Settings = { ...DEFAULT_SETTINGS, aiEnabled: true, aiBackgroundSeconds: 60 };
const fire = (name: "blur" | "focus") => window.dispatchEvent(new Event(name));
const setHidden = (hidden: boolean) => {
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
  document.dispatchEvent(new Event("visibilitychange"));
};

beforeEach(() => {
  vi.useFakeTimers();
  aiUnload.mockReset().mockResolvedValue(undefined);
});
afterEach(() => {
  vi.useRealTimers();
  Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
});

describe("useAiUnload", () => {
  it("unloads after the background delay away from the app", () => {
    renderHook(() => useAiUnload(on));
    fire("blur");
    vi.advanceTimersByTime(59_999);
    expect(aiUnload).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(aiUnload).toHaveBeenCalledWith();
  });

  it("keeps the model when the user comes back before the delay", () => {
    renderHook(() => useAiUnload(on));
    fire("blur");
    vi.advanceTimersByTime(30_000);
    fire("focus");
    vi.advanceTimersByTime(120_000);
    expect(aiUnload).not.toHaveBeenCalled();
  });

  it("counts the delay from the last blur, once", () => {
    renderHook(() => useAiUnload(on));
    fire("blur");
    vi.advanceTimersByTime(40_000);
    fire("blur");
    vi.advanceTimersByTime(40_000);
    expect(aiUnload).not.toHaveBeenCalled();
    vi.advanceTimersByTime(20_000);
    expect(aiUnload).toHaveBeenCalledTimes(1);
  });

  it("unloads at once when the window is minimized or the app hidden", () => {
    renderHook(() => useAiUnload(on));
    fire("blur");
    setHidden(true);
    expect(aiUnload).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(120_000);
    expect(aiUnload).toHaveBeenCalledTimes(1);
  });

  it("does nothing when showing the window again", () => {
    renderHook(() => useAiUnload(on));
    setHidden(false);
    expect(aiUnload).not.toHaveBeenCalled();
  });

  it("unloads right away with a zero delay", () => {
    renderHook(() => useAiUnload({ ...on, aiBackgroundSeconds: 0 }));
    fire("blur");
    vi.advanceTimersByTime(0);
    expect(aiUnload).toHaveBeenCalledTimes(1);
  });

  it("unloads even when AI is off", () => {
    renderHook(() => useAiUnload({ ...on, aiEnabled: false }));
    fire("blur");
    setHidden(true);
    vi.advanceTimersByTime(120_000);
    expect(aiUnload).toHaveBeenCalled();
  });

  it("does not count down while a fox reply is streaming", () => {
    renderHook(() => useAiUnload(on, true));
    fire("blur");
    vi.advanceTimersByTime(120_000);
    expect(aiUnload).not.toHaveBeenCalled();
  });

  it("counts down once the reply ends if the window is still away", () => {
    const { rerender } = renderHook(({ busy }) => useAiUnload(on, busy), { initialProps: { busy: true } });
    fire("blur");
    vi.advanceTimersByTime(90_000);
    rerender({ busy: false });
    vi.advanceTimersByTime(59_999);
    expect(aiUnload).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(aiUnload).toHaveBeenCalledTimes(1);
  });

  it("does not count down when the reply ends after the user came back", () => {
    const { rerender } = renderHook(({ busy }) => useAiUnload(on, busy), { initialProps: { busy: true } });
    fire("blur");
    fire("focus");
    rerender({ busy: false });
    vi.advanceTimersByTime(120_000);
    expect(aiUnload).not.toHaveBeenCalled();
  });

  it("stops a running countdown when a reply starts", () => {
    const { rerender } = renderHook(({ busy }) => useAiUnload(on, busy), { initialProps: { busy: false } });
    fire("blur");
    vi.advanceTimersByTime(30_000);
    rerender({ busy: true });
    vi.advanceTimersByTime(120_000);
    expect(aiUnload).not.toHaveBeenCalled();
  });

  it("still unloads at once when hidden during a reply", () => {
    renderHook(() => useAiUnload(on, true));
    setHidden(true);
    expect(aiUnload).toHaveBeenCalledTimes(1);
  });

  it("stops listening when unmounted, and survives engine errors", async () => {
    aiUnload.mockRejectedValue("motore non risponde");
    const { unmount } = renderHook(() => useAiUnload(on));
    setHidden(true);
    await vi.runAllTimersAsync();
    unmount();
    fire("blur");
    setHidden(true);
    vi.advanceTimersByTime(120_000);
    expect(aiUnload).toHaveBeenCalledTimes(1);
  });
});
