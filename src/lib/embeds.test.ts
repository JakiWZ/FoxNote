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

  it("turns a YouTube watch link into an /embed link", () => {
    const r = resolveEmbed("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
    expect(r?.src).toBe("https://www.youtube.com/embed/dQw4w9WgXcQ");
  });

  it("handles youtu.be short links", () => {
    const r = resolveEmbed("https://youtu.be/dQw4w9WgXcQ");
    expect(r?.src).toBe("https://www.youtube.com/embed/dQw4w9WgXcQ");
  });

  it("uses the .pibb endpoint for gists", () => {
    const r = resolveEmbed("https://gist.github.com/octocat/aa5a315d61ae9438b18d");
    expect(r?.kind).toBe("iframe");
    expect(r?.src).toBe("https://gist.github.com/octocat/aa5a315d61ae9438b18d.pibb");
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
    const already = "https://www.youtube.com/embed/dQw4w9WgXcQ";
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
  it("falls back to a link card for X/Twitter", () => {
    const r = resolveEmbed("https://x.com/user/status/123");
    expect(r?.kind).toBe("link-card");
    expect(r?.provider).toBe("X (Twitter)");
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
  it("asks for confirmation before loading an unknown domain", () => {
    const r = resolveEmbed("https://esempio.com/qualcosa");
    expect(r?.kind).toBe("confirm");
    expect(r?.provider).toBe("esempio.com");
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
