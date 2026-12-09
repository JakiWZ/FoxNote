// Link and video cards for embeds that cannot be framed. Shared by Preview and
// Live. Everything from the remote page goes in through textContent; the only
// image accepted is a data: URL the Rust side already fetched.
import { convertFileSrc } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import hljs from "highlight.js/lib/common";
import "highlight.js/styles/atom-one-dark.css";
import { embedCard, embedGist, embedPdf, embedPost, vaultPdf, type Card, type GistFile, type Post } from "../../lib/api";

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string) {
  const node = document.createElement(tag);
  node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function hostOf(href: string): string {
  try {
    return new URL(href).hostname;
  } catch {
    return "";
  }
}

/** Open in the system browser: the webview itself never navigates away. */
function openOnClick(node: HTMLElement, href: string) {
  node.addEventListener("click", (e) => {
    e.preventDefault();
    // Preview also opens any clicked link: stop here so it opens once.
    e.stopPropagation();
    if (/^https?:\/\//i.test(href)) void openUrl(href).catch(() => {});
  });
}

function image(src: string | null | undefined): HTMLImageElement | null {
  if (!src?.startsWith("data:image/")) return null;
  const img = el("img", "embed-card-img");
  img.src = src;
  img.alt = "";
  return img;
}

function skeleton(box: HTMLElement) {
  box.replaceChildren(el("div", "embed-card-skeleton"));
}

const isHttp = (href: string) => /^https?:\/\//i.test(href);

/** A link that opens `href` in the system browser. */
export function browserLink(cls: string, text: string, href: string) {
  const a = el("a", cls, text);
  a.href = href;
  openOnClick(a, href);
  return a;
}

/** Fill `box` with the card for `href`, or the generic fallback when `card` is null. */
export function renderLinkCard(box: HTMLElement, card: Card | null, href: string): void {
  const body = el("div", "embed-card-body");
  // Only http(s) becomes a link; anything else is shown as text, without remote data.
  if (!isHttp(href)) {
    body.append(el("div", "embed-card-title", "Anteprima non disponibile"), el("div", "embed-card-note", href));
    box.replaceChildren(body);
    return;
  }
  body.append(browserLink("embed-card-title", card ? card.title || href : "Anteprima non disponibile", href));
  if (!card) {
    body.append(browserLink("embed-card-link", href, href));
    box.replaceChildren(body);
    return;
  }
  if (card.description) body.append(el("div", "embed-card-desc", card.description));
  const host = hostOf(href);
  body.append(el("div", "embed-card-site", [...new Set([card.site, host])].filter(Boolean).join(" · ")));
  const img = image(card.image);
  box.replaceChildren(...(img ? [img, body] : [body]));
}

// One request per URL per session: Preview rebuilds its HTML on every keystroke
// and Live rebuilds widgets on cursor moves and scrolling. A failure is kept for
// FAILURE_TTL only, so cards come back once the network does (e.g. after sleep).
// shortcut: keeps at most CACHE_MAX entries (images ~100 KB each), oldest out first.
const CACHE_MAX = 100;
const FAILURE_TTL = 30_000;
const pending = new Map<string, Promise<unknown>>();
const settled = new Map<string, unknown>();

/** One `load()` per `key`; a failure is remembered as null for FAILURE_TTL. */
function fetchOnce<T>(key: string, load: () => Promise<T>): Promise<T | null> {
  let p = pending.get(key) as Promise<T | null> | undefined;
  if (!p) {
    const mine: Promise<T | null> = load()
      .catch(() => null)
      .then((value) => {
        // Only this very attempt may write or forget: the cache may have been reset or refilled since.
        if (pending.get(key) !== mine) return value;
        settled.set(key, value);
        if (value === null) {
          setTimeout(() => {
            if (pending.get(key) !== mine) return;
            pending.delete(key);
            settled.delete(key);
          }, FAILURE_TTL);
        }
        return value;
      });
    p = mine;
    pending.set(key, p);
    if (pending.size > CACHE_MAX) {
      const oldest = pending.keys().next().value as string;
      pending.delete(oldest);
      settled.delete(oldest);
    }
  }
  return p;
}

const fetchCard = (url: string) => fetchOnce(url, () => embedCard(url));

/** For tests: forget every card. */
export function resetCardCache() {
  pending.clear();
  settled.clear();
}

/** Skeleton, then the card from Rust; nothing is written once `box` has left the page. */
export async function loadLinkCard(box: HTMLElement, href: string): Promise<void> {
  // A card already known is drawn at once: no skeleton flash, no await.
  if (settled.has(href)) return renderLinkCard(box, (settled.get(href) as Card | null) ?? null, href);
  skeleton(box);
  const card = await fetchCard(href);
  if (box.isConnected) renderLinkCard(box, card, href);
}

function openButton(label: string, href: string): HTMLButtonElement {
  const btn = el("button", "embed-load", label);
  openOnClick(btn, href);
  return btn;
}

function renderVideoCard(box: HTMLElement, page: Card | null, pic: Card | null, href: string) {
  const frame = el("div", "embed-video-thumb");
  const img = image(pic?.image);
  if (img) frame.append(img);
  frame.append(el("div", "embed-play", "▶"));
  openOnClick(frame, href);
  const body = el("div", "embed-card-body");
  body.append(browserLink("embed-card-title", page?.title || "YouTube", href), openButton("Guarda su YouTube", href));
  box.replaceChildren(frame, body);
}

/** Video card: thumbnail with a play icon, the title, and «Guarda su YouTube». */
export async function loadVideoCard(box: HTMLElement, href: string, thumb: string): Promise<void> {
  const known = (settled.get(href) as Card | null | undefined) ?? null;
  if (settled.has(href) && (known?.image || settled.has(thumb))) {
    return renderVideoCard(box, known, known?.image ? known : ((settled.get(thumb) as Card | null) ?? null), href);
  }
  skeleton(box);
  const page = await fetchCard(href);
  // The page's og:image is already the thumbnail: i.ytimg only when the page gave none.
  const pic = page?.image ? page : await fetchCard(thumb);
  if (box.isConnected) renderVideoCard(box, page, pic, href);
}

// highlightAuto tries every language on the main thread: above this size it would freeze the UI.
const AUTO_DETECT_MAX = 20_000;

// Highlighted HTML per settled file: a known gist is redrawn on every keystroke and rebuild.
const highlighted = new WeakMap<GistFile, string>();

/** Fill `code` with the file's content; highlight.js escapes it, and is the only markup. */
function fillCode(code: HTMLElement, file: GistFile) {
  const known = highlighted.get(file);
  if (known !== undefined) {
    code.innerHTML = known;
    return;
  }
  const lang = file.language?.toLowerCase();
  if (lang && hljs.getLanguage(lang)) {
    code.innerHTML = hljs.highlight(file.content, { language: lang, ignoreIllegals: true }).value;
  } else if (file.content.length <= AUTO_DETECT_MAX) {
    code.innerHTML = hljs.highlightAuto(file.content).value;
  } else {
    code.textContent = file.content;
  }
  highlighted.set(file, code.innerHTML);
}

function renderGist(box: HTMLElement, files: GistFile[] | null, id: string, href: string) {
  if (!files?.length) return renderLinkCard(box, null, href);
  // gist.github.com/<id>.js has no owner: strip the suffix before telling them apart.
  const segments = new URL(href).pathname.split("/").filter(Boolean).map((p) => p.replace(/\.(js|pibb|json)$/, ""));
  const owner = segments.length > 1 ? segments[0] : "";
  const base = `https://gist.github.com/${owner && owner !== id ? `${owner}/` : ""}${id}`;
  box.replaceChildren(
    ...files.map((file) => {
      const wrap = el("div", "gist-file");
      const head = el("div", "gist-head");
      head.append(
        el("span", "gist-name", file.name),
        browserLink("gist-raw", "view raw", `${base}/raw/${encodeURIComponent(file.name)}`)
      );
      if (file.binary) {
        wrap.append(head, browserLink("gist-truncated", "File binario — apri su GitHub", href));
        return wrap;
      }
      const pre = document.createElement("pre");
      const code = el("code", "hljs");
      fillCode(code, file);
      pre.append(code);
      wrap.append(head, pre);
      if (file.truncated) wrap.append(browserLink("gist-truncated", "File troncato — apri su GitHub", href));
      return wrap;
    })
  );
}

/** The files of a gist as highlighted code; the link card when GitHub cannot be reached. */
export async function loadGist(box: HTMLElement, id: string, href: string): Promise<void> {
  const key = `gist:${id}`;
  if (settled.has(key)) return renderGist(box, settled.get(key) as GistFile[] | null, id, href);
  skeleton(box);
  const files = await fetchOnce(key, () => embedGist(id));
  if (box.isConnected) renderGist(box, files, id, href);
}

function renderPost(box: HTMLElement, post: Post | null, href: string) {
  if (!post) return renderLinkCard(box, null, href);
  const head = el("div", "post-head");
  head.append(el("span", "post-author", post.author), el("span", "post-handle", post.handle));
  const body = el("div", "embed-card-body");
  body.append(head, el("div", "post-text", post.text));
  if (post.date) body.append(el("div", "post-date", post.date));
  if (isHttp(href)) body.append(openButton("Apri su X", href));
  box.replaceChildren(body);
}

/** An X post as a local card; the link card when X cannot be reached. `url` is the clean post URL. */
export async function loadPost(box: HTMLElement, url: string, href: string): Promise<void> {
  const key = `post:${url}`;
  if (settled.has(key)) return renderPost(box, settled.get(key) as Post | null, href);
  skeleton(box);
  const post = await fetchOnce(key, () => embedPost(url));
  if (box.isConnected) renderPost(box, post, href);
}

function renderPdf(box: HTMLElement, path: string | null, href: string) {
  if (!path) {
    // The box is sized for a PDF page; the fallback card only needs its own height.
    box.classList.add("embed-failed");
    return renderLinkCard(box, null, href);
  }
  const frame = document.createElement("iframe");
  frame.loading = "lazy";
  // No sandbox: WebKit's PDF viewer is a plugin, and sandboxed frames disable plugins.
  // The path comes from Rust, which checked the file starts with %PDF-.
  frame.src = convertFileSrc(path);
  box.replaceChildren(frame);
}

/**
 * A PDF framed from a copy Rust checked in the app cache: of a remote file, or of a
 * vault one (`href` without http). The fallback card otherwise.
 */
export async function loadPdf(box: HTMLElement, href: string): Promise<void> {
  if (!isHttp(href)) {
    // Not cached here: Rust refreshes its copy when the vault file changes.
    skeleton(box);
    const path = await vaultPdf(href).catch(() => null);
    if (box.isConnected) renderPdf(box, path, href);
    return;
  }
  const key = `pdf:${href}`;
  if (settled.has(key)) return renderPdf(box, settled.get(key) as string | null, href);
  skeleton(box);
  const path = await fetchOnce(key, () => embedPdf(href));
  if (box.isConnected) renderPdf(box, path, href);
}
