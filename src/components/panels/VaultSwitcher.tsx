// VaultSwitcher: popover per cambiare vault tra quelli recenti, ispirato a
// quello di Obsidian. Click sul pulsante (icona cartella-aperta) → popover
// con header, lista dei vault (nome + path), e in fondo due azioni: crea un
// nuovo vault o apri una cartella esistente come vault.
//
// Nascosto del tutto quando c'è un solo vault recente: in quel caso non c'è
// nulla da switchare.
//
// Il popover è posizionato via JS (position: fixed) calcolando le coordinate
// dal bottone al click, e si riposiziona se uscirebbe dal viewport: questo
// evita i casi in cui position: absolute fa uscire il menu dallo schermo.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import Icon from "../shell/Icon";
import type { RecentVault } from "../../lib/vaults";

interface Props {
  current: string;
  vaults: RecentVault[];
  onSwitch: (path: string) => void;
  onCreateVault: () => void;
  onOpenVault: () => void;
}

interface Pos {
  top: number;
  left: number;
  /** "right" apre il popover a destra del bottone, "left" a sinistra. */
  side: "right" | "left";
  /** Allineamento verticale per far corrispondere un lato del popover al bottone. */
  align: "top" | "bottom";
}

const POPOVER_WIDTH = 280;
const POPOVER_MAX_HEIGHT = 400;
const GAP = 6;
const VIEWPORT_MARGIN = 8;

export default function VaultSwitcher({
  current,
  vaults,
  onSwitch,
  onCreateVault,
  onOpenVault,
}: Props) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<Pos>({ top: 0, left: 0, side: "right", align: "top" });
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const ref = useRef<HTMLDivElement>(null);

  // Calcola la posizione del popover quando si apre. Va in useLayoutEffect
  // perché serve la dimensione reale del popover prima del paint, così non
  // c'è flickering.
  useLayoutEffect(() => {
    if (!open || !btnRef.current || !menuRef.current) return;
    const btn = btnRef.current.getBoundingClientRect();
    const menu = menuRef.current.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    // Lato orizzontale: preferisco destra (lato del bottone), ma se il popover
    // non ci sta, lo mando a sinistra del bottone.
    let side: "right" | "left" = "right";
    let left = btn.right + GAP;
    if (left + POPOVER_WIDTH > vw - VIEWPORT_MARGIN) {
      side = "left";
      left = btn.left - POPOVER_WIDTH - GAP;
    }
    // Se nemmeno a sinistra ci sta (finestra strettissima), lo attacco al
    // bordo del viewport con il margine.
    if (left < VIEWPORT_MARGIN) left = VIEWPORT_MARGIN;

    // Allineamento verticale: di default allineo il top del popover al top
    // del bottone. Se esce in basso, lo allineo dal basso.
    let align: "top" | "bottom" = "top";
    let top = btn.top;
    if (top + menu.height > vh - VIEWPORT_MARGIN) {
      align = "bottom";
      top = btn.bottom - menu.height;
    }
    if (top < VIEWPORT_MARGIN) top = VIEWPORT_MARGIN;

    setPos({ top, left, side, align });
  }, [open]);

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
        ref={btnRef}
        title={`Vault corrente: ${currentName} — click per cambiare`}
        className={open ? "active" : ""}
        onClick={() => setOpen((v) => !v)}
      >
        <Icon name="folderOpen" />
      </button>
      {open && (
        <div
          ref={menuRef}
          className={
            "vault-menu" +
            (pos.side === "left" ? " vault-menu-left" : " vault-menu-right") +
            (pos.align === "bottom" ? " vault-menu-align-bottom" : "")
          }
          style={{
            position: "fixed",
            top: pos.top,
            left: pos.left,
            width: POPOVER_WIDTH,
            maxHeight: POPOVER_MAX_HEIGHT,
          }}
          role="dialog"
          aria-label="Cambia vault"
        >
          {/* Freccia di collegamento al bottone */}
          <span
            className={
              "vault-menu-arrow " +
              (pos.side === "left"
                ? pos.align === "bottom"
                  ? "arrow-right-bottom"
                  : "arrow-right-top"
                : pos.align === "bottom"
                  ? "arrow-left-bottom"
                  : "arrow-left-top")
            }
            aria-hidden="true"
          />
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
