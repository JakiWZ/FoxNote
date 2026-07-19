import { useMemo } from "react";
import { marked } from "marked";
import DOMPurify from "dompurify";

interface Props {
  content: string;
  // known note names (lower-cased) -> used to mark missing wikilinks
  knownNotes: Set<string>;
  onWikiClick: (name: string) => void;
}

// Convert [[Note]] and [[Note|alias]] into anchors before Markdown parsing.
function replaceWikilinks(src: string): string {
  return src.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, target, alias) => {
    const name = String(target).trim();
    const label = (alias ? String(alias) : name).trim();
    const enc = encodeURIComponent(name);
    return `<a class="wikilink" data-wiki="${enc}" href="#">${label}</a>`;
  });
}

export default function Preview({ content, knownNotes, onWikiClick }: Props) {
  const html = useMemo(() => {
    const withLinks = replaceWikilinks(content);
    const raw = marked.parse(withLinks, { async: false }) as string;
    const clean = DOMPurify.sanitize(raw, { ADD_ATTR: ["data-wiki", "class"] });
    return clean;
  }, [content]);

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    const link = target.closest("a.wikilink") as HTMLElement | null;
    if (link) {
      e.preventDefault();
      const name = decodeURIComponent(link.getAttribute("data-wiki") || "");
      onWikiClick(name);
    }
  };

  // Mark wikilinks whose target note does not exist.
  const decorate = (node: HTMLDivElement | null) => {
    if (!node) return;
    node.querySelectorAll("a.wikilink").forEach((el) => {
      const name = decodeURIComponent(el.getAttribute("data-wiki") || "").toLowerCase();
      if (!knownNotes.has(name)) el.classList.add("missing");
    });
  };

  return (
    <div
      className="preview"
      onClick={handleClick}
      ref={decorate}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
