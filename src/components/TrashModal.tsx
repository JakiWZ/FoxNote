import { useEffect, useState } from "react";
import {
  listTrash,
  restoreTrash,
  deleteTrashItem,
  emptyTrash,
  type TrashEntry,
} from "../lib/api";
import Icon from "./Icon";

interface Props {
  vault: string;
  onChanged: () => void;
  onClose: () => void;
}

export default function TrashModal({ vault, onChanged, onClose }: Props) {
  const [items, setItems] = useState<TrashEntry[]>([]);

  const refresh = () => listTrash(vault).then(setItems);
  useEffect(() => {
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const doRestore = async (name: string) => {
    try {
      await restoreTrash(vault, name);
      await refresh();
      onChanged();
    } catch (e) {
      alert(String(e));
    }
  };

  const doDelete = async (name: string) => {
    if (!confirm(`Eliminare definitivamente "${name}"?`)) return;
    await deleteTrashItem(vault, name);
    await refresh();
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="settings-modal" onClick={(e) => e.stopPropagation()}>
        <h2>Cestino</h2>
        {items.length === 0 ? (
          <p className="hint">Il cestino è vuoto.</p>
        ) : (
          <div className="trash-list">
            {items.map((it) => (
              <div className="trash-row" key={it.name}>
                <span className="trash-name">
                  <Icon name={it.is_dir ? "folder" : "file"} size={14} />
                  {it.name}
                </span>
                <span className="trash-actions">
                  <button className="btn-secondary" onClick={() => doRestore(it.name)}>
                    Ripristina
                  </button>
                  <button className="btn-danger" onClick={() => doDelete(it.name)}>
                    Elimina
                  </button>
                </span>
              </div>
            ))}
          </div>
        )}
        <div className="settings-actions">
          {items.length > 0 && (
            <button
              className="btn-danger"
              onClick={async () => {
                if (confirm("Svuotare il cestino definitivamente?")) {
                  await emptyTrash(vault);
                  await refresh();
                }
              }}
            >
              Svuota cestino
            </button>
          )}
          <span style={{ flex: 1 }} />
          <button className="btn-primary" onClick={onClose}>
            Chiudi
          </button>
        </div>
      </div>
    </div>
  );
}
