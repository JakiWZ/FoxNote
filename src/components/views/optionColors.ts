import type { BaseColumnType, BaseOption } from "../../lib/api";

/** I colori di Notion, tranne `default` (testo normale). */
export const COLORS = ["gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"] as const;

// Per le opzioni senza colore nel file: stabile per nome, così una stessa
// opzione ha sempre lo stesso colore senza scriverlo nel `.base`.
const AUTO = ["blue", "green", "orange", "purple", "pink", "yellow", "red", "brown"];
const GROUP_COLOR: Record<string, string> = { todo: "gray", in_progress: "blue", complete: "green" };

/** I tre gruppi dello status, nell'ordine in cui compaiono. */
export const STATUS_GROUPS: [string, string][] = [
  ["todo", "Da fare"],
  ["in_progress", "In corso"],
  ["complete", "Completato"],
];

export const statusGroup = (o: Pick<BaseOption, "group">) => o.group ?? "todo";

function hash(s: string): number {
  let h = 0;
  for (const c of s) h = (h * 31 + (c.codePointAt(0) ?? 0)) >>> 0;
  return h;
}

export function optionColor(o: BaseOption | undefined, name: string, type: BaseColumnType): string {
  const c = o?.color;
  if (c && (c === "default" || (COLORS as readonly string[]).includes(c))) return c;
  if (type === "status") return GROUP_COLOR[o ? statusGroup(o) : "todo"];
  return AUTO[hash(name) % AUTO.length];
}
