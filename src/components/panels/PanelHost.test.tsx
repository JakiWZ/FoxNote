import { describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { OutlineList } from "./PanelHost";

const outline = [
  { level: 1, text: "Titolo 🦊", slug: "titolo" },
  { level: 2, text: "Sotto", slug: "sotto" },
];

describe("OutlineList", () => {
  it("lists the headings, indented by level", () => {
    render(<OutlineList outline={outline} mode="live" setMode={() => {}} />);
    expect(screen.getByText("Sotto").style.paddingLeft).toBe("22px");
  });

  it("a click from Live switches to Split so the heading can be shown", () => {
    const setMode = vi.fn();
    render(<OutlineList outline={outline} mode="live" setMode={setMode} />);
    fireEvent.click(screen.getByText("Titolo 🦊"));
    expect(setMode).toHaveBeenCalledWith("split");
  });

  it("an empty note says there are no headings", () => {
    render(<OutlineList outline={[]} mode="live" setMode={() => {}} />);
    expect(screen.getByText("Nessun titolo")).toBeTruthy();
  });

  it.fails("is not redrawn when the parent re-renders with the same headings", () => {
    // Count the passes over the headings: the work a redraw costs.
    const list = [...outline];
    const map = vi.spyOn(list, "map");
    const setMode = () => {};
    let bump!: () => void;
    function Parent() {
      const [n, setN] = useState(0);
      bump = () => setN(n + 1);
      return (
        <div data-n={n}>
          <OutlineList outline={list} mode="live" setMode={setMode} />
        </div>
      );
    }
    render(<Parent />);
    act(() => bump());
    act(() => bump());
    expect(map).toHaveBeenCalledTimes(1);
  });
});
