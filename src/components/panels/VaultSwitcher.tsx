// VaultSwitcher: menu a tendina per cambiare vault tra quelli recenti.
// Si mostra come un'icona sola nella ActivityBar; cliccata apre un menu con
// la lista dei vault, il corrente evidenziato. Nascosto del tutto quando
// c'è un solo vault recente (in quel caso non c'è niente da switchare).
import { useEffect, useRef, useState } from "react";
import Icon from "../shell/Icon";
import type { RecentVault } from "../../lib/vaults";

interface Props {
  current: string;
  vaults: RecentVault[];
  onSwitch: (path: string) => void;
}

export default function VaultSwitcher({ current, vaults, onSwitch }: Props) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  // Chiudi il menu cliccando fuori o con Escape.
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

  return (
    <div className="vault-switcher" ref={ref}>
      <button
        title={`Vault: ${vaults.find((v) => v.path === current)?.name ?? "corrente"}`}
        onClick={() => setOpen((v) => !v)}
      >
        <Icon name="fox" />
      </button>
      {open && (
        <div className="vault-menu">
          {vaults.map((v) => (
            <button
              key={v.path}
              className={v.path === current ? "current" : ""}
              onClick={() => {
                setOpen(false);
                if (v.path !== current) onSwitch(v.path);
              }}
              title={v.path}
            >
              <span className="vault-name">{v.name}</span>
              {v.path === current && <span className="dot" aria-hidden="true" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
