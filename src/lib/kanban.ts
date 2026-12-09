export interface Card {
  text: string;
  done: boolean;
  /** Written as `- [ ]` rather than `- `; ticking a plain item adds one. */
  box?: boolean;
  /** The rest of the list item: indented lines (details, nested items) and lazy continuations. */
  extra?: string[];
  /** Lines after the item that belong to the column, not the card: they stay put when it moves. */
  tail?: string[];
}
export interface Column {
  title: string;
  /** Lines between the heading and the first card. */
  lead?: string[];
  cards: Card[];
}

// A line that starts a new block, so it cannot continue the paragraph of the item above.
const STARTS_BLOCK = /^(#{1,6}(\s|$)|>|```|~~~|[*+]\s|\d+[.)]\s|([-*_])(\s*\3){2,}\s*$)/;

// Parse a note into a board: `## Heading` = column, `- ` / `- [ ]` = card.
// Every other line is kept verbatim, so saving the board never drops text. A
// card owns only what CommonMark puts in its list item: indented lines, and
// unindented lines right below it with no blank line in between.
export function parse(content: string): { preamble: string[]; cols: Column[] } {
  const cols: Column[] = [];
  const preamble: string[] = [];
  let cur: Column | null = null;
  let card: Card | null = null;
  let inItem = false;
  let blanks: string[] = []; // blank lines inside an item, until the next line says whose they are
  const flush = () => {
    card?.tail!.push(...blanks);
    blanks = [];
  };
  // The file's final newline belongs to the file, not to the last card.
  const lines = content.split("\n");
  if (lines.at(-1) === "") lines.pop();
  for (const line of lines) {
    const h = line.match(/^##\s+(.*)$/);
    if (h) {
      flush();
      cur = { title: h[1].trim(), lead: [], cards: [] };
      card = null;
      cols.push(cur);
      continue;
    }
    // Indented items are nested under a card, not cards of their own.
    const item = cur && line.match(/^-\s+(?:\[( |x|X)\]\s+)?(.*)$/);
    if (cur && item) {
      flush();
      card = {
        text: item[2],
        done: (item[1] ?? "").toLowerCase() === "x",
        box: item[1] !== undefined,
        extra: [],
        tail: [],
      };
      inItem = true;
      cur.cards.push(card);
    } else if (!cur) {
      preamble.push(line);
    } else if (!card) {
      cur.lead!.push(line);
    } else if (inItem && !line.trim()) {
      blanks.push(line);
    } else if (inItem && (/^[ \t]/.test(line) || (!blanks.length && !STARTS_BLOCK.test(line)))) {
      card.extra!.push(...blanks, line);
      blanks = [];
    } else {
      inItem = false;
      card.tail!.push(...blanks, line);
      blanks = [];
    }
  }
  flush();
  return { preamble, cols };
}

const cardLine = (c: Card) => `- ${c.box || c.done ? `[${c.done ? "x" : " "}] ` : ""}${c.text}`;

export function serialize(preamble: string[], cols: Column[]): string {
  const lines = [...preamble];
  for (const c of cols) {
    lines.push(`## ${c.title}`, ...(c.lead ?? []));
    for (const card of c.cards) lines.push(cardLine(card), ...(card.extra ?? []), ...(card.tail ?? []));
  }
  return lines.length ? lines.join("\n") + "\n" : "";
}

/** `col` without card `i`; the column text after the card stays where it was. */
function without(col: Column, i: number): Column {
  const cards = col.cards.slice();
  const [gone] = cards.splice(i, 1);
  const tail = gone.tail ?? [];
  if (!tail.length) return { ...col, cards };
  if (i === 0) {
    const lead = col.lead ?? [];
    // An emptied column keeps a single gap before the next heading, not two.
    const blankOnly = !cards.length && lead.at(-1)?.trim() === "" && tail.every((l) => !l.trim());
    return { ...col, lead: blankOnly ? lead : [...lead, ...tail], cards };
  }
  cards[i - 1] = { ...cards[i - 1], tail: [...(cards[i - 1].tail ?? []), ...tail] };
  return { ...col, cards };
}

/** `col` with `card` after its last card, so the text closing the column stays last. */
function appended(col: Column, card: Card): Column {
  const last = col.cards.at(-1);
  if (!last) {
    // The blank lines closing an empty column also close its first card.
    const lead = col.lead ?? [];
    let gap = lead.length;
    while (gap > 0 && !lead[gap - 1].trim()) gap--;
    return { ...col, cards: [{ ...card, tail: lead.slice(gap) }] };
  }
  return { ...col, cards: [...col.cards.slice(0, -1), { ...last, tail: [] }, { ...card, tail: last.tail ?? [] }] };
}

/** The board with card `from.card` of column `from.col` moved to the end of column `to`. */
export function moveCard(cols: Column[], from: { col: number; card: number }, to: number): Column[] {
  if (to === from.col) return cols;
  const card = cols[from.col].cards[from.card];
  return cols.map((c, i) => (i === from.col ? without(c, from.card) : i === to ? appended(c, card) : c));
}

/** The board with `card` added at the end of column `col`. */
export function addCard(cols: Column[], col: number, card: Card): Column[] {
  return cols.map((c, i) => (i === col ? appended(c, card) : c));
}

/** The board without card `card` of column `col`; the column's own text is kept. */
export function removeCard(cols: Column[], col: number, card: number): Column[] {
  return cols.map((c, i) => (i === col ? without(c, card) : c));
}
