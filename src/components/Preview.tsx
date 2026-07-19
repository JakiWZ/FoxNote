import { useEffect, useRef, useState } from "react";
import { marked } from "marked";
import { markedHighlight } from "marked-highlight";
import hljs from "highlight.js";
import "highlight.js/styles/atom-one-dark.css";
import DOMPurify from "dompurify";
import katex from "katex";
import "katex/dist/katex.min.css";
import mermaid from "mermaid";
import { convertFileSrc } from "@tauri-apps/api/core";

interface Props {
  content: string;
  vault: string;
  knownNotes: Set<string>;
  resolveNote: (name: string) => Promise<string | null>;
  onWikiClick: (name: string) => void;
  onTagClick: (tag: string) => void;
  onToggleTask: (index: number) => void;
}

const CALLOUT_ICON: Record<string, string> = {
  note: "✎", info: "i", tip: "★", warning: "!", danger: "‼",
  success: "✓", question: "?", quote: "❝",
};

// Configure marked once, with syntax highlighting for fenced code blocks.
marked.use(
  markedHighlight({
    highlight(code, lang) {
      if (lang === "mermaid") return code; // handled separately
      if (lang && hljs.getLanguage(lang)) {
        return hljs.highlight(code, { language: lang }).value;
      }
      return hljs.highlightAuto(code).value;
    },
  })
);
mermaid.initialize({ startOnLoad: false, theme: "dark", securityLevel: "strict" });

function extractMath(src: string, store: string[]): string {
  const push = (html: string) => {
    store.push(html);
    return `@@MATH${store.length - 1}@@`;
  };
  src = src.replace(/\$\$([\s\S]+?)\$\$/g, (_m, tex) => {
    try {
      return push(katex.renderToString(tex, { displayMode: true, throwOnError: false }));
    } catch {
      return _m;
    }
  });
  src = src.replace(/(^|[^\\$])\$([^$\n]+?)\$/g, (_m, pre, tex) => {
    try {
      return pre + push(katex.renderToString(tex, { displayMode: false, throwOnError: false }));
    } catch {
      return _m;
    }
  });
  return src;
}

// Split YAML-ish front-matter (--- … ---) off the top; return [props, body].
function extractFrontMatter(src: string): [Record<string, string>, string] {
  const m = src.match(/^---\n([\s\S]*?)\n---\n?/);
  if (!m) return [{}, src];
  const props: Record<string, string> = {};
  for (const line of m[1].split("\n")) {
    const kv = line.match(/^([\w-]+):\s*(.*)$/);
    if (kv) props[kv[1]] = kv[2];
  }
  return [props, src.slice(m[0].length)];
}

function stripFrontMatter(src: string): string {
  return src.replace(/^---\n[\s\S]*?\n---\n?/, "");
}

// Extract the section under a `# heading` (until the next same/higher heading).
function sliceHeading(src: string, heading: string): string {
  const lines = src.split("\n");
  const target = heading.trim().toLowerCase();
  let start = -1;
  let level = 0;
  for (let i = 0; i < lines.length; i++) {
    const h = lines[i].match(/^(#{1,6})\s+(.*)$/);
    if (h && h[2].trim().toLowerCase() === target) {
      start = i;
      level = h[1].length;
      break;
    }
  }
  if (start === -1) return src;
  const out = [lines[start]];
  for (let i = start + 1; i < lines.length; i++) {
    const h = lines[i].match(/^(#{1,6})\s+/);
    if (h && h[1].length <= level) break;
    out.push(lines[i]);
  }
  return out.join("\n");
}

// Extract the paragraph/line tagged with a `^blockid` marker.
function sliceBlock(src: string, blockId: string): string {
  const lines = src.split("\n");
  const marker = "^" + blockId.trim();
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trimEnd().endsWith(marker)) {
      // Include the contiguous paragraph the block belongs to.
      let start = i;
      while (start > 0 && lines[start - 1].trim() !== "") start--;
      const para = lines.slice(start, i + 1).join("\n");
      return para.replace(new RegExp("\\s*\\^" + blockId.trim() + "\\s*$"), "");
    }
  }
  return src;
}

function transformCallouts(src: string): string {
  const lines = src.split("\n");
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const head = lines[i].match(/^>\s*\[!(\w+)\]([+-]?)\s*(.*)$/i);
    if (head) {
      const type = head[1].toLowerCase();
      const title = head[3].trim() || type[0].toUpperCase() + type.slice(1);
      const body: string[] = [];
      i++;
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        body.push(lines[i].replace(/^>\s?/, ""));
        i++;
      }
      const icon = CALLOUT_ICON[type] || "✎";
      out.push(
        `<div class="callout callout-${type}"><div class="callout-title"><span class="callout-icon">${icon}</span>${title}</div><div class="callout-body">\n\n${body.join("\n")}\n\n</div></div>`
      );
    } else {
      out.push(lines[i]);
      i++;
    }
  }
  return out.join("\n");
}

