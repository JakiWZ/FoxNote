// The floating menus of a tab strip: a tab's context menu and «Schede aperte».
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { Tab } from "../../hooks/useTabs";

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

export function TabList({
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
