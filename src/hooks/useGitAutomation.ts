// Git automation: optional auto-commit (periodic or on idle), pull at
// startup. Every action here is opt-in because they all write history and,
// with push enabled, send notes to a remote.
import { useCallback, useEffect, useRef } from "react";
import {
  gitCommit,
  gitIsRepo,
  gitPull,
  gitPush,
  gitStage,
  gitStatus,
} from "../lib/api";
import { isConflict } from "../lib/gitGraph";
import type { Settings } from "../lib/settings";

export interface TabLike {
  path: string;
  dirty: boolean;
  content: string;
}

export function useGitAutomation(
  vault: string | null,
  settings: Settings,
  tabs: TabLike[],
  notify: (msg: string) => void,
  /** Bumped after an automated commit so panels can refresh. */
  onGitChanged: () => void
) {
  // Callers pass fresh callbacks on every render: read them from a ref, or the
  // timers below restart on each keystroke and the periodic commit never fires.
  const callbacks = useRef({ notify, onGitChanged });
  callbacks.current = { notify, onGitChanged };

  const autoCommit = useCallback(async () => {
    if (!vault) return;
    const { notify, onGitChanged } = callbacks.current;
    try {
      if (!(await gitIsRepo(vault))) return;
      const changed = await gitStatus(vault);
      if (changed.length === 0) return; // never create empty commits
      const conflict = changed.find(isConflict);
      if (conflict) {
        // Adding it would mark it solved and commit git's <<<<<<< markers.
        notify(`Commit automatico in pausa: c'è un conflitto da risolvere in ${conflict.path}`);
        return;
      }
      // Git refuses to add a deletion that is already staged.
      await gitStage(vault, changed.filter((f) => f.unstaged !== " ").map((f) => f.path));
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
  }, [vault, settings.gitCommitMessage, settings.gitPushAfterCommit]);

  // Periodic commit.
  useEffect(() => {
    const mins = settings.gitAutoCommitMinutes;
    if (!vault || mins <= 0) return;
    const id = window.setInterval(() => void autoCommit(), mins * 60_000);
    return () => window.clearInterval(id);
  }, [vault, settings.gitAutoCommitMinutes, autoCommit]);

  // Commit once the notes have been left alone for a while. Every edit
  // replaces the `tabs` array, so it restarts the wait; hashing every dirty
  // note on each render (as before) cost a full pass over the text per key.
  useEffect(() => {
    if (!vault || !settings.gitCommitOnIdle) return;
    const id = window.setTimeout(
      () => void autoCommit(),
      settings.gitIdleSeconds * 1000
    );
    return () => window.clearTimeout(id);
  }, [vault, settings.gitCommitOnIdle, settings.gitIdleSeconds, tabs, autoCommit]);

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
