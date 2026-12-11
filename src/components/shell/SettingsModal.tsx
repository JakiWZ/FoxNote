import { useMemo, useState } from "react";
import {
  DEFAULT_SETTINGS,
  type Settings,
  type Hotkeys,
  eventToHotkey,
  fontStack,
} from "../../lib/settings";
import Icon from "./Icon";
import CryptoSettings from "../crypto/CryptoSettings";
import SettingsInfo from "./SettingsInfo";
import { isOn } from "../../lib/modules";
import {
  CATEGORIES,
  Row,
  SETTING_DEFS,
  type Category,
  type SetFn,
  type SettingDef,
} from "./settingDefs";
import { hasLocalAi } from "../../lib/platform";

interface Props {
  settings: Settings;
  onSave: (s: Settings) => void;
  onClose: () => void;
  /** Serve alla sezione Crittografia, che lavora sul vault aperto. */
  vault?: string | null;
  onCryptoChanged?: () => void;
  onBeforeLock?: () => Promise<void>;
}

const HOTKEY_LABELS: Record<keyof Hotkeys, string> = {
  palette: "Apri nota (palette)",
  save: "Salva nota",
  terminal: "Mostra/nascondi terminale",
  daily: "Nota di oggi",
  settings: "Apri impostazioni",
};

