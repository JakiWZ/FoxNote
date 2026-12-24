import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import FoxButton from "./FoxButton";
import type { FoxChatState } from "./FoxChat";

const chat = (busy = false): FoxChatState => ({
  messages: [],
  busy,
  blocked: null,
  model: "fast",
  send: vi.fn(),
  runAction: vi.fn(),
  stop: vi.fn(),
  clear: vi.fn(),
  apply: vi.fn(),
  discard: vi.fn(),
  recheck: vi.fn(),
  decide: vi.fn(),
  undoAll: vi.fn(),
});

function Harness({ busy = false, showFox = true, aiEnabled = true, initial = false, focusFallback = () => {} }) {
  const [open, setOpen] = useState(initial);
  return (
    <FoxButton
      chat={chat(busy)}
      open={open}
      setOpen={setOpen}
      openSettings={() => {}}
      showFox={showFox}
      aiEnabled={aiEnabled}
      focusFallback={focusFallback}
      askConfirm={() => Promise.resolve(false)}
    />
  );
}

const circle = () => screen.queryByRole("button", { name: "Apri la volpe IA" });

beforeEach(() => {
});
afterEach(() => vi.restoreAllMocks());

describe("FoxButton", () => {
  it("toggles aria-expanded and the dialog", () => {
    render(<Harness />);
    expect(circle()!.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(circle()!);
    expect(circle()!.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("dialog", { name: "Volpe IA" })).toBeTruthy();
    fireEvent.click(circle()!);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("spins while busy", () => {
    render(<Harness busy />);
    expect(circle()!.classList).toContain("busy");
  });

  it("returns focus to the circle on Esc", () => {
    render(<Harness />);
    fireEvent.click(circle()!);
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(circle());
  });

  it("hides the circle when the setting is off, falling back on close", () => {
    const focusFallback = vi.fn();
    render(<Harness showFox={false} initial focusFallback={focusFallback} />);
    expect(circle()).toBeNull();
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Escape" });
    expect(focusFallback).toHaveBeenCalledTimes(1);
  });

  it("hides the circle while the local AI is off", () => {
    render(<Harness aiEnabled={false} />);
    expect(circle()).toBeNull();
  });

  it("shows the circle on every system", () => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
    render(<Harness />);
    expect(circle()).toBeTruthy();
  });
});
