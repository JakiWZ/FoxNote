// Search panel: debounced query over the vault while the panel is open.
import { useEffect, useState } from "react";
import { searchVault, type SearchHit } from "../lib/api";

export function useSearch(
  vault: string | null,
  mdFiles: [string, string][],
  open: boolean,
  /** Bumped by every vault rescan: a note's new text can change the hits. */
  refreshKey = 0
) {
  const [search, setSearch] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);

  useEffect(() => {
    if (!open || !vault) return;
    const q = search.trim();
    const h = setTimeout(async () => {
      if (!q) return setHits([]);
      // Operators: file:name, path:frag, tag:foo — otherwise full-text.
      const op = q.match(/^(file|path|tag):(.*)$/i);
      if (op) {
        const kind = op[1].toLowerCase();
        const term = op[2].trim().toLowerCase();
        if (kind === "tag") {
          setHits(await searchVault(vault, "#" + term));
        } else {
          setHits(
            mdFiles
              .filter(([name, path]) =>
                (kind === "file" ? name : path).toLowerCase().includes(term)
              )
              .map(([name, path]) => ({ path, name, line: 0, text: path }))
          );
        }
      } else {
        setHits(await searchVault(vault, q));
      }
    }, 220);
    return () => clearTimeout(h);
  }, [search, open, vault, mdFiles, refreshKey]);

  return { search, setSearch, hits };
}
