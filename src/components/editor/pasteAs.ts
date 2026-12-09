// «Incolla come…»: pasting a lone http(s) URL keeps it as typed and opens a small
// menu at the cursor to turn it into a link, an embed block or a card.
import { Annotation, EditorState, Prec, StateEffect, StateField } from "@codemirror/state";
import { EditorView, ViewPlugin, keymap, showTooltip, type Tooltip } from "@codemirror/view";
import { isolateHistory } from "@codemirror/commands";
import { syntaxTree } from "@codemirror/language";
import { resolveEmbed } from "../../lib/embeds";

interface Item {
  label: string;
  /** Text that replaces the pasted URL. */
  text: string;
}
interface Menu {
  from: number;
  to: number;
  items: Item[];
  sel: number;
  /** False until an arrow key is used: Enter then still means «newline». */
  moved: boolean;
  /** Stable while the menu is open, so CodeMirror updates the view instead of rebuilding it. */
  tooltip: Tooltip;
  /** Prefix of the DOM ids used by aria-activedescendant. */
  id: string;
}

const open = StateEffect.define<Menu>();
const close = StateEffect.define<null>();
const move = StateEffect.define<number>();
let menuCount = 0;
const ownChange = Annotation.define<boolean>();

const EMBED_KINDS = new Set(["iframe", "video-card", "gist", "post", "pdf"]);

/** The text if it is exactly one http(s) URL once trimmed, else null. */
function lonelyUrl(text: string): string | null {
  const t = text.trim();
  // No backticks: one would close the embed block early.
  if (!/^https?:\/\/[^\s`]+$/i.test(t)) return null;
  try {
    new URL(t);
    return t;
  } catch {
    return null;
  }
}

const CODE_NODES = new Set(["FencedCode", "CodeBlock", "InlineCode"]);

/** True when `pos` sits in code (a fence, also unclosed, or inline code), per the Markdown parser. */
function inCode(state: EditorState, pos: number): boolean {
  for (let n = syntaxTree(state).resolveInner(pos, -1); ; n = n.parent) {
    if (CODE_NODES.has(n.name)) return true;
    if (!n.parent) return false;
  }
}

function menuItems(url: string): Item[] {
  const block = (v: string) => `\`\`\`embed\n${v}\n\`\`\``;
  const items: Item[] = [
    { label: "URL", text: url },
    // No brackets in the label (IPv6) and no bare parentheses in the destination.
    { label: "Link", text: `[${new URL(url).hostname.replace(/^\[|\]$/g, "")}](${url.replace(/\(/g, "%28").replace(/\)/g, "%29")})` },
  ];
  const r = resolveEmbed(url);
  if (r && EMBED_KINDS.has(r.kind)) items.push({ label: `Embed ${r.provider}`, text: block(url) });
  items.push({ label: "Scheda", text: block(`card:${url}`) });
  return items;
}

function newMenu(from: number, to: number, url: string): Menu {
  const tooltip: Tooltip = { pos: to, above: false, create: menuView };
  return { from, to, items: menuItems(url), sel: 0, moved: false, tooltip, id: `cm-paste-${++menuCount}` };
}

const menuField = StateField.define<Menu | null>({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) {
      if (e.is(open)) return e.value;
      if (e.is(close)) return null;
      if (e.is(move) && value) {
        const n = value.items.length;
        return { ...value, sel: (value.sel + e.value + n) % n, moved: true };
      }
    }
    // Any edit or cursor move other than ours means the user went on typing.
    return value && (tr.docChanged || tr.selection) && !tr.annotation(ownChange) ? null : value;
  },
  provide: (f) => [
    showTooltip.compute([f], (state) => state.field(f)?.tooltip ?? null),
    EditorView.contentAttributes.compute([f], (state): Record<string, string> => {
      const m = state.field(f);
      return m
        ? {
            "aria-controls": `${m.id}-list`,
            "aria-expanded": "true",
            "aria-activedescendant": `${m.id}-${m.sel}`,
          }
        : {};
    }),
  ],
});

