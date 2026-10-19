import { describe, expect, it, vi } from "vitest";
import { render, fireEvent } from "@testing-library/react";
import BaseBoard from "./BaseBoard";
import type { BaseColumn, BaseResult } from "../../lib/api";

const status: BaseColumn = {
  key: "status",
  label: "Stato",
  type: "status",
  declared: true,
  options: [
    { name: "Da fare", color: null, group: "todo" },
    { name: "Fatto", color: null, group: "complete" },
  ],
};
const prio: BaseColumn = {
  key: "prio",
  label: "Priorità",
  type: "select",
  declared: true,
  options: [
    { name: "Alta", color: null, group: null },
    { name: "Bassa", color: null, group: null },
  ],
};
const tag: BaseColumn = { key: "tag", label: "Tag", type: "multi_select", declared: true, options: [] };

const result: BaseResult = {
  name: "B",
  views: [{ name: "B", type: "board" }],
  view: 0,
  viewType: "board",
  columns: [tag, status, prio],
  rows: [
    { path: "/v/uno.md", name: "uno", folder: "/", values: { status: "Da fare", prio: "Alta", tag: ["x", "y"] } },
    { path: "/v/due.md", name: "due", folder: "/", values: { status: "Fatto", prio: "Bassa" } },
  ],
  sort: null,
  new_folder: null,
  groupBy: "status",
  subGroupBy: "prio",
  groupable: [],
  notice: null,
};

const card = (c: HTMLElement, name: string) =>
  [...c.querySelectorAll(".board-card")].find((e) => e.textContent?.startsWith(name)) as HTMLElement;
const cells = (c: HTMLElement) => [...c.querySelectorAll(".board-cell")] as HTMLElement[];

describe("BaseBoard", () => {
  it("mostra colonne, corsie e carte con le proprietà, senza ripetere quelle di raggruppamento", () => {
    const { container } = render(<BaseBoard result={result} onMove={vi.fn()} onOpenNote={vi.fn()} />);
    expect([...container.querySelectorAll(".board-head")].map((e) => e.textContent)).toEqual(["Da fare", "Fatto", "Senza valore"]);
    expect([...container.querySelectorAll(".board-lane-head")].map((e) => e.textContent)).toEqual(["▼Alta1", "▼Bassa1", "▼Senza valore0"]);
    const uno = card(container, "uno");
    expect([...uno.querySelectorAll(".opt")].map((e) => e.textContent)).toEqual(["x", "y"]);
  });

  it("trascinare una carta in un'altra cella scrive solo le proprietà cambiate", () => {
    const onMove = vi.fn();
    const { container } = render(<BaseBoard result={result} onMove={onMove} onOpenNote={vi.fn()} />);
    const dataTransfer = { setData: vi.fn(), effectAllowed: "" };
    fireEvent.dragStart(card(container, "uno"), { dataTransfer });
    // Celle: corsia Alta (3 colonne), Bassa (3), Senza valore (3). "Fatto" nella corsia Alta = indice 1.
    fireEvent.dragOver(cells(container)[1]);
    expect(cells(container)[1].className).toContain("board-over");
    fireEvent.drop(cells(container)[1]);
    expect(onMove).toHaveBeenCalledTimes(1);
    expect(onMove.mock.calls[0][0].name).toBe("uno");
    expect(onMove.mock.calls[0][1]).toEqual({ status: "Fatto" });
  });

  it("lasciare la carta dov'è non scrive niente", () => {
    const onMove = vi.fn();
    const { container } = render(<BaseBoard result={result} onMove={onMove} onOpenNote={vi.fn()} />);
    fireEvent.dragStart(card(container, "uno"), { dataTransfer: { setData: vi.fn(), effectAllowed: "" } });
    fireEvent.drop(cells(container)[0]); // Da fare / Alta: dov'era
    expect(onMove).not.toHaveBeenCalled();
  });

  it("il clic su una carta apre la nota; la corsia si comprime", () => {
    const onOpen = vi.fn();
    const { container } = render(<BaseBoard result={result} onMove={vi.fn()} onOpenNote={onOpen} />);
    fireEvent.click(card(container, "due"));
    expect(onOpen).toHaveBeenCalledWith("/v/due.md");
    fireEvent.click(container.querySelector(".board-lane-head")!);
    expect(cells(container).length).toBe(6); // resta la corsia Bassa e quella senza valore
  });

  it("senza proprietà di raggruppamento non disegna niente", () => {
    const { container } = render(<BaseBoard result={{ ...result, groupBy: null }} onMove={vi.fn()} onOpenNote={vi.fn()} />);
    expect(container.querySelector(".board")).toBeNull();
  });
});
