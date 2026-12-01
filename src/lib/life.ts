// Data shaping for the dashboard's «Vita» tile: pie slices and deadlines.
import type { Deadline } from "./api";

export interface Slice {
  label: string;
  count: number;
  /** Share of the circle, 0–100: slices always add up to 100. */
  share: number;
  /** Notes with this value out of `notes`, 0–100; null for an «Altro» that may count a note twice. */
  pct: number | null;
}

/**
 * Biggest values first; past `max` slices the rest fold into «Altro», so colors never run out.
 * `notes` is how many notes have the property: with lists (one note, several values) it is
 * less than the sum of the counts, and a value's `pct` says in how many notes it appears.
 */
export function pieSlices(counts: Record<string, number>, notes?: number, max = 6): Slice[] {
  const sorted = Object.entries(counts)
    .filter(([, n]) => n > 0)
    .sort(([a, x], [b, y]) => y - x || a.localeCompare(b));
  const kept = sorted.length > max ? sorted.slice(0, max - 1) : sorted;
  const rest = sorted.slice(kept.length).reduce((sum, [, n]) => sum + n, 0);
  const rows = rest > 0 ? [...kept, ["Altro", rest] as [string, number]] : kept;
  const total = rows.reduce((sum, [, n]) => sum + n, 0);
  const of = notes && notes > 0 ? notes : total;
  return rows.map(([label, count], i) => ({
    label,
    count,
    share: (count / total) * 100,
    pct: rest > 0 && i === rows.length - 1 && of < total ? null : (count / of) * 100,
  }));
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
