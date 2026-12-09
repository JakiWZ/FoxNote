import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useCanvas } from "./useCanvas";

const BOARD = { nodes: [{ id: "a", type: "text", text: "ciao", x: 0, y: 0, width: 100, height: 50 }], edges: [] };

function setup(read: (path: string) => Promise<string>) {
  const readFile = vi.fn(read);
  const show = vi.fn();
  const notify = vi.fn();
  const { result } = renderHook(() => useCanvas(readFile, show, notify));
  return { result, readFile, show, notify };
}

describe("aprire una lavagna", () => {
  it("mostra i nodi e i collegamenti del file", async () => {
    const { result, show } = setup(async () => JSON.stringify(BOARD));
    await act(() => result.current.openCanvas("/v/a.canvas"));
    expect(result.current.canvasPath).toBe("/v/a.canvas");
    expect(result.current.canvasData).toEqual(BOARD);
    expect(show).toHaveBeenCalledWith("canvas");
  });

  it("un file vuoto è una lavagna nuova, vuota", async () => {
    const { result } = setup(async () => "");
    await act(() => result.current.openCanvas("/v/nuova.canvas"));
    expect(result.current.canvasData).toEqual({ nodes: [], edges: [] });
  });

  it("un doppio clic legge il file una volta sola", async () => {
    const { result, readFile } = setup(async () => JSON.stringify(BOARD));
    await act(() => Promise.all([result.current.openCanvas("/v/a.canvas"), result.current.openCanvas("/v/a.canvas")]));
    expect(readFile).toHaveBeenCalledTimes(1);
  });

  it("se il file non si legge la lavagna non si apre", async () => {
    const { result, show, notify } = setup(async () => {
      throw new Error("permesso negato");
    });
    await act(() => result.current.openCanvas("/v/a.canvas"));
    expect(show).not.toHaveBeenCalled();
    expect(result.current.canvasPath).toBeNull();
    expect(notify).toHaveBeenCalledOnce();
  });

  it("un file rovinato a mano non si apre come lavagna vuota", async () => {
    const { result, show } = setup(async () => '{"nodes": [ {"id": "a"}, ]}');
    await act(() => result.current.openCanvas("/v/a.canvas"));
    expect(show).not.toHaveBeenCalled();
  });

  it("JSON valido ma non una lavagna: non si apre", async () => {
    const { result, show, notify } = setup(async () => '{"nodes": "boh"}');
    await act(() => result.current.openCanvas("/v/a.canvas"));
    expect(show).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledOnce();
  });

  it("un file con solo spazi è una lavagna nuova", async () => {
    const { result, show } = setup(async () => "  \n");
    await act(() => result.current.openCanvas("/v/a.canvas"));
    expect(show).toHaveBeenCalledWith("canvas");
    expect(result.current.canvasData).toEqual({ nodes: [], edges: [] });
  });
});
