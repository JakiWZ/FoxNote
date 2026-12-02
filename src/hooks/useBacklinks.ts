// Backlinks: notes that link to the active one with a [[wikilink]].
// The backend reads only the notes the index says contain the name: reading
// every note from here took ~90% CPU per note change on a 10k vault.
import { useEffect, useState } from "react";
import { backlinkPaths, listMarkdownFiles } from "../lib/api";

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
    backlinkPaths(vault ?? "", activeName, activePath)
      .then((paths) => {
        if (cancelled) return;
        const linking = new Set(paths);
        setBacklinks(
          mdFiles.filter(([, path]) => linking.has(path)).map(([name, path]) => ({ name, path }))
        );
      })
      .catch(() => !cancelled && setBacklinks([]));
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
