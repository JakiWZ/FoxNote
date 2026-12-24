// Hides the code of a note while the Preview rewrites links, tags and math in
// the text: what is inside code must reach the reader as it was written.

// Private-use characters: they mean nothing in a note, so no text looks like a token.
const TOKEN = /\uE000(\d+)\uE001/g;
const FENCE = /^((?:[ \t]*>)*)[ \t]*(`{3,}(?=[^`]*$)|~{3,})(.*)$/;
const LIST_ITEM = /^(?:\s*>)*\s*(?:[-*+]|\d{1,9}[.)])(?:\s|$)/;

/** Where the text of `line` starts after `depth` quote marks, or -1 with fewer of them. */
function afterQuote(line: string, depth: number): number {
  let at = 0;
  for (let n = 0; n < depth; n++) {
    while (line[at] === " " || line[at] === "\t") at++;
    if (line[at++] !== ">") return -1;
  }
  return depth && line[at] === " " ? at + 1 : at;
}

/** `line` with its `code` spans hidden: a run of backticks closes at the next run as long. */
function maskSpans(line: string, hide: (code: string) => string): string {
  const runs = [...line.matchAll(/`+/g)];
  if (runs.length < 2) return line;
  // The last run of each length: one with none after it is skipped without a search.
  const last = new Map(runs.map((r) => [r[0].length, r.index]));
  let out = "";
  let at = 0;
  for (let i = 0; i < runs.length; i++) {
    const { index, 0: ticks } = runs[i];
    if (last.get(ticks.length)! <= index || line[index - 1] === "\\") continue;
    do i++; while (runs[i][0].length !== ticks.length);
    const end = runs[i].index + ticks.length;
    out += line.slice(at, index) + hide(line.slice(index, end));
    at = end;
  }
  return out + line.slice(at);
}

/**
 * `src` with its code replaced by tokens, and `restore` to put it back.
 * Fenced code is hidden line by line, after the `>` of a quote, so quotes and
 * callouts keep their shape.
 * shortcut: a code span that goes on over a line break is not seen; mask by paragraph if it matters.
 */
export function maskCode(src: string): { text: string; restore: (s: string) => string } {
  const store: string[] = [];
  const hide = (code: string) => `\uE000${store.push(code) - 1}\uE001`;
  let fence: { ticks: string; depth: number } | null = null;
  let inList = false; // indented lines belong to the item instead of being code
  let para = false; // indented lines go on with the paragraph
  const lines = src.split("\n").map((line) => {
    if (fence) {
      const start = afterQuote(line, fence.depth);
      if (start >= 0) {
        const rest = line.slice(start);
        const close = rest.trim();
        if (close.length >= fence.ticks.length && close === fence.ticks[0].repeat(close.length)) {
          fence = null;
          return line;
        }
        return rest ? line.slice(0, start) + hide(rest) : line;
      }
      fence = null; // the quote ended, and its code with it
    }
    const open = line.match(FENCE);
    if (open) {
      fence = { ticks: open[2], depth: open[1].split(">").length - 1 };
      para = false;
      return line;
    }
    if (!line.trim()) {
      para = false;
      return line;
    }
    if (!inList && !para && /^(?: {4}| {0,3}\t)/.test(line)) return hide(line);
    if (LIST_ITEM.test(line)) inList = true;
    else if (/^\S/.test(line) && !para) inList = false;
    para = true;
    return maskSpans(line, hide);
  });
  return {
    text: store.length ? lines.join("\n") : src,
    restore: (s) => s.replace(TOKEN, (token, i) => store[Number(i)] ?? token),
  };
}
