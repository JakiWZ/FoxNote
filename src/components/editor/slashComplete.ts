// Slash commands: type `/` at the start of a line to insert Markdown snippets
// (Notion-style). Each option replaces the `/query` with a template.
import type { Completion, CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import { EditorView } from "@codemirror/view";

/** Icon key → SVG path data, drawn on the same 24×24 grid as Icon.tsx. */
const ICONS: Record<string, string> = {
  heading: "M6 4v16M18 4v16M6 12h12",
  list: "M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01",
  ordered: "M10 6h10M10 12h10M10 18h10M4 5h1v4M4 15h2v1H4v2h2",
  task: "M4 5h16v14H4zM8 12l3 3 5-6",
  toggle: "M9 6l6 6-6 6",
  quote: "M7 15V9h4v6H7Zm6 0V9h4v6h-4Z",
  code: "m8 8-4 4 4 4M16 8l4 4-4 4",
  table: "M4 5h16v14H4zM4 10h16M10 10v9",
  image: "M4 5h16v14H4zM4 16l4-4 4 4 3-3 5 5",
  link: "M9 15l6-6M10.5 5.5 12 4a4 4 0 0 1 6 6l-1.5 1.5M13.5 18.5 12 20a4 4 0 0 1-6-6l1.5-1.5",
  callout: "M12 4a6 6 0 0 0-3 11v3h6v-3a6 6 0 0 0-3-11ZM10 21h4",
  warning: "M12 4 2 20h20L12 4ZM12 10v5M12 18h.01",
  tip: "M4 12l5 5L20 6",
  rule: "M4 12h16",
  date: "M4 6h16v14H4zM16 3v5M8 3v5M4 11h16",
  time: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16ZM12 8v4l3 2",
  formula: "M6 5h11L9 12l8 7H6",
  embed: "M4 5h16v14H4zM9 9.5v5l4.5-2.5L9 9.5Z",
  video: "M4 6h12v12H4zM16 10l4-2.5v9L16 14",
  audio: "M11 5 6 9H3v6h3l5 4V5ZM15.5 9.5a4 4 0 0 1 0 5",
  file: "M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9ZM14 3v6h6",
  board: "M4 5h16v14H4zM10 5v14M16 5v14",
  calendar: "M4 6h16v14H4zM16 3v5M8 3v5M4 11h16",
  mention: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM16 12v1.5a2.5 2.5 0 0 0 5 0V12a9 9 0 1 0-4 7.5",
  import: "M12 15V4M8 11l4 4 4-4M5 20h14",
};

/** Menu sections, in the order they appear. */
export const CATEGORIES = [
  "Base",
  "Media",
  "Embed",
  "Database",
  "Avanzati",
  "Inline",
  "Importa",
] as const;
type Category = (typeof CATEGORIES)[number];

interface Snip {
  label: string;
  /** Markdown syntax shown, dimmed, on the right of the row. */
  detail: string;
  icon: keyof typeof ICONS;
  category: Category;
  /** Extra search terms, so `/h1` and `/testo` find the right block. */
  aliases: string[];
  // Text to insert; `$` marks where the cursor should land (optional).
  text: string;
  /**
   * Instead of inserting text, hand off to the app (which opens a dialog).
   * The app listens for this on `window` — CodeMirror can't open React UI.
   */
  event?: string;
}

/** Fired when the user picks /Embed; App opens the URL dialog. */
export const EMBED_EVENT = "foxnote:insert-embed";

const today = () => new Date().toLocaleDateString("sv-SE"); // AAAA-MM-GG, local day
const now = () => new Date().toTimeString().slice(0, 5);

const SNIPPETS = (): Snip[] => [
  // --- Base
  { label: "Testo", detail: "", icon: "heading", category: "Base", aliases: ["testo", "text", "paragrafo", "p"], text: "$" },
  { label: "Titolo 1", detail: "#", icon: "heading", category: "Base", aliases: ["h1", "titolo1", "heading1"], text: "# $" },
  { label: "Titolo 2", detail: "##", icon: "heading", category: "Base", aliases: ["h2", "titolo2", "heading2"], text: "## $" },
  { label: "Titolo 3", detail: "###", icon: "heading", category: "Base", aliases: ["h3", "titolo3", "heading3"], text: "### $" },
  { label: "Titolo 4", detail: "####", icon: "heading", category: "Base", aliases: ["h4", "titolo4", "heading4"], text: "#### $" },
  { label: "Elenco", detail: "-", icon: "list", category: "Base", aliases: ["lista", "puntato", "bullet", "ul"], text: "- $" },
  { label: "Elenco numerato", detail: "1.", icon: "ordered", category: "Base", aliases: ["numerata", "numbered", "ol"], text: "1. $" },
  { label: "Attività", detail: "- [ ]", icon: "task", category: "Base", aliases: ["todo", "task", "checkbox", "spunta"], text: "- [ ] $" },
  { label: "Toggle", detail: "details", icon: "toggle", category: "Base", aliases: ["scomparsa", "details", "collassabile"], text: "<details>\n<summary>$</summary>\n\n</details>" },
  { label: "Citazione", detail: ">", icon: "quote", category: "Base", aliases: ["quote", "cit"], text: "> $" },
  { label: "Codice", detail: "```", icon: "code", category: "Base", aliases: ["code", "blocco codice"], text: "```\n$\n```" },
  { label: "Separatore", detail: "---", icon: "rule", category: "Base", aliases: ["divider", "linea", "hr"], text: "---\n$" },

  // --- Media
  { label: "Immagine", detail: "![]()", icon: "image", category: "Media", aliases: ["image", "foto", "img"], text: "![]($)" },
  { label: "Video", detail: "<video>", icon: "video", category: "Media", aliases: ["filmato", "mp4"], text: '<video src="$" controls></video>' },
  { label: "Audio", detail: "<audio>", icon: "audio", category: "Media", aliases: ["suono", "mp3", "musica"], text: '<audio src="$" controls></audio>' },
  { label: "File", detail: "[]()", icon: "file", category: "Media", aliases: ["allegato", "attachment"], text: "[$]()" },

  // --- Embed
  { label: "Embed", detail: "URL", icon: "embed", category: "Embed", aliases: ["incorpora", "iframe", "figma", "gist", "drive", "youtube", "pdf", "excalidraw"], text: "", event: EMBED_EVENT },
  { label: "Embed HTML", detail: "html", icon: "embed", category: "Embed", aliases: ["html"], text: "```embed\nhtml\n$\n```" },

  // --- Database / viste
  { label: "Tabella", detail: "tabella", icon: "table", category: "Database", aliases: ["table", "griglia"], text: "| Col 1 | Col 2 |\n| --- | --- |\n| $ |  |" },
  { label: "Bacheca (Kanban)", detail: "## colonne", icon: "board", category: "Database", aliases: ["kanban", "board", "bacheca"], text: "## Da fare\n\n- [ ] $\n\n## In corso\n\n## Fatto\n" },
  { label: "Calendario", detail: "data", icon: "calendar", category: "Database", aliases: ["calendar", "agenda"], text: "- [ ] $ 📅 " + today() },

  // --- Avanzati
  { label: "Formula", detail: "$$", icon: "formula", category: "Avanzati", aliases: ["equazione", "latex", "math", "katex"], text: "$$\n$\n$$" },
  { label: "Diagramma (Mermaid)", detail: "```mermaid", icon: "board", category: "Avanzati", aliases: ["mermaid", "grafico", "flowchart"], text: "```mermaid\nflowchart TD\n  A[$] --> B[ ]\n```" },
  { label: "Nota", detail: "> [!note]", icon: "callout", category: "Avanzati", aliases: ["callout", "info"], text: "> [!note]\n> $" },
  { label: "Avviso", detail: "> [!warning]", icon: "warning", category: "Avanzati", aliases: ["callout", "attenzione", "warning"], text: "> [!warning]\n> $" },
  { label: "Consiglio", detail: "> [!tip]", icon: "tip", category: "Avanzati", aliases: ["callout", "tip", "suggerimento"], text: "> [!tip]\n> $" },
  { label: "Indice", detail: "toc", icon: "list", category: "Avanzati", aliases: ["toc", "sommario", "contenuti"], text: "## Indice\n\n- [$]()\n" },

  // --- Inline
  { label: "Menzione nota", detail: "[[ ]]", icon: "mention", category: "Inline", aliases: ["wikilink", "collega", "link nota", "mention"], text: "[[$]]" },
  { label: "Link", detail: "[]()", icon: "link", category: "Inline", aliases: ["url", "collegamento"], text: "[$]()" },
  { label: "Data", detail: today(), icon: "date", category: "Inline", aliases: ["oggi", "date", "giorno"], text: today() },
  { label: "Ora", detail: now(), icon: "time", category: "Inline", aliases: ["adesso", "time", "orario"], text: now() },
  { label: "Formula inline", detail: "$…$", icon: "formula", category: "Inline", aliases: ["math inline", "equazione inline"], text: "$$$" },

  // --- Importa
  { label: "Importa CSV", detail: "tabella", icon: "import", category: "Importa", aliases: ["csv", "importa"], text: "| Col 1 | Col 2 |\n| --- | --- |\n| $ |  |" },
  { label: "Importa Markdown", detail: "testo", icon: "import", category: "Importa", aliases: ["markdown", "testo", "importa"], text: "$" },
];
const SVG_NS = "http://www.w3.org/2000/svg";

/** Snippet metadata by label, so the renderers below can find their icon. */
const BY_LABEL = new Map<string, Snip>(SNIPPETS().map((s) => [s.label, s]));

function iconEl(snip: Snip): SVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "15");
  svg.setAttribute("height", "15");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.8");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("class", "slash-icon");
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", ICONS[snip.icon]);
  svg.appendChild(path);
  return svg;
}

