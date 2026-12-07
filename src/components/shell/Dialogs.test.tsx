import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { InputDialog } from "./Dialogs";

describe("InputDialog", () => {
  it("shows a confirm's message in full under the title", () => {
    const url = "https://evil.example/?q=" + "x".repeat(300);
    const onConfirm = vi.fn();
    render(<InputDialog kind="confirm" title="Aprire il link nel browser?" message={url} initial="" onCancel={() => {}} onConfirm={onConfirm} />);
    expect(screen.getByRole("heading", { name: "Aprire il link nel browser?" })).toBeTruthy();
    expect(screen.getByText(url)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Conferma" }));
    expect(onConfirm).toHaveBeenCalledWith("ok");
  });

  it("has no message line when none is given", () => {
    render(<InputDialog kind="confirm" title="Eliminare?" initial="" onCancel={() => {}} onConfirm={() => {}} />);
    expect(document.querySelector(".settings-modal p")).toBeNull();
  });
});
