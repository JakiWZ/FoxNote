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

/** Fill `box` with the card for `href`, or the generic fallback when `card` is null. */
export function renderLinkCard(box: HTMLElement, card: Card | null, href: string): void {
  const title = el("a", "embed-card-title", card?.title || (card ? href : "Anteprima non disponibile"));
  title.href = href;
  openOnClick(title, href);
  const body = el("div", "embed-card-body");
  body.append(title);
  if (!card) {
    const link = el("a", "embed-card-link", href);
    link.href = href;
    openOnClick(link, href);
    body.append(link);
    box.replaceChildren(body);
    return;
  }
  if (card.description) body.append(el("div", "embed-card-desc", card.description));
  const host = hostOf(href);
  body.append(el("div", "embed-card-site", [...new Set([card.site, host])].filter(Boolean).join(" · ")));
  const img = image(card.image);
  box.replaceChildren(...(img ? [img, body] : [body]));
}

/** Skeleton, then the card from Rust; nothing is written once `box` has left the page. */
export async function loadLinkCard(box: HTMLElement, href: string): Promise<void> {
  skeleton(box);
  const card = await embedCard(href).catch(() => null);
  if (box.isConnected) renderLinkCard(box, card, href);
}

/** Video card: thumbnail with a play icon, the title, and «Guarda su YouTube». */
export async function loadVideoCard(box: HTMLElement, href: string, thumb: string): Promise<void> {
  skeleton(box);
  const [page, pic] = await Promise.all([
    embedCard(href).catch(() => null),
    embedCard(thumb).catch(() => null),
  ]);
  if (!box.isConnected) return;
  const frame = el("div", "embed-video-thumb");
  const img = image(pic?.image);
  if (img) frame.append(img);
  frame.append(el("div", "embed-play", "▶"));
  openOnClick(frame, href);
  const title = el("a", "embed-card-title", page?.title || "YouTube");
  title.href = href;
  openOnClick(title, href);
  const watch = el("button", "embed-load", "Guarda su YouTube");
  openOnClick(watch, href);
  const body = el("div", "embed-card-body");
  body.append(title, watch);
  box.replaceChildren(frame, body);
}
