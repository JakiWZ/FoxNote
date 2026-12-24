// Notion-style embeds: turn a URL the user pasted into something that can
// actually be framed. Most services refuse to be iframed with the URL you copy
// from the address bar (X-Frame-Options / frame-ancestors), so each provider
// maps its share URL onto its documented embed endpoint.

/** A whole ```embed fence, its body captured. Run it on the text up to `lastFenceEnd`. */
export const EMBED_FENCE = /^```embed[ \t]*\n([\s\S]*?)^```[ \t]*$/gm;

/**
 * Where the last closing fence of `src` ends. Past it EMBED_FENCE cannot match,
 * and each opening would read to the end of the note: thousands took seconds.
 */
export function lastFenceEnd(src: string): number {
  let end = 0;
  for (const m of src.matchAll(/^```[ \t]*$/gm)) end = m.index + m[0].length;
  return end;
}

type EmbedKind =
  | "iframe" // framed remote content
  | "pdf" // PDF viewer (local file or remote URL)
  | "html" // user-authored HTML, rendered sandboxed
  | "post" // X post rebuilt from oEmbed; `src` is the clean post URL
  | "gist" // GitHub Gist rebuilt from the API; `src` is the gist id
  | "link-card" // Open Graph card; unknown domains can still be framed on request
  | "video-card"; // video thumbnail card, played in the system browser

/** Height strategy for the embed box. */
type Aspect = "video" | "square" | "tall" | "wide";

export interface Provider {
  id: string;
  /** Human-readable name, shown in the insert dialog and the link card. */
  name: string;
  /** Hostname suffixes this provider claims. */
  hosts: string[];
  aspect: Aspect;
  /**
   * Map a share URL to an embeddable one. Return null when this particular
   * URL from an otherwise-known host isn't embeddable.
   */
  toEmbedUrl: (u: URL) => string | null;
  /** Providers that only offer <script> embeds, which we cannot use. */
  frameable?: false;
}

const id = (u: URL) => u.toString();

/**
 * Sandbox for provider iframes, in Preview and Live. Providers need their own
 * origin and scripts to work; "allow-same-origin" here is the provider's origin.
 */
export const PROVIDER_SANDBOX =
  "allow-scripts allow-same-origin allow-popups allow-forms allow-presentation";

export const PROVIDERS: Provider[] = [
  {
    id: "figma",
    name: "Figma",
    hosts: ["figma.com", "embed.figma.com"],
    aspect: "video",
    // Embed Kit 2.0: embed.figma.com/{design|board|proto}/<key>/<slug>.
    // The older figma.com/embed?url=… endpoint is no longer accepted.
    toEmbedUrl: (u) => {
      if (u.hostname === "embed.figma.com") return id(u);
      const m = u.pathname.match(/^\/(design|file|proto|board)\/([^/]+)(?:\/([^/?]+))?/);
      if (!m) return null;
      const kind = m[1] === "file" ? "design" : m[1];
      const slug = m[3] ? `/${m[3]}` : "";
      return `https://embed.figma.com/${kind}/${m[2]}${slug}?embed-host=foxnote`;
    },
  },
  {
    id: "gist",
    name: "GitHub Gist",
    hosts: ["gist.github.com"],
    aspect: "tall",
    // Never framed: resolveEmbed rebuilds the gist from the API (kind "gist").
    toEmbedUrl: () => null,
    frameable: false,
  },
  {
    id: "gdrive",
    name: "Google Drive",
    hosts: ["drive.google.com"],
    aspect: "tall",
    toEmbedUrl: (u) => {
      const m = u.pathname.match(/\/file\/d\/([^/]+)/);
      if (m) return `https://drive.google.com/file/d/${m[1]}/preview`;
      if (u.pathname.includes("/folderview") || u.searchParams.get("id")) {
        const fid = u.searchParams.get("id");
        return fid ? `https://drive.google.com/embeddedfolderview?id=${fid}` : null;
      }
      return null;
    },
  },
  {
    id: "gdocs",
    name: "Google Docs",
    hosts: ["docs.google.com"],
    aspect: "tall",
    toEmbedUrl: (u) => {
      // /document|spreadsheets|presentation/d/<id>/edit -> /preview
      const m = u.pathname.match(/^\/(document|spreadsheets|presentation)\/d\/([^/]+)/);
      if (!m) return null;
      const [, kind, docId] = m;
      if (kind === "presentation") {
        return `https://docs.google.com/presentation/d/${docId}/embed`;
      }
      return `https://docs.google.com/${kind}/d/${docId}/preview`;
    },
  },
  {
    id: "gmaps",
    name: "Google Maps",
    hosts: ["google.com", "www.google.com", "maps.google.com"],
    aspect: "video",
    toEmbedUrl: (u) => {
      if (!u.pathname.startsWith("/maps")) return null;
      if (u.pathname.startsWith("/maps/embed")) return id(u);
      // A plain maps link isn't embeddable; use the query-based embed form.
      const place = u.pathname.match(/^\/maps\/place\/([^/]+)/)?.[1];
      const view = u.pathname.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?),(\d+(?:\.\d+)?)z/);
      let q = u.searchParams.get("q");
      if (!q && place) {
        try {
          q = decodeURIComponent(place.replace(/\+/g, " "));
        } catch {
          return null; // malformed percent-escape
        }
      }
      if (!q && view) {
        return `https://maps.google.com/maps?q=${view[1]},${view[2]}&z=${view[3]}&output=embed`;
      }
      if (!q) return `https://maps.google.com/maps?q=${encodeURIComponent(id(u))}&output=embed`;
      const ll = place && view ? `&ll=${view[1]},${view[2]}` : "";
      const z = view ? `&z=${view[3]}` : "";
      return `https://maps.google.com/maps?q=${encodeURIComponent(q)}${ll}${z}&output=embed`;
    },
  },
  {
    id: "youtube",
    name: "YouTube",
    hosts: ["youtube.com", "youtu.be", "www.youtube.com", "m.youtube.com"],
    aspect: "video",
    // Playback inside the app fails with Error 153 (tauri:// origin): resolveEmbed
    // turns video links into a thumbnail card instead.
    frameable: false,
    toEmbedUrl: () => null,
  },
  {
    id: "vimeo",
    name: "Vimeo",
    hosts: ["vimeo.com", "player.vimeo.com"],
    aspect: "video",
    toEmbedUrl: (u) => {
      if (u.hostname.startsWith("player.")) return id(u);
      const m = u.pathname.match(/\/(\d+)/);
      return m ? `https://player.vimeo.com/video/${m[1]}` : null;
    },
  },
  {
    id: "loom",
    name: "Loom",
    hosts: ["loom.com", "www.loom.com"],
    aspect: "video",
    toEmbedUrl: (u) => {
      const m = u.pathname.match(/\/(?:share|embed)\/([^/?]+)/);
      return m ? `https://www.loom.com/embed/${m[1]}` : null;
    },
  },
  {
    id: "spotify",
    name: "Spotify",
    hosts: ["open.spotify.com", "spotify.com"],
    aspect: "wide",
    toEmbedUrl: (u) =>
      u.pathname.startsWith("/embed")
        ? id(u)
        : `https://open.spotify.com/embed${u.pathname}`,
  },
  {
    id: "soundcloud",
    name: "SoundCloud",
    hosts: ["soundcloud.com", "w.soundcloud.com"],
    aspect: "wide",
    toEmbedUrl: (u) =>
      u.hostname.startsWith("w.")
        ? id(u)
        : `https://w.soundcloud.com/player/?url=${encodeURIComponent(id(u))}`,
  },
  {
    id: "excalidraw",
    name: "Excalidraw",
    hosts: ["excalidraw.com"],
    aspect: "video",
    toEmbedUrl: (u) => id(u),
  },
  {
    id: "codepen",
    name: "CodePen",
    hosts: ["codepen.io"],
    aspect: "video",
    toEmbedUrl: (u) => {
      const m = u.pathname.match(/^\/([^/]+)\/(?:pen|embed|details|full)\/([^/?]+)/);
      return m ? `https://codepen.io/${m[1]}/embed/${m[2]}` : null;
    },
  },
  {
    id: "codesandbox",
    name: "CodeSandbox",
    hosts: ["codesandbox.io"],
    aspect: "video",
    toEmbedUrl: (u) => {
      if (u.pathname.startsWith("/embed/")) return id(u);
      const m = u.pathname.match(/^\/(?:s|p\/sandbox)\/([^/?]+)/);
      return m ? `https://codesandbox.io/embed/${m[1]}` : null;
    },
  },
  {
    id: "replit",
    name: "Replit",
    hosts: ["replit.com", "repl.it"],
    aspect: "video",
    toEmbedUrl: (u) => {
      u.searchParams.set("embed", "true");
      return id(u);
    },
  },
  {
    id: "miro",
    name: "Miro",
    hosts: ["miro.com"],
    aspect: "video",
    toEmbedUrl: (u) => {
      if (u.pathname.includes("/live-embed/")) return id(u);
      const m = u.pathname.match(/\/board\/([^/?]+)/);
      return m ? `https://miro.com/app/live-embed/${m[1]}/` : null;
    },
  },
  {
    id: "canva",
    name: "Canva",
    hosts: ["canva.com", "www.canva.com"],
    aspect: "video",
    toEmbedUrl: (u) => {
      const m = u.pathname.match(/\/design\/([^/]+)\/([^/]+)/);
      if (!m) return null;
      return `https://www.canva.com/design/${m[1]}/${m[2]}/view?embed`;
    },
  },
  {
    id: "whimsical",
    name: "Whimsical",
    hosts: ["whimsical.com"],
    aspect: "video",
    toEmbedUrl: (u) =>
      u.pathname.startsWith("/embed")
        ? id(u)
        : `https://whimsical.com/embed${u.pathname}`,
  },
  {
    id: "lucidchart",
    name: "Lucidchart",
    hosts: ["lucid.app", "lucidchart.com", "www.lucidchart.com"],
    aspect: "video",
    toEmbedUrl: (u) =>
      u.pathname.includes("embeddedchart") ? id(u) : null,
  },
  {
    id: "airtable",
    name: "Airtable",
    hosts: ["airtable.com"],
    aspect: "tall",
    toEmbedUrl: (u) => {
      if (u.pathname.startsWith("/embed/")) return id(u);
      const share = u.pathname.match(/\/(shr[^/?]+)/);
      return share ? `https://airtable.com/embed/${share[1]}` : null;
    },
  },
  {
    id: "typeform",
    name: "Typeform",
    hosts: ["typeform.com", "form.typeform.com"],
    aspect: "tall",
    toEmbedUrl: (u) => {
      const m = u.pathname.match(/\/to\/([^/?]+)/);
      return m ? `https://form.typeform.com/to/${m[1]}` : null;
    },
  },
  {
    id: "twitch",
    name: "Twitch",
    hosts: ["twitch.tv", "www.twitch.tv"],
    aspect: "video",
    toEmbedUrl: (u) => {
      const channel = u.pathname.split("/").filter(Boolean)[0];
      return channel
        ? `https://player.twitch.tv/?channel=${channel}&parent=localhost`
        : null;
    },
  },
  // --- Known, but not frameable: shown as a link card instead of a blank box.
  {
    id: "x",
    name: "X (Twitter)",
    hosts: ["twitter.com", "x.com"],
    aspect: "wide",
    frameable: false,
    toEmbedUrl: () => null,
  },
  {
    id: "gitlab",
    name: "GitLab",
    hosts: ["gitlab.com"],
    aspect: "tall",
    // GitLab snippets only document a <script> embed, which we can't run.
    frameable: false,
    toEmbedUrl: () => null,
  },
  {
    id: "github",
    name: "GitHub",
    hosts: ["github.com"],
    aspect: "tall",
    frameable: false,
    toEmbedUrl: () => null,
  },
];

