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

// A board renamed, moved or deleted while open: its autosave must not write the
// old path back (a deleted board came back from the trash on the next edit).
describe("una lavagna aperta segue il suo file", () => {
  type Follow = { followCanvas: (from: string, to: string | null) => void; canvasKey: number };
  const follow = (r: { current: unknown }) => r.current as Follow;

  it.fails("a rename moves the open board to the new path without remounting it", async () => {
    const { result } = setup(async () => JSON.stringify(BOARD));
    await act(() => result.current.openCanvas("/v/a.canvas"));
    const key = follow(result).canvasKey;
    act(() => follow(result).followCanvas("/v/a.canvas", "/v/b.canvas"));
    expect(result.current.canvasPath).toBe("/v/b.canvas");
    expect(follow(result).canvasKey).toBe(key);
  });

  it.fails("renaming its folder moves it too", async () => {
    const { result } = setup(async () => JSON.stringify(BOARD));
    await act(() => result.current.openCanvas("/v/x/a.canvas"));
    act(() => follow(result).followCanvas("/v/x", "/v/y"));
    expect(result.current.canvasPath).toBe("/v/y/a.canvas");
  });

  it.fails("deleting it closes the board and shows the editor", async () => {
    const { result, show } = setup(async () => JSON.stringify(BOARD));
    await act(() => result.current.openCanvas("/v/a.canvas"));
    act(() => follow(result).followCanvas("/v/a.canvas", null));
    expect(result.current.canvasPath).toBeNull();
    expect(show).toHaveBeenLastCalledWith("editor");
  });

  it("another path leaves the open board alone", async () => {
    const { result, show } = setup(async () => JSON.stringify(BOARD));
    await act(() => result.current.openCanvas("/v/a.canvas"));
    act(() => follow(result).followCanvas?.("/v/ab.canvas", null));
    expect(result.current.canvasPath).toBe("/v/a.canvas");
    expect(show).toHaveBeenCalledTimes(1);
  });
});

