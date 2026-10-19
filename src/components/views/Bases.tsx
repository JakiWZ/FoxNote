import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Icon from "../shell/Icon";
import BaseBoard from "./BaseBoard";
import BaseCell, { display } from "./BaseCell";
import { compareRows } from "./baseSort";
import { rowWindow } from "../../lib/virtual";
import {
  addBaseOption,
  addBaseView,
  createFile,
  listBases,
  queryBase,
  saveBaseGroup,
  saveBaseSort,
  setProperty,
  writeFile,
  type BaseColumn,
  type BaseResult,
  type BaseRow,
} from "../../lib/api";

interface Props {
  /** Cambia quando le note del vault cambiano: la tabella si rilegge. */
  noteNames: [string, string][];
  vault: string;
  onOpenNote: (path: string) => void;
}

/** Altezza fissa delle righe della tabella (px): serve a disegnare solo quelle visibili. */
const ROW_H = 34;
/** Altezza dell'intestazione fissa, in px: si toglie dallo scroll per trovare la prima riga visibile. */
const HEAD_H = 36;

const baseName = (p: string) => p.slice(p.lastIndexOf("/") + 1).replace(/\.base$/, "");

/** Un database: le note come righe, le proprietà come colonne, in più viste (tabella, board). */
export default function Bases({ noteNames, vault, onOpenNote }: Props) {
  const [bases, setBases] = useState<string[]>([]);
  // Il database e la vista scelti valgono per il vault in cui li si è scelti: se il
  // vault cambia con questa vista aperta, si riparte da "Tutte le note" invece di
  // chiedere al nuovo vault un file del vecchio.
  const [sel, setSel] = useState({ vault, basePath: null as string | null, view: 0 });
  const { basePath, view } = sel.vault === vault ? sel : { basePath: null, view: 0 };
  const setView = (i: number) => setSel({ vault, basePath, view: i });
  const [result, setResult] = useState<BaseResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sort, setSort] = useState<{ key: string; desc: boolean } | null>(null);
  const [textFilter, setTextFilter] = useState("");
  const [newName, setNewName] = useState<string | null>(null);
  const [newView, setNewView] = useState<{ name: string; kind: "table" | "board" } | null>(null);
  const request = useRef(0);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [viewport, setViewport] = useState({ top: 0, height: 600 });
  // Una richiesta più recente può scartare quella che doveva leggere l'ordinamento
  // salvato: la richiesta resta "in debito" finché una risposta valida non lo applica.
  const wantSort = useRef(false);

  // Posizione e altezza dell'area scorrevole: da qui si ricava la finestra di righe.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let frame = 0;
    const read = () => {
      frame = 0;
      setViewport((v) => (v.top === el.scrollTop && v.height === el.clientHeight ? v : { top: el.scrollTop, height: el.clientHeight }));
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(read);
    };
    read();
    el.addEventListener("scroll", schedule, { passive: true });
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    ro?.observe(el);
    return () => {
      el.removeEventListener("scroll", schedule);
      ro?.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  const load = useCallback(
    async (initSort: boolean) => {
      if (initSort) wantSort.current = true;
      const id = ++request.current;
      try {
        const [list, res] = await Promise.all([listBases(vault), queryBase(vault, basePath, view)]);
        if (id !== request.current) return; // è arrivata una richiesta più recente
        setBases(list);
        setResult(res);
        setError(null);
        if (wantSort.current) {
          wantSort.current = false;
          setSort(res.sort);
        }
      } catch (e) {
        if (id === request.current) setError(String(e));
      }
    },
    [vault, basePath, view]
  );

  // Cambio di database o di vista: ordinamento da quello salvato nel file.
  useEffect(() => {
    setResult(null);
    void load(true);
  }, [basePath, vault, view]); // eslint-disable-line react-hooks/exhaustive-deps
  // Cambio delle note: si rilegge senza toccare l'ordinamento scelto.
  useEffect(() => {
    void load(false);
  }, [noteNames]); // eslint-disable-line react-hooks/exhaustive-deps

  const pickBase = (p: string | null) => {
    setSel({ vault, basePath: p, view: 0 });
    setNewView(null);
  };

  const rows = useMemo(() => {
    if (!result) return [];
    const t = textFilter.trim().toLowerCase();
    let v = result.rows;
    if (t) {
      v = v.filter(
        (r) =>
          r.name.toLowerCase().includes(t) ||
          Object.values(r.values).some((x) => display(x).toLowerCase().includes(t))
      );
    }
    const col = result.columns.find((c) => c.key === sort?.key);
    if (!col || !sort) return v;
    return [...v].sort((a, b) => compareRows(a, b, col, sort.desc));
  }, [result, textFilter, sort]);

  const toggleSort = (key: string) => {
    const next = sort?.key === key ? { key, desc: !sort.desc } : { key, desc: false };
    setSort(next);
    if (basePath) {
      saveBaseSort(vault, basePath, view, next.key, next.desc).catch((e) => setError(String(e)));
    }
  };

  const attempt = async (action: () => Promise<unknown>) => {
    try {
      await action();
      await load(false);
    } catch (e) {
      setError(String(e));
    }
  };

  // Dopo una scrittura riuscita si aggiorna solo la riga toccata: rileggere tutto il
  // database (100.000 righe = decine di MB di JSON) a ogni cella sarebbe il collo di bottiglia.
  const patchRow = (path: string, updates: Record<string, unknown>) =>
    setResult((r) => {
      if (!r) return r;
      const i = r.rows.findIndex((x) => x.path === path);
      if (i < 0) return r;
      const values = { ...r.rows[i].values };
      for (const [k, v] of Object.entries(updates)) {
        // stessa regola di `frontmatter::set`: vuoto = la proprietà esce dalla nota
        if (v === null || v === "" || (Array.isArray(v) && v.length === 0)) delete values[k];
        else values[k] = v;
      }
      const rows = r.rows.slice();
      rows[i] = { ...rows[i], values };
      return { ...r, rows };
    });

  const writeProps = async (row: BaseRow, updates: Record<string, unknown>) => {
    try {
      for (const [key, value] of Object.entries(updates)) await setProperty(vault, row.path, key, value);
      patchRow(row.path, updates);
    } catch (e) {
      setError(String(e));
      await load(false); // la riga può essere cambiata: si riallinea con il disco
    }
  };

  const commit = (row: BaseRow, col: BaseColumn, value: unknown) => writeProps(row, { [col.key]: value });

  const moveCard = (row: BaseRow, updates: Record<string, string | null>) => writeProps(row, updates);

  const createOption = (col: BaseColumn) =>
    basePath ? (name: string) => addBaseOption(vault, basePath, col.key, name) : undefined;

  const createRow = async (name: string) => {
    setNewName(null);
    const clean = name.trim().replace(/\.md$/, "");
    if (!clean) return;
    const folder = result?.new_folder ? `${result.new_folder}/` : "";
    const path = `${vault}/${folder}${clean}.md`;
    await attempt(async () => {
      await createFile(vault, path);
      await writeFile(vault, path, "");
    });
  };

  const createView = async () => {
    if (!basePath || !newView) return;
    const { name, kind } = newView;
    setNewView(null);
    try {
      const index = await addBaseView(vault, basePath, name, kind);
      if (index === view) await load(true);
      else setView(index);
    } catch (e) {
      setError(String(e));
    }
  };

  const columns = result?.columns ?? [];
  const win = rowWindow(viewport.top - HEAD_H, viewport.height, ROW_H, rows.length);
  const isBoard = result?.viewType === "board";
  return (
    <div className="base-host">
      <div className="base-toolbar">
        <Icon name="hash" size={15} />
        <select
          className="base-select"
          title="Database"
          value={basePath ?? ""}
          onChange={(e) => pickBase(e.target.value || null)}
        >
          <option value="">Tutte le note</option>
          {bases.map((b) => (
            <option key={b} value={b}>
              {baseName(b)}
            </option>
          ))}
        </select>
        <span className="canvas-hint">{result ? `${rows.length} righe` : "Lettura note…"}</span>
        {isBoard && result && basePath && (
          <>
            {(
              [
                ["Colonne", result.groupBy, false],
                ["Corsie", result.subGroupBy, true],
              ] as const
            ).map(([label, current, optional]) => (
              <label key={label} className="base-group-pick">
                {label}
                <select
                  className="base-select"
                  value={current ?? ""}
                  onChange={(e) => {
                    const v = e.target.value || null;
                    void attempt(() =>
                      saveBaseGroup(
                        vault,
                        basePath,
                        view,
                        optional ? result.groupBy : v,
                        optional ? v : result.subGroupBy
                      )
                    );
                  }}
                >
                  {(optional || !current) && <option value="">{optional ? "Nessuna" : "Scegli…"}</option>}
                  {/* Un valore del file che non si può usare resta visibile, non si maschera con la prima opzione. */}
                  {current && !result.groupable.some((g) => g.key === current) && (
                    <option value={current} disabled>
                      ⚠ {current}
                    </option>
                  )}
                  {result.groupable.map((g) => (
                    <option key={g.key} value={g.key}>
                      {g.label}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </>
        )}
        <span style={{ flex: 1 }} />
        {basePath &&
          (newName === null ? (
            <button className="navbtn" title="Nuova riga" onClick={() => setNewName("")}>
              <Icon name="plus" size={14} />
            </button>
          ) : (
            <input
              className="base-search"
              autoFocus
              placeholder="Nome della nota…"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void createRow(newName);
                if (e.key === "Escape") setNewName(null);
              }}
              onBlur={() => setNewName(null)}
            />
          ))}
        <button className="navbtn" title="Rileggi" onClick={() => void load(false)}>
          <Icon name="refresh" size={14} />
        </button>
        <input
          className="base-search"
          placeholder="Filtra…"
          value={textFilter}
          onChange={(e) => setTextFilter(e.target.value)}
        />
      </div>

      {basePath && result && (
        <div className="base-tabs">
          {result.views.map((v, i) => (
            <button
              key={i}
              className={`base-tab${i === result.view ? " active" : ""}`}
              onClick={() => setView(i)}
            >
              {v.type === "board" ? "▥" : "▦"} {v.name}
            </button>
          ))}
          {newView === null ? (
            <button className="base-tab" title="Nuova vista" onClick={() => setNewView({ name: "", kind: "table" })}>
              ＋
            </button>
          ) : (
            <span className="base-newview">
              <input
                className="base-search"
                autoFocus
                placeholder="Nome della vista…"
                value={newView.name}
                onChange={(e) => setNewView({ ...newView, name: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void createView();
                  if (e.key === "Escape") setNewView(null);
                }}
              />
              <select
                className="base-select"
                value={newView.kind}
                onChange={(e) => setNewView({ ...newView, kind: e.target.value as "table" | "board" })}
              >
                <option value="table">Tabella</option>
                <option value="board">Board</option>
              </select>
              <button className="navbtn" title="Crea" onClick={() => void createView()}>
                <Icon name="plus" size={14} />
              </button>
              <button className="navbtn" title="Annulla" onClick={() => setNewView(null)}>
                <Icon name="x" size={14} />
              </button>
            </span>
          )}
        </div>
      )}

      {error && <div className="base-error">{error}</div>}

      <div className="base-scroll" ref={scrollRef}>
        {result?.notice ? (
          <div className="base-empty-hint">{result.notice}</div>
        ) : isBoard && result ? (
          <BaseBoard result={{ ...result, rows }} onMove={(r, u) => void moveCard(r, u)} onOpenNote={onOpenNote} />
        ) : (
          <table className="base-table" style={{ width: `max(100%, ${columns.length ? 240 + 160 * (columns.length - 1) : 0}px)` }}>
            <colgroup>
              {columns.map((c, i) => (
                <col key={c.key} style={{ width: i === 0 ? 240 : 160 }} />
              ))}
            </colgroup>
            <thead>
              <tr>
                {columns.map((c) => (
                  <th key={c.key} onClick={() => toggleSort(c.key)}>
                    {c.label} {sort?.key === c.key ? (sort.desc ? "▼" : "▲") : ""}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {win.padTop > 0 && (
                <tr className="base-pad" style={{ height: win.padTop }} aria-hidden>
                  <td colSpan={columns.length} />
                </tr>
              )}
              {rows.slice(win.start, win.end).map((r) => (
                <tr key={r.path} onClick={() => onOpenNote(r.path)}>
                  {columns.map((c) =>
                    c.key === "file.name" ? (
                      <td key={c.key} className="base-name">
                        <Icon name="file" size={13} /> {r.name}
                      </td>
                    ) : c.key === "file.folder" ? (
                      <td key={c.key} className="base-folder">
                        {r.folder}
                      </td>
                    ) : (
                      <td key={c.key} onClick={(e) => c.declared && e.stopPropagation()}>
                        <BaseCell
                          column={c}
                          value={r.values[c.key]}
                          onCommit={(v) => void commit(r, c, v)}
                          onCreateOption={c.declared ? createOption(c) : undefined}
                        />
                      </td>
                    )
                  )}
                </tr>
              ))}
              {win.padBottom > 0 && (
                <tr className="base-pad" style={{ height: win.padBottom }} aria-hidden>
                  <td colSpan={columns.length} />
                </tr>
              )}
            </tbody>
          </table>
        )}
        {result && rows.length === 0 && !isBoard && <div className="tree-empty">Nessuna nota</div>}
        {result && !basePath && columns.length <= 2 && rows.length > 0 && (
          <div className="base-empty-hint">
            Nessuna proprietà trovata. Aggiungi un frontmatter YAML alle note:
            <pre>{"---\nstato: in corso\ntag: progetto\n---"}</pre>
          </div>
        )}
        {basePath && result && !isBoard && (
          <div className="base-empty-hint">
            Le celle si modificano solo per le proprietà con un tipo dichiarato nel file{" "}
            <code>{baseName(basePath)}.base</code> (<code>type: select</code>, <code>status</code>, <code>date</code>,{" "}
            <code>number</code>, <code>checkbox</code>, <code>multi_select</code>).
          </div>
        )}
      </div>
    </div>
  );
}
