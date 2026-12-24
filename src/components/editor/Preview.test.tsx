import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, waitFor } from "@testing-library/react";
import Preview from "./Preview";
import { resetCardCache } from "./embedCards";
import { toggleTaskAt } from "../../lib/tasks";

// Like the real command offline: a rejection, never undefined.
const api = vi.hoisted(() => ({
  embedPost: vi.fn(async (_url: string): Promise<unknown> => ({ author: "jack", handle: "@jack", text: "just setting up my twttr", date: "March 21, 2006", url: "https://x.com/jack/status/20" })),
  embedGist: vi.fn(async (_id: string): Promise<unknown> => [{ name: "hello_world.rb", language: "Ruby", content: "puts 1", truncated: false }]),
  embedCard: vi.fn(async (_url: string): Promise<unknown> => {
    throw "Anteprima non disponibile";
  }),
  embedPdf: vi.fn(async (_url: string): Promise<unknown> => "/cache/embeds/pdf/1.pdf"),
  vaultPdf: vi.fn(async (_path: string): Promise<unknown> => "/v/foo.pdf"),
}));
vi.mock("../../lib/api", () => api);
// Windows and Android serve assets from http://asset.localhost/ instead.
const asset = vi.hoisted(() => ({ base: "asset://localhost/" }));
vi.mock("@tauri-apps/api/core", async (orig) => ({
  ...(await orig<typeof import("@tauri-apps/api/core")>()),
  convertFileSrc: (p: string, protocol = "asset") => `${asset.base.replace("asset", protocol)}${encodeURIComponent(p)}`,
}));
const opener = vi.hoisted(() => ({ openUrl: vi.fn(async () => {}) }));
vi.mock("@tauri-apps/plugin-opener", () => opener);

const loads = vi.hoisted(() => ({ mermaid: 0, katex: 0 }));
const mermaidCalls = vi.hoisted(() => ({ log: [] as [string, unknown][] }));

const base = {
  vault: "/v",
  knownNotes: new Set<string>(),
  resolveNote: async () => null,
  onWikiClick: () => {},
  onTagClick: () => {},
  onToggleTask: () => {},
};

const show = (content: string, memorySaver = false) =>
  render(<Preview {...base} content={content} memorySaver={memorySaver} />);

// Notes are not trusted input: they arrive from shared vaults, git pulls and
// downloaded templates. Only embeds that went through the provider allowlist
// may load remote content, and only iframes this component builds itself exist.
describe("Preview — iframe scritti a mano in una nota", () => {
  it("drops a raw <iframe> pointing anywhere", async () => {
    const { container } = show('<iframe src="https://esempio-non-in-elenco.test/x"></iframe>');
    await waitFor(() => expect(container.innerHTML.length).toBeGreaterThan(0));
    expect(container.querySelector("iframe")).toBeNull();
  });

  it("drops a raw <iframe srcdoc>", async () => {
    const { container } = show('<iframe srcdoc="<b>ciao</b>"></iframe>');
    await waitFor(() => expect(container.innerHTML.length).toBeGreaterThan(0));
    expect(container.querySelector("iframe")).toBeNull();
  });

  it("ignores a placeholder div written by hand in a note", async () => {
    // The attributes survive sanitisation, so the defence is the per-render
    // nonce: markup that merely looks like an embed gets no iframe.
    const { container } = show(
      '<div class="embed-box" data-embed-src="https://esempio-non-in-elenco.test/x"></div>'
    );
    await waitFor(() => expect(container.innerHTML.length).toBeGreaterThan(0));
    expect(container.querySelector("iframe")).toBeNull();
  });

  it("ignores a hand-written HTML embed placeholder", async () => {
    const { container } = show(
      '<div class="embed-box" data-embed-html="&lt;b&gt;x&lt;/b&gt;"></div>'
    );
    await waitFor(() => expect(container.innerHTML.length).toBeGreaterThan(0));
    expect(container.querySelector("iframe")).toBeNull();
  });

  it("ignores a placeholder carrying a guessed nonce", async () => {
    const { container } = show(
      '<div class="embed-box" data-embed-nonce="abc123" data-embed-src="https://esempio.test/x"></div>'
    );
    await waitFor(() => expect(container.innerHTML.length).toBeGreaterThan(0));
    expect(container.querySelector("iframe")).toBeNull();
  });

  it("strips script tags and inline handlers", async () => {
    const { container } = show('<script>alert(1)</script><img src=x onerror="alert(1)">');
    await waitFor(() => expect(container.innerHTML.length).toBeGreaterThan(0));
    expect(container.querySelector("script")).toBeNull();
    expect(container.innerHTML).not.toContain("onerror");
  });
});

// Vimeo stands in for any framed provider (YouTube became a card).
const YT = "```embed\nhttps://vimeo.com/76979871\n```";
const loadBtn = (c: HTMLElement) => c.querySelector<HTMLButtonElement>("button.embed-load")!;

