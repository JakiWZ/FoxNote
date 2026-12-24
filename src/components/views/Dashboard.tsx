// Daily dashboard: developer, today and projects, and life at a glance.
import { useEffect, useState } from "react";
import {
  codeNotes, gitBranch, gitIsRepo, gitStatus, gitTrusted, localRepos, openTasks, repoStates, projects as loadProjects,
  type CodeNote, type GitBranch, type Project, type SearchHit,
} from "../../lib/api";
import { describeGit, summarizeRepos } from "../../lib/repos";
import LifeTile from "./LifeTile";
import { featureOn, isOn, type ModuleId } from "../../lib/modules";

/** Vault git state: null while loading, "none" when the vault is not a repository, "untrusted" until the user lets git run there. */
type VaultGit = { branch: GitBranch; changed: number } | "none" | "untrusted" | null;

async function loadGit(vault: string): Promise<VaultGit> {
  if (!(await gitIsRepo(vault))) return "none";
  if (!(await gitTrusted(vault))) return "untrusted";
  const [branch, files] = await Promise.all([gitBranch(vault), gitStatus(vault)]);
  return { branch, changed: files.length };
}

const RECENT_SHOWN = 8;
const TASKS_SHOWN = 10;

interface Props {
  vault: string;
  mdFiles: [string, string][];
  /** Recently opened paths, newest first. */
  recent: string[];
  openFile: (path: string) => void | Promise<void>;
  openDailyNote: () => void;
  openTerminal: () => void;
  /** Extra clone folders (settings), as in the Repository view. */
  repoFolders: string[];
  openRepos: () => void;
  lifeProps: string[];
  lifeDays: number;
  /** Tiles of switched-off modules are left out, and so is their loading. */
  modules?: ModuleId[] | null;
  /** Parts of modules switched off on their own: their links leave the tile. */
  featuresOff?: string[];
}

