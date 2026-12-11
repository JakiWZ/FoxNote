// Center view router: picks one of graph / canvas / base / kanban based on
// the `center` prop, falls back to the editor (which is rendered by App.tsx
// so it can own the editor ref and the toolbar).
import { Suspense, lazy, type MutableRefObject } from "react";
import Icon from "../shell/Icon";
const GraphView = lazy(() => import("./GraphView"));
const Canvas = lazy(() => import("./Canvas"));
const Bases = lazy(() => import("./Bases"));
const Kanban = lazy(() => import("./Kanban"));
const Dashboard = lazy(() => import("./Dashboard"));
const Repos = lazy(() => import("./Repos"));
import type { GraphNode, GraphLink } from "./GraphView";
import type { CanvasData } from "./Canvas";
import type { GraphMode } from "../../hooks/useGraph";
import type { ModuleId } from "../../lib/modules";

type CenterViewKind = "editor" | "graph" | "canvas" | "base" | "kanban" | "dashboard" | "repos";

interface Props {
  center: CenterViewKind;
  // Graph
  graph: { nodes: GraphNode[]; links: GraphLink[] };
  graphMode: GraphMode;
  /** Folder shown by the global graph (grouped above 2000 notes). */
  graphScope: string | null;
  setGraphMode: (m: GraphMode) => void;
  buildGraph: (folder?: string) => Promise<void>;
  buildLocalGraph: (centerName: string | undefined) => Promise<void>;
  onFitReady: (fit: () => void) => void;
  onFit: () => void;
  // Canvas
  canvasPath: string | null;
  /** Changes only when a board is opened (see useCanvas). */
  canvasKey: number;
  canvasData: CanvasData;
  saveCanvas: (data: CanvasData, canvasPath: string | null) => Promise<void>;
  /** Filled by the open board with its pending write (see Canvas). */
  canvasFlush: MutableRefObject<(() => void | Promise<void>) | null>;
  // Base / Kanban
  mdFiles: [string, string][];
  vault: string;
  activeTab: { path: string; name: string; content: string } | null;
  openFile: (path: string) => void | Promise<void>;
  recent: string[];
  openDailyNote: () => void;
  openTerminal: () => void;
  repoFolders: string[];
  lifeProps: string[];
  lifeDays: number;
  modules: ModuleId[] | null;
  featuresOff?: string[];
  openTerminalAt: (dir: string) => void;
  setCenter: (v: CenterViewKind) => void;
  updateContent: (path: string, content: string) => void;
  writeFile: (path: string, content: string) => Promise<void>;
  notify: (msg: string) => void;
  dark: boolean;
}

function Lazy({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={<div className="lazy-fallback">Caricamento…</div>}>
      {children}
    </Suspense>
  );
}

export default function CenterView(props: Props) {
  const {
    center, graph, graphMode, graphScope, setGraphMode, buildGraph, buildLocalGraph,
    onFitReady, onFit, canvasPath, canvasKey, canvasData, saveCanvas, canvasFlush, mdFiles, vault,
    activeTab, openFile, recent, openDailyNote, openTerminal, repoFolders, lifeProps, lifeDays, modules, featuresOff, openTerminalAt, setCenter, updateContent, writeFile, notify,
    dark,
  } = props;

  if (center === "graph") {
    return (
      <Lazy>
        <>
          <div className="tabbar">
            <div className="tab active">
              <Icon name="graph" size={14} /> Graph view
            </div>
          </div>
          <div className="editor-host">
            <GraphView
              nodes={graph.nodes}
              links={graph.links}
              dark={dark}
              onOpen={openFile}
              onEnter={(folder) => void buildGraph(folder)}
              onFitReady={onFitReady}
            >
              <div className="graph-toggle">
                <button
                  className={graphMode === "global" ? "active" : ""}
                  onClick={() => {
                    setGraphMode("global");
                    void buildGraph(vault);
                  }}
                >
                  Globale
                </button>
                <button
                  className={graphMode === "local" ? "active" : ""}
                  onClick={() => {
                    setGraphMode("local");
                    void buildLocalGraph(activeTab?.name);
                  }}
                >
                  Locale
                </button>
                {graphMode === "global" && graphScope && graphScope !== vault && (
                  <button
                    title="Torna alla cartella sopra"
                    onClick={() => void buildGraph(graphScope.slice(0, graphScope.lastIndexOf("/")))}
                  >
                    ← Su
                  </button>
                )}
                <button title="Adatta il grafo alla vista" onClick={onFit}>
                  Adatta
                </button>
              </div>
            </GraphView>
          </div>
        </>
      </Lazy>
    );
  }

  if (center === "canvas") {
    return (
      <Lazy>
        <>
          <div className="tabbar">
            <div className="tab active">
              <Icon name="graph" size={14} />{" "}
              {canvasPath?.split("/").pop()?.replace(/\.canvas$/, "")}
            </div>
          </div>
          <div className="editor-host">
            <Canvas
              key={canvasKey}
              data={canvasData}
              dark={dark}
              noteNames={mdFiles}
              onSave={(data) => saveCanvas(data, canvasPath)}
              onOpenNote={openFile}
              flushRef={canvasFlush}
            />
          </div>
        </>
      </Lazy>
    );
  }

  if (center === "base") {
    return (
      <Lazy>
        <>
          <div className="tabbar">
            <div className="tab active">
              <Icon name="hash" size={14} /> Base
            </div>
          </div>
          <div className="editor-host">
            <Bases
              noteNames={mdFiles}
              vault={vault}
              onOpenNote={openFile}
            />
          </div>
        </>
      </Lazy>
    );
  }

  if (center === "kanban" && activeTab) {
    return (
      <Lazy>
        <>
          <div className="tabbar">
            <div className="tab active">
              <Icon name="list" size={14} /> Kanban · {activeTab.name}
            </div>
            <button
              className="navbtn"
              title="Torna all'editor"
              onClick={() => setCenter("editor")}
              style={{ marginLeft: 8 }}
            >
              <Icon name="pen" size={14} />
            </button>
          </div>
          <div className="editor-host">
            <Kanban
              key={activeTab.path}
              content={activeTab.content}
              onChange={(c) => {
                updateContent(activeTab.path, c);
                void writeFile(activeTab.path, c)
                  .then(() => localStorage.removeItem(`foxnote.draft.${activeTab.path}`))
                  .catch((e) => notify(`Errore nel salvataggio: ${String(e)}`));
              }}
            />
          </div>
        </>
      </Lazy>
    );
  }

  if (center === "dashboard") {
    return (
      <Lazy>
        <>
          <div className="tabbar">
            <div className="tab active">
              <Icon name="list" size={14} /> Dashboard
            </div>
          </div>
          <div className="editor-host">
            <Dashboard vault={vault} mdFiles={mdFiles} recent={recent} openFile={openFile} openDailyNote={openDailyNote} openTerminal={openTerminal} repoFolders={repoFolders} openRepos={() => setCenter("repos")} lifeProps={lifeProps} lifeDays={lifeDays} modules={modules} featuresOff={featuresOff} />
          </div>
        </>
      </Lazy>
    );
  }

  if (center === "repos") {
    return (
      <Lazy>
        <>
          <div className="tabbar">
            <div className="tab active">
              <Icon name="list" size={14} /> Repository
            </div>
          </div>
          <div className="editor-host">
            <Repos vault={vault} repoFolders={repoFolders} openTerminalAt={openTerminalAt} openFile={openFile} />
          </div>
        </>
      </Lazy>
    );
  }

  // editor / no active tab for kanban: nothing to render here, App handles it.
  return null;
}
