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
  /** Asked before closing a tab that cannot be saved; without it the tab stays. */
  askConfirm?: (title: string, message?: string, options?: { destructive?: boolean }) => Promise<boolean>;
}

export function useTabs(
  vault: string | null,
  opts: OpenOptions
) {
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [activePath, setActivePath] = useState<string | null>(null);
  const [pinned, setPinned] = useState<Set<string>>(new Set());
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
    setPinned((ps) => new Set([...ps].flatMap((p) => moved(p) ?? [])));
    historyRef.current = historyRef.current.map((p) => moved(p) ?? p);
  }, []);

  const askingClose = useRef(false);
  /** True if the user accepts losing what `path` holds; without a way to ask, no. */
  // The disk as the app knows it: what it last wrote, and what a pending question saw.
  const wrote = useRef(new Map<string, string>());
  const seen = useRef(new Map<string, string>());
  /** Another program changed the file and the watcher has not said so yet. */
  const changedOutside = useCallback(async (tab: Tab) => {
    const disk = await readFile(tab.path).catch(() => null);
    // Unreadable or missing: the write itself reports what is wrong.
    return disk != null && disk !== tab.saved && disk !== tab.content && disk !== wrote.current.get(tab.path);
  }, []);

  // Bumped when a save is blocked: the question must not depend on the watcher alone.
  const [blockedSaves, setBlockedSaves] = useState(0);
  const noteChangedOutside = useCallback(async (path: string) => {
    const tab = tabsRef.current.find((t) => t.path === path);
    const changed = !!tab && (await changedOutside(tab));
    if (changed) setBlockedSaves((n) => n + 1);
    return changed;
  }, [changedOutside]);

  const confirmLoss = useCallback(async (why: string, question: string) => {
    // One question at a time: a double click must not stack two.
    if (!opts.askConfirm || askingClose.current) {
      opts.notify(why);
      return false;
    }
    askingClose.current = true;
    const discard = await opts.askConfirm("Chiudere senza salvare?", question, { destructive: true });
    askingClose.current = false;
    return discard;
  }, [opts]);

  const closeTab = useCallback(async (path: string) => {
    // Typing not yet autosaved goes to disk first; if that fails the tab stays
    // open, with its draft. A recovered note is never saved on its own.
    const find = () => tabsRef.current.find((t) => t.path === path);
    let tab = find();
    if (tab?.dirty && (tab.recovered || heldRef.current.has(path))) {
      // Neither is written on its own: one has holes, the other would replace an external change.
      const why = "La nota ha modifiche che non si salvano da sole: premi Salva prima di chiuderla.";
      if (!(await confirmLoss(why, "La nota non viene salvata da sola: le tue modifiche andranno perse."))) return false;
    } else {
      // Again while the text keeps changing: typing during a write is unsaved.
      while (tab?.dirty) {
        try {
          if (await changedOutside(tab)) throw new Error("il file è stato modificato da un altro programma");
          wrote.current.set(path, tab.content);
          await apiWriteFile(vaultRef.current ?? "", path, tab.content);
        } catch (e) {
          const why = `Errore nel salvataggio: ${String(e)}`;
          const question = `Il salvataggio non riesce: ${String(e)}. Le modifiche non salvate andranno perse.`;
          if (!(await confirmLoss(why, question))) return false;
          break;
        }
        const now = find();
        if (now?.content === tab.content) break;
        tab = now;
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
    return true;
  }, [confirmLoss, changedOutside]);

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
      if (!p) return true;
      const tab = tabs.find((t) => t.path === p);
      if (!tab) return true;
      try {
        // Not written: the watcher follows, and the user is asked which text wins.
        if (await changedOutside(tab)) {
          setBlockedSaves((n) => n + 1);
          opts.notify(`«${tab.name}» non salvata: è stata modificata da un altro programma.`);
          return false;
        }
        wrote.current.set(p, tab.content);
        await writeFile(p, tab.content);
        // Text typed while the write was in flight is still unsaved.
        setTabs((ts) =>
          ts.map((t) =>
            // Once saved by hand, a recovered note has replaced the original.
            t.path !== p ? t : { ...t, saved: tab.content, dirty: t.content !== tab.content, recovered: false }
          )
        );
        if (localStorage.getItem(draftKey(p)) === tab.content) localStorage.removeItem(draftKey(p));
        return true;
      } catch (e) {
        opts.notify(`Errore nel salvataggio: ${String(e)}`);
        return false;
      }
    },
    [activePath, tabs, opts, changedOutside]
  );

  /**
   * Writes every edited tab now, before leaving the vault or quitting; with
   * `under`, only that note or that folder's notes. Returns how many notes are still unsaved (failed or recovered).
   */
  const saveAll = useCallback(async (under?: string) => {
    const root = vaultRef.current ?? "";
    const inScope = (t: Tab) => !under || t.path === under || t.path.startsWith(`${under}/`);
    const edited = tabsRef.current.filter(
      (t) => inScope(t) && t.dirty && !t.recovered && !heldRef.current.has(t.path)
    );
    const written: Tab[] = [];
    // One at a time.
    for (const t of edited) {
      try {
        if (await changedOutside(t)) continue;
        wrote.current.set(t.path, t.content);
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
    // Looked up again: a tab typed into meanwhile is not saved yet.
    return tabsRef.current.filter(
      (t) => inScope(t) && t.dirty && !written.some((w) => w.path === t.path && w.content === t.content)
    ).length;
  }, [changedOutside]);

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
        // Typed into during the write: still unsaved, so it stays.
        if (tabsRef.current.find((x) => x.path === t.path)?.content === t.content) closed.push(t.path);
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
  // Notes changed outside while edited here: the user has yet to say which wins.
  const [held, setHeld] = useState<Set<string>>(new Set());
  const heldRef = useRef(held);
  heldRef.current = held;
  const releaseDisk = useCallback((path: string) => {
    // The user kept their text: the version they saw may now be written over.
    const disk = seen.current.get(path);
    seen.current.delete(path);
    if (disk !== undefined) setTabs((ts) => ts.map((t) => (t.path === path ? { ...t, saved: disk } : t)));
    setHeld((h) => new Set([...h].filter((p) => p !== path)));
  }, []);
  const activeTab = tabs.find((t) => t.path === activePath) ?? null;
  // saveTab changes on every render (callers pass fresh options): read it from
  // a ref, or any re-render restarts the wait and the note is not saved.
  const saveTabRef = useRef(saveTab);
  saveTabRef.current = saveTab;
  // Every edited tab, not only the active one: switching tabs within the wait
  // used to cancel the save of the one just left.
  const unsaved = tabs.filter((t) => t.dirty && !t.recovered && !held.has(t.path)).map((t) => t.path).join("\n");
  useEffect(() => {
    if (!unsaved) return;
    clearTimeout(autosaveTimer.current);
    autosaveTimer.current = window.setTimeout(() => {
      for (const p of unsaved.split("\n")) void saveTabRef.current(p);
    }, 1800);
    return () => clearTimeout(autosaveTimer.current);
  }, [unsaved, activeTab?.content]);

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
    setHeld(new Set());
    setTabs([]);
    setActivePath(null);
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
      if (!tabsRef.current.some((t) => t.path === path)) return "absent";
      let disk: string;
      try {
        disk = await readFile(path);
      } catch {
        return "gone";
      }
      // Looked up after the read: the user may have typed or closed meanwhile.
      const tab = tabsRef.current.find((t) => t.path === path);
      if (!tab) return "absent";
      // Unsaved typing alone is no external change: the disk still holds what the tab saw.
      if (disk === tab.content || disk === tab.saved) return "no-change";
      if (tab.dirty) {
        seen.current.set(path, disk);
        setHeld((h) => new Set(h).add(path));
        return "dirty";
      }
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
    seen.current.delete(path);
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
    openFile,
    closeTab,
    saveAll,
    followPath,
    updateContent,
    saveTab,
    canGoBack,
    canGoForward,
    navBack,
    navForward,
    reset,
    reloadFromDisk,
    forceReload,
    releaseDisk,
    noteChangedOutside,
    blockedSaves,
    sealTabs,
  };
}
