import { useCallback, useRef, useState } from "react";
import type { CanvasData } from "../components/views/Canvas";

/** An empty file is a new board; anything else must be a JSON Canvas object. */
function parseCanvas(raw: string): CanvasData {
  if (!raw.trim()) return { nodes: [], edges: [] };
  const p = JSON.parse(raw);
  const nodes = p?.nodes ?? [];
  const edges = p?.edges ?? [];
  if (!Array.isArray(nodes) || !Array.isArray(edges)) throw new Error("not a JSON Canvas");
  return { nodes, edges };
}

/** The canvas board on screen and how to open one from disk. */
export function useCanvas(
  readFile: (path: string) => Promise<string>,
  showView: (v: "canvas" | "editor") => void,
  notify: (msg: string) => void
) {
  const [canvasPath, setCanvasPath] = useState<string | null>(null);
  const [canvasData, setCanvasData] = useState<CanvasData>({ nodes: [], edges: [] });
  // Remounts the board only when one is opened: a rename keeps it mounted, so
  // its pending autosave goes to the new path instead of being dropped.
  const [canvasKey, setCanvasKey] = useState(0);
  const pathRef = useRef<string | null>(null);
  // Set by the board on screen: writes its pending edit.
  const canvasFlush = useRef<(() => unknown) | null>(null);
  // In-flight opens keyed by path: two rapid opens of different canvases used
  // to race, pairing path A with the data of B.
  const inflight = useRef<Map<string, Promise<void>>>(new Map());

  const openCanvas = useCallback(
    async (path: string) => {
      const existing = inflight.current.get(path);
      if (existing) return existing;
      const promise = (async () => {
        // A board that cannot be read must not open empty: the first edit
        // would autosave the empty board over the file.
        let data: CanvasData;
        try {
          // Reopening the board on screen must not read the file before its edit.
          await canvasFlush.current?.();
          data = parseCanvas(await readFile(path));
        } catch (e) {
          console.warn("canvas not opened:", e);
          notify("Impossibile aprire la lavagna: il file non si legge o non è una lavagna valida.");
          return;
        }
        pathRef.current = path;
        setCanvasPath(path);
        setCanvasData(data);
        setCanvasKey((k) => k + 1);
        showView("canvas");
      })();
      inflight.current.set(path, promise);
      try {
        await promise;
      } finally {
        inflight.current.delete(path);
      }
    },
    [readFile, showView, notify]
  );

  /** The board's file (or a folder above it) was renamed, moved or, with `to` null, deleted. */
  const followCanvas = useCallback(
    (from: string, to: string | null) => {
      const cur = pathRef.current;
      if (!cur || (cur !== from && !cur.startsWith(`${from}/`))) return;
      const next = to === null ? null : to + cur.slice(from.length);
      pathRef.current = next;
      setCanvasPath(next);
      if (next === null) showView("editor");
    },
    [showView]
  );

  /** Read the open board again after a vault change: an edit made elsewhere must show, not be saved over. */
  const reloadCanvas = useCallback(async () => {
    const path = pathRef.current;
    if (!path) return;
    try {
      const data = parseCanvas(await readFile(path));
      if (pathRef.current === path) setCanvasData(data);
    } catch {
      // Gone or half-written: keep the board on screen, as a note keeps its tab.
    }
  }, [readFile]);

  return { canvasPath, canvasData, canvasKey, canvasFlush, openCanvas, followCanvas, reloadCanvas };
}
