import { useEffect, useMemo, useState } from "react";
import {
  DEFAULT_SETTINGS,
  type Settings,
  type Hotkeys,
  type ThemeMode,
  type EditorMode,
  eventToHotkey,
  fontStack,
  FONT_CHOICES,
  ACCENT_PRESETS,
  parseDays,
  parseFolders,
} from "../../lib/settings";
import Icon, { type IconName } from "./Icon";
import appIcon from "../../../assets/logo/foxnote-icon.svg";
import AiModelPicker from "./AiModelPicker";
import CryptoSettings from "../crypto/CryptoSettings";
import { APP_VERSION, fetchAppVersion } from "../../lib/version";
import { hasLocalAi } from "../../lib/platform";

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
  | "ia"
  | "scorciatoie"
  | "info";


const CATEGORIES: { id: Category; label: string; icon: IconName }[] = [
  { id: "generale", label: "Generale", icon: "folder" },
  { id: "aspetto", label: "Aspetto", icon: "sun" },
  { id: "editor", label: "Editor", icon: "pen" },
  { id: "git", label: "Git", icon: "branch" },
  { id: "crittografia", label: "Crittografia", icon: "lock" },
  { id: "ia", label: "IA locale", icon: "sparkles" },
  { id: "scorciatoie", label: "Scorciatoie", icon: "command" },
  { id: "info", label: "Info", icon: "fox" },
];

/** One settings line: title + description on the left, control on the right. */
function Row({
  title,
  hint,
  stacked,
  children,
}: {
  title: string;
  hint?: string;
  /** Wide control: goes under the description instead of beside it. */
  stacked?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className={"setting-row" + (stacked ? " stacked" : "")}>
      <div className="setting-info">
        <div className="setting-title">{title}</div>
        {hint && <div className="setting-hint">{hint}</div>}
      </div>
      <div className="setting-control">{children}</div>
    </div>
  );
}

