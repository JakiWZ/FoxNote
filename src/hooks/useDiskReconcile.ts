import { useEffect, useRef } from "react";

type ReloadStatus = "no-change" | "clean-reloaded" | "dirty" | "gone" | "absent";

export interface DiskReconcileDeps {
  vault: string | null;
  activePath: string | null;
  refreshKey: number;
  /** The center view: a Base or Kanban writes notes the watcher does not report. */
  view: string;
  reloadFromDisk: (path: string) => Promise<ReloadStatus>;
  forceReload: (path: string) => Promise<void>;
  askConfirm: (title: string, message?: string, options?: { destructive?: boolean }) => Promise<boolean>;
}

// Reconcile the active note with disk whenever the watcher reports a vault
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
  useEffect(() => {
    if (!vault || !activePath) return;
    let cancelled = false;
    (async () => {
      const { reloadFromDisk, askConfirm, forceReload } = ref.current;
      const status = await reloadFromDisk(activePath);
      if (cancelled) return;
      if (status === "dirty" && !asking.current.has(activePath)) {
        asking.current.add(activePath);
        const ok = await askConfirm(
          "La nota attiva è stata modificata esternamente (git pull, un altro editor, " +
            "sincronizzazione…). Ricaricarla? Le modifiche locali non salvate andranno perse.",
          undefined,
          { destructive: true }
        );
        asking.current.delete(activePath);
        // Not `cancelled`: the answer is about this note even if the effect ran again.
        if (ok) await forceReload(activePath);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey, activePath, view]);
}
