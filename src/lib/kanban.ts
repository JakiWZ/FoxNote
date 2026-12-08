export interface Card {
  text: string;
  done: boolean;
}
export interface Column {
  title: string;
  cards: Card[];
}

// Parse a note into a board: `## Heading` = column, `- ` / `- [ ]` = card.
// Any preamble before the first heading is preserved verbatim on save.
export function parse(content: string): { preamble: string; cols: Column[] } {
  const lines = content.split("\n");
  const cols: Column[] = [];
  const preamble: string[] = [];
  let cur: Column | null = null;
  for (const line of lines) {
    const h = line.match(/^##\s+(.*)$/);
    if (h) {
      cur = { title: h[1].trim(), cards: [] };
      cols.push(cur);
      continue;
    }
    const item = line.match(/^\s*-\s+(?:\[( |x|X)\]\s+)?(.*)$/);
    if (item && cur) {
      cur.cards.push({ text: item[2].trim(), done: (item[1] ?? "").toLowerCase() === "x" });
    } else if (!cur && line.trim()) {
      preamble.push(line);
    }
  }
  return { preamble: preamble.join("\n"), cols };
}

export function serialize(preamble: string, cols: Column[]): string {
  let out = preamble ? preamble + "\n\n" : "";
  out += cols
    .map(
      (c) =>
        `## ${c.title}\n\n` +
        c.cards.map((card) => `- [${card.done ? "x" : " "}] ${card.text}`).join("\n")
    )
    .join("\n\n");
  return out + "\n";
}
