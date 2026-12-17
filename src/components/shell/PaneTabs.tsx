// A group's tab strip: back/forward buttons, one chip per open note and the
// «+» / «▾» actions. The pieces are props-only so the split view can reuse
// them. Double click pins a tab (its close button turns into a pin); pinned
// tabs sort to the left. The recovered flag gets its own badge so a
// partially-recovered note is visually distinct.
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import Icon from "./Icon";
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
      <span>{tab.name}</span>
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

// Esc and the backdrop dismiss; the menu is nudged back inside the window and
// takes the focus, so the keyboard can use it.
function useFloating(x: number, y: number, onDismiss: () => void) {
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && dismissRef.current();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])')?.focus();
  }, []);
  const [pos, setPos] = useState({ left: x, top: y });
  useLayoutEffect(() => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    setPos({
      left: Math.max(8, Math.min(x, window.innerWidth - r.width - 8)),
      top: Math.max(8, Math.min(y, window.innerHeight - r.height - 8)),
    });
  }, [x, y]);
  return { ref, pos };
}

export function TabMenu({
  x, y, pinned, canRight, canBelow, onClose, onTogglePin, onSplit, onDismiss,
}: {
  x: number;
  y: number;
  pinned: boolean;
  canRight: boolean;
  canBelow: boolean;
  onClose: () => void;
  onTogglePin: () => void;
  onSplit: (dir: "right" | "below") => void;
  onDismiss: () => void;
}) {
  const { ref, pos } = useFloating(x, y, onDismiss);
  const run = (fn: () => void) => () => {
    fn();
    onDismiss();
  };
  return (
    <>
      <div className="menu-backdrop" onClick={onDismiss} onContextMenu={(e) => { e.preventDefault(); onDismiss(); }} />
      <div ref={ref} className="ctx-menu" style={pos} role="menu">
        <button role="menuitem" onClick={run(onClose)}>Chiudi</button>
        <button role="menuitem" onClick={run(onTogglePin)}>{pinned ? "Sfissa" : "Fissa"}</button>
        <SplitItem label="Dividi a destra" reason="Non c'è spazio per dividere a destra" can={canRight} onRun={run(() => onSplit("right"))} />
        <SplitItem label="Dividi sotto" reason="Non c'è spazio per dividere sotto" can={canBelow} onRun={run(() => onSplit("below"))} />
      </div>
    </>
  );
}

// Disabled, it stays focusable and readable; the reason is its description, not only a tooltip.
function SplitItem({ label, reason, can, onRun }: { label: string; reason: string; can: boolean; onRun: () => void }) {
  const id = useId();
  return (
    <button
      role="menuitem"
      aria-disabled={!can}
      aria-describedby={can ? undefined : id}
      title={can ? undefined : reason}
      className={can ? undefined : "disabled"}
      onClick={can ? onRun : undefined}
    >
      {label}
      {!can && <span id={id} hidden>{reason}</span>}
    </button>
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
  return (
    <div className="strip-actions">
      <button className="navbtn" aria-label="Nuova scheda" title="Nuova scheda" onClick={onNew}>
        <Icon name="plus" size={15} />
      </button>
      <button
        className="navbtn"
        aria-label="Schede aperte"
        title={showCount ? `Schede aperte (${tabs.length})` : "Schede aperte"}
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

function TabList({
  x, y, tabs, onPick, onDismiss,
}: {
  x: number;
  y: number;
  tabs: Tab[];
  onPick: (path: string) => void;
  onDismiss: () => void;
}) {
  const { ref, pos } = useFloating(x, y, onDismiss);
  return (
    <>
      <div className="menu-backdrop" onClick={onDismiss} />
      <div ref={ref} className="ctx-menu" style={pos} role="menu">
        {tabs.map((t) => (
          <button
            key={t.path}
            role="menuitem"
            onClick={() => {
              onPick(t.path);
              onDismiss();
            }}
          >
            {t.name}
          </button>
        ))}
      </div>
    </>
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
