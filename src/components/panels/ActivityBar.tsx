import { useState, type ReactNode } from "react";
import Icon from "../shell/Icon";
import BarButton from "../shell/BarButton";
import {
  panelDef,
  type PanelId,
  type PanelLayout,
  type Side,
} from "../../lib/panels";

interface Props {
  side: Side;
  layout: PanelLayout;
  onToggle: (id: PanelId) => void;
  onMove: (id: PanelId, to: Side) => void;
  /** Extra buttons pinned to the bottom (theme, settings…). */
  extras?: ReactNode;
  labels?: boolean;
  /** Right-click on the bar background (not on a button). */
  onCustomize?: (x: number, y: number) => void;
}

const DND_TYPE = "application/x-foxnote-panel";

/** Icon strip for one sidebar. Panels can be dragged between the two bars. */
export default function ActivityBar({ side, layout, onToggle, onMove, extras, labels = false, onCustomize }: Props) {
  const [dropTarget, setDropTarget] = useState(false);
  const [menu, setMenu] = useState<{ id: PanelId; x: number; y: number } | null>(null);

  const ids = side === "left" ? layout.left : layout.right;
  const active = side === "left" ? layout.activeLeft : layout.activeRight;

  return (
    <div
      className={
        "activitybar" +
        (side === "right" ? " activitybar-right" : "") +
        (labels ? " labels" : "") +
        (dropTarget ? " drop-target" : "")
      }
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes(DND_TYPE)) return;
        e.preventDefault();
        setDropTarget(true);
      }}
      onDragLeave={() => setDropTarget(false)}
      onContextMenu={(e) => {
        const t = e.target as HTMLElement;
        if (!onCustomize || (t !== e.currentTarget && !t.classList.contains("spacer"))) return;
        e.preventDefault();
        onCustomize(e.clientX, e.clientY);
      }}
      onDrop={(e) => {
        setDropTarget(false);
        const id = e.dataTransfer.getData(DND_TYPE) as PanelId;
        if (id) onMove(id, side);
      }}
    >
      {ids.map((id) => {
        const def = panelDef(id);
        return (
          <BarButton
            key={id}
            label={def.title}
            short={def.short}
            icon={def.icon}
            showLabel={labels}
            active={active === id}
            // Pinned panels stay on the left, so they aren't draggable.
            draggable={!def.pinnedLeft}
            onDragStart={(e) => {
              e.dataTransfer.setData(DND_TYPE, id);
              e.dataTransfer.effectAllowed = "move";
            }}
            onClick={() => onToggle(id)}
            onContextMenu={(e) => {
              e.preventDefault();
              if (def.pinnedLeft) return; // nothing to offer
              setMenu({ id, x: e.clientX, y: e.clientY });
            }}
          />
        );
      })}

      {extras}

      {menu && (
        <>
          <div className="menu-backdrop" onClick={() => setMenu(null)} />
          <div className="ctx-menu" style={{ left: menu.x, top: menu.y }}>
            {(["left", "right"] as Side[])
              .filter((s) => s !== side)
              .map((s) => (
                <button
                  key={s}
                  onClick={() => {
                    onMove(menu.id, s);
                    setMenu(null);
                  }}
                >
                  <Icon name={s === "right" ? "arrowRight" : "arrowLeft"} size={14} />
                  {s === "right" ? "Sposta a destra" : "Sposta a sinistra"}
                </button>
              ))}
          </div>
        </>
      )}
    </div>
  );
}
