// First-launch question: which modules to start with. Shown while
// `settings.modules` is null; the answer can be changed in Impostazioni → Moduli.
import { PRESETS, type ModuleId } from "../../lib/modules";

export default function ModulePicker({ onPick }: { onPick: (modules: ModuleId[]) => void }) {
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
              onClick={() => onPick(p.modules)}
            >
              <span className="module-picker-title">{p.title}</span>
              <span className="module-picker-hint">{p.hint}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