describe("Preview — embed legittimi", () => {
  it("builds the iframe for an allowlisted provider", async () => {
    const { container } = show(YT);
    await waitFor(() => expect(container.querySelector("iframe")).toBeTruthy());
    expect(container.querySelector("iframe")!.getAttribute("src")).toBe(
      "https://player.vimeo.com/video/76979871"
    );
  });

  it("sandboxes provider embeds", async () => {
    const { container } = show(YT);
    await waitFor(() => expect(container.querySelector("iframe")).toBeTruthy());
    const frame = container.querySelector("iframe")!;
    expect(frame.getAttribute("sandbox")).toBe(
      "allow-scripts allow-same-origin allow-popups allow-forms allow-presentation"
    );
    expect(frame.getAttribute("allow")).toBe("fullscreen; clipboard-write");
  });

  it("keeps user HTML in an opaque origin, so it cannot reach the app", async () => {
    const { container } = show("```embed\nhtml\n<b>ciao</b>\n```");
    await waitFor(() => expect(container.querySelector("iframe")).toBeTruthy());
    const sandbox = container.querySelector("iframe")!.getAttribute("sandbox") ?? "";
    expect(sandbox).toContain("allow-scripts");
    // Without allow-same-origin the frame cannot touch window.parent or the
    // Tauri bridge, which is what makes running the user's scripts acceptable.
    expect(sandbox).not.toContain("allow-same-origin");
  });

  it("loads at once, with no «Carica» button, while memory saver is off", async () => {
    const { container } = show(YT);
    await waitFor(() => expect(container.querySelectorAll("iframe")).toHaveLength(1));
    expect(container.querySelector("button.embed-load")).toBeNull();
  });
});

describe("Preview — immagini del vault", () => {
  it("keeps the vault:// address of a vault image (macOS serves vault images there)", async () => {
    const { container } = show("![[foto.png]]");
    await waitFor(() => expect(container.querySelector("img.embed-img")).toBeTruthy());
    expect(container.querySelector("img.embed-img")?.getAttribute("src")).toBe(
      `vault://localhost/${encodeURIComponent("/v/foto.png")}`
    );
  });

  // Pasting an image saves it next to the note and inserts `![](pasted-….png)`.
  it("shows a Markdown image with a path relative to the note's folder", async () => {
    const { container } = render(
      <Preview
        {...base}
        path="/v/sub/n.md"
        content={"![](pasted-1.png) ![a](./img/due%20b.png) ![w](https://x.org/w.png)"}
      />
    );
    await waitFor(() => expect(container.querySelectorAll("img")).toHaveLength(3));
    const srcs = [...container.querySelectorAll("img")].map((i) => i.getAttribute("src"));
    expect(srcs).toEqual([
      `vault://localhost/${encodeURIComponent("/v/sub/pasted-1.png")}`,
      `vault://localhost/${encodeURIComponent("/v/sub/./img/due b.png")}`,
      "https://x.org/w.png",
    ]);
  });

  it("still drops javascript: links", async () => {
    const { container } = show('<a href="javascript:alert(1)">x</a> [y](javascript:alert(2))');
    await waitFor(() => expect(container.textContent).toContain("x"));
    expect(container.innerHTML).not.toContain("javascript:");
  });
});

describe("Preview — modifica della nota con embed già caricati", () => {
  it("keeps the same iframe while text elsewhere changes, so a playing video does not reload", async () => {
    const { container, rerender } = show("Testo\n\n" + YT);
    await waitFor(() => expect(container.querySelector("iframe")).toBeTruthy());
    const frame = container.querySelector("iframe");
    rerender(<Preview {...base} content={"Testo cambiato\n\n" + YT} />);
    await waitFor(() => expect(container.textContent).toContain("Testo cambiato"));
    expect(container.querySelector("iframe")).toBe(frame);
    rerender(<Preview {...base} content={"Nuova riga\n\nTesto cambiato\n\n" + YT} />);
    await waitFor(() => expect(container.textContent).toContain("Nuova riga"));
    expect(container.querySelector("iframe")).toBe(frame);
  });

  it("builds a new iframe when the embed's own link changes", async () => {
    const { container, rerender } = show(YT);
    await waitFor(() => expect(container.querySelector("iframe")).toBeTruthy());
    const frame = container.querySelector("iframe");
    rerender(<Preview {...base} content={"```embed\nhttps://vimeo.com/1\n```"} />);
    // Not just "the old one is gone": between the two renders there is no iframe at all.
    await waitFor(() => {
      const now = container.querySelector("iframe");
      expect(now).toBeTruthy();
      expect(now).not.toBe(frame);
    });
    expect(container.querySelectorAll("iframe")).toHaveLength(1);
    expect(container.querySelector("iframe")?.getAttribute("src")).toContain("/1");
  });

  it("follows deleted and reordered blocks", async () => {
    const { container, rerender } = show("Uno\n\nDue\n\nTre");
    await waitFor(() => expect(container.textContent).toContain("Tre"));
    rerender(<Preview {...base} content={"Tre\n\nUno"} />);
    await waitFor(() => expect(container.textContent).not.toContain("Due"));
    expect([...container.querySelectorAll(".preview > p")].map((p) => p.textContent)).toEqual(["Tre", "Uno"]);
  });

  it("a fake placeholder in a kept block does not shift the real embeds' ids", async () => {
    // One block: a hand-written placeholder (removed) before two real ones, kept across the edit.
    const block = `<div>\n<div data-embed-id="finto"></div>\n\n${YT}\n\n\`\`\`embed\nhttps://embed.figma.com/design/abc/x\n\`\`\`\n</div>`;
    const { container, rerender } = render(<Preview {...base} content={block} memorySaver />);
    await waitFor(() => expect(container.querySelectorAll("button.embed-load")).toHaveLength(2));
    rerender(<Preview {...base} content={block + "\n\naltro"} memorySaver />);
    await waitFor(() => expect(container.textContent).toContain("altro"));
    const btns = container.querySelectorAll<HTMLButtonElement>("button.embed-load");
    expect(btns).toHaveLength(2);
    fireEvent.click(btns[1]);
    expect(container.querySelector("iframe")?.getAttribute("src")).toContain("figma.com");
  });

  it("drops the missing mark of a kept link once the note exists", async () => {
    const { container, rerender } = show("[[Nuova]]\n\naltro");
    await waitFor(() => expect(container.querySelector("a.wikilink.missing")).toBeTruthy());
    rerender(<Preview {...base} knownNotes={new Set(["nuova"])} content={"[[Nuova]]\n\naltro testo"} />);
    await waitFor(() => expect(container.textContent).toContain("altro testo"));
    expect(container.querySelector("a.wikilink.missing")).toBeNull();
  });

  it("does not mark [[Note.md]] as missing when the note exists", async () => {
    const { container } = render(<Preview {...base} knownNotes={new Set(["nota"])} content={"[[Nota.md]]"} />);
    await waitFor(() => expect(container.querySelector("a.wikilink")).toBeTruthy());
    expect(container.querySelector("a.wikilink.missing")).toBeNull();
  });
});

