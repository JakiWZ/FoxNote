import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import ViewButtons from "./ViewButtons";
import { BAR_VIEWS } from "../../lib/sidebar";

const items = (over: Record<string, Partial<{ title: string; short: string; disabled: boolean; run: () => void }>> = {}) =>
  BAR_VIEWS.map((v) => ({ key: v.key, title: v.title, icon: v.icon, run: vi.fn(), ...over[v.key] }));

describe("ViewButtons", () => {
  it("renders one button per item and runs the clicked one only", () => {
    const list = items();
    render(<ViewButtons items={list} labels={false} flash={null} />);
    expect(screen.getAllByRole("button")).toHaveLength(BAR_VIEWS.length);
    fireEvent.click(screen.getByRole("button", { name: "Dashboard" }));
    expect(list.find((i) => i.key === "dashboard")!.run).toHaveBeenCalledTimes(1);
    expect(list.find((i) => i.key === "graph")!.run).not.toHaveBeenCalled();
  });

  it("explains a disabled Kanban in its tooltip and ignores the click", () => {
    const run = vi.fn();
    render(
      <ViewButtons
        items={items({ kanban: { title: "Kanban — apri prima una nota", disabled: true, run } })}
        labels={false}
        flash={null}
      />,
    );
    const kanban = screen.getByRole("button", { name: "Kanban — apri prima una nota" });
    expect(kanban.getAttribute("aria-disabled")).toBe("true");
    fireEvent.mouseEnter(kanban);
    expect(screen.getByRole("tooltip").textContent).toBe("Kanban — apri prima una nota");
    fireEvent.click(kanban);
    fireEvent.click(kanban); // double click
    expect(run).not.toHaveBeenCalled();
  });

  it("shows names under the icons only when labels are on", () => {
    const { rerender } = render(<ViewButtons items={items()} labels={false} flash={null} />);
    expect(screen.queryByText("Grafo")).toBeNull();
    rerender(<ViewButtons items={items()} labels flash={null} />);
    expect(screen.getByText("Grafo")).toBeTruthy();
  });

  it("shows «Kanban» under a disabled Kanban while its name explains why", () => {
    render(
      <ViewButtons
        items={items({ kanban: { title: "Kanban — apri prima una nota", short: "Kanban", disabled: true } })}
        labels
        flash={null}
      />,
    );
    const kanban = screen.getByRole("button", { name: "Kanban — apri prima una nota" });
    expect(kanban.querySelector(".bar-label")?.textContent).toBe("Kanban");
  });

  it("flashes only the named view", () => {
    render(<ViewButtons items={items()} labels={false} flash="base" />);
    const flashing = screen.getAllByRole("button").filter((b) => b.classList.contains("flash"));
    expect(flashing.map((b) => b.getAttribute("aria-label"))).toEqual(["Base"]);
  });

  it("renders nothing for an empty list", () => {
    const { container } = render(<ViewButtons items={[]} labels flash={null} />);
    expect(container.innerHTML).toBe("");
  });
});
