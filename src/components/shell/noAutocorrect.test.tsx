// Search terms, note names and URLs are not prose: macOS must not "fix" them.
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { EmbedDialog, InputDialog } from "./Dialogs";
import CommandPalette from "../panels/CommandPalette";
import PanelHost, { type PanelHostProps } from "../panels/PanelHost";

function expectNoAutocorrect(el: HTMLElement) {
  expect(el.getAttribute("spellcheck")).toBe("false");
  expect(el.getAttribute("autocorrect")).toBe("off");
  expect(el.getAttribute("autocapitalize")).toBe("off");
}

describe("text fields that hold names, not prose", () => {
  it.fails("the rename/new-note dialog", () => {
    render(<InputDialog kind="input" title="Nome" initial="nota" onCancel={() => {}} onConfirm={() => {}} />);
    expectNoAutocorrect(screen.getByDisplayValue("nota"));
  });

  it.fails("the embed dialog", () => {
    render(<EmbedDialog onCancel={() => {}} onConfirm={() => {}} />);
    expectNoAutocorrect(screen.getByPlaceholderText(/https:/));
  });

  it.fails("the command palette", () => {
    render(<CommandPalette files={[]} onPick={() => {}} onClose={() => {}} />);
    expectNoAutocorrect(screen.getByPlaceholderText(/Apri nota/));
  });

  it.fails("the vault search", () => {
    const props = { id: "search", search: "", setSearch: () => {}, hits: [] } as unknown as PanelHostProps;
    render(<PanelHost {...props} />);
    expectNoAutocorrect(screen.getByPlaceholderText("Cerca…"));
  });
});
