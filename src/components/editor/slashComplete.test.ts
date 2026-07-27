import { describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import type { CompletionContext } from "@codemirror/autocomplete";
import { slashComplete, CATEGORIES } from "./slashComplete";

// Build a minimal CompletionContext-like object backed by a real EditorState,
// so `context.matchBefore` behaves exactly as CodeMirror would provide it.
function makeContext(doc: string, pos: number = doc.length): CompletionContext {
  const state = EditorState.create({ doc });
  return {
    state,
    pos,
    explicit: false,
    matchBefore(re: RegExp) {
      const line = state.doc.lineAt(pos);
      const text = line.text.slice(0, pos - line.from);
      const match = re.exec(text);
      if (!match) return null;
      return { from: line.from + match.index, to: pos, text: match[0] };
    },
  } as unknown as CompletionContext;
}

describe("slashComplete", () => {
  it("returns null when there is no slash", () => {
    const source = slashComplete();
    const result = source(makeContext("hello world"));
    expect(result).toBeNull();
  });

  it("returns filtered options when typing /tab", () => {
    const source = slashComplete();
    const result = source(makeContext("/tab"));
    expect(result).not.toBeNull();
    expect(result!.options.length).toBeGreaterThan(0);
    expect(result!.options.some((o) => o.label.toLowerCase().includes("tabella"))).toBe(true);
  });

  it("includes code, table, image and link snippets when unfiltered", () => {
    const source = slashComplete();
    const result = source(makeContext("/"));
    expect(result).not.toBeNull();
    const labels = result!.options.map((o) => o.label.toLowerCase());
    expect(labels.some((l) => l.includes("codice"))).toBe(true);
    expect(labels.some((l) => l.includes("tabella"))).toBe(true);
    expect(labels.some((l) => l.includes("immagine"))).toBe(true);
    expect(labels.some((l) => l.includes("link"))).toBe(true);
  });

  it("labels carry no emoji or symbol prefix", () => {
    const source = slashComplete();
    const result = source(makeContext("/"));
    // Labels must be plain words: the icon is rendered as SVG, not glyphs.
    for (const o of result!.options) {
      expect(o.label).not.toMatch(/\p{Extended_Pictographic}|[←-⯿]/u);
      expect(o.label).toMatch(/^[\p{L}\p{N} ()-]+$/u);
    }
  });

  it("finds a heading by its /h1 alias", () => {
    const source = slashComplete();
    const result = source(makeContext("/h1"));
    expect(result!.options.some((o) => o.label === "Titolo 1")).toBe(true);
  });

  it("finds the plain paragraph block via /testo", () => {
    const source = slashComplete();
    const result = source(makeContext("/testo"));
    expect(result!.options.some((o) => o.label === "Testo")).toBe(true);
  });

  it("surfaces a whole category when typing its name", () => {
    const source = slashComplete();
    const result = source(makeContext("/media"));
    const labels = result!.options.map((o) => o.label);
    expect(labels).toContain("Immagine");
    expect(labels).toContain("Video");
    expect(labels).toContain("Audio");
  });

  it("groups every option under a known category section", () => {
    const source = slashComplete();
    const result = source(makeContext("/"));
    for (const o of result!.options) {
      const section = o.section as { name: string } | undefined;
      expect(section).toBeDefined();
      expect(CATEGORIES).toContain(section!.name as (typeof CATEGORIES)[number]);
    }
  });

  it("returns null when typed text matches no snippet", () => {
    const source = slashComplete();
    const result = source(makeContext("/zzzznotasnippet"));
    expect(result).toBeNull();
  });
});
