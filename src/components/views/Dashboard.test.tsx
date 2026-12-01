import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import Dashboard from "./Dashboard";
import { openTasks, projects, type SearchHit } from "../../lib/api";

vi.mock("../../lib/api", () => ({ openTasks: vi.fn(), projects: vi.fn() }));
const tasksMock = vi.mocked(openTasks);
const projectsMock = vi.mocked(projects);
beforeEach(() => {
  tasksMock.mockResolvedValue([]);
  projectsMock.mockResolvedValue([]);
});

const files: [string, string][] = [
  ["Alpha", "/v/Alpha.md"],
  ["Beta 🦊", "/v/sub/Beta 🦊.md"],
];

function setup(recent: string[]) {
  const openFile = vi.fn();
  const openDailyNote = vi.fn();
  render(<Dashboard vault="/v" mdFiles={files} recent={recent} openFile={openFile} openDailyNote={openDailyNote} />);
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
    render(<Dashboard vault="/v" mdFiles={many} recent={many.map(([, p]) => p)} openFile={vi.fn()} openDailyNote={vi.fn()} />);
    expect(screen.getAllByRole("listitem")).toHaveLength(8);
  });

  it("opens today's note, even on a double click", () => {
    const { openDailyNote } = setup([]);
    const button = screen.getByText("Nota di oggi");
    fireEvent.click(button);
    fireEvent.click(button);
    expect(openDailyNote).toHaveBeenCalledTimes(2);
  });

  const hit = (name: string, line: number, text: string): SearchHit =>
    ({ path: `/v/${name}.md`, name, line, text }) as SearchHit;

  it("lists open tasks with their note and opens the note on click", async () => {
    tasksMock.mockResolvedValue([hit("Spesa", 2, "latte")]);
    const { openFile } = setup([]);
    const task = await screen.findByText(/latte/);
    expect(task.textContent).toContain("Spesa");
    fireEvent.click(task);
    expect(openFile).toHaveBeenCalledWith("/v/Spesa.md");
    expect(tasksMock).toHaveBeenCalledWith("/v");
  });

  it("shows 10 tasks and the total when there are more", async () => {
    tasksMock.mockResolvedValue(Array.from({ length: 15 }, (_, i) => hit("N", i, `t${i}`)));
    setup([]);
    expect(await screen.findByText("Task aperti (15)")).toBeTruthy();
    expect(screen.getAllByText(/^☐/)).toHaveLength(10);
  });

  it("says there is nothing to do", async () => {
    setup([]);
    expect(await screen.findByText("Nessun task aperto")).toBeTruthy();
  });

  it("does not break when the vault cannot be read", async () => {
    tasksMock.mockRejectedValue(new Error("no index"));
    setup([]);
    await waitFor(() => expect(screen.getByText("Nessun task aperto")).toBeTruthy());
  });

  it("lists projects with their status and opens the clicked one", async () => {
    projectsMock.mockResolvedValue([
      { path: "/v/App.md", name: "App", status: null },
      { path: "/v/Casa 🏠.md", name: "Casa 🏠", status: "attivo" },
    ]);
    const { openFile } = setup([]);
    const casa = await screen.findByText(/Casa 🏠/);
    expect(casa.textContent).toBe("Casa 🏠 — attivo");
    expect(screen.getByText("App").textContent).toBe("App");
    fireEvent.click(casa);
    expect(openFile).toHaveBeenCalledWith("/v/Casa 🏠.md");
  });

  it("explains how to add a project when there is none or the index is missing", async () => {
    projectsMock.mockRejectedValue(new Error("Indice non disponibile"));
    setup([]);
    expect(await screen.findByText(/Nessun progetto/)).toBeTruthy();
  });
});
