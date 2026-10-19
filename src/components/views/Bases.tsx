import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Icon from "../shell/Icon";
import BaseCell, { display } from "./BaseCell";
import {
  createFile,
  listBases,
  queryBase,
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

const baseName = (p: string) => p.slice(p.lastIndexOf("/") + 1).replace(/\.base$/, "");

/** Il valore di una riga per una colonna, come stringa o numero ordinabile. */
function cellValue(r: BaseRow, c: BaseColumn): string | number {
  if (c.key === "file.name") return r.name;
  if (c.key === "file.folder") return r.folder;
  const v = r.values[c.key];
  if (c.type === "number") return typeof v === "number" ? v : Number.NEGATIVE_INFINITY;
  if (c.type === "checkbox") return v === true ? 1 : 0;
  return display(v);
}

/** Tabella di un database: le note come righe, le proprietà come colonne. */
export default function Bases({ noteNames, vault, onOpenNote }: Props) {
  const [bases, setBases] = useState<string[]>([]);
  const [basePath, setBasePath] = useState<string | null>(null);
  const [result, setResult] = useState<BaseResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sort, setSort] = useState<{ key: string; desc: boolean } | null>(null);
  const [textFilter, setTextFilter] = useState("");
  const [newName, setNewName] = useState<string | null>(null);
  const request = useRef(0);

  const load = useCallback(
    async (initSort: boolean) => {
      const id = ++request.current;
      try {
        const [list, res] = await Promise.all([listBases(vault), queryBase(vault, basePath)]);
        if (id !== request.current) return; // è arrivata una richiesta più recente
        setBases(list);
        setResult(res);
        setError(null);
        if (initSort) setSort(res.sort);
      } catch (e) {
        if (id === request.current) setError(String(e));
      }
    },
    [vault, basePath]
  );

  // Cambio di database: ordinamento da quello salvato nel file.
  useEffect(() => {
    setResult(null);
    void load(true);
  }, [basePath, vault]); // eslint-disable-line react-hooks/exhaustive-deps
  // Cambio delle note: si rilegge senza toccare l'ordinamento scelto.
  useEffect(() => {
    void load(false);
  }, [noteNames]); // eslint-disable-line react-hooks/exhaustive-deps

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
    return [...v].sort((a, b) => {
      const x = cellValue(a, col);
      const y = cellValue(b, col);
      const c =
        typeof x === "number" && typeof y === "number"
          ? x - y
          : String(x).localeCompare(String(y), undefined, { numeric: true });
      return sort.desc ? -c : c;
    });
  }, [result, textFilter, sort]);

  const toggleSort = (key: string) => {
    const next = sort?.key === key ? { key, desc: !sort.desc } : { key, desc: false };
    setSort(next);
    if (basePath) {
      saveBaseSort(vault, basePath, next.key, next.desc).catch((e) => setError(String(e)));
    }
  };

  const commit = async (row: BaseRow, col: BaseColumn, value: unknown) => {
    try {
      await setProperty(vault, row.path, col.key, value);
      await load(false);
    } catch (e) {
      setError(String(e));
    }
  };

  const createRow = async (name: string) => {
    setNewName(null);
    const clean = name.trim().replace(/\.md$/, "");
    if (!clean) return;
    const folder = result?.new_folder ? `${result.new_folder}/` : "";
    const path = `${vault}/${folder}${clean}.md`;
    try {
      await createFile(vault, path);
      await writeFile(vault, path, "");
      await load(false);
    } catch (e) {
      setError(String(e));
    }
  };

  const columns = result?.columns ?? [];
  return (
    <div className="base-host">
      <div className="base-toolbar">
        <Icon name="hash" size={15} />
        <select
          className="base-select"
          title="Database"
          value={basePath ?? ""}
          onChange={(e) => setBasePath(e.target.value || null)}
        >
          <option value="">Tutte le note</option>
          {bases.map((b) => (
            <option key={b} value={b}>
              {baseName(b)}
            </option>
          ))}
        </select>
        <span className="canvas-hint">{result ? `${rows.length} righe` : "Lettura note…"}</span>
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

      {error && <div className="base-error">{error}</div>}

      <div className="base-scroll">
        <table className="base-table">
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
            {rows.map((r) => (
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
                      <BaseCell column={c} value={r.values[c.key]} onCommit={(v) => void commit(r, c, v)} />
                    </td>
                  )
                )}
              </tr>
            ))}
          </tbody>
        </table>
        {result && rows.length === 0 && <div className="tree-empty">Nessuna nota</div>}
        {result && !basePath && columns.length <= 2 && rows.length > 0 && (
          <div className="base-empty-hint">
            Nessuna proprietà trovata. Aggiungi un frontmatter YAML alle note:
            <pre>{"---\nstato: in corso\ntag: progetto\n---"}</pre>
          </div>
        )}
        {basePath && result && (
          <div className="base-empty-hint">
            Le celle si modificano solo per le proprietà con un tipo dichiarato nel file{" "}
            <code>{baseName(basePath)}.base</code> (<code>type: select</code>, <code>date</code>,{" "}
            <code>number</code>, <code>checkbox</code>, <code>multi_select</code>).
          </div>
        )}
      </div>
    </div>
  );
}
