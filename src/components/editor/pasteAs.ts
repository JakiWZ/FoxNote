// «Incolla come…»: pasting a lone http(s) URL keeps it as typed and opens a small
// menu at the cursor to turn it into a link, an embed block or a card.
import { Annotation, EditorState, Prec, StateEffect, StateField } from "@codemirror/state";
import { EditorView, ViewPlugin, keymap, showTooltip, type Tooltip } from "@codemirror/view";
import { isolateHistory } from "@codemirror/commands";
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
}

const open = StateEffect.define<Menu>();
const close = StateEffect.define<null>();
const move = StateEffect.define<number>();
const ownChange = Annotation.define<boolean>();

const EMBED_KINDS = new Set(["iframe", "video-card", "gist", "post", "pdf"]);

/** The text if it is exactly one http(s) URL once trimmed, else null. */
function lonelyUrl(text: string): string | null {
  const t = text.trim();
  if (!/^https?:\/\/\S+$/i.test(t)) return null;
  try {
    new URL(t);
    return t;
  } catch {
    return null;
  }
}

/** True when `pos` sits inside an unclosed ``` fence (code or embed block). */
function inFence(state: EditorState, pos: number): boolean {
  const upto = state.doc.lineAt(pos).number - 1;
  let open = false;
  for (let n = 1; n <= upto; n++) if (/^\s*(```|~~~)/.test(state.doc.line(n).text)) open = !open;
  return open;
}

function menuItems(url: string): Item[] {
  const block = (v: string) => `\`\`\`embed\n${v}\n\`\`\``;
  const items: Item[] = [
    { label: "URL", text: url },
    { label: "Link", text: `[${new URL(url).hostname}](${url})` },
  ];
  const r = resolveEmbed(url);
  if (r && EMBED_KINDS.has(r.kind)) items.push({ label: `Embed ${r.provider}`, text: block(url) });
  items.push({ label: "Scheda", text: block(`card:${url}`) });
  return items;
}

const menuField = StateField.define<Menu | null>({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) {
      if (e.is(open)) return e.value;
      if (e.is(close)) return null;
      if (e.is(move) && value) {
        const n = value.items.length;
        return { ...value, sel: (value.sel + e.value + n) % n };
      }
    }
    // Any edit or cursor move other than ours means the user went on typing.
    return value && (tr.docChanged || tr.selection) && !tr.annotation(ownChange) ? null : value;
  },
  provide: (f) =>
    showTooltip.compute([f], (state): Tooltip | null => {
      const m = state.field(f);
      return m ? { pos: m.to, above: false, create: (view) => menuView(view) } : null;
    }),
});

function apply(view: EditorView, index: number) {
  const m = view.state.field(menuField);
  const item = m?.items[index];
  if (!m || !item) return;
  const { from, to } = m;
  let text = item.text;
  if (text.startsWith("```")) {
    // A block needs its own lines.
    const line = view.state.doc.lineAt(from);
    if (from > line.from) text = "\n" + text;
    if (to < view.state.doc.lineAt(to).to) text += "\n";
  }
  view.dispatch({
    changes: { from, to, insert: text },
    selection: { anchor: from + text.length },
    effects: close.of(null),
    annotations: [ownChange.of(true), isolateHistory.of("full")],
    userEvent: "input",
  });
  view.focus();
}

function menuView(view: EditorView) {
  const dom = document.createElement("div");
  dom.className = "cm-paste-menu";
  dom.setAttribute("role", "menu");
  // Keep focus (and the selection) in the editor when the menu is clicked.
  dom.addEventListener("mousedown", (e) => e.preventDefault());
  const render = (m: Menu) => {
    dom.replaceChildren(
      ...m.items.map((it, i) => {
        const b = document.createElement("button");
        b.type = "button";
        b.setAttribute("role", "menuitem");
        b.textContent = it.label;
        if (i === m.sel) b.setAttribute("aria-selected", "true");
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
      if (m) render(m);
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
        { key: "Enter", run: run((v, m) => apply(v, m.sel)) },
        { key: "Escape", run: run((v) => v.dispatch({ effects: close.of(null) })) },
      ]),
    ),
    EditorView.domEventHandlers({
      paste(event, view) {
        const data = event.clipboardData;
        if (!data || Array.from(data.items ?? []).some((it) => it.type.startsWith("image/"))) return false;
        const url = lonelyUrl(data.getData("text/plain"));
        const { state } = view;
        if (!url || state.selection.ranges.length !== 1 || inFence(state, state.selection.main.from)) {
          return false;
        }
        event.preventDefault();
        const { from, to } = state.selection.main;
        view.dispatch({
          changes: { from, to, insert: url },
          selection: { anchor: from + url.length },
          effects: open.of({ from, to: from + url.length, items: menuItems(url), sel: 0 }),
          annotations: [ownChange.of(true), isolateHistory.of("full")],
          userEvent: "input.paste",
          scrollIntoView: true,
        });
        return true;
      },
    }),
  ];
}
