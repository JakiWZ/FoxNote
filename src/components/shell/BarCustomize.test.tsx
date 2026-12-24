import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { BAR_VIEWS } from "../../lib/sidebar";
import BarCustomize from "./BarCustomize";

function setup(hidden: string[] = [], views = BAR_VIEWS) {
  const p = {
    onHidden: vi.fn(),
    onLabels: vi.fn(),
    onClose: vi.fn(),
  };
  render(<BarCustomize x={10} y={20} views={views} hidden={hidden} labels onClose={p.onClose} onHidden={p.onHidden} onLabels={p.onLabels} />);
  return p;
}

describe("BarCustomize", () => {
  it("hides a view when its checkbox is cleared", () => {
    const p = setup();
    fireEvent.click(screen.getByRole("checkbox", { name: "Grafo" }));
    expect(p.onHidden).toHaveBeenCalledWith(["graph"]);
  });

  it("shows a hidden view again when re-checked", () => {
    const p = setup(["graph", "base"]);
    expect((screen.getByRole("checkbox", { name: "Grafo" }) as HTMLInputElement).checked).toBe(false);
    fireEvent.click(screen.getByRole("checkbox", { name: "Grafo" }));
    expect(p.onHidden).toHaveBeenCalledWith(["base"]);
  });

  it("toggles the names under the icons", () => {
    const p = setup();
    fireEvent.click(screen.getByRole("checkbox", { name: "Mostra i nomi sotto le icone" }));
    expect(p.onLabels).toHaveBeenCalledWith(false);
  });

  it("closes on Escape and on backdrop click", () => {
    const p = setup();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(p.onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(document.querySelector(".menu-backdrop")!);
    expect(p.onClose).toHaveBeenCalledTimes(2);
  });

  it("still opens with every view hidden, all unchecked", () => {
    setup(BAR_VIEWS.map((v) => v.key));
    for (const v of BAR_VIEWS) expect((screen.getByRole("checkbox", { name: v.title }) as HTMLInputElement).checked).toBe(false);
  });

  it("moves up when opened near the bottom edge", () => {
    const spy = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockReturnValue({ width: 200, height: 300 } as DOMRect);
    const y = window.innerHeight - 10;
    render(<BarCustomize x={10} y={y} views={BAR_VIEWS} hidden={[]} labels onClose={vi.fn()} onHidden={vi.fn()} onLabels={vi.fn()} />);
    const top = parseFloat((document.querySelector(".bar-customize") as HTMLElement).style.top);
    expect(top).toBe(window.innerHeight - 300 - 8);
    spy.mockRestore();
  });
});
