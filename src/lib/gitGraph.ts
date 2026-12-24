// Lane layout for the commit graph: commits come children first (`--topo-order`),
// each row says where its dot is and which lines cross it.

export interface GraphRow {
  /** Lane of the commit's dot. */
  col: number;
  /** Lanes whose line ends in the dot, coming from the row above. */
  up: number[];
  /** Lanes a line leaves the dot for, towards the parents below. */
  down: number[];
  /** Lanes that pass straight through the row. */
  through: number[];
}

export function layoutGraph(commits: { hash: string; parents: string[] }[]): GraphRow[] {
  // lanes[j] = the commit the line in lane j is waiting for.
  const lanes: (string | null)[] = [];
  const free = () => {
    const i = lanes.indexOf(null);
    return i === -1 ? lanes.length : i;
  };
  return commits.map(({ hash, parents }) => {
    const up = lanes.flatMap((h, j) => (h === hash ? [j] : []));
    const col = up.length > 0 ? up[0] : free();
    const through = lanes.flatMap((h, j) => (h !== null && h !== hash ? [j] : []));
    for (const j of up) lanes[j] = null;
    const down: number[] = [];
    parents.forEach((p, i) => {
      // The first parent keeps the commit's lane, so a branch stays a straight line until
      // it meets its parent's dot; a merge's other parents join a lane already waiting.
      const known = lanes.indexOf(p);
      const lane = i === 0 ? col : known !== -1 ? known : free();
      lanes[lane] = p;
      down.push(lane);
    });
    while (lanes.length > 0 && lanes[lanes.length - 1] === null) lanes.pop();
    return { col, up, down, through };
  });
}

/** `Merge branch 'feat' into 'main'` → `Merge feat`: the target is almost always the line it sits on. */
export function shortMerge(message: string): string {
  const m = /^Merge (?:remote-tracking )?branch '([^']+)'(?: into .+)?$/.exec(message);
  return m ? `Merge ${m[1]}` : message;
}

/** `2026-11-29` → `29 nov`, with the year only when it is not the current one. */
export function shortDate(date: string, thisYear: number): string {
  const d = new Date(`${date}T00:00:00`);
  if (Number.isNaN(d.getTime())) return date;
  const opts: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" };
  if (d.getFullYear() !== thisYear) opts.year = "numeric";
  return d.toLocaleDateString("it-IT", opts);
}

/** Files grouped by folder, folders and names in alphabetical order; `""` is the repository root. */
export function byFolder<T extends { path: string }>(files: T[]): [string, (T & { name: string })[]][] {
  const groups = new Map<string, (T & { name: string })[]>();
  for (const f of files) {
    const cut = f.path.lastIndexOf("/");
    const folder = cut === -1 ? "" : f.path.slice(0, cut);
    const list = groups.get(folder) ?? [];
    list.push({ ...f, name: f.path.slice(cut + 1) });
    groups.set(folder, list);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([folder, list]) => [folder, list.sort((a, b) => a.name.localeCompare(b.name))]);
}

/** CSS class of one line of a unified diff; the `+++`/`---` file headers stay plain. */
export function diffLineClass(line: string): string {
  if (line.startsWith("+") && !line.startsWith("+++")) return "diff-add";
  if (line.startsWith("-") && !line.startsWith("---")) return "diff-del";
  return line.startsWith("@@") ? "diff-hunk" : "";
}

/** Both sides changed the file and git waits for the user to choose (`git status`, unmerged paths). */
export const isConflict = (f: { staged: string; unstaged: string }) =>
  f.staged === "U" || f.unstaged === "U" || ["AA", "DD"].includes(f.staged + f.unstaged);
