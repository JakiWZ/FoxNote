import { useState, useEffect } from "react";
import Icon from "./Icon";
import appIcon from "../../../assets/logo/foxnote-icon.svg";
import { DEFAULT_SETTINGS, type Hotkeys, type Settings } from "../../lib/settings";
import type { RecentVault } from "../../lib/vaults";
import { APP_VERSION, fetchAppVersion } from "../../lib/version";
import { featureOn } from "../../lib/modules";
import { documentDir } from "@tauri-apps/api/path";

const IS_MAC = typeof navigator !== "undefined" && /Mac/.test(navigator.platform);

/** Render a stored hotkey ("mod+shift+d") the way the platform shows it. */
function formatHotkey(hk: string): string {
  return hk
    .split("+")
    .map((part) => {
      if (part === "mod") return IS_MAC ? "\u2318" : "Ctrl";
      if (part === "shift") return IS_MAC ? "\u21e7" : "Shift";
      if (part === "alt") return IS_MAC ? "\u2325" : "Alt";
      return part.length === 1 ? part.toUpperCase() : part;
    })
    .join(IS_MAC ? "" : "+");
}

const HOTKEY_LABELS: Record<keyof Hotkeys, string> = {
  save: "Salva la nota attiva",
  palette: "Cerca e apri una nota",
  terminal: "Mostra o nascondi il terminale",
  daily: "Apri la nota di oggi",
  settings: "Apri le impostazioni",
};

/** Fixed gestures that aren't remappable, shown after the configurable ones. */
const LITERAL_SHORTCUTS: [string, string][] = [
  ["\u2318\u21e7P", "Cerca un comando"],
  ["[[", "Collega un'altra nota"],
  ["/", "Inserisci tabelle, codice, immagini\u2026"],
];

function shortcutRows(settings: Settings): [string, string][] {
  const all: (keyof Hotkeys)[] = ["save", "palette", "terminal", "daily", "settings"];
  const order = all.filter((k) => k !== "terminal" || featureOn(settings.modules, k, settings.featuresOff));
  return [
    ...order.map(
      (k) => [formatHotkey(settings.hotkeys[k]), HOTKEY_LABELS[k]] as [string, string]
    ),
    ...LITERAL_SHORTCUTS,
  ];
}

function ShortcutsList({ settings = DEFAULT_SETTINGS }: { settings?: Settings }) {
  return (
    <div className="shortcut-list">
      {shortcutRows(settings).map(([key, label]) => (
        <div className="shortcut-row" key={key + label}>
          <kbd>{key}</kbd>
          <span>{label}</span>
        </div>
      ))}
    </div>
  );
}

// Vista "Crea vault locale", modellata 1:1 su quella di Obsidian: nome del
// vault, posizione (scelta con il picker nativo di cartella tramite
// "Sfoglia"), poi "Crea". Sostituisce l'intero pannello di destra, non è un
// modale — esattamente come in Obsidian si naviga dentro la stessa vista.
function CreateVaultView({
  onBack,
  onBrowseLocation,
  onCreateVaultAt,
}: {
  onBack: () => void;
  onBrowseLocation: () => Promise<string | null>;
  onCreateVaultAt: (parentDir: string, name: string) => Promise<string | null>;
}) {
  const [name, setName] = useState("");
  const [location, setLocation] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // Outside Tauri there is no Documents folder to offer: "Sfoglia" still works.
    Promise.resolve()
      .then(documentDir)
      .then((dir) => setLocation((chosen) => chosen ?? dir))
      .catch(() => {});
  }, []);

  const handleBrowse = async () => {
    const dir = await onBrowseLocation();
    if (dir) setLocation(dir);
  };

  const handleCreate = async () => {
    if (!name.trim() || !location || busy) return;
    setBusy(true);
    setError(null);
    const err = await onCreateVaultAt(location, name);
    setBusy(false);
    if (err) setError(err);
  };

  return (
    <main className="vault-main vault-create">
      <div className="vault-create-header">
        <button className="vault-back" onClick={onBack}>
          <Icon name="arrowLeft" size={14} />
          <span>Indietro</span>
        </button>
      </div>
      <h1 className="vault-create-title">Crea vault locale</h1>

      <section className="settings-card vault-actions">
        <div className="setting-row">
          <div className="setting-info">
            <div className="setting-title">Nome vault</div>
            <div className="setting-hint">Scegliere un nome per il vault.</div>
          </div>
          <div className="setting-control">
            <input
              type="text"
              placeholder="Nome vault"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoFocus
            />
          </div>
        </div>

        <div className="setting-row">
          <div className="setting-info">
            <div className="setting-title">Posizione</div>
            <div className="setting-hint">
              {location ?? "Scegliere una posizione per il nuovo vault."}
            </div>
          </div>
          <div className="setting-control">
            <button className="btn-secondary" onClick={handleBrowse}>
              Sfoglia
            </button>
          </div>
        </div>
      </section>

      {error && <p className="vault-create-error">{error}</p>}

      <button
        className="btn-primary vault-create-submit"
        disabled={!name.trim() || !location || busy}
        onClick={handleCreate}
      >
        Crea
      </button>
    </main>
  );
}

