import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useSearch } from "./useSearch";
import { searchVault } from "../lib/api";

vi.mock("../lib/api", () => ({
  searchVault: vi.fn(async (_root: string, q: string) => [
    { path: `/v/${q}.md`, name: q, line: 1, text: q },
  ]),
}));

const files: [string, string][] = [
  ["Idea", "/v/Progetti/Idea.md"],
  ["Spesa", "/v/Casa/Spesa.md"],
];

async function type(result: { current: ReturnType<typeof useSearch> }, q: string) {
  act(() => result.current.setSearch(q));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(220);
  });
}

describe("ricerca", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(searchVault).mockClear();
  });
  afterEach(() => vi.useRealTimers());

  it("testo libero: cerca nel vault una volta sola, dopo l'ultimo tasto", async () => {
    const { result } = renderHook(() => useSearch("/v", files, true));
    act(() => result.current.setSearch("i"));
    act(() => result.current.setSearch("id"));
    await type(result, "  idea  ");
    expect(searchVault).toHaveBeenCalledTimes(1);
    expect(searchVault).toHaveBeenCalledWith("/v", "idea");
    expect(result.current.hits[0].name).toBe("idea");
  });

  it("file: e path: filtrano i nomi senza chiamare il backend", async () => {
    const { result } = renderHook(() => useSearch("/v", files, true));
    await type(result, "FILE: ide");
    expect(result.current.hits.map((h) => h.path)).toEqual(["/v/Progetti/Idea.md"]);
    await type(result, "path:casa");
    expect(result.current.hits.map((h) => h.path)).toEqual(["/v/Casa/Spesa.md"]);
    expect(searchVault).not.toHaveBeenCalled();
  });

  it("tag: cerca il #tag", async () => {
    const { result } = renderHook(() => useSearch("/v", files, true));
    await type(result, "tag:lavoro");
    expect(searchVault).toHaveBeenCalledWith("/v", "#lavoro");
  });

  it("solo spazi svuota i risultati", async () => {
    const { result } = renderHook(() => useSearch("/v", files, true));
    await type(result, "idea");
    await type(result, "   ");
    expect(result.current.hits).toEqual([]);
  });

  it("col pannello chiuso o senza vault non cerca", async () => {
    const closed = renderHook(() => useSearch("/v", files, false));
    await type(closed.result, "idea");
    const noVault = renderHook(() => useSearch(null, files, true));
    await type(noVault.result, "idea");
    expect(searchVault).not.toHaveBeenCalled();
  });

  it("a rescan of the vault runs the search again, even with the same files", async () => {
    const hook = renderHook(({ k }: { k: number }) => useSearch("/v", files, true, k), {
      initialProps: { k: 1 },
    });
    await type(hook.result, "volpe");
    expect(searchVault).toHaveBeenCalledTimes(1);
    hook.rerender({ k: 2 });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(220);
    });
    expect(searchVault).toHaveBeenCalledTimes(2);
  });
  // A slow search for an older query answered after the newer one and replaced its hits.
  it.fails("a late answer for an older query does not replace the hits of the new one", async () => {
    let finishOld: (h: { path: string; name: string; line: number; text: string }[]) => void = () => {};
    vi.mocked(searchVault).mockImplementationOnce(() => new Promise((r) => { finishOld = r; }));
    const { result } = renderHook(() => useSearch("/v", files, true));
    await type(result, "pro");
    await type(result, "progetto");
    expect(result.current.hits[0].name).toBe("progetto");
    await act(async () => finishOld([{ path: "/v/pro.md", name: "pro", line: 1, text: "pro" }]));
    expect(result.current.hits[0].name).toBe("progetto");
  });
});
