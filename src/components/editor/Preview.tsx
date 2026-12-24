import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { marked } from "marked";
import { markedHighlight } from "marked-highlight";
import hljs from "highlight.js/lib/common";
import "highlight.js/styles/atom-one-dark.css";
import DOMPurify from "dompurify";
import "katex/dist/katex.min.css";
import { convertFileSrc } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { EMBED_FENCE, frameSandbox, lastFenceEnd, resolveEmbed, type ResolvedEmbed } from "../../lib/embeds";
import { maskCode } from "../../lib/codeMask";
import { headingSlugs } from "../../lib/headings";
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
  /** The note shown: relative image paths start from its folder. */
  path?: string;
}

// Edits closer than this to the last rebuild count as typing.
const TYPING_GAP_MS = 300;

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
  // As in Pandoc, so prices stay text: no space just inside the two $, no digit after.
  src = src.replace(/(^|[^\\$])\$(?!\s)([^$\n]*[^$\s])\$(?!\d)/g, (_m, pre, tex) => {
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
      const para = lines.slice(start, i + 1).join("\n").trimEnd();
      return para.slice(0, -marker.length).trimEnd();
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

// In the [[...]] patterns below a name holds no "[": otherwise each "[[" never
// closed reads the rest of the line, and a crafted note takes seconds.
function replaceImageEmbeds(src: string, vault: string): string {
  return src.replace(/!\[\[([^[\]|#\n]+\.(?:png|jpe?g|gif|svg|webp|bmp))(?:\|([^[\]\n]+))?\]\]/gi, (_m, name, alias) => {
    const url = convertFileSrc(`${vault}/${String(name).trim()}`, "vault");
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

/**
 * What a placeholder stands for, worked out from the note's ```embed block.
 * The DOM only carries the id: markup can be folded into a placeholder (an
 * unclosed tag on the line before swallows it, and the first copy of a
 * repeated attribute wins), so nothing an embed loads is ever read from it.
 */
type Embed = { key: string } & ({ html: string } | (ResolvedEmbed & { sandbox: string }));
type Embeds = Map<string, Embed>;

/** Render ```embed blocks into `embeds`. Runs before marked, so the fence never reaches it. */
function replaceEmbedBlocks(src: string, vault: string, nonce: string, embeds: Embeds): string {
  let frames = 0;
  // Ids are unguessable per render, so a placeholder written by hand matches nothing.
  const add = (e: Embed) => {
    const id = `${nonce}-${embeds.size}`;
    embeds.set(id, e);
    return `data-embed-id="${id}"`;
  };
  const end = lastFenceEnd(src);
  const closed = src.slice(0, end).replace(EMBED_FENCE, (_m, body) => {
    const lines = String(body)
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    if (!lines.length) return "";
    // An `html` first line means the rest is user HTML, not a URL.
    if (lines[0].toLowerCase() === "html") {
      const html = lines.slice(1).join("\n");
      // "index:source": a frame the user loaded stays loaded while the note is edited.
      const attr = add({ html, key: `${frames++}:${html}` });
      return `<div class="embed-box embed-video" ${attr}>${embedPlaceholder("HTML", "Codice HTML della nota")}</div>`;
    }
    const r = resolveEmbed(lines[0], (p) => convertFileSrc(`${vault}/${p}`));
    if (!r) {
      return `<div class="embed-card embed-invalid">Embed non valido: ${escapeAttr(lines[0])}</div>`;
    }
    const attr = add({ ...r, sandbox: frameSandbox(r), key: `${frames}:${r.src}` });
    if (r.kind === "iframe" || r.kind === "pdf") {
      frames++;
      return `<div class="embed-box embed-${r.aspect}" ${attr}>${embedPlaceholder(r.provider, lines[0])}</div>`;
    }
    // Cards are filled in after render (see fillCard).
    if (r.kind === "post") return `<div class="embed-card embed-post" ${attr}></div>`;
    if (r.kind === "gist") return `<div class="embed-card embed-gist" ${attr}></div>`;
    const card = `<div class="embed-card ${
      r.kind === "video-card" ? "embed-video-card" : "embed-link"
    }" ${attr}></div>`;
    if (!r.src || r.kind === "video-card") return card;
    // Unknown domain: CSP frame-src would block it in a frame, so it opens outside.
    // The click goes through the Preview's link handler (openUrl, http(s) only).
    return `<div class="embed-unknown">${card}<a class="embed-load" href="${escapeAttr(
      r.href
    )}">Apri nel browser</a></div>`;
  });
  return closed + src.slice(end);
}

function replaceWikilinks(src: string): string {
  return src.replace(/\[\[([^[\]|\n]+)(?:\|([^[\]\n]+))?\]\]/g, (_m, target, alias) => {
    const name = String(target).trim().replace(/#.*$/, "");
    const label = (alias ? String(alias) : String(target)).trim();
    return `<a class="wikilink" data-wiki="${encodeURIComponent(name)}" href="#">${label}</a>`;
  });
}

function replaceTags(src: string): string {
  // The same letters as `note_tags` in the backend, accents included.
  return src.replace(/(^|\s)#([A-Za-z0-9_][\p{L}\p{M}\p{N}_/-]*)/gu, (_m, pre, tag) => {
    return `${pre}<a class="tag" data-tag="${tag}" href="#">#${tag}</a>`;
  });
}

function decodeEntities(s: string): string {
  return s
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
}

/**
 * The placeholders this render emitted, with what each stands for. Markup
 * with an unknown or repeated id is dropped: it is not one of ours.
 */
function placeholders(host: HTMLElement | null, embeds: Embeds): [HTMLElement, Embed][] {
  const out: [HTMLElement, Embed][] = [];
  const seen = new Set<string>();
  host?.querySelectorAll<HTMLElement>("[data-embed-id]").forEach((el) => {
    const id = el.getAttribute("data-embed-id") ?? "";
    const e = embeds.get(id);
    if (!e || seen.has(id)) return void el.remove();
    seen.add(id);
    out.push([el, e]);
  });
  return out;
}

const isFrame = (e: Embed) => "html" in e || e.kind === "iframe" || e.kind === "pdf";

/**
 * Build the iframe for an embed placeholder. Iframes are created here, never
 * parsed from note markup, so a hand-written <iframe> in a note cannot load
 * anything: it is dropped by the sanitizer along with every other iframe.
 */
function fillEmbed(box: HTMLElement, e: Embed) {
  if (box.querySelector("iframe")) return; // already done
  const frame = document.createElement("iframe");
  frame.loading = "lazy";
  if ("html" in e) {
    // User-authored HTML: scripts may run, but without allow-same-origin they
    // get an opaque origin and cannot reach the app or its Tauri bridge.
    frame.setAttribute("sandbox", "allow-scripts");
    frame.srcdoc = e.html;
  } else {
    // A PDF is framed only from a file Rust checked: a copy in the app cache.
    if (e.kind === "pdf") return void loadPdf(box, e.href);
    // Defence in depth: never load a URL the provider allowlist would not have produced.
    if (!/^https?:\/\//i.test(e.src) && !e.src.startsWith("asset:")) return;
    // Chosen from the note's link (see frameSandbox).
    frame.setAttribute("sandbox", e.sandbox);
    frame.setAttribute("allow", "fullscreen; clipboard-write");
    frame.setAttribute("allowfullscreen", "");
    frame.src = e.src;
  }
  box.replaceChildren(frame);
}

/** Start loading a card placeholder this render emitted; once per placeholder. */
function fillCard(box: HTMLElement, e: Embed) {
  if (box.hasAttribute("data-card") || "html" in e || isFrame(e)) return;
  if (!/^https?:\/\//i.test(e.href)) return void box.remove();
  box.setAttribute("data-card", "");
  if (e.kind === "post") return void loadPost(box, e.src, e.href);
  if (e.kind === "gist") return void loadGist(box, e.src, e.href);
  void (e.kind === "video-card" ? loadVideoCard(box, e.href, e.src) : loadLinkCard(box, e.href));
}

// The markup each top-level node had when inserted, with embed ids swapped for keys.
const markup = new WeakMap<Node, string>();
// The embed key of each placeholder when inserted; undefined for one that is not ours.
const placeholderKey = new WeakMap<Element, string | undefined>();
const placeholderEls = (e: Element) =>
  [e, ...e.querySelectorAll("[data-embed-id]")].filter((x) => x.hasAttribute("data-embed-id"));

/**
 * Show `html` in `host`, keeping top-level nodes whose markup did not change.
 * WebKit reloads an iframe that leaves the document, so a frame stays loaded
 * only if its node is never removed; a block moved elsewhere still reloads.
 */
function patchHtml(host: HTMLElement, html: string, embeds: Embeds) {
  const tpl = document.createElement("template");
  tpl.innerHTML = html;
  const sig = (n: Node) =>
    n instanceof Element
      ? n.outerHTML.replace(/data-embed-id="([^"]*)"/g, (_m, id) => `data-embed-key="${embeds.get(id)?.key ?? id}"`)
      : `${n.nodeType}:${n.textContent}`;
  const old = new Map<string, Node[]>();
  for (const n of host.childNodes) {
    const k = markup.get(n);
    if (k === undefined) continue;
    const same = old.get(k);
    if (same) same.push(n);
    else old.set(k, [n]);
  }
  const next = [...tpl.content.childNodes].map((n) => {
    const k = sig(n);
    const kept = old.get(k)?.shift();
    markup.set(kept ?? n, k);
    if (!(n instanceof Element)) return kept ?? n;
    const fresh = placeholderEls(n);
    if (!(kept instanceof Element)) {
      for (const e of fresh) placeholderKey.set(e, embeds.get(e.getAttribute("data-embed-id")!)?.key);
      return n;
    }
    // Give the kept placeholders this render's ids, matched by key: some were removed
    // after insertion (hand-written fakes, bad links), so positions no longer line up.
    const ids = new Map<string | undefined, string[]>();
    for (const e of fresh) {
      const key = embeds.get(e.getAttribute("data-embed-id")!)?.key;
      ids.set(key, [...(ids.get(key) ?? []), e.getAttribute("data-embed-id")!]);
    }
    for (const e of placeholderEls(kept)) {
      const id = ids.get(placeholderKey.get(e))?.shift();
      if (id && placeholderKey.get(e) !== undefined) e.setAttribute("data-embed-id", id);
      else e.remove();
    }
    return kept;
  });
  const keep = new Set(next);
  for (const n of [...host.childNodes]) if (!keep.has(n)) n.remove();
  // A cursor, not childNodes[i]: that one recounts from the start after each insertion.
  let at = host.firstChild;
  for (const n of next) {
    if (n === at) at = at.nextSibling;
    else host.insertBefore(n, at);
  }
}

function newNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export default function Preview({
  content, vault, knownNotes, resolveNote, onWikiClick, onTagClick, onToggleTask, dark = true,
  memorySaver = false, path,
}: Props) {
  const [html, setHtml] = useState("");
  const [hover, setHover] = useState<{ x: number; y: number; text: string } | null>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  // What the placeholders in `html` stand for; replaced together with it.
  const embedsRef = useRef<Embeds>(new Map());
  // Embeds the user clicked, as "index:source". Editing the note rebuilds the
  // DOM, and these come back loaded while every other embed stays a placeholder.
  const loadedEmbeds = useRef(new Set<string>());
  const hoverTimer = useRef<number | undefined>(undefined);
  const lastBuild = useRef(-Infinity);

  useEffect(() => {
    let cancelled = false;
    const build = async () => {
      lastBuild.current = performance.now();
      const [props, body] = extractFrontMatter(content);
      const noteCode = maskCode(body);
      let src = noteCode.text;

      // Resolve note transclusions ![[note]] / ![[note#heading]] (1 level).
      const embedRe = /!\[\[([^[\]|#\n]+)(?:#([^[\]|\n]+))?(?:\|[^[\]\n]+)?\]\]/g;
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
      src = noteCode.restore(src);

      const embeds: Embeds = new Map();
      src = replaceEmbedBlocks(src, vault, newNonce(), embeds);
      const code = maskCode(src); // again: embedded notes bring their own
      const math: string[] = [];
      src = await extractMath(code.text, math);
      src = transformCallouts(src);
      src = replaceImageEmbeds(src, vault);
      src = replaceWikilinks(src);
      src = code.restore(replaceTags(src));

      let raw = marked.parse(src, { async: false }) as string;
      raw = raw.replace(/@@MATH(\d+)@@/g, (_m, i) => math[Number(i)] ?? "");

      // Mermaid: turn highlighted mermaid code blocks into .mermaid divs.
      raw = raw.replace(
        /<pre><code class="language-mermaid">([^<]*)<\/code><\/pre>/g,
        (_m, code) => `<div class="mermaid">${decodeEntities(code)}</div>`
      );

      // Interactive task checkboxes. Bug fix: previously every checkbox in the
      // rendered HTML was numbered, so a hand-written <input type="checkbox">
      // (or one appearing before the task list) offset the indices and clicks
      // toggled the wrong item. Now we only number GFM task-list checkboxes,
      // which marked marks with the `disabled` attribute; plain checkboxes are
      // left untouched and consume no index. The index is the one toggleTaskAt
      // counts in this note, so tasks of an embedded note stay disabled, unnumbered.
      const doc = document.createElement("template");
      doc.innerHTML = raw;
      // Heading ids for the outline panel (same slug as useOutline).
      // Those of an embedded note are not in the outline.
      const slugOf = headingSlugs();
      for (const h of doc.content.querySelectorAll("h1, h2, h3, h4, h5, h6")) {
        if (!h.closest(".transclusion")) h.id = "h-" + slugOf(h.textContent ?? "");
      }
      let taskIdx = 0;
      for (const cb of doc.content.querySelectorAll<HTMLInputElement>('input[type="checkbox"][disabled]')) {
        if (cb.closest(".transclusion")) continue;
        cb.removeAttribute("disabled");
        cb.className = "task-cb";
        cb.setAttribute("data-task", String(taskIdx++));
      }
      // `![](img.png)`, as a paste writes it: a file next to the note, served from the vault.
      const dir = path ? path.slice(0, path.lastIndexOf("/")) : vault;
      for (const img of doc.content.querySelectorAll("img")) {
        const src = img.getAttribute("src");
        // A scheme (https:, data:, vault:…), an absolute path or an anchor is not relative.
        if (!src || /^(?:[a-z][a-z0-9+.-]*:|[/#])/i.test(src)) continue;
        try {
          img.setAttribute("src", convertFileSrc(`${dir}/${decodeURIComponent(src)}`, "vault"));
        } catch {
          /* a malformed %-escape: leave the src as written */
        }
      }
      raw = doc.innerHTML;

      // Front-matter properties table.
      const keys = Object.keys(props);
      if (keys.length) {
        const rows = keys
          .map((k) => `<tr><td class="prop-key">${k}</td><td>${props[k]}</td></tr>`)
          .join("");
        raw = `<table class="properties">${rows}</table>` + raw;
      }

      const clean = DOMPurify.sanitize(raw, {
        // DOMPurify's default list plus vault:, where macOS serves vault images (Rust checks which).
        ALLOWED_URI_REGEXP:
          /^(?:(?:(?:f|ht)tps?|mailto|tel|callto|sms|cid|xmpp|matrix|vault):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i,
        // A note's CSS would reach the whole app, and its forms have nowhere to go.
        // Inline styles stay (KaTeX, colours): `contain: paint` keeps them in the preview.
        FORBID_TAGS: ["style", "form"],
        // No iframes survive sanitisation: embeds are emitted as placeholder
        // divs and turned into iframes below, in code we control. Letting
        // iframes through here would also let an <iframe src> written by hand
        // in a note load any site, bypassing the provider allowlist and the
        // confirmation prompt for unknown domains.
        ADD_ATTR: [
          "data-wiki", "data-tag", "data-task", "class", "width", "target", "id",
          "data-embed-id", "rel",
        ],
      });
      if (!cancelled) {
        embedsRef.current = embeds;
        setHtml(clean);
      }
    };
    // A rebuild parses the whole note and rereads its transclusions: while the
    // user types, wait for a pause; a first render or a new note goes at once.
    const typing = performance.now() - lastBuild.current < TYPING_GAP_MS;
    const timer = typing ? window.setTimeout(build, TYPING_GAP_MS / 2) : undefined;
    if (!typing) void build();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [content, vault, resolveNote, path]);

  // Before paint, so a card already known never shows an empty box. Cards are
  // not iframes: they load whatever memory saver says.
  useLayoutEffect(() => {
    if (hostRef.current) patchHtml(hostRef.current, html, embedsRef.current);
    for (const [el, e] of placeholders(hostRef.current, embedsRef.current)) fillCard(el, e);
  }, [html]);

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
      const name = decodeURIComponent(el.getAttribute("data-wiki") || "").toLowerCase().replace(/\.md$/, "");
      el.classList.toggle("missing", !knownNotes.has(name));
    });
    // With memory saver on, embeds load on click only: restore those the user
    // already loaded. Off, every embed loads. Turning it on later leaves
    // frames already loaded in place.
    for (const [el, e] of placeholders(hostRef.current, embedsRef.current)) {
      if (isFrame(e) && (!memorySaver || loadedEmbeds.current.has(e.key))) fillEmbed(el, e);
    }
  }, [html, knownNotes, dark, memorySaver]);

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
    const box = el.closest("button.embed-load")?.closest<HTMLElement>("[data-embed-id]");
    const embed = box && embedsRef.current.get(box.getAttribute("data-embed-id") ?? "");
    if (box && embed && isFrame(embed)) {
      e.preventDefault();
      loadedEmbeds.current.add(embed.key);
      fillEmbed(box, embed);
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
      />
      {hover && (
        <div className="hover-preview" style={{ left: hover.x, top: hover.y }}>
          {hover.text}
        </div>
      )}
    </>
  );
}
