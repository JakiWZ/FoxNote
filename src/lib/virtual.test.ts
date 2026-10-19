import { describe, expect, it } from "vitest";
import { rowWindow } from "./virtual";

describe("rowWindow", () => {
  it("lista vuota: niente da disegnare", () => {
    expect(rowWindow(0, 500, 30, 0)).toEqual({ start: 0, end: 0, padTop: 0, padBottom: 0 });
  });

  it("in cima: parte da 0 e disegna viewport + margine", () => {
    const w = rowWindow(0, 300, 30, 100000, 5);
    expect(w.start).toBe(0);
    expect(w.end).toBe(15); // 10 righe visibili + 5 di margine
    expect(w.padTop).toBe(0);
    expect(w.padBottom).toBe((100000 - 15) * 30);
  });

  it("a metà: le spaziature sommate all'altezza disegnata danno l'altezza totale", () => {
    const rowH = 34;
    const total = 100000;
    const w = rowWindow(50_000, 600, rowH, total);
    expect(w.start).toBeGreaterThan(1400);
    expect(w.end - w.start).toBeLessThan(60);
    expect(w.padTop + (w.end - w.start) * rowH + w.padBottom).toBe(total * rowH);
  });

  it("in fondo: si ferma all'ultima riga", () => {
    const w = rowWindow(1_000_000, 500, 30, 100);
    expect(w.end).toBe(100);
    expect(w.padBottom).toBe(0);
    expect(w.start).toBeLessThanOrEqual(100);
  });

  it("scroll oltre la fine (elastico del trackpad): finestra vuota ma coerente", () => {
    const w = rowWindow(10_000_000, 500, 30, 100);
    expect(w.start).toBe(100);
    expect(w.end).toBe(100);
    expect(w.padTop).toBe(3000);
  });
});
