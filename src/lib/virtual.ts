import { useEffect, useState } from "react";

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

// Scroll position and visible height of a scroller, read at most once per frame.
export function useScrollViewport(el: HTMLElement | null): { top: number; height: number } {
  const [viewport, setViewport] = useState({ top: 0, height: 600 });
  useEffect(() => {
    if (!el) return;
    let frame = 0;
    const read = () => {
      frame = 0;
      setViewport((v) => (v.top === el.scrollTop && v.height === el.clientHeight ? v : { top: el.scrollTop, height: el.clientHeight }));
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(read);
    };
    read();
    el.addEventListener("scroll", schedule, { passive: true });
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    ro?.observe(el);
    return () => {
      el.removeEventListener("scroll", schedule);
      ro?.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [el]);
  return viewport;
}
