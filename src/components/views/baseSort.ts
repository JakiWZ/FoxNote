import type { BaseColumn, BaseRow } from "../../lib/api";
import { display } from "./BaseCell";

/** Il valore di una riga per una colonna, come stringa o numero ordinabile. */
export function cellValue(r: BaseRow, c: BaseColumn): string | number {
  if (c.key === "file.name") return r.name;
  if (c.key === "file.folder") return r.folder;
  const v = r.values[c.key];
  if (c.type === "number") return typeof v === "number" ? v : Number.NEGATIVE_INFINITY;
  if (c.type === "checkbox") return v === true ? 1 : 0;
  return display(v);
}

export function compareRows(a: BaseRow, b: BaseRow, col: BaseColumn, desc: boolean): number {
  const x = cellValue(a, col);
  const y = cellValue(b, col);
  const c =
    typeof x === "number" && typeof y === "number"
      ? x - y
      : String(x).localeCompare(String(y), undefined, { numeric: true });
  return desc ? -c : c;
}
