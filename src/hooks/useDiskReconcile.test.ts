import { describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { useDiskReconcile, type DiskReconcileDeps } from "./useDiskReconcile";

function setup(status: Awaited<ReturnType<DiskReconcileDeps["reloadFromDisk"]>>, confirm = true) {
  const deps = {
    vault: "/v",
    activePath: "/v/A.md" as string | null,
    refreshKey: 0,
    reloadFromDisk: vi.fn(async () => status),
    forceReload: vi.fn(async () => {}),
    askConfirm: vi.fn(async () => confirm),
  };
  const hook = renderHook<void, DiskReconcileDeps>((d) => useDiskReconcile(d), { initialProps: deps });
  return { deps, rerender: (p: Partial<DiskReconcileDeps>) => hook.rerender({ ...deps, ...p }) };
}

describe("useDiskReconcile", () => {
  it("a watcher event reloads the active note", async () => {
    const { deps, rerender } = setup("clean-reloaded");
    rerender({ refreshKey: 1 });
    await waitFor(() => expect(deps.reloadFromDisk).toHaveBeenLastCalledWith("/v/A.md"));
    expect(deps.askConfirm).not.toHaveBeenCalled();
  });

  it("unsaved edits against a changed disk ask before reloading", async () => {
    const { deps, rerender } = setup("dirty");
    rerender({ refreshKey: 1 });
    await waitFor(() => expect(deps.forceReload).toHaveBeenCalledWith("/v/A.md"));
  });

  it("declining keeps the unsaved edits", async () => {
    const { deps, rerender } = setup("dirty", false);
    rerender({ refreshKey: 1 });
    await waitFor(() => expect(deps.askConfirm).toHaveBeenCalled());
    expect(deps.forceReload).not.toHaveBeenCalled();
  });

  it("no vault or no active note: nothing to read", async () => {
    const { deps, rerender } = setup("no-change");
    deps.reloadFromDisk.mockClear();
    rerender({ activePath: null, refreshKey: 1 });
    rerender({ vault: null, refreshKey: 2 });
    await new Promise((r) => setTimeout(r, 0));
    expect(deps.reloadFromDisk).not.toHaveBeenCalled();
  });

  // A tab left in the background misses watcher events (e.g. its links were
  // rewritten by a rename): switching to it must read the disk again.
  it("switching tab reconciles the newly active note", async () => {
    const { deps, rerender } = setup("clean-reloaded");
    rerender({ activePath: "/v/B.md" });
    await waitFor(() => expect(deps.reloadFromDisk).toHaveBeenCalledWith("/v/B.md"));
  });

  // A Base or Kanban writes the note through the backend, and the watcher skips
  // the app's own writes: coming back to the editor must read the disk again,
  // or the next autosave writes the old properties back.
  it.fails("coming back from another view reconciles the active note", async () => {
    const { deps, rerender } = setup("clean-reloaded");
    const withView = (view: string) => ({ view }) as unknown as Partial<DiskReconcileDeps>;
    rerender(withView("base"));
    await new Promise((r) => setTimeout(r, 0));
    deps.reloadFromDisk.mockClear();
    rerender(withView("editor"));
    await waitFor(() => expect(deps.reloadFromDisk).toHaveBeenCalledWith("/v/A.md"));
  });
});
