// Folder grouping for big graphs: above `limit` notes, every first-level
// folder under `scope` becomes one node, so the layout handles ~100 nodes
// instead of 10 000. Entering a folder repeats the grouping one level down.
// Folders outside `scope` that link into it appear as one node each.

export interface GroupNode {
  id: string;
  label: string;
  path: string;
  /** Set on folder nodes: how many notes it holds. */
  count?: number;
}

export interface GroupLink {
  source: string;
  target: string;
}

export const GROUP_LIMIT = 2000;

export function groupGraph(
  files: [string, string][],
  pairs: [string, string][],
  vault: string,
  scope: string,
  limit = GROUP_LIMIT
): { nodes: GroupNode[]; links: GroupLink[] } {
  const under = (path: string, dir: string) =>
    path.startsWith(dir + "/") ? path.slice(dir.length + 1) : null;
  const inside = files.filter(([, path]) => under(path, scope) !== null);
  const grouping = inside.length > limit;

  const pathOf = new Map<string, string>();
  for (const [name, path] of files) {
    const id = name.toLowerCase();
    if (!pathOf.has(id)) pathOf.set(id, path);
  }

  const nodes = new Map<string, GroupNode>();
  const folder = (path: string, label: string) => {
    const id = "dir:" + path;
    if (!nodes.has(id)) nodes.set(id, { id, label, path, count: 0 });
    return id;
  };
  /** The node a note belongs to, created on the way; null for notes outside
   *  the scope until something inside links to them. */
  const groupOf = (name: string, path: string, outsideToo: boolean): string | null => {
    const rel = under(path, scope);
    if (rel !== null) {
      const slash = rel.indexOf("/");
      if (grouping && slash >= 0) {
        const dir = rel.slice(0, slash);
        return folder(scope + "/" + dir, dir + "/");
      }
      const id = name.toLowerCase();
      if (!nodes.has(id)) nodes.set(id, { id, label: name, path });
      return id;
    }
    if (!outsideToo) return null;
    const fromVault = under(path, vault) ?? path;
    const slash = fromVault.indexOf("/");
    return slash >= 0
      ? folder(vault + "/" + fromVault.slice(0, slash), "↑ " + fromVault.slice(0, slash) + "/")
      : folder(vault, "↑ /");
  };

  for (const [name, path] of inside) {
    const node = nodes.get(groupOf(name, path, false)!)!;
    if (node.count !== undefined) node.count += 1;
  }

  const seen = new Set<string>();
  const links: GroupLink[] = [];
  for (const [from, to] of pairs) {
    const fromPath = pathOf.get(from);
    const toPath = pathOf.get(to);
    if (!fromPath || !toPath) continue;
    const fromIn = under(fromPath, scope) !== null;
    const toIn = under(toPath, scope) !== null;
    if (!fromIn && !toIn) continue;
    const source = groupOf(from, fromPath, true)!;
    const target = groupOf(to, toPath, true)!;
    const key = source + "\n" + target;
    if (source === target || seen.has(key)) continue;
    seen.add(key);
    links.push({ source, target });
  }
  return { nodes: [...nodes.values()], links };
}
