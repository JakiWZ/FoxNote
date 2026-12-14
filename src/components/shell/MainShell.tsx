// MainShell: la struttura fissa dell'app una volta scelto il vault.
// ribbon-row (ActivityBar di sinistra + extras), sidepanel sinistro,
// area centrale (CenterView o editor + tabbar), terminale opzionale,
// sidepanel destro, ActivityBar di deistra. App.tsx passa le props già
// preparate; MainShell non possiede stato.
import { Suspense, lazy, useDeferredValue, useEffect, useMemo, useRef, useState, type CSSProperties, type MutableRefObject } from "react";
import type { TerminalRequest } from "../terminal/TerminalPanel";
import ActivityBar from "../panels/ActivityBar";
import PanelHost, { type PanelHostProps } from "../panels/PanelHost";
import VaultSwitcher from "../panels/VaultSwitcher";
import PaneTabs from "./PaneTabs";
import CenterView from "../views/CenterView";
import EditorArea from "../editor/EditorArea";
import PaneNote, { PaneContext, type PaneCtx } from "../editor/PaneNote";
import Icon from "./Icon";
import { countWords } from "../../lib/noteStats";
import FoxButton from "../ai/FoxButton";
import ViewButtons, { type ViewItem } from "./ViewButtons";
import BarButton from "./BarButton";
import type { FoxChatState } from "../ai/FoxChat";
import type { PanelLayout } from "../../lib/panels";
import { movePanel, togglePanel, visibleLayout } from "../../lib/panels";
import { canSplit } from "../../lib/panes";
import { featureOn } from "../../lib/modules";
import type { Tab } from "../../hooks/useTabs";
import type { usePanes } from "../../hooks/usePanes";
import type { EditorHandle } from "../editor/Editor";
import type { GraphNode, GraphLink } from "../views/GraphView";
import type { CanvasData } from "../views/Canvas";
import type { Backlink } from "../../hooks/useBacklinks";
import type { SearchHit } from "../../lib/api";
import type { Settings } from "../../lib/settings";
import type { RecentVault } from "../../lib/vaults";

const TerminalPanel = lazy(() => import("../terminal/TerminalPanel"));
const SplitView = lazy(() => import("../editor/SplitView"));
const renderNote = (id: string) => <PaneNote id={id} />;

function Lazy({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={<div className="lazy-fallback">Caricamento…</div>}>
      {children}
    </Suspense>
  );
}

type EditorMode = "live" | "source" | "preview" | "split";
type CenterViewKind = "editor" | "graph" | "canvas" | "base" | "kanban" | "dashboard" | "repos";
type GraphMode = "global" | "local";

