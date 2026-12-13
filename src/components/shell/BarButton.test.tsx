import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import BarButton from "./BarButton";

function setup(props: Partial<Parameters<typeof BarButton>[0]> = {}) {
  render(
    <BarButton
      label="Grafo"
      icon="graph"
      onClick={() => {}}
      showLabel={false}
      {...props}
    />,
  );
  return screen.getByRole("button", { name: "Grafo" });
}

describe("BarButton", () => {
  it("shows the tooltip on hover and hides it on mouseleave", () => {
    const b = setup();
    expect(screen.queryByRole("tooltip")).toBeNull();
    fireEvent.mouseEnter(b);
    expect(screen.getByRole("tooltip").textContent).toBe("Grafo");
    // The tip repeats the accessible name, so describing the button with it would read it twice.
    expect(b.hasAttribute("aria-describedby")).toBe(false);
    fireEvent.mouseLeave(b);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("shows the tooltip on focus and hides it on blur", () => {
    const b = setup();
    fireEvent.focus(b);
    expect(screen.getByRole("tooltip")).toBeTruthy();
    fireEvent.blur(b);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("hides the tooltip on Escape and shows it again after re-entering", () => {
    const b = setup();
    fireEvent.mouseEnter(b);
    fireEvent.keyDown(b, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).toBeNull();
    fireEvent.mouseLeave(b);
    fireEvent.mouseEnter(b);
    expect(screen.getByRole("tooltip")).toBeTruthy();
  });

  it("closes the tooltip on Escape pressed anywhere, then stops listening", () => {
    const b = setup();
    const add = vi.spyOn(document, "addEventListener");
    const remove = vi.spyOn(document, "removeEventListener");
    fireEvent.mouseEnter(b);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).toBeNull();
    const listener = add.mock.calls.find(([type]) => type === "keydown")?.[1];
    expect(listener).toBeTruthy();
    expect(remove).toHaveBeenCalledWith("keydown", listener);
    add.mockRestore();
    remove.mockRestore();
  });

  it("keeps the tooltip while the pointer moves onto it and hides it after leaving both", () => {
    const b = setup();
    fireEvent.mouseEnter(b);
    const tip = screen.getByRole("tooltip");
    fireEvent.mouseOut(b, { relatedTarget: tip });
    expect(screen.getByRole("tooltip")).toBeTruthy();
    fireEvent.mouseOut(tip, { relatedTarget: document.body });
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("places the tooltip at fixed coordinates right of a left-bar button", () => {
    const b = setup();
    vi.spyOn(b, "getBoundingClientRect").mockReturnValue(new DOMRect(6, 100, 34, 34));
    fireEvent.mouseEnter(b);
    const tip = screen.getByRole("tooltip");
    expect(tip.style.left).toBe("48px");
    expect(tip.style.top).toBe("117px");
    expect(tip.style.right).toBe("");
  });

  it("places the tooltip left of a right-bar button", () => {
    render(
      <div className="activitybar activitybar-right">
        <BarButton label="Tag" icon="hash" onClick={() => {}} showLabel={false} />
      </div>,
    );
    const b = screen.getByRole("button", { name: "Tag" });
    vi.spyOn(b, "getBoundingClientRect").mockReturnValue(new DOMRect(window.innerWidth - 40, 50, 34, 34));
    fireEvent.focus(b);
    const tip = screen.getByRole("tooltip");
    expect(tip.style.right).toBe("48px");
    expect(tip.style.top).toBe("67px");
    expect(tip.style.left).toBe("");
  });

  it("renders the label text only when showLabel is on", () => {
    setup({ showLabel: true });
    expect(
      screen.getByRole("button").querySelector(".bar-label")?.textContent,
    ).toBe("Grafo");
  });

  it("shows the short name under the icon and keeps the full name for screen readers and the tooltip", () => {
    render(<BarButton label="Nuova lavagna" short="Lavagna" icon="board" onClick={() => {}} showLabel />);
    const b = screen.getByRole("button", { name: "Nuova lavagna" });
    expect(b.querySelector(".bar-label")?.textContent).toBe("Lavagna");
    fireEvent.mouseEnter(b);
    expect(screen.getByRole("tooltip").textContent).toBe("Nuova lavagna");
  });

  it("has no label span when showLabel is off and no title attribute", () => {
    const b = setup();
    expect(b.querySelector(".bar-label")).toBeNull();
    expect(b.hasAttribute("title")).toBe(false);
  });

  it("adds the flash and active classes and forwards click and extra props", () => {
    const onClick = vi.fn();
    const b = setup({ flash: true, active: true, onClick, draggable: true });
    expect(b.className).toContain("flash");
    expect(b.className).toContain("active");
    expect(b.getAttribute("draggable")).toBe("true");
    fireEvent.click(b);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("still calls caller handlers", () => {
    const onFocus = vi.fn();
    const onKeyDown = vi.fn();
    const b = setup({ onFocus, onKeyDown });
    fireEvent.focus(b);
    fireEvent.keyDown(b, { key: "a" });
    expect(onFocus).toHaveBeenCalledTimes(1);
    expect(onKeyDown).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("tooltip")).toBeTruthy();
  });

  it("disabled keeps the tooltip and ignores clicks", () => {
    const onClick = vi.fn();
    const b = setup({ disabled: true, onClick });
    expect(b.getAttribute("aria-disabled")).toBe("true");
    expect(b.hasAttribute("disabled")).toBe(false);
    fireEvent.mouseEnter(b);
    expect(screen.getByRole("tooltip")).toBeTruthy();
    fireEvent.click(b);
    expect(onClick).not.toHaveBeenCalled();
  });

  // Bug: the fixed tip stays where the button was when the bar scrolls.
  it.fails("hides the tooltip when the bar scrolls", () => {
    const b = setup();
    fireEvent.mouseEnter(b);
    expect(screen.getByRole("tooltip")).toBeTruthy();
    fireEvent.scroll(document.body);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });
});
