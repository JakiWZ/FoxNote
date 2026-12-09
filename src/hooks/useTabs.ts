// Tabs: the open notes, their dirty/crash-draft state, autosave, and the
// optional right pane used for split views. The recovered flag is delicate:
// a partially-recovered note must never be saved silently, because that
// would overwrite the only copy of the blocks we can't yet read.
import { useCallback, useEffect, useRef, useState } from "react";
import {
  cryptoNoteEncrypted,
  cryptoRecoverNote,
  cryptoStatus,
  readFile as apiReadFile,
  writeFile as apiWriteFile,
} from "../lib/api";

export interface Tab {
  path: string;
  name: string;
  content: string;
  dirty: boolean;
  /**
   * Testo ricostruito da una nota danneggiata, con dei buchi. **Non va mai
   * salvato da solo**: sovrascriverebbe l'originale, e con esso l'unica copia
   * dei blocchi che oggi non sappiamo leggere ma che potrebbero tornare
   * leggibili — per esempio con la chiave giusta, o dopo un ripristino da
   * backup. Il salvataggio resta possibile, ma solo se lo chiede l'utente.
   */
  recovered?: boolean;
  /**
   * The note's text on disk as this tab last read or wrote it. Disk text other
   * than this is an external change; `content` may also hold unsaved typing.
   */
  saved?: string;
}

export const draftKey = (path: string) => `foxnote.draft.${path}`;
const noteName = (path: string) => path.split("/").pop()!.replace(/\.md$/, "");

interface OpenOptions {
  /** Show the recovery prompt for a corrupted note instead of failing silently. */
  onCorrupted?: (path: string) => Promise<boolean>;
  /** Ask to restore a previously unsaved draft (crash recovery). */
  onDraftFound?: (path: string) => Promise<boolean>;
  /** Notify the user of a non-fatal error. */
  notify: (msg: string) => void;
  /**
   * Paths of notes encrypted at rest. Crash-recovery drafts for these must
   * never be written to localStorage: it would persist the decrypted
   * plaintext outside the vault's own encrypted file, defeating the point of
   * encrypting the note in the first place (bug fix).
   */
  encrypted?: Set<string>;
}

