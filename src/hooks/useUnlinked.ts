// Unlinked mentions: plain-text occurrences of the active note's name in
// other notes, without an actual [[wikilink]] around them. Useful for
// promoting accidental references into proper links.
import { useEffect, useState } from "react";
import { unlinkedMentions, type SearchHit } from "../lib/api";

export function useUnlinked(
  vault: string | null,
  activePath: string | null,
  activeName: string | undefined,
  /** Bumped by every vault rescan: other notes' text may have changed. */
  refreshKey: number
) {
  const [unlinked, setUnlinked] = useState<SearchHit[]>([]);

  useEffect(() => {
    if (!activePath || !activeName || !vault) {
      setUnlinked([]);
      return;
    }
    let cancelled = false;
    unlinkedMentions(vault, activeName, activePath)
      .then((h) => !cancelled && setUnlinked(h))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePath, vault, refreshKey]);

  return unlinked;
}
