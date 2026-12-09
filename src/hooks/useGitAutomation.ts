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

  // Cheap non-cryptographic hash (djb2) so the idle-timer fingerprint below
  // changes on every keystroke, not just ones that change the text length —
  // a length-only fingerprint misses in-place edits (character substitution,
  // find/replace of equal-length text), letting the timer fire mid-edit.
  const hashContent = (s: string) => {
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return h;
  };

  // Commit once the document has been left alone for a while.
  // Bug fix: previously the timer depended only on the *count* of dirty tabs,
  // so once a note was dirty, further edits to it did not change the count and
  // the timer was not rearmed — firing mid-edit. We now key the effect on a
  // fingerprint of the dirty content (paths + a content hash), which changes
  // on every keystroke and reliably resets the idle window.
  const dirtyFingerprint = tabs
    .filter((t) => t.dirty)
    .map((t) => `${t.path}:${hashContent(t.content)}`)
    .join("|");
  useEffect(() => {
    if (!vault || !settings.gitCommitOnIdle) return;
    const id = window.setTimeout(
      () => void autoCommit(),
      settings.gitIdleSeconds * 1000
    );
    return () => window.clearTimeout(id);
  }, [vault, settings.gitCommitOnIdle, settings.gitIdleSeconds, dirtyFingerprint, autoCommit]);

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
