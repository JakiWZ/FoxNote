// Daily dashboard: today, life, PC and dev at a glance. Sections are filled in later steps.
const SECTIONS = ["Vita", "PC", "Developer"];
import { useEffect, useState } from "react";
import { openTasks, type SearchHit } from "../../lib/api";

const RECENT_SHOWN = 8;
const TASKS_SHOWN = 10;

interface Props {
  vault: string;
  mdFiles: [string, string][];
  /** Recently opened paths, newest first. */
  recent: string[];
  openFile: (path: string) => void | Promise<void>;
  openDailyNote: () => void;
}

export default function Dashboard({ vault, mdFiles, recent, openFile, openDailyNote }: Props) {
  // Recent paths can point to deleted notes or another vault: keep only notes of this vault.
  const names = new Map(mdFiles.map(([name, path]) => [path, name]));
  const [tasks, setTasks] = useState<SearchHit[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    openTasks(vault)
      .then((t) => { if (!cancelled) setTasks(t); })
      .catch(() => { if (!cancelled) setTasks([]); });
    return () => { cancelled = true; };
  }, [vault]);
  const shown = recent.filter((p) => names.has(p)).slice(0, RECENT_SHOWN);
  return (
    <div className="dashboard">
      <section className="dashboard-tile" aria-label="Oggi e progetti">
        <h2 className="dashboard-title">Oggi e progetti</h2>
        <button className="dashboard-link" onClick={openDailyNote}>Nota di oggi</button>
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
      </section>
      {SECTIONS.map((title) => (
        <section key={title} className="dashboard-tile" aria-label={title}>
          <h2 className="dashboard-title">{title}</h2>
        </section>
      ))}
    </div>
  );
}