export default function Dashboard({ vault, mdFiles, recent, openFile, openDailyNote, openTerminal, repoFolders, openRepos, lifeProps, lifeDays, modules = null, featuresOff = [] }: Props) {
  const dev = isOn(modules, "dev");
  const terminal = featureOn(modules, "terminal", featuresOff);
  const reposOn = featureOn(modules, "repos", featuresOff);
  const git = dev && isOn(modules, "git");
  // Recent paths can point to deleted notes or another vault: keep only notes of this vault.
  const names = new Map(mdFiles.map(([name, path]) => [path, name]));
  const [tasks, setTasks] = useState<SearchHit[] | null>(null);
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [vaultGit, setGit] = useState<VaultGit>(null);
  const [code, setCode] = useState<CodeNote[] | null>(null);
  const [repos, setRepos] = useState<string | null>(null);
  const folders = repoFolders.join("\n");
  useEffect(() => {
    if (!reposOn) return;
    let cancelled = false;
    localRepos(folders ? folders.split("\n") : [])
      .then((l) => repoStates(l.map((r) => r.path)))
      .then((s) => { if (!cancelled) setRepos(summarizeRepos(s)); })
      .catch(() => { if (!cancelled) setRepos("Stato dei repo non disponibile"); });
    return () => { cancelled = true; };
  }, [folders, reposOn]);
  useEffect(() => {
    let cancelled = false;
    openTasks(vault)
      .then((t) => { if (!cancelled) setTasks(t); })
      .catch(() => { if (!cancelled) setTasks([]); });
    loadProjects(vault)
      .then((p) => { if (!cancelled) setProjects(p); })
      .catch(() => { if (!cancelled) setProjects([]); });
    if (git) {
      loadGit(vault)
        .then((g) => { if (!cancelled) setGit(g); })
        .catch(() => { if (!cancelled) setGit("none"); });
    }
    if (dev) {
      codeNotes(vault)
        .then((c) => { if (!cancelled) setCode(c); })
        .catch(() => { if (!cancelled) setCode([]); });
    }
    return () => { cancelled = true; };
  }, [vault, dev, git]);
  const shown = recent.filter((p) => names.has(p)).slice(0, RECENT_SHOWN);
  return (
    <div className="dashboard">
      {/* Instant data first: lists that load later only push down what is below them. */}
      {dev && <section className="dashboard-tile" aria-label="Developer">
        <h2 className="dashboard-title">Developer</h2>
        {terminal && <button className="dashboard-link" onClick={openTerminal}>Apri terminale</button>}
        {reposOn && <div>
          <button className="dashboard-link" onClick={openRepos}>
            Repository<span className="dashboard-muted"> — {repos ?? "Caricamento…"}</span>
          </button>
        </div>}
        {git && (
          <>
            <h3 className="dashboard-subtitle">Git del vault</h3>
            {vaultGit === null ? (
              <p className="dashboard-empty">Caricamento…</p>
            ) : vaultGit === "none" ? (
              <p className="dashboard-empty">Il vault non è un repository git</p>
            ) : vaultGit === "untrusted" ? (
              <p className="dashboard-empty">Apri il pannello Git per autorizzare questa cartella</p>
            ) : (
              <p className="dashboard-git">{describeGit(vaultGit.branch, vaultGit.changed)}</p>
            )}
          </>
        )}
        <h3 className="dashboard-subtitle">Note con codice{code && code.length > TASKS_SHOWN ? ` (${code.length})` : ""}</h3>
        {code === null ? (
          <p className="dashboard-empty">Caricamento…</p>
        ) : code.length === 0 ? (
          <p className="dashboard-empty">Nessuna nota con <code>#dev</code> o blocchi di codice</p>
        ) : (
          <ul className="dashboard-list">
            {code.slice(0, TASKS_SHOWN).map((n) => (
              <li key={n.path}>
                <button className="dashboard-link" onClick={() => void openFile(n.path)}>
                  {n.name}
                  <span className="dashboard-muted"> — {[n.tagged && "#dev", n.code && "codice"].filter(Boolean).join(", ")}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>}
      <section className="dashboard-tile" aria-label="Oggi e progetti">
        <h2 className="dashboard-title">Oggi e progetti</h2>
        <button className="dashboard-link" onClick={openDailyNote}>Nota di oggi</button>
        <h3 className="dashboard-subtitle">Recenti</h3>
        {shown.length === 0 ? (
          <p className="dashboard-empty">Nessuna nota aperta di recente</p>
        ) : (
          <ul className="dashboard-list">
            {shown.map((p) => (
              <li key={p}>
                <button className="dashboard-link" onClick={() => void openFile(p)}>{names.get(p)}</button>
              </li>
            ))}
          </ul>
        )}
        <h3 className="dashboard-subtitle">Task aperti{tasks && tasks.length > TASKS_SHOWN ? ` (${tasks.length})` : ""}</h3>
        {tasks === null ? (
          <p className="dashboard-empty">Caricamento…</p>
        ) : tasks.length === 0 ? (
          <p className="dashboard-empty">Nessun task aperto</p>
        ) : (
          <ul className="dashboard-list">
            {tasks.slice(0, TASKS_SHOWN).map((t) => (
              <li key={`${t.path}:${t.line}`}>
                <button className="dashboard-link" onClick={() => void openFile(t.path)}>
                  ☐ {t.text} <span className="dashboard-muted">— {t.name}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <h3 className="dashboard-subtitle">Progetti</h3>
        {projects === null ? (
          <p className="dashboard-empty">Caricamento…</p>
        ) : projects.length === 0 ? (
          <p className="dashboard-empty">Nessun progetto (aggiungi <code>type: progetto</code> al frontmatter)</p>
        ) : (
          <ul className="dashboard-list">
            {projects.map((p) => (
              <li key={p.path}>
                <button className="dashboard-link" onClick={() => void openFile(p.path)}>
                  {p.name}{p.status && <span className="dashboard-muted"> — {p.status}</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      {isOn(modules, "vita") && <LifeTile vault={vault} props={lifeProps} days={lifeDays} openFile={openFile} />}
    </div>
  );
}