function apply(view: EditorView, index: number) {
  const m = view.state.field(menuField);
  const item = m?.items[index];
  if (!m || !item) return;
  // «URL» keeps the text as pasted: just close, no change and no history entry.
  if (index === 0) {
    view.dispatch({ effects: close.of(null) });
    view.focus();
    return;
  }
  const { from, to } = m;
  let text = item.text;
  let anchor = from + text.length;
  if (text.startsWith("```")) {
    // A block needs its own lines, and the cursor goes below it: on the
    // closing fence Live would keep showing the raw source.
    if (from > view.state.doc.lineAt(from).from) text = "\n" + text;
    const newlineAfter = view.state.sliceDoc(to, to + 1) === "\n";
    if (!newlineAfter) text += "\n";
    anchor = from + text.length + (newlineAfter ? 1 : 0);
  }
  view.dispatch({
    changes: { from, to, insert: text },
    selection: { anchor },
    effects: close.of(null),
    annotations: [ownChange.of(true), isolateHistory.of("full")],
    userEvent: "input",
  });
  view.focus();
}

function menuView(view: EditorView) {
  const dom = document.createElement("div");
  dom.className = "cm-paste-menu";
  dom.setAttribute("role", "listbox");
  dom.id = `${view.state.field(menuField)!.id}-list`;
  // Keep focus (and the selection) in the editor when the menu is clicked.
  dom.addEventListener("mousedown", (e) => e.preventDefault());
  const render = (m: Menu) => {
    dom.replaceChildren(
      ...m.items.map((it, i) => {
        const b = document.createElement("div");
        b.setAttribute("role", "option");
        b.id = `${m.id}-${i}`;
        b.textContent = it.label;
        b.setAttribute("aria-selected", String(i === m.sel));
        b.addEventListener("click", () => apply(view, i));
        return b;
      }),
    );
  };
  render(view.state.field(menuField)!);
  return {
    dom,
    update(u: { state: EditorState }) {
      const m = u.state.field(menuField);
      if (!m) return;
      // A second paste reuses this view with a new menu id.
      dom.id = `${m.id}-list`;
      render(m);
    },
  };
}

// A click anywhere outside the menu dismisses it, keeping the URL.
const outsideClick = ViewPlugin.define((view) => {
  const onDown = (e: MouseEvent) => {
    if (view.state.field(menuField) && !(e.target as Element | null)?.closest?.(".cm-paste-menu")) {
      view.dispatch({ effects: close.of(null) });
    }
  };
  document.addEventListener("mousedown", onDown);
  return { destroy: () => document.removeEventListener("mousedown", onDown) };
});

const run = (fn: (view: EditorView, m: Menu) => void) => (view: EditorView) => {
  const m = view.state.field(menuField);
  if (!m) return false;
  fn(view, m);
  return true;
};

export function pasteAs() {
  return [
    menuField,
    outsideClick,
    Prec.highest(
      keymap.of([
        { key: "ArrowDown", run: run((v) => v.dispatch({ effects: move.of(1) })) },
        { key: "ArrowUp", run: run((v) => v.dispatch({ effects: move.of(-1) })) },
        {
          key: "Enter",
          run(v) {
            const m = v.state.field(menuField);
            if (!m) return false;
            if (m.moved) {
              apply(v, m.sel);
              return true;
            }
            // Untouched menu: behave like a normal paste, so Enter adds a newline.
            v.dispatch({ effects: close.of(null) });
            return false;
          },
        },
        { key: "Escape", run: run((v) => v.dispatch({ effects: close.of(null) })) },
      ]),
    ),
    EditorView.domEventHandlers({
      blur(_e, view) {
        if (view.state.field(menuField)) view.dispatch({ effects: close.of(null) });
      },
      paste(event, view) {
        const data = event.clipboardData;
        if (!data || Array.from(data.items ?? []).some((it) => it.type.startsWith("image/"))) return false;
        const url = lonelyUrl(data.getData("text/plain"));
        const { state } = view;
        // Over a selection, lang-markdown's pasteURLAsLink already makes `[selection](url)`.
        const sel = state.selection;
        if (!url || sel.ranges.length !== 1 || !sel.main.empty || inCode(state, sel.main.from)) {
          return false;
        }
        event.preventDefault();
        const { from, to } = state.selection.main;
        view.dispatch({
          changes: { from, to, insert: url },
          selection: { anchor: from + url.length },
          effects: open.of(newMenu(from, from + url.length, url)),
          annotations: [ownChange.of(true), isolateHistory.of("full")],
          userEvent: "input.paste",
          scrollIntoView: true,
        });
        return true;
      },
    }),
  ];
}
