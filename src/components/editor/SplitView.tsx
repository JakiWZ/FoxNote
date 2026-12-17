// The split view: Dockview groups, each with FoxNote's own tab strip. Loaded
// with React.lazy on the first split, so this is the only file that imports
// dockview-react. Each panel (id `path` or `path#n`) shows one note; note
// text and the rules live outside (useTabs, usePanes), reached through
// PaneContext because Dockview renders panels as portals that do not
// re-render with this component.
import "dockview-react/dist/styles/dockview.css";
import { createContext, useContext, useEffect, useRef, useState, type MutableRefObject, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  DockviewReact,
  type AddPanelOptions,
  type DockviewApi,
  type DockviewReadyEvent,
  type DockviewTheme,
  type IDockviewHeaderActionsProps,
  type IDockviewPanelHeaderProps,
  type IDockviewPanelProps,
  type SerializedDockview,
} from "dockview-react";
import { usePaneContext } from "./PaneNote";
import { NavButtons, StripActions, TabChip, TabMenu, togglePinned } from "../shell/PaneTabs";
import { MIN_PANE_H, MIN_PANE_W, canDrop, canSplit, panelId, pathOf } from "../../lib/panes";
import type { OpenWhere, PanesState, SplitDir, SplitStart } from "../../hooks/usePanes";

export interface SplitViewProps {
  start: SplitStart;
  /** A centre view (Grafo, Lavagna…) is shown: the panes stay, out of sight. */
  hidden?: boolean;
  /** `layout` is Dockview's toJSON, to be remembered. */
  onLayout: (s: PanesState, layout: unknown) => void;
  onCollapse: (paths: string[], active: string | null) => void;
  /** Whether Dockview could load `start.restore`'s layout. */
  onRestored: (ok: boolean) => void;
  /** Whether the panel goes: false when its note's tab stays open (failed save). */
  onClosePanel: (id: string) => Promise<boolean>;
  registerOpen: (fn: (path: string, where: OpenWhere) => void) => void;
  /** The palette's split of the focused note: false when it would not fit. */
  registerSplit: (fn: (dir: SplitDir) => boolean) => void;
  /** Renamed notes: old panel id → new one, replaced in place. */
  registerFollow: (fn: (ids: Map<string, string>) => void) => void;
  renderNote: (id: string) => ReactNode;
}

// Our own class instead of a Dockview theme: styles.css maps its --dv-*
// variables to FoxNote's, so dark and light follow the app.
const theme: DockviewTheme = { name: "foxnote", className: "dv-foxnote" };

const ViewContext = createContext<MutableRefObject<SplitViewProps> | null>(null);
function useView(): SplitViewProps {
  const ref = useContext(ViewContext);
  if (!ref) throw new Error("ViewContext missing");
  return ref.current;
}

function addNote(api: DockviewApi, path: string, position?: AddPanelOptions["position"]) {
  const id = panelId(path, new Set(api.panels.map((p) => p.id)));
  return api.addPanel({ id, component: "note", position });
}

const inActiveGroup = (api: DockviewApi): AddPanelOptions["position"] =>
  api.activeGroup && { referenceGroup: api.activeGroup, direction: "within" };

function NotePanel({ api }: IDockviewPanelProps) {
  const { renderNote } = useView();
  // Hidden tabs mount no editor, as in the single view.
  const [visible, setVisible] = useState(api.isVisible);
  useEffect(() => {
    const d = api.onDidVisibilityChange((e) => setVisible(e.isVisible));
    return () => d.dispose();
  }, [api]);
  // Toolbar buttons take no focus in WebKit, so a click must focus the pane.
  return (
    <div className="pane-host" onPointerDownCapture={() => api.setActive()}>
      {visible && renderNote(api.id)}
    </div>
  );
}

