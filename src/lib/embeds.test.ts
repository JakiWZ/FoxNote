import { describe, expect, it } from "vitest";
import { resolveEmbed, isKnownProvider, findProvider } from "./embeds";

describe("resolveEmbed — share URL to embeddable URL", () => {
  it("maps a Figma link to Embed Kit 2.0 (embed.figma.com)", () => {
    const r = resolveEmbed("https://www.figma.com/design/abc123/Mio-File?node-id=1-2");
    expect(r?.kind).toBe("iframe");
    expect(r?.provider).toBe("Figma");
    expect(r?.src).toBe("https://embed.figma.com/design/abc123/Mio-File?embed-host=foxnote");
  });

  it("treats a legacy /file/ Figma link as a design embed", () => {
    const r = resolveEmbed("https://www.figma.com/file/abc123/Design");
    expect(r?.src).toBe("https://embed.figma.com/design/abc123/Design?embed-host=foxnote");
  });

  it("keeps a FigJam board as board", () => {
    const r = resolveEmbed("https://www.figma.com/board/xyz/Lavagna");
    expect(r?.src).toBe("https://embed.figma.com/board/xyz/Lavagna?embed-host=foxnote");
  });

  it("resolves gists to the gist id, never a frame", () => {
    for (const url of [
      "https://gist.github.com/octocat/aa5a315d61ae9438b18d",
      "https://gist.github.com/octocat/aa5a315d61ae9438b18d.js",
      "https://gist.github.com/octocat/aa5a315d61ae9438b18d#file-x-rb",
      "https://gist.github.com/aa5a315d61ae9438b18d",
    ]) {
      const r = resolveEmbed(url);
      expect(r?.kind, url).toBe("gist");
      expect(r?.src, url).toBe("aa5a315d61ae9438b18d");
      expect(r?.href, url).toBe(url);
    }
  });

  it("falls back to a link card for a gist link without an id", () => {
    expect(resolveEmbed("https://gist.github.com/octocat")?.kind).toBe("link-card");
    expect(resolveEmbed("https://gist.github.com/octocat/not-an-id")?.kind).toBe("link-card");
  });

  it("maps a Drive file link to /preview", () => {
    const r = resolveEmbed("https://drive.google.com/file/d/1AbC/view?usp=sharing");
    expect(r?.src).toBe("https://drive.google.com/file/d/1AbC/preview");
  });

  it("maps Google Docs and Slides to their embed forms", () => {
    expect(resolveEmbed("https://docs.google.com/document/d/XYZ/edit")?.src).toBe(
      "https://docs.google.com/document/d/XYZ/preview"
    );
    expect(resolveEmbed("https://docs.google.com/presentation/d/XYZ/edit")?.src).toBe(
      "https://docs.google.com/presentation/d/XYZ/embed"
    );
  });

  it("keeps an already-embeddable URL unchanged", () => {
    const already = "https://player.vimeo.com/video/76979871";
    expect(resolveEmbed(already)?.src).toBe(already);
  });
});

describe("resolveEmbed — Google Maps", () => {
  const src = (url: string) => resolveEmbed(url)?.src;

  it("embeds a /maps/place link by place name", () => {
    expect(src("https://www.google.com/maps/place/Colosseum")).toBe(
      "https://maps.google.com/maps?q=Colosseum&output=embed"
    );
  });

  it("keeps the place name and the @lat,lng,zoom view", () => {
    expect(
      src("https://www.google.com/maps/place/Colosseo,+Piazza+del+Colosseo/@41.89,12.49,17z/data=!3m1")
    ).toBe(
      "https://maps.google.com/maps?q=Colosseo%2C%20Piazza%20del%20Colosseo&ll=41.89,12.49&z=17&output=embed"
    );
  });

  it("uses the coordinates as query when there is no place", () => {
    expect(src("https://www.google.com/maps/@41.89,12.49,15z")).toBe(
      "https://maps.google.com/maps?q=41.89,12.49&z=15&output=embed"
    );
  });

  it("keeps ?q= and /maps/embed links as before", () => {
    expect(src("https://www.google.com/maps?q=Roma")).toBe(
      "https://maps.google.com/maps?q=Roma&output=embed"
    );
    expect(src("https://www.google.com/maps/embed?pb=abc")).toBe(
      "https://www.google.com/maps/embed?pb=abc"
    );
  });
});

describe("resolveEmbed — PDFs", () => {
  it("treats a vault-relative .pdf as a local PDF and resolves it", () => {
    const r = resolveEmbed("docs/manuale.pdf", (p) => `asset://localhost/${p}`);
    expect(r?.kind).toBe("pdf");
    expect(r?.src).toBe("asset://localhost/docs/manuale.pdf");
  });

  it("treats a remote .pdf URL as a PDF", () => {
    const r = resolveEmbed("https://example.com/paper.pdf");
    expect(r?.kind).toBe("pdf");
    expect(r?.src).toBe("https://example.com/paper.pdf");
  });
});