export interface MainShellProps {
  // Layout / sidebars
  layout: PanelLayout;
  applyLayout: (l: PanelLayout) => void;
  panelHostProps: Omit<PanelHostProps, "id">;
  // Sidebar drag
  sidebarW: number;
  setSidebarW: (n: number) => void;
  rightSidebarW: number;
  setRightSidebarW: (n: number) => void;
  // Top-left extras
  dark: boolean;
  toggleTheme: () => void;
  setShowTerminal: (updater: (v: boolean) => boolean) => void;
  setShowTrash: (v: boolean) => void;
  setShowSettings: (v: boolean) => void;
  setShowHelp: (v: boolean) => void;
  // Home button (ActivityBar left, fondo)
  onHome: () => void;
  // Fox AI chat (state lives in App so it survives note switches)
  fox: FoxChatState;
  foxOpen: boolean;
  setFoxOpen: (open: boolean) => void;
  askConfirm: (title: string, message?: string) => Promise<boolean>;
  // Status bar (in fondo alla finestra)
  vaults: RecentVault[];
  onSwitchVault: (path: string) => void;
  onOpenPalette: () => void;
  // Center
  center: CenterViewKind;
  graph: { nodes: GraphNode[]; links: GraphLink[] };
  graphMode: GraphMode;
  graphScope: string | null;
  setGraphMode: (m: GraphMode) => void;
  buildGraph: (folder?: string) => Promise<void>;
  buildLocalGraph: (name: string | undefined) => Promise<void>;
  onFitReady: (fit: () => void) => void;
  onFit: () => void;
  canvasPath: string | null;
  canvasKey: number;
  canvasData: CanvasData;
  saveCanvas: (data: CanvasData, canvasPath: string | null) => Promise<void>;
  canvasFlush: MutableRefObject<(() => void | Promise<void>) | null>;
  mdFiles: [string, string][];
  vault: string;
  // Tabs / editor
  tabs: Tab[];
  activePath: string | null;
  activeTab: Tab | null;
  pinned: Set<string>;
  canGoBack: boolean;
  canGoForward: boolean;
  setActivePath: (p: string) => void;
  setPinned: (updater: (p: Set<string>) => Set<string>) => void;
  closeTab: (path: string) => void;
  onNewTab: () => void;
  onSplit: (path: string, dir: "right" | "below") => void;
  panes: ReturnType<typeof usePanes>;
  onNavBack: () => void;
  onNavForward: () => void;
  openFile: (path: string) => void | Promise<void>;
  recent: string[];
  openDailyNote: () => void;
  mode: EditorMode;
  setMode: (m: EditorMode) => void;
  editorRef: React.RefObject<EditorHandle | null>;
  toolbarMenu: boolean;
  setToolbarMenu: (updater: (v: boolean) => boolean) => void;
  setCenter: (v: CenterViewKind) => void;
  exportNote: (fmt: "html" | "pdf", activeTab: Tab) => Promise<void>;
  saveTab: (path?: string) => Promise<void>;
  settings: Settings;
  updateContent: (path: string, content: string) => void;
  notify: (msg: string) => void;
  knownNotes: Set<string>;
  resolveNote: (name: string) => Promise<string | null>;
  openWiki: (name: string, beside?: boolean) => Promise<void>;
  openPanel: (id: import("../../lib/panels").PanelId) => void;
  setSearch: (s: string) => void;
  toggleTask: (path: string, index: number) => Promise<void>;
  backlinks: Backlink[];
  unlinked: SearchHit[];
  // Terminal
  showTerminal: boolean;
  termH: number;
  setTermH: (n: number) => void;
  barLabels: boolean;
  barViews: ViewItem[];
  flashKey: string | null;
  onCustomizeBar: (x: number, y: number) => void;
}

// Deferred: the count scans the whole note, and typing must not wait for it.
function NoteStats({ content }: { content: string }) {
  const text = useDeferredValue(content);
  const words = useMemo(() => countWords(text), [text]);
  return (
    <span>
      {text.length} caratteri · {words} parole
    </span>
  );
}

// Generic horizontal/vertical drag-resize helper.
function startDrag(
  e: React.MouseEvent,
  axis: "x" | "y",
  set: (v: number) => void,
  invert = false
) {
  e.preventDefault();
  const move = (ev: MouseEvent) => {
    const v = axis === "x" ? ev.clientX : ev.clientY;
    set(invert ? window.innerHeight - v : v);
  };
  const up = () => {
    window.removeEventListener("mousemove", move);
    window.removeEventListener("mouseup", up);
  };
  window.addEventListener("mousemove", move);
  window.addEventListener("mouseup", up);
}

