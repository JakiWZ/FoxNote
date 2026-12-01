import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import Dashboard from "./Dashboard";

const files: [string, string][] = [
  ["Alpha", "/v/Alpha.md"],
  ["Beta 🦊", "/v/sub/Beta 🦊.md"],
];

function setup(recent: string[]) {
  const openFile = vi.fn();
  const openDailyNote = vi.fn();
  render(<Dashboard mdFiles={files} recent={recent} openFile={openFile} openDailyNote={openDailyNote} />);
  return { openFile, openDailyNote };
}

describe("Dashboard", () => {
  it("lists recent notes by name, newest first, and opens the clicked one", () => {
    const { openFile } = setup(["/v/sub/Beta 🦊.md", "/v/Alpha.md"]);
    const items = screen.getAllByRole("listitem").map((li) => li.textContent);
    expect(items).toEqual(["Beta 🦊", "Alpha"]);
    fireEvent.click(screen.getByText("Alpha"));
    expect(openFile).toHaveBeenCalledWith("/v/Alpha.md");
  });

  it("skips recent paths that are deleted or from another vault", () => {
    setup(["/old/Gone.md", "/v/Alpha.md"]);
    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Alpha"]);
  });

  it("says so when nothing was opened yet", () => {
    setup([]);
    expect(screen.getByText("Nessuna nota aperta di recente")).toBeTruthy();
  });

  it("shows at most 8 recent notes", () => {
    const many: [string, string][] = Array.from({ length: 12 }, (_, i) => [`N${i}`, `/v/N${i}.md`]);
    render(<Dashboard mdFiles={many} recent={many.map(([, p]) => p)} openFile={vi.fn()} openDailyNote={vi.fn()} />);
    expect(screen.getAllByRole("listitem")).toHaveLength(8);
  });

  it("opens today's note, even on a double click", () => {
    const { openDailyNote } = setup([]);
    const button = screen.getByText("Nota di oggi");
    fireEvent.click(button);
    fireEvent.click(button);
    expect(openDailyNote).toHaveBeenCalledTimes(2);
  });
});
