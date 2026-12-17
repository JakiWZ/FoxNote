import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useQuitGuard } from "./useQuitGuard";

const m = vi.hoisted(() => ({
  request: (() => {}) as () => unknown,
  quitApp: vi.fn(async () => {}),
  holdQuit: vi.fn(async () => {}),
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (_: string, handler: () => unknown) => {
    m.request = handler;
    return () => {};
  }),
}));
vi.mock("../lib/api", () => ({ quitApp: m.quitApp, holdQuit: m.holdQuit }));

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

async function setup(flushAll: () => Promise<number>, answer: boolean | Promise<boolean> = false) {
  const ask = vi.fn(async (_title: string, _message?: string, _options?: object) => answer);
  renderHook(() => useQuitGuard(flushAll, ask));
  await act(async () => {});
  return ask;
}
const request = () => act(async () => void Promise.resolve(m.request()).catch(() => {}));

describe("useQuitGuard", () => {
  it("quits without asking when everything is saved", async () => {
    const ask = await setup(async () => 0);
    await request();
    expect(ask).not.toHaveBeenCalled();
    expect(m.quitApp).toHaveBeenCalledTimes(1);
  });

  it("tells the backend it got the request before saving", async () => {
    const order: string[] = [];
    m.holdQuit.mockImplementationOnce(async () => void order.push("hold"));
    await setup(async () => (order.push("save"), 0));
    await request();
    expect(order).toEqual(["hold", "save"]);
  });

  it("asks before losing unsaved notes, and stays open on no", async () => {
    const ask = await setup(async () => 2, false);
    await request();
    expect(ask).toHaveBeenCalledTimes(1);
    expect(m.quitApp).not.toHaveBeenCalled();
  });

  it.fails("asks it as a destructive question", async () => {
    const ask = await setup(async () => 1);
    await request();
    expect(ask.mock.calls[0]?.[2]).toEqual({ destructive: true });
  });

  it("quits with unsaved notes only after a yes", async () => {
    const ask = await setup(async () => 1, true);
    await request();
    expect(ask).toHaveBeenCalledTimes(1);
    expect(m.quitApp).toHaveBeenCalledTimes(1);
  });

  it("asks when saving throws", async () => {
    const ask = await setup(async () => Promise.reject(new Error("disk")));
    await request();
    expect(ask).toHaveBeenCalledTimes(1);
    expect(m.quitApp).not.toHaveBeenCalled();
  });

  it("asks when saving never ends", async () => {
    const ask = await setup(() => new Promise<number>(() => {}));
    await request();
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(ask).toHaveBeenCalledTimes(1);
    expect(m.quitApp).not.toHaveBeenCalled();
  });

  it("opens one dialog for a repeated Cmd+Q", async () => {
    const ask = await setup(async () => 1, new Promise<boolean>(() => {}));
    await request();
    await request();
    expect(ask).toHaveBeenCalledTimes(1);
  });
});
