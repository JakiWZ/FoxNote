import { useEffect, useRef } from "react";

type ReloadStatus = "no-change" | "clean-reloaded" | "dirty" | "gone" | "absent";

export interface DiskReconcileDeps {
  vault: string | null;
  activePath: string | null;
  /** The split view's notes: on screen beside the active one. */
  shown?: string[];
  refreshKey: number;
  /** The center view: a Base or Kanban writes notes the watcher does not report. */
  view: string;
  reloadFromDisk: (path: string) => Promise<ReloadStatus>;
  forceReload: (path: string) => Promise<void>;
  /** Lets the autosave write the note again, once the question is answered. */
  releaseDisk: (path: string) => void;
  askConfirm: (title: string, message?: string, options?: { destructive?: boolean }) => Promise<boolean>;
}

// Reconcile the notes on screen with disk whenever the watcher reports a vault
// change (external editor, git pull, sync tool, another FoxNote window) and
// when a tab becomes active, since background tabs miss those events, and when
// coming back from another view, which writes notes as the app's own.
// Without this, the in-memory tab would survive until the next autosave and
// then silently overwrite the external change — a real data-loss path.
export function useDiskReconcile(deps: DiskReconcileDeps) {
  const ref = useRef(deps);
  ref.current = deps;
  // Notes with the question open: more events must not stack more of them.
  const asking = useRef(new Set<string>());
  const { vault, activePath, refreshKey, view } = deps;
  const shown = deps.shown?.join("\n") ?? "";
  useEffect(() => {
    if (!vault) return;
    const reconcile = async (path: string) => {
      const { reloadFromDisk, askConfirm, forceReload, releaseDisk } = ref.current;
      const status = await reloadFromDisk(path);
      if (status === "dirty" && !asking.current.has(path)) {
        asking.current.add(path);
        try {
          const ok = await askConfirm(
            `«${path.split("/").pop()!.replace(/\.md$/, "")}» è stata modificata esternamente ` +
              "(git pull, un altro editor, sincronizzazione…). Ricaricarla? Le modifiche locali non salvate andranno perse.",
            undefined,
            { destructive: true }
          );
          // Asked and applied even after a tab switch: the note is held until answered.
          if (ok) await forceReload(path);
        } finally {
          asking.current.delete(path);
          releaseDisk(path);
        }
      }
    };
    for (const path of new Set([activePath, ...(ref.current.shown ?? [])])) {
      if (path) void reconcile(path);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey, activePath, view, shown]);
}
