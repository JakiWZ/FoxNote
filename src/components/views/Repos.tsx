// Repository view: every GitHub/GitLab repository of the user, with its clone
// on this Mac when there is one. Not an IDE: it lists, filters and points.
import { useEffect, useMemo, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";
import {
  gitClone, localRepos, readFile, repoNotes, writeFile, remoteRepos, repoFetch, repoPull, repoStates,
  type ProviderRepos, type RepoState,
} from "../../lib/api";
import {
  choices, describeGit, filterRepos, mergeRepos, NO_FILTER, parseGroups, repoNotePath, repoNoteText, setGroup,
  type Repo, type RepoFilter, type RepoGroups,
} from "../../lib/repos";

interface Props {
  vault: string;
  /** Extra folders to look for clones in (settings). */
  repoFolders: string[];
  openTerminalAt: (dir: string) => void;
  openFile: (path: string) => void | Promise<void>;
}

type Loaded = { repos: Repo[]; errors: string[] } | null;

// The last answer of gh/glab, shown at once next time while a fresh one loads.
const CACHE_KEY = "foxnote.repos.cache";
const CLONE_DIR_KEY = "foxnote.repos.cloneDir";

const keyOf = (r: Repo) => `${r.provider}:${r.id}`;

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

export default function Repos({ vault, repoFolders, openTerminalAt, openFile }: Props) {
  // Groups live in the vault, so they travel with it (and with its git history).
  const groupsFile = `${vault}/.foxnote/repo-groups.json`;
  const [groups, setGroups] = useState<RepoGroups>({});
  const [groupError, setGroupError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    readFile(vault, groupsFile)
      .then((raw) => { if (!cancelled) setGroups(parseGroups(raw)); })
      .catch(() => { if (!cancelled) setGroups({}); }); // no file yet: no groups
    return () => { cancelled = true; };
  }, [vault, groupsFile]);

  /** Opens the repository's note, creating `Repos/<name>.md` the first time. */
  const openNote = async (r: Repo) => {
    try {
      const linked = (await repoNotes(vault))[r.key];
      if (linked) return void (await openFile(linked));
      const path = repoNotePath(vault, r);
      // A note with that name but no `repo:` (or not indexed yet) is opened, never overwritten.
      const exists = await readFile(vault, path).then(() => true, () => false);
      if (!exists) await writeFile(vault, path, repoNoteText(r));
      await openFile(path);
    } catch {
      setWork((w) => ({ ...w, [keyOf(r)]: "Impossibile aprire o creare la nota" }));
    }
  };

  const assign = (r: Repo, name: string) => {
    if ((groups[r.key] ?? "") === name.trim()) return;
    const next = setGroup(groups, r.key, name);
    setGroups(next);
    writeFile(vault, groupsFile, JSON.stringify(next, null, 2))
      .then(() => setGroupError(null))
      .catch(() => setGroupError("Impossibile salvare i gruppi nel vault"));
  };

  const [loaded, setLoaded] = useState<Loaded>(null);
  const [refreshing, setRefreshing] = useState(true);
  /** Per repository: "…" while cloning, or the last error. */
  const [work, setWork] = useState<Record<string, string>>({});
  /** Git state of each clone, by folder. */
  const [states, setStates] = useState<Record<string, RepoState>>({});
  const localPaths = (loaded?.repos ?? []).map((r) => r.local).filter((p): p is string => !!p).join("\n");

  useEffect(() => {
    if (!localPaths) return;
    let cancelled = false;
    repoStates(localPaths.split("\n"))
      .then((list) => { if (!cancelled) setStates(Object.fromEntries(list.map((s) => [s.path, s]))); })
      .catch(() => { /* no states: the rows just show no git line */ });
    return () => { cancelled = true; };
  }, [localPaths]);

  /** Runs fetch or pull on a clone, one at a time per repository. */
  const sync = async (r: Repo, action: typeof repoFetch) => {
    const id = keyOf(r);
    setWork((w) => ({ ...w, [id]: "…" }));
    try {
      const state = await action(r.local!);
      setStates((s) => ({ ...s, [state.path]: state }));
      setWork(({ [id]: _, ...rest }) => rest);
    } catch (e) {
      setWork((w) => ({ ...w, [id]: String(e) }));
    }
  };

  const clone = async (r: Repo) => {
    let last: string | undefined;
    try { last = localStorage.getItem(CLONE_DIR_KEY) ?? undefined; } catch { /* no storage: no default */ }
    const base = await open({ directory: true, defaultPath: last, title: `Dove clonare ${r.full_name}?` });
    if (typeof base !== "string") return;
    try { localStorage.setItem(CLONE_DIR_KEY, base); } catch { /* only the default is lost */ }
    const id = keyOf(r);
    setWork((w) => ({ ...w, [id]: "…" }));
    try {
      const dir = await gitClone(r.url_clone, base, r.name);
      setLoaded((l) => l && { ...l, repos: l.repos.map((x) => (x === r ? { ...x, local: dir } : x)) });
      setWork(({ [id]: _, ...rest }) => rest);
    } catch (e) {
      setWork((w) => ({ ...w, [id]: String(e) }));
    }
  };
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

  const changed = useMemo(
    () => new Set(Object.values(states).filter((s) => s.changed > 0).map((s) => s.path)),
    [states],
  );
  const shown = useMemo(() => (loaded ? filterRepos(loaded.repos, filter, changed, groups) : []), [loaded, filter, changed, groups]);
  const set = <K extends keyof RepoFilter>(key: K, value: RepoFilter[K]) => setFilter((f) => ({ ...f, [key]: value }));

  if (!loaded) return <div className="repos"><p className="dashboard-empty">Caricamento dei repository…</p></div>;
  const all = loaded.repos;
  const groupNames = [...new Set(Object.values(groups))].sort((a, b) => a.localeCompare(b));
  return (
    <div className="repos">
      {groupError && <p className="repos-error">{groupError}</p>}
      <datalist id="repo-groups">{groupNames.map((g) => <option key={g} value={g} />)}</datalist>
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
          <option value="changed">Con modifiche</option>
        </select>
        <select className="base-select" value={filter.group} onChange={(e) => set("group", e.target.value)} aria-label="Gruppo">
          <option value="">Tutti i gruppi</option>
          {groupNames.map((g) => <option key={g} value={g}>{g}</option>)}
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
            <li key={keyOf(r)} className="repos-row">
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
              {r.local && states[r.local] && (
                <div className="repos-git">
                  {states[r.local].branch ? describeGit(states[r.local].branch!, states[r.local].changed) : states[r.local].error}
                </div>
              )}
              {work[keyOf(r)] && work[keyOf(r)] !== "…" && (
                <p className="repos-error">{work[keyOf(r)]}</p>
              )}
              <div className="repos-actions">
                <input
                  key={groups[r.key] ?? ""}
                  className="repos-group"
                  list="repo-groups"
                  placeholder="Gruppo"
                  aria-label={`Gruppo di ${r.full_name}`}
                  defaultValue={groups[r.key] ?? ""}
                  onBlur={(e) => assign(r, e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
                />
                {/* The URL comes from the provider's API: open only web pages. */}
                <button onClick={() => void openNote(r)}>Nota</button>
                {r.url_web.startsWith("https://") && (
                  <button onClick={() => void openUrl(r.url_web)}>Apri sul web</button>
                )}
                {r.local && states[r.local]?.branch?.upstream && (
                  <>
                    <button disabled={work[keyOf(r)] === "…"} onClick={() => void sync(r, repoFetch)}>Controlla aggiornamenti</button>
                    <button disabled={work[keyOf(r)] === "…"} onClick={() => void sync(r, repoPull)}>Aggiorna (pull)</button>
                  </>
                )}
                {!r.local && (
                  <button disabled={work[keyOf(r)] === "…"} onClick={() => void clone(r)}>
                    {work[keyOf(r)] === "…" ? "Clonazione…" : "Clona sul Mac"}
                  </button>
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
