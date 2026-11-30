// Graph view: builds the node/link set for the force-directed canvas.
// Two modes: global (the whole vault) and local (the active note + its
// direct neighbours, in or out).
import { useCallback, useState } from "react";
import { graphLinks, listMarkdownFiles } from "../lib/api";
import type { GraphNode, GraphLink } from "../components/views/GraphView";

export type GraphMode = "global" | "local";

export function useGraph(vault: string | null) {
  const [graph, setGraph] = useState<{ nodes: GraphNode[]; links: GraphLink[] }>(
    { nodes: [], links: [] }
  );

  const buildGlobal = useCallback(async () => {
    if (!vault) return;
    const [files, pairs] = await Promise.all([listMarkdownFiles(vault), graphLinks(vault)]);
    const nodes: GraphNode[] = files.map(([name, path]) => ({ id: name.toLowerCase(), label: name, path }));
    const links: GraphLink[] = pairs.map(([source, target]) => ({ source, target }));
    setGraph({ nodes, links });
  }, [vault]);

  const buildLocal = useCallback(
    async (centerName: string | undefined) => {
      if (!vault || !centerName) {
        setGraph({ nodes: [], links: [] });
        return;
      }
      const [files, pairs] = await Promise.all([listMarkdownFiles(vault), graphLinks(vault)]);
      const center = centerName.toLowerCase();
      const idToPath = new Map(files.map(([n, p]) => [n.toLowerCase(), p]));
      const nodeSet = new Set<string>([center]);
      const links: GraphLink[] = [];
      for (const [source, target] of pairs) {
        if (source === center || target === center) {
          nodeSet.add(source);
          nodeSet.add(target);
          links.push({ source, target });
        }
      }
      const nodes: GraphNode[] = [...nodeSet].map((id) => ({
        id,
        label: id,
        path: idToPath.get(id) || "",
      }));
      setGraph({ nodes, links });
    },
    [vault]
  );

  return { graph, buildGlobal, buildLocal };
}
