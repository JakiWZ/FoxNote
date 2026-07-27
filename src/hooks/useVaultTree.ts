// Vault tree: keeps the file tree, the list of markdown files, the list of
// encrypted paths, and a watch on disk for external edits. Centralising the
// "what's in this vault" state is what lets later hooks avoid re-reading it.
import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  listDir,
  listEncryptedNotes,
  listMarkdownFiles,
  watchVault,
  type FileNode,
} from "../lib/api";

export function useVaultTree(vault: string | null) {
  const [tree, setTree] = useState<FileNode[]>([]);
  const [mdFiles, setMdFiles] = useState<[string, string][]>([]);
  const [encrypted, setEncrypted] = useState<Set<string>>(new Set());
  /** Bumped every time the tree is re-read; hooks depending on disk state
   *  use this in their dependency array instead of polling. */
  const [refreshKey, setRefreshKey] = useState(0);
  const watchTimer = useRef<number | undefined>(undefined);

  const refresh = useCallback(async (root: string) => {
    setTree(await listDir(root));
    setMdFiles(await listMarkdownFiles(root));
    setEncrypted(new Set(await listEncryptedNotes(root).catch(() => [])));
    setRefreshKey((k) => k + 1);
  }, []);

  useEffect(() => {
    if (!vault) return;
    refresh(vault);
  }, [vault, refresh]);

  // Watch the vault on disk and refresh the tree (debounced) on external edits.
  useEffect(() => {
    if (!vault) return;
    watchVault(vault).catch(() => {});
    let unlisten: (() => void) | undefined;
    listen("vault_changed", () => {
      clearTimeout(watchTimer.current);
      watchTimer.current = window.setTimeout(() => refresh(vault), 400);
    }).then((u) => (unlisten = u));
    return () => {
      unlisten?.();
      clearTimeout(watchTimer.current);
    };
  }, [vault, refresh]);

  return { tree, mdFiles, encrypted, refreshKey, refresh, setEncrypted };
}
