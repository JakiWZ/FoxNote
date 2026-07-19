import { useEffect, useRef } from "react";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap, highlightActiveLine } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { languages } from "@codemirror/language-data";
import { syntaxHighlighting, defaultHighlightStyle } from "@codemirror/language";
import { oneDark } from "@codemirror/theme-one-dark";
import { livePreview } from "./livePreview";
import { wikilinkComplete } from "./wikilinkComplete";

interface Props {
  path: string;
  content: string;
  dark: boolean;
  live: boolean;
  getNoteNames: () => string[];
  onChange: (value: string) => void;
  onSave: () => void;
}

// A CodeMirror-backed Markdown editor. We rebuild the state whenever the file
// path changes (switching tabs); edits within a file only push text in.
export default function Editor({
  path,
  content,
  dark,
  live,
  getNoteNames,
  onChange,
  onSave,
}: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  const onSaveRef = useRef(onSave);
  const getNamesRef = useRef(getNoteNames);
  onChangeRef.current = onChange;
  onSaveRef.current = onSave;
  getNamesRef.current = getNoteNames;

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
      wikilinkComplete(() => getNamesRef.current()),
      syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
      highlightActiveLine(),
      EditorView.lineWrapping,
      EditorView.updateListener.of((u) => {
        if (u.docChanged) onChangeRef.current(u.state.doc.toString());
      }),
      ...(dark ? [oneDark] : []),
      ...(live ? livePreview : []),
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
  }, [path, dark, live]);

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

  return <div className="cm-wrap" ref={hostRef} />;
}
