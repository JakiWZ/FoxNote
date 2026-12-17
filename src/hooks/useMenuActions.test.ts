import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useMenuActions, type MenuNode, type MenuOpsDeps } from "./useMenuActions";

const order: string[] = [];

vi.mock("../lib/api", () => ({
  deletePath: vi.fn(async () => {
    order.push("delete");
  }),
  cryptoNoteEncrypted: vi.fn(async () => false),
  cryptoCountNotes: vi.fn(async () => [2, 0]),
  cryptoEncryptFolder: vi.fn(async () => {
    throw "1 note convertite, 1 restano in chiaro";
  }),
  cryptoEncryptNote: vi.fn(async () => {
    order.push("encrypt");
  }),
  renameFile: vi.fn(async (_root: string, from: string, name: string) => ({
    path: `${from.slice(0, from.lastIndexOf("/"))}/${name}`,
    unresolved_links: [],
    skipped_locked_notes: 0,
  })),
  renameNote: vi.fn(async (_root: string, from: string, name: string) => ({
    path: `${from.slice(0, from.lastIndexOf("/"))}/${name}.md`,
    unresolved_links: [],
    skipped_locked_notes: 0,
  })),
}));

function setup(node: MenuNode, answer: string, confirm = true) {
  const deps = {
    vault: "/v",
    refreshTree: vi.fn(async () => {}),
    notify: vi.fn(),
    askInput: vi.fn(async () => answer),
    askConfirm: vi.fn(async () => confirm),
    saveTab: vi.fn(async () => {
      order.push("save");
    }),
    closeTab: vi.fn(),
    saveUnder: vi.fn(async (_path: string) => (order.push("save"), 0)),
    isRecovered: vi.fn(() => false),
    followPath: vi.fn(),
    openFile: vi.fn(),
    openToRight: vi.fn(),
    createFile: vi.fn(async () => {}),
    createFolder: vi.fn(async () => {}),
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
  it("renaming a folder keeps it where it is and moves its open notes", async () => {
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

  // An open board follows its file: otherwise its autosave writes the old path back.
  it("a renamed board or file is followed, like a note", async () => {
    const { deps, run } = setup({ name: "Mappa.canvas", path: "/v/Mappa.canvas", is_dir: false }, "Piano.canvas");
    await run("rename");
    expect(deps.followPath).toHaveBeenCalledWith("/v/Mappa.canvas", "/v/Piano.canvas");
  });

  // Only ".md" is an extension here: "3.5" or "Dr. Rossi" are part of the name.
  // The converted notes must show as encrypted, or their tabs keep writing plain drafts.
  it("a folder encrypted only in part still refreshes the tree", async () => {
    const { deps, run } = setup({ name: "a", path: "/v/a", is_dir: true }, "");
    await run("crypt");
    expect(deps.notify).toHaveBeenCalledWith("1 note convertite, 1 restano in chiaro");
    expect(deps.refreshTree).toHaveBeenCalled();
  });

  it("a new note keeps a dot in its name", async () => {
    const { deps, run } = setup({ name: "v", path: "/v", is_dir: true }, "Verbale 3.5");
    await run("new-note");
    expect(deps.openFile).toHaveBeenCalledWith("/v/Verbale 3.5.md");
  });

  it("a new note typed with .md, in any case, gets it once", async () => {
    const { deps, run } = setup({ name: "v", path: "/v", is_dir: true }, " Idea.MD ");
    await run("new-note");
    expect(deps.openFile).toHaveBeenCalledWith("/v/Idea.md");
  });

  it("creates a note at the top of the vault", async () => {
    const { deps, run } = setup({ name: "v", path: "/v", is_dir: true }, "Idea");
    await run("new-note");
    expect(deps.createFile).toHaveBeenCalledWith("/v/Idea.md");
  });

  it("never deletes or renames the vault itself", async () => {
    const { deps, run } = setup({ name: "v", path: "/v", is_dir: true }, "Altro");
    await run("delete");
    await run("rename");
    expect(deps.askConfirm).not.toHaveBeenCalled();
    expect(deps.renamePath).not.toHaveBeenCalled();
  });

  it("a deleted folder closes its open notes", async () => {
    const { deps, run } = setup({ name: "Progetti", path: "/v/Progetti", is_dir: true }, "");
    await run("delete");
    expect(deps.followPath).toHaveBeenCalledWith("/v/Progetti", null);
  });

  it("cancelling encryption leaves the note open", async () => {
    const { deps, run } = setup({ name: "Idea.md", path: "/v/Idea.md", is_dir: false }, "", false);
    await run("crypt");
    expect(deps.closeTab).not.toHaveBeenCalled();
  });

  it("unsaved edits are saved before the note is encrypted", async () => {
    order.length = 0;
    const { deps, run } = setup({ name: "Idea.md", path: "/v/Idea.md", is_dir: false }, "");
    await run("crypt");
    expect(order).toEqual(["save", "encrypt"]);
    expect(deps.closeTab).toHaveBeenCalledWith("/v/Idea.md");
  });

  it("opens a note in a new tab or to the right", async () => {
    const { deps, run } = setup({ name: "P1.md", path: "/v/P1.md", is_dir: false }, "");
    await run("open-tab");
    expect(deps.openFile).toHaveBeenCalledWith("/v/P1.md");
    const second = setup({ name: "P1.md", path: "/v/P1.md", is_dir: false }, "");
    await second.run("open-right");
    expect(second.deps.openToRight).toHaveBeenCalledWith("/v/P1.md");
    expect(second.deps.openFile).not.toHaveBeenCalled();
  });
});

describe("cifra / togli cifratura", () => {
  const note = { name: "N.md", path: "/v/N.md", is_dir: false };
  beforeEach(() => void (order.length = 0));

  // Saving would write the recovered text, holes and all, over the only full copy.
  it("leaves an open recovered note alone and says why", async () => {
    const { deps, run } = setup(note, "");
    deps.isRecovered.mockReturnValue(true);
    await run("crypt");
    expect(order).toEqual([]);
    expect(deps.notify).toHaveBeenCalledWith(expect.stringContaining("recuperata"));
  });

  it("does not convert the old text when saving the new one failed", async () => {
    const { deps, run } = setup(note, "");
    deps.saveTab.mockResolvedValueOnce(false as never);
    await run("crypt");
    expect(order).toEqual([]);
    expect(deps.closeTab).not.toHaveBeenCalled();
  });
});

describe("sposta nel cestino", () => {
  const folder = { name: "D", path: "/v/D", is_dir: true };
  beforeEach(() => void (order.length = 0));

  it("writes the unsaved text first, so the trashed copy has it", async () => {
    const { deps, run } = setup(folder, "");
    await run("delete");
    expect(deps.saveUnder).toHaveBeenCalledWith("/v/D");
    expect(order).toEqual(["save", "delete"]);
  });

  it("asks again when that text cannot be saved, and stays on no", async () => {
    const { deps, run } = setup(folder, "");
    deps.saveUnder.mockResolvedValue(1);
    deps.askConfirm.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    await run("delete");
    expect(order).toEqual([]);
    expect(deps.followPath).not.toHaveBeenCalled();
  });
});

describe("rinomina con testo non salvato", () => {
  // The backend rewrites links on disk: a later autosave would put the old ones back.
  it.fails("writes every open note before the links are rewritten", async () => {
    order.length = 0;
    const { deps, run } = setup({ name: "N.md", path: "/v/N.md", is_dir: false }, "Nuovo");
    await run("rename");
    expect(deps.saveUnder).toHaveBeenCalledWith("/v");
    expect(order[0]).toBe("save");
  });
});
