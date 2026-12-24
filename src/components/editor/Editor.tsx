import { useEffect, useImperativeHandle, useRef, forwardRef } from "react";
import { Annotation, EditorState, EditorSelection, Transaction, type SelectionRange } from "@codemirror/state";
import { EditorView, keymap, highlightActiveLine, lineNumbers } from "@codemirror/view";
import { autocompletion } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab, undo, redo } from "@codemirror/commands";
import { noteLanguage } from "./noteLanguage";
import { syntaxHighlighting, defaultHighlightStyle } from "@codemirror/language";
import { oneDark } from "@codemirror/theme-one-dark";
import { livePreview } from "./livePreview";
import { wikilinkField } from "./wikilinkDecorations";
import { wikilinkComplete } from "./wikilinkComplete";
import { pasteAs } from "./pasteAs";
import { slashComplete, slashAddToOptions } from "./slashComplete";
import { selectionTarget, applyAiResult, type AiTarget, type AiApplyMode } from "./aiApply";
import { minimalChange } from "../../lib/textDiff";
import { savePastedImage } from "../../lib/api";
import { convertFileSrc } from "@tauri-apps/api/core";


/** Marks the doc changes that come from the `content` prop, not from typing. */
const fromOutside = Annotation.define<boolean>();
/** Cursor and scroll of each note's last editor: one pane ↔ two remounts it. */
type Place = { anchor: number; head: number; scroll: ReturnType<EditorView["scrollSnapshot"]> | null };
const lastPlace = new Map<string, Place>();
interface Props {
  path: string;
  content: string;
  dark: boolean;
  live: boolean;
  vault: string | null;
  getNoteNames: () => string[];
  onChange: (value: string) => void;
  onSave: () => void;
  onNotify?: (msg: string) => void;
  /** From settings: soft-wrap long lines. */
  wrap?: boolean;
  /** From settings: show the line-number gutter. */
  lineNumbers?: boolean;
  /** From settings: embeds in live mode load only on click. */
  memorySaver?: boolean;
  /**
   * Follow a `[[wikilink]]` the user ⌘/Ctrl+clicked. If absent, wikilinks are
   * styled but not navigable. `beside` is true with ⌘/Ctrl held: open it in
   * the pane beside this one.
   */
  onWikiClick?: (name: string, beside: boolean) => void;
  /** Existing note names (lower-case); drives the `.missing` tint on links. */
  getKnownNotes?: () => Set<string>;
}

export interface EditorHandle {
  wrapSelection: (before: string, after?: string) => void;
  toggleLinePrefix: (prefix: string) => void;
  insertBlock: (text: string) => void;
  getAiTarget: () => AiTarget | null;
  applyAi: (target: AiTarget, result: string, mode: AiApplyMode) => boolean;
  undo: () => void;
  redo: () => void;
  focus: () => void;
}

const MIME_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/svg+xml": "svg",
  "image/bmp": "bmp",
};

