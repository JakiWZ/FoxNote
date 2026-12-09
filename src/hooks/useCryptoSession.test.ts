import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useCryptoSession } from "./useCryptoSession";
import { cryptoLock, cryptoStatus } from "../lib/api";

vi.mock("../lib/api", () => ({
  cryptoLock: vi.fn(async () => {}),
  cryptoStatus: vi.fn(async () => ({ has_keyfile: true, unlocked: true })),
}));

describe("blocco automatico", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(cryptoLock).mockClear();
  });
  afterEach(() => vi.useRealTimers());

  it("after inactivity, open encrypted notes are sealed before the key is dropped", async () => {
    const order: string[] = [];
    vi.mocked(cryptoLock).mockImplementation(async () => void order.push("lock"));
    const beforeLock = vi.fn(async () => void order.push("seal"));
    const hook = renderHook(() => useCryptoSession("/v", 1, false, () => {}, beforeLock));
    await act(async () => vi.advanceTimersByTime(60_000));
    expect(order).toEqual(["seal", "lock"]);
    expect(hook.result.current.needsUnlock).toBe(true);
  });

  it("when the window loses focus, notes are sealed before the key is dropped", async () => {
    const order: string[] = [];
    vi.mocked(cryptoLock).mockImplementation(async () => void order.push("lock"));
    renderHook(() => useCryptoSession("/v", 0, true, () => {}, async () => void order.push("seal")));
    window.dispatchEvent(new Event("blur"));
    await act(async () => vi.advanceTimersByTime(250));
    expect(order).toEqual(["seal", "lock"]);
  });

  it("a vault without encryption is never locked", async () => {
    vi.mocked(cryptoStatus).mockResolvedValueOnce({ has_keyfile: false, unlocked: false } as never);
    const beforeLock = vi.fn(async () => {});
    renderHook(() => useCryptoSession("/v", 1, false, () => {}, beforeLock));
    await act(async () => vi.advanceTimersByTime(60_000));
    expect(cryptoLock).not.toHaveBeenCalled();
    expect(beforeLock).not.toHaveBeenCalled();
  });
});
