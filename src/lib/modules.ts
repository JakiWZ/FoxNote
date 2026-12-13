// Optional parts of the app, switched on and off like Obsidian's core plugins:
// a module that is off disappears from sidebars, views, palette and settings,
// and its background work (git automation, repo scans) does not run.

export type ModuleId = "git" | "dev" | "lavoro" | "vita";

export const MODULES: { id: ModuleId; title: string; hint: string; where: string }[] = [
  {
    id: "git",
    title: "Git",
    hint: "Pannello Controllo versione, comandi Git, commit e pull automatici.",
    where: "Pannello Controllo versione nella barra di destra.",
  },
  {
    id: "dev",
    title: "Sviluppo",
    hint: "Terminale, vista Repository e riquadro Developer della dashboard.",
    where: "Pulsanti Repository e Terminale nella barra di sinistra.",
  },
  {
    id: "lavoro",
    title: "Database e bacheche",
    hint: "Viste Base (tabelle dalle proprietà) e Kanban.",
    where: "Pulsanti Base e Kanban nella barra di sinistra.",
  },
  {
    id: "vita",
    title: "Diario e abitudini",
    hint: "Riquadro Vita della dashboard, con i grafici di umore e abitudini.",
    where: "Nella Dashboard, pulsante nella barra di sinistra.",
  },
];

export const ALL_MODULES: ModuleId[] = MODULES.map((m) => m.id);

/** Starting points offered on first launch. */
export const PRESETS: { id: string; title: string; hint: string; modules: ModuleId[] }[] = [
  { id: "note", title: "Solo note", hint: "Editor, file, grafo e lavagna.", modules: [] },
  { id: "dev", title: "Programmazione", hint: "Note più Git, terminale e repository.", modules: ["git", "dev"] },
  { id: "vita", title: "Vita e lavoro", hint: "Note più Base, Kanban e grafici della vita.", modules: ["lavoro", "vita"] },
  { id: "tutto", title: "Tutto", hint: "Ogni modulo acceso.", modules: ALL_MODULES },
];

/** `null` means never chosen: everything stays on, as before modules existed. */
export function isOn(modules: ModuleId[] | null, id: ModuleId): boolean {
  return modules === null || modules.includes(id);
}

// Panel, view and command ids that belong to a module; anything else is core.
const OWNER: Record<string, ModuleId> = {
  git: "git",
  "git-panel": "git",
  "git-commit": "git",
  "git-pull": "git",
  "git-push": "git",
  terminal: "dev",
  repos: "dev",
  base: "lavoro",
  kanban: "lavoro",
};

/**
 * Parts of a module that can be switched off on their own, keyed like `OWNER`.
 * Only modules made of independent parts have them: Git and Diario stay whole.
 */
export const FEATURES: { key: string; module: ModuleId; title: string; where: string }[] = [
  { key: "terminal", module: "dev", title: "Terminale", where: "Pulsante Terminale in basso a sinistra." },
  { key: "repos", module: "dev", title: "Vista Repository", where: "Pulsante Repository a sinistra." },
  { key: "base", module: "lavoro", title: "Viste Base", where: "Pulsante Base a sinistra." },
  { key: "kanban", module: "lavoro", title: "Kanban", where: "Pulsante Kanban a sinistra." },
];

/** `off`: keys of FEATURES switched off on their own. */
export function featureOn(modules: ModuleId[] | null, key: string, off: string[] = []): boolean {
  const owner = OWNER[key];
  return !owner || (isOn(modules, owner) && !off.includes(key));
}

/** Only known ids, without repeats; anything that is not a list means "not chosen yet". */
export function parseModules(value: unknown): ModuleId[] | null {
  if (!Array.isArray(value)) return null;
  return ALL_MODULES.filter((id) => value.includes(id));
}

/** Only keys of FEATURES, without repeats; anything that is not a list means none. */
export function parseFeaturesOff(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return FEATURES.map((f) => f.key).filter((k) => value.includes(k));
}

/** Switch one module on or off; the result keeps the order of `MODULES`. */
export function toggleModule(modules: ModuleId[] | null, id: ModuleId, on: boolean): ModuleId[] {
  const current = modules ?? ALL_MODULES;
  return ALL_MODULES.filter((m) => (m === id ? on : current.includes(m)));
}

/** Switch one feature on or off; the result keeps the order of `FEATURES`. */
export function toggleFeature(off: string[], key: string, on: boolean): string[] {
  return FEATURES.map((f) => f.key).filter((k) => (k === key ? !on : off.includes(k)));
}

/** What to save so that `key` shows: its feature and, if needed, its module on. */
export function enableFeature(
  modules: ModuleId[] | null,
  off: string[],
  key: string
): { modules: ModuleId[] | null; featuresOff: string[] } {
  const owner = OWNER[key];
  if (!owner) return { modules, featuresOff: off };
  return {
    modules: isOn(modules, owner) ? modules : toggleModule(modules, owner, true),
    featuresOff: toggleFeature(off, key, true),
  };
}

/**
 * Commands of switched-off modules or features stay findable in the palette:
 * picking one turns them on (`enable` gets the command's key), then runs it.
 */
export function gateCommands<C extends { id: string; label: string; run: () => void }>(
  commands: C[],
  modules: ModuleId[] | null,
  enable: (key: string) => void,
  off: string[] = []
): C[] {
  return commands.map((c) => {
    const owner = OWNER[c.id];
    if (!owner || featureOn(modules, c.id, off)) return c;
    const need = isOn(modules, owner)
      ? FEATURES.find((f) => f.key === c.id)?.title
      : `il modulo ${MODULES.find((m) => m.id === owner)?.title}`;
    return {
      ...c,
      label: `${c.label} (attiva ${need})`,
      run: () => {
        enable(c.id);
        c.run();
      },
    };
  });
}

/** The center view as drawn: one whose module or feature is off falls back to the editor. */
export function shownView<V extends string>(
  modules: ModuleId[] | null,
  view: V,
  off: string[] = []
): V | "editor" {
  return featureOn(modules, view, off) ? view : "editor";
}

// Bar button to flash for each module; Git lives in the right bar, which has no flash.
const MODULE_FLASH: Record<ModuleId, string> = { git: "", dev: "repos", lavoro: "base", vita: "dashboard" };
const FLASH_FEATURES = ["repos", "base", "kanban"];

/**
 * What just switched on between two settings states, with the message to show.
 * A module switched on is one message (its parts are not listed again); a part
 * is reported only when its module was already on. `prevModules === null` is
 * the first pick, which is not a switch-on.
 */
export function newlyOn(
  prevModules: ModuleId[] | null,
  prevOff: string[],
  modules: ModuleId[] | null,
  off: string[]
): { key: string; message: string }[] {
  if (prevModules === null) return [];
  const result: { key: string; message: string }[] = [];
  for (const m of MODULES) {
    if (!isOn(prevModules, m.id) && isOn(modules, m.id)) {
      result.push({ key: MODULE_FLASH[m.id], message: `${m.title} acceso: ${m.where}` });
    }
  }
  for (const f of FEATURES) {
    if (isOn(prevModules, f.module) && !featureOn(prevModules, f.key, prevOff) && featureOn(modules, f.key, off)) {
      result.push({ key: FLASH_FEATURES.includes(f.key) ? f.key : "", message: `${f.title} acceso: ${f.where}` });
    }
  }
  return result;
}
