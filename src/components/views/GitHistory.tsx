// Commit graph of one clone: every branch, newest first, one commit per row.
import { useEffect, useMemo, useState } from "react";
import { gitGraph, type GraphCommit } from "../../lib/api";
import { layoutGraph, shortDate, shortMerge } from "../../lib/gitGraph";

const LIMIT = 300;
const ROW = 26;
const LANE = 10;
const x = (lane: number) => LANE / 2 + lane * LANE;
const color = (lane: number) => `var(--series-${(lane % 6) + 1})`;

interface Props {
  path: string;
  title: string;
  onBack: () => void;
}

export default function GitHistory({ path, title, onBack }: Props) {
  const [commits, setCommits] = useState<GraphCommit[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    gitGraph(path, LIMIT)
      .then((c) => { if (!cancelled) setCommits(c); })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [path]);

  const rows = useMemo(() => layoutGraph(commits ?? []), [commits]);
  // One width for every row, so the text column stays aligned.
  const lanes = Math.max(1, ...rows.map((r) => Math.max(r.col, ...r.up, ...r.down, ...r.through) + 1));
  const mid = ROW / 2;
  const year = new Date().getFullYear();

  return (
    <div className="repos">
      <div className="git-history-head">
        <button className="repos-primary" onClick={onBack}>← Repository</button>
        <strong>{title}</strong>
        {commits && <span className="dashboard-muted">{commits.length === LIMIT ? `ultimi ${LIMIT} commit` : `${commits.length} commit`}</span>}
      </div>
      {failed ? (
        <p className="dashboard-empty">Storia non disponibile</p>
      ) : commits === null ? (
        <p className="dashboard-empty">Caricamento…</p>
      ) : commits.length === 0 ? (
        <p className="dashboard-empty">Nessun commit</p>
      ) : (
        <ol className="git-history">
          {commits.map((c, i) => {
            const r = rows[i];
            return (
              <li key={c.hash} className="git-history-row">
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
                <span className="git-history-text" title={`${c.message}\n${c.author} · ${c.hash}`}>
                  {c.refs.map((ref) => <span key={ref} className="git-history-ref">{ref}</span>)}
                  {shortMerge(c.message) || "(senza messaggio)"}
                </span>
                <span className="git-history-date">{shortDate(c.date, year)}</span>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
