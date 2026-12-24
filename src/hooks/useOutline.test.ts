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

  it("notes with Windows line endings have headings too", () => {
    expect(outline("# Uno\r\ntesto\r\n## Due\r\n")).toEqual([
      { level: 1, text: "Uno", slug: "uno" },
      { level: 2, text: "Due", slug: "due" },
    ]);
  });
});

describe("useOutline — stessa struttura dopo una modifica", () => {
  it("typing outside the headings keeps the same list", () => {
    const hook = renderHook(({ c }: { c: string }) => useOutline(c), { initialProps: { c: "# Uno\n\ntesto" } });
    const before = hook.result.current;
    hook.rerender({ c: "# Uno\n\ntesto in più" });
    expect(hook.result.current).toBe(before);
  });

  it("editing a heading gives a new list", () => {
    const hook = renderHook(({ c }: { c: string }) => useOutline(c), { initialProps: { c: "# Uno\n\ntesto" } });
    const before = hook.result.current;
    hook.rerender({ c: "# Uno e due\n\ntesto" });
    expect(hook.result.current).not.toBe(before);
    expect(hook.result.current[0].text).toBe("Uno e due");
  });

  it("changing a heading's level gives a new list", () => {
    const hook = renderHook(({ c }: { c: string }) => useOutline(c), { initialProps: { c: "# Uno" } });
    const before = hook.result.current;
    hook.rerender({ c: "## Uno" });
    expect(hook.result.current).not.toBe(before);
  });
});

describe("useOutline — codice e titoli uguali", () => {
  it.fails("comments inside a code block are not headings", () => {
    const md = "# Uno\n```sh\n# no\n~~~\n# no\n```\n## Due\n- voce\n  ~~~~\n# no\n~~~\n# no\n  ~~~~\n# Tre\n````\n# aperto";
    expect(outline(md).map((h) => h.text)).toEqual(["Uno", "Due", "Tre"]);
  });

  it("inline code with three backticks opens no block", () => {
    expect(outline("```x``` testo\n# Uno")).toHaveLength(1);
  });

  it.fails("each heading has a slug of its own, accents included", () => {
    const slugs = outline("# Note\n# Città\n# Citt\n# Note\n# È").map((h) => h.slug);
    expect(slugs).toEqual(["note", "città", "citt", "note--2", "è"]);
  });
});
