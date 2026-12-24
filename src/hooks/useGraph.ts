// Graph view: builds the node/link set for the force-directed canvas.
// Two modes: global (the whole vault) and local (the active note + its
// direct neighbours, in or out).
import { useCallback, useRef, useState } from "react";
import { graphLinks, listMarkdownFiles } from "../lib/api";
import { groupGraph } from "../lib/graphGroups";
import type { GraphNode, GraphLink } from "../components/views/GraphView";

export type GraphMode = "global" | "local";

export function useGraph(vault: string | null) {
  const [graph, setGraph] = useState<{ nodes: GraphNode[]; links: GraphLink[] }>(
    { nodes: [], links: [] }
  );

  // The folder the global graph shows; big vaults are grouped by folder
  // (see groupGraph). Null means the vault root.
  const [scope, setScope] = useState<string | null>(null);
  const scopeRef = useRef<string | null>(null);
  // The last graph asked for: a slower, older answer must not replace it.
  const turnRef = useRef(0);

  /** Builds the global graph of `folder`, or of the current folder. */
  const buildGlobal = useCallback(
    async (folder?: string) => {
      if (!vault) return;
      const inVault = (p: string | null) => (p && p.startsWith(vault + "/") ? p : vault);
      const target = inVault(folder ?? scopeRef.current);
      scopeRef.current = target;
      setScope(target);
      const turn = ++turnRef.current;
      const [files, pairs] = await Promise.all([listMarkdownFiles(vault), graphLinks(vault)]);
      if (turn !== turnRef.current) return;
      setGraph(groupGraph(files, pairs, vault, target));
    },
    [vault]
  );

  const buildLocal = useCallback(
    async (centerName: string | undefined) => {
      if (!vault || !centerName) {
        setGraph({ nodes: [], links: [] });
        return;
      }
      const turn = ++turnRef.current;
      const [files, pairs] = await Promise.all([listMarkdownFiles(vault), graphLinks(vault)]);
      if (turn !== turnRef.current) return;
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

  return { graph, scope, buildGlobal, buildLocal };
}
