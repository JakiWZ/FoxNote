import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { languages } from "@codemirror/language-data";
import { yamlFrontmatter } from "@codemirror/lang-yaml";

/** The language of a note in the editor; the tests mount the same one. The
 * frontmatter is parsed as YAML: as Markdown, "key: value" above the closing
 * --- would be a heading. */
export const noteLanguage = () =>
  yamlFrontmatter({ content: markdown({ base: markdownLanguage, codeLanguages: languages }) });