function replaceImageEmbeds(src: string, vault: string): string {
  return src.replace(/!\[\[([^\]|#]+\.(?:png|jpe?g|gif|svg|webp|bmp))(?:\|([^\]]+))?\]\]/gi, (_m, name, alias) => {
    const url = convertFileSrc(`${vault}/${String(name).trim()}`);
    const w = alias ? ` width="${alias}"` : "";
    return `<img class="embed-img" src="${url}"${w} alt="${name}" />`;
  });
}

function replaceWikilinks(src: string): string {
  return src.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, target, alias) => {
    const name = String(target).trim().replace(/#.*$/, "");
    const label = (alias ? String(alias) : String(target)).trim();
    return `<a class="wikilink" data-wiki="${encodeURIComponent(name)}" href="#">${label}</a>`;
  });
}

function replaceTags(src: string): string {
  return src.replace(/(^|\s)#([A-Za-z0-9_][\w/-]*)/g, (_m, pre, tag) => {
    return `${pre}<a class="tag" data-tag="${tag}" href="#">#${tag}</a>`;
  });
}

function decodeEntities(s: string): string {
  return s
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
}

export default function Preview({
  content, vault, knownNotes, resolveNote, onWikiClick, onTagClick, onToggleTask,
}: Props) {
  const [html, setHtml] = useState("");
  const [hover, setHover] = useState<{ x: number; y: number; text: string } | null>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const hoverTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [props, body0] = extractFrontMatter(content);
      let src = body0;

      // Resolve note transclusions ![[note]] / ![[note#heading]] (1 level).
      const embedRe = /!\[\[([^\]|#]+)(?:#([^\]|]+))?(?:\|[^\]]+)?\]\]/g;
      const targets = new Map<string, string>();
      let m: RegExpExecArray | null;
      while ((m = embedRe.exec(src))) {
        if (/\.(png|jpe?g|gif|svg|webp|bmp)$/i.test(m[1])) continue;
        targets.set(m[0], `${m[1].trim()}||${(m[2] || "").trim()}`);
      }
      const resolved = new Map<string, string>();
      for (const [token, spec] of targets) {
        const [name, heading] = spec.split("||");
        const c = await resolveNote(name);
        if (c != null) {
          const clean = stripFrontMatter(c);
          const slice = heading
            ? heading.startsWith("^")
              ? sliceBlock(clean, heading.slice(1))
              : sliceHeading(clean, heading)
            : clean;
          resolved.set(token, slice);
        }
      }
      src = src.replace(embedRe, (tok, name) => {
        if (/\.(png|jpe?g|gif|svg|webp|bmp)$/i.test(name)) return tok;
        const inner = resolved.get(tok);
        if (inner == null) return tok;
        return `<div class="transclusion"><div class="transclusion-title">↪ ${name.trim()}</div>\n\n${inner}\n\n</div>`;
      });

      const math: string[] = [];
      src = extractMath(src, math);
      src = transformCallouts(src);
      src = replaceImageEmbeds(src, vault);
      src = replaceWikilinks(src);
      src = replaceTags(src);

      let raw = marked.parse(src, { async: false }) as string;
      raw = raw.replace(/@@MATH(\d+)@@/g, (_m, i) => math[Number(i)] ?? "");

      // Mermaid: turn highlighted mermaid code blocks into .mermaid divs.
      raw = raw.replace(
        /<pre><code class="language-mermaid">([\s\S]*?)<\/code><\/pre>/g,
        (_m, code) => `<div class="mermaid">${decodeEntities(code)}</div>`
      );

      // Heading ids for the outline panel.
      raw = raw.replace(/<h([1-6])(?:[^>]*)>([\s\S]*?)<\/h\1>/g, (_m, lvl, inner) => {
        const slug = inner.replace(/<[^>]+>/g, "").toLowerCase().replace(/[^\w]+/g, "-").replace(/^-|-$/g, "");
        return `<h${lvl} id="h-${slug}">${inner}</h${lvl}>`;
      });

      // Interactive task checkboxes.
      let taskIdx = 0;
      raw = raw.replace(/<input([^>]*?)type="checkbox"([^>]*?)>/g, (_m, a, b) => {
        const checked = /checked/.test(a + b) ? " checked" : "";
        return `<input type="checkbox" class="task-cb" data-task="${taskIdx++}"${checked}>`;
      });

      // Front-matter properties table.
      const keys = Object.keys(props);
      if (keys.length) {
        const rows = keys
          .map((k) => `<tr><td class="prop-key">${k}</td><td>${props[k]}</td></tr>`)
          .join("");
        raw = `<table class="properties">${rows}</table>` + raw;
      }

      const clean = DOMPurify.sanitize(raw, {
        ADD_ATTR: ["data-wiki", "data-tag", "data-task", "class", "width", "target", "id"],
      });
      if (!cancelled) setHtml(clean);
    })();
    return () => {
      cancelled = true;
    };
  }, [content, vault, resolveNote]);

  // Render any Mermaid diagrams after the HTML is in the DOM.
  useEffect(() => {
    const nodes = hostRef.current?.querySelectorAll<HTMLElement>(".mermaid");
    if (nodes && nodes.length) {
      mermaid.run({ nodes: Array.from(nodes) }).catch(() => {});
    }
    // Mark missing wikilinks.
    hostRef.current?.querySelectorAll("a.wikilink").forEach((el) => {
      const name = decodeURIComponent(el.getAttribute("data-wiki") || "").toLowerCase();
      if (!knownNotes.has(name)) el.classList.add("missing");
    });
  }, [html, knownNotes]);

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = e.target as HTMLElement;
    const wiki = el.closest("a.wikilink") as HTMLElement | null;
    if (wiki) {
      e.preventDefault();
      onWikiClick(decodeURIComponent(wiki.getAttribute("data-wiki") || ""));
      return;
    }
    const tag = el.closest("a.tag") as HTMLElement | null;
    if (tag) {
      e.preventDefault();
      onTagClick(tag.getAttribute("data-tag") || "");
      return;
    }
    if (el.matches("input.task-cb")) {
      e.preventDefault();
      onToggleTask(Number(el.getAttribute("data-task")));
    }
  };

  const handleMouseOver = (e: React.MouseEvent<HTMLDivElement>) => {
    const link = (e.target as HTMLElement).closest("a.wikilink") as HTMLElement | null;
    if (!link) return;
    const name = decodeURIComponent(link.getAttribute("data-wiki") || "");
    const rect = link.getBoundingClientRect();
    clearTimeout(hoverTimer.current);
    hoverTimer.current = window.setTimeout(async () => {
      const c = await resolveNote(name);
      if (c == null) return;
      const text = c.replace(/^---\n[\s\S]*?\n---\n?/, "").trim().slice(0, 400);
      setHover({ x: rect.left, y: rect.bottom + 6, text });
    }, 450);
  };
  const handleMouseOut = (e: React.MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("a.wikilink")) {
      clearTimeout(hoverTimer.current);
      setHover(null);
    }
  };

  return (
    <>
      <div
        className="preview"
        onClick={handleClick}
        onMouseOver={handleMouseOver}
        onMouseOut={handleMouseOut}
        ref={hostRef}
        dangerouslySetInnerHTML={{ __html: html }}
      />
      {hover && (
        <div className="hover-preview" style={{ left: hover.x, top: hover.y }}>
          {hover.text}
        </div>
      )}
    </>
  );
}
