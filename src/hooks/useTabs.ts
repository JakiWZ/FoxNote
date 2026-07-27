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
}

export const draftKey = (path: string) => `foxnote.draft.${path}`;

interface OpenOptions {
  /** Show the recovery prompt for a corrupted note instead of failing silently. */
  onCorrupted?: (path: string) => Promise<boolean>;
  /** Ask to restore a previously unsaved draft (crash recovery). */
  onDraftFound?: (path: string) => Promise<boolean>;
  /** Notify the user of a non-fatal error. */
  notify: (msg: string) => void;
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

  // History of opened notes (back/forward navigation).
  const historyRef = useRef<string[]>([]);
  const histIdxRef = useRef(-1);
  const [, setHistVer] = useState(0);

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
      const existing = tabs.find((t) => t.path === path);
      if (existing) {
        setActivePath(path);
        return { kind: "note" as const };
      }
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
      const name = path.split("/").pop()!.replace(/\.md$/, "");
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
      setTabs((ts) => [
        ...ts,
        { path, name, content: finalContent, dirty, recovered: recuperata },
      ]);
      setActivePath(path);
      return { kind: "note" as const };
    },
    [tabs, pushHistory, opts]
  );

  const closeTab = useCallback((path: string) => {
    setTabs((ts) => {
      const next = ts.filter((t) => t.path !== path);
      setActivePath((cur) =>
        cur === path ? (next.length ? next[next.length - 1].path : null) : cur
      );
      return next;
    });
  }, []);

  const updateContent = useCallback((path: string, content: string) => {
    setTabs((ts) =>
      ts.map((t) => (t.path === path ? { ...t, content, dirty: true } : t))
    );
    try {
      localStorage.setItem(draftKey(path), content);
    } catch {
      /* storage full/unavailable — crash recovery is best-effort */
    }
  }, []);

  const saveTab = useCallback(
    async (path?: string) => {
      const p = path ?? activePath;
      if (!p) return;
      const tab = tabs.find((t) => t.path === p);
      if (!tab) return;
      try {
        await writeFile(p, tab.content);
        setTabs((ts) =>
          ts.map((t) => (t.path === p ? { ...t, dirty: false } : t))
        );
        localStorage.removeItem(draftKey(p));
      } catch (e) {
        opts.notify(`Errore nel salvataggio: ${String(e)}`);
      }
    },
    [activePath, tabs, opts]
  );

  // Debounced autosave: save the active tab ~1.8s after the last edit.
  // Skipped for recovered tabs: their content has holes and must not replace
  // the original until the user explicitly asks.
  const autosaveTimer = useRef<number | undefined>(undefined);
  const activeTab = tabs.find((t) => t.path === activePath) ?? null;
  useEffect(() => {
    if (!activeTab?.dirty || activeTab.recovered) return;
    clearTimeout(autosaveTimer.current);
    autosaveTimer.current = window.setTimeout(() => {
      void saveTab(activeTab.path);
    }, 1800);
    return () => clearTimeout(autosaveTimer.current);
  }, [activeTab?.content, activeTab?.dirty, activeTab?.recovered, activeTab?.path, saveTab]);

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

  const openInRightPane = useCallback(
    (source: Tab) => setRightTab({ ...source }),
    []
  );

  const saveRight = useCallback(async () => {
    if (!rightTab) return;
    try {
      await writeFile(rightTab.path, rightTab.content);
      setRightTab({ ...rightTab, dirty: false });
      localStorage.removeItem(draftKey(rightTab.path));
      // Reflect the change in the left pane if the same note is open there.
      setTabs((ts) =>
        ts.map((t) =>
          t.path === rightTab.path ? { ...t, content: rightTab.content, dirty: false } : t
        )
      );
    } catch (e) {
      opts.notify(`Errore nel salvataggio: ${String(e)}`);
    }
  }, [rightTab, opts]);

  const updateRight = useCallback((content: string) => {
    setRightTab((r) => (r ? { ...r, content, dirty: true } : r));
    if (rightTab) {
      try {
        localStorage.setItem(draftKey(rightTab.path), content);
      } catch {
        /* best-effort */
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rightTab]);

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
    setTabs([]);
    setActivePath(null);
    setRightTab(null);
    historyRef.current = [];
    histIdxRef.current = -1;
    setHistVer((v) => v + 1);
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
    updateContent,
    saveTab,
    saveRight,
    updateRight,
    openInRightPane,
    canGoBack,
    canGoForward,
    navBack,
    navForward,
    reset,
  };
}
