import { Marked } from "marked";
import DOMPurify from "dompurify";

// Own instance: Preview.tsx adds syntax highlighting to the global `marked`.
const md = new Marked({ breaks: true });

/** A chat reply as sanitized HTML: no images, so a reply cannot load remote resources. */
export function foxMarkdown(text: string): string {
  return DOMPurify.sanitize(md.parse(text, { async: false }), { FORBID_TAGS: ["img"] });
}
