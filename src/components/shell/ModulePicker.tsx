// First-launch question: which modules to start with, and whether to turn on
// the local AI. Shown while `settings.modules` is null; both answers can be
// changed in Impostazioni (Moduli, IA locale).
import { useState } from "react";
import { PRESETS, type ModuleId } from "../../lib/modules";
import { hasLocalAi } from "../../lib/platform";

export default function ModulePicker({
  onPick,
}: {
  onPick: (modules: ModuleId[], ai: boolean) => void;
}) {
  const [ai, setAi] = useState(false);
  return (
    <div className="modal-overlay">
      <div
        className="settings-modal module-picker"
        role="dialog"
        aria-modal="true"
        aria-labelledby="module-picker-title"
      >
        <h2 id="module-picker-title">Per cosa usi FoxNote?</h2>
        <p className="hint">
          Scegli da dove partire: l'app mostra solo quello che ti serve. Puoi
          cambiare idea quando vuoi in Impostazioni → Moduli.
        </p>
        <div className="module-picker-list">
          {PRESETS.map((p, i) => (
            <button
              key={p.id}
              className="module-picker-option"
              autoFocus={i === 0}
              onClick={() => onPick(p.modules, ai)}
            >
              <span className="module-picker-title">{p.title}</span>
              <span className="module-picker-hint">{p.hint}</span>
            </button>
          ))}
        </div>
        {hasLocalAi() && (
          <label className="module-picker-ai">
            <input type="checkbox" checked={ai} onChange={(e) => setAi(e.target.checked)} />
            <span>
              <span className="module-picker-title">IA locale (la volpe)</span>
              <span className="module-picker-hint">
                Chat sulla nota e Riassumi, Correggi, Traduci sul testo, senza
                che le note escano dal Mac. Il modello (da 2,8 a 4,6 GB) si
                scarica dopo, da Impostazioni → IA locale.
              </span>
            </span>
          </label>
        )}
      </div>
    </div>
  );
}