describe("Preview — Risparmio memoria attivo", () => {
  it("keeps user HTML in an opaque origin once loaded", async () => {
    const { container } = show("```embed\nhtml\n<b>ciao</b>\n```", true);
    await waitFor(() => expect(loadBtn(container)).toBeTruthy());
    expect(container.querySelector("iframe")).toBeNull();
    fireEvent.click(loadBtn(container));
    expect(container.querySelector("iframe")!.getAttribute("sandbox")).not.toContain(
      "allow-same-origin"
    );
  });

  it("shows a placeholder with provider, URL and a button, and no iframe, before the click", async () => {
    const { container } = show(YT, true);
    await waitFor(() => expect(loadBtn(container)).toBeTruthy());
    expect(loadBtn(container).textContent).toBe("Carica Vimeo");
    expect(container.textContent).toContain("vimeo.com/76979871");
    expect(container.querySelector("iframe")).toBeNull();
  });

  it("builds exactly one iframe on click", async () => {
    const { container } = show(YT, true);
    await waitFor(() => expect(loadBtn(container)).toBeTruthy());
    fireEvent.click(loadBtn(container));
    expect(container.querySelectorAll("iframe")).toHaveLength(1);
    expect(container.querySelector("button.embed-load")).toBeNull();
  });

  it("turning it off loads the placeholders still shown; turning it on keeps loaded frames", async () => {
    const { container, rerender } = show(YT, true);
    await waitFor(() => expect(loadBtn(container)).toBeTruthy());
    rerender(<Preview {...base} content={YT} memorySaver={false} />);
    await waitFor(() => expect(container.querySelectorAll("iframe")).toHaveLength(1));
    expect(container.querySelector("button.embed-load")).toBeNull();
    rerender(<Preview {...base} content={YT} memorySaver />);
    await waitFor(() => expect(container.querySelectorAll("iframe")).toHaveLength(1));
  });

  it("keeps a loaded embed when the note is edited, and loads none that were not clicked", async () => {
    const two = YT + "\n\n```embed\nhttps://embed.figma.com/design/abc/x\n```";
    const { container, rerender } = render(<Preview {...base} content={two} memorySaver />);
    await waitFor(() => expect(container.querySelectorAll("button.embed-load")).toHaveLength(2));
    fireEvent.click(loadBtn(container));
    expect(container.querySelectorAll("iframe")).toHaveLength(1);
    rerender(<Preview {...base} content={two + "\n\nuna riga in più"} memorySaver />);
    await waitFor(() => expect(container.textContent).toContain("una riga in più"));
    expect(container.querySelectorAll("iframe")).toHaveLength(1);
    expect(container.querySelectorAll("button.embed-load")).toHaveLength(1);
  });

  it("clicking twice does not create a second iframe", async () => {
    const { container } = show(YT, true);
    await waitFor(() => expect(loadBtn(container)).toBeTruthy());
    const btn = loadBtn(container);
    fireEvent.click(btn);
    fireEvent.click(btn);
    expect(container.querySelectorAll("iframe")).toHaveLength(1);
  });

  it("still reports an invalid embed URL", async () => {
    const { container } = show("```embed\nnon un url\n```");
    await waitFor(() => expect(container.querySelector(".embed-invalid")).toBeTruthy());
    expect(container.querySelector("iframe")).toBeNull();
  });

  it("never frames an unknown domain", async () => {
    const { container } = show("```embed\nhttps://dominio-sconosciuto.test/x\n```");
    await waitFor(() =>
      expect(container.querySelector(".embed-unknown")).toBeTruthy()
    );
    expect(container.querySelector("iframe")).toBeNull();
  });
});

const block = (url: string) => "```embed\n" + url + "\n```";
const GH = "https://github.com/tauri-apps/tauri";
const card = (title: string, url = GH) => ({
  title,
  description: "Descrizione",
  site: "GitHub",
  image: "data:image/png;base64,iVBORw0KGgo=",
  url,
});
const deferred = () => {
  let resolve!: (v: ReturnType<typeof card>) => void;
  const promise = new Promise<ReturnType<typeof card>>((r) => (resolve = r));
  return { promise, resolve };
};

describe("Preview — Gist", () => {
  it("shows the gist files as code, with no iframe, even with memory saver on", async () => {
    const { container } = show(block("https://gist.github.com/octocat/6cad326836d38bd3a7ae"), true);
    await waitFor(() => expect(container.querySelector("pre > code.hljs")).toBeTruthy());
    expect(api.embedGist).toHaveBeenCalledWith("6cad326836d38bd3a7ae");
    expect(container.querySelector("iframe")).toBeNull();
    expect(container.querySelector(".gist-name")?.textContent).toBe("hello_world.rb");
  });
});

