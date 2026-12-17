// What Dockview renders inside the split view: note panels, their tabs and the
// group header actions. Imported only by SplitView, to stay in its lazy chunk.
import { createContext, useContext, useEffect, useRef, useState, type MutableRefObject } from "react";
import { createPortal } from "react-dom";
import type {
  AddPanelOptions,
  DockviewApi,
  IDockviewHeaderActionsProps,
  IDockviewPanelHeaderProps,
  IDockviewPanelProps,
} from "dockview-react";
import { usePaneContext } from "./PaneNote";
import type { SplitViewProps } from "./SplitView";
import { NavButtons, StripActions, TabChip, togglePinned } from "../shell/PaneTabs";
import { TabMenu } from "../shell/TabMenus";
import { canSplit, panelId, pathOf } from "../../lib/panes";
import { keepTabInView } from "../../lib/keepTabInView";
import type { SplitDir } from "../../hooks/usePanes";

export const ViewContext = createContext<MutableRefObject<SplitViewProps> | null>(null);
function useView(): SplitViewProps {
  const ref = useContext(ViewContext);
  if (!ref) throw new Error("ViewContext missing");
  return ref.current;
}

export function addNote(api: DockviewApi, path: string, position?: AddPanelOptions["position"]) {
  const id = panelId(path, new Set(api.panels.map((p) => p.id)));
  return api.addPanel({ id, component: "note", position });
}

export const inActiveGroup = (api: DockviewApi): AddPanelOptions["position"] =>
  api.activeGroup && { referenceGroup: api.activeGroup, direction: "within" };

export function NotePanel({ api }: IDockviewPanelProps) {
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

export function NoteTab({ api, containerApi }: IDockviewPanelHeaderProps) {
  const { tabs, pinned, setPinned } = usePaneContext();
  const { onClosePanel } = useView();
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const path = pathOf(api.id);
  const tab = tabs.find((t) => t.path === path);
  const marker = useRef<HTMLSpanElement>(null);
  const shown = !!tab;
  useEffect(() => {
    const el = marker.current?.closest<HTMLElement>(".dv-tab");
    return el ? keepTabInView(el) : undefined;
  }, [shown]);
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
      <span ref={marker} hidden />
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
export function NavActions({ isGroupActive }: IDockviewHeaderActionsProps) {
  const { canGoBack, canGoForward, onNavBack, onNavForward } = usePaneContext();
  if (!isGroupActive) return null;
  return (
    <div className="pane-nav">
      <NavButtons canGoBack={canGoBack} canGoForward={canGoForward} onNavBack={onNavBack} onNavForward={onNavForward} />
    </div>
  );
}

export function GroupActions({ panels, group, containerApi }: IDockviewHeaderActionsProps) {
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
