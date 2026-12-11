import { Marked } from "marked";
import DOMPurify from "dompurify";

// Own instance: Preview.tsx adds syntax highlighting to the global `marked`.
const md = new Marked({ breaks: true });

// Allowlist of marked's output only: no images (remote loads), styles, forms or media,
// so a prompt injection in the note cannot load resources or spoof the app's UI.
const ALLOWED = {
  ALLOWED_TAGS: [
    "p", "br", "strong", "em", "del", "code", "pre", "blockquote", "ul", "ol", "li",
    "h1", "h2", "h3", "h4", "h5", "h6", "hr", "table", "thead", "tbody", "tr", "th", "td", "a",
  ],
  ALLOWED_ATTR: ["href", "title", "start", "align"],
};

/** A chat reply as sanitized HTML. */
export function foxMarkdown(text: string): string {
  return DOMPurify.sanitize(md.parse(text, { async: false }), ALLOWED);
}
