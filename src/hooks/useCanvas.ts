import { useCallback, useRef, useState } from "react";
import type { CanvasData } from "../components/views/Canvas";

/** The canvas board on screen and how to open one from disk. */
export function useCanvas(readFile: (path: string) => Promise<string>, showCanvas: (v: "canvas") => void) {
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
        const raw = await readFile(path).catch(() => "");
        let data: CanvasData = { nodes: [], edges: [] };
        try {
          const p = JSON.parse(raw);
          data = { nodes: p.nodes ?? [], edges: p.edges ?? [] };
        } catch {
          /* new / empty canvas */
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
    [readFile, showCanvas]
  );

  return { canvasPath, canvasData, openCanvas };
}
