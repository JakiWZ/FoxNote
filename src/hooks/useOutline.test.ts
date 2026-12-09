import { describe, expect, it } from "vitest";
import { renderHook } from "@testing-library/react";
import { useOutline } from "./useOutline";

const outline = (content: string | undefined) => renderHook(() => useOutline(content)).result.current;

describe("useOutline", () => {
  it("lists headings with level, text and slug", () => {
    expect(outline("# Titolo\n\ntesto\n### Sotto  sezione! \n")).toEqual([
      { level: 1, text: "Titolo", slug: "titolo" },
      { level: 3, text: "Sotto  sezione!", slug: "sotto-sezione" },
    ]);
  });

  it("ignores tags, seven hashes and hashes not at the line start", () => {
    expect(outline("#tag\n####### sette\n testo # no\n#\n")).toEqual([]);
  });

  it("empty or missing content has no headings", () => {
    expect(outline("")).toEqual([]);
    expect(outline(undefined)).toEqual([]);
  });

  it("keeps emoji and accents in the text", () => {
    expect(outline("## Città 🦊")[0]).toMatchObject({ level: 2, text: "Città 🦊" });
  });

  it("a heading on the last line without a newline counts", () => {
    expect(outline("testo\n## Fine")).toHaveLength(1);
  });

  it.fails("notes with Windows line endings have headings too", () => {
    expect(outline("# Uno\r\ntesto\r\n## Due\r\n")).toEqual([
      { level: 1, text: "Uno", slug: "uno" },
      { level: 2, text: "Due", slug: "due" },
    ]);
  });
});
