import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Card } from "../../lib/api";
import { loadLinkCard, loadVideoCard, renderLinkCard } from "./embedCards";

// Like the real command offline: a rejection, never undefined.
const api = vi.hoisted(() => ({
  embedCard: vi.fn(async (_url: string): Promise<unknown> => {
    throw "Anteprima non disponibile";
  }),
}));
vi.mock("../../lib/api", () => api);
const opener = vi.hoisted(() => ({ openUrl: vi.fn(async () => {}) }));
vi.mock("@tauri-apps/plugin-opener", () => opener);

const HREF = "https://github.com/tauri-apps/tauri";
const card = (over: Partial<Card> = {}): Card => ({
  title: "tauri-apps/tauri",
  description: "Build smaller, faster, and more secure desktop applications.",
  site: "GitHub",
  image: "data:image/png;base64,iVBORw0KGgo=",
  url: HREF,
  ...over,
});
const box = () => {
  const el = document.createElement("div");
  document.body.appendChild(el);
  return el;
};

beforeEach(() => {
  api.embedCard.mockReset();
  opener.openUrl.mockClear();
  document.body.replaceChildren();
});

describe("renderLinkCard", () => {
  it("shows title, description, site, host and image", () => {
    const el = box();
    renderLinkCard(el, card(), HREF);
    expect(el.querySelector(".embed-card-title")?.textContent).toBe("tauri-apps/tauri");
    expect(el.querySelector(".embed-card-desc")?.textContent).toContain("desktop applications");
    expect(el.querySelector(".embed-card-site")?.textContent).toContain("GitHub");
    expect(el.querySelector(".embed-card-site")?.textContent).toContain("github.com");
    expect(el.querySelector("img")?.getAttribute("src")).toBe("data:image/png;base64,iVBORw0KGgo=");
  });

  it("renders remote text as text, never as markup", () => {
    const el = box();
    const evil = "<img src=x onerror=alert(1)>";
    renderLinkCard(el, card({ title: evil, description: evil, site: evil, image: null }), HREF);
    expect(el.querySelector("img")).toBeNull();
    expect(el.querySelector(".embed-card-title")?.textContent).toBe(evil);
  });

  it("accepts only data:image/ URLs as the image", () => {
    for (const image of [
      "https://tracker.example/pixel.png",
      "javascript:alert(1)",
      "data:text/html;base64,PHNjcmlwdD4=",
      "",
    ]) {
      const el = box();
      renderLinkCard(el, card({ image }), HREF);
      expect(el.querySelector("img"), image).toBeNull();
    }
  });

  it("without a card shows «Anteprima non disponibile» and the link", () => {
    const el = box();
    renderLinkCard(el, null, HREF);
    expect(el.textContent).toContain("Anteprima non disponibile");
    expect(el.querySelector("a")?.getAttribute("href")).toBe(HREF);
  });

  it("names the host once when it is also the site name", () => {
    const el = box();
    renderLinkCard(el, card({ site: "example.com" }), "https://example.com");
    expect(el.querySelector(".embed-card-site")?.textContent).toBe("example.com");
  });

  it("keeps a card readable with empty fields", () => {
    const el = box();
    renderLinkCard(el, card({ title: "", description: "", site: "", image: null }), HREF);
    // The link itself stands in for a missing title.
    expect(el.querySelector(".embed-card-title")?.textContent).toBe(HREF);
    expect(el.querySelector(".embed-card-desc")).toBeNull();
  });

  it("replaces whatever the box showed before", () => {
    const el = box();
    el.innerHTML = '<div class="embed-card-skeleton"></div>';
    renderLinkCard(el, card(), HREF);
    expect(el.querySelector(".embed-card-skeleton")).toBeNull();
  });

  it("opens the link in the system browser when the title is clicked, once", () => {
    const el = box();
    const outer = vi.fn();
    document.body.addEventListener("click", outer);
    renderLinkCard(el, card(), HREF);
    const title = el.querySelector<HTMLAnchorElement>("a.embed-card-title")!;
    const ev = new MouseEvent("click", { bubbles: true, cancelable: true });
    title.dispatchEvent(ev);
    expect(opener.openUrl).toHaveBeenCalledExactlyOnceWith(HREF);
    // The webview never navigates, and the Preview's own link handler does not open it twice.
    expect(ev.defaultPrevented).toBe(true);
    expect(outer).not.toHaveBeenCalled();
    document.body.removeEventListener("click", outer);
  });
});

