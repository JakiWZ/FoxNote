export interface Card {
  text: string;
  done: boolean;
  /** Written as `- [ ]` rather than `- `; ticking a plain item adds one. */
  box?: boolean;
  /** Lines after the card up to the next card or heading (details, nested items, blanks). */
  extra?: string[];
}
export interface Column {
  title: string;
  /** Lines between the heading and the first card. */
  lead?: string[];
  cards: Card[];
}

// Parse a note into a board: `## Heading` = column, `- ` / `- [ ]` = card.
// Every other line is kept verbatim, so saving the board never drops text.
export function parse(content: string): { preamble: string[]; cols: Column[] } {
  const cols: Column[] = [];
  const preamble: string[] = [];
  let cur: Column | null = null;
  let card: Card | null = null;
  // The file's final newline belongs to the file, not to the last card.
  const lines = content.split("\n");
  if (lines.at(-1) === "") lines.pop();
  for (const line of lines) {
    const h = line.match(/^##\s+(.*)$/);
    if (h) {
      cur = { title: h[1].trim(), lead: [], cards: [] };
      card = null;
      cols.push(cur);
      continue;
    }
    // Indented items are nested under a card, not cards of their own.
    const item = cur && line.match(/^-\s+(?:\[( |x|X)\]\s+)?(.*)$/);
    if (cur && item) {
      card = { text: item[2], done: (item[1] ?? "").toLowerCase() === "x", box: item[1] !== undefined, extra: [] };
      cur.cards.push(card);
    } else if (card) {
      card.extra!.push(line);
    } else if (cur) {
      cur.lead!.push(line);
    } else {
      preamble.push(line);
    }
  }
  return { preamble, cols };
}

const cardLine = (c: Card) => `- ${c.box || c.done ? `[${c.done ? "x" : " "}] ` : ""}${c.text}`;

export function serialize(preamble: string[], cols: Column[]): string {
  const lines = [...preamble];
  for (const c of cols) {
    lines.push(`## ${c.title}`, ...(c.lead ?? []));
    for (const card of c.cards) lines.push(cardLine(card), ...(card.extra ?? []));
  }
  return lines.length ? lines.join("\n") + "\n" : "";
}

/** The board with card `from.card` of column `from.col` moved to the end of column `to`. */
export function moveCard(cols: Column[], from: { col: number; card: number }, to: number): Column[] {
  const next = cols.map((c) => ({ ...c, cards: [...c.cards] }));
  const [moved] = next[from.col].cards.splice(from.card, 1);
  next[to].cards.push(moved);
  return next;
}

/** The board with `card` added at the end of column `col`. */
export function addCard(cols: Column[], col: number, card: Card): Column[] {
  return cols.map((c, i) => (i === col ? { ...c, cards: [...c.cards, card] } : c));
}

/** The board without card `card` of column `col`. */
export function removeCard(cols: Column[], col: number, card: number): Column[] {
  return cols.map((c, i) => (i === col ? { ...c, cards: c.cards.filter((_, j) => j !== card) } : c));
}
