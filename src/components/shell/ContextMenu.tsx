// File-tree context menu. Rendered as a floating box at the cursor position
// when the user right-clicks a node in the tree. The actions are dispatched
// via the `onAction` callback, which routes them through useMenuActions.
import Icon from "./Icon";
import type { MenuNode } from "../../hooks/useMenuActions";

const ACTIONS = [
  ["open-tab", "file", "Apri in nuova scheda"],
  ["open-right", "split", "Apri a destra"],
  ["new-note", "plus", "Nuova nota"],
  ["new-folder", "folder", "Nuova cartella"],
  ["star", "pin", "starred-toggle"],
  ["rename", "pen", "Rinomina"],
  ["crypt", "lock", "crypt-label"],
  ["delete", "trash", "Elimina"],
] as const;

export default function ContextMenu({
  node,
  x,
  y,
  starred,
  root = false,
  onAction,
}: {
  node: MenuNode;
  x: number;
  y: number;
  starred: string[];
  /** The vault itself: only new notes and folders, never rename or delete. */
  root?: boolean;
  onAction: (action: string) => void;
}) {
  const isNote = !node.is_dir && node.path.endsWith(".md");
  return (
    <div
      style={{
        position: "fixed",
        left: x,
        top: y,
        background: "var(--bg-alt)",
        border: "1px solid var(--border)",
        borderRadius: 6,
        padding: 4,
        zIndex: 1000,
        minWidth: 160,
        boxShadow: "0 6px 20px rgba(0,0,0,0.4)",
      }}
      onClick={(e) => e.stopPropagation()}
    >
      {/* The starred panel opens a star as a note: a folder cannot be one. */}
      {ACTIONS.filter(([action]) =>
        root
          ? action.startsWith("new-")
          : !(action === "star" && node.is_dir) && (!action.startsWith("open-") || isNote)
      ).map(([action, icon, labelKey]) => {
        const label =
          labelKey === "starred-toggle"
            ? starred.includes(node.path)
              ? "Rimuovi preferito"
              : "Aggiungi preferito"
            : labelKey === "crypt-label"
              ? node.is_dir
                ? "Cifra / decifra tutte"
                : "Cifra / decifra"
              : labelKey;
        return (
          <div
            key={action}
            className="tree-row"
            style={{ gap: 8 }}
            onClick={() => onAction(action)}
          >
            <Icon name={icon} size={14} /> {label}
          </div>
        );
      })}
    </div>
  );
}