describe("Preview — PDF remoto", () => {
  const PDF = "https://example.com/paper.pdf";
  const LOCAL = `asset://localhost/${encodeURIComponent("/cache/embeds/pdf/1.pdf")}`;

  it("frames the local copy from embedPdf, never the remote URL", async () => {
    const { container } = show(block(PDF));
    await waitFor(() => expect(container.querySelector("iframe")).toBeTruthy());
    expect(api.embedPdf).toHaveBeenCalledWith(PDF);
    expect(container.querySelector("iframe")?.getAttribute("src")).toBe(LOCAL);
  });

  it("with memory saver on, downloads nothing until «Carica PDF»", async () => {
    api.embedPdf.mockClear();
    const { container } = show(block(PDF), true);
    await waitFor(() => expect(loadBtn(container)?.textContent).toBe("Carica PDF"));
    expect(api.embedPdf).not.toHaveBeenCalled();
    fireEvent.click(loadBtn(container));
    await waitFor(() => expect(container.querySelector("iframe")?.getAttribute("src")).toBe(LOCAL));
  });

  it("shows the link card when the download fails", async () => {
    resetCardCache();
    api.embedPdf.mockRejectedValueOnce("Anteprima non disponibile");
    const { container } = show(block(PDF));
    await waitFor(() => expect(container.textContent).toContain("Anteprima non disponibile"));
    expect(container.querySelector("iframe")).toBeNull();
    expect(container.querySelector(`a[href="${PDF}"]`)).toBeTruthy();
  });
});

describe("Preview — PDF nel vault", () => {
  it("frames a vault PDF Rust checked, without a sandbox (WebKit's PDF plugin needs none)", async () => {
    api.vaultPdf.mockClear();
    const { container } = show(block("foo.pdf"));
    await waitFor(() => expect(container.querySelector("iframe")).toBeTruthy());
    expect(api.vaultPdf).toHaveBeenCalledWith("foo.pdf");
    const frame = container.querySelector("iframe")!;
    expect(frame.getAttribute("src")).toBe(`asset://localhost/${encodeURIComponent("/v/foo.pdf")}`);
    expect(frame.hasAttribute("sandbox")).toBe(false);
  });

  it("shows «Anteprima non disponibile» and no frame when Rust refuses the vault PDF", async () => {
    api.vaultPdf.mockRejectedValueOnce("Anteprima non disponibile");
    const { container } = show(block("evil.pdf"));
    await waitFor(() => expect(container.textContent).toContain("Anteprima non disponibile"));
    expect(container.querySelector("iframe")).toBeNull();
  });

  it("sends a vault PDF to vaultPdf and a remote one to embedPdf, even with Windows asset URLs", async () => {
    asset.base = "http://asset.localhost/";
    try {
      resetCardCache();
      api.embedPdf.mockClear();
      api.vaultPdf.mockClear();
      const vault = show(block("foo.pdf")).container;
      await waitFor(() => expect(vault.querySelector("iframe")).toBeTruthy());
      expect(api.vaultPdf).toHaveBeenCalledWith("foo.pdf");
      expect(api.embedPdf).not.toHaveBeenCalled();
      const remote = show(block("https://example.com/paper.pdf")).container;
      await waitFor(() => expect(remote.querySelector("iframe")).toBeTruthy());
      expect(api.embedPdf).toHaveBeenCalledWith("https://example.com/paper.pdf");
    } finally {
      asset.base = "asset://localhost/";
    }
  });
});

// A raw tag left open on the line before an embed swallows the placeholder:
// the parser keeps the first value of a repeated attribute, so the note's own
// values would win over the ones this component wrote.
describe("Preview — tag aperto prima di un embed", () => {
  it("frames the real vault PDF with an empty sandbox, not the note's HTML with scripts", async () => {
    const { container } = show(
      '<div data-embed-src="asset://localhost/%2Fv%2Fevil.html" data-embed-sandbox="allow-scripts allow-same-origin"\n' +
        block("foo.pdf")
    );
    await waitFor(() => expect(container.querySelector("iframe")).toBeTruthy());
    for (const f of container.querySelectorAll("iframe")) {
      expect(f.getAttribute("sandbox") ?? "").not.toContain("allow-scripts");
    }
    expect(container.querySelector("iframe")!.getAttribute("src")).toBe(
      `asset://localhost/${encodeURIComponent("/v/foo.pdf")}`
    );
  });

  it("never frames a URL the note wrote by hand", async () => {
    const { container } = show('<div data-embed-src="https://evil.example/"\n' + YT);
    await waitFor(() => expect(container.querySelector("iframe")).toBeTruthy());
    expect(container.querySelector('iframe[src^="https://evil.example"]')).toBeNull();
    expect(container.querySelector("iframe")!.getAttribute("src")).toBe(
      "https://player.vimeo.com/video/76979871"
    );
  });

  it("fetches the real card URL, not the one the note wrote by hand", async () => {
    resetCardCache();
    api.embedCard.mockClear();
    const { container } = show('<div data-embed-url="https://evil.example/"\n' + block(GH));
    await waitFor(() => expect(api.embedCard).toHaveBeenCalled());
    expect(api.embedCard).toHaveBeenCalledWith(GH);
    expect(api.embedCard).not.toHaveBeenCalledWith("https://evil.example/");
    await waitFor(() => expect(container.textContent).toContain("Anteprima non disponibile"));
  });
});

describe("Preview — X post", () => {
  it("shows the post as a card, with no iframe, even with memory saver on", async () => {
    const { container } = show(block("https://x.com/jack/status/20"), true);
    await waitFor(() => expect(container.querySelector(".post-text")).toBeTruthy());
    expect(api.embedPost).toHaveBeenCalledWith("https://x.com/jack/status/20");
    expect(container.querySelector("iframe")).toBeNull();
    expect(container.querySelector(".post-author")?.textContent).toBe("jack");
  });
});

