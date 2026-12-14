import { describe, expect, it } from "vitest";
import { minimalChange } from "./textDiff";

const apply = (a: string, c: { from: number; to: number; insert: string }) =>
  a.slice(0, c.from) + c.insert + a.slice(c.to);

describe("minimalChange", () => {
  it("returns null for equal text", () => {
    expect(minimalChange("abc", "abc")).toBeNull();
    expect(minimalChange("", "")).toBeNull();
  });
  it("finds an insertion in the middle", () => {
    expect(minimalChange("hello world", "hello brave world")).toEqual({ from: 6, to: 6, insert: "brave " });
  });
  it("never lets the suffix overlap the prefix", () => {
    expect(minimalChange("aaa", "aa")).toEqual({ from: 2, to: 3, insert: "" });
  });
  it("handles empty sides", () => {
    expect(minimalChange("", "x")).toEqual({ from: 0, to: 0, insert: "x" });
    expect(minimalChange("x", "")).toEqual({ from: 0, to: 1, insert: "" });
  });
  it.each([
    ["a😀b", "a😁b"],
    ["😀", "😁"],
    ["x😀", "x😀😀"],
    ["😀b", "😁b"],
  ])("never splits a surrogate pair (%s -> %s)", (a, b) => {
    const c = minimalChange(a, b)!;
    expect(apply(a, c)).toBe(b);
    const isLow = (s: string, i: number) => i < s.length && (s.charCodeAt(i) & 0xfc00) === 0xdc00;
    expect(isLow(a, c.from)).toBe(false);
    expect(isLow(a, c.to)).toBe(false);
  });
});
