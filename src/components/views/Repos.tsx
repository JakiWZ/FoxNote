// Repository view: every GitHub/GitLab repository of the user, with its clone
// on this Mac when there is one. Not an IDE: it lists, filters and points.
import { useEffect, useMemo, useState } from "react";
import { openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";
import { localRepos, remoteRepos, type ProviderRepos } from "../../lib/api";
import { choices, filterRepos, mergeRepos, NO_FILTER, type Repo, type RepoFilter } from "../../lib/repos";

interface Props {
  /** Extra folders to look for clones in (settings). */
  repoFolders: string[];
  openTerminalAt: (dir: string) => void;
}

type Loaded = { repos: Repo[]; errors: string[] } | null;

// The last answer of gh/glab, shown at once next time while a fresh one loads.
const CACHE_KEY = "foxnote.repos.cache";

function readCache(): ProviderRepos[] | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    return Array.isArray(parsed) ? (parsed as ProviderRepos[]) : null;
  } catch {
    return null;
  }
}

function writeCache(providers: ProviderRepos[]) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(providers));
  } catch {
    /* a full or blocked storage only costs the next fast start */
  }
}

export default function Repos({ repoFolders, openTerminalAt }: Props) {
  const [loaded, setLoaded] = useState<Loaded>(null);
  const [refreshing, setRefreshing] = useState(true);
  const [filter, setFilter] = useState<RepoFilter>(NO_FILTER);
  const folders = repoFolders.join("\n");

  useEffect(() => {
    let cancelled = false;
    setRefreshing(true);
    const local = localRepos(folders ? folders.split("\n") : []);
    const cached = readCache();
    const show = (providers: ProviderRepos[], errors: string[]) =>
      local.then((l) => {
        if (!cancelled) setLoaded({ repos: mergeRepos(providers.flatMap((p) => p.repos), l), errors });
      });
    if (cached) void show(cached, []).catch(() => {});
    remoteRepos()
      .then((providers) => {
        // A provider that failed now keeps its cached repositories.
        const kept = providers.map((p) => (p.error ? cached?.find((c) => c.provider === p.provider) ?? p : p));
        if (providers.some((p) => !p.error)) writeCache(kept.map((p) => ({ ...p, error: null })));
        return show(kept, providers.filter((p) => p.error).map((p) => p.error!));
      })
      .catch((e) => {
        if (!cancelled) setLoaded((prev) => ({ repos: prev?.repos ?? [], errors: [String(e)] }));
      })
      .finally(() => { if (!cancelled) setRefreshing(false); });
    return () => { cancelled = true; };
  }, [folders]);

  const shown = useMemo(() => (loaded ? filterRepos(loaded.repos, filter) : []), [loaded, filter]);
  const set = <K extends keyof RepoFilter>(key: K, value: RepoFilter[K]) => setFilter((f) => ({ ...f, [key]: value }));

  if (!loaded) return <div className="repos"><p className="dashboard-empty">Caricamento dei repository…</p></div>;
  const all = loaded.repos;
  return (
    <div className="repos">
      {loaded.errors.map((e) => <p key={e} className="repos-error">{e}</p>)}
      <div className="base-toolbar repos-toolbar">
        <input className="base-search" placeholder="Cerca per nome o descrizione" value={filter.text} onChange={(e) => set("text", e.target.value)} aria-label="Cerca repository" />
        <select className="base-select" value={filter.provider} onChange={(e) => set("provider", e.target.value as RepoFilter["provider"])} aria-label="Piattaforma">
          <option value="">GitHub e GitLab</option>
          <option value="github">GitHub</option>
          <option value="gitlab">GitLab</option>
        </select>
        <select className="base-select" value={filter.owner} onChange={(e) => set("owner", e.target.value)} aria-label="Proprietario">
          <option value="">Tutti i proprietari</option>
          {choices(all, (r) => r.owner).map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
        <select className="base-select" value={filter.language} onChange={(e) => set("language", e.target.value)} aria-label="Linguaggio">
          <option value="">Tutti i linguaggi</option>
          {choices(all, (r) => r.language).map((l) => <option key={l} value={l}>{l}</option>)}
        </select>
        <select className="base-select" value={filter.cloned} onChange={(e) => set("cloned", e.target.value as RepoFilter["cloned"])} aria-label="Sul Mac">
          <option value="">Clonati e non</option>
          <option value="yes">Sul Mac</option>
          <option value="no">Non sul Mac</option>
        </select>
        <label className="repos-check">
          <input type="checkbox" checked={filter.archived} onChange={(e) => set("archived", e.target.checked)} /> Archiviati
        </label>
        <span className="repos-count">{refreshing ? "Aggiornamento… · " : ""}{shown.length} di {all.length}</span>
      </div>
      {shown.length === 0 ? (
        <p className="dashboard-empty">Nessun repository con questi filtri</p>
      ) : (
        <ul className="repos-list">
          {shown.map((r) => (
            <li key={`${r.provider}:${r.id}`} className="repos-row">
              <div className="repos-name">
                {r.full_name}
                <span className="repos-tags">
                  {r.provider === "gitlab" ? "GitLab" : "GitHub"}
                  {r.private && " · privato"}
                  {r.fork && " · fork"}
                  {r.archived && " · archiviato"}
                  {r.language && ` · ${r.language}`}
                </span>
              </div>
              {r.description && <div className="repos-desc">{r.description}</div>}
              <div className="repos-meta">
                {r.local ? `Sul Mac: ${r.local}` : "Non clonato"} · aggiornato {r.updated_at.slice(0, 10)}
              </div>
              <div className="repos-actions">
                {/* The URL comes from the provider's API: open only web pages. */}
                {r.url_web.startsWith("https://") && (
                  <button onClick={() => void openUrl(r.url_web)}>Apri sul web</button>
                )}
                {r.local && (
                  <>
                    <button onClick={() => void revealItemInDir(r.local!)}>Mostra nel Finder</button>
                    <button onClick={() => openTerminalAt(r.local!)}>Terminale qui</button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