function NoteTab({ api, containerApi }: IDockviewPanelHeaderProps) {
  const { tabs, pinned, setPinned } = usePaneContext();
  const { onClosePanel } = useView();
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const path = pathOf(api.id);
  const tab = tabs.find((t) => t.path === path);
  if (!tab) return null;
  const togglePin = () => setPinned(togglePinned(path));
  const group = api.group;
  const close = async () => {
    const i = group.panels.findIndex((p) => p.id === api.id);
    const next = group.panels[i + 1] ?? group.panels[i - 1];
    const focused = containerApi.activePanel?.id === api.id;
    if (!(await onClosePanel(api.id))) return;
    // Focus the neighbour: closing the note's tab made useTabs' last tab the
    // active note, which would pull focus to another group.
    if (focused) next?.api.setActive();
    // The tab's own removal may have taken it already.
    if (containerApi.getPanel(api.id)) api.close();
  };
  return (
    <>
      {/* Dockview owns the drag and marks the shown tab with .dv-active-tab. */}
      <TabChip
        tab={tab}
        active={false}
        pinned={pinned.has(path)}
        onSelect={() => api.setActive()}
        onClose={() => void close()}
        onTogglePin={togglePin}
        onMenu={(x, y) => setMenu({ x, y })}
      />
      {/* Portal: the tab strip is transformed, which would anchor a fixed menu to it. */}
      {menu && createPortal(
        <TabMenu
          x={menu.x}
          y={menu.y}
          pinned={pinned.has(path)}
          canRight={canSplit("right", { width: group.api.width, height: group.api.height })}
          canBelow={canSplit("below", { width: group.api.width, height: group.api.height })}
          onClose={() => void close()}
          onTogglePin={togglePin}
          onSplit={(dir: SplitDir) => addNote(containerApi, path, { referenceGroup: group, direction: dir })}
          onDismiss={() => setMenu(null)}
        />,
        document.body
      )}
    </>
  );
}

// Back/forward (global history) only in the focused group, before its tabs.
function NavActions({ isGroupActive }: IDockviewHeaderActionsProps) {
  const { canGoBack, canGoForward, onNavBack, onNavForward } = usePaneContext();
  if (!isGroupActive) return null;
  return (
    <div className="pane-nav">
      <NavButtons canGoBack={canGoBack} canGoForward={canGoForward} onNavBack={onNavBack} onNavForward={onNavForward} />
    </div>
  );
}

function GroupActions({ panels, group, containerApi }: IDockviewHeaderActionsProps) {
  const { tabs, onNew } = usePaneContext();
  // Keyed by panel id: a group can hold two copies of one note.
  const list = panels.flatMap((p) => {
    const t = tabs.find((x) => x.path === pathOf(p.id));
    return t ? [{ ...t, path: p.id }] : [];
  });
  return (
    <StripActions
      tabs={list}
      showCount
      onNew={() => {
        group.api.setActive();
        onNew();
      }}
      onPick={(id) => containerApi.getPanel(id)?.api.setActive()}
    />
  );
}

const components = { note: NotePanel };

