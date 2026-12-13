import { expect, it } from "vitest";
import { render, waitFor } from "@testing-library/react";
import Preview from "./Preview";

// Apart from Preview.test.tsx, which imports Preview afresh several times: each
// import adds another layer to the shared `marked`, and these notes multiply it.

const base = {
  vault: "/v",
  knownNotes: new Set<string>(),
  resolveNote: async () => null,
  onWikiClick: () => {},
  onTagClick: () => {},
  onToggleTask: () => {},
};

// Each opening used to scan the rest of the note: 160 KB froze the window for 20 s.
// The limit leaves room for slow CI machines (4 s seen on GitHub) and still catches that.
it.each([
  ["wikilinks", "[[", 60_000],
  ["transclusions", "![[a", 60_000],
  ["headings", "<h1>", 60_000],
  ["embeds", "```embed\n", 120_000],
])("stays quick on %s never closed", async (_name, piece, size) => {
  const started = performance.now();
  const content = piece.repeat(Math.floor(size / piece.length)) + "\n\nfine";
  const { container } = render(<Preview {...base} content={content} />);
  await waitFor(() => expect(container.textContent).toContain("fine"), { timeout: 20_000 });
  expect(performance.now() - started).toBeLessThan(10_000);
}, 60_000);
