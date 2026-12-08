import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { marked } from "marked";
import { markedHighlight } from "marked-highlight";
import hljs from "highlight.js/lib/common";
import "highlight.js/styles/atom-one-dark.css";
import DOMPurify from "dompurify";
import "katex/dist/katex.min.css";
import { convertFileSrc } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { frameSandbox, isRemote, resolveEmbed } from "../../lib/embeds";
import { loadGist, loadLinkCard, loadPdf, loadPost, loadVideoCard } from "./embedCards";

interface Props {
  content: string;
  vault: string;
  knownNotes: Set<string>;
  resolveNote: (name: string) => Promise<string | null>;
  onWikiClick: (name: string) => void;
  onTagClick: (tag: string) => void;
  onToggleTask: (index: number) => void;
  /** Whether the UI is in dark mode; drives the Mermaid diagram theme. */
  dark?: boolean;
  /** From settings: embeds load only on click. */
  memorySaver?: boolean;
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
// KaTeX and Mermaid are heavy, so they load only for notes that use them.
async function extractMath(src: string, store: string[]): Promise<string> {
  if (!/\$[^$\n]+\$|\$\$[\s\S]+?\$\$/.test(src)) return src;
  let katex: typeof import("katex").default;
  try {
    katex = (await import("katex")).default;
  } catch (e) {
    // A failed chunk must not blank the preview: show the note with the $ text as is.
    console.warn("KaTeX failed to load", e);
    return src;
  }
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

function escapeAttr(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** What an unloaded embed box shows: provider, shortened URL and the load button. */
function embedPlaceholder(provider: string, url: string): string {
  const short = url.length > 60 ? url.slice(0, 57) + "…" : url;
  return `<div class="embed-placeholder"><div class="embed-card-title">${escapeAttr(
    provider
  )}</div><div class="embed-card-host">${escapeAttr(
    short
  )}</div><button class="embed-load">Carica ${escapeAttr(provider)}</button></div>`;
}

/** Render ```embed blocks. Runs before marked, so the fence never reaches it. */
function replaceEmbedBlocks(src: string, vault: string, nonce: string): string {
  return src.replace(/^```embed[ \t]*\n([\s\S]*?)^```[ \t]*$/gm, (_m, body) => {
    const lines = String(body)
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    if (!lines.length) return "";
    // An `html` first line means the rest is user HTML, not a URL.
    if (lines[0].toLowerCase() === "html") {
      const html = lines.slice(1).join("\n");
      return `<div class="embed-box embed-video" data-embed-nonce="${nonce}" data-embed-html="${escapeAttr(html)}">${embedPlaceholder(
        "HTML",
        "Codice HTML della nota"
      )}</div>`;
    }
    const r = resolveEmbed(lines[0], (p) => convertFileSrc(`${vault}/${p}`));
    if (!r) {
      return `<div class="embed-card embed-invalid">Embed non valido: ${escapeAttr(lines[0])}</div>`;
    }
    const cls = `embed-box embed-${r.aspect}`;
    if (r.kind === "iframe" || r.kind === "pdf") {
      // A remote PDF is framed from a local copy (see fillEmbed), never from its site.
      const remotePdf = r.kind === "pdf" && isRemote(r) ? " data-embed-pdf" : "";
      return `<div class="${cls}" data-embed-nonce="${nonce}" data-embed-src="${escapeAttr(
        r.src
      )}" data-embed-sandbox="${frameSandbox(r)}"${remotePdf}>${embedPlaceholder(
        r.provider,
        lines[0]
      )}</div>`;
    }
    // Cards are filled in after render, from data-embed-url (see fillCard).
    if (r.kind === "post") {
      return `<div class="embed-card embed-post" data-embed-nonce="${nonce}" data-embed-url="${escapeAttr(
        r.href
      )}" data-embed-post="${escapeAttr(r.src)}"></div>`;
    }
    if (r.kind === "gist") {
      return `<div class="embed-card embed-gist" data-embed-nonce="${nonce}" data-embed-url="${escapeAttr(
        r.href
      )}" data-embed-gist="${escapeAttr(r.src)}"></div>`;
    }
    const card = `<div class="embed-card ${
      r.kind === "video-card" ? "embed-video-card" : "embed-link"
    }" data-embed-nonce="${nonce}" data-embed-url="${escapeAttr(r.href)}"${
      r.kind === "video-card" ? ` data-embed-thumb="${escapeAttr(r.src)}"` : ""
    }></div>`;
    if (!r.src || r.kind === "video-card") return card;
    // Unknown domain: CSP frame-src would block it in a frame, so it opens outside.
    // The click goes through the Preview's link handler (openUrl, http(s) only).
    return `<div class="embed-unknown">${card}<a class="embed-load" href="${escapeAttr(
      r.href
    )}">Apri nel browser</a></div>`;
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

/**
 * Build the iframe for an embed placeholder. Iframes are created here, never
 * parsed from note markup, so a hand-written <iframe> in a note cannot load
 * anything: it is dropped by the sanitizer along with every other iframe.
 */
function fillEmbed(box: HTMLElement, nonce: string) {
  if (box.querySelector("iframe")) return; // already done
  // A note can write <div data-embed-src="..."> by hand, and the attribute
  // survives sanitisation. Only placeholders stamped with this render's nonce
  // — which note text cannot guess — are honoured.
  if (box.getAttribute("data-embed-nonce") !== nonce) {
    box.remove();
    return;
  }
  const frame = document.createElement("iframe");
  frame.loading = "lazy";
  const html = box.getAttribute("data-embed-html");
  if (html !== null) {
    // User-authored HTML: scripts may run, but without allow-same-origin they
    // get an opaque origin and cannot reach the app or its Tauri bridge.
    frame.setAttribute("sandbox", "allow-scripts");
    frame.srcdoc = html;
  } else {
    const src = box.getAttribute("data-embed-src");
    if (!src) return;
    if (box.hasAttribute("data-embed-pdf")) return void loadPdf(box, src);
    // Defence in depth: even with a valid nonce, never load a URL the provider
    // allowlist would not have produced.
    if (!/^https?:\/\//i.test(src) && !src.startsWith("asset:")) return;
    // Chosen at render time from the note's link (see frameSandbox); missing means strictest.
    frame.setAttribute("sandbox", box.getAttribute("data-embed-sandbox") ?? "");
    frame.setAttribute("allow", "fullscreen; clipboard-write");
    frame.setAttribute("allowfullscreen", "");
    frame.src = src;
  }
  box.replaceChildren(frame);
}

/** Start loading a card placeholder this render emitted; once per placeholder. */
function fillCard(box: HTMLElement, nonce: string) {
  if (box.hasAttribute("data-card")) return;
  const href = box.getAttribute("data-embed-url") ?? "";
  // Same nonce rule as fillEmbed: hand-written placeholders fetch nothing.
  if (box.getAttribute("data-embed-nonce") !== nonce || !/^https?:\/\//i.test(href)) {
    box.remove();
    return;
  }
  box.setAttribute("data-card", "");
  const post = box.getAttribute("data-embed-post");
  if (post) return void loadPost(box, post, href);
  const gist = box.getAttribute("data-embed-gist");
  if (gist) return void loadGist(box, gist, href);
  const thumb = box.getAttribute("data-embed-thumb");
  void (thumb ? loadVideoCard(box, href, thumb) : loadLinkCard(box, href));
}

function embedKey(box: HTMLElement, index: number): string {
  return `${index}:${box.getAttribute("data-embed-src") ?? box.getAttribute("data-embed-html")}`;
}

export default function Preview({
  content, vault, knownNotes, resolveNote, onWikiClick, onTagClick, onToggleTask, dark = true,
  memorySaver = false,
}: Props) {
  // Unguessable marker for placeholders this component emitted, so markup that
  // merely looks like an embed cannot get an iframe built for it.
  const nonce = useMemo(() => {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  }, []);
  const [html, setHtml] = useState("");
  const [hover, setHover] = useState<{ x: number; y: number; text: string } | null>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  // Embeds the user clicked, as "index:source". Editing the note rebuilds the
  // DOM, and these come back loaded while every other embed stays a placeholder.
  const loadedEmbeds = useRef(new Set<string>());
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

      src = replaceEmbedBlocks(src, vault, nonce);
      const math: string[] = [];
      src = await extractMath(src, math);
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

      // Interactive task checkboxes. Bug fix: previously every checkbox in the
      // rendered HTML was numbered, so a hand-written <input type="checkbox">
      // (or one appearing before the task list) offset the indices and clicks
      // toggled the wrong item. Now we only number GFM task-list checkboxes,
      // which marked marks with the `disabled` attribute; plain checkboxes are
      // left untouched and consume no index.
      let taskIdx = 0;
      raw = raw.replace(/<input([^>]*?)type="checkbox"([^>]*?)>/g, (m, a, b) => {
        const attrs = a + b;
        if (!/\bdisabled/.test(attrs)) return m;
        const checked = /checked/.test(attrs) ? " checked" : "";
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
        // No iframes survive sanitisation: embeds are emitted as placeholder
        // divs and turned into iframes below, in code we control. Letting
        // iframes through here would also let an <iframe src> written by hand
        // in a note load any site, bypassing the provider allowlist and the
        // confirmation prompt for unknown domains.
        ADD_ATTR: [
          "data-wiki", "data-tag", "data-task", "class", "width", "target", "id",
          "data-embed-url", "data-embed-src", "data-embed-nonce", "data-embed-sandbox",
          "data-embed-html", "data-embed-thumb", "data-embed-gist", "data-embed-post", "data-embed-pdf", "rel",
        ],
      });
      if (!cancelled) setHtml(clean);
    })();
    return () => {
      cancelled = true;
    };
  }, [content, vault, resolveNote, nonce]);

  // Before paint, so a card already known never shows an empty box. Cards are
  // not iframes: they load whatever memory saver says.
  useLayoutEffect(() => {
    hostRef.current
      ?.querySelectorAll<HTMLElement>(".embed-link, .embed-video-card, .embed-gist, .embed-post")
      .forEach((el) => fillCard(el, nonce));
  }, [html, nonce]);

  // Render any Mermaid diagrams after the HTML is in the DOM.
  useEffect(() => {
    const nodes = hostRef.current?.querySelectorAll<HTMLElement>(".mermaid");
    if (nodes && nodes.length) {
      // Initialising again before each run is the supported way to follow the UI theme.
      import("mermaid")
        .then(({ default: mermaid }) => {
          if (!nodes[0].isConnected) return; // the note changed while the chunk loaded
          mermaid.initialize({
            startOnLoad: false,
            theme: dark ? "dark" : "default",
            securityLevel: "strict",
            // Mermaid 12 changed the default layout and look: keep existing diagrams as they were.
            layout: "dagre",
            look: "classic",
          });
          return mermaid.run({ nodes: Array.from(nodes) });
        })
        .catch(() => {});
    }
    // Mark missing wikilinks.
    hostRef.current?.querySelectorAll("a.wikilink").forEach((el) => {
      const name = decodeURIComponent(el.getAttribute("data-wiki") || "").toLowerCase();
      if (!knownNotes.has(name)) el.classList.add("missing");
    });
    // With memory saver on, embeds load on click only: restore those the user
    // already loaded. Off, every embed loads. Turning it on later leaves
    // frames already loaded in place.
    hostRef.current
      ?.querySelectorAll<HTMLElement>("[data-embed-src], [data-embed-html]")
      .forEach((el, i) => {
        if (!memorySaver || loadedEmbeds.current.has(embedKey(el, i))) fillEmbed(el, nonce);
      });
  }, [html, knownNotes, nonce, dark, memorySaver]);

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
    // Any http(s) link opens in the system browser. Letting the webview
    // navigate away would put a remote page where the app used to be, which is
    // the shape of Obsidian's window.open RCE; other schemes are ignored.
    const link = el.closest("a[href]") as HTMLAnchorElement | null;
    if (link && !link.classList.contains("wikilink") && !link.classList.contains("tag")) {
      const href = link.getAttribute("href") || "";
      e.preventDefault();
      if (/^https?:\/\//i.test(href)) void openUrl(href).catch(() => {});
      return;
    }

    // Embed placeholder: the iframe is only created by this click.
    const embed = el.closest("button.embed-load")?.closest<HTMLElement>(
      "[data-embed-src], [data-embed-html]"
    );
    if (embed) {
      e.preventDefault();
      const all = Array.from(
        hostRef.current?.querySelectorAll<HTMLElement>("[data-embed-src], [data-embed-html]") ?? []
      );
      loadedEmbeds.current.add(embedKey(embed, all.indexOf(embed)));
      fillEmbed(embed, nonce);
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
