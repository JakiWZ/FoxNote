import { describe, expect, it } from "vitest";
import { countWords } from "./noteStats";

const reference = (s: string) => s.split(/\s+/).filter(Boolean).length;

describe("countWords", () => {
  it.each([
    "",
    "   ",
    "una",
    "due parole",
    "  spazi  ai  lati  ",
    "a\tb\nc\r\nd",
    "volpe 🦊 e città",
    "nbsp tra parole　ideografico",
    "bom﻿dentro",
    "riga separatore paragrafo",
    "zero​width non è spazio",
    "# Titolo\n\n- [ ] compito [[Link]]",
  ])("%j counts like split(/\\s+/)", (s) => {
    expect(countWords(s)).toBe(reference(s));
  });

  it("every code unit from 0 to 0xFFFF is classified like \\s", () => {
    for (let c = 0; c <= 0xffff; c++) {
      const s = `a${String.fromCharCode(c)}b`;
      expect(countWords(s), c.toString(16)).toBe(reference(s));
    }
  });
});
