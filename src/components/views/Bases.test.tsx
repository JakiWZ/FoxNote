import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { BaseResult } from "../../lib/api";

const result: BaseResult = {
  name: "Tutte le note",
  views: [{ name: "Tutte le note", type: "table" }],
  view: 0,
  viewType: "table",
  columns: [
    { key: "file.name", label: "Nome", type: "text", options: [], declared: false },
    { key: "due", label: "Scadenza", type: "text", options: [], declared: false },
  ],
  rows: [{ path: "/v/a.md", name: "a", folder: "/", values: { due: "2026-10-21" } }],
  sort: { key: "due", desc: true },
  new_folder: null,
  groupBy: null,
  subGroupBy: null,
  groupable: [],
  notice: null,
};

const api = vi.hoisted(() => ({
  listBases: vi.fn(),
  queryBase: vi.fn(),
  saveBaseSort: vi.fn(),
  saveBaseGroup: vi.fn(),
  addBaseView: vi.fn(),
  addBaseOption: vi.fn(),
  setProperty: vi.fn(),
  createFile: vi.fn(),
  writeFile: vi.fn(),
}));
vi.mock("../../lib/api", () => api);

import Bases from "./Bases";

beforeEach(() => {
  api.listBases.mockResolvedValue([]);
  api.queryBase.mockResolvedValue(result);
});

describe("Bases", () => {
  it("applica l'ordinamento salvato nel file anche se le note cambiano mentre si carica", async () => {
    // Al montaggio partono due letture (cambio di vista e cambio delle note): la seconda
    // scarta la prima, e l'ordinamento del file non doveva andare perso.
    render(<Bases noteNames={[]} vault="/v" onOpenNote={vi.fn()} />);
    await waitFor(() => expect(screen.getByText(/Scadenza/).textContent).toContain("▼"));
  });

  it("cambiando vault non chiede al nuovo vault il database del vecchio", async () => {
    api.listBases.mockResolvedValue(["/a/Tasks.base"]);
    const { rerender } = render(<Bases noteNames={[]} vault="/a" onOpenNote={vi.fn()} />);
    await waitFor(() => expect(screen.getByRole("option", { name: "Tasks" })).toBeTruthy());
    fireEvent.change(screen.getByTitle("Database"), { target: { value: "/a/Tasks.base" } });
    await waitFor(() => expect(api.queryBase).toHaveBeenCalledWith("/a", "/a/Tasks.base", 0));
    api.queryBase.mockClear();
    api.listBases.mockResolvedValue([]);
    rerender(<Bases noteNames={[]} vault="/b" onOpenNote={vi.fn()} />);
    await waitFor(() => expect(api.queryBase).toHaveBeenCalledWith("/b", null, 0));
    expect(api.queryBase).not.toHaveBeenCalledWith("/b", "/a/Tasks.base", expect.anything());
    expect((screen.getByTitle("Database") as HTMLSelectElement).value).toBe("");
  });

  it("senza ordinamento salvato non inventa una freccia", async () => {
    api.queryBase.mockResolvedValue({ ...result, sort: null });
    render(<Bases noteNames={[]} vault="/v" onOpenNote={vi.fn()} />);
    await waitFor(() => expect(screen.getByText("a")).toBeTruthy());
    expect(screen.getByText(/Scadenza/).textContent).not.toMatch(/[▲▼]/);
  });
});
