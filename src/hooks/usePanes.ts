// Split view state and rules, kept apart from Dockview so they can be tested.
// Note text stays in useTabs (by path); panes only reference paths. The
// focused pane's note is the app's activePath, so outline, backlinks, AI and
// the File panel follow it.
import { useCallback, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { followPanels, pathOf, stillShown } from "../lib/panes";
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
}

interface Deps {
  tabs: Tab[];
  setTabs: Dispatch<SetStateAction<Tab[]>>;
  activePath: string | null;
  setActivePath: (path: string) => void;
  /** Opens a note; anything but "note" means it did not open. */
  openFile: (path: string) => Promise<string | undefined>;
  /** Saves unsaved text first and keeps the tab if that fails. */
  closeTab: (path: string) => Promise<void>;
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

  // The copy gets the focus, so its note becomes the active one; the first
  // group keeps the tab that was active.
  const startSplit = useCallback((path: string, dir: SplitDir) => {
    const { tabs, activePath, setActivePath } = depsRef.current;
    setStart({ paths: tabs.map((t) => t.path), active: activePath, split: { path, dir } });
    setActivePath(path);
  }, []);

  const openToRight = useCallback(async (path: string) => {
    const { tabs, activePath, openFile } = depsRef.current;
    const paths = tabs.map((t) => t.path);
    if (!paths.includes(path) && (await openFile(path)) !== "note") return;
    if (splitRef.current) openRef.current?.(path, "right");
    else setStart({ paths, active: activePath, split: { path, dir: "right" } });
    depsRef.current.setActivePath(path);
  }, []);

  const onLayout = useCallback((s: PanesState) => {
    // Read before the next render by close and rename handlers.
    panesRef.current = s;
    setPanes(s);
    if (s.focusedId) depsRef.current.setActivePath(pathOf(s.focusedId));
  }, []);

  const collapse = useCallback((paths: string[], active: string | null) => {
    const order = [...new Set(paths)];
    // Tabs in no pane keep their text and go last (sort is stable).
    const rank = (p: string) => (order.includes(p) ? order.indexOf(p) : order.length);
    depsRef.current.setTabs((ts) => [...ts].sort((a, b) => rank(a.path) - rank(b.path)));
    if (active) depsRef.current.setActivePath(active);
    setStart(null);
    setPanes({ panelIds: [], focusedId: null });
  }, []);

  /** True when the panel can go now; otherwise it goes with its tab. */
  const closePanel = useCallback((id: string) => {
    if (stillShown(id, panesRef.current.panelIds)) return true;
    void depsRef.current.closeTab(pathOf(id));
    return false;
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

  const registerOpen = useCallback((fn: (path: string, where: OpenWhere) => void) => {
    openRef.current = fn;
  }, []);

  return {
    split: start !== null,
    start,
    startSplit,
    openToRight,
    onLayout,
    collapse,
    closePanel,
    registerOpen,
    followPath,
    registerFollow,
    focusedId: panes.focusedId,
    focusedPath: panes.focusedId ? pathOf(panes.focusedId) : null,
  };
}
