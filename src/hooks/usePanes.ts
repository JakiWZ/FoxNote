// Split view state and rules, kept apart from Dockview so they can be tested.
// Note text stays in useTabs (by path); panes only reference paths. The
// focused pane's note is the app's activePath, so outline, backlinks, AI and
// the File panel follow it.
import { useCallback, useRef, useState, type Dispatch, type SetStateAction } from "react";
import {
  clearPaneLayout,
  cleanLayout,
  followPanels,
  loadPaneLayout,
  pathOf,
  savePaneLayout,
  stillShown,
  type PaneLayout,
} from "../lib/panes";
import type { Tab } from "./useTabs";

export type SplitDir = "right" | "below";
export type OpenWhere = "right" | "beside";
export interface PanesState {
  panelIds: string[];
  focusedId: string | null;
}
export interface SplitStart {
  paths: string[];
  active: string | null;
  split?: { path: string; dir: SplitDir };
  /** A remembered layout, without the panels whose note did not open. */
  restore?: { layout: PaneLayout; drop: string[] };
}

interface Deps {
  vault: string | null;
  tabs: Tab[];
  setTabs: Dispatch<SetStateAction<Tab[]>>;
  activePath: string | null;
  setActivePath: (path: string) => void;
  /** Opens a note; anything but "note" means it did not open. */
  openFile: (path: string) => Promise<string | undefined>;
  /** Saves unsaved text first and keeps the tab if that fails: false then. */
  closeTab: (path: string) => Promise<boolean>;
}

