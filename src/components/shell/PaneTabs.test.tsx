import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import PaneTabs from "./PaneTabs";
import type { Tab } from "../../hooks/useTabs";

const tab = (name: string, extra: Partial<Tab> = {}) =>
  ({ path: `/v/${name}.md`, name, content: "", dirty: false, ...extra }) as Tab;

function setup(over: Partial<React.ComponentProps<typeof PaneTabs>> = {}) {
  const props = {
    tabs: [tab("a"), tab("b"), tab("c")],
    activePath: "/v/a.md",
    pinned: new Set<string>(["/v/c.md"]),
    canGoBack: false,
    canGoForward: false,
    onNavBack: vi.fn(),
    onNavForward: vi.fn(),
    setActivePath: vi.fn(),
    setPinned: vi.fn(),
    closeTab: vi.fn(),
    onNew: vi.fn(),
    onSplit: vi.fn(),
    canRight: true,
    canBelow: true,
    ...over,
  };
  render(<PaneTabs {...props} />);
  return props;
}

describe("PaneTabs", () => {
  it("lists pinned tabs first", () => {
    setup();
    const names = [...document.querySelectorAll(".tab")].map((t) => t.textContent);
    expect(names[0]).toContain("c");
  });

  it("selects on click and closes with the x", () => {
    const p = setup();
    fireEvent.click(screen.getByText("b"));
    expect(p.setActivePath).toHaveBeenCalledWith("/v/b.md");
    fireEvent.click(document.querySelectorAll(".tab .close")[0]);
    expect(p.closeTab).toHaveBeenCalledWith("/v/a.md");
  });

  it("pins on double click", () => {
    const p = setup();
    fireEvent.doubleClick(screen.getByText("b"));
    expect(p.setPinned).toHaveBeenCalled();
  });

  it("right-click shows the menu and split below works", () => {
    const p = setup();
    fireEvent.contextMenu(screen.getByText("b"));
    for (const l of ["Chiudi", "Fissa", "Dividi a destra", "Dividi sotto"])
      expect(screen.getByText(l)).toBeTruthy();
    fireEvent.click(screen.getByText("Dividi sotto"));
    expect(p.onSplit).toHaveBeenCalledWith("/v/b.md", "below");
    expect(screen.queryByText("Dividi sotto")).toBeNull();
  });

  it("disables split right without room", () => {
    const p = setup({ canRight: false });
    fireEvent.contextMenu(screen.getByText("b"));
    const item = screen.getByText("Dividi a destra").closest("button")!;
    expect(item.getAttribute("aria-disabled")).toBe("true");
    expect(item.title).toBe("Non c'è spazio per dividere a destra");
    fireEvent.click(item);
    expect(p.onSplit).not.toHaveBeenCalled();
  });

  it("disables split below without room", () => {
    const p = setup({ canBelow: false });
    fireEvent.contextMenu(screen.getByText("b"));
    const item = screen.getByText("Dividi sotto").closest("button")!;
    expect(item.getAttribute("aria-disabled")).toBe("true");
    expect(item.title).toBe("Non c'è spazio per dividere sotto");
    fireEvent.click(item);
    expect(p.onSplit).not.toHaveBeenCalled();
  });

  it("the menu offers menu items and focuses the first one", () => {
    setup();
    fireEvent.contextMenu(screen.getByText("b"));
    const items = screen.getAllByRole("menuitem");
    expect(items.map((i) => i.textContent)).toEqual(["Chiudi", "Fissa", "Dividi a destra", "Dividi sotto"]);
    expect(document.activeElement).toBe(items[0]);
  });

  it("a disabled split says why to screen readers too", () => {
    setup({ canRight: false });
    fireEvent.contextMenu(screen.getByText("b"));
    const item = screen.getByRole("menuitem", { name: "Dividi a destra" });
    const reason = document.getElementById(item.getAttribute("aria-describedby") ?? "");
    expect(reason?.textContent).toBe("Non c'è spazio per dividere a destra");
  });

  it("the tab list offers menu items and focuses the first one", () => {
    setup();
    fireEvent.click(screen.getByLabelText("Schede aperte"));
    const items = screen.getAllByRole("menuitem");
    expect(items).toHaveLength(3);
    expect(document.activeElement).toBe(items[0]);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menuitem")).toBeNull();
  });

  it("the close and pin buttons are named after their note", () => {
    const p = setup();
    fireEvent.click(screen.getByRole("button", { name: "Chiudi a" }));
    expect(p.closeTab).toHaveBeenCalledWith("/v/a.md");
    fireEvent.click(screen.getByRole("button", { name: "Sfissa c" }));
    expect(p.setPinned).toHaveBeenCalled();
  });

  it("Esc closes the menu", () => {
    setup();
    fireEvent.contextMenu(screen.getByText("b"));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByText("Dividi sotto")).toBeNull();
  });

  it("the list button picks a tab; plus opens a new one", () => {
    const p = setup();
    fireEvent.click(screen.getByLabelText("Schede aperte"));
    fireEvent.click(screen.getAllByText("b").at(-1)!);
    expect(p.setActivePath).toHaveBeenCalledWith("/v/b.md");
    fireEvent.click(screen.getByLabelText("Nuova scheda"));
    expect(p.onNew).toHaveBeenCalled();
  });
});
