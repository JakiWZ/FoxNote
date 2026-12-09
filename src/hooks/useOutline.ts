// Outline: the list of headings in the active note, with a slug for anchor IDs.
import { useMemo } from "react";

export interface OutlineItem {
  level: number;
  text: string;
  slug: string;
}

export function useOutline(content: string | undefined): OutlineItem[] {
  return useMemo(() => {
    if (!content) return [];
    const items: OutlineItem[] = [];
    for (const line of content.split("\n")) {
      const m = line.match(/^(#{1,6})\s+(.*)$/);
      if (m) {
        const text = m[2].trim();
        items.push({
          level: m[1].length,
          text,
          slug: text.toLowerCase().replace(/[^\w]+/g, "-").replace(/^-|-$/g, ""),
        });
      }
    }
    return items;
  }, [content]);
}