describe("loadLinkCard", () => {
  it("shows a skeleton, then the card from embedCard", async () => {
    let resolve!: (c: Card) => void;
    api.embedCard.mockReturnValue(new Promise<Card>((r) => (resolve = r)));
    const el = box();
    const done = loadLinkCard(el, HREF);
    expect(el.querySelector(".embed-card-skeleton")).toBeTruthy();
    expect(api.embedCard).toHaveBeenCalledWith(HREF);
    resolve(card());
    await done;
    expect(el.querySelector(".embed-card-skeleton")).toBeNull();
    expect(el.querySelector(".embed-card-title")?.textContent).toBe("tauri-apps/tauri");
  });

  it("shows the fallback when embedCard rejects", async () => {
    api.embedCard.mockRejectedValue("Anteprima non disponibile");
    const el = box();
    await loadLinkCard(el, HREF);
    expect(el.textContent).toContain("Anteprima non disponibile");
    expect(el.querySelector("a")?.getAttribute("href")).toBe(HREF);
  });

  it("writes nothing into a box that left the page before the answer", async () => {
    let resolve!: (c: Card) => void;
    api.embedCard.mockReturnValue(new Promise<Card>((r) => (resolve = r)));
    const el = box();
    const done = loadLinkCard(el, HREF);
    el.remove();
    resolve(card());
    await done;
    expect(el.querySelector(".embed-card-title")).toBeNull();
  });
});

describe("loadVideoCard", () => {
  const WATCH = "https://www.youtube.com/watch?v=aqz-KE-bpKQ";
  const THUMB = "https://i.ytimg.com/vi/aqz-KE-bpKQ/hqdefault.jpg";

  it("takes the title from the video page and the thumbnail through embedCard", async () => {
    api.embedCard.mockImplementation(async (url: string) =>
      url === THUMB
        ? card({ title: "i.ytimg.com", image: "data:image/jpeg;base64,/9j/" })
        : card({ title: "Big Buck Bunny", image: "data:image/jpeg;base64,OTHER" })
    );
    const el = box();
    await loadVideoCard(el, WATCH, THUMB);
    expect(api.embedCard).toHaveBeenCalledWith(WATCH);
    expect(api.embedCard).toHaveBeenCalledWith(THUMB);
    expect(el.querySelector(".embed-card-title")?.textContent).toBe("Big Buck Bunny");
    expect(el.querySelector("img")?.getAttribute("src")).toBe("data:image/jpeg;base64,/9j/");
    expect(el.querySelector(".embed-play")).toBeTruthy();
    expect(el.querySelector("iframe")).toBeNull();
  });

  it("«Guarda su YouTube» opens the original link", async () => {
    api.embedCard.mockResolvedValue(card());
    const el = box();
    await loadVideoCard(el, WATCH, THUMB);
    const btn = [...el.querySelectorAll("button")].find((b) => b.textContent === "Guarda su YouTube");
    btn!.click();
    expect(opener.openUrl).toHaveBeenCalledExactlyOnceWith(WATCH);
  });

  it("still offers the video when both requests fail", async () => {
    api.embedCard.mockRejectedValue("Anteprima non disponibile");
    const el = box();
    await loadVideoCard(el, WATCH, THUMB);
    expect(el.querySelector(".embed-card-title")?.textContent).toBe("YouTube");
    expect(el.querySelector("img")).toBeNull();
    expect(el.textContent).toContain("Guarda su YouTube");
  });

  it("writes nothing into a box that left the page before the answer", async () => {
    let resolve!: (c: Card) => void;
    api.embedCard.mockReturnValue(new Promise<Card>((r) => (resolve = r)));
    const el = box();
    const done = loadVideoCard(el, WATCH, THUMB);
    el.remove();
    resolve(card({ title: "Vecchia nota" }));
    await done;
    expect(el.textContent).not.toContain("Vecchia nota");
  });
});