export default function SettingsModal({
  settings,
  onSave,
  onClose,
  vault = null,
  onCryptoChanged,
  onBeforeLock,
}: Props) {
  const [draft, setDraft] = useState<Settings>(settings);
  const [capturing, setCapturing] = useState<keyof Hotkeys | null>(null);
  const [cat, setCat] = useState<Category>("generale");
  const [query, setQuery] = useState("");
  const set: SetFn = (key, value) =>
    setDraft((d) => ({ ...d, [key]: value }));

  const captureKey = (action: keyof Hotkeys, e: React.KeyboardEvent) => {
    e.preventDefault();
    if (["Control", "Meta", "Alt", "Shift"].includes(e.key)) return;
    const hk = eventToHotkey(e.nativeEvent);
    setDraft((d) => ({ ...d, hotkeys: { ...d.hotkeys, [action]: hk } }));
    setCapturing(null);
  };

  // The full flat list of searchable settings, defined here (inside the
  // component) because the hotkey rows need access to `capturing`.
  const allSettings: SettingDef[] = useMemo(
    () => [
      ...SETTING_DEFS,
      // ---- scorciatoie ----
      ...(Object.keys(HOTKEY_LABELS) as (keyof Hotkeys)[]).map<SettingDef>(
        (action) => ({
          cat: "scorciatoie",
          title: HOTKEY_LABELS[action],
          render: (d) => (
            <button
              className={"hotkey-btn" + (capturing === action ? " capturing" : "")}
              onClick={() => setCapturing(action)}
              onKeyDown={(e) => capturing === action && captureKey(action, e)}
            >
              {capturing === action ? "Premi i tasti…" : d.hotkeys[action]}
            </button>
          ),
        })
      ),
    ],
    [capturing]
  );

  // Categories and settings of switched-off modules leave as soon as the box is unticked.
  const catOn = (id: Category) => {
    if (id === "ia" && !hasLocalAi()) return false;
    const m = CATEGORIES.find((c) => c.id === id)?.module;
    return !m || isOn(draft.modules, m);
  };
  const shownDefs = allSettings.filter(
    (s) => catOn(s.cat) && (!s.module || isOn(draft.modules, s.module))
  );

  const q = query.trim().toLowerCase();
  const searching = q.length > 0;
  const hits = searching
    ? shownDefs.filter(
        (s) =>
          s.title.toLowerCase().includes(q) ||
          (s.hint?.toLowerCase().includes(q) ?? false) ||
          s.cat.toLowerCase().includes(q)
      )
    : [];

  // Render a slice of settings as cards, preserving group labels.
  const renderSlice = (defs: SettingDef[]) => {
    const byGroup = new Map<string, SettingDef[]>();
    for (const d of defs) {
      const g = d.group ?? "";
      if (!byGroup.has(g)) byGroup.set(g, []);
      byGroup.get(g)!.push(d);
    }
    const out: React.ReactNode[] = [];
    let first = true;
    for (const [group, items] of byGroup) {
      if (group) {
        out.push(
          <div className="settings-group-label" key={"g-" + group}>
            {group}
          </div>
        );
      }
      out.push(
        <section
          className={"settings-card" + (first && !group ? " first" : "")}
          key={group || "card"}
        >
          {items.map((d) => (
            <Row title={d.title} hint={d.hint} stacked={d.stacked} key={d.title}>
              {d.render(draft, set)}
            </Row>
          ))}
        </section>
      );
      first = false;
    }
    return out;
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="settings-panel" onClick={(e) => e.stopPropagation()}>
        <nav className="settings-nav">
          <div className="settings-nav-title">Opzioni</div>
          {CATEGORIES.filter((c) => catOn(c.id)).map((c) => (
            <button
              key={c.id}
              className={
                "settings-nav-item" +
                (cat === c.id && !searching ? " active" : "")
              }
              onClick={() => {
                setCat(c.id);
                setQuery("");
              }}
            >
              <Icon name={c.icon} size={15} />
              {c.label}
            </button>
          ))}
        </nav>

        <div className="settings-body">
          {/* Sticky header with the category title and a global search box. */}
          <div className="settings-header">
            <div className="settings-header-title">
              {CATEGORIES.find((c) => c.id === cat)?.label}
            </div>
            <input
              className="settings-search"
              type="search"
              placeholder="Cerca impostazione…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") setQuery("");
              }}
            />
          </div>

          <div className="settings-scroll">
            {searching ? (
              hits.length === 0 ? (
                <p className="hint">Nessuna corrispondenza per «{query}».</p>
              ) : (
                <>
                  <div className="settings-group-label">
                    {hits.length} risultat{hits.length === 1 ? "o" : "i"}
                  </div>
                  {renderSlice(hits)}
                </>
              )
            ) : cat === "info" ? (
              <SettingsInfo />
            ) : cat === "crittografia" ? (
              <>
                <CryptoSettings vault={vault} onChanged={onCryptoChanged} onBeforeLock={onBeforeLock} />
                {renderSlice(
                  shownDefs.filter((s) => s.cat === "crittografia")
                )}
              </>
            ) : cat === "aspetto" ? (
              <>
                {renderSlice(
                  shownDefs.filter((s) => s.cat === "aspetto" && !s.group)
                )}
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
                {renderSlice(
                  shownDefs.filter((s) => s.cat === "aspetto" && s.group)
                )}
              </>
            ) : cat === "moduli" ? (
              <>
                {renderSlice(shownDefs.filter((s) => s.cat === "moduli"))}
                <p className="hint">
                  Un modulo spento sparisce da barre, viste, palette e
                  impostazioni, e non lavora in sottofondo. Note e file non
                  vengono toccati: riaccendilo e torna tutto com'era.
                </p>
              </>
            ) : cat === "git" ? (
              <>
                {renderSlice(
                  shownDefs.filter((s) => s.cat === "git" && !s.group)
                )}
                {renderSlice(
                  shownDefs.filter((s) => s.cat === "git" && s.group)
                )}
                <p className="hint">
                  FoxNote usa il git di sistema: autenticazione, chiavi SSH e
                  firma GPG restano gestite dalla tua configurazione, l'app non
                  vede mai le credenziali.
                </p>
              </>
            ) : (
              renderSlice(shownDefs.filter((s) => s.cat === cat))
            )}
          </div>

          <div className="settings-actions">
            <button
              className="btn-secondary settings-reset"
              title="Ripristina tutti i valori predefiniti"
              onClick={() => setDraft(DEFAULT_SETTINGS)}
            >
              Ripristina predefiniti
            </button>
            <span className="spacer" style={{ flex: 1 }} />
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
