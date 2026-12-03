// Commit graph of one clone: every branch, newest first, one commit per row.
import { useEffect, useMemo, useState } from "react";
import { gitBranches, gitCommitDiff, gitCommitFiles, gitGraph, type ChangedFile, type GraphCommit } from "../../lib/api";
import { byFolder, diffLineClass, layoutGraph, shortDate, shortMerge } from "../../lib/gitGraph";

const LIMIT = 300;
const ROW = 26;
const LANE = 10;
// Wider graphs are cut at the edge: a few busy rows must not push every message right.
const MAX_LANES = 6;
// A lockfile can change by tens of thousands of lines: past this the view would freeze.
const MAX_DIFF_LINES = 3000;
const x = (lane: number) => LANE / 2 + lane * LANE;
const color = (lane: number) => `var(--series-${(lane % 6) + 1})`;

interface Props {
  path: string;
  title: string;
  onBack: () => void;
}

export default function GitHistory({ path, title, onBack }: Props) {
  const [commits, setCommits] = useState<GraphCommit[] | null>(null);
  const [branch, setBranch] = useState<string | null>(null);
  const [picked, setPicked] = useState<GraphCommit | null>(null);
  const [branches, setBranches] = useState<string[]>([]);
  const [failed, setFailed] = useState(false);
  const [files, setFiles] = useState<ChangedFile[] | "error" | null>(null);
  const [open, setOpen] = useState<{ file: ChangedFile; text: string | "error" | null } | null>(null);
  useEffect(() => {
    setFiles(null);
    setOpen(null);
    if (!picked) return;
    let cancelled = false;
    gitCommitFiles(path, picked.hash, picked.parents[0] ?? null)
      .then((f) => { if (!cancelled) setFiles(f); })
      .catch(() => { if (!cancelled) setFiles("error"); });
    return () => { cancelled = true; };
  }, [path, picked]);
  useEffect(() => {
    let cancelled = false;
    setCommits(null);
    setFailed(false);
    setPicked(null);
    gitGraph(path, LIMIT, branch)
      .then((c) => { if (!cancelled) setCommits(c); })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [path, branch]);
  useEffect(() => {
    gitBranches(path).then(setBranches).catch(() => setBranches([]));
  }, [path]);

  const openFile = (f: ChangedFile) => {
    if (!picked) return;
    setOpen({ file: f, text: null });
    gitCommitDiff(path, picked.hash, picked.parents[0] ?? null, f.path, f.from ?? null)
      // Only the answer for the file still on screen counts: a quick second click wins.
      .then((text) => setOpen((o) => (o?.file === f ? { file: f, text } : o)))
      .catch(() => setOpen((o) => (o?.file === f ? { file: f, text: "error" } : o)));
  };
  const diffLines = typeof open?.text === "string" && open.text !== "error" ? open.text.split("\n") : [];

  const rows = useMemo(() => layoutGraph(commits ?? []), [commits]);
  // One width for every row, so the text column stays aligned.
  const lanes = Math.min(MAX_LANES, Math.max(1, ...rows.map((r) => Math.max(r.col, ...r.up, ...r.down, ...r.through) + 1)));
  const mid = ROW / 2;
  const year = new Date().getFullYear();

  return (
    <div className="repos">
      <div className="git-history-head">
        <button className="repos-primary" onClick={onBack}>← Repository</button>
        <strong>{title}</strong>
        {commits && <span className="dashboard-muted">{commits.length === LIMIT ? `ultimi ${LIMIT} commit` : `${commits.length} commit`}</span>}
        {branches.length > 0 && (
          <select className="git-history-branch" aria-label="Branch" value={branch ?? ""} onChange={(e) => setBranch(e.target.value || null)}>
            <option value="">Tutti i branch</option>
            {branches.map((b) => <option key={b} value={b}>{b}</option>)}
          </select>
        )}
      </div>
      {failed ? (
        <p className="dashboard-empty">Storia non disponibile</p>
      ) : commits === null ? (
        <p className="dashboard-empty">Caricamento…</p>
      ) : commits.length === 0 ? (
        <p className="dashboard-empty">Nessun commit</p>
      ) : (
        <div className="git-history-body">
        {open ? (
          <div className="git-history-diff">
            <div className="git-history-diff-head">
              <button className="repos-primary" onClick={() => setOpen(null)}>← Commit</button>
              <span title={open.file.path}>{open.file.from ? `${open.file.from} → ${open.file.path}` : open.file.path}</span>
            </div>
            {open.text === null ? (
              <p className="dashboard-empty">Caricamento…</p>
            ) : open.text === "error" ? (
              <p className="dashboard-empty">Differenze non disponibili</p>
            ) : open.text.trim() === "" ? (
              <p className="dashboard-empty">Nessuna differenza di testo</p>
            ) : (
              <pre className="git-diff">
                {diffLines.slice(0, MAX_DIFF_LINES).map((line, i) => (
                  <div key={i} className={diffLineClass(line)}>{line || " "}</div>
                ))}
                {diffLines.length > MAX_DIFF_LINES && <div>… altre {diffLines.length - MAX_DIFF_LINES} righe</div>}
              </pre>
            )}
          </div>
        ) : (
        <ol className="git-history">
          {commits.map((c, i) => {
            const r = rows[i];
            return (
              <li key={c.hash}>
                <button
                  className={picked?.hash === c.hash ? "git-history-row git-history-picked" : "git-history-row"}
                  aria-pressed={picked?.hash === c.hash}
                  onClick={() => setPicked((p) => (p?.hash === c.hash ? null : c))}
                >
                <svg width={lanes * LANE} height={ROW} aria-hidden="true">
                  {r.through.map((l) => (
                    <line key={`t${l}`} x1={x(l)} y1={0} x2={x(l)} y2={ROW} stroke={color(l)} />
                  ))}
                  {r.up.map((l) => (
                    <path key={`u${l}`} d={`M${x(l)} 0 C${x(l)} ${mid} ${x(r.col)} 0 ${x(r.col)} ${mid}`} stroke={color(l)} />
                  ))}
                  {r.down.map((l) => (
                    <path key={`d${l}`} d={`M${x(r.col)} ${mid} C${x(r.col)} ${ROW} ${x(l)} ${mid} ${x(l)} ${ROW}`} stroke={color(l)} />
                  ))}
                  <circle cx={x(r.col)} cy={mid} r={3.5} fill={color(r.col)} />
                </svg>
                {/* Merges are dimmed, like IntelliJ: the work itself stands out. */}
                <span className={c.parents.length > 1 ? "git-history-text git-history-merge" : "git-history-text"}>
                  {c.refs.map((ref) => <span key={ref} className="git-history-ref">{ref}</span>)}
                  {shortMerge(c.message) || "(senza messaggio)"}
                </span>
                <span className="git-history-author">{c.author}</span>
                <span className="git-history-date">{shortDate(c.date, year)}</span>
                </button>
              </li>
            );
          })}
        </ol>
        )}
        {picked && (
          // Like IntelliJ's log: changed files on top, the commit's details below.
          <aside className="git-history-side" aria-label="Dettagli del commit">
            <div className="git-history-files">
              {files === null ? (
                <p className="dashboard-empty">Caricamento…</p>
              ) : files === "error" ? (
                <p className="dashboard-empty">File non disponibili</p>
              ) : files.length === 0 ? (
                <p className="dashboard-empty">Nessun file cambiato</p>
              ) : (
                <>
                  <p className="dashboard-muted">{files.length === 1 ? "1 file" : `${files.length} file`}</p>
                  {byFolder(files).map(([folder, list]) => (
                    <div key={folder}>
                      <div className="git-history-folder">{folder || "(radice)"}</div>
                      {list.map((f) => (
                        <button
                          key={f.path}
                          className="git-history-file"
                          aria-pressed={open?.file === f}
                          title={f.from ? `${f.from} → ${f.path}` : f.path}
                          onClick={() => openFile(f)}
                        >
                          <span className={`git-history-status git-history-status-${f.status}`}>{f.status}</span>
                          {/* Keeps "A x.png" as the accessible name; flex layout draws no gap for it. */}
                          {" "}
                          {f.name}
                        </button>
                      ))}
                    </div>
                  ))}
                </>
              )}
            </div>
            <div className="git-history-details">
              <p className="git-history-message">{picked.message || "(senza messaggio)"}</p>
              <p className="dashboard-muted">
                {picked.author} · {picked.date} · {picked.hash}
                {picked.parents.length > 1 && ` · merge di ${picked.parents.join(" e ")}`}
                {picked.refs.length > 0 && ` · ${picked.refs.join(", ")}`}
              </p>
              <button className="repos-primary" onClick={() => setPicked(null)}>Chiudi</button>
            </div>
          </aside>
        )}
        </div>
      )}
    </div>
  );
}