// Startup vault picker, modelled on Obsidian's: recent vaults on the left,
// actions on the right. A vault is just a folder; nothing is written into it.
export default function Welcome({
  vaults,
  missing,
  autoOpen,
  onOpenVault,
  onBrowseLocation,
  onCreateVaultAt,
  onPickVault,
  onForgetVault,
  onToggleAutoOpen,
}: {
  vaults: RecentVault[];
  /** Path the user just tried to open that no longer exists. */
  missing: string | null;
  autoOpen: boolean;
  onOpenVault: () => void;
  onBrowseLocation: () => Promise<string | null>;
  onCreateVaultAt: (parentDir: string, name: string) => Promise<string | null>;
  onPickVault: (path: string) => void;
  onForgetVault: (path: string) => void;
  onToggleAutoOpen: (v: boolean) => void;
}) {
  const [view, setView] = useState<"list" | "create">("list");
  // In Tauri this updates to the version baked into tauri.conf.json; in
  // tests/dev it stays at the build-time APP_VERSION constant.
  const [version, setVersion] = useState(APP_VERSION);
  useEffect(() => {
    let cancelled = false;
    fetchAppVersion().then((v) => {
      if (!cancelled && v) setVersion(v);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="vault-picker">
      <aside className="vault-list">
        {vaults.length === 0 ? (
          <p className="vault-empty">Nessun vault recente.</p>
        ) : (
          vaults.map((v) => (
            <div
              className={"vault-item" + (missing === v.path ? " vault-missing" : "")}
              key={v.path}
            >
              <button className="vault-open" onClick={() => onPickVault(v.path)}>
                <span className="vault-name">{v.name}</span>
                <span className="vault-path">
                  {missing === v.path ? "Cartella non trovata — è stata spostata?" : v.path}
                </span>
              </button>
              <button
                className="vault-forget"
                title="Rimuovi dall'elenco (non elimina la cartella)"
                onClick={() => onForgetVault(v.path)}
              >
                <Icon name="x" size={14} />
              </button>
            </div>
          ))
        )}
      </aside>

      {view === "create" ? (
        <CreateVaultView
          onBack={() => setView("list")}
          onBrowseLocation={onBrowseLocation}
          onCreateVaultAt={onCreateVaultAt}
        />
      ) : (
        <main className="vault-main">
          <div className="vault-brand">
            <img src={appIcon} width={96} height={96} alt="" />
            <h1>FoxNote</h1>
          </div>

          <section className="settings-card vault-actions">
            <div className="setting-row">
              <div className="setting-info">
                <div className="setting-title">Crea nuovo vault</div>
                <div className="setting-hint">Un vault è la cartella delle tue note: creane una nuova.</div>
              </div>
              <div className="setting-control">
                <button className="btn-primary" onClick={() => setView("create")}>
                  Crea
                </button>
              </div>
            </div>

            <div className="setting-row">
              <div className="setting-info">
                <div className="setting-title">Apri cartella come vault</div>
                <div className="setting-hint">
                  Scegli una cartella di file Markdown già esistente.
                </div>
              </div>
              <div className="setting-control">
                <button className="btn-secondary" onClick={onOpenVault}>
                  Apri
                </button>
              </div>
            </div>

            <div className="setting-row">
              <div className="setting-info">
                <div className="setting-title">Apri automaticamente l'ultimo vault</div>
                <div className="setting-hint">
                  All'avvio salta questa schermata e riapre l'ultimo vault usato.
                </div>
              </div>
              <div className="setting-control">
                <input
                  type="checkbox"
                  checked={autoOpen}
                  onChange={(e) => onToggleAutoOpen(e.target.checked)}
                />
              </div>
            </div>
          </section>
        </main>
      )}

      <div className="vault-version" title="Versione di FoxNote">
        v{version}
      </div>
    </div>
  );
}

// Reopenable "? Aiuto" reference panel with the same shortcuts list.
export function HelpPanel({
  settings,
  onClose,
}: {
  settings: Settings;
  onClose: () => void;
}) {
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="settings-modal" onClick={(e) => e.stopPropagation()}>
        <h2>Aiuto — scorciatoie</h2>
        <ShortcutsList settings={settings} />
        <p className="hint">Grafo e lavagna: i due pulsanti nella barra a sinistra.</p>
        <div className="settings-actions">
          <button className="btn-primary" onClick={onClose}>
            Chiudi
          </button>
        </div>
      </div>
    </div>
  );
}
