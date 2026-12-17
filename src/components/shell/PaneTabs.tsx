// A group's tab strip: back/forward buttons, one chip per open note and the
// «+» / «▾» actions. The pieces are props-only so the split view can reuse
// them. Double click pins a tab (its close button turns into a pin); pinned
// tabs sort to the left. The recovered flag gets its own badge so a
// partially-recovered note is visually distinct.
import { useState } from "react";
import Icon from "./Icon";
import { TabList, TabMenu } from "./TabMenus";
import type { Tab } from "../../hooks/useTabs";

export function TabChip({
  tab, active, pinned, onSelect, onClose, onTogglePin, onMenu, draggable,
}: {
  tab: Tab;
  active: boolean;
  pinned: boolean;
  onSelect: () => void;
  onClose: () => void;
  onTogglePin: () => void;
  onMenu: (x: number, y: number) => void;
  draggable?: boolean;
}) {
  return (
    <div
      className={"tab" + (active ? " active" : "")}
      draggable={draggable}
      onClick={onSelect}
      onDoubleClick={onTogglePin}
      onContextMenu={(e) => {
        e.preventDefault();
        onMenu(e.clientX, e.clientY);
      }}
      title={
        tab.recovered
          ? "Testo recuperato da una nota danneggiata: ha dei vuoti e non viene salvato da solo"
          : "Doppio click per fissare/sfissare"
      }
    >
      {tab.dirty && <span className="dirty">●</span>}
      <span className="tab-name">{tab.name}</span>
      {tab.recovered && <span className="tab-recovered">recuperata</span>}
      <button
        className={pinned ? "pin" : "close"}
        aria-label={`${pinned ? "Sfissa" : "Chiudi"} ${tab.name}`}
        onClick={(e) => {
          e.stopPropagation();
          if (pinned) onTogglePin();
          else onClose();
        }}
      >
        <Icon name={pinned ? "pin" : "x"} size={pinned ? 12 : 13} />
      </button>
    </div>
  );
}

export function StripActions({
  tabs, showCount, onNew, onPick,
}: {
  tabs: Tab[];
  /** A split pane can be too narrow for its tabs: say how many it holds. */
  showCount?: boolean;
  onNew: () => void;
  onPick: (path: string) => void;
}) {
  const [list, setList] = useState<{ x: number; y: number } | null>(null);
  const label = showCount ? `Schede aperte (${tabs.length})` : "Schede aperte";
  return (
    <div className="strip-actions">
      <button className="navbtn" aria-label="Nuova scheda" title="Nuova scheda" onClick={onNew}>
        <Icon name="plus" size={15} />
      </button>
      <button
        className="navbtn"
        aria-label={label}
        title={label}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setList({ x: r.left, y: r.bottom });
        }}
      >
        <Icon name="chevronDown" size={15} />
        {showCount && tabs.length > 1 && <span className="tab-count">{tabs.length}</span>}
      </button>
      {list && (
        <TabList x={list.x} y={list.y} tabs={tabs} onPick={onPick} onDismiss={() => setList(null)} />
      )}
    </div>
  );
}

export const togglePinned = (path: string) => (p: Set<string>) => {
  const n = new Set(p);
  if (n.has(path)) n.delete(path);
  else n.add(path);
  return n;
};

export function NavButtons({
  canGoBack, canGoForward, onNavBack, onNavForward,
}: {
  canGoBack: boolean;
  canGoForward: boolean;
  onNavBack: () => void;
  onNavForward: () => void;
}) {
  return (
    <>
      <button className="navbtn" disabled={!canGoBack} title="Indietro" onClick={onNavBack}>
        <Icon name="arrowLeft" size={15} />
      </button>
      <button className="navbtn" disabled={!canGoForward} title="Avanti" onClick={onNavForward}>
        <Icon name="arrowRight" size={15} />
      </button>
    </>
  );
}

interface Props {
  tabs: Tab[];
  activePath: string | null;
  pinned: Set<string>;
  canGoBack: boolean;
  canGoForward: boolean;
  onNavBack: () => void;
  onNavForward: () => void;
  setActivePath: (p: string) => void;
  setPinned: (updater: (p: Set<string>) => Set<string>) => void;
  closeTab: (path: string) => void;
  onNew: () => void;
  onSplit: (path: string, dir: "right" | "below") => void;
  canRight: boolean;
  canBelow: boolean;
}

export default function PaneTabs({
  tabs, activePath, pinned, canGoBack, canGoForward, onNavBack, onNavForward,
  setActivePath, setPinned, closeTab, onNew, onSplit, canRight, canBelow,
}: Props) {
  const [menu, setMenu] = useState<{ path: string; x: number; y: number } | null>(null);
  const sorted = [...tabs].sort(
    (a, b) => (pinned.has(b.path) ? 1 : 0) - (pinned.has(a.path) ? 1 : 0)
  );
  const togglePin = (path: string) => setPinned(togglePinned(path));
  return (
    <div className="tabbar">
      <NavButtons canGoBack={canGoBack} canGoForward={canGoForward} onNavBack={onNavBack} onNavForward={onNavForward} />
      {sorted.map((t) => (
        <TabChip
          key={t.path}
          tab={t}
          active={t.path === activePath}
          pinned={pinned.has(t.path)}
          onSelect={() => setActivePath(t.path)}
          onClose={() => closeTab(t.path)}
          onTogglePin={() => togglePin(t.path)}
          onMenu={(x, y) => setMenu({ path: t.path, x, y })}
        />
      ))}
      <StripActions tabs={sorted} onNew={onNew} onPick={setActivePath} />
      {menu && (
        <TabMenu
          x={menu.x}
          y={menu.y}
          pinned={pinned.has(menu.path)}
          canRight={canRight}
          canBelow={canBelow}
          onClose={() => closeTab(menu.path)}
          onTogglePin={() => togglePin(menu.path)}
          onSplit={(dir) => onSplit(menu.path, dir)}
          onDismiss={() => setMenu(null)}
        />
      )}
    </div>
  );
}
