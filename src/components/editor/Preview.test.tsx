import { describe, expect, it, vi } from "vitest";
import { render, waitFor } from "@testing-library/react";
import Preview from "./Preview";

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

const show = (content: string) => render(<Preview {...base} content={content} />);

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

describe("Preview — embed legittimi", () => {
  it("builds the iframe for an allowlisted provider", async () => {
    const { container } = show("```embed\nhttps://www.youtube.com/watch?v=abc123\n```");
    await waitFor(() => expect(container.querySelector("iframe")).toBeTruthy());
    const frame = container.querySelector("iframe")!;
    expect(frame.getAttribute("src")).toBe("https://www.youtube.com/embed/abc123");
  });

  it("sandboxes provider embeds", async () => {
    const { container } = show("```embed\nhttps://www.youtube.com/watch?v=abc123\n```");
    await waitFor(() => expect(container.querySelector("iframe")).toBeTruthy());
    expect(container.querySelector("iframe")!.getAttribute("sandbox")).toContain(
      "allow-scripts"
    );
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

  it("does not load an unknown domain until confirmed", async () => {
    const { container } = show("```embed\nhttps://dominio-sconosciuto.test/x\n```");
    await waitFor(() =>
      expect(container.querySelector(".embed-confirm")).toBeTruthy()
    );
    expect(container.querySelector("iframe")).toBeNull();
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
