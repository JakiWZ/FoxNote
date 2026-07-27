import { useEffect, useImperativeHandle, useRef, forwardRef } from "react";
import { EditorState, EditorSelection, type SelectionRange } from "@codemirror/state";
import { EditorView, keymap, highlightActiveLine, lineNumbers } from "@codemirror/view";
import { autocompletion } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab, undo, redo } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { languages } from "@codemirror/language-data";
import { syntaxHighlighting, defaultHighlightStyle } from "@codemirror/language";
import { oneDark } from "@codemirror/theme-one-dark";
import { livePreview } from "./livePreview";
import { wikilinkComplete } from "./wikilinkComplete";
import { slashComplete, slashAddToOptions } from "./slashComplete";
import { savePastedImage } from "../../lib/api";
import { convertFileSrc } from "@tauri-apps/api/core";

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
}

export interface EditorHandle {
  wrapSelection: (before: string, after?: string) => void;
  toggleLinePrefix: (prefix: string) => void;
  insertBlock: (text: string) => void;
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
  },
  ref,
) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  const onSaveRef = useRef(onSave);
  const getNamesRef = useRef(getNoteNames);
  const vaultRef = useRef(vault);
  const pathRef = useRef(path);
  const onNotifyRef = useRef(onNotify);
  onChangeRef.current = onChange;
  onSaveRef.current = onSave;
  getNamesRef.current = getNoteNames;
  vaultRef.current = vault;
  pathRef.current = path;
  onNotifyRef.current = onNotify;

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

    const saveKeymap = keymap.of([
      {
        key: "Mod-s",
        run: () => {
          onSaveRef.current();
          return true;
        },
      },
    ]);

    const extensions = [
      history(),
      keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
      saveKeymap,
      markdown({ base: markdownLanguage, codeLanguages: languages }),
      autocompletion({
        override: [wikilinkComplete(() => getNamesRef.current()), slashComplete()],
        addToOptions: slashAddToOptions,
      }),
      syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
      highlightActiveLine(),
      ...(showLineNumbers ? [lineNumbers()] : []),
      ...(wrap ? [EditorView.lineWrapping] : []),
      EditorView.updateListener.of((u) => {
        if (u.docChanged) onChangeRef.current(u.state.doc.toString());
      }),
      EditorView.domEventHandlers({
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
              const from = view.state.selection.main.from;
              view.dispatch({
                changes: { from, insert: `![](${filename})` },
                selection: { anchor: from + `![](${filename})`.length },
              });
            })
            .catch((e) => onNotifyRef.current?.(`Errore nell'incollare l'immagine: ${String(e)}`));
          return true;
        },
      }),
      ...(dark ? [oneDark] : []),
      ...(live
        ? livePreview((p) => convertFileSrc(`${vaultRef.current ?? ""}/${p}`))
        : []),
    ];

    const view = new EditorView({
      state: EditorState.create({ doc: content, extensions }),
      parent: hostRef.current,
    });
    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // Rebuild only when switching files, theme, or live-preview mode.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, dark, live, wrap, showLineNumbers]);

  // If the file content changes externally (e.g. reloaded), sync it in.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== content) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: content },
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [content]);

  return (
    <div className="cm-wrap" ref={hostRef}>
    </div>
  );
});

export default Editor;
