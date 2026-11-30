// Graph view: builds the node/link set for the force-directed canvas.
// Two modes: global (the whole vault) and local (the active note + its
// direct neighbours, in or out).
import { useCallback, useState } from "react";
import { listMarkdownFiles, readFile } from "../lib/api";
import type { GraphNode, GraphLink } from "../components/views/GraphView";

export type GraphMode = "global" | "local";

export function useGraph(vault: string | null) {
  const [graph, setGraph] = useState<{ nodes: GraphNode[]; links: GraphLink[] }>(
    { nodes: [], links: [] }
  );

  const buildGlobal = useCallback(async () => {
    if (!vault) return;
    const files = await listMarkdownFiles(vault);
    const nameToId = new Map<string, string>();
    const nodes: GraphNode[] = files.map(([name, path]) => {
      const id = name.toLowerCase();
      nameToId.set(id, id);
      return { id, label: name, path };
    });
    const nodeSet = new Set(nodes.map((n) => n.id));
    const links: GraphLink[] = [];
    for (const [, path] of files) {
      const content = await readFile(vault, path);
      const from = path.split("/").pop()!.replace(/\.md$/, "").toLowerCase();
      const re = /\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|[^\]]+)?\]\]/g;
      let m: RegExpExecArray | null;
      const seen = new Set<string>();
      while ((m = re.exec(content))) {
        const to = m[1].trim().toLowerCase();
        if (nodeSet.has(to) && to !== from && !seen.has(to)) {
          seen.add(to);
          links.push({ source: from, target: to });
        }
      }
    }
    setGraph({ nodes, links });
  }, [vault]);

  const buildLocal = useCallback(
    async (centerName: string | undefined) => {
      if (!vault || !centerName) {
        setGraph({ nodes: [], links: [] });
        return;
      }
      const files = await listMarkdownFiles(vault);
      const center = centerName.toLowerCase();
      const idToPath = new Map(files.map(([n, p]) => [n.toLowerCase(), p]));
      const nodeSet = new Set<string>([center]);
      const links: GraphLink[] = [];
      for (const [, path] of files) {
        const content = await readFile(vault, path);
        const from = path.split("/").pop()!.replace(/\.md$/, "").toLowerCase();
        const re = /\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|[^\]]+)?\]\]/g;
        let m: RegExpExecArray | null;
        while ((m = re.exec(content))) {
          const to = m[1].trim().toLowerCase();
          if (!idToPath.has(to)) continue;
          if (from === center || to === center) {
            nodeSet.add(from);
            nodeSet.add(to);
            links.push({ source: from, target: to });
          }
        }
      }
      const nodes: GraphNode[] = [...nodeSet].map((id) => ({
        id,
        label: id,
        path: idToPath.get(id) || "",
      }));
      setGraph({ nodes, links: links.filter((l) => l.source !== l.target) });
    },
    [vault]
  );

  return { graph, buildGlobal, buildLocal };
}
