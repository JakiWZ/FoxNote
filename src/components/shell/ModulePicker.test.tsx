import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import ModulePicker from "./ModulePicker";


afterEach(() => vi.restoreAllMocks());

describe("ModulePicker", () => {
  it("asks what FoxNote is for and turns on the chosen modules", () => {
    const onPick = vi.fn();
    render(<ModulePicker onPick={onPick} />);
    expect(screen.getByRole("dialog", { name: "Per cosa usi FoxNote?" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Programmazione/ }));
    expect(onPick).toHaveBeenCalledWith(["git", "dev"], false);
  });

  it("offers «Solo note», which turns every module off", () => {
    const onPick = vi.fn();
    render(<ModulePicker onPick={onPick} />);
    fireEvent.click(screen.getByRole("button", { name: /Solo note/ }));
    expect(onPick).toHaveBeenCalledWith([], false);
  });

  it("starts with the focus on the first choice, for the keyboard", () => {
    render(<ModulePicker onPick={vi.fn()} />);
    expect(document.activeElement?.textContent).toMatch(/Solo note/);
  });

  it("leaves the local AI off unless it is ticked, and says the model is a big download", () => {
    const onPick = vi.fn();
    render(<ModulePicker onPick={onPick} />);
    const box = screen.getByRole("checkbox", { name: /IA locale/ });
    expect((box as HTMLInputElement).checked).toBe(false);
    expect(screen.getByText(/GB/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Tutto/ }));
    expect(onPick).toHaveBeenCalledWith(expect.any(Array), false);
  });

  it("turns the local AI on with any starting point when ticked", () => {
    const onPick = vi.fn();
    render(<ModulePicker onPick={onPick} />);
    fireEvent.click(screen.getByRole("checkbox", { name: /IA locale/ }));
    fireEvent.click(screen.getByRole("button", { name: /Solo note/ }));
    expect(onPick).toHaveBeenCalledWith([], true);
  });

  it.each(["Linux x86_64", "Win32"])("offers the AI on %s too", (platform) => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
    render(<ModulePicker onPick={vi.fn()} />);
    expect(screen.getByRole("checkbox", { name: /IA locale/ })).toBeTruthy();
  });
});
