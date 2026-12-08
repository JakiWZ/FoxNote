import { describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { useGlobalHotkeys, type HotkeyActions } from "./useGlobalHotkeys";
import { DEFAULT_SETTINGS } from "../lib/settings";

const hk = DEFAULT_SETTINGS.hotkeys;
const actions = (): HotkeyActions => ({
  commands: vi.fn(),
  palette: vi.fn(),
  terminal: vi.fn(),
  daily: vi.fn(),
  settings: vi.fn(),
});
const press = (key: string, mods: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent("keydown", { key, metaKey: true, cancelable: true, ...mods });
  window.dispatchEvent(e);
  return e;
};

describe("scorciatoie globali", () => {
  it("la nota di oggi usa l'azione attuale, non quella del primo render", () => {
    // At launch the daily action is created before the vault opens.
    const before = actions();
    const after = actions();
    const { rerender } = renderHook(({ a }) => useGlobalHotkeys(hk, a), {
      initialProps: { a: before },
    });
    rerender({ a: after });
    press("D", { shiftKey: true });
    expect(after.daily).toHaveBeenCalledTimes(1);
    expect(before.daily).not.toHaveBeenCalled();
  });

  it("ogni scorciatoia chiama la sua azione e blocca quella del browser", () => {
    const a = actions();
    renderHook(() => useGlobalHotkeys(hk, a));
    expect(press("p").defaultPrevented).toBe(true);
    press(",");
    press("P", { shiftKey: true });
    expect(a.palette).toHaveBeenCalledTimes(1);
    expect(a.settings).toHaveBeenCalledTimes(1);
    expect(a.commands).toHaveBeenCalledTimes(1);
    expect(a.daily).not.toHaveBeenCalled();
  });

  it("tasti senza scorciatoia passano senza effetti", () => {
    const a = actions();
    renderHook(() => useGlobalHotkeys(hk, a));
    expect(press("x").defaultPrevented).toBe(false);
    expect(press("p", { metaKey: false }).defaultPrevented).toBe(false);
    expect(Object.values(a).every((f) => vi.mocked(f).mock.calls.length === 0)).toBe(true);
  });

  it("dopo lo smontaggio non risponde più", () => {
    const a = actions();
    const { unmount } = renderHook(() => useGlobalHotkeys(hk, a));
    unmount();
    press(",");
    expect(a.settings).not.toHaveBeenCalled();
  });
});
