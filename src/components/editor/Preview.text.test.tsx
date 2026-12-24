import { describe, expect, it, vi } from "vitest";
import { render, waitFor } from "@testing-library/react";
import Preview from "./Preview";

// Not in Preview.test.tsx: that file loads Preview again and again, and each
// time `marked.use` adds one more highlighter, which escapes the code once more.
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));

const base = {
  vault: "/v",
  knownNotes: new Set<string>(),
  resolveNote: async () => null,
  onWikiClick: () => {},
  onTagClick: () => {},
  onToggleTask: () => {},
};
const show = (content: string) => render(<Preview {...base} content={content} />);

describe("Preview — il codice resta com'è scritto", () => {
  const F = "```";
  // Named: guessing the language takes seconds under jsdom.
  const OPEN = `${F}text`;
  const code = async (md: string) => {
    const { container } = show(`${md}\n\nfine`);
    await waitFor(() => expect(container.textContent).toContain("fine"));
    return [...container.querySelectorAll("code")].map((c) => c.textContent);
  };

  it.each([
    ["a C include", "#include <stdio.h>"],
    ["a CSS colour", "a { color: #fff; }"],
    ["a wikilink", "scrivi [[Nota]] e ![[foto.png]]"],
    ["shell variables", "echo $HOME and $PATH"],
    ["a callout", "> [!note] ciao"],
  ])("%s in a code block", async (_n, text) => {
    expect(await code(`${OPEN}\n${text}\n${F}`)).toEqual([`${text}\n`]);
    expect(await code(`> ${OPEN}\n> ${text}\n> ${F}`)).toEqual([`${text}\n`]);
  });

  it("indented code, but not the text of a list item", async () => {
    expect(await code("testo\n\n    [[Nota]] #tag")).toEqual(["[[Nota]] #tag\n"]);
  });

  it("inline code, also with double backticks", async () => {
    expect(await code("usa `[[Nota]]`, `` a ` #tag `` e `$a$`")).toEqual(["[[Nota]]", "a ` #tag", "$a$"]);
  });

  it("a note is not embedded inside code", async () => {
    const resolveNote = vi.fn(async () => "TESTO");
    const { container } = render(<Preview {...base} resolveNote={resolveNote} content={`${OPEN}\n![[Nota]]\n${F}\n\nfine`} />);
    await waitFor(() => expect(container.textContent).toContain("fine"));
    expect(container.textContent).not.toContain("TESTO");
  });

  it("code inside a callout is still code, and links around code still work", async () => {
    const { container } = show(`> [!tip] Prova\n> ${OPEN}\n> uno\n> ${F}\n\n[[Nota]] \`x\` #tag\n\n- voce\n\n    [[Altra]]`);
    await waitFor(() => expect(container.querySelectorAll("a.wikilink")).toHaveLength(2));
    expect(container.querySelector(".callout code")?.textContent).toBe("uno\n");
    expect(container.querySelector("a.tag")?.getAttribute("data-tag")).toBe("tag");
  });
});

describe("Preview — prezzi, tag accentati e titoli", () => {
  const see = async (md: string) => {
    const { container } = show(`${md}\n\nfine`);
    await waitFor(() => expect(container.textContent).toContain("fine"), { timeout: 5000 });
    return container;
  };

  it.each(["costa 5$ oppure 10$ al mese", "da $5 a $10", "fra $20,000 e $30,000"])("%s is not math", async (t) => {
    const c = await see(t);
    expect(c.querySelector(".katex")).toBeNull();
    expect(c.textContent).toContain(t);
  });

  it("math is still math", async () => {
    expect((await see("$x$ e $a + b$, poi\n\n$$\nc\n$$")).querySelectorAll(".katex")).toHaveLength(3);
  });

  it("a tag keeps its accented letters, like in the tag panel", async () => {
    const c = await see("vedi #università/analisi oggi");
    expect(c.querySelector("a.tag")?.getAttribute("data-tag")).toBe("università/analisi");
  });

  it("equal and accented headings get the ids the outline looks for", async () => {
    const c = await see("# Note\n\n# Città\n\n# Note");
    expect([...c.querySelectorAll("h1")].map((h) => h.id)).toEqual(["h-note", "h-città", "h-note--2"]);
  });
});