// A searchable setting: lives in a category, optionally under a labelled
// group, and knows how to render its own control. Extracting this as data is
// what lets the search box reach across every category.
type SetFn = <K extends keyof Settings>(key: K, value: Settings[K]) => void;
interface SettingDef {
  cat: Category;
  group?: string;
  title: string;
  hint?: string;
  stacked?: boolean;
  render: (draft: Settings, set: SetFn) => React.ReactNode;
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
      // ---- generale ----
      {
        cat: "generale",
        title: "Cartella note di oggi",
        hint: "Percorso relativo al vault.",
        render: (d, set) => (
          <input
            value={d.dailyFolder}
            placeholder="(radice)"
            onChange={(e) => set("dailyFolder", e.target.value)}
          />
        ),
      },
      {
        cat: "generale",
        title: "Cartella template",
        hint: "Dove cercare i modelli di nota.",
        render: (d, set) => (
          <input
            value={d.templateFolder}
            placeholder="templates"
            onChange={(e) => set("templateFolder", e.target.value)}
          />
        ),
      },
      {
        cat: "generale",
        title: "Cartelle dei repository",
        hint: "Oltre a ~/Progetti, ~/Developer, ~/Code… Una cartella per riga, ~/ va bene.",
        render: (d, set) => (
          <textarea
            // Saved on blur: parsing while typing would eat the new empty line.
            defaultValue={d.repoFolders.join("\n")}
            placeholder="~/Lavoro/repo"
            rows={3}
            onBlur={(e) => set("repoFolders", parseFolders(e.target.value))}
          />
        ),
      },
      {
        cat: "generale",
        title: "Grafici del riquadro Vita",
        hint: "Proprietà del frontmatter da disegnare come torta, una per riga (es. umore, abitudini).",
        render: (d, set) => (
          <textarea
            defaultValue={d.lifeProps.join("\n")}
            placeholder="umore"
            rows={3}
            onBlur={(e) => set("lifeProps", parseFolders(e.target.value))}
          />
        ),
      },
      {
        cat: "generale",
        title: "Periodo dei grafici (giorni)",
        hint: "Contano le note modificate negli ultimi N giorni (da 1 a 3650).",
        render: (d, set) => (
          <input
            type="number"
            min={1}
            max={3650}
            defaultValue={d.lifeDays}
            onBlur={(e) => {
              const days = parseDays(e.target.value);
              e.target.value = String(days);
              set("lifeDays", days);
            }}
          />
        ),
      },
      // ---- aspetto ----
      {
        cat: "aspetto",
        title: "Tema",
        hint: "«Automatico» segue le impostazioni di sistema.",
        render: (d, set) => (
          <select
            value={d.theme}
            onChange={(e) => set("theme", e.target.value as ThemeMode)}
          >
            <option value="dark">Scuro</option>
            <option value="light">Chiaro</option>
            <option value="auto">Automatico</option>
          </select>
        ),
      },
      {
        cat: "aspetto",
        title: "Colore accento",
        hint: "Usato per selezioni, link e stati attivi.",
        render: (d, set) => (
          <div className="accent-picker">
            {ACCENT_PRESETS.map((c) => (
              <button
                key={c}
                className={"accent-dot" + (d.accent === c ? " active" : "")}
                style={{ background: c }}
                title={c}
                onClick={() => set("accent", c)}
              />
            ))}
            <input
              type="color"
              value={d.accent}
              onChange={(e) => set("accent", e.target.value)}
            />
          </div>
        ),
      },
      {
        cat: "aspetto",
        group: "Carattere",
        title: "Font interfaccia",
        hint: "Menu, barra laterale e pannelli.",
        render: (d, set) => (
          <select value={d.uiFont} onChange={(e) => set("uiFont", e.target.value)}>
            {FONT_CHOICES.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
        ),
      },
      {
        cat: "aspetto",
        group: "Carattere",
        title: "Dimensione interfaccia",
        render: (d, set) => (
          <div className="slider-row">
            <input
              type="range"
              min={11}
              max={20}
              value={d.uiFontSize}
              onChange={(e) => set("uiFontSize", Number(e.target.value))}
            />
            <span className="slider-value">{d.uiFontSize}px</span>
          </div>
        ),
      },
      {
        cat: "aspetto",
        group: "Carattere",
        title: "Font editor",
        hint: "Il testo delle note.",
        render: (d, set) => (
          <select value={d.editorFont} onChange={(e) => set("editorFont", e.target.value)}>
            {FONT_CHOICES.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
        ),
      },
      {
        cat: "aspetto",
        group: "Carattere",
        title: "Dimensione editor",
        render: (d, set) => (
          <div className="slider-row">
            <input
              type="range"
              min={11}
              max={24}
              value={d.editorFontSize}
              onChange={(e) => set("editorFontSize", Number(e.target.value))}
            />
            <span className="slider-value">{d.editorFontSize}px</span>
          </div>
        ),
      },
      {
        cat: "aspetto",
        group: "Carattere",
        title: "Interlinea",
        render: (d, set) => (
          <div className="slider-row">
            <input
              type="range"
              min={12}
              max={24}
              value={Math.round(d.lineHeight * 10)}
              onChange={(e) => set("lineHeight", Number(e.target.value) / 10)}
            />
            <span className="slider-value">{d.lineHeight.toFixed(1)}</span>
          </div>
        ),
      },
      // ---- editor ----
      {
        cat: "editor",
        title: "Modalità predefinita",
        hint: "Come si apre una nota.",
        render: (d, set) => (
          <select
            value={d.defaultMode}
            onChange={(e) => set("defaultMode", e.target.value as EditorMode)}
          >
            <option value="live">Live</option>
            <option value="source">Sorgente</option>
            <option value="preview">Anteprima</option>
          </select>
        ),
      },
      {
        cat: "editor",
        title: "Larghezza massima",
        hint: "Colonna di testo, in pixel.",
        render: (d, set) => (
          <div className="slider-row">
            <input
              type="range"
              min={600}
              max={1600}
              step={20}
              value={d.maxLineWidth}
              onChange={(e) => set("maxLineWidth", Number(e.target.value))}
            />
            <span className="slider-value">{d.maxLineWidth}px</span>
          </div>
        ),
      },
      {
        cat: "editor",
        title: "A capo automatico",
        hint: "Manda a capo le righe lunghe.",
        render: (d, set) => (
          <input
            type="checkbox"
            checked={d.wrap}
            onChange={(e) => set("wrap", e.target.checked)}
          />
        ),
      },
      {
        cat: "editor",
        title: "Numeri di riga",
        render: (d, set) => (
          <input
            type="checkbox"
            checked={d.lineNumbers}
            onChange={(e) => set("lineNumbers", e.target.checked)}
          />
        ),
      },
      // ---- git ----
      {
        cat: "git",
        title: "Commit automatico",
        hint: "Ogni quanti minuti creare un commit. 0 = disattivato.",
        render: (d, set) => (
          <div className="slider-row">
            <input
              type="range"
              min={0}
              max={60}
              step={5}
              value={d.gitAutoCommitMinutes}
              onChange={(e) => set("gitAutoCommitMinutes", Number(e.target.value))}
            />
            <span className="slider-value">
              {d.gitAutoCommitMinutes === 0 ? "off" : `${d.gitAutoCommitMinutes} min`}
            </span>
          </div>
        ),
      },
      {
        cat: "git",
        title: "Commit quando smetti di scrivere",
        hint: "Crea un commit dopo un periodo senza modifiche.",
        render: (d, set) => (
          <input
            type="checkbox"
            checked={d.gitCommitOnIdle}
            onChange={(e) => set("gitCommitOnIdle", e.target.checked)}
          />
        ),
      },
      {
        cat: "git",
        title: "Dopo quanta inattività",
        render: (d, set) => (
          <div className="slider-row">
            <input
              type="range"
              min={30}
              max={600}
              step={30}
              value={d.gitIdleSeconds}
              onChange={(e) => set("gitIdleSeconds", Number(e.target.value))}
            />
            <span className="slider-value">{d.gitIdleSeconds}s</span>
          </div>
        ),
      },
      {
        cat: "git",
        title: "Messaggio automatico",
        hint: "{date} viene sostituito con data e ora.",
        render: (d, set) => (
          <input
            value={d.gitCommitMessage}
            onChange={(e) => set("gitCommitMessage", e.target.value)}
          />
        ),
      },
      {
        cat: "git",
        group: "Sincronizzazione",
        title: "Pull all'apertura del vault",
        hint: "Scarica le modifiche dal remote quando apri il vault.",
        render: (d, set) => (
          <input
            type="checkbox"
            checked={d.gitPullOnStartup}
            onChange={(e) => set("gitPullOnStartup", e.target.checked)}
          />
        ),
      },
      {
        cat: "git",
        group: "Sincronizzazione",
        title: "Push dopo ogni commit automatico",
        hint:
          "Attenzione: è l'unica opzione che invia le tue note fuori da questo computer, verso il remote configurato.",
        render: (d, set) => (
          <input
            type="checkbox"
            checked={d.gitPushAfterCommit}
            onChange={(e) => set("gitPushAfterCommit", e.target.checked)}
          />
        ),
      },
      // ---- crittografia (solo le due righe "semplici"; CryptoSettings è a parte) ----
      {
        cat: "crittografia",
        group: "Blocco automatico",
        title: "Blocca il vault dopo",
        hint:
          "Minuti di inattività dopo i quali la chiave viene azzerata e va reinserita la password. 0 disattiva. Senza, la cifratura protegge il disco spento ma non il portatile lasciato aperto.",
        render: (d, set) => (
          <div className="slider-row">
            <input
              type="range"
              min={0}
              max={120}
              step={5}
              value={d.autoLockMinutes}
              onChange={(e) => set("autoLockMinutes", Number(e.target.value))}
            />
            <span className="slider-value">
              {d.autoLockMinutes === 0 ? "mai" : `${d.autoLockMinutes} min`}
            </span>
          </div>
        ),
      },
      {
        cat: "crittografia",
        group: "Blocco automatico",
        title: "Blocca quando la finestra perde il focus",
        hint:
          "Appena cambi app (cmd-tab), clicchi fuori o blocchi lo schermo, la master key viene azzerata. Più cauto del timer: copre anche chi si allontana senza smettere di scrivere.",
        render: (d, set) => (
          <input
            type="checkbox"
            checked={d.autoLockOnBlur}
            onChange={(e) => set("autoLockOnBlur", e.target.checked)}
          />
        ),
      },
      // ---- ia ----
      {
        cat: "ia",
        title: "Usa l'IA locale",
        hint: "Comandi IA con un modello sul tuo Mac: le note non escono dal computer.",
        render: (d, set) => (
          <input
            type="checkbox"
            checked={d.aiEnabled}
            onChange={(e) => set("aiEnabled", e.target.checked)}
          />
        ),
      },
      {
        cat: "ia",
        title: "Mostra la volpe dell'IA",
        hint: "La volpe in un angolo apre la chat sulla nota aperta.",
        render: (d, set) => (
          <input
            type="checkbox"
            aria-label="Mostra la volpe dell'IA"
            checked={d.aiShowFox}
            onChange={(e) => set("aiShowFox", e.target.checked)}
          />
        ),
      },
      {
        cat: "ia",
        title: "Modello della volpe",
        hint: "Per chat, comandi sul testo e «Prova». Rapido risponde meglio, Leggero usa meno RAM.",
        render: (d, set) => (
          <select
            aria-label="Modello della volpe"
            value={d.aiChatModel}
            onChange={(e) => set("aiChatModel", e.target.value as Settings["aiChatModel"])}
          >
            <option value="fast">Rapido</option>
            <option value="light">Leggero</option>
          </select>
        ),
      },
      {
        cat: "ia",
        title: "Modelli",
        stacked: true,
        hint: "Il modello della volpe fa chat e comandi sul testo, Agente fa le azioni. Serve la connessione solo per il download.",
        render: (d) => <AiModelPicker idleMinutes={d.aiIdleMinutes} chatModel={d.aiChatModel} />,
      },
      {
        cat: "ia",
        group: "Memoria",
        title: "Libera la memoria dopo",
        hint: "Minuti senza richieste dopo i quali il motore scarica il modello.",
        render: (d, set) => (
          <div className="slider-row">
            <input
              type="range"
              min={1}
              max={60}
              value={d.aiIdleMinutes}
              onChange={(e) => set("aiIdleMinutes", Number(e.target.value))}
            />
            <span className="slider-value">{d.aiIdleMinutes} min</span>
          </div>
        ),
      },
      {
        cat: "ia",
        group: "Memoria",
        title: "In secondo piano, libera dopo",
        hint:
          "Secondi fuori da FoxNote (cmd-tab) prima di scaricare il modello. Ridurre a icona o nascondere l'app lo scarica subito.",
        render: (d, set) => (
          <div className="slider-row">
            <input
              type="range"
              min={0}
              max={600}
              step={15}
              value={d.aiBackgroundSeconds}
              onChange={(e) => set("aiBackgroundSeconds", Number(e.target.value))}
            />
            <span className="slider-value">
              {d.aiBackgroundSeconds === 0 ? "subito" : `${d.aiBackgroundSeconds}s`}
            </span>
          </div>
        ),
      },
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

  const q = query.trim().toLowerCase();
  const searching = q.length > 0;
  const hits = searching
    ? allSettings.filter(
        (s) =>
          (s.cat !== "ia" || hasLocalAi()) &&
          (s.title.toLowerCase().includes(q) ||
          (s.hint?.toLowerCase().includes(q) ?? false) ||
          s.cat.toLowerCase().includes(q))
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
          {CATEGORIES.filter((c) => c.id !== "ia" || hasLocalAi()).map((c) => (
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
              <InfoSection />
            ) : cat === "crittografia" ? (
              <>
                <CryptoSettings vault={vault} onChanged={onCryptoChanged} />
                <div className="settings-group-label">Blocco automatico</div>
                {renderSlice(
                  allSettings.filter((s) => s.cat === "crittografia")
                )}
              </>
            ) : cat === "aspetto" ? (
              <>
                {renderSlice(
                  allSettings.filter((s) => s.cat === "aspetto" && !s.group)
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
                  allSettings.filter((s) => s.cat === "aspetto" && s.group)
                )}
              </>
            ) : cat === "git" ? (
              <>
                {renderSlice(
                  allSettings.filter((s) => s.cat === "git" && !s.group)
                )}
                {renderSlice(
                  allSettings.filter((s) => s.cat === "git" && s.group)
                )}
                <p className="hint">
                  FoxNote usa il git di sistema: autenticazione, chiavi SSH e
                  firma GPG restano gestite dalla tua configurazione, l'app non
                  vede mai le credenziali.
                </p>
              </>
            ) : (
              renderSlice(allSettings.filter((s) => s.cat === cat))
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

const REPO_URL = "https://github.com/JakiWZ/FoxNote";

/** The "Info" category: app identity, version, repo link, update check. */
function InfoSection() {
  const [version, setVersion] = useState(APP_VERSION);
  const [checkState, setCheckState] = useState<
    | { kind: "idle" }
    | { kind: "checking" }
    | { kind: "up-to-date" }
    | { kind: "available"; version: string }
    | { kind: "error"; msg: string }
  >({ kind: "idle" });

  useEffect(() => {
    let cancelled = false;
    fetchAppVersion().then((v) => {
      if (!cancelled && v) setVersion(v);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const doCheck = async () => {
    setCheckState({ kind: "checking" });
    if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) {
      setCheckState({
        kind: "error",
        msg: "Disponibile solo nell'app installata (non in anteprima browser).",
      });
      return;
    }
    try {
      const { check } = await import("@tauri-apps/plugin-updater");
      const update = await check();
      if (update) {
        setCheckState({ kind: "available", version: update.version });
        window.dispatchEvent(
          new CustomEvent("foxnote:update-available", {
            detail: {
              version: update.version,
              currentVersion: update.currentVersion,
              body: update.body,
            },
          })
        );
      } else {
        setCheckState({ kind: "up-to-date" });
      }
    } catch (e) {
      setCheckState({ kind: "error", msg: String(e) });
    }
  };

  const openRepo = async () => {
    try {
      const { openUrl } = await import("@tauri-apps/plugin-opener");
      await openUrl(REPO_URL);
    } catch {
      window.open(REPO_URL, "_blank");
    }
  };

  return (
    <div className="settings-info">
      <div className="settings-info-brand">
        <img src={appIcon} width={64} height={64} alt="" />
        <div>
          <div className="settings-info-name">FoxNote</div>
          <div className="settings-info-version">v{version}</div>
        </div>
      </div>

      <section className="settings-card">
        <Row title="Versione" hint="Numero di release dell'app installata.">
          <code className="settings-info-code">v{version}</code>
        </Row>
        <Row
          title="Codice sorgente"
          hint="Il progetto è open source. Segnala bug o proponi funzionalità su GitHub."
        >
          <button className="btn-secondary" onClick={openRepo}>
            <Icon name="branch" size={13} /> Apri repo
          </button>
        </Row>
        <Row
          title="Aggiornamenti"
          hint="Verifica se è disponibile una versione più recente."
        >
          <button
            className="btn-secondary"
            onClick={doCheck}
            disabled={checkState.kind === "checking"}
          >
            {checkState.kind === "checking" ? "Controllo…" : "Controlla ora"}
          </button>
        </Row>
      </section>

      {checkState.kind === "available" && (
        <p className="hint" style={{ color: "var(--accent)" }}>
          Aggiornamento disponibile: v{checkState.version}. Riavvia l'app per
          applicarlo.
        </p>
      )}
      {checkState.kind === "up-to-date" && (
        <p className="hint">FoxNote è aggiornato.</p>
      )}
      {checkState.kind === "error" && (
        <p className="hint" style={{ color: "var(--danger)" }}>
          Controllo non riuscito: {checkState.msg}
        </p>
      )}

      <section className="settings-card">
        <Row title="Licenza" hint="Rilasciato sotto licenza MIT.">
          <span className="settings-info-code">MIT © 2026 FoxNote</span>
        </Row>
      </section>
    </div>
  );
}
