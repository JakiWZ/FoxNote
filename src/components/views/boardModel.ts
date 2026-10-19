import type { BaseColumn, BaseOption, BaseResult, BaseRow } from "../../lib/api";
import { compareRows } from "./baseSort";
import { STATUS_GROUPS, statusGroup } from "./optionColors";

/** Una colonna o una corsia della board. */
export interface BoardGroup {
  id: string;
  label: string;
  /** Il valore da scrivere nella proprietà; `null` = "senza valore". */
  value: string | null;
  option: BaseOption | null;
}

export interface Board {
  groupColumn: BaseColumn;
  laneColumn: BaseColumn | null;
  columns: BoardGroup[];
  /** `null` se la board non ha corsie. */
  lanes: BoardGroup[] | null;
  /** Le righe di una cella (colonna, corsia), già ordinate. */
  cell: (col: BoardGroup, lane: BoardGroup | null) => BaseRow[];
}

const NONE = "none";
const idOf = (v: string | null) => (v === null ? NONE : `o:${v}`);
/** Una cella di select/status vale `null` se vuota o se non è testo. */
export const groupValue = (row: BaseRow, key: string): string | null => {
  const v = row.values[key];
  return typeof v === "string" && v !== "" ? v : null;
};

function groupsFor(col: BaseColumn, rows: BaseRow[]): BoardGroup[] {
  const declared = [...col.options];
  if (col.type === "status") {
    // Per gruppo (da fare, in corso, completato), e nell'ordine dichiarato dentro il gruppo.
    const rank = (o: BaseOption) => STATUS_GROUPS.findIndex(([g]) => g === statusGroup(o));
    declared.sort((a, b) => rank(a) - rank(b));
  }
  const known = new Set(declared.map((o) => o.name));
  // Valori usati dalle note ma non dichiarati: ci sono, in coda e in ordine alfabetico.
  const extra = [...new Set(rows.map((r) => groupValue(r, col.key)))]
    .filter((v): v is string => v !== null && !known.has(v))
    .sort();
  return [
    ...declared.map((o) => ({ id: idOf(o.name), label: o.name, value: o.name, option: o })),
    ...extra.map((n) => ({ id: idOf(n), label: n, value: n, option: null })),
    { id: NONE, label: "Senza valore", value: null, option: null },
  ];
}

/** Costruisce colonne, corsie e celle della board. `null` se manca la proprietà di raggruppamento. */
export function buildBoard(result: BaseResult): Board | null {
  const groupColumn = result.columns.find((c) => c.key === result.groupBy);
  if (!result.groupBy || !groupColumn) return null;
  const laneColumn = result.subGroupBy ? (result.columns.find((c) => c.key === result.subGroupBy) ?? null) : null;

  const sortCol = result.sort ? result.columns.find((c) => c.key === result.sort?.key) : undefined;
  const cells = new Map<string, BaseRow[]>();
  for (const r of result.rows) {
    const k = `${idOf(groupValue(r, groupColumn.key))}|${laneColumn ? idOf(groupValue(r, laneColumn.key)) : ""}`;
    cells.set(k, [...(cells.get(k) ?? []), r]);
  }
  if (sortCol && result.sort) {
    for (const [k, v] of cells) cells.set(k, [...v].sort((a, b) => compareRows(a, b, sortCol, result.sort!.desc)));
  }
  return {
    groupColumn,
    laneColumn,
    columns: groupsFor(groupColumn, result.rows),
    lanes: laneColumn ? groupsFor(laneColumn, result.rows) : null,
    cell: (col, lane) => cells.get(`${col.id}|${lane ? lane.id : ""}`) ?? [],
  };
}

/** Le proprietà da scrivere per spostare `row` in una cella; vuoto se non cambia niente. */
export function moveUpdates(
  board: Board,
  row: BaseRow,
  col: BoardGroup,
  lane: BoardGroup | null
): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  if (groupValue(row, board.groupColumn.key) !== col.value) out[board.groupColumn.key] = col.value;
  if (board.laneColumn && lane && groupValue(row, board.laneColumn.key) !== lane.value) {
    out[board.laneColumn.key] = lane.value;
  }
  return out;
}
