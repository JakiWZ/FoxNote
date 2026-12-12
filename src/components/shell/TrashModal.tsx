import { useEffect, useState } from "react";
import {
  listTrash,
  restoreTrash,
  deleteTrashItem,
  emptyTrash,
  type TrashEntry,
} from "../../lib/api";
import Icon from "./Icon";

interface Props {
  vault: string;
  onChanged: () => void;
  onClose: () => void;
  confirm: (msg: string) => Promise<boolean>;
  notify: (msg: string) => void;
}

export default function TrashModal({
  vault,
  onChanged,
  onClose,
  confirm,
  notify,
}: Props) {
  const [items, setItems] = useState<TrashEntry[]>([]);

  const refresh = () => listTrash(vault).then(setItems, (e) => notify(String(e)));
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
      notify(String(e));
    }
  };

  const doDelete = async (name: string) => {
    if (!(await confirm(`Eliminare definitivamente "${name}"?`))) return;
    try {
      await deleteTrashItem(vault, name);
      await refresh();
    } catch (e) {
      notify(String(e));
    }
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
                  {/* Le voci in collisione sono "_dupN/nome": mostra solo il
                      nome reale, l'identificatore completo resta nel key/azioni. */}
                  {it.name.includes("/") ? it.name.split("/").pop() : it.name}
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
                if (await confirm("Svuotare il cestino definitivamente?")) {
                  try {
                    await emptyTrash(vault);
                    await refresh();
                  } catch (e) {
                    notify(String(e));
                  }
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