export interface ResolvedEmbed {
  kind: EmbedKind;
  /**
   * Final URL to load. For a link card: empty, or for an unknown domain the URL
   * itself, which gets «Apri nel browser». For a video card: the thumbnail.
   */
  src: string;
  /** Display name of the provider, or the hostname for unknown domains. */
  provider: string;
  aspect: Aspect;
  /** Original URL, kept for link cards and the confirm prompt. */
  href: string;
}

function parse(url: string): URL | null {
  try {
    return new URL(url.trim());
  } catch {
    return null;
  }
}

/** The video id of a YouTube watch, youtu.be, /shorts/ or /embed/ link. */
function youtubeId(u: URL): string | null {
  const vid = u.hostname.endsWith("youtu.be")
    ? u.pathname.slice(1)
    : (u.searchParams.get("v") ?? u.pathname.match(/^\/(?:shorts|embed)\/([^/]+)/)?.[1]);
  // It ends up in a URL path, so anything but an id's characters is refused.
  return vid && /^[\w-]+$/.test(vid) ? vid : null;
}

/** `x.com/<user>/status/<digits>` (also twitter.com, www., mobile.) without query or fragment. */
function postUrl(u: URL): string | null {
  const host = u.hostname.replace(/^(www|mobile)\./i, "").toLowerCase();
  const path = u.pathname.replace(/\/$/, "");
  return /^\/\w{1,50}\/status\/\d{1,25}$/.test(path) ? `https://${host}${path}` : null;
}

