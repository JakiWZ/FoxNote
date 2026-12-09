import { describe, expect, it, vi } from "vitest";
import { Profiler } from "react";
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

  const pointer = (type: string, x: number, y: number) =>
    new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 });

  it("trascinare una carta in un'altra cella scrive solo le proprietà cambiate", () => {
    const onMove = vi.fn();
    const { container } = render(<BaseBoard result={result} onMove={onMove} onOpenNote={vi.fn()} />);
    fireEvent(card(container, "uno"), pointer("pointerdown", 10, 10));
    fireEvent(window, pointer("pointermove", 60, 40));
    expect(container.querySelector(".board-ghost")?.textContent).toBe("uno");
    // Celle: corsia Alta (3 colonne), Bassa (3), Senza valore (3). "Fatto" nella corsia Alta = indice 1.
    fireEvent(cells(container)[1], pointer("pointermove", 70, 50));
    expect(cells(container)[1].className).toContain("board-over");
    fireEvent(window, pointer("pointerup", 70, 50));
    expect(onMove).toHaveBeenCalledTimes(1);
    expect(onMove.mock.calls[0][0].name).toBe("uno");
    expect(onMove.mock.calls[0][1]).toEqual({ status: "Fatto" });
    expect(container.querySelector(".board-ghost")).toBeNull();
  });

  it("un movimento sotto la soglia è un clic, non un trascinamento", () => {
    const onMove = vi.fn();
    const onOpen = vi.fn();
    const { container } = render(<BaseBoard result={result} onMove={onMove} onOpenNote={onOpen} />);
    fireEvent(card(container, "uno"), pointer("pointerdown", 10, 10));
    fireEvent(window, pointer("pointermove", 12, 11));
    expect(container.querySelector(".board-ghost")).toBeNull();
    fireEvent(window, pointer("pointerup", 12, 11));
    fireEvent.click(card(container, "uno"));
    expect(onMove).not.toHaveBeenCalled();
    expect(onOpen).toHaveBeenCalledWith("/v/uno.md");
  });

  it("dopo un trascinamento il clic che segue non apre la nota", () => {
    const onOpen = vi.fn();
    const { container } = render(<BaseBoard result={result} onMove={vi.fn()} onOpenNote={onOpen} />);
    fireEvent(card(container, "uno"), pointer("pointerdown", 10, 10));
    fireEvent(window, pointer("pointermove", 80, 80));
    fireEvent(window, pointer("pointerup", 80, 80));
    fireEvent.click(card(container, "uno"));
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("lasciare la carta fuori dalle celle, o dov'era, non scrive niente", () => {
    const onMove = vi.fn();
    const { container } = render(<BaseBoard result={result} onMove={onMove} onOpenNote={vi.fn()} />);
    fireEvent(card(container, "uno"), pointer("pointerdown", 10, 10));
    fireEvent(window, pointer("pointermove", 80, 80));
    fireEvent(window, pointer("pointerup", 80, 80)); // fuori
    fireEvent(card(container, "uno"), pointer("pointerdown", 10, 10));
    fireEvent(window, pointer("pointermove", 80, 80));
    fireEvent(cells(container)[0], pointer("pointermove", 80, 80)); // Da fare / Alta: dov'era
    fireEvent(window, pointer("pointerup", 80, 80));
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

describe("BaseBoard con molte carte", () => {
  const many = (n: number): BaseResult => ({
    ...result,
    subGroupBy: null,
    rows: Array.from({ length: n }, (_, i) => ({
      path: `/v/n${i}.md`,
      name: `nota ${i}`,
      folder: "/",
      values: { status: "Da fare" },
    })),
  });
  const pointer = (type: string, x: number, y: number) =>
    new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 });

  it.fails("draws the first 60 cards of a cell and shows the rest on request", () => {
    const { container, getByRole } = render(<BaseBoard result={many(150)} onMove={vi.fn()} onOpenNote={vi.fn()} />);
    expect(container.querySelectorAll(".board-card")).toHaveLength(60);
    fireEvent.click(getByRole("button", { name: "Mostra altre 60 (90 nascoste)" }));
    expect(container.querySelectorAll(".board-card")).toHaveLength(120);
    fireEvent.click(getByRole("button", { name: "Mostra altre 30 (30 nascoste)" }));
    expect(container.querySelectorAll(".board-card")).toHaveLength(150);
    expect(container.querySelector(".board-more")).toBeNull();
  });

  it.fails("moving a dragged card does not redraw the board", () => {
    let commits = 0;
    const { container } = render(
      <Profiler id="b" onRender={() => commits++}>
        <BaseBoard result={many(20)} onMove={vi.fn()} onOpenNote={vi.fn()} />
      </Profiler>
    );
    fireEvent(card(container, "nota 0"), pointer("pointerdown", 10, 10));
    fireEvent(window, pointer("pointermove", 60, 40));
    const afterStart = commits;
    for (let i = 0; i < 30; i++) fireEvent(window, pointer("pointermove", 60 + i, 40 + i));
    expect(commits).toBe(afterStart);
    const ghost = container.querySelector<HTMLElement>(".board-ghost")!;
    expect([ghost.style.left, ghost.style.top]).toEqual(["99px", "79px"]);
    fireEvent(window, pointer("pointerup", 89, 69));
    expect(container.querySelector(".board-ghost")).toBeNull();
  });
});
