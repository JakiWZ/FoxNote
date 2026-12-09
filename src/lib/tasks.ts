// Task list items as Preview numbers them: the GFM task checkboxes marked renders.
const FRONT_MATTER = /^---\n[\s\S]*?\n---\n?/; // the block Preview shows as a table
const FENCE = /^(?:\s*>)*\s*(`{3,}|~{3,})/;
const TASK = /^((?:\s*>)*\s*(?:[-*+]|\d{1,9}[.)])\s+\[)([ xX])(\]\s)/;

/**
 * `content` with its `index`-th task flipped, or null when there is no such task.
 * shortcut: indented (4-space) code blocks and raw HTML blocks are not skipped;
 * handle them if a note with tasks inside them shows up.
 */
export function toggleTaskAt(content: string, index: number): string | null {
  const front = content.match(FRONT_MATTER)?.[0].length ?? 0;
  const lines = content.slice(front).split("\n");
  let fence = ""; // the open fence (``` or ~~~, at least that long), or ""
  let n = 0;
  for (let i = 0; i < lines.length; i++) {
    const f = lines[i].match(FENCE)?.[1];
    if (f && !fence) {
      fence = f;
      continue;
    }
    if (fence) {
      if (f && f[0] === fence[0] && f.length >= fence.length) fence = "";
      continue;
    }
    if (!TASK.test(lines[i]) || n++ !== index) continue;
    lines[i] = lines[i].replace(TASK, (_m, head, mark, tail) => `${head}${mark === " " ? "x" : " "}${tail}`);
    return content.slice(0, front) + lines.join("\n");
  }
  return null;
}
