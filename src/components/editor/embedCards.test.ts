import { beforeEach, describe, expect, it, vi } from "vitest";
import hljs from "highlight.js/lib/common";
import type { Card, GistFile, Post } from "../../lib/api";
import { loadGist, loadLinkCard, loadPdf, loadPost, loadVideoCard, renderLinkCard, resetCardCache } from "./embedCards";

// Like the real command offline: a rejection, never undefined.
const api = vi.hoisted(() => ({
  embedPost: vi.fn(async (_url: string): Promise<unknown> => {
    throw "Anteprima non disponibile";
  }),
  embedGist: vi.fn(async (_id: string): Promise<unknown> => {
    throw "Anteprima non disponibile";
  }),
  embedCard: vi.fn(async (_url: string): Promise<unknown> => {
    throw "Anteprima non disponibile";
  }),
  embedPdf: vi.fn(async (_url: string): Promise<unknown> => {
    throw "Anteprima non disponibile";
  }),
  vaultPdf: vi.fn(async (_path: string): Promise<unknown> => {
    throw "Anteprima non disponibile";
  }),
}));
vi.mock("../../lib/api", () => api);
vi.mock("@tauri-apps/api/core", () => ({ convertFileSrc: (p: string) => `asset://localhost/${encodeURIComponent(p)}` }));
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
  resetCardCache();
  api.embedCard.mockReset();
  api.embedGist.mockReset();
  api.embedPost.mockReset();
  api.embedPdf.mockReset();
  api.vaultPdf.mockReset();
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

  it("links nothing but http(s): another scheme gets the fallback text, no link", () => {
    const el = box();
    renderLinkCard(el, card(), "javascript:alert(1)");
    expect(el.querySelector("a")).toBeNull();
    expect(el.textContent).toContain("Anteprima non disponibile");
    expect(el.textContent).not.toContain("tauri-apps/tauri");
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

describe("loadLinkCard — una richiesta per link nella sessione", () => {
  it("asks once for two loads of the same URL, even while the first is in flight", async () => {
    api.embedCard.mockResolvedValue(card());
    const a = box();
    const b = box();
    await Promise.all([loadLinkCard(a, HREF), loadLinkCard(b, HREF)]);
    await loadLinkCard(box(), HREF);
    expect(api.embedCard).toHaveBeenCalledTimes(1);
    expect(b.querySelector(".embed-card-title")?.textContent).toBe("tauri-apps/tauri");
  });

  it("does not retry a failed URL within 30 s", async () => {
    await loadLinkCard(box(), HREF);
    const again = box();
    await loadLinkCard(again, HREF);
    expect(api.embedCard).toHaveBeenCalledTimes(1);
    expect(again.textContent).toContain("Anteprima non disponibile");
  });

  it("retries a failed URL after 30 s, then keeps the card it got", async () => {
    vi.useFakeTimers();
    try {
      await loadLinkCard(box(), HREF);
      vi.advanceTimersByTime(29_000);
      await loadLinkCard(box(), HREF);
      expect(api.embedCard).toHaveBeenCalledTimes(1);
      // Back online after waking: the next draw asks again.
      api.embedCard.mockResolvedValue(card());
      vi.advanceTimersByTime(1_000);
      const el = box();
      await loadLinkCard(el, HREF);
      expect(api.embedCard).toHaveBeenCalledTimes(2);
      expect(el.querySelector(".embed-card-title")?.textContent).toBe("tauri-apps/tauri");
      vi.advanceTimersByTime(60_000);
      await loadLinkCard(box(), HREF);
      expect(api.embedCard).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("draws a known card at once, with no skeleton", async () => {
    api.embedCard.mockResolvedValue(card());
    await loadLinkCard(box(), HREF);
    const el = box();
    void loadLinkCard(el, HREF);
    // Synchronously after the call: no flash of the skeleton.
    expect(el.querySelector(".embed-card-skeleton")).toBeNull();
    expect(el.querySelector(".embed-card-title")?.textContent).toBe("tauri-apps/tauri");
  });

  it("draws a known card at once even into a box not yet on the page", async () => {
    // Live builds the widget DOM before CodeMirror attaches it.
    api.embedCard.mockResolvedValue(card());
    await loadLinkCard(box(), HREF);
    const detached = document.createElement("div");
    void loadLinkCard(detached, HREF);
    expect(detached.querySelector(".embed-card-title")?.textContent).toBe("tauri-apps/tauri");
  });

  it("a request from before resetCardCache that answers late does not overwrite the newer card", async () => {
    let answerOld!: (c: Card) => void;
    api.embedCard.mockReturnValueOnce(new Promise<Card>((r) => (answerOld = r)));
    const old = loadLinkCard(box(), HREF);
    resetCardCache();
    api.embedCard.mockResolvedValueOnce(card({ title: "nuovo" }));
    await loadLinkCard(box(), HREF);
    answerOld(card({ title: "vecchio" }));
    await old;
    const el = box();
    void loadLinkCard(el, HREF);
    expect(el.querySelector(".embed-card-title")?.textContent).toBe("nuovo");
  });
});

describe("loadVideoCard", () => {
  const WATCH = "https://www.youtube.com/watch?v=aqz-KE-bpKQ";
  const THUMB = "https://i.ytimg.com/vi/aqz-KE-bpKQ/hqdefault.jpg";

  it("takes title and thumbnail from the video page, without a separate thumbnail request", async () => {
    api.embedCard.mockResolvedValue(card({ title: "Big Buck Bunny", image: "data:image/jpeg;base64,PAGE" }));
    const el = box();
    await loadVideoCard(el, WATCH, THUMB);
    expect(api.embedCard).toHaveBeenCalledExactlyOnceWith(WATCH);
    expect(el.querySelector(".embed-card-title")?.textContent).toBe("Big Buck Bunny");
    expect(el.querySelector("img")?.getAttribute("src")).toBe("data:image/jpeg;base64,PAGE");
    expect(el.querySelector(".embed-play")).toBeTruthy();
    expect(el.querySelector("iframe")).toBeNull();
  });

  it("falls back to the i.ytimg thumbnail when the page has no image", async () => {
    api.embedCard.mockImplementation(async (url: string) =>
      url === THUMB
        ? card({ title: "i.ytimg.com", image: "data:image/jpeg;base64,/9j/" })
        : card({ title: "Big Buck Bunny", image: null })
    );
    const el = box();
    await loadVideoCard(el, WATCH, THUMB);
    expect(api.embedCard).toHaveBeenCalledWith(THUMB);
    expect(el.querySelector(".embed-card-title")?.textContent).toBe("Big Buck Bunny");
    expect(el.querySelector("img")?.getAttribute("src")).toBe("data:image/jpeg;base64,/9j/");
  });

  it("«Guarda su YouTube» opens the original link", async () => {
    api.embedCard.mockResolvedValue(card());
    const el = box();
    await loadVideoCard(el, WATCH, THUMB);
    const btn = [...el.querySelectorAll("button")].find((b) => b.textContent === "Guarda su YouTube");
    btn!.click();
    expect(opener.openUrl).toHaveBeenCalledExactlyOnceWith(WATCH);
  });

  it("draws a known video card at once and asks nothing again", async () => {
    api.embedCard.mockResolvedValue(card({ title: "Big Buck Bunny" }));
    await loadVideoCard(box(), WATCH, THUMB);
    const el = box();
    void loadVideoCard(el, WATCH, THUMB);
    expect(el.querySelector(".embed-card-skeleton")).toBeNull();
    expect(el.querySelector(".embed-card-title")?.textContent).toBe("Big Buck Bunny");
    // One request: the page's image is the thumbnail.
    expect(api.embedCard).toHaveBeenCalledTimes(1);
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

const GIST = "https://gist.github.com/octocat/6cad326836d38bd3a7ae";
const ID = "6cad326836d38bd3a7ae";
const file = (over: Partial<GistFile> = {}): GistFile => ({
  name: "hello_world.rb",
  language: "Ruby",
  content: "class HelloWorld\n  def initialize(name)\n  end\nend",
  truncated: false,
  binary: false,
  ...over,
});

describe("loadGist", () => {
  it("shows a binary file as a link to GitHub, not as empty code", async () => {
    api.embedGist.mockResolvedValue([file({ name: "logo.png", language: null, content: "", binary: true })]);
    const el = box();
    await loadGist(el, ID, GIST);
    expect(el.querySelector("pre")).toBeNull();
    expect(el.querySelector(".gist-name")?.textContent).toBe("logo.png");
    expect(el.textContent).toContain("File binario — apri su GitHub");
  });

  it("renders each file as a highlighted <pre><code class=hljs> with its name and a raw link", async () => {
    api.embedGist.mockResolvedValue([file(), file({ name: "b.js", language: "JavaScript", content: "const a = 1;" })]);
    const el = box();
    await loadGist(el, ID, GIST);
    expect(api.embedGist).toHaveBeenCalledWith(ID);
    const codes = el.querySelectorAll("pre > code.hljs");
    expect(codes).toHaveLength(2);
    expect(codes[0].querySelector(".hljs-keyword")?.textContent).toBe("class");
    expect(codes[0].textContent).toContain("def initialize(name)");
    const heads = el.querySelectorAll(".gist-name");
    expect([...heads].map((h) => h.textContent)).toEqual(["hello_world.rb", "b.js"]);
    const raw = el.querySelector<HTMLAnchorElement>("a.gist-raw");
    expect(raw?.textContent).toBe("view raw");
    expect(raw?.getAttribute("href")).toBe(`https://gist.github.com/octocat/${ID}/raw/hello_world.rb`);
  });

  it("builds the raw link without a suffix or owner for gist.github.com/<id>.js", async () => {
    api.embedGist.mockResolvedValue([file()]);
    for (const url of [`https://gist.github.com/${ID}.js`, `https://gist.github.com/${ID}.pibb`]) {
      const el = box();
      await loadGist(el, ID, url);
      expect(el.querySelector("a.gist-raw")?.getAttribute("href")).toBe(
        `https://gist.github.com/${ID}/raw/hello_world.rb`
      );
      resetCardCache();
    }
  });

  it("does not auto-detect a big file with no known language: plain text, still <pre><code class=hljs>", async () => {
    const big = "<b>x</b> = 1;\n".repeat(3000); // ~42 KB
    api.embedGist.mockResolvedValue([file({ language: null, content: big })]);
    const auto = vi.spyOn(hljs, "highlightAuto");
    const el = box();
    await loadGist(el, ID, GIST);
    expect(auto).not.toHaveBeenCalled();
    const code = el.querySelector("pre > code.hljs");
    expect(code?.textContent).toBe(big);
    expect(code?.children).toHaveLength(0);
    auto.mockRestore();
  });

  it("still auto-detects a small file with no known language", async () => {
    api.embedGist.mockResolvedValue([file({ language: null })]);
    const auto = vi.spyOn(hljs, "highlightAuto");
    await loadGist(box(), ID, GIST);
    expect(auto).toHaveBeenCalledTimes(1);
    auto.mockRestore();
  });

  it("keeps hostile code as text", async () => {
    const evil = "</pre><script>alert(1)</script><img src=x onerror=alert(2)>";
    api.embedGist.mockResolvedValue([file({ content: evil }), file({ name: "<b>x</b>", language: null, content: evil })]);
    const el = box();
    await loadGist(el, ID, GIST);
    expect(el.querySelector("script")).toBeNull();
    expect(el.querySelector("img")).toBeNull();
    expect(el.querySelector("b")).toBeNull();
    expect(el.querySelectorAll("pre")).toHaveLength(2);
    expect(el.querySelector("code")?.textContent).toBe(evil);
  });

  it("falls back to auto-detection for an unknown or missing language", async () => {
    api.embedGist.mockResolvedValue([file({ language: "Nonexistent" }), file({ language: null })]);
    const el = box();
    await loadGist(el, ID, GIST);
    expect(el.querySelectorAll("pre > code.hljs")).toHaveLength(2);
  });

  it("shows «File troncato — apri su GitHub» for a truncated file", async () => {
    api.embedGist.mockResolvedValue([file({ truncated: true }), file({ name: "ok.rb" })]);
    const el = box();
    await loadGist(el, ID, GIST);
    const notes = el.querySelectorAll(".gist-truncated");
    expect(notes).toHaveLength(1);
    expect(notes[0].textContent).toBe("File troncato — apri su GitHub");
    expect(notes[0].getAttribute("href")).toBe(GIST);
  });

  it("shows the link card fallback when the API fails or returns no files", async () => {
    api.embedGist.mockRejectedValue("Anteprima non disponibile");
    const el = box();
    await loadGist(el, ID, GIST);
    expect(el.textContent).toContain("Anteprima non disponibile");
    expect(el.querySelector(`a[href="${GIST}"]`)).toBeTruthy();
    resetCardCache();
    api.embedGist.mockResolvedValue([]);
    const empty = box();
    await loadGist(empty, ID, GIST);
    expect(empty.textContent).toContain("Anteprima non disponibile");
  });

  it("asks once per gist and draws a known one at once", async () => {
    api.embedGist.mockResolvedValue([file()]);
    await Promise.all([loadGist(box(), ID, GIST), loadGist(box(), ID, GIST)]);
    const again = box();
    void loadGist(again, ID, GIST);
    expect(again.querySelector("pre")).toBeTruthy();
    expect(api.embedGist).toHaveBeenCalledTimes(1);
  });

  it("highlights a known gist once, however often it is drawn again", async () => {
    api.embedGist.mockResolvedValue([file()]);
    const highlight = vi.spyOn(hljs, "highlight");
    await loadGist(box(), ID, GIST);
    const again = box();
    await loadGist(again, ID, GIST);
    expect(highlight).toHaveBeenCalledTimes(1);
    expect(again.querySelector(".hljs-keyword")?.textContent).toBe("class");
    highlight.mockRestore();
  });

  it("writes nothing into a box that left the page", async () => {
    let resolve!: (f: GistFile[]) => void;
    api.embedGist.mockReturnValue(new Promise<GistFile[]>((r) => (resolve = r)));
    const el = box();
    const done = loadGist(el, ID, GIST);
    expect(el.querySelector(".embed-card-skeleton")).toBeTruthy();
    el.remove();
    resolve([file()]);
    await done;
    expect(el.querySelector("pre")).toBeNull();
  });
});

const POST = "https://x.com/jack/status/20";
const post = (over: Partial<Post> = {}): Post => ({
  author: "jack",
  handle: "@jack",
  text: "just setting up my twttr",
  date: "March 21, 2006",
  url: POST,
  ...over,
});

describe("loadPost", () => {
  it("shows author, handle, text, date and an «Apri su X» button", async () => {
    api.embedPost.mockResolvedValue(post());
    const el = box();
    await loadPost(el, POST, POST);
    expect(api.embedPost).toHaveBeenCalledWith(POST);
    expect(el.querySelector(".post-author")?.textContent).toBe("jack");
    expect(el.querySelector(".post-handle")?.textContent).toBe("@jack");
    expect(el.querySelector(".post-text")?.textContent).toBe("just setting up my twttr");
    expect(el.querySelector(".post-date")?.textContent).toBe("March 21, 2006");
    const open = el.querySelector<HTMLElement>("button.embed-load");
    expect(open?.textContent).toBe("Apri su X");
    open?.click();
    expect(opener.openUrl).toHaveBeenCalledWith(POST);
  });

  it("shows no date element when the post has no date", async () => {
    api.embedPost.mockResolvedValue(post({ date: "" }));
    const el = box();
    await loadPost(el, POST, POST);
    expect(el.querySelector(".post-date")).toBeNull();
    expect(el.querySelector(".post-text")).toBeTruthy();
  });

  it("keeps HTML in the text as text", async () => {
    const evil = "<img src=x onerror=alert(1)><script>alert(1)</script>";
    api.embedPost.mockResolvedValue(post({ author: evil, handle: evil, text: evil, date: evil }));
    const el = box();
    await loadPost(el, POST, POST);
    expect(el.querySelector("img, script")).toBeNull();
    expect(el.querySelector(".post-text")?.textContent).toBe(evil);
  });

  it("falls back to the link card when X cannot be reached", async () => {
    api.embedPost.mockRejectedValue("Anteprima non disponibile");
    const el = box();
    await loadPost(el, POST, POST);
    expect(el.textContent).toContain("Anteprima non disponibile");
    expect(el.querySelector(`a[href="${POST}"]`)).toBeTruthy();
  });

  it("asks once per post, even when drawn twice", async () => {
    api.embedPost.mockResolvedValue(post());
    await loadPost(box(), POST, POST);
    await loadPost(box(), POST, POST);
    expect(api.embedPost).toHaveBeenCalledTimes(1);
  });

  it("writes nothing once the box has left the page", async () => {
    let resolve!: (p: Post) => void;
    api.embedPost.mockReturnValue(new Promise<Post>((r) => (resolve = r)));
    const el = box();
    const done = loadPost(el, POST, POST);
    el.remove();
    resolve(post());
    await done;
    expect(el.querySelector(".post-text")).toBeNull();
  });
});

const PDF = "https://www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf";
const CACHED = "/Users/u/Library/Caches/foxnote/embeds/pdf/0123456789abcdef.pdf";

describe("loadPdf", () => {
  it("frames the local copy from embedPdf, never the remote URL", async () => {
    api.embedPdf.mockResolvedValue(CACHED);
    const el = box();
    await loadPdf(el, PDF);
    expect(api.embedPdf).toHaveBeenCalledWith(PDF);
    const frame = el.querySelector("iframe");
    expect(frame?.getAttribute("src")).toBe(`asset://localhost/${encodeURIComponent(CACHED)}`);
    // Sandboxed frames disable WebKit's PDF plugin: the page would stay white.
    expect(frame?.hasAttribute("sandbox")).toBe(false);
  });

  it("falls back to the link card when the PDF cannot be downloaded", async () => {
    api.embedPdf.mockRejectedValue("Anteprima non disponibile");
    const el = box();
    await loadPdf(el, PDF);
    expect(el.querySelector("iframe")).toBeNull();
    expect(el.textContent).toContain("Anteprima non disponibile");
    expect(el.querySelector(`a[href="${PDF}"]`)).toBeTruthy();
  });

  it("shrinks the tall PDF box to the card when the PDF fails, and keeps it when it loads", async () => {
    api.embedPdf.mockRejectedValueOnce("Anteprima non disponibile").mockResolvedValueOnce(CACHED);
    const failed = box();
    failed.className = "embed-box embed-tall";
    await loadPdf(failed, PDF);
    expect(failed.classList.contains("embed-failed")).toBe(true);
    const loaded = box();
    loaded.className = "embed-box embed-tall";
    await loadPdf(loaded, `${PDF}?ok`);
    expect(loaded.classList.contains("embed-failed")).toBe(false);
  });

  it("downloads once per URL, even when drawn twice", async () => {
    api.embedPdf.mockResolvedValue(CACHED);
    await loadPdf(box(), PDF);
    const second = box();
    await loadPdf(second, PDF);
    expect(api.embedPdf).toHaveBeenCalledTimes(1);
    expect(second.querySelector("iframe")).toBeTruthy();
  });

  it("writes nothing once the box has left the page", async () => {
    let resolve!: (p: string) => void;
    api.embedPdf.mockReturnValue(new Promise<string>((r) => (resolve = r)));
    const el = box();
    const done = loadPdf(el, PDF);
    el.remove();
    resolve(CACHED);
    await done;
    expect(el.querySelector("iframe")).toBeNull();
  });
});

describe("loadPdf — PDF nel vault", () => {
  const CHECKED = "/Users/u/vault/docs/paper.pdf";

  it("asks Rust to check the vault file and frames its answer without a sandbox", async () => {
    api.vaultPdf.mockResolvedValue(CHECKED);
    const el = box();
    await loadPdf(el, "docs/paper.pdf");
    expect(api.vaultPdf).toHaveBeenCalledWith("docs/paper.pdf");
    expect(api.embedPdf).not.toHaveBeenCalled();
    const frame = el.querySelector("iframe");
    expect(frame?.getAttribute("src")).toBe(`asset://localhost/${encodeURIComponent(CHECKED)}`);
    expect(frame?.hasAttribute("sandbox")).toBe(false);
  });

  it("shows «Anteprima non disponibile» and no frame when the check fails", async () => {
    api.vaultPdf.mockRejectedValue("Anteprima non disponibile");
    const el = box();
    await loadPdf(el, "evil.pdf");
    expect(el.querySelector("iframe")).toBeNull();
    expect(el.textContent).toContain("Anteprima non disponibile");
    expect(el.querySelector("a")).toBeNull();
  });

  it("checks the file again on every load: it may have changed since", async () => {
    api.vaultPdf.mockResolvedValueOnce(CHECKED).mockRejectedValueOnce("Anteprima non disponibile");
    await loadPdf(box(), "docs/paper.pdf");
    const second = box();
    await loadPdf(second, "docs/paper.pdf");
    expect(api.vaultPdf).toHaveBeenCalledTimes(2);
    expect(second.querySelector("iframe")).toBeNull();
  });
});
