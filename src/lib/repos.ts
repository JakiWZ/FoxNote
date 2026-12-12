// Remote repositories paired with their clone on this Mac, and the filters of
// the Repository view.
import type { GitBranch, LocalRepo, RemoteRepo, RepoState } from "./api";

export interface Repo extends RemoteRepo {
  /** Folder of the clone on this Mac, if any. */
  local: string | null;
}

export function mergeRepos(remote: RemoteRepo[], local: LocalRepo[]): Repo[] {
  const byKey = new Map(local.filter((l) => l.key).map((l) => [l.key!, l.path]));
  return remote
    .map((r) => ({ ...r, local: byKey.get(r.key) ?? null }))
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

export interface RepoFilter {
  text: string;
  provider: "" | "github" | "gitlab";
  owner: string;
  language: string;
  /** "changed": on this Mac with uncommitted changes. */
  cloned: "" | "yes" | "no" | "changed";
  archived: boolean;
  /** A personal group name; "" for all. */
  group: string;
}

export const NO_FILTER: RepoFilter = { text: "", provider: "", owner: "", language: "", cloned: "", archived: false, group: "" };

/** `changed`: folders of clones with uncommitted changes. */
export function filterRepos(
  repos: Repo[], f: RepoFilter, changed: Set<string> = new Set(), groups: RepoGroups = {},
): Repo[] {
  const text = f.text.trim().toLowerCase();
  return repos.filter(
    (r) =>
      (!text || r.full_name.toLowerCase().includes(text) || (r.description ?? "").toLowerCase().includes(text)) &&
      (!f.provider || r.provider === f.provider) &&
      (!f.owner || r.owner === f.owner) &&
      (!f.language || r.language === f.language) &&
      (!f.cloned || (f.cloned === "changed" ? r.local !== null && changed.has(r.local) : (f.cloned === "yes") === (r.local !== null))) &&
      (f.archived || !r.archived) &&
      (!f.group || groups[r.key] === f.group),
  );
}

/** Distinct non-empty values, sorted, for a filter's choices. */
export function choices(repos: Repo[], pick: (r: Repo) => string | null): string[] {
  return [...new Set(repos.map(pick).filter((v): v is string => !!v))].sort((a, b) => a.localeCompare(b));
}

/** "main · 2 file modificati · 1 da ricevere": a clone's git state in one line. */
export function describeGit(branch: GitBranch, changed: number): string {
  return [
    branch.name,
    changed === 0 ? "nessuna modifica" : changed === 1 ? "1 file modificato" : `${changed} file modificati`,
    branch.ahead > 0 && `${branch.ahead} da inviare`,
    branch.behind > 0 && `${branch.behind} da ricevere`,
    !branch.upstream && "nessun remoto",
  ].filter(Boolean).join(" · ");
}

/** Personal group of each repository, by `key`. */
export type RepoGroups = Record<string, string>;

/** Reads `repo-groups.json`; a broken or foreign file gives no groups instead of an error. */
export function parseGroups(raw: string): RepoGroups {
  let data: unknown;
  try { data = JSON.parse(raw); } catch { return {}; }
  if (!data || typeof data !== "object" || Array.isArray(data)) return {};
  const out: RepoGroups = {};
  for (const [key, value] of Object.entries(data)) {
    if (typeof value === "string" && value.trim()) out[key] = value.trim();
  }
  return out;
}

/** Sets or, with a blank name, removes a repository's group. */
export function setGroup(groups: RepoGroups, key: string, name: string): RepoGroups {
  const { [key]: _, ...rest } = groups;
  return name.trim() ? { ...rest, [key]: name.trim() } : rest;
}

/** Where a new repository note goes: `Repos/<name>.md`, without path characters. */
export function repoNotePath(vault: string, r: RemoteRepo): string {
  const name = [...r.name].map((c) => (c < " " || "/\\:".includes(c) ? "-" : c)).join("").replace(/^\.+/, "").trim() || "repo";
  return `${vault}/Repos/${name}.md`;
}

/** A new note linked to the repository by `repo:`. JSON strings are valid YAML, so any text is safe. */
export function repoNoteText(r: RemoteRepo): string {
  const lines = ["---", "type: repo", `repo: ${JSON.stringify(r.url_web)}`];
  if (r.description) lines.push(`description: ${JSON.stringify(r.description)}`);
  return `${lines.join("\n")}\n---\n\n# ${r.full_name}\n`;
}

/** "3 repo sul Mac · 1 con modifiche · 2 da aggiornare", for the dashboard. */
export function summarizeRepos(states: RepoState[]): string {
  const changed = states.filter((s) => s.changed > 0).length;
  const behind = states.filter((s) => (s.branch?.behind ?? 0) > 0).length;
  const untrusted = states.filter((s) => s.untrusted).length;
  return [
    `${states.length} repo sul Mac`,
    changed > 0 && `${changed} con modifiche`,
    behind > 0 && `${behind} da aggiornare`,
    untrusted > 0 && `${untrusted} da autorizzare`,
  ].filter(Boolean).join(" · ");
}

export type RepoAction = "clone" | "pull" | "terminal";

/** The one action shown on the row: what the repository most likely needs now. */
export function primaryAction(r: Repo, state: RepoState | undefined): RepoAction {
  if (!r.local) return "clone";
  return (state?.branch?.behind ?? 0) > 0 ? "pull" : "terminal";
}

/** `/Users/me/Code/fox` → `~/Code/fox`; other paths stay as they are. */
export function shortPath(path: string, home: string): string {
  const h = home.replace(/\/+$/, "");
  if (!h) return path;
  return path === h ? "~" : path.startsWith(`${h}/`) ? `~${path.slice(h.length)}` : path;
}
