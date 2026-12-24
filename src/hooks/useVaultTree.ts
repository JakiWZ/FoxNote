// Vault tree: keeps the file tree, the list of markdown files, the list of
// encrypted paths, and a watch on disk for external edits. Centralising the
// "what's in this vault" state is what lets later hooks avoid re-reading it.
import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { scanVault, watchVault, type FileNode } from "../lib/api";

function sameTree(a: FileNode[], b: FileNode[]): boolean {
  return (
    a.length === b.length &&
    a.every((x, i) => {
      const y = b[i];
      return x.path === y.path && x.name === y.name && x.is_dir === y.is_dir && sameTree(x.children, y.children);
    })
  );
}

function sameNotes(a: [string, string][], b: [string, string][]): boolean {
  return a.length === b.length && a.every(([n, p], i) => n === b[i][0] && p === b[i][1]);
}

export function useVaultTree(vault: string | null) {
  const [tree, setTree] = useState<FileNode[]>([]);
  const [mdFiles, setMdFiles] = useState<[string, string][]>([]);
  const [encrypted, setEncrypted] = useState<Set<string>>(new Set());
  /** Bumped every time the tree is re-read; hooks depending on disk state
   *  use this in their dependency array instead of polling. */
  const [refreshKey, setRefreshKey] = useState(0);
  const watchTimer = useRef<number | undefined>(undefined);

  // Scans run side by side: one that ends after a newer one brings an old list.
  const started = useRef(0);
  const shown = useRef(0);

  const refresh = useCallback(async (root: string) => {
    const turn = ++started.current;
    const scan = await scanVault(root);
    if (turn < shown.current) return;
    shown.current = turn;
    // Most watcher events edit a note's text, not the file list: keeping the
    // old objects then spares every index built on them (names, links, tree).
    setTree((t) => (sameTree(t, scan.tree) ? t : scan.tree));
    setMdFiles((n) => (sameNotes(n, scan.notes) ? n : scan.notes));
    setEncrypted((e) =>
      e.size === scan.encrypted.length && scan.encrypted.every((p) => e.has(p))
        ? e
        : new Set(scan.encrypted)
    );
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
    // Not restarted by later events: a writer that never stops would put the
    // scan off forever. The scan reads the disk after all the events it absorbs.
    listen("vault_changed", () => {
      watchTimer.current ??= window.setTimeout(() => {
        watchTimer.current = undefined;
        refresh(vault);
      }, 400);
    }).then((u) => (unlisten = u));
    return () => {
      unlisten?.();
      clearTimeout(watchTimer.current);
      watchTimer.current = undefined;
    };
  }, [vault, refresh]);

  return { tree, mdFiles, encrypted, refreshKey, refresh, setEncrypted };
}
