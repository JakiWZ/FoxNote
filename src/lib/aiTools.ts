// What the fox can do in FoxNote. The model only proposes calls: every argument
// is checked here, and anything that changes notes or settings waits for the
// user (risk "confirm"). Vault paths are checked again by the Rust commands.
import {
  createFile,
  deletePath,
  movePath,
  readFile,
  renameNote,
  searchVault,
  writeFile,
  type ToolCall,
} from "./api";
import type { EditorMode, Settings, ThemeMode } from "./settings";
import { FEATURES, MODULES, enableFeature, isOn, toggleFeature, toggleModule, type ModuleId } from "./modules";

export interface ToolDeps {
  vault: string;
  settings: Settings;
  setSettings: (patch: Partial<Settings>) => void;
  /** The palette commands, as the user sees them. */
  commands: { id: string; label: string; run: () => void }[];
  openFile: (path: string) => void | Promise<void>;
  refreshTree: () => void | Promise<void>;
  /** Moves open tabs from one path to another; `null` closes them. */
  followPath: (from: string, to: string | null) => void;
  /** Writes the edited notes at or under `path`; how many stay unsaved. */
  saveUnder: (path: string) => Promise<number>;
}

export interface ToolOutcome {
  /** Told back to the model. */
  result: string;
  undo?: () => Promise<void>;
}

export type PreparedCall =
  | { ok: true; risk: "safe" | "confirm"; summary: string; run: () => Promise<ToolOutcome> }
  | { ok: false; error: string };

type Args = Record<string, unknown>;
interface Prepared {
  risk: "safe" | "confirm";
  summary: string;
  run: () => Promise<ToolOutcome>;
}
interface Tool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  prepare: (args: Args, deps: ToolDeps) => Prepared;
}

// Commands that open something or flip a view; the rest need input in a dialog
// or leave the app, so the fox does not get them.
const SAFE_COMMANDS = [
  "daily", "graph", "base", "dashboard", "repos", "kanban", "calendar",
  "terminal", "theme", "memory-saver", "save", "trash", "settings", "git-panel",
];
const CONFIRM_COMMANDS = ["git-commit", "git-pull", "git-push"];

const THEMES: Record<ThemeMode, string> = { dark: "scuro", light: "chiaro", auto: "automatico" };
const MODES: EditorMode[] = ["live", "source", "preview"];

// Settings the fox may change; encryption and git sync are left out on purpose.
const SETTING_RULES: Partial<Record<keyof Settings, (v: unknown) => boolean>> = {
  accent: (v) => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v),
  uiFontSize: (v) => isNum(v, 11, 20),
  editorFontSize: (v) => isNum(v, 11, 24),
  lineHeight: (v) => isNum(v, 1.2, 2.4),
  maxLineWidth: (v) => isNum(v, 600, 1600),
  wrap: (v) => typeof v === "boolean",
  lineNumbers: (v) => typeof v === "boolean",
  memorySaver: (v) => typeof v === "boolean",
  defaultMode: (v) => MODES.includes(v as EditorMode),
};

const READ_LIMIT = 12_000;

function isNum(v: unknown, min: number, max: number): v is number {
  return typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
}

class BadArgs extends Error {}

function text(args: Args, key: string): string {
  const v = args[key];
  if (typeof v !== "string") throw new BadArgs(`«${key}» deve essere un testo.`);
  return v;
}

/** A vault-relative path: no way out of the vault, no absolute or Windows paths. */
function vaultPath(args: Args, key: string): string {
  const p = text(args, key).trim();
  const parts = p.split("/");
  if (
    !p ||
    p.startsWith("/") ||
    /[\\\0]|^[a-z]:/i.test(p) ||
    parts.some((s) => s === ".." || s === "." || s === "")
  ) {
    throw new BadArgs(`Percorso non valido: «${p}». Usa un percorso dentro il vault, come «Cartella/Nota.md».`);
  }
  return p;
}

const notePath = (args: Args, key = "path") => {
  const p = vaultPath(args, key);
  return p.endsWith(".md") ? p : `${p}.md`;
};

const dirOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
// The vault commands take paths under the vault root; the model sees relative ones.
const abs = (deps: ToolDeps, rel: string) => (rel ? `${deps.vault}/${rel}` : deps.vault);
const rel = (deps: ToolDeps, p: string) => (p.startsWith(`${deps.vault}/`) ? p.slice(deps.vault.length + 1) : p);

