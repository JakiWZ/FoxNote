// Regole pure per la vista divisa: id dei pannelli (stesso path aperto due
// volte), dimensioni minime dei pannelli e layout salvato per vault. Il layout
// contiene solo id e dimensioni, mai il testo delle note.

export const MIN_PANE_W = 300;
export const MIN_PANE_H = 200;

const PREFIX = "foxnote.panes.";
const COPY_SUFFIX = /#\d+$/;

/** Id del pannello per `path`: il path se è libero, altrimenti `path#2`, `path#3`… */
export function panelId(path: string, taken: ReadonlySet<string>): string {
  if (!taken.has(path)) return path;
  let n = 2;
  while (taken.has(`${path}#${n}`)) n++;
  return `${path}#${n}`;
}

/** Il path di una nota dato l'id del suo pannello. */
export function pathOf(id: string): string {
  return id.replace(COPY_SUFFIX, "");
}

export function canSplit(
  dir: "right" | "below",
  size: { width: number; height: number }
): boolean {
  return dir === "right"
    ? size.width >= 2 * MIN_PANE_W
    : size.height >= 2 * MIN_PANE_H;
}

/**
 * Dropping a tab on a pane's side splits that pane (or, at the outer edge, the
 * whole area of `size`): only where both halves keep the minimum size.
 */
export function canDrop(
  kind: "tab" | "header_space" | "content" | "edge",
  position: "top" | "bottom" | "left" | "right" | "center",
  size: { width: number; height: number }
): boolean {
  if (kind === "tab" || kind === "header_space" || position === "center") return true;
  return canSplit(position === "left" || position === "right" ? "right" : "below", size);
}

/** Un pannello che sta chiudendo lascia la nota visibile se ne resta un'altra copia. */
export function stillShown(closingId: string, panelIds: readonly string[]): boolean {
  const path = pathOf(closingId);
  return panelIds.some((id) => id !== closingId && pathOf(id) === path);
}

/**
 * New panel ids after `from` (a note or a folder) moved to `to`: old id → new
 * id, only for the panels that show a moved note.
 */
export function followPanels(
  panelIds: readonly string[],
  from: string,
  to: string
): Map<string, string> {
  const moved = (p: string) => p === from || p.startsWith(`${from}/`);
  const taken = new Set(panelIds.filter((id) => !moved(pathOf(id))));
  const out = new Map<string, string>();
  for (const id of panelIds) {
    const path = pathOf(id);
    if (!moved(path)) continue;
    const next = panelId(to + path.slice(from.length), taken);
    taken.add(next);
    out.set(id, next);
  }
  return out;
}

interface PaneGroup {
  id: string;
  views: string[];
  activeView: string;
}
interface GridNode {
  type: "leaf" | "branch";
  data: PaneGroup | GridNode[];
  size?: number;
}
/** A Dockview layout reduced to group ids, panel ids (note paths) and sizes. */
export interface PaneLayout {
  grid: { root: GridNode & { data: GridNode[] }; width: number; height: number; orientation: string };
  panels: Record<string, { id: string; contentComponent: "note" }>;
  activeGroup?: string;
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null;

/**
 * `raw` (Dockview's toJSON or a stored layout) rebuilt from its ids and sizes
 * only, so titles, params or anything else Dockview adds never reach
 * localStorage; with its panel ids and the focused one. Null if it is not a
 * layout FoxNote could have made.
 */
export function cleanLayout(
  raw: unknown
): { layout: PaneLayout; ids: string[]; active: string | null } | null {
  if (!isObj(raw) || !isObj(raw.grid)) return null;
  const { root, width, height, orientation } = raw.grid;
  if (typeof width !== "number" || typeof height !== "number" || typeof orientation !== "string") return null;
  const ids: string[] = [];
  let active: string | null = null;
  const node = (n: unknown): GridNode | null => {
    if (!isObj(n)) return null;
    const size = typeof n.size === "number" ? n.size : undefined;
    if (n.type === "branch" && Array.isArray(n.data)) {
      const data = n.data.map(node);
      return data.every((d) => d !== null) ? { type: "branch", data: data as GridNode[], size } : null;
    }
    const g = n.data;
    if (n.type !== "leaf" || !isObj(g) || typeof g.id !== "string" || !Array.isArray(g.views)) return null;
    const views = g.views.filter((v): v is string => typeof v === "string");
    if (views.length === 0 || views.length !== g.views.length) return null;
    const activeView = views.includes(g.activeView as string) ? (g.activeView as string) : views[0];
    ids.push(...views);
    if (g.id === raw.activeGroup) active = activeView;
    return { type: "leaf", data: { id: g.id, views, activeView }, size };
  };
  // Dockview's fromJSON wants a branch at the root.
  const top = isObj(root) && root.type === "branch" ? node(root) : null;
  if (!top || ids.length === 0 || new Set(ids).size !== ids.length) return null;
  const panels = Object.fromEntries(ids.map((id) => [id, { id, contentComponent: "note" as const }]));
  const activeGroup = typeof raw.activeGroup === "string" ? raw.activeGroup : undefined;
  return {
    layout: { grid: { root: top as PaneLayout["grid"]["root"], width, height, orientation }, panels, activeGroup },
    ids,
    active,
  };
}

export function loadPaneLayout(vault: string): unknown | null {
  try {
    const raw = localStorage.getItem(PREFIX + vault);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function savePaneLayout(vault: string, layout: unknown): void {
  try {
    localStorage.setItem(PREFIX + vault, JSON.stringify(layout));
  } catch {
    /* best-effort */
  }
}

export function clearPaneLayout(vault: string): void {
  try {
    localStorage.removeItem(PREFIX + vault);
  } catch {
    /* best-effort */
  }
}
