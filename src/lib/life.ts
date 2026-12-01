// Data shaping for the dashboard's «Vita» tile: pie slices and deadlines.
import type { Deadline } from "./api";

export interface Slice {
  label: string;
  count: number;
  /** Share of the whole, 0–100. */
  pct: number;
}

/** Biggest values first; past `max` slices the rest fold into «Altro», so colors never run out. */
export function pieSlices(counts: Record<string, number>, max = 6): Slice[] {
  const sorted = Object.entries(counts)
    .filter(([, n]) => n > 0)
    .sort(([a, x], [b, y]) => y - x || a.localeCompare(b));
  const kept = sorted.length > max ? sorted.slice(0, max - 1) : sorted;
  const rest = sorted.slice(kept.length).reduce((sum, [, n]) => sum + n, 0);
  const rows = rest > 0 ? [...kept, ["Altro", rest] as [string, number]] : kept;
  const total = rows.reduce((sum, [, n]) => sum + n, 0);
  return rows.map(([label, count]) => ({ label, count, pct: (count / total) * 100 }));
}

/** Overdue deadlines and those in the next `days` days; dates are `AAAA-MM-GG`, so text order is date order. */
export function upcoming(deadlines: Deadline[], today: string, days = 14): { overdue: Deadline[]; soon: Deadline[] } {
  const end = new Date(`${today}T00:00:00Z`);
  end.setUTCDate(end.getUTCDate() + days);
  const last = end.toISOString().slice(0, 10);
  return {
    overdue: deadlines.filter((d) => d.date < today),
    soon: deadlines.filter((d) => d.date >= today && d.date <= last),
  };
}
