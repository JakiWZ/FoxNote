import { EditorSelection, type EditorState, type TransactionSpec } from "@codemirror/state";

export interface AiTarget {
  from: number;
  to: number;
  text: string;
}

export type AiApplyMode = "replace" | "below";

// Main selection only; blank selections give the AI nothing to work on.
export function selectionTarget(state: EditorState): AiTarget | null {
  const { from, to } = state.selection.main;
  const text = state.sliceDoc(from, to);
  return text.trim() ? { from, to, text } : null;
}

// Returns null when the note changed since the request, so a stale result
// can never overwrite text the user did not select.
export function applyAiResult(
  state: EditorState,
  target: AiTarget,
  result: string,
  mode: AiApplyMode,
): TransactionSpec | null {
  if (target.to > state.doc.length || state.sliceDoc(target.from, target.to) !== target.text) return null;
  // A selection ending after "\n" ends at the next line's start; anchor on the selected line.
  const anchor = target.text.endsWith("\n") ? target.to - 1 : target.to;
  const at = mode === "replace" ? target.to : state.doc.lineAt(anchor).to;
  // CodeMirror stores "\n" only, so measure the cursor on normalized text.
  const body = result.replace(/\r\n?/g, "\n");
  const insert = mode === "replace" ? body : `\n\n${body}`;
  const from = mode === "replace" ? target.from : at;
  return {
    changes: { from, to: at, insert },
    selection: EditorSelection.cursor(from + insert.length),
    scrollIntoView: true,
  };
}
