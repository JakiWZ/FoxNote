import { describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { useFileOps, type FileOpsDeps } from "./useFileOps";

vi.mock("@tauri-apps/plugin-dialog", () => ({ save: vi.fn() }));

function setup() {
  const created = new Set<string>();
  const createFile = vi.fn(async (p: string) => {
    await Promise.resolve();
    if (created.has(p)) throw new Error("exists");
    created.add(p);
  });
  const deps = {
    vault: "/v",
    settings: { dailyFolder: "", templateFolder: "" },
    resolveNotePath: () => undefined,
    activePath: null,
    createFile,
    writeFile: vi.fn(async () => {}),
    refreshTree: vi.fn(async () => {}),
    notify: vi.fn(),
    openFile: vi.fn(),
  } as unknown as FileOpsDeps;
  const { result } = renderHook(() => useFileOps(deps));
  return { ops: result.current, deps, createFile };
}

describe("openDay", () => {
  it("a double trigger creates the daily note once and shows no error", async () => {
    const { ops, deps, createFile } = setup();
    await Promise.all([ops.openDay("2026-12-01"), ops.openDay("2026-12-01")]);
    expect(createFile).toHaveBeenCalledTimes(1);
    expect(deps.notify).not.toHaveBeenCalled();
    expect(deps.openFile).toHaveBeenCalledWith("/v/2026-12-01.md");
  });
});
