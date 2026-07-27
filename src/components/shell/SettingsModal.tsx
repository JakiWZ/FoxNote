import { useState } from "react";
import {
  type Settings,
  type Hotkeys,
  type ThemeMode,
  type EditorMode,
  eventToHotkey,
  fontStack,
  FONT_CHOICES,
  ACCENT_PRESETS,
} from "../../lib/settings";
import Icon, { type IconName } from "./Icon";
import CryptoSettings from "../crypto/CryptoSettings";

interface Props {
  settings: Settings;
  onSave: (s: Settings) => void;
  onClose: () => void;
  /** Serve alla sezione Crittografia, che lavora sul vault aperto. */
  vault?: string | null;
  onCryptoChanged?: () => void;
}

const HOTKEY_LABELS: Record<keyof Hotkeys, string> = {
  palette: "Apri nota (palette)",
  save: "Salva nota",
  terminal: "Mostra/nascondi terminale",
  daily: "Nota di oggi",
  settings: "Apri impostazioni",
};

type Category =
  | "generale"
  | "aspetto"
  | "editor"
  | "git"
  | "crittografia"
  | "scorciatoie";

const CATEGORIES: { id: Category; label: string; icon: IconName }[] = [
  { id: "generale", label: "Generale", icon: "folder" },
  { id: "aspetto", label: "Aspetto", icon: "sun" },
  { id: "editor", label: "Editor", icon: "pen" },
  { id: "git", label: "Git", icon: "branch" },
  { id: "crittografia", label: "Crittografia", icon: "lock" },
  { id: "scorciatoie", label: "Scorciatoie", icon: "command" },
];

/** One settings line: title + description on the left, control on the right. */
function Row({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="setting-row">
      <div className="setting-info">
        <div className="setting-title">{title}</div>
        {hint && <div className="setting-hint">{hint}</div>}
      </div>
      <div className="setting-control">{children}</div>
    </div>
  );
}

