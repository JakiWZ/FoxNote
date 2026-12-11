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
    let stale = false; // a newer query owns the hits: drop this one's late answer
    const show = (h: SearchHit[]) => {
      if (!stale) setHits(h);
    };
    const h = setTimeout(async () => {
      if (!q) return show([]);
      // Operators: file:name, path:frag, tag:foo — otherwise full-text.
      const op = q.match(/^(file|path|tag):(.*)$/i);
      if (op) {
        const kind = op[1].toLowerCase();
        const term = op[2].trim().toLowerCase();
        if (kind === "tag") {
          show(await searchVault(vault, "#" + term));
        } else {
          show(
            mdFiles
              .filter(([name, path]) =>
                (kind === "file" ? name : path).toLowerCase().includes(term)
              )
              .map(([name, path]) => ({ path, name, line: 0, text: path }))
          );
        }
      } else {
        show(await searchVault(vault, q));
      }
    }, 220);
    return () => {
      stale = true;
      clearTimeout(h);
    };
  }, [search, open, vault, mdFiles, refreshKey]);

  return { search, setSearch, hits };
}
