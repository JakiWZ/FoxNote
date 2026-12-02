import { describe, expect, it } from "vitest";
import { pieSlices, upcoming } from "./life";

describe("pieSlices", () => {
  it("sorts by size, then name, with shares that add up to 100", () => {
    const s = pieSlices({ triste: 1, felice: 2, "calmo 😌": 1 });
    expect(s.map((x) => [x.label, x.count])).toEqual([["felice", 2], ["calmo 😌", 1], ["triste", 1]]);
    expect(s.reduce((sum, x) => sum + x.share, 0)).toBeCloseTo(100);
    expect(s[0].pct).toBeCloseTo(50);
    expect(s[0].share).toBeCloseTo(50);
  });

  it("folds what does not fit into «Altro»", () => {
    const counts = Object.fromEntries("abcdefgh".split("").map((k, i) => [k, 10 - i]));
    const s = pieSlices(counts, undefined);
    expect(s).toHaveLength(6);
    expect(s.map((x) => x.label)).toEqual(["a", "b", "c", "d", "e", "Altro"]);
    expect(s[5].count).toBe(5 + 4 + 3);
    expect(pieSlices({ a: 1, b: 1, c: 1, d: 1, e: 1, f: 1 }).map((x) => x.label)).not.toContain("Altro");
    expect(s[5].pct).not.toBeNull();
  });

  it("gives list values the share of notes they appear in", () => {
    const s = pieSlices({ lettura: 8, palestra: 4 }, 8);
    expect(s.map((x) => Math.round(x.pct!))).toEqual([100, 50]);
    expect(s.map((x) => Math.round(x.share))).toEqual([67, 33]);
    const many = pieSlices(Object.fromEntries("abcdefgh".split("").map((k) => [k, 3])), 4);
    expect(many[5]).toMatchObject({ label: "Altro", count: 9, pct: null });
    expect(pieSlices({ a: 1 }, 0)[0].pct).toBe(100);
  });

  it("gives nothing for nothing", () => {
    expect(pieSlices({})).toEqual([]);
    expect(pieSlices({ a: 0 })).toEqual([]);
  });
});

describe("upcoming", () => {
  const d = (date: string) => ({ path: `/v/${date}.md`, name: date, date });
  it("splits overdue from the next two weeks, across month and year ends", () => {
    const all = [d("2026-11-30"), d("2026-12-01"), d("2026-12-15"), d("2026-12-16"), d("2027-01-01")];
    const { overdue, soon } = upcoming(all, "2026-12-01");
    expect(overdue.map((x) => x.date)).toEqual(["2026-11-30"]);
    expect(soon.map((x) => x.date)).toEqual(["2026-12-01", "2026-12-15"]);
    expect(upcoming([d("2027-01-03")], "2026-12-25").soon).toHaveLength(1);
    expect(upcoming([], "2026-12-01")).toEqual({ overdue: [], soon: [] });
  });
});
