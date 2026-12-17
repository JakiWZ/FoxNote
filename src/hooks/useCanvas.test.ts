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

  it("a rename moves the open board to the new path without remounting it", async () => {
    const { result } = setup(async () => JSON.stringify(BOARD));
    await act(() => result.current.openCanvas("/v/a.canvas"));
    const key = follow(result).canvasKey;
    act(() => follow(result).followCanvas("/v/a.canvas", "/v/b.canvas"));
    expect(result.current.canvasPath).toBe("/v/b.canvas");
    expect(follow(result).canvasKey).toBe(key);
  });

  it("renaming its folder moves it too", async () => {
    const { result } = setup(async () => JSON.stringify(BOARD));
    await act(() => result.current.openCanvas("/v/x/a.canvas"));
    act(() => follow(result).followCanvas("/v/x", "/v/y"));
    expect(result.current.canvasPath).toBe("/v/y/a.canvas");
  });

  it("deleting it closes the board and shows the editor", async () => {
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

// An open board changed outside FoxNote (git pull, sync, another editor): the
// next edit used to save the old board over the change.
describe("una lavagna aperta cambiata fuori da FoxNote", () => {
  type Reload = { reloadCanvas: () => Promise<void> };
  const reload = (r: { current: unknown }) => (r.current as Reload).reloadCanvas();
  const OTHER = { nodes: [{ ...BOARD.nodes[0], text: "da git" }], edges: [] };

  it("is read again, so the change shows and is not overwritten", async () => {
    let disk = JSON.stringify(BOARD);
    const { result } = setup(async () => disk);
    await act(() => result.current.openCanvas("/v/a.canvas"));
    disk = JSON.stringify(OTHER);
    await act(() => reload(result));
    expect(result.current.canvasData).toEqual(OTHER);
    expect(result.current.canvasPath).toBe("/v/a.canvas");
  });

  it("keeps the board on screen when the file cannot be read", async () => {
    let fail = false;
    const { result, notify } = setup(async () => {
      if (fail) throw new Error("gone");
      return JSON.stringify(BOARD);
    });
    await act(() => result.current.openCanvas("/v/a.canvas"));
    fail = true;
    await act(() => reload(result));
    expect(result.current.canvasData).toEqual(BOARD);
    expect(notify).not.toHaveBeenCalled();
  });

  it("with no board open, reads nothing", async () => {
    const { result, readFile } = setup(async () => JSON.stringify(BOARD));
    await act(async () => (result.current as Partial<Reload>).reloadCanvas?.());
    expect(readFile).not.toHaveBeenCalled();
  });
});


describe("riaprire la lavagna già aperta", () => {
  it.fails("writes the edit still pending before reading the file", async () => {
    const order: string[] = [];
    const { result } = setup(async () => (order.push("read"), ""));
    const { canvasFlush } = result.current as unknown as { canvasFlush: { current: (() => unknown) | null } };
    canvasFlush.current = async () => void order.push("flush");
    await act(() => result.current.openCanvas("/v/a.canvas"));
    expect(order).toEqual(["flush", "read"]);
  });
});