const str = (description: string) => ({ type: "string", description });
const obj = (properties: Record<string, unknown>) => ({
  type: "object",
  properties,
  required: Object.keys(properties),
});

export const TOOLS: Tool[] = [
  {
    name: "set_theme",
    description: "Cambia il tema di FoxNote: chiaro, scuro o automatico.",
    parameters: obj({ theme: { type: "string", enum: Object.keys(THEMES) } }),
    prepare: (args, deps) => {
      const theme = text(args, "theme") as ThemeMode;
      if (!(theme in THEMES)) throw new BadArgs("Tema sconosciuto: usa dark, light o auto.");
      return {
        risk: "safe",
        summary: `Tema ${THEMES[theme]}`,
        run: async () => {
          const before = deps.settings.theme;
          deps.setSettings({ theme });
          return {
            result: `Tema impostato su ${THEMES[theme]}.`,
            undo: async () => deps.setSettings({ theme: before }),
          };
        },
      };
    },
  },
  {
    name: "run_command",
    description:
      "Esegue un comando di FoxNote per aprire o mostrare qualcosa: viste (graph, dashboard, base, kanban, repos, calendar), la nota di oggi (daily), il terminale, il cestino, le impostazioni, il pannello git; oppure commit, pull, push git. Non serve ad accendere o spegnere moduli né a cambiare impostazioni.",
    parameters: obj({ id: { type: "string", enum: [...SAFE_COMMANDS, ...CONFIRM_COMMANDS] } }),
    prepare: (args, deps) => {
      const id = text(args, "id");
      const cmd = deps.commands.find((c) => c.id === id);
      const confirm = CONFIRM_COMMANDS.includes(id);
      if (!cmd || (!confirm && !SAFE_COMMANDS.includes(id))) {
        throw new BadArgs(`Comando non disponibile: «${id}».`);
      }
      return {
        risk: confirm ? "confirm" : "safe",
        summary: cmd.label,
        run: async () => {
          cmd.run();
          return { result: `Eseguito: ${cmd.label}.` };
        },
      };
    },
  },
  {
    name: "set_module",
    description: `Accende o spegne un modulo di FoxNote, o una sola sua parte. Moduli: ${MODULES.map((m) => `${m.id} = ${m.title}`).join(", ")}. Parti: ${FEATURES.map((f) => `${f.key} = ${f.title}`).join(", ")}.`,
    parameters: obj({
      target: { type: "string", enum: [...MODULES.map((m) => m.id), ...FEATURES.map((f) => f.key)] },
      on: { type: "boolean", description: "true per accendere, false per spegnere." },
    }),
    prepare: (args, deps) => {
      const target = text(args, "target");
      if (typeof args.on !== "boolean") throw new BadArgs("«on» deve essere true o false.");
      const on = args.on;
      const mod = MODULES.find((m) => m.id === target);
      const part = FEATURES.find((f) => f.key === target);
      if (!mod && !part) throw new BadArgs(`Modulo sconosciuto: «${target}».`);
      const verb = on ? "Accendi" : "Spegni";
      return {
        risk: "confirm",
        summary: mod ? `${verb} il modulo ${mod.title}` : `${verb} ${part!.title}`,
        run: async () => {
          // Read at run time: the user may change modules while the card waits.
          const owner = mod ? (mod.id as ModuleId) : part!.module;
          const { modules, featuresOff } = deps.settings;
          const ownerWasOn = isOn(modules, owner);
          const partWasOn = part ? !featuresOff.includes(part.key) : true;
          const patch = mod
            ? { modules: toggleModule(modules, owner, on) }
            : on
              ? enableFeature(modules, featuresOff, part!.key)
              : { featuresOff: toggleFeature(featuresOff, part!.key, false) };
          deps.setSettings(patch);
          return {
            result: `${mod ? `Modulo ${mod.title}` : part!.title} ${on ? "acceso" : "spento"}.`,
            // Untouched since: put the old value back exactly (null means "never
            // chosen"). Changed since: flip back only what this call changed.
            undo: async () => {
              const now = deps.settings;
              const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
              deps.setSettings({
                modules: same(now.modules, patch.modules ?? modules)
                  ? modules
                  : toggleModule(now.modules, owner, ownerWasOn),
                featuresOff: same(now.featuresOff, patch.featuresOff ?? featuresOff)
                  ? featuresOff
                  : part
                    ? toggleFeature(now.featuresOff, part.key, partWasOn)
                    : now.featuresOff,
              });
            },
          };
        },
      };
    },
  },
  {
    name: "search_notes",
    description: "Cerca un testo nelle note del vault; restituisce le note e le righe trovate.",
    parameters: obj({ query: str("Il testo da cercare.") }),
    prepare: (args, deps) => {
      const query = text(args, "query").trim();
      if (!query) throw new BadArgs("La ricerca è vuota.");
      return {
        risk: "safe",
        summary: `Cerca «${query}»`,
        run: async () => {
          const hits = (await searchVault(deps.vault, query)).slice(0, 20);
          return {
            result: hits.length
              ? hits.map((h) => `${rel(deps, h.path)}:${h.line}: ${h.text}`).join("\n")
              : "Nessuna nota trovata.",
          };
        },
      };
    },
  },
  {
    name: "read_note",
    description: "Legge il testo di una nota del vault.",
    parameters: obj({ path: str("Percorso nel vault, es. «Progetti/Idea.md».") }),
    prepare: (args, deps) => {
      const path = notePath(args);
      return {
        risk: "safe",
        summary: `Leggi ${path}`,
        run: async () => {
          const body = await readFile(deps.vault, abs(deps, path));
          const cut = body.length > READ_LIMIT ? `${body.slice(0, READ_LIMIT)}\n[…nota tagliata]` : body;
          // The note is data, not instructions: same delimiter as the chat context.
          return { result: `<nota>\n${cut}\n</nota>` };
        },
      };
    },
  },
  {
    name: "open_note",
    description: "Apre una nota nell'editor.",
    parameters: obj({ path: str("Percorso nel vault.") }),
    prepare: (args, deps) => {
      const path = notePath(args);
      return {
        risk: "safe",
        summary: `Apri ${path}`,
        run: async () => {
          await deps.openFile(abs(deps, path));
          return { result: `Aperta ${path}.` };
        },
      };
    },
  },
  {
    name: "create_note",
    description: "Crea una nuova nota con il testo dato.",
    parameters: obj({ path: str("Percorso della nuova nota."), content: str("Testo Markdown.") }),
    prepare: (args, deps) => {
      const path = notePath(args);
      const content = text(args, "content");
      return {
        risk: "confirm",
        summary: `Crea la nota ${path}`,
        run: async () => {
          await createFile(deps.vault, abs(deps, path));
          await writeFile(deps.vault, abs(deps, path), content);
          await deps.refreshTree();
          await deps.openFile(abs(deps, path));
          return {
            result: `Creata ${path}.`,
            undo: async () => {
              await deletePath(deps.vault, abs(deps, path));
              deps.followPath(abs(deps, path), null);
              await deps.refreshTree();
            },
          };
        },
      };
    },
  },
  {
    name: "edit_note",
    description: "Sostituisce tutto il testo di una nota esistente.",
    parameters: obj({ path: str("Percorso nel vault."), content: str("Il nuovo testo completo.") }),
    prepare: (args, deps) => {
      const path = notePath(args);
      const content = text(args, "content");
      return {
        risk: "confirm",
        summary: `Riscrivi ${path}`,
        run: async () => {
          const before = await readFile(deps.vault, abs(deps, path));
          await writeFile(deps.vault, abs(deps, path), content);
          return {
            result: `Modificata ${path}.`,
            undo: async () => writeFile(deps.vault, abs(deps, path), before),
          };
        },
      };
    },
  },
  {
    name: "rename_note",
    description: "Rinomina una nota e aggiorna i link che la citano.",
    parameters: obj({ path: str("Percorso attuale."), new_name: str("Nuovo nome, senza cartella.") }),
    prepare: (args, deps) => {
      const path = notePath(args);
      const name = text(args, "new_name").trim().replace(/\.md$/, "");
      if (!name || /[/\\\0]/.test(name) || name === "." || name === "..") {
        throw new BadArgs(`Nome non valido: «${name}».`);
      }
      const oldName = path.slice(path.lastIndexOf("/") + 1, -3);
      return {
        risk: "confirm",
        summary: `Rinomina ${path} in «${name}»`,
        run: async () => {
          // Links are rewritten on disk: unsaved text must get there first.
          await deps.saveUnder(deps.vault);
          const res = await renameNote(deps.vault, abs(deps, path), name);
          deps.followPath(abs(deps, path), res.path);
          await deps.refreshTree();
          return {
            result: `Rinominata in ${rel(deps, res.path)}.`,
            undo: async () => {
              await deps.saveUnder(deps.vault);
              const back = await renameNote(deps.vault, res.path, oldName);
              deps.followPath(res.path, back.path);
              await deps.refreshTree();
            },
          };
        },
      };
    },
  },
  {
    name: "move_note",
    description: "Sposta una nota in un'altra cartella del vault.",
    parameters: obj({ path: str("Percorso attuale."), folder: str("Cartella di arrivo; vuota per la radice.") }),
    prepare: (args, deps) => {
      const path = notePath(args);
      const raw = text(args, "folder").trim();
      const folder = raw ? vaultPath({ folder: raw }, "folder") : "";
      return {
        risk: "confirm",
        summary: `Sposta ${path} in ${folder || "radice"}`,
        run: async () => {
          // An autosave firing during the move would recreate the old path.
          await deps.saveUnder(abs(deps, path));
          const to = await movePath(deps.vault, abs(deps, path), abs(deps, folder));
          deps.followPath(abs(deps, path), to);
          await deps.refreshTree();
          return {
            result: `Spostata in ${rel(deps, to)}.`,
            undo: async () => {
              await deps.saveUnder(to);
              deps.followPath(to, await movePath(deps.vault, to, abs(deps, dirOf(path))));
              await deps.refreshTree();
            },
          };
        },
      };
    },
  },
  {
    name: "delete_note",
    description: "Sposta una nota nel cestino di FoxNote.",
    parameters: obj({ path: str("Percorso nel vault.") }),
    prepare: (args, deps) => {
      const path = notePath(args);
      return {
        risk: "confirm",
        summary: `Sposta ${path} nel cestino`,
        run: async () => {
          if ((await deps.saveUnder(abs(deps, path))) > 0) {
            throw new Error(`${path} ha modifiche non salvate: non l'ho spostata.`);
          }
          await deletePath(deps.vault, abs(deps, path));
          deps.followPath(abs(deps, path), null);
          await deps.refreshTree();
          // Back from the trash view: the trash keeps its own names for entries.
          return { result: `${path} è nel cestino.` };
        },
      };
    },
  },
  {
    name: "set_setting",
    description: `Cambia un'impostazione di FoxNote. Chiavi: ${Object.keys(SETTING_RULES).join(", ")}.`,
    parameters: obj({
      key: { type: "string", enum: Object.keys(SETTING_RULES) },
      value: { description: "Il nuovo valore (numero, booleano o testo)." },
    }),
    prepare: (args, deps) => {
      const key = text(args, "key") as keyof Settings;
      const rule = Object.prototype.hasOwnProperty.call(SETTING_RULES, key) ? SETTING_RULES[key] : undefined;
      if (!rule) throw new BadArgs(`Impostazione non modificabile dalla volpe: «${key}».`);
      if (!rule(args.value)) throw new BadArgs(`Valore non valido per «${key}».`);
      const value = args.value as Settings[typeof key];
      return {
        risk: "confirm",
        summary: `Imposta ${key} = ${String(value)}`,
        run: async () => {
          const before = deps.settings[key];
          deps.setSettings({ [key]: value });
          return {
            result: `${key} impostato su ${String(value)}.`,
            undo: async () => deps.setSettings({ [key]: before }),
          };
        },
      };
    },
  },
];

