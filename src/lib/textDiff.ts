const isHigh = (s: string, i: number) => (s.charCodeAt(i) & 0xfc00) === 0xd800;
const isLow = (s: string, i: number) => (s.charCodeAt(i) & 0xfc00) === 0xdc00;

/** Smallest single edit turning `a` into `b`; offsets are UTF-16, like CodeMirror's. */
export function minimalChange(a: string, b: string): { from: number; to: number; insert: string } | null {
  if (a === b) return null;
  const max = Math.min(a.length, b.length);
  let from = 0;
  while (from < max && a.charCodeAt(from) === b.charCodeAt(from)) from++;
  // Don't cut between the halves of a surrogate pair (emoji).
  if (from > 0 && from < a.length && isLow(a, from) && isHigh(a, from - 1)) from--;
  let endA = a.length;
  let endB = b.length;
  while (endA > from && endB > from && a.charCodeAt(endA - 1) === b.charCodeAt(endB - 1)) {
    endA--;
    endB--;
  }
  if (endA < a.length && isLow(a, endA) && isHigh(a, endA - 1)) {
    endA++;
    endB++;
  }
  return { from, to: endA, insert: b.slice(from, endB) };
}
