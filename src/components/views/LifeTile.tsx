// «Vita» tile: one donut per chosen frontmatter property, plus deadlines.
import { useEffect, useId, useState } from "react";
import { lifeData, type LifeData } from "../../lib/api";
import { pieSlices, upcoming, type Slice } from "../../lib/life";

interface Props {
  vault: string;
  /** Properties to draw, from the settings. */
  props: string[];
  days: number;
  openFile: (path: string) => void | Promise<void>;
}

// Circumference 100, so a slice's share is its dash length.
const R = 15.9155;

function Donut({ title, slices }: { title: string; slices: Slice[] }) {
  const id = useId();
  const gap = slices.length > 1 ? 0.8 : 0;
  let start = 0;
  return (
    <figure className="life-pie">
      <svg viewBox="0 0 42 42" role="img" aria-labelledby={`${id}-t ${id}-d`}>
        <title id={`${id}-t`}>{title}</title>
        <desc id={`${id}-d`}>{slices.map((s) => `${s.label}: ${s.count}`).join(", ")}</desc>
        {slices.map((s, i) => {
          const offset = 25 - start; // 25 = start at 12 o'clock
          start += s.share;
          return (
            <circle
              key={s.label}
              className={`life-slice life-slice-${i + 1}`}
              cx="21" cy="21" r={R}
              strokeDasharray={`${Math.max(s.share - gap, 0.01)} ${100 - s.share + gap}`}
              strokeDashoffset={offset}
            >
              <title>{`${s.label}: ${s.count}${s.pct === null ? "" : ` (${Math.round(s.pct)}%)`}`}</title>
            </circle>
          );
        })}
      </svg>
      <figcaption>
        <div className="dashboard-subtitle">{title}</div>
        <ul className="life-legend">
          {slices.map((s, i) => (
            <li key={s.label}>
              <span className={`life-swatch life-slice-${i + 1}`} aria-hidden="true" />
              {s.label} <span className="dashboard-muted">{s.count}{s.pct === null ? "" : ` · ${Math.round(s.pct)}%`}</span>
            </li>
          ))}
        </ul>
      </figcaption>
    </figure>
  );
}

export default function LifeTile({ vault, props, days, openFile }: Props) {
  const [data, setData] = useState<LifeData | null>(null);
  const [failed, setFailed] = useState(false);
  const wanted = props.join("\n");
  useEffect(() => {
    let cancelled = false;
    lifeData(vault, wanted ? wanted.split("\n") : [], days)
      .then((d) => { if (!cancelled) { setData(d); setFailed(false); } })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [vault, wanted, days]);

  const today = new Date().toLocaleDateString("sv-SE"); // AAAA-MM-GG in local time
  const { overdue, soon } = upcoming(data?.deadlines ?? [], today);
  return (
    <section className="dashboard-tile" aria-label="Vita">
      <h2 className="dashboard-title">Vita</h2>
      {failed ? (
        <p className="dashboard-empty">Dati non disponibili</p>
      ) : data === null ? (
        <p className="dashboard-empty">Caricamento…</p>
      ) : (
        <>
          {props.length === 0 ? (
            <p className="dashboard-empty">Scegli le proprietà da disegnare nelle impostazioni</p>
          ) : (
            <div className="life-pies">
              {props.map((p) => {
                const slices = pieSlices(data.counts[p] ?? {}, data.notes[p]);
                return slices.length === 0 ? (
                  <p key={p} className="dashboard-empty">
                    Nessuna nota con <code>{p}:</code> negli ultimi {days} giorni
                  </p>
                ) : (
                  <Donut key={p} title={p} slices={slices} />
                );
              })}
            </div>
          )}
          <h3 className="dashboard-subtitle">Scadenze</h3>
          {overdue.length + soon.length === 0 ? (
            <p className="dashboard-empty">Niente nei prossimi 14 giorni (usa <code>scadenza: AAAA-MM-GG</code>)</p>
          ) : (
            <ul className="dashboard-list">
              {[...overdue, ...soon].map((d) => (
                <li key={d.path}>
                  <button className="dashboard-link" onClick={() => void openFile(d.path)}>
                    {d.name}
                    <span className="dashboard-muted"> — {d.date < today ? `scaduta il ${d.date}` : d.date}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
