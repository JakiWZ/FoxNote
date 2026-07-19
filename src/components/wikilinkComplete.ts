// Autocomplete note names while typing `[[`.
import {
  autocompletion,
  type CompletionContext,
  type CompletionResult,
} from "@codemirror/autocomplete";

// `getNames` is read lazily so the list stays fresh as notes are added.
export function wikilinkComplete(getNames: () => string[]) {
  return autocompletion({
    override: [
      (context: CompletionContext): CompletionResult | null => {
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
      },
    ],
  });
}