export default function SplitView(props: SplitViewProps) {
  const propsRef = useRef(props);
  propsRef.current = props;
  const apiRef = useRef<DockviewApi | null>(null);
  const { tabs, activePath } = usePaneContext();
  // Dockview's teardown must not read as the user closing every pane. Not a
  // disposed subscription: StrictMode replays effects, Dockview keeps its
  // instance and never calls onReady again.
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
    };
  }, []);

  const onReady = ({ api }: DockviewReadyEvent) => {
    apiRef.current = api;
    api.onDidAddGroup((g) => g.api.setConstraints({ minimumWidth: MIN_PANE_W, minimumHeight: MIN_PANE_H }));
    // No drop preview where the split would leave a pane under the minimum size.
    // shortcut: outer-edge drops are checked against the whole layout size, not the new column's; exact with up to 2 columns, upgrade if 3+ columns get squeezed
    api.onWillShowOverlay((e) => {
      const box = e.kind === "edge" || !e.group ? api : e.group.api;
      if (!canDrop(e.kind, e.position, { width: box.width, height: box.height })) e.preventDefault();
    });
    const { start, registerOpen, registerSplit, registerFollow } = propsRef.current;
    if (start.restore) {
      try {
        api.fromJSON(start.restore.layout as unknown as SerializedDockview);
        for (const id of start.restore.drop) {
          const p = api.getPanel(id);
          if (p) api.removePanel(p);
        }
      } catch {
        // Dockview clears itself; the tab list comes back instead.
        propsRef.current.onRestored(false);
        return;
      }
    } else {
      for (const p of start.paths) addNote(api, p, inActiveGroup(api));
      if (start.active) api.getPanel(start.active)?.api.setActive();
      const ref = api.activeGroup;
      if (start.split) addNote(api, start.split.path, ref && { referenceGroup: ref, direction: start.split.dir });
    }
    registerOpen((path, where) => {
      const group = api.activeGroup;
      const other = api.groups.find((g) => g !== group);
      if (where === "beside" && other) addNote(api, path, { referenceGroup: other, direction: "within" });
      // Too narrow for a new column: a tab in the focused pane, not a clipped sliver.
      else if (group && canSplit("right", { width: group.api.width, height: group.api.height }))
        addNote(api, path, { referenceGroup: group, direction: "right" });
      else addNote(api, path, inActiveGroup(api));
    });
    registerSplit((dir) => {
      const group = api.activeGroup;
      const panel = api.activePanel;
      if (!group || !panel || !canSplit(dir, { width: group.api.width, height: group.api.height })) return false;
      addNote(api, pathOf(panel.id), { referenceGroup: group, direction: dir });
      return true;
    });
    registerFollow((ids) => {
      const focusedId = api.activePanel?.id;
      for (const [oldId, newId] of ids) {
        const old = api.getPanel(oldId);
        if (!old) continue;
        const group = old.group;
        // Added beside the old one before it goes, so its group never empties.
        api.addPanel({
          id: newId,
          component: "note",
          position: { referenceGroup: group, direction: "within", index: group.panels.indexOf(old) },
          inactive: group.activePanel !== old,
        });
        api.removePanel(old);
      }
      // Adding a shown tab activates its group: give the focus back.
      if (focusedId) api.getPanel(ids.get(focusedId) ?? focusedId)?.api.setActive();
    });
    const sync = () => {
      if (gone.current) return;
      const { onLayout, onCollapse } = propsRef.current;
      const active = api.activePanel;
      onLayout({ panelIds: api.panels.map((p) => p.id), focusedId: active?.id ?? null }, api.toJSON());
      if (api.groups.length > 1) return;
      onCollapse((api.groups[0]?.panels ?? []).map((p) => pathOf(p.id)), active ? pathOf(active.id) : null);
    };
    // Subscribed after the first panels: the one-group moment before the
    // split must not collapse the view. Changes made before it are not
    // reported, so what is shown now is said once by hand: without it a fresh
    // split stayed unknown (and unsaved) until something else changed.
    api.onDidLayoutChange(sync);
    sync();
    if (start.restore) propsRef.current.onRestored(true);
  };

  // A note closed, deleted or locked elsewhere leaves every pane showing it.
  useEffect(() => {
    const api = apiRef.current;
    if (!api) return;
    const open = new Set(tabs.map((t) => t.path));
    for (const p of api.panels) if (!open.has(pathOf(p.id))) api.removePanel(p);
  }, [tabs]);

  // A note opened elsewhere (File panel, palette, history) shows in the
  // focused group: its existing pane if there is one, else a new tab.
  useEffect(() => {
    const api = apiRef.current;
    if (!api || !activePath || (api.activePanel && pathOf(api.activePanel.id) === activePath)) return;
    const shown = api.panels.find((p) => pathOf(p.id) === activePath);
    if (shown) shown.api.setActive();
    else addNote(api, activePath, inActiveGroup(api));
  }, [activePath]);

  return (
    <ViewContext.Provider value={propsRef}>
      <div className="split-view" style={props.hidden ? { display: "none" } : undefined}>
        <DockviewReact
          theme={theme}
          components={components}
          defaultTabComponent={NoteTab}
          prefixHeaderActionsComponent={NavActions}
          rightHeaderActionsComponent={GroupActions}
          disableFloatingGroups
          // «Schede aperte» lists every tab of a pane, the ones that do not fit included: Dockview's own list would be a second chevron.
          disableTabsOverflowList
          onReady={onReady}
        />
      </div>
    </ViewContext.Provider>
  );
}