describe("resolveEmbed — providers that cannot be framed", () => {
  it("resolves X/Twitter status links to a post with a clean URL", () => {
    for (const url of [
      "https://x.com/jack/status/20",
      "https://twitter.com/jack/status/20?s=20",
      "https://www.twitter.com/jack/status/20/",
      "https://mobile.twitter.com/jack/status/20#x",
    ]) {
      const r = resolveEmbed(url);
      expect(r?.kind, url).toBe("post");
      expect(r?.src, url).toMatch(/^https:\/\/(x|twitter)\.com\/jack\/status\/20$/);
      expect(r?.href, url).toBe(url);
      expect(r?.provider).toBe("X (Twitter)");
    }
  });

  it("falls back to a link card for X links that are not a post", () => {
    for (const url of ["https://x.com/jack", "https://x.com/jack/status/abc", "https://x.com/jack/status/20/photo/1"]) {
      expect(resolveEmbed(url)?.kind, url).toBe("link-card");
    }
  });

  it("falls back to a link card for GitLab snippets", () => {
    const r = resolveEmbed("https://gitlab.com/user/project/-/snippets/42");
    expect(r?.kind).toBe("link-card");
  });

  it("falls back to a link card for a known host with an unusable path", () => {
    // Lucidchart only embeds its embeddedchart URLs.
    const r = resolveEmbed("https://lucid.app/lucidchart/home");
    expect(r?.kind).toBe("link-card");
  });
});

describe("resolveEmbed — unknown and unsafe input", () => {
  it("shows an unknown domain as a link card marked as unknown", () => {
    const r = resolveEmbed("https://esempio.com/qualcosa");
    expect(r?.kind).toBe("link-card");
    expect(r?.provider).toBe("esempio.com");
    // A non-empty src marks the unknown domain, which gets «Apri nel browser».
    expect(r?.src).toBe("https://esempio.com/qualcosa");
  });

  it("gives known non-frameable providers no loadable src", () => {
    expect(resolveEmbed("https://github.com/tauri-apps/tauri")?.src).toBe("");
  });

  it("refuses non-http(s) schemes", () => {
    expect(resolveEmbed("javascript:alert(1)")).toBeNull();
    expect(resolveEmbed("file:///etc/passwd")).toBeNull();
    expect(resolveEmbed("data:text/html,<script>alert(1)</script>")).toBeNull();
  });

  it("returns null for empty or unparseable input", () => {
    expect(resolveEmbed("")).toBeNull();
    expect(resolveEmbed("   ")).toBeNull();
    expect(resolveEmbed("non un url")).toBeNull();
  });
});

describe("provider lookup", () => {
  it("recognises known hosts, with or without www", () => {
    expect(isKnownProvider("https://figma.com/file/x/y")).toBe(true);
    expect(isKnownProvider("https://www.figma.com/file/x/y")).toBe(true);
    expect(isKnownProvider("https://esempio.com")).toBe(false);
  });

  it("does not treat a lookalike domain as the real provider", () => {
    expect(findProvider("https://figma.com.evil.tld/file/x")).toBeNull();
  });
});

// YouTube refuses playback inside the app (Error 153 from the tauri:// origin),
// so it becomes a card with the video thumbnail instead of an iframe.
describe("resolveEmbed — YouTube video card", () => {
  const thumb = (id: string) => `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;

  it.each([
    ["https://www.youtube.com/watch?v=aqz-KE-bpKQ", "aqz-KE-bpKQ"],
    ["https://youtube.com/watch?feature=share&v=dQw4w9WgXcQ", "dQw4w9WgXcQ"],
    ["https://m.youtube.com/watch?v=dQw4w9WgXcQ&t=42s", "dQw4w9WgXcQ"],
    ["https://youtu.be/dQw4w9WgXcQ", "dQw4w9WgXcQ"],
    ["https://youtu.be/dQw4w9WgXcQ?si=abc", "dQw4w9WgXcQ"],
    ["https://www.youtube.com/shorts/aBcD_123-xy", "aBcD_123-xy"],
    ["https://www.youtube.com/embed/dQw4w9WgXcQ", "dQw4w9WgXcQ"],
    ["  https://www.youtube.com/watch?v=dQw4w9WgXcQ  ", "dQw4w9WgXcQ"],
  ])("reads the video id from %s", (url, id) => {
    const r = resolveEmbed(url);
    expect(r?.kind).toBe("video-card");
    expect(r?.provider).toBe("YouTube");
    expect(r?.src).toBe(thumb(id));
    expect(r?.href).toBe(url.trim());
  });

  it("never resolves YouTube to an iframe", () => {
    expect(resolveEmbed("https://www.youtube.com/watch?v=dQw4w9WgXcQ")?.kind).not.toBe("iframe");
  });

  it("falls back to a plain link card when there is no video id", () => {
    expect(resolveEmbed("https://www.youtube.com/@blender")?.kind).toBe("link-card");
    expect(resolveEmbed("https://youtu.be/")?.kind).toBe("link-card");
  });

  it("refuses an id that would change the thumbnail URL", () => {
    // The id goes into a URL path: anything but letters, digits, _ and - is not an id.
    const r = resolveEmbed("https://www.youtube.com/watch?v=..%2F..%2Fevil");
    expect(r?.kind).toBe("link-card");
    expect(r?.src).toBe("");
  });
});

describe("card: prefix", () => {
  it("forces a link card for a frameable URL, keeping href without the prefix", () => {
    const r = resolveEmbed("card:https://www.figma.com/design/abc/Name");
    expect(r?.kind).toBe("link-card");
    expect(r?.href).toBe("https://www.figma.com/design/abc/Name");
  });
  it("forces a card for a YouTube link too", () => {
    expect(resolveEmbed("card:https://youtu.be/dQw4w9WgXcQ")?.kind).toBe("link-card");
  });
  it("rejects non-http text after the prefix", () => {
    expect(resolveEmbed("card:javascript:alert(1)")).toBeNull();
    expect(resolveEmbed("card:notes.pdf")).toBeNull();
    expect(resolveEmbed("card:")).toBeNull();
  });
});
