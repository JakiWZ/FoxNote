// Repository view: every GitHub/GitLab repository of the user, with its clone
// on this Mac when there is one. Not an IDE: it lists, filters and points.
import { useEffect, useMemo, useState } from "react";
import { homeDir } from "@tauri-apps/api/path";
import { open } from "@tauri-apps/plugin-dialog";
import { openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";
import { slashed } from "../../lib/platform";
import GitHistory from "./GitHistory";
import {
  gitClone, gitTrust, localRepos, readFile, repoNotes, writeFile, remoteRepos, repoFetch, repoPull, repoStates,
  type ProviderRepos, type RepoState,
} from "../../lib/api";
import {
  choices, describeGit, filterRepos, mergeRepos, NO_FILTER, parseGroups, primaryAction, repoNotePath, repoNoteText, setGroup, shortPath,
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
  const [home, setHome] = useState("");
  const [history, setHistory] = useState<Repo | null>(null);
  // A <details> menu stays open on its own: close it on a click elsewhere or on Esc.
  useEffect(() => {
    const openMenus = () => [...document.querySelectorAll<HTMLDetailsElement>("details.repos-more[open]")];
    const onDown = (e: PointerEvent) => {
      for (const d of openMenus()) if (!d.contains(e.target as Node)) d.open = false;
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      for (const d of openMenus()) {
        d.open = false;
        d.querySelector("summary")?.focus();
      }
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, []);
  useEffect(() => {
    homeDir().then((h) => setHome(slashed(h))).catch(() => { /* full paths are shown */ });
  }, []);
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
  const [trustError, setTrustError] = useState<string | null>(null);
  const localPaths = (loaded?.repos ?? []).map((r) => r.local).filter((p): p is string => !!p).join("\n");

  useEffect(() => {
    if (!localPaths) return;
    let cancelled = false;
    repoStates(localPaths.split("\n"))
      .then((list) => { if (!cancelled) setStates(Object.fromEntries(list.map((s) => [s.path, s]))); })
      .catch(() => { /* no states: the rows just show no git line */ });
    return () => { cancelled = true; };
  }, [localPaths]);

  const untrusted = Object.values(states).filter((s) => s.untrusted).map((s) => s.path);
  const trust = async (paths: string[]) => {
    try {
      await gitTrust(paths);
      const list = await repoStates(paths);
      setStates((s) => ({ ...s, ...Object.fromEntries(list.map((x) => [x.path, x])) }));
      setTrustError(null);
    } catch (e) {
      setTrustError(String(e));
    }
  };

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

  if (history?.local) return <GitHistory path={history.local} title={history.full_name} onBack={() => setHistory(null)} />;
  if (!loaded) return <div className="repos"><p className="dashboard-empty">Caricamento dei repository…</p></div>;
  const all = loaded.repos;
  const groupNames = [...new Set(Object.values(groups))].sort((a, b) => a.localeCompare(b));
  return (
    <div className="repos">
      {groupError && <p className="repos-error">{groupError}</p>}
      <datalist id="repo-groups">{groupNames.map((g) => <option key={g} value={g} />)}</datalist>
      {trustError && <p className="repos-error">{trustError}</p>}
      {untrusted.length > 0 && (
        <div className="git-empty">
          <span>
            Un repository può contenere comandi che Git esegue da solo: autorizza solo quelli tuoi o di persone di cui ti fidi.
          </span>
          <button className="btn-secondary" onClick={() => void trust(untrusted)}>
            Mi fido di tutti ({untrusted.length})
          </button>
        </div>
      )}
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
          {shown.map((r) => {
            const id = keyOf(r);
            const state = r.local ? states[r.local] : undefined;
            const busy = work[id] === "…";
            const local = r.local;
            const actions: { id: string; label: string; disabled?: boolean; run: () => void }[] = [
              ...(local ? [] : [{ id: "clone", label: busy ? "Clonazione…" : "Clona sul Mac", disabled: busy, run: () => void clone(r) }]),
              ...(local ? [{ id: "terminal", label: "Terminale qui", run: () => openTerminalAt(local) }] : []),
              ...(state?.branch?.upstream
                ? [
                    { id: "pull", label: "Aggiorna (pull)", disabled: busy, run: () => void sync(r, repoPull) },
                    { id: "fetch", label: "Controlla aggiornamenti", disabled: busy, run: () => void sync(r, repoFetch) },
                  ]
                : []),
              { id: "note", label: "Nota", run: () => void openNote(r) },
              // The URL comes from the provider's API: open only web pages.
              ...(r.url_web.startsWith("https://") ? [{ id: "web", label: "Apri sul web", run: () => void openUrl(r.url_web) }] : []),
              ...(local ? [{ id: "finder", label: "Mostra nel Finder", run: () => void revealItemInDir(local) }] : []),
              ...(local ? [{ id: "history", label: "Storia git", run: () => setHistory(r) }] : []),
            ];
            const primary = actions.find((a) => a.id === primaryAction(r, state));
            const more = actions.filter((a) => a !== primary);
            const b = state?.branch;
            const pending = !!b && (state!.changed > 0 || b.ahead > 0 || b.behind > 0);
            return (
              <li key={id} className="repos-row">
                <div className="repos-head">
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
                  {primary && (
                    <button className="repos-primary" disabled={primary.disabled} onClick={primary.run}>{primary.label}</button>
                  )}
                  <details className="repos-more">
                    <summary aria-label={`Altre azioni per ${r.full_name}`}>⋯</summary>
                    <div className="repos-menu">
                      {more.map((a) => (
                        <button
                          key={a.id}
                          disabled={a.disabled}
                          onClick={(e) => { e.currentTarget.closest("details")?.removeAttribute("open"); a.run(); }}
                        >
                          {a.label}
                        </button>
                      ))}
                    </div>
                  </details>
                </div>
                {r.description && <div className="repos-desc" title={r.description}>{r.description}</div>}
                <div className="repos-meta">
                  <span>
                    {local ? `Sul Mac: ${shortPath(local, home)}` : "Non clonato"} · aggiornato {r.updated_at.slice(0, 10)}
                  </span>
                  <input
                    key={groups[r.key] ?? ""}
                    className="repos-group"
                    list="repo-groups"
                    placeholder="+ gruppo"
                    aria-label={`Gruppo di ${r.full_name}`}
                    defaultValue={groups[r.key] ?? ""}
                    onBlur={(e) => assign(r, e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
                  />
                </div>
                {state && (
                  // Highlighted only when something needs doing; a clean clone shows just its branch.
                  <div className={pending ? "repos-git repos-git-alert" : "repos-git repos-git-quiet"}>
                    {state.untrusted ? (
                      <>Git non autorizzato · <button className="git-section-act" onClick={() => void trust([state.path])}>Mi fido</button></>
                    ) : !b ? state.error : pending ? describeGit(b, state.changed) : [b.name, !b.upstream && "nessun remoto"].filter(Boolean).join(" · ")}
                  </div>
                )}
                {work[id] && !busy && <p className="repos-error">{work[id]}</p>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
