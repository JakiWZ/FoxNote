import { describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { useVaultTree } from "./useVaultTree";
import { scanVault, type FileNode } from "../lib/api";
import { listen } from "@tauri-apps/api/event";

vi.mock("../lib/api", () => ({
  scanVault: vi.fn(),
  watchVault: vi.fn(async () => {}),
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

const node = (path: string, children: FileNode[] = []): FileNode => ({
  name: path.split("/").pop()!,
  path,
  is_dir: children.length > 0,
  children,
});
const scan = (extra: string[] = []) => ({
  tree: [node("/v/Cartella", [node("/v/Cartella/A.md")]), node("/v/B.md"), ...extra.map((p) => node(p))],
  notes: [["A", "/v/Cartella/A.md"], ["B", "/v/B.md"], ...extra.map((p) => [p.slice(3, -3), p])] as [string, string][],
  encrypted: [] as string[],
});

async function setup() {
  vi.mocked(scanVault).mockResolvedValue(scan());
  const hook = renderHook(() => useVaultTree("/v"));
  await waitFor(() => expect(hook.result.current.refreshKey).toBe(1));
  return hook;
}

describe("useVaultTree — nuova scansione", () => {
  it("an unchanged vault keeps the same tree, notes and encrypted set", async () => {
    const { result } = await setup();
    const before = result.current;
    vi.mocked(scanVault).mockResolvedValue(scan());
    await act(() => result.current.refresh("/v"));
    expect(result.current.refreshKey).toBe(2);
    expect(result.current.tree).toBe(before.tree);
    expect(result.current.mdFiles).toBe(before.mdFiles);
    expect(result.current.encrypted).toBe(before.encrypted);
  });

  it("a new note replaces tree and notes", async () => {
    const { result } = await setup();
    const before = result.current;
    vi.mocked(scanVault).mockResolvedValue(scan(["/v/C.md"]));
    await act(() => result.current.refresh("/v"));
    expect(result.current.tree).not.toBe(before.tree);
    expect(result.current.mdFiles).toHaveLength(3);
  });

  it("a renamed file deep in a folder replaces the tree", async () => {
    const { result } = await setup();
    const before = result.current;
    const s = scan();
    s.tree[0].children[0] = node("/v/Cartella/A2.md");
    vi.mocked(scanVault).mockResolvedValue(s);
    await act(() => result.current.refresh("/v"));
    expect(result.current.tree).not.toBe(before.tree);
    expect(result.current.tree[0].children[0].name).toBe("A2.md");
  });

  it("a scan that ends after a newer one is dropped", async () => {
    const { result } = await setup();
    let endOld = (_: ReturnType<typeof scan>) => {};
    vi.mocked(scanVault).mockReturnValueOnce(new Promise((r) => (endOld = r)));
    vi.mocked(scanVault).mockResolvedValueOnce(scan(["/v/C.md"]));
    const old = result.current.refresh("/v");
    await act(() => result.current.refresh("/v"));
    await act(async () => {
      endOld(scan());
      await old;
    });
    expect(result.current.mdFiles).toHaveLength(3);
  });

  it("a newly encrypted note replaces the encrypted set", async () => {
    const { result } = await setup();
    vi.mocked(scanVault).mockResolvedValue({ ...scan(), encrypted: ["/v/B.md"] });
    await act(() => result.current.refresh("/v"));
    expect(result.current.encrypted.has("/v/B.md")).toBe(true);
  });
});

describe("useVaultTree — eventi dal watcher", () => {
  it.fails("a change is read even while events never stop", async () => {
    let changed = () => {};
    vi.mocked(listen).mockImplementationOnce(async (_, handler) => {
      changed = () => handler({ event: "vault_changed", id: 0, payload: null });
      return () => {};
    });
    const { result } = await setup();
    vi.useFakeTimers();
    try {
      for (let i = 0; i < 8; i++) {
        changed();
        await act(() => vi.advanceTimersByTimeAsync(350));
      }
      expect(result.current.refreshKey).toBeGreaterThan(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
