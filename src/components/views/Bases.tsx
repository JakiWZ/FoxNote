import { useEffect, useMemo, useState } from "react";
import Icon from "../shell/Icon";

interface Props {
  noteNames: [string, string][]; // [name, path]
  vault: string;
  readNote: (path: string) => Promise<string>;
  onOpenNote: (path: string) => void;
}

interface Row {
  name: string;
  path: string;
  folder: string;
  props: Record<string, string>;
}

// Minimal YAML frontmatter parser: the `key: value` block between the
// leading `---` fences. Values are kept as trimmed strings; lists become
// comma-joined text. Good enough to drive a table view.
function parseFrontmatter(content: string): Record<string, string> {
  if (!content.startsWith("---")) return {};
  const end = content.indexOf("\n---", 3);
  if (end === -1) return {};
  const block = content.slice(3, end).trim();
  const out: Record<string, string> = {};
  let lastKey: string | null = null;
  for (const raw of block.split("\n")) {
    const line = raw.replace(/\s+$/, "");
    const listItem = line.match(/^\s*-\s+(.*)$/);
    if (listItem && lastKey) {
      out[lastKey] = out[lastKey] ? `${out[lastKey]}, ${listItem[1]}` : listItem[1];
      continue;
    }
    const m = line.match(/^([A-Za-z0-9_ -]+):\s*(.*)$/);
    if (m) {
      lastKey = m[1].trim();
      out[lastKey] = m[2].trim().replace(/^["']|["']$/g, "");
    }
  }
  return out;
}

export default function Bases({ noteNames, vault, readNote, onOpenNote }: Props) {
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [sortKey, setSortKey] = useState<string>("name");
  const [sortDir, setSortDir] = useState<1 | -1>(1);
  const [folderFilter, setFolderFilter] = useState("");
  const [textFilter, setTextFilter] = useState("");

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    (async () => {
      const result: Row[] = [];
      for (const [name, path] of noteNames) {
        if (path.includes("/.")) continue;
        try {
          const content = await readNote(path);
          const props = parseFrontmatter(content);
          const rel = path.startsWith(vault) ? path.slice(vault.length + 1) : path;
          const folder = rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "/";
          result.push({ name, path, folder, props });
        } catch {
          /* skip unreadable */
        }
      }
      if (!cancelled) {
        setRows(result);
        setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [noteNames, vault, readNote]);

  // Every frontmatter key that appears, in first-seen order.
  const columns = useMemo(() => {
    const seen = new Set<string>();
    const cols: string[] = [];
    for (const r of rows)
      for (const k of Object.keys(r.props))
        if (!seen.has(k)) {
          seen.add(k);
          cols.push(k);
        }
    return cols;
  }, [rows]);

  const folders = useMemo(
    () => [...new Set(rows.map((r) => r.folder))].sort(),
    [rows]
  );

  const view = useMemo(() => {
    let v = rows;
    if (folderFilter) v = v.filter((r) => r.folder === folderFilter);
    if (textFilter.trim()) {
      const t = textFilter.toLowerCase();
      v = v.filter(
        (r) =>
          r.name.toLowerCase().includes(t) ||
          Object.values(r.props).some((val) => val.toLowerCase().includes(t))
      );
    }
    const val = (r: Row) => (sortKey === "name" ? r.name : r.props[sortKey] ?? "");
    return [...v].sort(
      (a, b) => val(a).localeCompare(val(b), undefined, { numeric: true }) * sortDir
    );
  }, [rows, folderFilter, textFilter, sortKey, sortDir]);

  const toggleSort = (key: string) => {
    if (sortKey === key) setSortDir((d) => (d === 1 ? -1 : 1));
    else {
      setSortKey(key);
      setSortDir(1);
    }
  };

  const withProps = rows.filter((r) => Object.keys(r.props).length > 0).length;

  return (
    <div className="base-host">
      <div className="base-toolbar">
        <Icon name="hash" size={15} />
        <strong>Base</strong>
        <span className="canvas-hint">
          {loading
            ? "Lettura note…"
            : `${view.length} note · ${withProps} con proprietà`}
        </span>
        <span style={{ flex: 1 }} />
        <select
          className="base-select"
          value={folderFilter}
          onChange={(e) => setFolderFilter(e.target.value)}
        >
          <option value="">Tutte le cartelle</option>
          {folders.map((f) => (
            <option key={f} value={f}>
              {f}
            </option>
          ))}
        </select>
        <input
          className="base-search"
          placeholder="Filtra…"
          value={textFilter}
          onChange={(e) => setTextFilter(e.target.value)}
        />
      </div>

      <div className="base-scroll">
        <table className="base-table">
          <thead>
            <tr>
              <th onClick={() => toggleSort("name")}>
                Nome {sortKey === "name" ? (sortDir === 1 ? "▲" : "▼") : ""}
              </th>
              <th>Cartella</th>
              {columns.map((c) => (
                <th key={c} onClick={() => toggleSort(c)}>
                  {c} {sortKey === c ? (sortDir === 1 ? "▲" : "▼") : ""}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {view.map((r) => (
              <tr key={r.path} onClick={() => onOpenNote(r.path)}>
                <td className="base-name">
                  <Icon name="file" size={13} /> {r.name}
                </td>
                <td className="base-folder">{r.folder}</td>
                {columns.map((c) => (
                  <td key={c}>{r.props[c] ?? ""}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {!loading && view.length === 0 && (
          <div className="tree-empty">Nessuna nota</div>
        )}
        {!loading && columns.length === 0 && view.length > 0 && (
          <div className="base-empty-hint">
            Nessuna proprietà trovata. Aggiungi un frontmatter YAML alle note:
            <pre>{"---\nstato: in corso\ntag: progetto\n---"}</pre>
          </div>
        )}
      </div>
    </div>
  );
}