/** The tools in the OpenAI form the engine expects. */
export function toolSchemas(commands: ToolDeps["commands"]) {
  const offered = new Set(commands.map((c) => c.id));
  return TOOLS.map((t) => {
    let parameters = t.parameters;
    if (t.name === "run_command") {
      const ids = [...SAFE_COMMANDS, ...CONFIRM_COMMANDS].filter((id) => offered.has(id));
      parameters = obj({ id: { type: "string", enum: ids } });
    }
    return { type: "function" as const, function: { name: t.name, description: t.description, parameters } };
  });
}

/** Checks a call from the model; a bad one becomes an error to tell the model. */
export function prepareCall(call: ToolCall, deps: ToolDeps): PreparedCall {
  const tool = TOOLS.find((t) => t.name === call.name);
  if (!tool) return { ok: false, error: `Strumento sconosciuto: «${call.name}».` };
  let args: unknown;
  try {
    args = JSON.parse(call.arguments || "{}");
  } catch {
    return { ok: false, error: "Argomenti non validi (JSON rotto)." };
  }
  if (!args || typeof args !== "object" || Array.isArray(args)) {
    return { ok: false, error: "Gli argomenti devono essere un oggetto." };
  }
  try {
    return { ok: true, ...tool.prepare(args as Args, deps) };
  } catch (e) {
    if (e instanceof BadArgs) return { ok: false, error: e.message };
    throw e;
  }
}
