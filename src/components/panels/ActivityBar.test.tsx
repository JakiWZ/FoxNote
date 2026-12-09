import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import ActivityBar from "./ActivityBar";
import { DEFAULT_LAYOUT } from "../../lib/panels";

const noop = () => {};

describe("ActivityBar — pannelli fissi", () => {
  it("does not let a pinned panel be dragged away", () => {
    render(
      <ActivityBar side="left" layout={DEFAULT_LAYOUT} onToggle={noop} onMove={noop} />
    );
    for (const title of ["File", "Cerca", "Preferiti"]) {
      expect(screen.getByTitle(title).getAttribute("draggable")).toBe("false");
    }
  });

  it("offers no move option in the context menu for a pinned panel", () => {
    render(
      <ActivityBar side="left" layout={DEFAULT_LAYOUT} onToggle={noop} onMove={noop} />
    );
    fireEvent.contextMenu(screen.getByTitle("File"));
    expect(screen.queryByText(/sposta a destra/i)).toBeNull();
  });
});

describe("ActivityBar — pannelli spostabili", () => {
  it("marks a movable panel as draggable", () => {
    render(
      <ActivityBar side="right" layout={DEFAULT_LAYOUT} onToggle={noop} onMove={noop} />
    );
    expect(screen.getByTitle("Controllo versione").getAttribute("draggable")).toBe("true");
  });

  it("moves a panel to the other side from the context menu", () => {
    const onMove = vi.fn();
    render(
      <ActivityBar side="right" layout={DEFAULT_LAYOUT} onToggle={noop} onMove={onMove} />
    );
    fireEvent.contextMenu(screen.getByTitle("Tag"));
    fireEvent.click(screen.getByText(/sposta a sinistra/i));
    expect(onMove).toHaveBeenCalledWith("tags", "left");
  });

  it("asks to open the panel when its icon is clicked", () => {
    const onToggle = vi.fn();
    render(
      <ActivityBar side="right" layout={DEFAULT_LAYOUT} onToggle={onToggle} onMove={noop} />
    );
    fireEvent.click(screen.getByTitle("Struttura"));
    expect(onToggle).toHaveBeenCalledWith("outline");
  });
});

describe("ActivityBar — contenuto per lato", () => {
  it("shows only the panels assigned to its own side", () => {
    render(
      <ActivityBar side="left" layout={DEFAULT_LAYOUT} onToggle={noop} onMove={noop} />
    );
    expect(screen.getByTitle("File")).toBeTruthy();
    // Git lives on the right by default, so it must not appear here.
    expect(screen.queryByTitle("Controllo versione")).toBeNull();
  });
});
