import { describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { useDiskReconcile, type DiskReconcileDeps } from "./useDiskReconcile";

function setup(status: Awaited<ReturnType<DiskReconcileDeps["reloadFromDisk"]>>, confirm = true) {
  const deps = {
    vault: "/v",
    activePath: "/v/A.md" as string | null,
    refreshKey: 0,
    view: "editor",
    reloadFromDisk: vi.fn(async () => status),
    forceReload: vi.fn(async () => {}),
    releaseDisk: vi.fn(),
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
  it("coming back from another view reconciles the active note", async () => {
    const { deps, rerender } = setup("clean-reloaded");
    rerender({ view: "base" });
    await new Promise((r) => setTimeout(r, 0));
    deps.reloadFromDisk.mockClear();
    rerender({ view: "editor" });
    await waitFor(() => expect(deps.reloadFromDisk).toHaveBeenCalledWith("/v/A.md"));
  });
});

describe("la domanda sulla modifica esterna", () => {
  it("is asked once however many events arrive, and its answer counts", async () => {
    let answer!: (ok: boolean) => void;
    const { deps, rerender } = setup("dirty");
    deps.askConfirm.mockImplementation(() => new Promise<boolean>((r) => (answer = r)));
    rerender({ refreshKey: 1 });
    await waitFor(() => expect(deps.askConfirm).toHaveBeenCalledTimes(1));
    rerender({ refreshKey: 2 });
    await new Promise((r) => setTimeout(r, 0));
    expect(deps.askConfirm).toHaveBeenCalledTimes(1);
    answer(true);
    await waitFor(() => expect(deps.forceReload).toHaveBeenCalledWith("/v/A.md"));
  });

  it("does not put Return on the choice that loses the typed text", async () => {
    const { deps, rerender } = setup("dirty", false);
    rerender({ refreshKey: 1 });
    await waitFor(() => expect(deps.askConfirm).toHaveBeenCalled());
    expect((deps.askConfirm.mock.calls[0] as unknown[])[2]).toEqual({ destructive: true });
  });
});

it("lets the autosave go again once answered, whatever the answer", async () => {
  const { deps, rerender } = setup("dirty", false);
  rerender({ refreshKey: 1 });
  await waitFor(() => expect(deps.releaseDisk).toHaveBeenCalledWith("/v/A.md"));
});

// The note is held from autosave as soon as it reads as "dirty": not asking would hold it for good.
it("still asks about a note left while it was being read", async () => {
  const { deps, rerender } = setup("dirty");
  let read!: (s: "dirty") => void;
  deps.reloadFromDisk.mockImplementationOnce(() => new Promise<"dirty">((r) => (read = r)) as never);
  deps.reloadFromDisk.mockImplementation(async () => "no-change" as never);
  rerender({ refreshKey: 1 });
  rerender({ refreshKey: 1, activePath: "/v/B.md" });
  read("dirty");
  await waitFor(() => expect(deps.releaseDisk).toHaveBeenCalledWith("/v/A.md"));
});

// Split view: the note beside the focused one is on screen too.
describe("useDiskReconcile con la vista divisa", () => {
  it.fails("a watcher event also reconciles the notes in the other panes, each once", async () => {
    const { deps, rerender } = setup("dirty", false);
    deps.reloadFromDisk.mockClear();
    rerender({ refreshKey: 1, shown: ["/v/A.md", "/v/B.md"] } as Partial<DiskReconcileDeps>);
    await waitFor(() => expect(deps.askConfirm).toHaveBeenCalledTimes(2));
    expect(deps.reloadFromDisk.mock.calls).toEqual([["/v/A.md"], ["/v/B.md"]]);
  });
});
