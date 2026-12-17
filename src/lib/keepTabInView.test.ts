import { afterEach, describe, expect, it, vi } from "vitest";
import { keepTabInView } from "./keepTabInView";

afterEach(() => vi.unstubAllGlobals());

// jsdom has no layout: sizes are given by hand, and resizes fired by hand.
function setup(tab: { left: number; width: number; active?: boolean }, scrollLeft = 0) {
  let resize = () => {};
  const disconnect = vi.fn();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(cb: () => void) {
        resize = cb;
      }
      observe() {}
      disconnect = disconnect;
    }
  );
  const list = document.createElement("div");
  const el = document.createElement("div");
  if (tab.active !== false) el.className = "dv-active-tab";
  list.append(el);
  Object.defineProperties(list, {
    clientWidth: { value: 300 },
    scrollLeft: { value: scrollLeft, writable: true },
  });
  Object.defineProperties(el, { offsetLeft: { value: tab.left }, offsetWidth: { value: tab.width } });
  const stop = keepTabInView(el);
  resize();
  return { list, stop, disconnect };
}

describe("keepTabInView", () => {
  it.fails("scrolls until a tab cut at the right edge is whole", () => {
    expect(setup({ left: 250, width: 120 }).list.scrollLeft).toBe(70);
  });

  it.fails("shows the start of a tab wider than the list", () => {
    expect(setup({ left: 250, width: 400 }).list.scrollLeft).toBe(250);
  });

  it.fails("scrolls back to a tab left of the view", () => {
    expect(setup({ left: 40, width: 100 }, 200).list.scrollLeft).toBe(40);
  });

  it("leaves a visible tab and a background tab where they are", () => {
    expect(setup({ left: 100, width: 100 }, 20).list.scrollLeft).toBe(20);
    expect(setup({ left: 500, width: 100, active: false }).list.scrollLeft).toBe(0);
  });

  it.fails("stops watching when the tab goes", () => {
    const { stop, disconnect } = setup({ left: 0, width: 100 });
    stop();
    expect(disconnect).toHaveBeenCalled();
  });
});
