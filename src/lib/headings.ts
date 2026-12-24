/**
 * Names the headings of one note, in order: the outline and the Preview both
 * number equal ones, so a click reaches the right one. "--" is never in a slug.
 */
export function headingSlugs(): (text: string) => string {
  const seen = new Map<string, number>();
  return (text) => {
    const slug = text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}_]+/gu, "-").replace(/^-|-$/g, "");
    const n = (seen.get(slug) ?? 0) + 1;
    seen.set(slug, n);
    return n > 1 ? `${slug}--${n}` : slug;
  };
}
