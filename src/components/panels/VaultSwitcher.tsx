// VaultSwitcher: pill nella status bar (in basso a sinistra) che mostra il
// vault corrente, ispirata a quella di Obsidian. Click → menu verso l'alto
// con la lista dei vault recenti e, in fondo, "Gestisci vault..." che porta
// alla schermata Home (che già fa da gestore vault: apri/crea/dimentica).
import { useEffect, useRef, useState } from "react";
import Icon from "../shell/Icon";
import { dirExists } from "../../lib/api";
import type { RecentVault } from "../../lib/vaults";

interface Props {
  current: string;
  vaults: RecentVault[];
  onSwitch: (path: string) => void;
  onManage: () => void;
}

export default function VaultSwitcher({ current, vaults, onSwitch, onManage }: Props) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  // Path dei vault recenti che non esistono più su disco (spostati, cancellati,
  // unità esterna scollegata). Controllato solo all'apertura del menu, non ad
  // ogni render: prima non c'era nessun avviso preventivo, l'utente scopriva
  // il vault morto solo dopo averci cliccato e aver visto fallire l'apertura
  // (bug fix).
  const [missing, setMissing] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    (async () => {
      const checks = await Promise.all(
        vaults.map(async (v) => {
          try {
            return [v.path, await dirExists(v.path)] as const;
          } catch {
            // IPC unavailable/failed: assume it exists rather than flashing
            // a false "missing" state.
            return [v.path, true] as const;
          }
        })
      );
      if (cancelled) return;
      setMissing(new Set(checks.filter(([, exists]) => !exists).map(([p]) => p)));
    })();
    return () => {
      cancelled = true;
    };
  }, [open, vaults]);

  // Chiusura: click fuori o Escape.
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
        className="vault-switcher-trigger clickable statusitem"
        title={`Vault corrente: ${currentName} — click per cambiare`}
        onClick={() => setOpen((v) => !v)}
      >
        <Icon name="folder" size={12} />
        <span>{currentName}</span>
      </button>
      {open && (
        <div className="vault-menu" role="dialog" aria-label="Cambia vault">
          <div className="vault-menu-list">
            {vaults.length === 0 ? (
              <div className="vault-menu-empty">Nessun vault recente</div>
            ) : (
              vaults.map((v) => {
                const isMissing = missing.has(v.path);
                return (
                  <button
                    key={v.path}
                    className={
                      "vault-menu-item" +
                      (v.path === current ? " current" : "") +
                      (isMissing ? " missing" : "")
                    }
                    onClick={() => {
                      setOpen(false);
                      if (v.path !== current) onSwitch(v.path);
                    }}
                    title={isMissing ? `${v.path} (non trovato)` : v.path}
                  >
                    <Icon name="folder" size={14} />
                    <span className="vault-item-text">
                      <span className="vault-item-name">
                        {v.name}
                        {isMissing && " (non trovato)"}
                      </span>
                      <span className="vault-item-path">{v.path}</span>
                    </span>
                    {v.path === current && <span className="dot" aria-hidden="true" />}
                  </button>
                );
              })
            )}
          </div>
          <div className="vault-menu-footer">
            <button
              className="vault-menu-item"
              onClick={() => {
                setOpen(false);
                onManage();
              }}
            >
              <Icon name="folderOpen" size={14} />
              <span className="vault-item-text">
                <span className="vault-item-name">Gestisci vault...</span>
              </span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
