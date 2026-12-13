import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import ViewButtons from "./ViewButtons";

describe("ViewButtons", () => {
  it("opens the graph and creates a board", () => {
    const openGraph = vi.fn();
    const newBoard = vi.fn();
    render(<ViewButtons openGraph={openGraph} newBoard={newBoard} />);
    fireEvent.click(screen.getByRole("button", { name: "Grafo" }));
    expect(openGraph).toHaveBeenCalledTimes(1);
    expect(newBoard).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Nuova lavagna" }));
    expect(newBoard).toHaveBeenCalledTimes(1);
  });
});
