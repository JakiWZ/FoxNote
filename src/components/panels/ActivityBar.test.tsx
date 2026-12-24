import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import ActivityBar from "./ActivityBar";
import ViewButtons from "../shell/ViewButtons";
import BarButton from "../shell/BarButton";
import { DEFAULT_LAYOUT } from "../../lib/panels";

const noop = () => {};

describe("ActivityBar — pannelli fissi", () => {
  it("does not let a pinned panel be dragged away", () => {
    render(
      <ActivityBar side="left" layout={DEFAULT_LAYOUT} onToggle={noop} onMove={noop} />
    );
    for (const title of ["File", "Cerca", "Preferiti"]) {
      expect(screen.getByRole("button", { name: title }).getAttribute("draggable")).toBe("false");
    }
  });

  it("offers no move option in the context menu for a pinned panel", () => {
    render(
      <ActivityBar side="left" layout={DEFAULT_LAYOUT} onToggle={noop} onMove={noop} />
    );
    fireEvent.contextMenu(screen.getByRole("button", { name: "File" }));
    expect(screen.queryByText(/sposta a destra/i)).toBeNull();
  });
});

describe("ActivityBar — pannelli spostabili", () => {
  it("marks a movable panel as draggable", () => {
    render(
      <ActivityBar side="right" layout={DEFAULT_LAYOUT} onToggle={noop} onMove={noop} />
    );
    expect(screen.getByRole("button", { name: "Controllo versione" }).getAttribute("draggable")).toBe("true");
  });

  it("shows a short name under a long panel title", () => {
    render(
      <ActivityBar side="right" layout={DEFAULT_LAYOUT} onToggle={noop} onMove={noop} labels />
    );
    const git = screen.getByRole("button", { name: "Controllo versione" });
    expect(git.querySelector(".bar-label")?.textContent).toBe("Versione");
  });

  it("moves a panel to the other side from the context menu", () => {
    const onMove = vi.fn();
    render(
      <ActivityBar side="right" layout={DEFAULT_LAYOUT} onToggle={noop} onMove={onMove} />
    );
    fireEvent.contextMenu(screen.getByRole("button", { name: "Tag" }));
    fireEvent.click(screen.getByText(/sposta a sinistra/i));
    expect(onMove).toHaveBeenCalledWith("tags", "left");
  });

  it("asks to open the panel when its icon is clicked", () => {
    const onToggle = vi.fn();
    render(
      <ActivityBar side="right" layout={DEFAULT_LAYOUT} onToggle={onToggle} onMove={noop} />
    );
    fireEvent.click(screen.getByRole("button", { name: "Struttura" }));
    expect(onToggle).toHaveBeenCalledWith("outline");
  });
});

describe("ActivityBar — contenuto per lato", () => {
  it("shows only the panels assigned to its own side", () => {
    render(
      <ActivityBar side="left" layout={DEFAULT_LAYOUT} onToggle={noop} onMove={noop} />
    );
    expect(screen.getByRole("button", { name: "File" })).toBeTruthy();
    // Git lives on the right by default, so it must not appear here.
    expect(screen.queryByRole("button", { name: "Controllo versione" })).toBeNull();
  });
});

describe("ActivityBar — nomi e personalizzazione", () => {
  it("gets the labels class and shows names when labels are on", () => {
    const { container } = render(
      <ActivityBar side="left" layout={DEFAULT_LAYOUT} onToggle={noop} onMove={noop} labels />
    );
    expect(container.firstElementChild!.classList.contains("labels")).toBe(true);
    expect(screen.getByText("File")).toBeTruthy();
  });

  it("stays icon-only without labels", () => {
    const { container } = render(
      <ActivityBar side="left" layout={DEFAULT_LAYOUT} onToggle={noop} onMove={noop} labels={false} />
    );
    expect(container.firstElementChild!.classList.contains("labels")).toBe(false);
    expect(screen.queryByText("File")).toBeNull();
  });

  it("asks to customize on right-click on the bar background or spacer", () => {
    const onCustomize = vi.fn();
    const { container } = render(
      <ActivityBar
        side="left"
        layout={DEFAULT_LAYOUT}
        onToggle={noop}
        onMove={noop}
        labels={false}
        onCustomize={onCustomize}
        extras={<div className="spacer" data-testid="spacer" />}
      />
    );
    fireEvent.contextMenu(container.firstElementChild!, { clientX: 10, clientY: 20 });
    expect(onCustomize).toHaveBeenLastCalledWith(10, 20);
    fireEvent.contextMenu(screen.getByTestId("spacer"), { clientX: 5, clientY: 6 });
    expect(onCustomize).toHaveBeenLastCalledWith(5, 6);
  });

  it("keeps the move menu on a panel button and does not customize", () => {
    const onCustomize = vi.fn();
    render(
      <ActivityBar
        side="right"
        layout={DEFAULT_LAYOUT}
        onToggle={noop}
        onMove={noop}
        labels={false}
        onCustomize={onCustomize}
      />
    );
    fireEvent.contextMenu(screen.getByRole("button", { name: "Tag" }));
    expect(onCustomize).not.toHaveBeenCalled();
    expect(screen.getByText(/sposta a sinistra/i)).toBeTruthy();
  });
});

describe("ActivityBar — nessuna vista in barra", () => {
  it("keeps panels, settings and help usable when every view button is hidden", () => {
    const onToggle = vi.fn();
    const onSettings = vi.fn();
    render(
      <ActivityBar
        side="left"
        layout={DEFAULT_LAYOUT}
        onToggle={onToggle}
        onMove={noop}
        extras={
          <>
            <ViewButtons items={[]} labels={false} flash={null} />
            <BarButton label="Impostazioni" icon="settings" showLabel={false} onClick={onSettings} />
            <BarButton label="Aiuto" icon="command" showLabel={false} onClick={noop} />
          </>
        }
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Cerca" }));
    expect(onToggle).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Impostazioni" }));
    expect(onSettings).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Aiuto" })).toBeTruthy();
  });
});
