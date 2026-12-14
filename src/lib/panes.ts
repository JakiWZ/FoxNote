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
