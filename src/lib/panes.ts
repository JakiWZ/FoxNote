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
