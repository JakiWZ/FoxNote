import { describe, expect, it } from "vitest";
import { parse, serialize } from "./kanban";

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

  // Bug: anything that is not a heading or a card was dropped on the first save.
  it.fails("riscrivere la board non perde nessuna riga della nota", () => {
    expect(roundTrip(NOTE)).toBe(NOTE);
  });

  it.fails("una scheda spostata si porta dietro le sue righe di dettaglio", () => {
    const { preamble, cols } = parse(NOTE);
    cols[1].cards.push(cols[0].cards.shift()!);
    const out = serialize(preamble, cols);
    expect(out).toContain("- [x] Setup\n- [ ] Scrivere bozza\n  Dettagli: chiamare Anna prima");
    expect(out).toContain("Nota a margine importante.");
  });
});
