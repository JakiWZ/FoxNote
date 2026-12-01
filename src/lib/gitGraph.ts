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