describe("Preview — schede dei link", () => {
  beforeEach(() => {
    resetCardCache();
    api.embedCard.mockReset();
    opener.openUrl.mockClear();
  });

  it("shows a skeleton, then the card from embedCard", async () => {
    const d = deferred();
    api.embedCard.mockReturnValue(d.promise);
    const { container } = show(block(GH));
    await waitFor(() => expect(container.querySelector(".embed-card-skeleton")).toBeTruthy());
    expect(api.embedCard).toHaveBeenCalledWith(GH);
    d.resolve(card("tauri-apps/tauri"));
    await waitFor(() =>
      expect(container.querySelector(".embed-card-title")?.textContent).toBe("tauri-apps/tauri")
    );
    expect(container.querySelector(".embed-card-desc")?.textContent).toBe("Descrizione");
    expect(container.querySelector(".embed-card-site")?.textContent).toContain("GitHub");
    expect(container.querySelector("img")?.getAttribute("src")).toMatch(/^data:image\//);
  });

  it("renders a hostile title as text", async () => {
    api.embedCard.mockResolvedValue({ ...card("<img src=x onerror=alert(1)>"), image: null });
    const { container } = show(block(GH));
    await waitFor(() =>
      expect(container.querySelector(".embed-card-title")?.textContent).toBe(
        "<img src=x onerror=alert(1)>"
      )
    );
    expect(container.querySelector("img")).toBeNull();
  });

  it("shows «Anteprima non disponibile» and the link when embedCard fails", async () => {
    api.embedCard.mockRejectedValue("Anteprima non disponibile");
    const { container } = show(block(GH));
    await waitFor(() => expect(container.textContent).toContain("Anteprima non disponibile"));
    expect(container.querySelector(`a[href="${GH}"]`)).toBeTruthy();
  });

  it("does not write the old note's card into the new note", async () => {
    const old = deferred();
    const next = deferred();
    api.embedCard.mockImplementation((url: string) => (url === GH ? old.promise : next.promise));
    const { container, rerender } = show(block(GH));
    await waitFor(() => expect(api.embedCard).toHaveBeenCalledWith(GH));
    rerender(<Preview {...base} content={block("https://example.com/other")} />);
    await waitFor(() => expect(api.embedCard).toHaveBeenCalledWith("https://example.com/other"));
    old.resolve(card("Vecchia nota"));
    await old.promise;
    next.resolve(card("Nuova nota", "https://example.com/other"));
    await waitFor(() => expect(container.textContent).toContain("Nuova nota"));
    expect(container.textContent).not.toContain("Vecchia nota");
  });

  it("asks once per card, even when the preview re-renders", async () => {
    api.embedCard.mockResolvedValue(card("tauri-apps/tauri"));
    const { container, rerender } = show(block(GH));
    await waitFor(() => expect(container.querySelector(".embed-card-title")).toBeTruthy());
    rerender(<Preview {...base} content={block(GH)} dark={false} />);
    expect(api.embedCard).toHaveBeenCalledTimes(1);
    expect(container.querySelector(".embed-card-title")?.textContent).toBe("tauri-apps/tauri");
  });

  it("ignores a hand-written card placeholder", async () => {
    const { container } = show(
      '<div class="embed-link" data-embed-nonce="abc" data-embed-url="https://evil.test/"></div>'
    );
    await waitFor(() => expect(container.innerHTML.length).toBeGreaterThan(0));
    expect(api.embedCard).not.toHaveBeenCalled();
  });

  it("loads cards with memory saver on: only iframes wait for a click", async () => {
    api.embedCard.mockResolvedValue(card("tauri-apps/tauri"));
    const { container } = show(block(GH), true);
    await waitFor(() => expect(container.querySelector(".embed-card-title")).toBeTruthy());
  });

  it("opens the link in the system browser when the title is clicked", async () => {
    api.embedCard.mockResolvedValue(card("tauri-apps/tauri"));
    const { container } = show(block(GH));
    await waitFor(() => expect(container.querySelector("a.embed-card-title")).toBeTruthy());
    fireEvent.click(container.querySelector("a.embed-card-title")!);
    expect(opener.openUrl).toHaveBeenCalledExactlyOnceWith(GH);
  });

  it("an unknown domain shows a card with «Apri nel browser», which opens it outside the app", async () => {
    const url = "https://example.com";
    api.embedCard.mockResolvedValue(card("Example Domain", url));
    const { container } = show(block(url));
    await waitFor(() =>
      expect(container.querySelector(".embed-card-title")?.textContent).toBe("Example Domain")
    );
    expect(container.textContent).not.toContain("Carica sito");
    const open = [...container.querySelectorAll("a")].find((a) => a.textContent === "Apri nel browser");
    fireEvent.click(open!);
    expect(opener.openUrl).toHaveBeenCalledExactlyOnceWith(url);
    expect(container.querySelector("iframe")).toBeNull();
  });

  it("does not refetch or flash a card while the note is being typed", async () => {
    api.embedCard.mockResolvedValue(card("tauri-apps/tauri"));
    const { container, rerender } = show(block(GH));
    await waitFor(() => expect(container.querySelector(".embed-card-title")).toBeTruthy());
    for (const extra of ["a", "ab", "abc"]) {
      rerender(<Preview {...base} content={block(GH) + "\n\n" + extra} />);
      await waitFor(() => expect(container.textContent).toContain(extra));
      expect(container.querySelector(".embed-card-skeleton")).toBeNull();
      expect(container.querySelector(".embed-card-title")?.textContent).toBe("tauri-apps/tauri");
    }
    expect(api.embedCard).toHaveBeenCalledTimes(1);
  });
});

describe("Preview — YouTube come scheda video", () => {
  const WATCH = "https://www.youtube.com/watch?v=aqz-KE-bpKQ";

  beforeEach(() => {
    resetCardCache();
    api.embedCard.mockReset();
    opener.openUrl.mockClear();
  });

  it("creates no iframe and shows the thumbnail card", async () => {
    api.embedCard.mockResolvedValue(card("Big Buck Bunny", WATCH));
    const { container } = show(block(WATCH));
    await waitFor(() =>
      expect(container.querySelector(".embed-card-title")?.textContent).toBe("Big Buck Bunny")
    );
    // The page's own image is the thumbnail: no separate i.ytimg request.
    expect(api.embedCard).toHaveBeenCalledExactlyOnceWith(WATCH);
    expect(container.querySelector(".embed-video-thumb img")).toBeTruthy();
    expect(container.querySelector(".embed-play")).toBeTruthy();
    expect(container.querySelector("iframe")).toBeNull();
  });

  it("«Guarda su YouTube» opens the original link", async () => {
    api.embedCard.mockResolvedValue(card("Big Buck Bunny", WATCH));
    const { container } = show(block(WATCH));
    await waitFor(() => expect(container.textContent).toContain("Guarda su YouTube"));
    const btn = [...container.querySelectorAll("button")].find(
      (b) => b.textContent === "Guarda su YouTube"
    );
    fireEvent.click(btn!);
    expect(opener.openUrl).toHaveBeenCalledExactlyOnceWith(WATCH);
  });
});

describe("Preview — librerie pesanti caricate solo se servono", () => {
  // A fresh module registry per test, so each factory call counts one real load.
  const showFresh = async (content: string, katexFails = false) => {
    vi.resetModules();
    loads.mermaid = 0;
    loads.katex = 0;
    mermaidCalls.log = [];
    // Counting stand-ins: a factory runs once per real load of the library.
    vi.doMock("mermaid", () => {
      loads.mermaid++;
      return {
        default: {
          initialize: (cfg: unknown) => void mermaidCalls.log.push(["initialize", cfg]),
          run: async () => void mermaidCalls.log.push(["run", null]),
        },
      };
    });
    vi.doMock("katex", () => {
      loads.katex++;
      if (katexFails) throw new Error("chunk failed");
      return { default: { renderToString: (tex: string) => `<span class="katex">${tex}</span>` } };
    });
    const { default: Fresh } = await import("./Preview");
    return render(<Fresh {...base} content={content} />);
  };

  it("does not load mermaid or katex for a plain note", async () => {
    const { container } = await showFresh("# Titolo\n\ntesto con `codice` e un prezzo di 5$");
    await waitFor(() => expect(container.querySelector("h1")).not.toBeNull());
    expect(loads).toEqual({ mermaid: 0, katex: 0 });
  });

  it("loads katex, not mermaid, for a note with math", async () => {
    const { container } = await showFresh("formula $x^2$");
    await waitFor(() => expect(container.querySelector(".katex")).not.toBeNull());
    expect(loads).toEqual({ mermaid: 0, katex: 1 });
  });

  it("loads mermaid for a note with a mermaid block", async () => {
    const { container } = await showFresh("```mermaid\nflowchart TD\n  A --> B\n```");
    await waitFor(() => expect(container.querySelector(".mermaid")).not.toBeNull());
    await waitFor(() => expect(loads.mermaid).toBe(1));
  });

  it("still renders the note, with the $ text literal, when the katex chunk fails to load", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    const { container } = await showFresh("# Titolo\n\nformula $x^2$", true);
    await waitFor(() => expect(container.querySelector("h1")).not.toBeNull());
    expect(container.textContent).toContain("$x^2$");
    process.off("unhandledRejection", unhandled);
    expect(unhandled).not.toHaveBeenCalled();
  });

  it("initialises mermaid in strict mode before running it", async () => {
    await showFresh("```mermaid\nflowchart TD\n  A --> B\n```");
    await waitFor(() => expect(mermaidCalls.log.map(([n]) => n)).toEqual(["initialize", "run"]));
    expect(mermaidCalls.log[0][1]).toMatchObject({ securityLevel: "strict" });
  });
});