export default function SettingsModal({
  settings,
  onSave,
  onClose,
  vault = null,
  onCryptoChanged,
}: Props) {
  const [draft, setDraft] = useState<Settings>(settings);
  const [capturing, setCapturing] = useState<keyof Hotkeys | null>(null);
  const [cat, setCat] = useState<Category>("generale");

  const set = <K extends keyof Settings>(key: K, value: Settings[K]) =>
    setDraft((d) => ({ ...d, [key]: value }));

  const captureKey = (action: keyof Hotkeys, e: React.KeyboardEvent) => {
    e.preventDefault();
    if (["Control", "Meta", "Alt", "Shift"].includes(e.key)) return;
    const hk = eventToHotkey(e.nativeEvent);
    setDraft((d) => ({ ...d, hotkeys: { ...d.hotkeys, [action]: hk } }));
    setCapturing(null);
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="settings-panel" onClick={(e) => e.stopPropagation()}>
        <nav className="settings-nav">
          <div className="settings-nav-title">Opzioni</div>
          {CATEGORIES.map((c) => (
            <button
              key={c.id}
              className={"settings-nav-item" + (cat === c.id ? " active" : "")}
              onClick={() => setCat(c.id)}
            >
              <Icon name={c.icon} size={15} />
              {c.label}
            </button>
          ))}
        </nav>

        <div className="settings-body">
          <div className="settings-scroll">
            {cat === "generale" && (
              <section className="settings-card">
                <Row title="Cartella note di oggi" hint="Percorso relativo al vault.">
                  <input
                    value={draft.dailyFolder}
                    placeholder="(radice)"
                    onChange={(e) => set("dailyFolder", e.target.value)}
                  />
                </Row>
                <Row title="Cartella template" hint="Dove cercare i modelli di nota.">
                  <input
                    value={draft.templateFolder}
                    placeholder="templates"
                    onChange={(e) => set("templateFolder", e.target.value)}
                  />
                </Row>
              </section>
            )}

            {cat === "crittografia" && (
              <>
                <CryptoSettings vault={vault} onChanged={onCryptoChanged} />
                <div className="settings-group-label">Blocco automatico</div>
                <section className="settings-card">
                  <Row
                    title="Blocca il vault dopo"
                    hint="Minuti di inattività dopo i quali la chiave viene azzerata e va reinserita la password. 0 disattiva. Senza, la cifratura protegge il disco spento ma non il portatile lasciato aperto."
                  >
                    <div className="slider-row">
                      <input
                        type="range"
                        min={0}
                        max={120}
                        step={5}
                        value={draft.autoLockMinutes}
                        onChange={(e) =>
                          set("autoLockMinutes", Number(e.target.value))
                        }
                      />
                      <span className="slider-value">
                        {draft.autoLockMinutes === 0
                          ? "mai"
                          : `${draft.autoLockMinutes} min`}
                      </span>
                    </div>
                  </Row>
                  <Row
                    title="Blocca quando la finestra perde il focus"
                    hint="Appena cambi app (cmd-tab), clicchi fuori o blocca lo schermo, la master key viene azzerata. Più cauto del timer: copre anche chi si allontana senza smettere di scrivere."
                  >
                    <input
                      type="checkbox"
                      checked={draft.autoLockOnBlur}
                      onChange={(e) => set("autoLockOnBlur", e.target.checked)}
                    />
                  </Row>
                </section>
              </>
            )}

            {cat === "aspetto" && (
              <>
                <section className="settings-card">
                  <Row title="Tema" hint="«Automatico» segue le impostazioni di sistema.">
                    <select
                      value={draft.theme}
                      onChange={(e) => set("theme", e.target.value as ThemeMode)}
                    >
                      <option value="dark">Scuro</option>
                      <option value="light">Chiaro</option>
                      <option value="auto">Automatico</option>
                    </select>
                  </Row>
                  <Row title="Colore accento" hint="Usato per selezioni, link e stati attivi.">
                    <div className="accent-picker">
                      {ACCENT_PRESETS.map((c) => (
                        <button
                          key={c}
                          className={"accent-dot" + (draft.accent === c ? " active" : "")}
                          style={{ background: c }}
                          title={c}
                          onClick={() => set("accent", c)}
                        />
                      ))}
                      <input
                        type="color"
                        value={draft.accent}
                        onChange={(e) => set("accent", e.target.value)}
                      />
                    </div>
                  </Row>
                </section>

                <div className="settings-group-label">Carattere</div>
                <section className="settings-card">
                  <Row title="Font interfaccia" hint="Menu, barra laterale e pannelli.">
                    <select
                      value={draft.uiFont}
                      onChange={(e) => set("uiFont", e.target.value)}
                    >
                      {FONT_CHOICES.map((f) => (
                        <option key={f} value={f}>
                          {f}
                        </option>
                      ))}
                    </select>
                  </Row>
                  <Row title="Dimensione interfaccia">
                    <div className="slider-row">
                      <input
                        type="range"
                        min={11}
                        max={20}
                        value={draft.uiFontSize}
                        onChange={(e) => set("uiFontSize", Number(e.target.value))}
                      />
                      <span className="slider-value">{draft.uiFontSize}px</span>
                    </div>
                  </Row>
                  <Row title="Font editor" hint="Il testo delle note.">
                    <select
                      value={draft.editorFont}
                      onChange={(e) => set("editorFont", e.target.value)}
                    >
                      {FONT_CHOICES.map((f) => (
                        <option key={f} value={f}>
                          {f}
                        </option>
                      ))}
                    </select>
                  </Row>
                  <Row title="Dimensione editor">
                    <div className="slider-row">
                      <input
                        type="range"
                        min={11}
                        max={24}
                        value={draft.editorFontSize}
                        onChange={(e) => set("editorFontSize", Number(e.target.value))}
                      />
                      <span className="slider-value">{draft.editorFontSize}px</span>
                    </div>
                  </Row>
                  <Row title="Interlinea">
                    <div className="slider-row">
                      <input
                        type="range"
                        min={12}
                        max={24}
                        value={Math.round(draft.lineHeight * 10)}
                        onChange={(e) =>
                          set("lineHeight", Number(e.target.value) / 10)
                        }
                      />
                      <span className="slider-value">{draft.lineHeight.toFixed(1)}</span>
                    </div>
                  </Row>
                  <div
                    className="font-preview"
                    style={{
                      fontFamily: fontStack(draft.editorFont),
                      fontSize: draft.editorFontSize,
                      lineHeight: draft.lineHeight,
                    }}
                  >
                    # Anteprima — il [[wikilink]] e il `codice` 0O1lI
                  </div>
                </section>
              </>
            )}

            {cat === "editor" && (
              <section className="settings-card">
                <Row title="Modalità predefinita" hint="Come si apre una nota.">
                  <select
                    value={draft.defaultMode}
                    onChange={(e) => set("defaultMode", e.target.value as EditorMode)}
                  >
                    <option value="live">Live</option>
                    <option value="source">Sorgente</option>
                    <option value="preview">Anteprima</option>
                  </select>
                </Row>
                <Row title="Larghezza massima" hint="Colonna di testo, in pixel.">
                  <div className="slider-row">
                    <input
                      type="range"
                      min={600}
                      max={1600}
                      step={20}
                      value={draft.maxLineWidth}
                      onChange={(e) => set("maxLineWidth", Number(e.target.value))}
                    />
                    <span className="slider-value">{draft.maxLineWidth}px</span>
                  </div>
                </Row>
                <Row title="A capo automatico" hint="Manda a capo le righe lunghe.">
                  <input
                    type="checkbox"
                    checked={draft.wrap}
                    onChange={(e) => set("wrap", e.target.checked)}
                  />
                </Row>
                <Row title="Numeri di riga">
                  <input
                    type="checkbox"
                    checked={draft.lineNumbers}
                    onChange={(e) => set("lineNumbers", e.target.checked)}
                  />
                </Row>
              </section>
            )}

            {cat === "git" && (
              <>
                <section className="settings-card">
                  <Row
                    title="Commit automatico"
                    hint="Ogni quanti minuti creare un commit. 0 = disattivato."
                  >
                    <div className="slider-row">
                      <input
                        type="range"
                        min={0}
                        max={60}
                        step={5}
                        value={draft.gitAutoCommitMinutes}
                        onChange={(e) =>
                          set("gitAutoCommitMinutes", Number(e.target.value))
                        }
                      />
                      <span className="slider-value">
                        {draft.gitAutoCommitMinutes === 0
                          ? "off"
                          : `${draft.gitAutoCommitMinutes} min`}
                      </span>
                    </div>
                  </Row>
                  <Row
                    title="Commit quando smetti di scrivere"
                    hint="Crea un commit dopo un periodo senza modifiche."
                  >
                    <input
                      type="checkbox"
                      checked={draft.gitCommitOnIdle}
                      onChange={(e) => set("gitCommitOnIdle", e.target.checked)}
                    />
                  </Row>
                  {draft.gitCommitOnIdle && (
                    <Row title="Dopo quanta inattività">
                      <div className="slider-row">
                        <input
                          type="range"
                          min={30}
                          max={600}
                          step={30}
                          value={draft.gitIdleSeconds}
                          onChange={(e) => set("gitIdleSeconds", Number(e.target.value))}
                        />
                        <span className="slider-value">{draft.gitIdleSeconds}s</span>
                      </div>
                    </Row>
                  )}
                  <Row
                    title="Messaggio automatico"
                    hint="{date} viene sostituito con data e ora."
                  >
                    <input
                      value={draft.gitCommitMessage}
                      onChange={(e) => set("gitCommitMessage", e.target.value)}
                    />
                  </Row>
                </section>

                <div className="settings-group-label">Sincronizzazione</div>
                <section className="settings-card">
                  <Row
                    title="Pull all'apertura del vault"
                    hint="Scarica le modifiche dal remote quando apri il vault."
                  >
                    <input
                      type="checkbox"
                      checked={draft.gitPullOnStartup}
                      onChange={(e) => set("gitPullOnStartup", e.target.checked)}
                    />
                  </Row>
                  <Row
                    title="Push dopo ogni commit automatico"
                    hint="Attenzione: è l'unica opzione che invia le tue note fuori da questo computer, verso il remote configurato."
                  >
                    <input
                      type="checkbox"
                      checked={draft.gitPushAfterCommit}
                      onChange={(e) => set("gitPushAfterCommit", e.target.checked)}
                    />
                  </Row>
                  <p className="hint">
                    FoxNote usa il git di sistema: autenticazione, chiavi SSH e firma GPG
                    restano gestite dalla tua configurazione, l'app non vede mai le credenziali.
                  </p>
                </section>
              </>
            )}

            {cat === "scorciatoie" && (
              <section className="settings-card">
                {(Object.keys(HOTKEY_LABELS) as (keyof Hotkeys)[]).map((action) => (
                  <Row title={HOTKEY_LABELS[action]} key={action}>
                    <button
                      className={"hotkey-btn" + (capturing === action ? " capturing" : "")}
                      onClick={() => setCapturing(action)}
                      onKeyDown={(e) => capturing === action && captureKey(action, e)}
                    >
                      {capturing === action ? "Premi i tasti…" : draft.hotkeys[action]}
                    </button>
                  </Row>
                ))}
                <p className="hint">"mod" = ⌘ su Mac, Ctrl su Windows/Linux.</p>
              </section>
            )}
          </div>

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
    </div>
  );
}
