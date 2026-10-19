// Finestra di righe da disegnare in una lista lunga ad altezza di riga fissa:
// il resto si sostituisce con due spaziature, così il DOM resta di poche decine
// di nodi anche con 100.000 righe.
export interface RowWindow {
  /** Prima riga da disegnare (inclusa). */
  start: number;
  /** Ultima riga da disegnare (esclusa). */
  end: number;
  /** Altezza in px delle righe non disegnate sopra e sotto. */
  padTop: number;
  padBottom: number;
}

export function rowWindow(
  scrollTop: number,
  viewport: number,
  rowHeight: number,
  total: number,
  overscan = 10
): RowWindow {
  if (total <= 0 || rowHeight <= 0) return { start: 0, end: 0, padTop: 0, padBottom: 0 };
  const first = Math.floor(Math.max(0, scrollTop) / rowHeight) - overscan;
  const last = Math.ceil((Math.max(0, scrollTop) + Math.max(0, viewport)) / rowHeight) + overscan;
  const start = Math.min(Math.max(0, first), total);
  const end = Math.min(total, Math.max(start, last));
  return { start, end, padTop: start * rowHeight, padBottom: (total - end) * rowHeight };
}
