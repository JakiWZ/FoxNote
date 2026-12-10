import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import ModulePicker from "./ModulePicker";

describe("ModulePicker", () => {
  it("asks what FoxNote is for and turns on the chosen modules", () => {
    const onPick = vi.fn();
    render(<ModulePicker onPick={onPick} />);
    expect(screen.getByRole("dialog", { name: "Per cosa usi FoxNote?" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Programmazione/ }));
    expect(onPick).toHaveBeenCalledWith(["git", "dev"]);
  });

  it("offers «Solo note», which turns every module off", () => {
    const onPick = vi.fn();
    render(<ModulePicker onPick={onPick} />);
    fireEvent.click(screen.getByRole("button", { name: /Solo note/ }));
    expect(onPick).toHaveBeenCalledWith([]);
  });

  it("starts with the focus on the first choice, for the keyboard", () => {
    render(<ModulePicker onPick={vi.fn()} />);
    expect(document.activeElement?.textContent).toMatch(/Solo note/);
  });
});