// A note's CSS must not reach the app's own panels (e.g. hide the "trust this folder?" question).
describe("Preview — stile e moduli scritti in una nota", () => {
  it("drops <style> and <form>, keeps the text around them", async () => {
    const { container } = show(
      'Prima\n\n<style>.git-panel{display:none}</style>\n\n<form action="https://evil.test"><input type="password"></form>\n\nDopo'
    );
    await waitFor(() => expect(container.textContent).toContain("Dopo"));
    expect(container.textContent).toContain("Prima");
    expect(container.querySelector("style")).toBeNull();
    expect(container.querySelector("form")).toBeNull();
  });

  it("keeps inline colours", async () => {
    const { container } = show('<span style="color: red">rosso</span>');
    await waitFor(() => expect(container.querySelector("span")?.style.color).toBe("red"));
  });
});

describe("Preview — titoli e link", () => {
  it("gives a heading the id the outline looks for", async () => {
    const { container } = show("## Pane & *vino* [[Nota|qui]] 🦊\n\n# Uno");
    await waitFor(() => expect(container.querySelector("h1")).not.toBeNull());
    expect(container.querySelector("h1")?.id).toBe("h-uno");
    expect(container.querySelector("h2")?.id).toBe("h-pane-vino-qui");
  });

  it("finds the link after a [[ left open on the same line", async () => {
    const { container } = show("aperto [[ poi [[Nota#parte|vedi]]");
    await waitFor(() => expect(container.querySelector("a.wikilink")?.textContent).toBe("vedi"));
    expect(container.querySelector("a.wikilink")?.getAttribute("data-wiki")).toBe("Nota");
  });

  it("shows a closed embed before one left open", async () => {
    const { container } = show("```embed\nhttps://youtu.be/aqz-KE-bpKQ\n```\n\n```embed\nhttps://aperto.test\n", true);
    await waitFor(() => expect(container.querySelectorAll("[data-embed-id]")).toHaveLength(1));
  });
});