/** The id of `gist.github.com/<user>/<id>[.js|.pibb]` (hex, as the Rust side also requires). */
function gistId(u: URL): string | null {
  const last = u.pathname.split("/").filter(Boolean).pop()?.replace(/\.(js|pibb|json)$/, "");
  return last && /^[0-9a-f]{1,64}$/i.test(last) ? last : null;
}

/**
 * Remote or vault, from the note's own link: a vault file's converted URL is
 * asset:// on macOS but http://asset.localhost/ on Windows and Android.
 */
const isRemote = (r: ResolvedEmbed) => /^https?:\/\//i.test(r.href);

/** Sandbox for a framed embed: providers need their origin; vault files are untrusted, so no scripts, no origin. */
export const frameSandbox = (r: ResolvedEmbed) => (isRemote(r) ? PROVIDER_SANDBOX : "");

export function findProvider(url: string): Provider | null {
  const u = parse(url);
  if (!u) return null;
  const host = u.hostname.replace(/^www\./, "");
  return (
    PROVIDERS.find((p) =>
      p.hosts.some((h) => host === h.replace(/^www\./, "") || host.endsWith(`.${h}`))
    ) ?? null
  );
}

export function isKnownProvider(url: string): boolean {
  return findProvider(url) !== null;
}

/**
 * Resolve a line from an ```embed block.
 * `toLocalSrc` converts a vault-relative path into something the WebView can
 * load (Tauri's convertFileSrc); omitted in tests, where only URLs matter.
 */
