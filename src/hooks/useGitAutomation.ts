// Git automation: optional auto-commit (periodic or on idle), pull at
// startup. Every action here is opt-in because they all write history and,
// with push enabled, send notes to a remote.
import { useCallback, useEffect } from "react";
import {
  gitCommit,
  gitIsRepo,
  gitPull,
  gitPush,
  gitStage,
  gitStatus,
} from "../lib/api";
import type { Settings } from "../lib/settings";

export interface TabLike {
  path: string;
  dirty: boolean;
}

export function useGitAutomation(
  vault: string | null,
  settings: Settings,
  tabs: TabLike[],
  notify: (msg: string) => void,
  /** Bumped after an automated commit so panels can refresh. */
  onGitChanged: () => void
) {
  const autoCommit = useCallback(async () => {
    if (!vault) return;
    try {
      if (!(await gitIsRepo(vault))) return;
      const changed = await gitStatus(vault);
      if (changed.length === 0) return; // never create empty commits
      await gitStage(vault, changed.map((f) => f.path));
      const msg = settings.gitCommitMessage.replace(
        "{date}",
        new Date().toLocaleString()
      );
      await gitCommit(vault, msg);
      if (settings.gitPushAfterCommit) await gitPush(vault);
      onGitChanged();
      notify(
        settings.gitPushAfterCommit
          ? `Commit automatico e push (${changed.length} file)`
          : `Commit automatico (${changed.length} file)`
      );
    } catch (e) {
      notify(`Git: ${String(e)}`);
    }
  }, [vault, settings.gitCommitMessage, settings.gitPushAfterCommit, notify, onGitChanged]);

  // Periodic commit.
  useEffect(() => {
    const mins = settings.gitAutoCommitMinutes;
    if (!vault || mins <= 0) return;
    const id = window.setInterval(() => void autoCommit(), mins * 60_000);
    return () => window.clearInterval(id);
  }, [vault, settings.gitAutoCommitMinutes, autoCommit]);

  // Commit once the document has been left alone for a while.
  const dirtyCount = tabs.filter((t) => t.dirty).length;
  useEffect(() => {
    if (!vault || !settings.gitCommitOnIdle) return;
    const id = window.setTimeout(
      () => void autoCommit(),
      settings.gitIdleSeconds * 1000
    );
    return () => window.clearTimeout(id);
    // Restarted by any edit, so it only fires once editing has stopped.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vault, settings.gitCommitOnIdle, settings.gitIdleSeconds, dirtyCount, autoCommit]);

  // Pull once when a vault is opened.
  useEffect(() => {
    if (!vault || !settings.gitPullOnStartup) return;
    let cancelled = false;
    (async () => {
      try {
        if (!(await gitIsRepo(vault))) return;
        await gitPull(vault);
        if (!cancelled) {
          notify("Pull eseguito all'avvio");
          onGitChanged();
        }
      } catch (e) {
        if (!cancelled) notify(`Git pull: ${String(e)}`);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vault]);

  return { autoCommit };
}
