// The editor area: toolbar + the main editor pane (or empty state), the
// preview/backlinks/unlinked pane, and the optional right-side split editor.
// Estratto da App.tsx perché era ~230 righe di JSX con molte dipendenze
// strette (editorRef, mode, rightTab, settings) che nascondevano il resto.
import { lazy } from "react";
import Editor, { type EditorHandle } from "./Editor";
import EditorToolbar from "./EditorToolbar";
import Icon from "../shell/Icon";
import type { Tab } from "../../hooks/useTabs";
import type { Backlink } from "../../hooks/useBacklinks";
import type { SearchHit } from "../../lib/api";
import type { Settings } from "../../lib/settings";
import { featureOn } from "../../lib/modules";

const Preview = lazy(() => import("./Preview"));

type EditorMode = "live" | "source" | "preview" | "split";
type CenterView = "editor" | "graph" | "canvas" | "base" | "kanban";
type PanelId = "files" | "search" | "starred" | "outline" | "tags" | "calendar" | "git";

interface Props {
  activeTab: Tab | null;
  mode: EditorMode;
  setMode: (m: EditorMode) => void;
  editorRef: React.RefObject<EditorHandle | null>;
  toolbarMenu: boolean;
  setToolbarMenu: (updater: (v: boolean) => boolean) => void;
  setCenter: (v: CenterView) => void;
  openInRightPane: (tab: Tab) => void;
  exportNote: (fmt: "html" | "pdf", activeTab: Tab) => Promise<void>;
  saveTab: (path?: string) => Promise<void>;
  vault: string;
  dark: boolean;
  settings: Pick<Settings, "wrap" | "lineNumbers" | "memorySaver"> & Partial<Pick<Settings, "modules" | "featuresOff">>;
  mdFiles: [string, string][];
  updateContent: (path: string, content: string) => void;
  notify: (msg: string) => void;
  knownNotes: Set<string>;
  resolveNote: (name: string) => Promise<string | null>;
  openWiki: (name: string) => Promise<void>;
  openPanel: (id: PanelId) => void;
  setSearch: (s: string) => void;
  toggleTask: (path: string, index: number) => Promise<void>;
  backlinks: Backlink[];
  unlinked: SearchHit[];
  openFile: (path: string) => void | Promise<void>;
  rightTab: Tab | null;
  closeRight: () => void | Promise<void>;
  saveRight: () => Promise<void>;
  updateRight: (content: string) => void;
}

export default function EditorArea(props: Props) {
  const {
    activeTab, mode, setMode, editorRef, toolbarMenu, setToolbarMenu,
    setCenter, openInRightPane, exportNote, saveTab, vault, dark, settings,
    mdFiles, updateContent, notify, knownNotes, resolveNote, openWiki,
    openPanel, setSearch, toggleTask, backlinks, unlinked, openFile,
    rightTab, closeRight, saveRight, updateRight,
  } = props;

  if (!activeTab) {
    return (
      <div className="empty-state">
        <h2>Nessuna nota aperta</h2>
        <p>Seleziona una nota dalla barra laterale.</p>
      </div>
    );
  }

  return (
    <>
      <EditorToolbar
        mode={mode}
        setMode={setMode}
        editorRef={editorRef}
        activeTab={activeTab}
        toolbarMenu={toolbarMenu}
        setToolbarMenu={setToolbarMenu}
        setCenter={setCenter}
        openInRightPane={openInRightPane}
        exportNote={exportNote}
        saveTab={() => void saveTab()}
        kanban={featureOn(settings.modules ?? null, "kanban", settings.featuresOff)}
      />
      <div className="editor-host">
        {mode !== "preview" && (
          <div className="editor-pane">
            <Editor
              ref={editorRef}
              key={activeTab.path}
              path={activeTab.path}
              content={activeTab.content}
              dark={dark}
              live={mode === "live"}
              vault={vault}
              getNoteNames={() => mdFiles.map(([n]) => n)}
              onChange={(v) => updateContent(activeTab.path, v)}
              onSave={() => saveTab(activeTab.path)}
              onNotify={notify}
              wrap={settings.wrap}
              lineNumbers={settings.lineNumbers}
              memorySaver={settings.memorySaver}
              onWikiClick={(name) => void openWiki(name)}
              getKnownNotes={() => knownNotes}
            />
          </div>
        )}
        {(mode === "preview" || mode === "split") && (
          <div className="editor-pane" style={{ borderLeft: mode === "split" ? "1px solid var(--border)" : undefined }}>
            <Preview
              key={activeTab.path}
              path={activeTab.path}
              content={activeTab.content}
              vault={vault}
              knownNotes={knownNotes}
              resolveNote={resolveNote}
              onWikiClick={openWiki}
              onTagClick={(tag) => {
                openPanel("search");
                setSearch("#" + tag);
              }}
              onToggleTask={(idx) => toggleTask(activeTab.path, idx)}
              dark={dark}
              memorySaver={settings.memorySaver}
            />
            {backlinks.length > 0 && (
              <div className="backlinks">
                <div className="backlinks-header">
                  <Icon name="link" size={13} /> {backlinks.length} backlink
                </div>
                {backlinks.map((b) => (
                  <div
                    key={b.path}
                    className="search-hit"
                    onClick={() => openFile(b.path)}
                  >
                    <div className="file">{b.name}</div>
                  </div>
                ))}
              </div>
            )}
            {unlinked.length > 0 && (
              <div className="backlinks">
                <div className="backlinks-header">
                  {unlinked.length} menzioni non collegate
                </div>
                {unlinked.map((h, i) => (
                  <div
                    key={i}
                    className="search-hit"
                    onClick={() => openFile(h.path)}
                  >
                    <div className="file">
                      {h.name.replace(/\.md$/, "")} : {h.line}
                    </div>
                    <div className="snippet">{h.text}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
        {rightTab && (
          <div
            className="editor-pane"
            style={{ borderLeft: "1px solid var(--border)" }}
          >
            <div className="editor-toolbar">
              <span style={{ fontSize: 12, color: "var(--text-muted)", padding: "4px 8px" }}>
                {rightTab.dirty && <span className="dirty">● </span>}
                {rightTab.name}
              </span>
              <span className="spacer" />
              <button onClick={() => void saveRight()} title="Salva (⌘S)">
                <Icon name="save" size={14} /> Salva
              </button>
              <button onClick={() => void closeRight()} title="Chiudi riquadro">
                <Icon name="x" size={14} />
              </button>
            </div>
            <Editor
              key={"right-" + rightTab.path}
              path={rightTab.path}
              content={rightTab.content}
              dark={dark}
              live
              memorySaver={settings.memorySaver}
              vault={vault}
              onNotify={notify}
              getNoteNames={() => mdFiles.map(([n]) => n)}
              onChange={updateRight}
              onSave={() => void saveRight()}
              onWikiClick={(name) => void openWiki(name)}
              getKnownNotes={() => knownNotes}
            />
          </div>
        )}
      </div>
    </>
  );
}
