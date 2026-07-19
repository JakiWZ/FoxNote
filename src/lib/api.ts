// Thin typed wrappers around the Rust commands defined in src-tauri.
import { invoke } from "@tauri-apps/api/core";

export interface FileNode {
  name: string;
  path: string;
  is_dir: boolean;
  children: FileNode[];
}

export interface SearchHit {
  path: string;
  name: string;
  line: number;
  text: string;
}

export const listDir = (path: string) => invoke<FileNode[]>("list_dir", { path });
export const readFile = (path: string) => invoke<string>("read_file", { path });
export const writeFile = (path: string, content: string) =>
  invoke<void>("write_file", { path, content });
export const createFile = (path: string) => invoke<void>("create_file", { path });
export const createFolder = (path: string) => invoke<void>("create_folder", { path });
export const renamePath = (from: string, to: string) =>
  invoke<void>("rename_path", { from, to });
export const renameNote = (root: string, from: string, newName: string) =>
  invoke<string>("rename_note", { root, from, newName });
export const renameFile = (root: string, from: string, newName: string) =>
  invoke<string>("rename_file", { root, from, newName });
export const movePath = (root: string, from: string, toDir: string) =>
  invoke<string>("move_path", { root, from, toDir });

export interface TrashEntry {
  name: string;
  is_dir: boolean;
}
export const listTrash = (root: string) => invoke<TrashEntry[]>("list_trash", { root });
export const restoreTrash = (root: string, name: string) =>
  invoke<void>("restore_trash", { root, name });
export const deleteTrashItem = (root: string, name: string) =>
  invoke<void>("delete_trash_item", { root, name });
export const emptyTrash = (root: string) => invoke<void>("empty_trash", { root });
export const unlinkedMentions = (root: string, name: string, exclude: string) =>
  invoke<SearchHit[]>("unlinked_mentions", { root, name, exclude });
export const deletePath = (root: string, path: string) =>
  invoke<void>("delete_path", { root, path });
export const watchVault = (path: string) => invoke<void>("watch_vault", { path });
export const searchVault = (root: string, query: string) =>
  invoke<SearchHit[]>("search_vault", { root, query });
export const listMarkdownFiles = (root: string) =>
  invoke<[string, string][]>("list_markdown_files", { root });
export const collectTags = (root: string) =>
  invoke<[string, number][]>("collect_tags", { root });

// Terminal
export const terminalCreate = (id: string, cols: number, rows: number, cwd?: string) =>
  invoke<void>("terminal_create", { id, cols, rows, cwd });
export const terminalWrite = (id: string, data: string) =>
  invoke<void>("terminal_write", { id, data });
export const terminalResize = (id: string, cols: number, rows: number) =>
  invoke<void>("terminal_resize", { id, cols, rows });
export const terminalClose = (id: string) => invoke<void>("terminal_close", { id });
