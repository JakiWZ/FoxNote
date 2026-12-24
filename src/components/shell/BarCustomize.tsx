import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { BAR_VIEWS } from "../../lib/sidebar";

interface Props {
  x: number;
  y: number;
  views: typeof BAR_VIEWS;
  hidden: string[];
  labels: boolean;
  onHidden: (h: string[]) => void;
  onLabels: (on: boolean) => void;
  onClose: () => void;
}

export default function BarCustomize({ x, y, views, hidden, labels, onHidden, onLabels, onClose }: Props) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && closeRef.current();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  // Keep the menu on screen: right-clicks on the bar usually land low, on the spacer.
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });
  useLayoutEffect(() => {
    const r = menuRef.current?.getBoundingClientRect();
    if (!r) return;
    setPos({
      left: Math.max(8, Math.min(x, window.innerWidth - r.width - 8)),
      top: Math.max(8, Math.min(y, window.innerHeight - r.height - 8)),
    });
  }, [x, y]);

  return (
    <>
      <div className="menu-backdrop" onClick={onClose} />
      <div ref={menuRef} className="ctx-menu bar-customize" style={pos} role="group" aria-label="Personalizza barra">
        <div className="bar-customize-title">Personalizza barra</div>
        {views.map((v) => (
          <label key={v.key}>
            <input
              type="checkbox"
              checked={!hidden.includes(v.key)}
              onChange={(e) =>
                onHidden(e.target.checked ? hidden.filter((k) => k !== v.key) : [...hidden, v.key])
              }
            />
            {v.title}
          </label>
        ))}
        <label>
          <input type="checkbox" checked={labels} onChange={(e) => onLabels(e.target.checked)} />
          Mostra i nomi sotto le icone
        </label>
      </div>
    </>
  );
}
