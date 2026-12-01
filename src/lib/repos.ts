// Remote repositories paired with their clone on this Mac, and the filters of
// the Repository view.
import type { LocalRepo, RemoteRepo } from "./api";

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
  cloned: "" | "yes" | "no";
  archived: boolean;
}

export const NO_FILTER: RepoFilter = { text: "", provider: "", owner: "", language: "", cloned: "", archived: false };

export function filterRepos(repos: Repo[], f: RepoFilter): Repo[] {
  const text = f.text.trim().toLowerCase();
  return repos.filter(
    (r) =>
      (!text || r.full_name.toLowerCase().includes(text) || (r.description ?? "").toLowerCase().includes(text)) &&
      (!f.provider || r.provider === f.provider) &&
      (!f.owner || r.owner === f.owner) &&
      (!f.language || r.language === f.language) &&
      (!f.cloned || (f.cloned === "yes") === (r.local !== null)) &&
      (f.archived || !r.archived),
  );
}

/** Distinct non-empty values, sorted, for a filter's choices. */
export function choices(repos: Repo[], pick: (r: Repo) => string | null): string[] {
  return [...new Set(repos.map(pick).filter((v): v is string => !!v))].sort((a, b) => a.localeCompare(b));
}