/**
 * Extra columns for the completion rows. Per-option `render` is not part of the
 * `Completion` API — custom cells go through `autocompletion({ addToOptions })`,
 * where the built-in label sits at position 50.
 * Returns null for completions we don't own (e.g. wikilinks), leaving them bare.
 */
export const slashAddToOptions = [
  {
    position: 20,
    render: (completion: Completion) => {
      const snip = BY_LABEL.get(completion.label);
      return snip ? iconEl(snip) : null;
    },
  },
  {
    position: 70,
    render: (completion: Completion) => {
      const snip = BY_LABEL.get(completion.label);
      if (!snip) return null;
      const syntax = document.createElement("span");
      syntax.className = "slash-syntax";
      syntax.textContent = snip.detail;
      return syntax;
    },
  },
];

/**
 * A snippet matches when the query hits its name, one of its aliases, or its
 * category — so `/h1`, `/testo` and `/media` all work.
 */
function matches(s: Snip, query: string): boolean {
  if (!query) return true;
  const q = query.toLowerCase();
  return (
    s.label.toLowerCase().includes(q) ||
    s.category.toLowerCase().startsWith(q) ||
    s.aliases.some((a) => a.toLowerCase().includes(q))
  );
}

// Returns a completion source (not a full `autocompletion()` extension) so it
// can be combined with other sources in a single `autocompletion({ override })`
// call — see the note in wikilinkComplete.ts.
export function slashComplete() {
  return (context: CompletionContext): CompletionResult | null => {
    // Only trigger when `/` is at the start of the (trimmed) line.
    const match = context.matchBefore(/(^|\s)\/([\w]*)$/);
    if (!match) return null;
    const slashIdx = match.text.lastIndexOf("/");
    const typed = match.text.slice(slashIdx + 1).toLowerCase();
    const from = match.from + slashIdx;
    const options: Completion[] = SNIPPETS()
      .filter((s) => matches(s, typed))
      .map((s) => ({
        label: s.label,
        // Group rows under their category heading, in CATEGORIES order.
        section: { name: s.category, rank: CATEGORIES.indexOf(s.category) },
        apply: (view: EditorView, _c: Completion, aFrom: number, aTo: number) => {
          if (s.event) {
            // Drop the "/query" first, then let the app insert the block.
            view.dispatch({ changes: { from: aFrom, to: aTo, insert: "" } });
            window.dispatchEvent(new CustomEvent(s.event));
            return;
          }
          const caret = s.text.indexOf("$");
          const insert = s.text.replace("$", "");
          view.dispatch({
            changes: { from: aFrom, to: aTo, insert },
            selection: { anchor: aFrom + (caret === -1 ? insert.length : caret) },
          });
        },
      }));
    if (options.length === 0) return null;
    return { from, options, filter: false };
  };
}