export function useTabs(
  vault: string | null,
  opts: OpenOptions
) {
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [activePath, setActivePath] = useState<string | null>(null);
  const [pinned, setPinned] = useState<Set<string>>(new Set());
  const [rightTab, setRightTab] = useState<Tab | null>(null);
  const vaultRef = useRef<string | null>(vault);
  vaultRef.current = vault;

  const readFile = (path: string) => apiReadFile(vaultRef.current ?? "", path);
  const writeFile = (path: string, content: string) =>
    apiWriteFile(vaultRef.current ?? "", path, content);

  // One-time cleanup: purge any plaintext draft left over from before this
  // fix for a note that's actually encrypted (bug fix — see OpenOptions.encrypted).
  useEffect(() => {
    if (!opts.encrypted) return;
    for (const path of opts.encrypted) {
      try {
        localStorage.removeItem(draftKey(path));
      } catch {
        /* best-effort */
      }
    }
  }, [opts.encrypted]);

  // History of opened notes (back/forward navigation).
  const historyRef = useRef<string[]>([]);
  const histIdxRef = useRef(-1);
  const [, setHistVer] = useState(0);

  // In-flight openFile promises keyed by path, to deduplicate concurrent
  // opens of the same note (see openFile).
  const openInflight = useRef<Map<string, Promise<{ kind: "note" | "error" | "needs-unlock" }>>>(new Map());

  // Mirror of `tabs` readable from callbacks that mustn't depend on every
  // keystroke (otherwise they'd be recreated constantly and bust memos).
  const tabsRef = useRef<Tab[]>([]);
  tabsRef.current = tabs;

  const pushHistory = useCallback((path: string) => {
    if (historyRef.current[histIdxRef.current] === path) return;
    historyRef.current = historyRef.current.slice(0, histIdxRef.current + 1);
    historyRef.current.push(path);
    histIdxRef.current = historyRef.current.length - 1;
    setHistVer((v) => v + 1);
  }, []);

  const canGoBack = historyRef.current.length > 0 && histIdxRef.current > 0;
  const canGoForward =
    historyRef.current.length > 0 && histIdxRef.current < historyRef.current.length - 1;

  const openFile = useCallback(
    async (path: string, fromHistory = false) => {
      // Only .md notes are handled here; canvas and other extensions are
      // dispatched by the caller (App.tsx).
      if (!fromHistory) pushHistory(path);
      // Bug fix: concurrent openFile() calls for the same path (e.g. vault
      // restore fires N opens in parallel) used to create duplicate tabs,
      // because the `existing` check below ran before any await resolved.
      // Deduplicate by memoising the in-flight promise per path.
      const inflight = openInflight.current.get(path);
      if (inflight) return inflight;
      const existing = tabsRef.current.find((t) => t.path === path);
      if (existing) {
        setActivePath(path);
        return { kind: "note" as const };
      }
      const promise = (async () => {
        let content: string;
        let recuperata = false;
        try {
          content = await readFile(path);
        } catch (e) {
          opts.notify(String(e));
          const cifrata = await cryptoNoteEncrypted(path).catch(() => false);
          if (!cifrata) return { kind: "error" as const };
          // Locked vault: ask for the password, do not attempt recovery.
          const stato = vaultRef.current
            ? await cryptoStatus(vaultRef.current).catch(() => null)
            : null;
          if (!stato?.unlocked) {
            return { kind: "needs-unlock" as const };
          }
          // Unlocked but unreadable: the note is corrupted. Partial recovery is
          // an explicit choice: it returns text with holes and must not silently
          // replace the full one.
          if (!opts.onCorrupted) return { kind: "error" as const };
          const ok = await opts.onCorrupted(path);
          if (!ok || !vaultRef.current) return { kind: "error" as const };
          try {
            content = await cryptoRecoverNote(vaultRef.current, path);
            recuperata = true;
          } catch (e2) {
            opts.notify(`Recupero non riuscito: ${String(e2)}`);
            return { kind: "error" as const };
          }
        }
        const name = noteName(path);
        let finalContent = content;
        let dirty = false;
        try {
          const draft = localStorage.getItem(draftKey(path));
          if (draft != null && draft !== content) {
            if (opts.onDraftFound) {
              const restore = await opts.onDraftFound(path);
              if (restore) {
                finalContent = draft;
                dirty = true;
              } else {
                localStorage.removeItem(draftKey(path));
              }
            }
          }
        } catch {
          /* ignore corrupted/unavailable storage */
        }
        // Re-check synchronously: another open for the same path may have
        // completed while we were awaiting.
        setTabs((ts) => {
          if (ts.some((t) => t.path === path)) return ts;
          return [...ts, { path, name, content: finalContent, dirty, recovered: recuperata, saved: content }];
        });
        setActivePath(path);
        return { kind: "note" as const };
      })();
      openInflight.current.set(path, promise);
      try {
        return await promise;
      } finally {
        openInflight.current.delete(path);
      }
    },
    [pushHistory, opts]
  );

  /**
   * `from`, a note or a folder, was renamed or moved to `to`: its open tabs move
   * with it, unsaved text and draft included. With `to` null (deleted) they close.
   * Left on the old path, the next save recreated it beside the renamed copy.
   */
  const followPath = useCallback((from: string, to: string | null) => {
    const moved = (p: string) =>
      p === from || p.startsWith(`${from}/`) ? (to === null ? null : to + p.slice(from.length)) : p;
    const next: Tab[] = [];
    for (const t of tabsRef.current) {
      const path = moved(t.path);
      if (path === t.path) {
        next.push(t);
        continue;
      }
      try {
        const draft = localStorage.getItem(draftKey(t.path));
        localStorage.removeItem(draftKey(t.path));
        if (path !== null && draft !== null) localStorage.setItem(draftKey(path), draft);
      } catch {
        /* best-effort */
      }
      if (path !== null) next.push({ ...t, path, name: noteName(path) });
    }
    tabsRef.current = next;
    setTabs(next);
    setActivePath((cur) => (cur === null ? null : moved(cur) ?? next.at(-1)?.path ?? null));
    setRightTab((r) => {
      const path = r && moved(r.path);
      return r && path ? (path === r.path ? r : { ...r, path, name: noteName(path) }) : null;
    });
    setPinned((ps) => new Set([...ps].flatMap((p) => moved(p) ?? [])));
    historyRef.current = historyRef.current.map((p) => moved(p) ?? p);
  }, []);

  const closeTab = useCallback(async (path: string) => {
    // Typing not yet autosaved goes to disk first; if that fails the tab stays
    // open, with its draft. A recovered note is never saved on its own.
    const tab = tabsRef.current.find((t) => t.path === path);
    if (tab?.dirty && !tab.recovered) {
      try {
        await apiWriteFile(vaultRef.current ?? "", path, tab.content);
      } catch (e) {
        opts.notify(`Errore nel salvataggio: ${String(e)}`);
        return;
      }
    }
    // Bug fix: setActivePath was previously queued from inside the setTabs
    // updater — an impure updater that React may run twice in concurrent mode,
    // picking the wrong active path. Also drop any crash-recovery draft left
    // for this path so reopening the note doesn't prompt "restore unsaved
    // draft?" for a tab the user closed deliberately.
    const remaining = tabsRef.current.filter((t) => t.path !== path);
    tabsRef.current = remaining;
    setTabs(remaining);
    setActivePath((cur) =>
      cur === path ? (remaining.length ? remaining[remaining.length - 1].path : null) : cur
    );
    try {
      localStorage.removeItem(draftKey(path));
    } catch {
      /* best-effort */
    }
  }, [opts]);

  const updateContent = useCallback((path: string, content: string) => {
    setTabs((ts) =>
      ts.map((t) => (t.path === path ? { ...t, content, dirty: true } : t))
    );
    if (opts.encrypted?.has(path)) return;
    try {
      localStorage.setItem(draftKey(path), content);
    } catch {
      /* storage full/unavailable — crash recovery is best-effort */
    }
  }, [opts.encrypted]);

  const saveTab = useCallback(
    async (path?: string) => {
      const p = path ?? activePath;
      if (!p) return;
      const tab = tabs.find((t) => t.path === p);
      if (!tab) return;
      try {
        await writeFile(p, tab.content);
        // Text typed while the write was in flight is still unsaved.
        setTabs((ts) =>
          ts.map((t) =>
            t.path !== p ? t : { ...t, saved: tab.content, dirty: t.content !== tab.content }
          )
        );
        if (localStorage.getItem(draftKey(p)) === tab.content) localStorage.removeItem(draftKey(p));
      } catch (e) {
        opts.notify(`Errore nel salvataggio: ${String(e)}`);
      }
    },
    [activePath, tabs, opts]
  );

  // Read by sealTabs, which runs from a timer: it must see the pane as it is now.
  const rightRef = useRef(rightTab);
  rightRef.current = rightTab;

  /**
   * Writes every edited tab and the right pane now, before leaving the vault or
   * quitting. Returns how many notes are still unsaved (failed or recovered).
   */
  const saveAll = useCallback(async () => {
    const root = vaultRef.current ?? "";
    const r = rightRef.current;
    const tabs = tabsRef.current;
    const edited = [...tabs, ...(r ? [r] : [])].filter((t) => t.dirty && !t.recovered);
    const written: Tab[] = [];
    // One at a time, left pane first: the right one holds the later typing of a shared note.
    for (const t of edited) {
      try {
        await apiWriteFile(root, t.path, t.content);
        written.push(t);
      } catch {
        /* the draft is still there; quitting must not wait on a failed write */
      }
    }
    // Text typed while a write was in flight is still unsaved.
    const clean = (t: Tab) =>
      written.some((w) => w.path === t.path && w.content === t.content)
        ? { ...t, saved: t.content, dirty: false }
        : t;
    setTabs((ts) => ts.map(clean));
    setRightTab((p) => p && clean(p));
    return tabs.filter((t) => t.dirty && !written.includes(t)).length;
  }, []);

  /**
   * Before the vault locks: save the open notes among `encrypted` (the key is
   * still there), then close them, so no decrypted text stays on screen or in
   * memory. A note whose save fails, or an edited recovered note (never saved on
   * its own), stays open: losing typing is worse, and the unlock screen still
   * covers it. Returns the closed paths, to reopen later.
   */
  const sealTabs = async (encrypted: Set<string>): Promise<string[]> => {
    const closed: string[] = [];
    for (const t of tabsRef.current.filter((t) => encrypted.has(t.path))) {
      // A recovered note is never saved on its own: keep its repairs open instead.
      if (t.dirty && t.recovered) continue;
      try {
        if (t.dirty) await writeFile(t.path, t.content);
        closed.push(t.path);
      } catch (e) {
        opts.notify(`Errore nel salvataggio: ${String(e)}`);
      }
    }
    const right = rightRef.current;
    if (right && encrypted.has(right.path)) {
      try {
        if (right.dirty) await writeFile(right.path, right.content);
        setRightTab(null);
      } catch (e) {
        opts.notify(`Errore nel salvataggio: ${String(e)}`);
      }
    }
    if (!closed.length) return closed;
    const gone = new Set(closed);
    const remaining = tabsRef.current.filter((t) => !gone.has(t.path));
    setTabs(remaining);
    setActivePath((cur) =>
      cur && gone.has(cur) ? (remaining.length ? remaining[remaining.length - 1].path : null) : cur
    );
    return closed;
  };

  // Debounced autosave: save the active tab ~1.8s after the last edit.
  // Skipped for recovered tabs: their content has holes and must not replace
  // the original until the user explicitly asks.
  const autosaveTimer = useRef<number | undefined>(undefined);
  const activeTab = tabs.find((t) => t.path === activePath) ?? null;
  // saveTab changes on every render (callers pass fresh options): read it from
  // a ref, or any re-render restarts the wait and the note is not saved.
  const saveTabRef = useRef(saveTab);
  saveTabRef.current = saveTab;
  // Every edited tab, not only the active one: switching tabs within the wait
  // used to cancel the save of the one just left.
  const unsaved = tabs.filter((t) => t.dirty && !t.recovered).map((t) => t.path).join("\n");
  useEffect(() => {
    if (!unsaved) return;
    clearTimeout(autosaveTimer.current);
    autosaveTimer.current = window.setTimeout(() => {
      for (const p of unsaved.split("\n")) void saveTabRef.current(p);
    }, 1800);
    return () => clearTimeout(autosaveTimer.current);
  }, [unsaved, activeTab?.content]);

  // Right pane (split view) — independent autosave.
  const rightAutosaveTimer = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!rightTab?.dirty) return;
    clearTimeout(rightAutosaveTimer.current);
    rightAutosaveTimer.current = window.setTimeout(() => {
      void saveRight();
    }, 1800);
    return () => clearTimeout(rightAutosaveTimer.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rightTab?.content, rightTab?.dirty, rightTab?.path]);

  /** True when the pane's text is on disk (or there is no pane). */
  const writeRight = useCallback(async () => {
    if (!rightTab) return true;
    try {
      await writeFile(rightTab.path, rightTab.content);
      setRightTab((r) =>
        r && r.path === rightTab.path && r.content === rightTab.content
          ? { ...r, dirty: false }
          : r
      );
      if (localStorage.getItem(draftKey(rightTab.path)) === rightTab.content) {
        localStorage.removeItem(draftKey(rightTab.path));
      }
      // Reflect the change in the left pane if the same note is open there,
      // unless it has unsaved edits of its own: those stay, still unsaved.
      setTabs((ts) =>
        ts.map((t) =>
          t.path !== rightTab.path
            ? t
            : t.dirty
              ? { ...t, saved: rightTab.content }
              : { ...t, content: rightTab.content, saved: rightTab.content, dirty: false }
        )
      );
      return true;
    } catch (e) {
      opts.notify(`Errore nel salvataggio: ${String(e)}`);
      return false;
    }
  }, [rightTab, opts]);

  const saveRight = useCallback(async () => {
    await writeRight();
  }, [writeRight]);

  // Closing or replacing the pane first writes what the autosave has not;
  // if that fails, the pane stays as it is.
  const writeRightRef = useRef(writeRight);
  writeRightRef.current = writeRight;
  // Synchronous when there is nothing to write.
  const leaveRight = useCallback((then: () => void) => {
    const r = rightRef.current;
    if (!r?.dirty || r.recovered) return then();
    return writeRightRef.current().then((ok) => {
      if (ok) then();
    });
  }, []);
  const openInRightPane = useCallback(
    (source: Tab) => leaveRight(() => setRightTab({ ...source })),
    [leaveRight]
  );
  const closeRight = useCallback(() => leaveRight(() => setRightTab(null)), [leaveRight]);

  const updateRight = useCallback((content: string) => {
    setRightTab((r) => (r ? { ...r, content, dirty: true } : r));
    if (rightTab && !opts.encrypted?.has(rightTab.path)) {
      try {
        localStorage.setItem(draftKey(rightTab.path), content);
      } catch {
        /* best-effort */
      }
    }
  }, [rightTab, opts.encrypted]);

  const navBack = useCallback(() => {
    if (histIdxRef.current > 0) {
      histIdxRef.current -= 1;
      setHistVer((v) => v + 1);
      return historyRef.current[histIdxRef.current];
    }
    return null;
  }, []);

  const navForward = useCallback(() => {
    if (histIdxRef.current < historyRef.current.length - 1) {
      histIdxRef.current += 1;
      setHistVer((v) => v + 1);
      return historyRef.current[histIdxRef.current];
    }
    return null;
  }, []);

  const reset = useCallback(() => {
    // An open in the same tick must not find the old tabs before the next render.
    tabsRef.current = [];
    setTabs([]);
    setActivePath(null);
    setRightTab(null);
    historyRef.current = [];
    histIdxRef.current = -1;
    setHistVer((v) => v + 1);
  }, []);

  /**
   * Reconcile a tab with its file on disk after the watcher reports a change.
   * Returns:
   *  - "no-change"      — disk matches the in-memory tab, nothing to do
   *  - "clean-reloaded" — tab was clean; silently replaced with the new content
   *  - "dirty"          — tab has unsaved edits AND the file differs; the
   *                       caller must ask the user what to do (see forceReload)
   *  - "gone"           — the file no longer exists on disk
   *  - "absent"         — no open tab for this path
   *
   * This is the fix for the silent-overwrite data-loss path: previously a git
   * pull / external edit changed the file, the watcher bumped refreshKey, but
   * nothing reloaded the editor — so the next autosave clobbered the new
   * content with the stale in-memory copy.
   */
  const reloadFromDisk = useCallback(
    async (
      path: string
    ): Promise<"no-change" | "clean-reloaded" | "dirty" | "gone" | "absent"> => {
      const tab = tabsRef.current.find((t) => t.path === path);
      if (!tab) return "absent";
      let disk: string;
      try {
        disk = await readFile(path);
      } catch {
        return "gone";
      }
      // Unsaved typing alone is no external change: the disk still holds what the tab saw.
      if (disk === tab.content || disk === tab.saved) return "no-change";
      if (tab.dirty) return "dirty";
      setTabs((ts) =>
        ts.map((t) => (t.path === path ? { ...t, content: disk, saved: disk } : t))
      );
      return "clean-reloaded";
    },
    []
  );

  /** Overwrite the in-memory tab with disk content, discarding local edits.
   *  Used after the user confirms on a "dirty" external change. */
  const forceReload = useCallback(async (path: string) => {
    let disk: string;
    try {
      disk = await readFile(path);
    } catch {
      return;
    }
    setTabs((ts) =>
      ts.map((t) => (t.path === path ? { ...t, content: disk, saved: disk, dirty: false } : t))
    );
    try {
      localStorage.removeItem(draftKey(path));
    } catch {
      /* best-effort */
    }
  }, []);

  return {
    tabs,
    setTabs,
    activePath,
    setActivePath,
    activeTab,
    pinned,
    setPinned,
    rightTab,
    setRightTab,
    openFile,
    closeTab,
    saveAll,
    followPath,
    updateContent,
    saveTab,
    saveRight,
    closeRight,
    updateRight,
    openInRightPane,
    canGoBack,
    canGoForward,
    navBack,
    navForward,
    reset,
    reloadFromDisk,
    forceReload,
    sealTabs,
  };
}
