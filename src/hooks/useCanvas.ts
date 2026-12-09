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
  showCanvas: (v: "canvas") => void,
  notify: (msg: string) => void
) {
  const [canvasPath, setCanvasPath] = useState<string | null>(null);
  const [canvasData, setCanvasData] = useState<CanvasData>({ nodes: [], edges: [] });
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
          data = parseCanvas(await readFile(path));
        } catch (e) {
          console.warn("canvas not opened:", e);
          notify("Impossibile aprire la lavagna: il file non si legge o non è una lavagna valida.");
          return;
        }
        setCanvasPath(path);
        setCanvasData(data);
        showCanvas("canvas");
      })();
      inflight.current.set(path, promise);
      try {
        await promise;
      } finally {
        inflight.current.delete(path);
      }
    },
    [readFile, showCanvas, notify]
  );

  return { canvasPath, canvasData, openCanvas };
}
