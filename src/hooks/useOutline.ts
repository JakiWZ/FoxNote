// Outline: the list of headings in the active note, with a slug for anchor IDs.
import { useMemo, useRef } from "react";
import { headingSlugs } from "../lib/headings";

export interface OutlineItem {
  level: number;
  text: string;
  slug: string;
}

const same = (a: OutlineItem[], b: OutlineItem[]) =>
  a.length === b.length && a.every((h, i) => h.level === b[i].level && h.text === b[i].text);

export function useOutline(content: string | undefined): OutlineItem[] {
  const items = useMemo(() => {
    if (!content) return [];
    const items: OutlineItem[] = [];
    // One multiline scan instead of splitting into lines: this runs on every
    // keystroke, and on a 6.7 MB note it is ~7 ms instead of ~18 ms.
    const slugOf = headingSlugs();
    let fence = ""; // the open code block's ``` or ~~~: a "# comment" in it is no heading
    for (const m of content.matchAll(/^(?:(#{1,6})[^\S\r\n]+(.*)|[^\S\r\n]*(`{3,}(?=[^`\n]*$)|~{3,})(.*))$/gm)) {
      if (m[3]) {
        if (!fence) fence = m[3];
        else if (m[3][0] === fence[0] && m[3].length >= fence.length && !m[4].trim()) fence = "";
        continue;
      }
      if (fence) continue;
      const text = m[2].trim();
      items.push({ level: m[1].length, text, slug: slugOf(text) });
    }
    return items;
  }, [content]);
  // Typing between headings leaves them as they were: hand back the same list,
  // so the outline panel (thousands of rows in a big note) is not redrawn.
  const last = useRef(items);
  if (!same(last.current, items)) last.current = items;
  return last.current;
}
