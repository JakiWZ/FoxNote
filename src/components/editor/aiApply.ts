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
  const at = mode === "replace" ? target.to : state.doc.lineAt(target.to).to;
  const insert = mode === "replace" ? result : `\n\n${result}`;
  const from = mode === "replace" ? target.from : at;
  return {
    changes: { from, to: at, insert },
    selection: EditorSelection.cursor(from + insert.length),
    scrollIntoView: true,
  };
}
