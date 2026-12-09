// Task list items as Preview numbers them: the GFM task checkboxes marked renders.
const FRONT_MATTER = /^---\n[\s\S]*?\n---\n?/; // the block Preview shows as a table
const FENCE = /^(?:\s*>)*\s*(`{3,}|~{3,})/;
const TASK = /^((?:\s*>)*\s*(?:[-*+]|\d{1,9}[.)])\s+\[)([ xX])(\]\s)/;
const LIST_ITEM = /^(?:\s*>)*\s*(?:[-*+]|\d{1,9}[.)])(?:\s|$)/;
// CommonMark HTML blocks: a comment runs to "-->", a block-level tag (or a
// tag alone on its line, which cannot interrupt a paragraph) to a blank line.
const HTML_COMMENT = /^ {0,3}<!--/;
const HTML_BLOCK_TAG =
  /^ {0,3}<\/?(?:address|article|aside|blockquote|body|details|dialog|div|dl|dt|dd|fieldset|figcaption|figure|footer|form|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|summary|table|tbody|td|th|thead|tr|ul)(?:\s|\/?>|$)/i;
const HTML_LONE_TAG = /^ {0,3}<\/?[A-Za-z][\w-]*(?:\s[^>]*)?\/?>\s*$/;

/** Indentation width, a tab counting as 4 columns. */
function indent(line: string): number {
  let w = 0;
  for (const ch of line) {
    if (ch === " ") w++;
    else if (ch === "\t") w += 4 - (w % 4);
    else break;
  }
  return w;
}

/** `content` with its `index`-th task flipped, or null when there is no such task. */
export function toggleTaskAt(content: string, index: number): string | null {
  const front = content.match(FRONT_MATTER)?.[0].length ?? 0;
  const lines = content.slice(front).split("\n");
  let fence = ""; // the open fence (``` or ~~~, at least that long), or ""
  let html: "" | "comment" | "block" = "";
  let inList = false; // indented lines continue a list item instead of being code
  let para = false; // an open paragraph: indented lines continue it instead of being code
  let n = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const blank = !line.trim();
    if (html) {
      if (html === "comment" ? line.includes("-->") : blank) html = "";
      continue;
    }
    const f = line.match(FENCE)?.[1];
    if (f && !fence) {
      fence = f;
      continue;
    }
    if (fence) {
      if (f && f[0] === fence[0] && f.length >= fence.length) fence = "";
      continue;
    }
    if (blank) {
      para = false;
      continue;
    }
    if (!inList && !para && indent(line) >= 4) continue; // indented code
    if (HTML_COMMENT.test(line)) {
      if (!line.includes("-->", line.indexOf("<!--") + 4)) html = "comment";
      continue;
    }
    if (HTML_BLOCK_TAG.test(line) || (!para && HTML_LONE_TAG.test(line))) {
      html = "block";
      continue;
    }
    if (LIST_ITEM.test(line)) inList = true;
    else if (indent(line) === 0 && !para) inList = false;
    para = !LIST_ITEM.test(line);
    if (!TASK.test(line) || n++ !== index) continue;
    lines[i] = line.replace(TASK, (_m, head, mark, tail) => `${head}${mark === " " ? "x" : " "}${tail}`);
    return content.slice(0, front) + lines.join("\n");
  }
  return null;
}