export function resolveEmbed(
  raw: string,
  toLocalSrc?: (relativePath: string) => string
): ResolvedEmbed | null {
  const value = raw.trim();
  if (!value) return null;

  // `card:<url>` forces the link card, whatever the URL would resolve to.
  if (/^card:https?:/i.test(value)) {
    const inner = resolveEmbed(value.slice(5));
    return inner && { ...inner, kind: "link-card", src: inner.kind === "link-card" ? inner.src : "" };
  }

  // Local PDF inside the vault: no scheme, ends in .pdf
  if (!/^[a-z][\w+.-]*:/i.test(value)) {
    if (/\.pdf$/i.test(value)) {
      return {
        kind: "pdf",
        src: toLocalSrc ? toLocalSrc(value) : value,
        provider: "PDF",
        aspect: "tall",
        href: value,
      };
    }
    return null;
  }

  const u = parse(value);
  if (!u) return null;
  // Only ever load over http(s); no file:, javascript:, data: …
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;

  if (/\.pdf$/i.test(u.pathname)) {
    return { kind: "pdf", src: value, provider: "PDF", aspect: "tall", href: value };
  }

  const provider = findProvider(value);
  if (provider) {
    const vid = provider.id === "youtube" ? youtubeId(u) : null;
    if (vid) {
      return {
        kind: "video-card",
        src: `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
        provider: provider.name,
        aspect: provider.aspect,
        href: value,
      };
    }
    const gist = provider.id === "gist" ? gistId(u) : null;
    if (gist) {
      return { kind: "gist", src: gist, provider: provider.name, aspect: provider.aspect, href: value };
    }
    const post = provider.id === "x" ? postUrl(u) : null;
    if (post) {
      return { kind: "post", src: post, provider: provider.name, aspect: provider.aspect, href: value };
    }
    if (provider.frameable === false) {
      return {
        kind: "link-card",
        src: "",
        provider: provider.name,
        aspect: provider.aspect,
        href: value,
      };
    }
    const src = provider.toEmbedUrl(new URL(value));
    if (!src) {
      return {
        kind: "link-card",
        src: "",
        provider: provider.name,
        aspect: provider.aspect,
        href: value,
      };
    }
    return { kind: "iframe", src, provider: provider.name, aspect: provider.aspect, href: value };
  }

  // Unknown domain: a card, never a frame (CSP frame-src is an allowlist).
  return {
    kind: "link-card",
    src: value,
    provider: u.hostname,
    aspect: "video",
    href: value,
  };
}