function bufferToBase64(buf: ArrayBuffer): string {
  let binary = "";
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

// Wraps each selection range in `before`/`after`; with an empty selection,
// inserts both markers and places the cursor between them.
function wrapSelection(view: EditorView, before: string, after: string) {
  view.dispatch(
    view.state.changeByRange((range: SelectionRange) => {
      const text = view.state.sliceDoc(range.from, range.to);
      const insert = `${before}${text}${after}`;
      return {
        changes: { from: range.from, to: range.to, insert },
        range: range.empty
          ? EditorSelection.cursor(range.from + before.length)
          : EditorSelection.range(range.from + before.length, range.from + before.length + text.length),
      };
    }),
  );
  view.focus();
}

// Toggles a line prefix (e.g. "# ", "- ") on every line touched by the selection.
function toggleLinePrefix(view: EditorView, prefix: string) {
  const changes: { from: number; to: number; insert: string }[] = [];
  const seen = new Set<number>();
  for (const range of view.state.selection.ranges) {
    const startLine = view.state.doc.lineAt(range.from).number;
    const endLine = view.state.doc.lineAt(range.to).number;
    for (let ln = startLine; ln <= endLine; ln++) {
      if (seen.has(ln)) continue;
      seen.add(ln);
      const line = view.state.doc.line(ln);
      if (line.text.startsWith(prefix)) {
        changes.push({ from: line.from, to: line.from + prefix.length, insert: "" });
      } else {
        changes.push({ from: line.from, to: line.from, insert: prefix });
      }
    }
  }
  view.dispatch({ changes });
  view.focus();
}

function insertBlock(view: EditorView, text: string) {
  const caret = text.indexOf("$");
  const insert = text.replace("$", "");
  const from = view.state.selection.main.from;
  view.dispatch({
    changes: { from, insert },
    selection: { anchor: from + (caret === -1 ? insert.length : caret) },
  });
  view.focus();
}

// A CodeMirror-backed Markdown editor. We rebuild the state whenever the file
// path changes (switching tabs); edits within a file only push text in.
const Editor = forwardRef<EditorHandle, Props>(function Editor(
  {
    path,
    content,
    dark,
    live,
    vault,
    getNoteNames,
    onChange,
    onSave,
    onNotify,
    wrap = true,
    lineNumbers: showLineNumbers = false,
    memorySaver = false,
    onWikiClick,
    getKnownNotes,
  },
  ref,
) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  const emittedRef = useRef<string | null>(null);
  const onSaveRef = useRef(onSave);
  const getNamesRef = useRef(getNoteNames);
  const onWikiClickRef = useRef(onWikiClick);
  const getKnownNotesRef = useRef(getKnownNotes);
  const vaultRef = useRef(vault);
  const pathRef = useRef(path);
  const onNotifyRef = useRef(onNotify);
  onChangeRef.current = onChange;
  onSaveRef.current = onSave;
  getNamesRef.current = getNoteNames;
  vaultRef.current = vault;
  pathRef.current = path;
  onNotifyRef.current = onNotify;
  onWikiClickRef.current = onWikiClick;
  getKnownNotesRef.current = getKnownNotes;

  useImperativeHandle(ref, () => ({
    wrapSelection: (before, after = before) => {
      if (viewRef.current) wrapSelection(viewRef.current, before, after);
    },
    toggleLinePrefix: (prefix) => {
      if (viewRef.current) toggleLinePrefix(viewRef.current, prefix);
    },
    insertBlock: (text) => {
      if (viewRef.current) insertBlock(viewRef.current, text);
    },
    getAiTarget: () => (viewRef.current ? selectionTarget(viewRef.current.state) : null),
    applyAi: (target, result, mode) => {
      const view = viewRef.current;
      const spec = view && applyAiResult(view.state, target, result, mode);
      if (!view || !spec) return false;
      view.dispatch(spec);
      view.focus();
      return true;
    },
    undo: () => {
      if (viewRef.current) undo(viewRef.current);
    },
    redo: () => {
      if (viewRef.current) redo(viewRef.current);
    },
    focus: () => viewRef.current?.focus(),
  }));

  useEffect(() => {
    if (!hostRef.current) return;

    // Bug fix: the paste handler below kicks off an async save+dispatch. If
    // the user switches note while that is in flight, the cleanup destroys the
    // view and the late dispatch would throw — surfacing a spurious "Errore
    // nell'incollare l'immagine" toast for what is really a stale callback.
    // This flag lets the resolved promise bail out cleanly.
    let destroyed = false;

    const saveKeymap = keymap.of([
      {
        key: "Mod-s",
        run: () => {
          onSaveRef.current();
          return true;
        },
      },
    ]);

    const place = lastPlace.get(path);
    // Kept as the editor scrolls: React runs the cleanup below once the editor
    // is off the page, and a browser then reports its scroll as 0.
    let scroll = place?.scroll ?? null;

    const extensions = [
      history(),
      keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
      saveKeymap,
      noteLanguage(),
      autocompletion({
        override: [wikilinkComplete(() => getNamesRef.current()), slashComplete()],
        addToOptions: slashAddToOptions,
      }),
      syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
      highlightActiveLine(),
      ...(showLineNumbers ? [lineNumbers()] : []),
      ...(wrap ? [EditorView.lineWrapping] : []),
      EditorView.updateListener.of((u) => {
        if (!u.docChanged) return;
        emittedRef.current = u.state.doc.toString();
        // Text the app put in (a reload, a task toggle) is no typing: reporting it marks the note edited.
        if (u.transactions.some((t) => t.annotation(fromOutside))) return;
        onChangeRef.current(emittedRef.current);
      }),
      // Inline `[[wikilink]]` styling + a data-wiki attribute the click handler
      // below reads to navigate on ⌘/Ctrl+click. Active in every mode.
      wikilinkField(() => getKnownNotesRef.current?.() ?? new Set<string>()),
      pasteAs(),
      EditorView.domEventHandlers({
        scroll(_event, view) {
          // No height, no scroll to keep: CodeMirror also calls this when the
          // editor leaves the screen, by then with a scroll of 0.
          if (!view.dom.isConnected || !view.scrollDOM.clientHeight) return false;
          scroll = view.scrollSnapshot();
          return false;
        },
        // Obsidian live-preview behaviour:
        //  - Click on a wikilink that is on the SAME line as the editor cursor:
        //    the line is in "raw" editing mode, so a plain click must place the
        //    cursor (to edit the link text); ⌘/Ctrl+click opens the note.
        //  - Click on a wikilink on ANY other line: the link is rendered, so a
        //    plain click opens the note directly.
        // We listen on mousedown (not click) because CodeMirror moves the cursor
        // on mousedown — by the time `click` fired, the selection would already
        // be on the clicked line and the same-line rule could never match.
        mousedown(event, view) {
          const el = event.target as HTMLElement | null;
          const wiki = el?.closest(".cm-wikilink") as HTMLElement | null;
          if (!wiki) return false;
          const name = wiki.getAttribute("data-wiki");
          if (!name) return false;
          const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
          if (pos == null) return false;
          const sameLine =
            view.state.doc.lineAt(pos).number ===
            view.state.doc.lineAt(view.state.selection.main.head).number;
          if (sameLine && !(event.metaKey || event.ctrlKey)) return false;
          event.preventDefault();
          onWikiClickRef.current?.(name, event.metaKey || event.ctrlKey);
          return true;
        },
        paste(event, view) {
          const items = event.clipboardData?.items;
          if (!items) return false;
          const imageItem = Array.from(items).find((it) => it.type.startsWith("image/"));
          if (!imageItem) return false;
          const file = imageItem.getAsFile();
          const root = vaultRef.current;
          if (!file || !root) return false;
          event.preventDefault();
          const ext = MIME_EXT[imageItem.type] ?? file.name.split(".").pop() ?? "png";
          const dir = pathRef.current.slice(0, pathRef.current.lastIndexOf("/")) || root;
          file
            .arrayBuffer()
            .then((buf) => savePastedImage(root, dir, ext, bufferToBase64(buf)))
            .then((filename) => {
              if (destroyed) return;
              const from = view.state.selection.main.from;
              view.dispatch({
                changes: { from, insert: `![](${filename})` },
                selection: { anchor: from + `![](${filename})`.length },
              });
            })
            .catch((e) => {
              if (destroyed) return;
              onNotifyRef.current?.(`Errore nell'incollare l'immagine: ${String(e)}`);
            });
          return true;
        },
      }),
      ...(dark ? [oneDark] : []),
      ...(live
        ? livePreview((p) => convertFileSrc(`${vaultRef.current ?? ""}/${p}`, "vault"), memorySaver)
        : []),
    ];

    const view = new EditorView({
      state: EditorState.create({ doc: content, extensions }),
      parent: hostRef.current,
      // CodeMirror applies it once it has measured the lines.
      scrollTo: scroll ?? undefined,
    });
    viewRef.current = view;
    if (place) {
      // The note may have got shorter while no editor showed it.
      const end = view.state.doc.length;
      view.dispatch({ selection: { anchor: Math.min(place.anchor, end), head: Math.min(place.head, end) } });
    }

    return () => {
      destroyed = true;
      const { anchor, head } = view.state.selection.main;
      lastPlace.set(path, { anchor, head, scroll });
      view.destroy();
      viewRef.current = null;
    };
    // Rebuild only when switching files, theme, live-preview mode, or memory saver.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, dark, live, wrap, showLineNumbers, memorySaver]);

  // If the file content changes externally (e.g. reloaded), sync it in.
  useEffect(() => {
    const view = viewRef.current;
    // Our own edit coming back: the doc already holds it, skip a full read.
    if (!view || content === emittedRef.current) return;
    const current = view.state.doc.toString();
    const change = minimalChange(current, content);
    if (change) {
      // A minimal edit, not a full replace, so the cursor survives (the same note can be open in two panes).
      view.dispatch({
        changes: change,
        // Kept out of the undo history: Cmd+Z here must not revert words typed in another pane.
        annotations: [fromOutside.of(true), Transaction.addToHistory.of(false)],
      });
    }
  }, [content]);

  return (
    <div className="cm-wrap" ref={hostRef}>
    </div>
  );
});

export default Editor;