export function usePanes(deps: Deps) {
  const depsRef = useRef(deps);
  depsRef.current = deps;
  const [start, setStart] = useState<SplitStart | null>(null);
  const [panes, setPanes] = useState<PanesState>({ panelIds: [], focusedId: null });
  const panesRef = useRef(panes);
  panesRef.current = panes;
  const splitRef = useRef(false);
  splitRef.current = start !== null;
  const openRef = useRef<((path: string, where: OpenWhere) => void) | null>(null);
  const followRef = useRef<((ids: Map<string, string>) => void) | null>(null);
  // The vault is taken when the change happens: by the time the timer fires
  // the user may have moved to another one.
  const pendingRef = useRef<{ vault: string; layout: unknown } | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Answers a pending restore once the split view has tried the layout.
  const restoredRef = useRef<((ok: boolean) => void) | null>(null);
  // Whether the single view has room to split, from the shell's resize observer.
  const roomRef = useRef<Record<SplitDir, boolean>>({ right: true, below: true });
  const splitFnRef = useRef<((dir: SplitDir) => boolean) | null>(null);

  // The copy gets the focus, so its note becomes the active one; the first
  // group keeps the tab that was active.
  const startSplit = useCallback((path: string, dir: SplitDir) => {
    const { tabs, activePath, setActivePath } = depsRef.current;
    setStart({ paths: tabs.map((t) => t.path), active: activePath, split: { path, dir } });
    setActivePath(path);
  }, []);

  /** "beside": in the group next to the focused one, or to its right if there is none. */
  const openToRight = useCallback(async (path: string, where: OpenWhere = "right") => {
    const { tabs, activePath, openFile } = depsRef.current;
    const paths = tabs.map((t) => t.path);
    // An open note's copy goes before openFile makes the note active: the
    // split view follows the active note to its other pane, and would put the
    // copy there.
    const shown = paths.includes(path);
    if (shown && splitRef.current) openRef.current?.(path, where);
    // Also for an open note: openFile only activates it, and shows the editor over Grafo or Lavagna.
    if ((await openFile(path)) !== "note") return;
    if (splitRef.current) {
      if (!shown) openRef.current?.(path, where);
    } else if (roomRef.current.right) setStart({ paths, active: activePath, split: { path, dir: "right" } });
    depsRef.current.setActivePath(path);
  }, []);

  /** Stores the layout waiting for the timer now: leaving the vault or quitting. */
  const flushLayout = useCallback(() => {
    clearTimeout(timerRef.current);
    const pending = pendingRef.current;
    pendingRef.current = null;
    const clean = pending && cleanLayout(pending.layout);
    if (pending && clean) savePaneLayout(pending.vault, clean.layout);
  }, []);

  /** `layout` is Dockview's toJSON: stored 500 ms after the last change. */
  const onLayout = useCallback((s: PanesState, layout?: unknown) => {
    // Read before the next render by close and rename handlers.
    panesRef.current = s;
    setPanes(s);
    if (s.focusedId) depsRef.current.setActivePath(pathOf(s.focusedId));
    const { vault } = depsRef.current;
    if (layout === undefined || !vault) return;
    pendingRef.current = { vault, layout };
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(flushLayout, 500);
  }, [flushLayout]);

  /** Before another vault (or none) shows: its layout is stored, the split ends. */
  const leave = useCallback(() => {
    restoredRef.current?.(true);
    restoredRef.current = null;
    flushLayout();
    setStart(null);
    setPanes({ panelIds: [], focusedId: null });
  }, [flushLayout]);

  /**
   * Reopens the vault's remembered split; false when there is none or it
   * cannot be read, so the tab list comes back instead. With a layout it
   * answers once the split view has tried to load it (onRestored).
   */
  const restore = useCallback(async (vault: string) => {
    const saved = cleanLayout(loadPaneLayout(vault));
    const failed = new Set<string>();
    if (saved) {
      for (const path of new Set(saved.ids.map(pathOf))) {
        const res = await depsRef.current.openFile(path);
        // Another vault now: its own restore runs, this one stops.
        if (depsRef.current.vault !== vault) return true;
        if (res === "error" || res === "needs-unlock") failed.add(path);
      }
    }
    const kept = saved?.ids.filter((id) => !failed.has(pathOf(id))) ?? [];
    if (!saved || kept.length === 0) {
      clearPaneLayout(vault);
      return false;
    }
    // Every open made its note the active one: focus the remembered pane instead.
    const active = saved.active && kept.includes(saved.active) ? saved.active : kept[0];
    depsRef.current.setActivePath(pathOf(active));
    const drop = saved.ids.filter((id) => failed.has(pathOf(id)));
    setStart({ paths: [], active: null, restore: { layout: saved.layout, drop } });
    return new Promise<boolean>((resolve) => {
      restoredRef.current = resolve;
    });
  }, []);

  /** From the split view: false when Dockview could not load the layout. */
  const onRestored = useCallback((ok: boolean) => {
    restoredRef.current?.(ok);
    restoredRef.current = null;
    if (ok) return;
    const { vault } = depsRef.current;
    if (vault) clearPaneLayout(vault);
    setStart(null);
    setPanes({ panelIds: [], focusedId: null });
  }, []);

  const collapse = useCallback((paths: string[], active: string | null) => {
    clearTimeout(timerRef.current);
    pendingRef.current = null;
    const { vault } = depsRef.current;
    if (vault) clearPaneLayout(vault);
    const order = [...new Set(paths)];
    // Tabs in no pane keep their text and go last (sort is stable).
    const rank = (p: string) => (order.includes(p) ? order.indexOf(p) : order.length);
    depsRef.current.setTabs((ts) => [...ts].sort((a, b) => rank(a.path) - rank(b.path)));
    if (active) depsRef.current.setActivePath(active);
    setStart(null);
    setPanes({ panelIds: [], focusedId: null });
  }, []);

  /** Whether the panel goes: the last copy of a note goes with its tab, which a failed save keeps. */
  const closePanel = useCallback(async (id: string) => {
    if (stillShown(id, panesRef.current.panelIds)) return true;
    return depsRef.current.closeTab(pathOf(id));
  }, []);

  /** A note or folder was renamed or moved: its panes take the new path in place. */
  const followPath = useCallback((from: string, to: string | null) => {
    if (to === null || !splitRef.current) return;
    const ids = followPanels(panesRef.current.panelIds, from, to);
    if (ids.size) followRef.current?.(ids);
  }, []);

  const registerFollow = useCallback((fn: (ids: Map<string, string>) => void) => {
    followRef.current = fn;
  }, []);

  /** The palette's split of the focused note; false when there is no room for it. */
  const splitActive = useCallback((dir: SplitDir) => {
    if (splitRef.current) return splitFnRef.current?.(dir) ?? false;
    const { activePath } = depsRef.current;
    if (!activePath || !roomRef.current[dir]) return false;
    startSplit(activePath, dir);
    return true;
  }, [startSplit]);

  const setRoom = useCallback((room: Record<SplitDir, boolean>) => {
    roomRef.current = room;
  }, []);

  const registerSplit = useCallback((fn: (dir: SplitDir) => boolean) => {
    splitFnRef.current = fn;
  }, []);

  const registerOpen = useCallback((fn: (path: string, where: OpenWhere) => void) => {
    openRef.current = fn;
  }, []);

  return {
    split: start !== null,
    start,
    startSplit,
    openToRight,
    onLayout,
    flushLayout,
    leave,
    restore,
    onRestored,
    collapse,
    closePanel,
    registerOpen,
    splitActive,
    registerSplit,
    setRoom,
    followPath,
    registerFollow,
    focusedId: panes.focusedId,
    focusedPath: panes.focusedId ? pathOf(panes.focusedId) : null,
    paths: panes.panelIds.map(pathOf),
  };
}
