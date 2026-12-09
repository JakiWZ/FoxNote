// Autocomplete note names while typing `[[`.
import type { CompletionContext, CompletionResult } from "@codemirror/autocomplete";

// `getNames` is read lazily so the list stays fresh as notes are added.
// Returns a completion source (not a full `autocompletion()` extension) so it
// can be combined with other sources in a single `autocompletion({ override })`
// call — CodeMirror throws a config-merge conflict if `autocompletion()` is
// included more than once with different `override` arrays.
export function wikilinkComplete(getNames: () => string[]) {
  return (context: CompletionContext): CompletionResult | null => {
    // Match an open [[ up to the cursor, without a closing ]] yet.
    const match = context.matchBefore(/\[\[([^\]\n]*)$/);
    if (!match) return null;
    const typed = match.text.slice(2); // drop the leading [[
    const options = getNames()
      .filter((n) => n.toLowerCase().includes(typed.toLowerCase()))
      .slice(0, 50)
      .map((n) => ({
        label: n,
        apply: `${n}]]`,
        type: "text",
      }));
    if (options.length === 0) return null;
    return {
      from: match.from + 2,
      options,
      filter: false,
    };
  };
}
