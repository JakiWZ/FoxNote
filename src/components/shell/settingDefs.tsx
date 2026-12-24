import {
  type Settings,
  type ThemeMode,
  type EditorMode,
  FONT_CHOICES,
  ACCENT_PRESETS,
  parseDays,
  parseFolders,
} from "../../lib/settings";
import { type IconName } from "./Icon";
import AiModelPicker from "./AiModelPicker";
import { FEATURES, MODULES, isOn, toggleFeature, toggleModule, type ModuleId } from "../../lib/modules";

export type Category =
  | "generale"
  | "moduli"
  | "aspetto"
  | "editor"
  | "git"
  | "crittografia"
  | "ia"
  | "scorciatoie"
  | "info";

export const CATEGORIES: { id: Category; label: string; icon: IconName; module?: ModuleId }[] = [
  { id: "generale", label: "Generale", icon: "folder" },
  { id: "ia", label: "IA locale", icon: "sparkles" },
  { id: "moduli", label: "Moduli", icon: "sparkles" },
  { id: "aspetto", label: "Aspetto", icon: "sun" },
  { id: "editor", label: "Editor", icon: "pen" },
  { id: "git", label: "Git", icon: "branch", module: "git" },
  { id: "crittografia", label: "Crittografia", icon: "lock" },
  { id: "scorciatoie", label: "Scorciatoie", icon: "command" },
  { id: "info", label: "Info", icon: "fox" },
];

/** One settings line: title + description on the left, control on the right. */
export function Row({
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
export type SetFn = <K extends keyof Settings>(key: K, value: Settings[K]) => void;
export interface SettingDef {
  cat: Category;
  group?: string;
  title: string;
  hint?: string;
  stacked?: boolean;
  /** Shown only while this module is on. */
  module?: ModuleId;
  render: (draft: Settings, set: SetFn) => React.ReactNode;
}

/** Every setting but the shortcuts, whose rows need the panel's capture state. */
export const SETTING_DEFS: SettingDef[] = [
  // ---- moduli ----
  // Each module, then its own parts: always shown, so they can be chosen before the module is on.
  ...MODULES.flatMap<SettingDef>((m) => [
    {
      cat: "moduli",
      title: m.title,
      hint: `${m.hint} ${m.where}`,
      render: (d, set) => (
        <input
          type="checkbox"
          aria-label={m.title}
          checked={isOn(d.modules, m.id)}
          onChange={(e) => set("modules", toggleModule(d.modules, m.id, e.target.checked))}
        />
      ),
    },
    ...FEATURES.filter((f) => f.module === m.id).map<SettingDef>((f) => ({
      cat: "moduli",
      title: `${m.title} › ${f.title}`,
      hint: f.where,
      render: (d, set) => (
        <input
          type="checkbox"
          aria-label={f.title}
          checked={!d.featuresOff.includes(f.key)}
          onChange={(e) => set("featuresOff", toggleFeature(d.featuresOff, f.key, e.target.checked))}
        />
      ),
    })),
  ]),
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
    module: "dev",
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
    module: "vita",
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
    module: "vita",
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
    title: "Nomi sotto le icone",
    hint: "Mostra il nome sotto ogni pulsante della barra. Si cambia anche col tasto destro sulla barra.",
    render: (d, set) => (
      <input
        type="checkbox"
        aria-label="Nomi sotto le icone"
        checked={d.barLabels}
        onChange={(e) => set("barLabels", e.target.checked)}
      />
    ),
  },
  {
    cat: "aspetto",
    title: "Barra strumenti nelle note",
    hint: "Spegnila per vedere solo il testo.",
    render: (d, set) => (
      <input
        type="checkbox"
        aria-label="Barra strumenti nelle note"
        checked={d.paneToolbar}
        onChange={(e) => set("paneToolbar", e.target.checked)}
      />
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
  {
    cat: "editor",
    title: "Risparmio memoria",
    hint: "Video, Gist e altri contenuti incorporati si caricano solo quando premi Carica.",
    render: (d, set) => (
      <input
        type="checkbox"
        checked={d.memorySaver}
        onChange={(e) => set("memorySaver", e.target.checked)}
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
    hint: "Comandi IA con un modello sul tuo computer: le note non escono dal computer.",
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
];
