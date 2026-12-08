// Link and video cards for embeds that cannot be framed. Shared by Preview and
// Live. Everything from the remote page goes in through textContent; the only
// image accepted is a data: URL the Rust side already fetched.
import { openUrl } from "@tauri-apps/plugin-opener";
import { embedCard, type Card } from "../../lib/api";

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

// One request per URL per session, failures included: Preview rebuilds its HTML
// on every keystroke and Live rebuilds widgets on cursor moves and scrolling.
// shortcut: keeps at most CACHE_MAX entries (images ~100 KB each), oldest out first.
const CACHE_MAX = 100;
const pending = new Map<string, Promise<Card | null>>();
const settled = new Map<string, Card | null>();

function fetchCard(url: string): Promise<Card | null> {
  let p = pending.get(url);
  if (!p) {
    p = embedCard(url)
      .catch(() => null)
      .then((card) => {
        settled.set(url, card);
        return card;
      });
    pending.set(url, p);
    if (pending.size > CACHE_MAX) {
      const oldest = pending.keys().next().value as string;
      pending.delete(oldest);
      settled.delete(oldest);
    }
  }
  return p;
}

/** For tests: forget every card. */
export function resetCardCache() {
  pending.clear();
  settled.clear();
}

/** Skeleton, then the card from Rust; nothing is written once `box` has left the page. */
export async function loadLinkCard(box: HTMLElement, href: string): Promise<void> {
  // A card already known is drawn at once: no skeleton flash, no await.
  if (settled.has(href)) return renderLinkCard(box, settled.get(href) ?? null, href);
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
  if (settled.has(href) && settled.has(thumb)) {
    return renderVideoCard(box, settled.get(href) ?? null, settled.get(thumb) ?? null, href);
  }
  skeleton(box);
  const [page, pic] = await Promise.all([fetchCard(href), fetchCard(thumb)]);
  if (box.isConnected) renderVideoCard(box, page, pic, href);
}
