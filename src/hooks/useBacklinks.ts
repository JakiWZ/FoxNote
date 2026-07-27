// Backlinks: notes that link to the active one with a [[wikilink]].
// Reads every note in the vault once per active-note change; on a 10k vault
// this is the hot path the threat model flags as "performances never measured".
import { useEffect, useState } from "react";
import { readFile, listMarkdownFiles } from "../lib/api";

export interface Backlink {
  name: string;
  path: string;
}

export function useBacklinks(
  vault: string | null,
  activePath: string | null,
  activeName: string | undefined,
  mdFiles: [string, string][],
  refreshKey: number
) {
  const [backlinks, setBacklinks] = useState<Backlink[]>([]);

  useEffect(() => {
    if (!activePath || !activeName) {
      setBacklinks([]);
      return;
    }
    let cancelled = false;
    const target = activeName.toLowerCase();
    (async () => {
      const found: Backlink[] = [];
      for (const [name, path] of mdFiles) {
        if (path === activePath) continue;
        try {
          const content = await readFile(vault ?? "", path);
          const re = /\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g;
          let m: RegExpExecArray | null;
          while ((m = re.exec(content))) {
            if (m[1].trim().toLowerCase() === target) {
              found.push({ name, path });
              break;
            }
          }
        } catch {
          /* ignore unreadable files */
        }
      }
      if (!cancelled) setBacklinks(found);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePath, refreshKey]);

  return backlinks;
}

// Re-exported so callers can recompute the markdown file list when something
// they care about changes on disk.
export { listMarkdownFiles };
