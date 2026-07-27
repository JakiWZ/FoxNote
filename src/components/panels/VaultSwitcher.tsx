// VaultSwitcher: popover per cambiare vault tra quelli recenti, ispirato a
// quello di Obsidian. Click sul pulsante (icona cartella-aperta) → popover
// con header, lista dei vault (nome + path), e in fondo due azioni: crea un
// nuovo vault o apri una cartella esistente come vault.
//
// Nascosto del tutto quando c'è un solo vault recente: in quel caso non c'è
// nulla da switchare.
import { useEffect, useRef, useState } from "react";
import Icon from "../shell/Icon";
import type { RecentVault } from "../../lib/vaults";

interface Props {
  current: string;
  vaults: RecentVault[];
  onSwitch: (path: string) => void;
  onCreateVault: () => void;
  onOpenVault: () => void;
}

export default function VaultSwitcher({
  current,
  vaults,
  onSwitch,
  onCreateVault,
  onOpenVault,
}: Props) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  // Chiudi il popover cliccando fuori o con Escape.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const currentName = vaults.find((v) => v.path === current)?.name ?? "Vault";

  return (
    <div className="vault-switcher" ref={ref}>
      <button
        title={`Vault corrente: ${currentName} — click per cambiare`}
        className={open ? "active" : ""}
        onClick={() => setOpen((v) => !v)}
      >
        <Icon name="folderOpen" />
      </button>
      {open && (
        <div className="vault-menu">
          <div className="vault-menu-header">
            <span>Cambia vault</span>
            <button
              className="vault-menu-close"
              title="Chiudi"
              onClick={() => setOpen(false)}
            >
              <Icon name="x" size={14} />
            </button>
          </div>
          <div className="vault-menu-list">
            {vaults.length === 0 ? (
              <div className="vault-menu-empty">Nessun vault recente</div>
            ) : (
              vaults.map((v) => (
                <button
                  key={v.path}
                  className={"vault-menu-item" + (v.path === current ? " current" : "")}
                  onClick={() => {
                    setOpen(false);
                    if (v.path !== current) onSwitch(v.path);
                  }}
                  title={v.path}
                >
                  <Icon name="folder" size={14} />
                  <span className="vault-item-text">
                    <span className="vault-item-name">{v.name}</span>
                    <span className="vault-item-path">{v.path}</span>
                  </span>
                  {v.path === current && (
                    <span className="dot" aria-hidden="true" />
                  )}
                </button>
              ))
            )}
          </div>
          <div className="vault-menu-footer">
            <button
              className="vault-menu-action"
              onClick={() => {
                setOpen(false);
                onCreateVault();
              }}
            >
              <Icon name="plus" size={14} />
              <span>Crea nuovo vault</span>
            </button>
            <button
              className="vault-menu-action"
              onClick={() => {
                setOpen(false);
                onOpenVault();
              }}
            >
              <Icon name="folderOpen" size={14} />
              <span>Apri cartella come vault</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