export default function MainShell(props: MainShellProps) {
  const {
    layout, applyLayout, panelHostProps,
    sidebarW, setSidebarW, rightSidebarW, setRightSidebarW,
    dark, toggleTheme, setShowTerminal, setShowTrash, setShowSettings, setShowHelp,
    onHome, fox, foxOpen, setFoxOpen, askConfirm, vaults, onSwitchVault, onOpenPalette,
    center, graph, graphMode, graphScope, setGraphMode, buildGraph, buildLocalGraph,
    onFitReady, onFit, canvasPath, canvasKey, canvasData, saveCanvas, canvasFlush,
    mdFiles, vault,
    tabs, activePath, activeTab, pinned, canGoBack, canGoForward,
    setActivePath, setPinned, closeTab, onNewTab, onSplit, panes, onNavBack, onNavForward, openFile,
    recent, openDailyNote,
    mode, setMode, editorRef, toolbarMenu, setToolbarMenu, setCenter,
    exportNote, saveTab, settings, updateContent, notify,
    knownNotes, resolveNote, openWiki, openPanel, setSearch, toggleTask,
    backlinks, unlinked,
    showTerminal: terminalOpen, termH, setTermH,
    barLabels, barViews, flashKey, onCustomizeBar,
  } = props;
  const barW = barLabels ? 64 : 46;
  const on = (key: string) => featureOn(settings.modules, key, settings.featuresOff);
  const shown = visibleLayout(layout, on);
  const terminalOn = on("terminal");
  const showTerminal = terminalOpen && terminalOn;
  // The editor area's size decides whether a right split still leaves two
  // panes wide enough.
  const mainRef = useRef<HTMLDivElement>(null);
  const [canRight, setCanRight] = useState(true);
  const [canBelow, setCanBelow] = useState(true);
  const { setRoom } = panes;
  useEffect(() => {
    const el = mainRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => {
      const room = { right: canSplit("right", e.contentRect), below: canSplit("below", e.contentRect) };
      setCanRight(room.right);
      setCanBelow(room.below);
      setRoom(room);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [setRoom]);
  const area: PaneCtx["area"] = {
    mode, setMode, editorRef, toolbarMenu, setToolbarMenu, setCenter, exportNote, saveTab,
    vault, dark, settings, mdFiles, updateContent, notify, knownNotes, resolveNote, openWiki,
    openPanel, setSearch, toggleTask, backlinks, unlinked, openFile,
  };
  const editorShown = center === "editor" || (center === "kanban" && !activeTab);
  const [terminalAt, setTerminalAt] = useState<TerminalRequest | null>(null);
  const openTerminalAt = (dir: string) => {
    setTerminalAt((prev) => ({ dir, seq: (prev?.seq ?? 0) + 1 }));
    setShowTerminal(() => true);
  };

  return (
    <div className="app">
      <div className="ribbon-row">
        <ActivityBar
          side="left"
          layout={shown}
          onToggle={(id) => applyLayout(togglePanel(layout, id))}
          onMove={(id, to) => applyLayout(movePanel(layout, id, to))}
          labels={barLabels}
          onCustomize={onCustomizeBar}
          extras={
            <>
              <ViewButtons items={barViews} labels={barLabels} flash={flashKey} />
              <div className="spacer" />
              <BarButton label="Cambia tema" short="Tema" icon={dark ? "sun" : "moon"} showLabel={barLabels} onClick={toggleTheme} />
              {terminalOn && (
                <BarButton label="Terminale" icon="terminal" showLabel={barLabels} onClick={() => setShowTerminal((v) => !v)} />
              )}
              <BarButton label="Cestino" icon="trash" showLabel={barLabels} onClick={() => setShowTrash(true)} />
              <BarButton label="Opzioni" icon="settings" showLabel={barLabels} onClick={() => setShowSettings(true)} />
              <BarButton label="Aiuto" icon="command" showLabel={barLabels} onClick={() => setShowHelp(true)} />
            </>
          }
        />
        {shown.activeLeft && (
          <>
            <div className="sidepanel" style={{ width: sidebarW }}>
              <PanelHost id={shown.activeLeft} {...panelHostProps} />
            </div>
            <div
              className="resizer-v"
              onMouseDown={(e) =>
                startDrag(e, "x", (v) => setSidebarW(Math.max(160, Math.min(500, v - barW))))
              }
            />
          </>
        )}

        {/* Main area */}
        <div className="main" ref={mainRef}>
          <Lazy>
            <CenterView
              center={center}
              graph={graph}
              graphMode={graphMode}
              graphScope={graphScope}
              setGraphMode={setGraphMode}
              buildGraph={buildGraph}
              buildLocalGraph={buildLocalGraph}
              onFitReady={onFitReady}
              onFit={onFit}
              canvasPath={canvasPath}
              canvasKey={canvasKey}
              canvasData={canvasData}
              saveCanvas={saveCanvas}
              canvasFlush={canvasFlush}
              mdFiles={mdFiles}
              vault={vault}
              activeTab={activeTab}
              openFile={openFile}
              recent={recent}
              openDailyNote={openDailyNote}
              openTerminal={() => setShowTerminal(() => true)}
              repoFolders={settings.repoFolders}
              lifeProps={settings.lifeProps}
              lifeDays={settings.lifeDays}
              modules={settings.modules}
              featuresOff={settings.featuresOff}
              openTerminalAt={openTerminalAt}
              setCenter={setCenter}
              updateContent={updateContent}
              writeFile={async (p, c) => {
                const m = await import("../../lib/api");
                await m.writeFile(vault, p, c);
              }}
              notify={notify}
              dark={dark}
            />
            {/* While split, centre views only hide the panes: their layout and editors stay. */}
            {panes.start ? (
              <PaneContext.Provider
                value={{
                  tabs, pinned, setPinned, focusedId: panes.focusedId, activePath,
                  canGoBack, canGoForward, onNavBack, onNavForward, onNew: onNewTab, area,
                }}
              >
                <SplitView
                  hidden={!editorShown}
                  start={panes.start}
                  onLayout={panes.onLayout}
                  onCollapse={panes.collapse}
                  onRestored={panes.onRestored}
                  onClosePanel={panes.closePanel}
                  registerOpen={panes.registerOpen}
                  registerSplit={panes.registerSplit}
                  registerFollow={panes.registerFollow}
                  renderNote={renderNote}
                />
              </PaneContext.Provider>
            ) : editorShown && (
              <>
                <PaneTabs
                  tabs={tabs}
                  activePath={activePath}
                  pinned={pinned}
                  canGoBack={canGoBack}
                  canGoForward={canGoForward}
                  setActivePath={setActivePath}
                  setPinned={setPinned}
                  closeTab={closeTab}
                  onNavBack={onNavBack}
                  onNavForward={onNavForward}
                  onNew={onNewTab}
                  onSplit={onSplit}
                  canRight={canRight}
                  canBelow={canBelow}
                />

                <EditorArea activeTab={activeTab} {...area} />
              </>
            )}
          </Lazy>

          {showTerminal && (
            <Lazy>
              <div
                className="resizer-h"
                onMouseDown={(e) =>
                  startDrag(
                    e,
                    "y",
                    (v) => setTermH(Math.max(120, Math.min(600, v + 24))),
                    true
                  )
                }
              />
              <div style={{ height: termH, flexShrink: 0 }}>
                <TerminalPanel cwd={vault} openAt={terminalAt} onHide={() => setShowTerminal(() => false)} />
              </div>
            </Lazy>
          )}
          {/* Floats over the note, above the terminal when it is open. */}
          <div
            className="fox-float"
            style={{ "--fox-lift": `${showTerminal ? termH + 4 : 0}px` } as CSSProperties}
          >
            <FoxButton
              chat={fox}
              open={foxOpen}
              setOpen={setFoxOpen}
              openSettings={() => setShowSettings(true)}
              showFox={settings.aiShowFox}
              aiEnabled={settings.aiEnabled}
              focusFallback={() => editorRef.current?.focus()}
              askConfirm={askConfirm}
            />
          </div>
        </div>
        {shown.activeRight && (
          <>
            <div
              className="resizer-v"
              onMouseDown={(e) =>
                startDrag(e, "x", (v) =>
                  setRightSidebarW(
                    Math.max(180, Math.min(560, window.innerWidth - v - barW))
                  )
                )
              }
            />
            <div className="sidepanel sidepanel-right" style={{ width: rightSidebarW }}>
              <PanelHost id={shown.activeRight} {...panelHostProps} />
            </div>
          </>
        )}

        <ActivityBar
          side="right"
          layout={shown}
          onToggle={(id) => applyLayout(togglePanel(layout, id))}
          onMove={(id, to) => applyLayout(movePanel(layout, id, to))}
          labels={barLabels}
          onCustomize={onCustomizeBar}
        />
      </div>
      <div className="statusbar">
        <VaultSwitcher current={vault} vaults={vaults} onSwitch={onSwitchVault} onManage={onHome} />
        <span>{mdFiles.length} {mdFiles.length === 1 ? "nota" : "note"}</span>
        {activeTab && <NoteStats content={activeTab.content} />}
        <span className="spacer" style={{ flex: 1 }} />
        <span className="clickable statusitem" onClick={onOpenPalette}>
          <Icon name="command" size={12} /> Apri nota
        </span>
        {terminalOn && (
          <span
            className="clickable statusitem"
            onClick={() => setShowTerminal((v) => !v)}
          >
            <Icon name="terminal" size={12} /> Terminale
          </span>
        )}
      </div>
    </div>
  );
}
