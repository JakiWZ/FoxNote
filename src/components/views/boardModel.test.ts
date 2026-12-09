import { describe, expect, it } from "vitest";
import type { BaseColumn, BaseResult, BaseRow } from "../../lib/api";
import { buildBoard, moveUpdates } from "./boardModel";

const status: BaseColumn = {
  key: "status",
  label: "Stato",
  type: "status",
  declared: true,
  options: [
    { name: "Fatto", color: null, group: "complete" },
    { name: "Da fare", color: null, group: "todo" },
    { name: "In corso", color: null, group: "in_progress" },
    { name: "Bloccato", color: null, group: "in_progress" },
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
const row = (name: string, values: Record<string, unknown>): BaseRow => ({ path: `/v/${name}.md`, name, folder: "/", values });

const result = (over: Partial<BaseResult> = {}): BaseResult => ({
  name: "Board",
  views: [{ name: "Board", type: "board" }],
  view: 0,
  viewType: "board",
  columns: [status, prio],
  rows: [
    row("a", { status: "Da fare", prio: "Alta" }),
    row("b", { status: "In corso", prio: "Bassa" }),
    row("c", { status: "wip" }),
    row("d", {}),
    row("e", { status: "Da fare" }),
  ],
  sort: null,
  new_folder: null,
  groupBy: "status",
  subGroupBy: null,
  groupable: [],
  notice: null,
  ...over,
});

describe("buildBoard", () => {
  it("ordina le colonne dello status per gruppo, poi i valori non dichiarati, poi 'senza valore'", () => {
    const b = buildBoard(result())!;
    expect(b.columns.map((c) => c.label)).toEqual(["Da fare", "In corso", "Bloccato", "Fatto", "wip", "Senza valore"]);
    expect(b.columns.at(-1)!.value).toBeNull();
    expect(b.lanes).toBeNull();
  });

  it("per una select tiene l'ordine dichiarato", () => {
    const b = buildBoard(result({ groupBy: "prio" }))!;
    expect(b.columns.map((c) => c.label)).toEqual(["Alta", "Bassa", "Senza valore"]);
  });

  it("mette ogni riga nella sua cella; vuoti e non-testo vanno in 'senza valore'", () => {
    const b = buildBoard(result({ rows: [...result().rows, row("f", { status: 3 })] }))!;
    const names = (label: string) => b.cell(b.columns.find((c) => c.label === label)!, null).map((r) => r.name);
    expect(names("Da fare")).toEqual(["a", "e"]);
    expect(names("wip")).toEqual(["c"]);
    expect(names("Senza valore")).toEqual(["d", "f"]);
  });

  it("con le corsie separa per la seconda proprietà", () => {
    const b = buildBoard(result({ subGroupBy: "prio" }))!;
    expect(b.lanes!.map((l) => l.label)).toEqual(["Alta", "Bassa", "Senza valore"]);
    const col = b.columns.find((c) => c.label === "Da fare")!;
    expect(b.cell(col, b.lanes![0]).map((r) => r.name)).toEqual(["a"]);
    expect(b.cell(col, b.lanes![2]).map((r) => r.name)).toEqual(["e"]);
  });

  it("ordina le carte dentro la cella con l'ordinamento della vista", () => {
    const rows = [row("zeta", { status: "Da fare" }), row("alfa", { status: "Da fare" })];
    const nameCol: BaseColumn = { key: "file.name", label: "Nome", type: "text", declared: false, options: [] };
    const b = buildBoard(result({ rows, columns: [nameCol, status], sort: { key: "file.name", desc: true } }))!;
    expect(b.cell(b.columns[0], null).map((r) => r.name)).toEqual(["zeta", "alfa"]);
  });

  it("non c'è board senza proprietà di raggruppamento", () => {
    expect(buildBoard(result({ groupBy: null }))).toBeNull();
    expect(buildBoard(result({ groupBy: "inesistente" }))).toBeNull();
  });
});

describe("moveUpdates", () => {
  const board = () => buildBoard(result({ subGroupBy: "prio" }))!;
  const col = (b: ReturnType<typeof board>, label: string) => b.columns.find((c) => c.label === label)!;
  const lane = (b: ReturnType<typeof board>, label: string) => b.lanes!.find((c) => c.label === label)!;

  it("scrive solo ciò che cambia", () => {
    const b = board();
    const a = b.cell(col(b, "Da fare"), lane(b, "Alta"))[0]; // Da fare / Alta
    expect(moveUpdates(b, a, col(b, "In corso"), lane(b, "Alta"))).toEqual({ status: "In corso" });
    expect(moveUpdates(b, a, col(b, "Da fare"), lane(b, "Bassa"))).toEqual({ prio: "Bassa" });
    expect(moveUpdates(b, a, col(b, "Fatto"), lane(b, "Bassa"))).toEqual({ status: "Fatto", prio: "Bassa" });
    expect(moveUpdates(b, a, col(b, "Da fare"), lane(b, "Alta"))).toEqual({});
  });

  it("'senza valore' toglie la proprietà", () => {
    const b = board();
    const a = b.cell(col(b, "Da fare"), lane(b, "Alta"))[0];
    expect(moveUpdates(b, a, col(b, "Senza valore"), lane(b, "Alta"))).toEqual({ status: null });
  });

  it("senza corsie tocca solo la colonna", () => {
    const b = buildBoard(result())!;
    const a = result().rows[0];
    expect(moveUpdates(b, a, b.columns[1], null)).toEqual({ status: "In corso" });
  });
});