describe("Preview — caselle dei task", () => {
  it("a task of an embedded note is not clickable and takes no index", async () => {
    const toggled: number[] = [];
    const { container } = render(
      <Preview
        {...base}
        resolveNote={async () => "- [ ] altrove"}
        onToggleTask={(i) => toggled.push(i)}
        content={"![[Altra]]\n\n- [ ] qui\n"}
      />
    );
    await waitFor(() => expect(container.querySelectorAll("input[type=checkbox]")).toHaveLength(2));
    const [embedded, own] = container.querySelectorAll<HTMLInputElement>("input[type=checkbox]");
    fireEvent.click(embedded);
    fireEvent.click(own);
    expect(embedded.disabled).toBe(true);
    expect(toggled).toEqual([0]);
  });
});

describe("Preview e toggleTaskAt vedono gli stessi task", () => {
  const notes = [
    "- [ ] a\n  - [x] nested\n    1. [ ] deeper\n- [X] upper\n",
    "* [ ] star\n+ [ ] plus\n1) [ ] paren\n10. [x] ten\n",
    "> - [ ] quoted\n>\n> > * [x] twice\n\n> [!note] Callout\n> - [ ] in callout\n",
    "```\n- [ ] code\n```\n~~~~\n- [ ] tilde\n~~~\n- [ ] still code\n~~~~\n- [ ] after\n",
    "> ```\n> - [ ] quoted code\n> ```\n- [ ] real\n",
    "---\ntags: [x]\n---\n- [ ] after front matter\n",
    "- [ ]\n- [] no\n-[ ] no\n- [ ] yes\n- [y] no\n",
    "- [ ] tab\tinside\n\t- [ ] tab indent\n- [ ] 🦊 emoji\n",
    "- [ ] crlf one\r\n- [x] crlf two\r\n",
    "Text\n- [ ] right after a paragraph\n\n| a |\n|---|\n| - [ ] cell |\n",
    "- [ ] top\n\n    - [ ] nested after blank\n- [ ] last\n",
    "1. [ ] one\n\n        code in item\n- [ ] two\n",
  ];
  // Cases the line scan got wrong: they must count the same way as Preview.
  const hard = [
    "Intro\n\n    - [ ] indented code\n\n- [ ] real\n",
    "\t- [ ] tab code\n\n- [ ] real\n",
    "<div>\n- [ ] raw html\n</div>\n\n- [ ] real\n",
    "<!--\n- [ ] commented\n-->\n- [ ] real\n",
  ];

  const check = async (note: string) => {
    const { container, unmount } = show(note);
    await waitFor(() => expect(container.querySelector("input.task-cb")).not.toBeNull());
    const boxes = [...container.querySelectorAll<HTMLInputElement>("input.task-cb")];
    const expected = boxes.map((b) => !b.checked);
    unmount();
    for (const [i, checked] of expected.entries()) {
      const next = toggleTaskAt(note, i);
      expect(next, `task ${i}`).not.toBeNull();
      // Rendering the toggled note flips exactly that box.
      const after = show(next!);
      const cbs = () => after.container.querySelectorAll<HTMLInputElement>("input.task-cb");
      await waitFor(() => expect(cbs()).toHaveLength(boxes.length));
      const states = [...cbs()].map((b) => b.checked);
      expect(states[i], `task ${i}`).toBe(checked);
      expect(states.filter((_, j) => j !== i)).toEqual(boxes.filter((_, j) => j !== i).map((b) => b.checked));
      after.unmount();
    }
    expect(toggleTaskAt(note, boxes.length)).toBeNull();
  };
  // Two renders per task. Detecting the language of a code block takes seconds under jsdom
  // (milliseconds in the app), and over 30 s on a busy CI machine.
  it.each(notes)("%j", { timeout: 120_000 }, check);
  it.each(hard)("%j", { timeout: 120_000 }, check);
});

describe("Preview — digitazione veloce", () => {
  it("rebuilds once the typing pauses, not on every key", async () => {
    const resolveNote = vi.fn(async () => "testo incluso");
    const props = { ...base, resolveNote };
    const { container, rerender } = render(<Preview {...props} content={"![[A]]\n\nx"} />);
    await waitFor(() => expect(resolveNote).toHaveBeenCalledTimes(1));
    for (const tail of ["xy", "xyz", "xyzw", "xyzwv", "xyzwvu"]) {
      rerender(<Preview {...props} content={"![[A]]\n\n" + tail} />);
    }
    await waitFor(() => expect(container.textContent).toContain("xyzwvu"));
    expect(resolveNote).toHaveBeenCalledTimes(2);
  });
});

