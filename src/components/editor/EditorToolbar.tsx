// The formatting toolbar above the editor: bold/italic, headings, lists,
// tasks, quotes, code, plus the "more actions" overflow menu (kanban view,
// open in side pane, export HTML/PDF). Estratto da App.tsx.
import Icon from "../shell/Icon";
import type { EditorHandle } from "./Editor";
import type { Tab } from "../../hooks/useTabs";

type EditorMode = "live" | "source" | "preview" | "split";
type CenterView = "editor" | "graph" | "canvas" | "base" | "kanban";

interface Props {
  mode: EditorMode;
  setMode: (m: EditorMode) => void;
  editorRef: React.RefObject<EditorHandle | null>;
  activeTab: Tab;
  toolbarMenu: boolean;
  setToolbarMenu: (updater: (v: boolean) => boolean) => void;
  setCenter: (v: CenterView) => void;
  openInRightPane: (tab: Tab) => void;
  exportNote: (fmt: "html" | "pdf", activeTab: Tab) => Promise<void>;
  saveTab: () => void;
  /** Off when the Lavoro module is switched off. */
  kanban?: boolean;
}

const MODES: ReadonlyArray<[EditorMode, string]> = [
  ["live", "Live"],
  ["source", "Sorgente"],
  ["split", "Split"],
  ["preview", "Anteprima"],
];
const isMain = (m: EditorMode) => m === "live" || m === "preview";

export default function EditorToolbar({
  mode, setMode, editorRef, activeTab, toolbarMenu, setToolbarMenu,
  setCenter, openInRightPane, exportNote, saveTab, kanban = true,
}: Props) {
  return (
    <div className="editor-toolbar">
      <div className="mode-switch">
        {/* The two everyday modes, plus whichever is on; the rest live in the menu. */}
        {MODES.filter(([m]) => isMain(m) || m === mode).map(([m, label]) => (
          <button
            key={m}
            className={mode === m ? "active" : ""}
            onClick={() => setMode(m)}
          >
            {label}
          </button>
        ))}
      </div>
      {mode !== "preview" && (
        <div className="format-group">
          <button onClick={() => editorRef.current?.wrapSelection("**", "**")} title="Grassetto (⌘B)">
            <b>B</b>
          </button>
          <button onClick={() => editorRef.current?.wrapSelection("*", "*")} title="Corsivo (⌘I)">
            <i>I</i>
          </button>
          <button onClick={() => editorRef.current?.wrapSelection("~~", "~~")} title="Barrato">
            <s>S</s>
          </button>
          <span className="divider" />
          <button onClick={() => editorRef.current?.toggleLinePrefix("# ")} title="Titolo 1">
            H1
          </button>
          <button onClick={() => editorRef.current?.toggleLinePrefix("## ")} title="Titolo 2">
            H2
          </button>
          <button onClick={() => editorRef.current?.toggleLinePrefix("### ")} title="Titolo 3">
            H3
          </button>
          <span className="divider" />
          <button onClick={() => editorRef.current?.toggleLinePrefix("- ")} title="Elenco">
            <Icon name="list" size={15} />
          </button>
          <button onClick={() => editorRef.current?.toggleLinePrefix("- [ ] ")} title="Attività">
            <Icon name="task" size={15} />
          </button>
          <button onClick={() => editorRef.current?.toggleLinePrefix("> ")} title="Citazione">
            <Icon name="quote" size={15} />
          </button>
          <span className="divider" />
          <button onClick={() => editorRef.current?.wrapSelection("`", "`")} title="Codice">
            <Icon name="code" size={15} />
          </button>
          <button onClick={() => editorRef.current?.wrapSelection("==", "==")} title="Evidenzia">
            <Icon name="highlight" size={15} />
          </button>
          <button onClick={() => editorRef.current?.insertBlock("[$]()")} title="Link">
            <Icon name="link" size={15} />
          </button>
        </div>
      )}
      <span className="spacer" />
      <div className="toolbar-menu-wrap">
        <button
          title="Altre azioni"
          onClick={() => setToolbarMenu((v) => !v)}
        >
          <Icon name="more" size={16} />
        </button>
        {toolbarMenu && (
          <div className="toolbar-menu">
            {MODES.filter(([m]) => !isMain(m) && m !== mode).map(([m, label]) => (
              <button
                key={m}
                onClick={() => {
                  setToolbarMenu(() => false);
                  setMode(m);
                }}
              >
                <Icon name={m === "split" ? "split" : "code"} size={14} /> {label}
              </button>
            ))}
            <span className="menu-divider" />
            {kanban && (
              <button
                onClick={() => {
                  setToolbarMenu(() => false);
                  setCenter("kanban");
                }}
              >
                <Icon name="list" size={14} /> Vista Kanban
              </button>
            )}
            <button
              onClick={() => {
                setToolbarMenu(() => false);
                openInRightPane(activeTab);
              }}
            >
              <Icon name="split" size={14} /> Apri a lato
            </button>
            <span className="menu-divider" />
            <button
              onClick={() => {
                setToolbarMenu(() => false);
                exportNote("html", activeTab);
              }}
            >
              <Icon name="download" size={14} /> Esporta HTML
            </button>
            <button
              onClick={() => {
                setToolbarMenu(() => false);
                exportNote("pdf", activeTab);
              }}
            >
              <Icon name="download" size={14} /> Esporta PDF
            </button>
          </div>
        )}
      </div>
      <button onClick={saveTab} title="Salva (⌘S)">
        <Icon name="save" size={14} /> Salva
      </button>
    </div>
  );
}
