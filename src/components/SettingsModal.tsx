import { useState } from "react";
import {
  type Settings,
  type Hotkeys,
  eventToHotkey,
} from "../lib/settings";

interface Props {
  settings: Settings;
  onSave: (s: Settings) => void;
  onClose: () => void;
}

const HOTKEY_LABELS: Record<keyof Hotkeys, string> = {
  palette: "Apri nota (palette)",
  save: "Salva nota",
  terminal: "Mostra/nascondi terminale",
  daily: "Nota di oggi",
  settings: "Apri impostazioni",
};

export default function SettingsModal({ settings, onSave, onClose }: Props) {
  const [draft, setDraft] = useState<Settings>(settings);
  const [capturing, setCapturing] = useState<keyof Hotkeys | null>(null);

  const captureKey = (action: keyof Hotkeys, e: React.KeyboardEvent) => {
    e.preventDefault();
    if (["Control", "Meta", "Alt", "Shift"].includes(e.key)) return;
    const hk = eventToHotkey(e.nativeEvent);
    setDraft((d) => ({ ...d, hotkeys: { ...d.hotkeys, [action]: hk } }));
    setCapturing(null);
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="settings-modal" onClick={(e) => e.stopPropagation()}>
        <h2>Impostazioni</h2>

        <section>
          <h3>Cartelle</h3>
          <label>
            Cartella note di oggi (relativa al vault)
            <input
              value={draft.dailyFolder}
              placeholder="(radice)"
              onChange={(e) => setDraft({ ...draft, dailyFolder: e.target.value })}
            />
          </label>
          <label>
            Cartella template
            <input
              value={draft.templateFolder}
              placeholder="templates"
              onChange={(e) => setDraft({ ...draft, templateFolder: e.target.value })}
            />
          </label>
        </section>

        <section>
          <h3>Aspetto</h3>
          <div className="hotkey-row">
            <span>Colore accento</span>
            <input
              type="color"
              value={draft.accent}
              onChange={(e) => setDraft({ ...draft, accent: e.target.value })}
              style={{ width: 48, height: 30, padding: 2, cursor: "pointer" }}
            />
          </div>
        </section>

        <section>
          <h3>Scorciatoie</h3>
          {(Object.keys(HOTKEY_LABELS) as (keyof Hotkeys)[]).map((action) => (
            <div className="hotkey-row" key={action}>
              <span>{HOTKEY_LABELS[action]}</span>
              <button
                className={"hotkey-btn" + (capturing === action ? " capturing" : "")}
                onClick={() => setCapturing(action)}
                onKeyDown={(e) => capturing === action && captureKey(action, e)}
              >
                {capturing === action ? "Premi i tasti…" : draft.hotkeys[action]}
              </button>
            </div>
          ))}
          <p className="hint">"mod" = ⌘ su Mac, Ctrl su Windows/Linux.</p>
        </section>

        <div className="settings-actions">
          <button className="btn-secondary" onClick={onClose}>
            Annulla
          </button>
          <button
            className="btn-primary"
            onClick={() => {
              onSave(draft);
              onClose();
            }}
          >
            Salva
          </button>
        </div>
      </div>
    </div>
  );
}
