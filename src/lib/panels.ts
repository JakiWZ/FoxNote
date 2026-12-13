// Which side panel lives in which sidebar, Obsidian-style: two sidebars, panels
// movable between them, except a few that stay pinned on the left.
import type { IconName } from "../components/shell/Icon";

export type PanelId =
  | "files"
  | "search"
  | "starred"
  | "outline"
  | "tags"
  | "calendar"
  | "git";

export type Side = "left" | "right";

export interface PanelDef {
  id: PanelId;
  title: string;
  /** Name under the icon when the full title is too long for the bar. */
  short?: string;
  icon: IconName;
  /** Pinned panels can never leave the left sidebar. */
  pinnedLeft: boolean;
}

export const PANELS: PanelDef[] = [
  { id: "files", title: "File", icon: "files", pinnedLeft: true },
  { id: "search", title: "Cerca", icon: "search", pinnedLeft: true },
  { id: "starred", title: "Preferiti", icon: "pin", pinnedLeft: true },
  { id: "outline", title: "Struttura", icon: "list", pinnedLeft: false },
  { id: "tags", title: "Tag", icon: "hash", pinnedLeft: false },
  { id: "calendar", title: "Calendario", icon: "calendar", pinnedLeft: false },
  { id: "git", title: "Controllo versione", short: "Versione", icon: "branch", pinnedLeft: false },
];

export const panelDef = (id: PanelId) => PANELS.find((p) => p.id === id)!;

export interface PanelLayout {
  left: PanelId[];
  right: PanelId[];
  /** null = that sidebar is collapsed to its icon strip. */
  activeLeft: PanelId | null;
  activeRight: PanelId | null;
}

export const DEFAULT_LAYOUT: PanelLayout = {
  left: ["files", "search", "starred"],
  right: ["outline", "tags", "calendar", "git"],
  activeLeft: "files",
  activeRight: null,
};

const LS_KEY = "foxnote.layout";

/**
 * Force a layout back into a valid shape: every panel present exactly once,
 * pinned panels on the left, active panels actually in their sidebar.
 * Runs on load so a stale or hand-edited layout can't leave the UI broken.
 */
export function normalize(input: Partial<PanelLayout>): PanelLayout {
  const wantedRight = new Set(input.right ?? []);
  const left: PanelId[] = [];
  const right: PanelId[] = [];

  for (const def of PANELS) {
    // A pinned panel goes left no matter what the stored layout claimed.
    if (!def.pinnedLeft && wantedRight.has(def.id)) right.push(def.id);
    else left.push(def.id);
  }
  // Preserve the user's ordering within each side where we can.
  const order = (ids: PanelId[], stored: PanelId[] = []) =>
    [...ids].sort((a, b) => {
      const ia = stored.indexOf(a);
      const ib = stored.indexOf(b);
      return (ia === -1 ? Number.MAX_SAFE_INTEGER : ia) - (ib === -1 ? Number.MAX_SAFE_INTEGER : ib);
    });

  const orderedLeft = order(left, input.left);
  const orderedRight = order(right, input.right);

  const keep = (id: PanelId | null | undefined, side: PanelId[]) =>
    id && side.includes(id) ? id : null;

  return {
    left: orderedLeft,
    right: orderedRight,
    activeLeft: keep(input.activeLeft, orderedLeft),
    activeRight: keep(input.activeRight, orderedRight),
  };
}

export function loadLayout(): PanelLayout {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return DEFAULT_LAYOUT;
    // The right panel always starts closed; its icons and order are kept.
    return { ...normalize(JSON.parse(raw)), activeRight: null };
  } catch {
    return DEFAULT_LAYOUT;
  }
}

export function saveLayout(layout: PanelLayout) {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(layout));
  } catch {
    /* best-effort */
  }
}

/**
 * Move a panel to a sidebar. Pinned panels never move: the request is ignored
 * rather than producing an inconsistent layout.
 */
export function movePanel(layout: PanelLayout, id: PanelId, to: Side): PanelLayout {
  if (panelDef(id).pinnedLeft && to === "right") return layout;

  const left = layout.left.filter((p) => p !== id);
  const right = layout.right.filter((p) => p !== id);
  if (to === "left") left.push(id);
  else right.push(id);

  return normalize({
    left,
    right,
    // Show the panel where it just landed, and don't leave a dangling active id.
    activeLeft: to === "left" ? id : layout.activeLeft === id ? null : layout.activeLeft,
    activeRight: to === "right" ? id : layout.activeRight === id ? null : layout.activeRight,
  });
}

/** Clicking the active panel's icon collapses that sidebar, like Obsidian. */
export function togglePanel(layout: PanelLayout, id: PanelId): PanelLayout {
  const side: Side = layout.right.includes(id) ? "right" : "left";
  if (side === "left") {
    return { ...layout, activeLeft: layout.activeLeft === id ? null : id };
  }
  return { ...layout, activeRight: layout.activeRight === id ? null : id };
}

export const sideOf = (layout: PanelLayout, id: PanelId): Side =>
  layout.right.includes(id) ? "right" : "left";

/** The layout as drawn: panels that `show` rejects are left out, not forgotten. */
export function visibleLayout(layout: PanelLayout, show: (id: PanelId) => boolean): PanelLayout {
  const active = (id: PanelId | null) => (id && show(id) ? id : null);
  return {
    left: layout.left.filter(show),
    right: layout.right.filter(show),
    activeLeft: active(layout.activeLeft),
    activeRight: active(layout.activeRight),
  };
}
