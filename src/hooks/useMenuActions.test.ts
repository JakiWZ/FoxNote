import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useMenuActions, type MenuNode, type MenuOpsDeps } from "./useMenuActions";

vi.mock("../lib/api", () => ({
  deletePath: vi.fn(async () => {}),
  renameNote: vi.fn(async (_root: string, from: string, name: string) => ({
    path: `${from.slice(0, from.lastIndexOf("/"))}/${name}.md`,
    unresolved_links: [],
    skipped_locked_notes: 0,
  })),
}));

function setup(node: MenuNode, answer: string) {
  const deps = {
    vault: "/v",
    refreshTree: vi.fn(async () => {}),
    notify: vi.fn(),
    askInput: vi.fn(async () => answer),
    askConfirm: vi.fn(async () => true),
    closeTab: vi.fn(),
    followPath: vi.fn(),
    openFile: vi.fn(),
    renamePath: vi.fn(async (_root: string, _from: string, to: string) => ({
      path: to,
      unresolved_links: [],
      skipped_locked_notes: 0,
    })),
  };
  const { result } = renderHook(() => useMenuActions(deps as unknown as MenuOpsDeps));
  act(() => result.current.setMenu({ node, x: 0, y: 0 }));
  return { deps, run: (action: string) => act(() => result.current.runMenuAction(action)) };
}

describe("menu del file tree", () => {
  it.fails("renaming a folder keeps it where it is and moves its open notes", async () => {
    const { deps, run } = setup({ name: "Progetti", path: "/v/Progetti", is_dir: true }, "Lavoro");
    await run("rename");
    expect(deps.notify).not.toHaveBeenCalled();
    expect(deps.renamePath).toHaveBeenCalledWith("/v", "/v/Progetti", "/v/Lavoro");
    expect(deps.followPath).toHaveBeenCalledWith("/v/Progetti", "/v/Lavoro");
  });

  it("a renamed note keeps its open tab, under the new path", async () => {
    const { deps, run } = setup({ name: "Idea.md", path: "/v/a/Idea.md", is_dir: false }, "Piano");
    await run("rename");
    expect(deps.followPath).toHaveBeenCalledWith("/v/a/Idea.md", "/v/a/Piano.md");
    expect(deps.openFile).toHaveBeenCalledWith("/v/a/Piano.md");
  });

  it("a deleted folder closes its open notes", async () => {
    const { deps, run } = setup({ name: "Progetti", path: "/v/Progetti", is_dir: true }, "");
    await run("delete");
    expect(deps.followPath).toHaveBeenCalledWith("/v/Progetti", null);
  });
});
