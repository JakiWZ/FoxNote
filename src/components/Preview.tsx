import { useMemo } from "react";
import { marked } from "marked";
import DOMPurify from "dompurify";
import katex from "katex";
import "katex/dist/katex.min.css";
import { convertFileSrc } from "@tauri-apps/api/core";

interface Props {
  content: string;
  vault: string;
  knownNotes: Set<string>;
  onWikiClick: (name: string) => void;
  onTagClick: (tag: string) => void;
  onToggleTask: (index: number) => void;
}

const CALLOUT_ICON: Record<string, string> = {
  note: "✎",
  info: "i",
  tip: "★",
  warning: "!",
  danger: "‼",
  success: "✓",
  question: "?",
  quote: "❝",
};

// Render $…$ / $$…$$ to KaTeX HTML, stashing behind tokens so Markdown
// parsing can't mangle the output.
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

// Convert Obsidian callouts (> [!type] title \n > body) into styled blocks.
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
        `<div class="callout callout-${type}"><div class="callout-title"><span class="callout-icon">${icon}</span>${title}</div><div class="callout-body">\n\n${body.join(
          "\n"
        )}\n\n</div></div>`
      );
    } else {
      out.push(lines[i]);
      i++;
    }
  }
  return out.join("\n");
}

function replaceEmbeds(src: string, vault: string): string {
  // ![[image.ext]] → inline image; ![[note]] → transclusion placeholder link.
  return src.replace(/!\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, target, alias) => {
    const name = String(target).trim();
    if (/\.(png|jpe?g|gif|svg|webp|bmp)$/i.test(name)) {
      const src = convertFileSrc(`${vault}/${name}`);
      const w = alias ? ` width="${alias}"` : "";
      return `<img class="embed-img" src="${src}"${w} alt="${name}" />`;
    }
    const enc = encodeURIComponent(name.replace(/\.md$/, ""));
    return `<a class="wikilink embed-note" data-wiki="${enc}" href="#">↪ ${name}</a>`;
  });
}

function replaceWikilinks(src: string): string {
  return src.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, target, alias) => {
    const name = String(target).trim().replace(/#.*$/, "");
    const label = (alias ? String(alias) : String(target)).trim();
    const enc = encodeURIComponent(name);
    return `<a class="wikilink" data-wiki="${enc}" href="#">${label}</a>`;
  });
}

function replaceTags(src: string): string {
  // #tag but not headings (line start "# ") nor inside words/URLs.
  return src.replace(/(^|\s)#([A-Za-z0-9_][\w/-]*)/g, (_m, pre, tag) => {
    return `${pre}<a class="tag" data-tag="${tag}" href="#">#${tag}</a>`;
  });
}

export default function Preview({
  content,
  vault,
  knownNotes,
  onWikiClick,
  onTagClick,
  onToggleTask,
}: Props) {
  const html = useMemo(() => {
    const math: string[] = [];
    let src = extractMath(content, math);
    src = transformCallouts(src);
    src = replaceEmbeds(src, vault);
    src = replaceWikilinks(src);
    src = replaceTags(src);

    marked.setOptions({ gfm: true, breaks: false });
    let raw = marked.parse(src, { async: false }) as string;

    // Restore math tokens.
    raw = raw.replace(/@@MATH(\d+)@@/g, (_m, i) => math[Number(i)] ?? "");

    // Add slug ids to headings so the outline panel can scroll to them.
    raw = raw.replace(/<h([1-6])>([\s\S]*?)<\/h\1>/g, (_m, lvl, inner) => {
      const slug = inner
        .replace(/<[^>]+>/g, "")
        .toLowerCase()
        .replace(/[^\w]+/g, "-")
        .replace(/^-|-$/g, "");
      return `<h${lvl} id="h-${slug}">${inner}</h${lvl}>`;
    });

    // Make task checkboxes interactive with an ordered index.
    let taskIdx = 0;
    raw = raw.replace(/<input([^>]*?)type="checkbox"([^>]*?)>/g, (_m, a, b) => {
      const checked = /checked/.test(a + b) ? " checked" : "";
      return `<input type="checkbox" class="task-cb" data-task="${taskIdx++}"${checked}>`;
    });

    return DOMPurify.sanitize(raw, {
      ADD_ATTR: ["data-wiki", "data-tag", "data-task", "class", "width", "target"],
      ADD_TAGS: ["math", "semantics", "annotation", "mrow", "mi", "mo", "mn", "msup", "mfrac"],
    });
  }, [content, vault]);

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
      onToggleTask(Number((el as HTMLElement).getAttribute("data-task")));
    }
  };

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
