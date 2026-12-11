// Optional parts of the app, switched on and off like Obsidian's core plugins:
// a module that is off disappears from sidebars, views, palette and settings,
// and its background work (git automation, repo scans) does not run.

export type ModuleId = "git" | "dev" | "lavoro" | "vita";

export const MODULES: { id: ModuleId; title: string; hint: string }[] = [
  {
    id: "git",
    title: "Git",
    hint: "Pannello Controllo versione, comandi Git, commit e pull automatici.",
  },
  {
    id: "dev",
    title: "Sviluppo",
    hint: "Terminale, vista Repository e riquadro Developer della dashboard.",
  },
  { id: "lavoro", title: "Database e bacheche", hint: "Viste Base (tabelle dalle proprietà) e Kanban." },
  {
    id: "vita",
    title: "Diario e abitudini",
    hint: "Riquadro Vita della dashboard, con i grafici di umore e abitudini.",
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

export function featureOn(modules: ModuleId[] | null, key: string): boolean {
  const owner = OWNER[key];
  return !owner || isOn(modules, owner);
}

/** Only known ids, without repeats; anything that is not a list means "not chosen yet". */
export function parseModules(value: unknown): ModuleId[] | null {
  if (!Array.isArray(value)) return null;
  return ALL_MODULES.filter((id) => value.includes(id));
}

/** Switch one module on or off; the result keeps the order of `MODULES`. */
export function toggleModule(modules: ModuleId[] | null, id: ModuleId, on: boolean): ModuleId[] {
  const current = modules ?? ALL_MODULES;
  return ALL_MODULES.filter((m) => (m === id ? on : current.includes(m)));
}

/**
 * Commands of switched-off modules stay findable in the palette: picking one
 * turns its module on, then runs it.
 */
export function gateCommands<C extends { id: string; label: string; run: () => void }>(
  commands: C[],
  modules: ModuleId[] | null,
  enable: (id: ModuleId) => void
): C[] {
  return commands.map((c) => {
    const owner = OWNER[c.id];
    if (!owner || isOn(modules, owner)) return c;
    const title = MODULES.find((m) => m.id === owner)?.title;
    return {
      ...c,
      label: `${c.label} (attiva il modulo ${title})`,
      run: () => {
        enable(owner);
        c.run();
      },
    };
  });
}

/** The center view as drawn: one whose module is off falls back to the editor. */
export function shownView<V extends string>(modules: ModuleId[] | null, view: V): V | "editor" {
  return featureOn(modules, view) ? view : "editor";
}
