import { useEffect, useRef } from "react";

type ReloadStatus = "no-change" | "clean-reloaded" | "dirty" | "gone" | "absent";

export interface DiskReconcileDeps {
  vault: string | null;
  activePath: string | null;
  refreshKey: number;
  reloadFromDisk: (path: string) => Promise<ReloadStatus>;
  forceReload: (path: string) => Promise<void>;
  askConfirm: (message: string) => Promise<boolean>;
}

// Reconcile the active note with disk whenever the watcher reports a vault
// change (external editor, git pull, sync tool, another FoxNote window) and
// when a tab becomes active, since background tabs miss those events.
// Without this, the in-memory tab would survive until the next autosave and
// then silently overwrite the external change — a real data-loss path.
export function useDiskReconcile(deps: DiskReconcileDeps) {
  const ref = useRef(deps);
  ref.current = deps;
  const { vault, activePath, refreshKey } = deps;
  useEffect(() => {
    if (!vault || !activePath) return;
    let cancelled = false;
    (async () => {
      const { reloadFromDisk, askConfirm, forceReload } = ref.current;
      const status = await reloadFromDisk(activePath);
      if (cancelled) return;
      if (status === "dirty") {
        const ok = await askConfirm(
          "La nota attiva è stata modificata esternamente (git pull, un altro editor, " +
            "sincronizzazione…). Ricaricarla? Le modifiche locali non salvate andranno perse."
        );
        if (!cancelled && ok) await forceReload(activePath);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey, activePath]);
}
