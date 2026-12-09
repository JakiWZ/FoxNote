import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { languages } from "@codemirror/language-data";

/** The language of a note in the editor; the tests mount the same one. */
export const noteLanguage = () => markdown({ base: markdownLanguage, codeLanguages: languages });
