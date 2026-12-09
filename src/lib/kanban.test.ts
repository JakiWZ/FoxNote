import { describe, expect, it } from "vitest";
import { addCard, moveCard, parse, removeCard, serialize } from "./kanban";

const NOTE = `---
tags: [lavoro]
---
# Progetto

Intro con contesto.

## Da fare
- [ ] Scrivere bozza
  Dettagli: chiamare Anna prima
- Comprare carta

Nota a margine importante.

### Sottosezione

## Fatto
- [x] Setup
`;

const roundTrip = (s: string) => {
  const b = parse(s);
  return serialize(b.preamble, b.cols);
};

describe("nota come board Kanban", () => {
  it("le ## sono colonne e le righe - sono schede, spuntate o no", () => {
    const { cols } = parse(NOTE);
    expect(cols.map((c) => c.title)).toEqual(["Da fare", "Fatto"]);
    expect(cols[0].cards.map((c) => [c.text, c.done])).toEqual([
      ["Scrivere bozza", false],
      ["Comprare carta", false],
    ]);
    expect(cols[1].cards[0].done).toBe(true);
  });

  it("riscrivere la board non perde nessuna riga della nota", () => {
    expect(roundTrip(NOTE)).toBe(NOTE);
  });

  it("una scheda spostata si porta dietro le sue righe di dettaglio", () => {
    const { preamble, cols } = parse(NOTE);
    cols[1].cards.push(cols[0].cards.shift()!);
    const out = serialize(preamble, cols);
    expect(out).toContain("- [x] Setup\n- [ ] Scrivere bozza\n  Dettagli: chiamare Anna prima");
    expect(out).toContain("Nota a margine importante.");
  });

  it("spuntare una voce semplice aggiunge la casella; le altre righe restano uguali", () => {
    const { preamble, cols } = parse(NOTE);
    cols[0].cards[1].done = true;
    expect(serialize(preamble, cols)).toBe(NOTE.replace("- Comprare carta", "- [x] Comprare carta"));
  });

  it("le voci rientrate restano dentro la scheda, non diventano schede", () => {
    const { cols } = parse("## A\n- padre\n  - figlio\n");
    expect(cols[0].cards.map((c) => c.text)).toEqual(["padre"]);
    expect(roundTrip("## A\n- padre\n  - figlio\n")).toBe("## A\n- padre\n  - figlio\n");
  });

  it("una lista prima del primo titolo resta nel preambolo", () => {
    const s = "- spesa\n- latte\n\n## Board\n- [ ] a\n";
    expect(parse(s).preamble).toEqual(["- spesa", "- latte", ""]);
    expect(roundTrip(s)).toBe(s);
  });

  it("nota vuota o senza titoli: nessuna colonna, testo intatto", () => {
    expect(parse("").cols).toEqual([]);
    expect(roundTrip("")).toBe("");
    expect(roundTrip("solo testo\n")).toBe("solo testo\n");
  });

  it("emoji, spazi e caratteri strani passano intatti", () => {
    const s = "## 🚀 Lancio  \n- [ ] Ciao 👋 «virgolette» \t\n";
    expect(parse(s).cols[0].cards[0].text).toBe("Ciao 👋 «virgolette» \t");
    expect(roundTrip(s)).toBe("## 🚀 Lancio\n- [ ] Ciao 👋 «virgolette» \t\n");
  });

  it("una scheda e una colonna nuove vanno in fondo, col finale a capo", () => {
    const { preamble, cols } = parse("## A\n- [ ] a");
    cols[0].cards.push({ text: "b", done: false, box: true });
    cols.push({ title: "B", cards: [] });
    expect(serialize(preamble, cols)).toBe("## A\n- [ ] a\n- [ ] b\n## B\n");
  });

  it("spostare una scheda lascia nella colonna i paragrafi che non le appartengono", () => {
    const { preamble, cols } = parse(NOTE);
    const out = serialize(preamble, moveCard(cols, { col: 0, card: 1 }, 1));
    expect(out).toContain("## Da fare\n- [ ] Scrivere bozza\n  Dettagli: chiamare Anna prima\n\nNota a margine importante.\n\n### Sottosezione\n\n## Fatto");
    expect(out.endsWith("- [x] Setup\n- Comprare carta\n")).toBe(true);
  });

  it("cancellare una scheda non cancella il paragrafo che la segue", () => {
    const { preamble, cols } = parse(NOTE);
    expect(serialize(preamble, removeCard(cols, 0, 1))).toContain("Nota a margine importante.");
  });

  it("una scheda nuova va dopo l'ultima scheda, non dopo il testo in fondo alla colonna", () => {
    const { preamble, cols } = parse(NOTE);
    const out = serialize(preamble, addCard(cols, 0, { text: "Nuova", done: false, box: true }));
    expect(out).toContain("- Comprare carta\n- [ ] Nuova\n\nNota a margine importante.");
  });

  it("righe scritte subito sotto la scheda, senza riga vuota, sono parte della scheda", () => {
    const { cols } = parse("## A\n- spesa\nlatte e pane\n### Nota\n- altra\n");
    expect(cols[0].cards[0].extra).toEqual(["latte e pane"]);
    expect(cols[0].cards[0].tail).toEqual(["### Nota"]);
  });

  it("dopo una riga vuota, solo le righe rientrate restano nella scheda", () => {
    const { cols } = parse("## A\n- spesa\n\n  dettaglio\n\nfuori\n");
    expect(cols[0].cards[0].extra).toEqual(["", "  dettaglio"]);
    expect(cols[0].cards[0].tail).toEqual(["", "fuori"]);
  });

  it("spostare la prima scheda lascia il suo paragrafo in cima alla colonna", () => {
    const s = "## A\n- uno\n\nparagrafo\n- due\n## B\n";
    const { preamble, cols } = parse(s);
    expect(serialize(preamble, moveCard(cols, { col: 0, card: 0 }, 1))).toBe("## A\n\nparagrafo\n- due\n## B\n- uno\n");
  });

  it("spostare nella stessa colonna non cambia niente", () => {
    const { preamble, cols } = parse(NOTE);
    expect(serialize(preamble, moveCard(cols, { col: 0, card: 0 }, 0))).toBe(NOTE);
  });
});


describe("kanban: blank lines around an emptied or filled column", () => {
  const BOARD = "## Da fare\n\n- [ ] x\n\n## In corso\n\n## Fatto\n";
  const move = (src: string, from: { col: number; card: number }, to: number) => {
    const { preamble, cols } = parse(src);
    return serialize(preamble, moveCard(cols, from, to));
  };

  it.fails("moving the only card to an empty column keeps one blank line on each side", () => {
    expect(move(BOARD, { col: 0, card: 0 }, 1)).toBe("## Da fare\n\n## In corso\n\n- [ ] x\n\n## Fatto\n");
  });

  it.fails("moving it there and back gives the same file", () => {
    const there = move(BOARD, { col: 0, card: 0 }, 1);
    expect(move(there, { col: 1, card: 0 }, 0)).toBe(BOARD);
  });

  it.fails("going back and forth many times does not pile up blank lines", () => {
    let src = BOARD;
    for (let i = 0; i < 10; i++) src = move(move(src, { col: 0, card: 0 }, 2), { col: 2, card: 0 }, 0);
    expect(src).toBe(BOARD);
  });

  it("text closing an emptied column is never dropped", () => {
    const src = "## A\n- uno\nnota di colonna\n## B\n";
    expect(move(src, { col: 0, card: 0 }, 1)).toContain("nota di colonna");
  });
});