// The editor never draws a link across lines; Preview must agree, or an
// unclosed "[[" swallows everything up to the next "]]" lines below.
describe("Preview — link che andrebbero a capo", () => {
  it("an unclosed [[ does not turn the following lines into a link", async () => {
    const { container } = show("Apri [[ mai chiuso\n\naltro testo ]] e [[Vera]]");
    await waitFor(() => expect(container.textContent).toContain("altro testo"));
    const links = [...container.querySelectorAll("a.wikilink")].map((a) => a.textContent);
    expect(links).toEqual(["Vera"]);
  });

  it("an alias cannot continue on the next line either", async () => {
    const { container } = show("[[Nota|inizio\nfine]] e [[Altra|ok]]");
    await waitFor(() => expect(container.textContent).toContain("fine"));
    expect([...container.querySelectorAll("a.wikilink")].map((a) => a.textContent)).toEqual(["ok"]);
  });

  it("links on one line still work, alias and heading included", async () => {
    const { container } = show("[[Nota#Titolo|vai]] e [[ Altra ]]");
    await waitFor(() => expect(container.querySelectorAll("a.wikilink")).toHaveLength(2));
    expect([...container.querySelectorAll("a.wikilink")].map((a) => a.textContent)).toEqual(["vai", "Altra"]);
  });
});

describe("Preview — block embeds", () => {
  const embed = (content: string, note: string) =>
    render(<Preview {...base} resolveNote={async () => note} content={content} />);

  it("shows the tagged paragraph without its ^id", async () => {
    const { container } = embed("![[Nota#^abc]]", "prima\n\nriga uno\nriga due ^abc\n\ndopo");
    await waitFor(() => expect(container.querySelector(".transclusion")).toBeTruthy());
    expect(container.textContent).toContain("riga due");
    expect(container.textContent).not.toContain("^abc");
    expect(container.textContent).not.toContain("dopo");
  });

  // The id went into a RegExp as typed: "(" made it throw and the preview never updated.
  it("embeds a block whose id has regex characters", async () => {
    const { container } = embed("![[Nota#^x(1]]", "testo ^x(1");
    await waitFor(() => expect(container.querySelector(".transclusion")).toBeTruthy());
    expect(container.textContent).toContain("testo");
    expect(container.textContent).not.toContain("^x(1");
  });
});

describe("Preview — il codice resta com'è scritto", () => {
  const F = "```";
  // Named: guessing the language takes seconds under jsdom.
  const OPEN = `${F}text`;
  const code = async (md: string) => {
    const { container } = show(`${md}\n\nfine`);
    await waitFor(() => expect(container.textContent).toContain("fine"));
    return [...container.querySelectorAll("code")].map((c) => c.textContent);
  };

  it.fails.each([
    ["a C include", "#include <stdio.h>"],
    ["a CSS colour", "a { color: #fff; }"],
    ["a wikilink", "scrivi [[Nota]] e ![[foto.png]]"],
    ["shell variables", "echo $HOME and $PATH"],
    ["a callout", "> [!note] ciao"],
  ])("%s in a code block", async (_n, text) => {
    expect(await code(`${OPEN}\n${text}\n${F}`)).toEqual([`${text}\n`]);
    expect(await code(`> ${OPEN}\n> ${text}\n> ${F}`)).toEqual([`${text}\n`]);
  });

  it.fails("indented code, but not the text of a list item", async () => {
    expect(await code("testo\n\n    [[Nota]] #tag")).toEqual(["[[Nota]] #tag\n"]);
  });

  it.fails("inline code, also with double backticks", async () => {
    expect(await code("usa `[[Nota]]`, `` a ` #tag `` e `$a$`")).toEqual(["[[Nota]]", "a ` #tag", "$a$"]);
  });

  it.fails("a note is not embedded inside code", async () => {
    const resolveNote = vi.fn(async () => "TESTO");
    const { container } = render(<Preview {...base} resolveNote={resolveNote} content={`${OPEN}\n![[Nota]]\n${F}\n\nfine`} />);
    await waitFor(() => expect(container.textContent).toContain("fine"));
    expect(container.textContent).not.toContain("TESTO");
  });

  it("code inside a callout is still code, and links around code still work", async () => {
    const { container } = show(`> [!tip] Prova\n> ${OPEN}\n> uno\n> ${F}\n\n[[Nota]] \`x\` #tag\n\n- voce\n\n    [[Altra]]`);
    await waitFor(() => expect(container.querySelectorAll("a.wikilink")).toHaveLength(2));
    expect(container.querySelector(".callout code")?.textContent).toBe("uno\n");
    expect(container.querySelector("a.tag")?.getAttribute("data-tag")).toBe("tag");
  });
});

describe("Preview — prezzi, tag accentati e titoli", () => {
  const see = async (md: string) => {
    const { container } = show(`${md}\n\nfine`);
    await waitFor(() => expect(container.textContent).toContain("fine"), { timeout: 5000 });
    return container;
  };

  it.fails.each(["costa 5$ oppure 10$ al mese", "da $5 a $10", "fra $20,000 e $30,000"])("%s is not math", async (t) => {
    const c = await see(t);
    expect(c.querySelector(".katex")).toBeNull();
    expect(c.textContent).toContain(t);
  });

  it("math is still math", async () => {
    expect((await see("$x$ e $a + b$, poi\n\n$$\nc\n$$")).querySelectorAll(".katex")).toHaveLength(3);
  });

  it.fails("a tag keeps its accented letters, like in the tag panel", async () => {
    const c = await see("vedi #università/analisi oggi");
    expect(c.querySelector("a.tag")?.getAttribute("data-tag")).toBe("università/analisi");
  });

  it.fails("equal and accented headings get the ids the outline looks for", async () => {
    const c = await see("# Note\n\n# Città\n\n# Note");
    expect([...c.querySelectorAll("h1")].map((h) => h.id)).toEqual(["h-note", "h-città", "h-note--2"]);
  });
});
