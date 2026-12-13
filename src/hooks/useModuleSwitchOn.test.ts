import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useModuleSwitchOn } from "./useModuleSwitchOn";
import type { ModuleId } from "../lib/modules";

type P = { modules: ModuleId[] | null; off: string[]; hidden: string[] };

function setup(initial: P) {
  const notify = vi.fn();
  const saveHidden = vi.fn();
  let hidden = initial.hidden;
  const hook = renderHook(
    (p: P) => {
      hidden = p.hidden;
      return useModuleSwitchOn(p.modules, p.off, () => hidden, saveHidden, notify);
    },
    { initialProps: initial },
  );
  return { ...hook, notify, saveHidden };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("useModuleSwitchOn", () => {
  it("says nothing on first render nor on the first module pick", () => {
    const { rerender, notify, result } = setup({ modules: null, off: [], hidden: [] });
    rerender({ modules: ["vita"], off: [], hidden: [] });
    expect(notify).not.toHaveBeenCalled();
    expect(result.current).toBeNull();
  });

  it("tells where a switched-on module is and flashes its button once", () => {
    const { rerender, notify, result } = setup({ modules: [], off: [], hidden: [] });
    rerender({ modules: ["vita"], off: [], hidden: [] });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0][0]).toMatch(/^Acceso: Diario e abitudini\./);
    act(() => vi.advanceTimersToNextFrame());
    expect(result.current).toBe("dashboard");
    act(() => vi.advanceTimersByTime(1500));
    expect(result.current).toBeNull();
  });

  it("joins several switch-ons into one toast", () => {
    const { rerender, notify } = setup({ modules: [], off: [], hidden: [] });
    rerender({ modules: ["dev", "vita"], off: [], hidden: [] });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0][0]).toContain(" · ");
  });

  it("stays silent when a module is switched off", () => {
    const { rerender, notify, result } = setup({ modules: ["vita"], off: [], hidden: [] });
    rerender({ modules: [], off: [], hidden: [] });
    expect(notify).not.toHaveBeenCalled();
    expect(result.current).toBeNull();
  });

  it("brings back a hidden button of the module switched on", () => {
    const { rerender, saveHidden } = setup({ modules: [], off: [], hidden: ["graph", "dashboard"] });
    rerender({ modules: ["vita"], off: [], hidden: ["graph", "dashboard"] });
    expect(saveHidden).toHaveBeenCalledWith(["graph"]);
  });

  it("does not save when nothing was hidden", () => {
    const { rerender, saveHidden } = setup({ modules: [], off: [], hidden: [] });
    rerender({ modules: ["vita"], off: [], hidden: [] });
    expect(saveHidden).not.toHaveBeenCalled();
  });

  it("leaves no timer behind after unmount", () => {
    const { rerender, unmount } = setup({ modules: [], off: [], hidden: [] });
    rerender({ modules: ["vita"], off: [], hidden: [] });
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
