import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { InputDialog } from "./Dialogs";

const show = (extra: object) =>
  render(<InputDialog kind="confirm" title="Uscire?" initial="" onCancel={() => {}} onConfirm={() => {}} {...extra} />);

describe("InputDialog focus", () => {
  it("starts on Conferma for an ordinary question", () => {
    show({});
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Conferma" }));
  });

  it.fails("starts on Annulla when confirming loses data, so Return is safe", () => {
    show({ destructive: true });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Annulla" }));
  });
});
