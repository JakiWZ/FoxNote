import type { BaseColumn } from "../../lib/api";

interface Props {
  column: BaseColumn;
  value: unknown;
  /** Scrive il nuovo valore; `null` svuota la cella (la proprietà esce dal frontmatter). */
  onCommit: (value: unknown) => void;
}

/** Il valore come testo, per le celle in sola lettura. */
export function display(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) return value.map(display).join(", ");
  if (typeof value === "boolean") return value ? "✓" : "";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Una cella di tabella: l'editor giusto per il tipo dichiarato nel `.base`. */
export default function BaseCell({ column, value, onCommit }: Props) {
  // Tipo non dichiarato, o un valore che l'editor del tipo non saprebbe
  // riscrivere senza cambiarlo (data con ora, oggetto): si mostra e basta.
  // Una proprietà assente dalla nota (`undefined`) è una cella vuota, modificabile.
  const scalar = value == null || ["string", "number", "boolean"].includes(typeof value);
  const readOnly =
    !column.declared ||
    (column.type === "date" && typeof value === "string" && value !== "" && !ISO_DAY.test(value)) ||
    (["text", "relation", "number", "select", "date"].includes(column.type) && !scalar);
  if (readOnly) return <>{display(value)}</>;

  // `key` rimonta l'input quando il valore cambia da fuori (ricarica della tabella).
  const key = JSON.stringify(value ?? null);
  const commitText = (el: HTMLInputElement) => {
    if (el.value !== display(value)) onCommit(el.value === "" ? null : el.value);
  };
  const onEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") e.currentTarget.blur();
  };

  switch (column.type) {
    case "checkbox":
      return (
        <input
          type="checkbox"
          checked={value === true}
          onChange={(e) => onCommit(e.target.checked)}
        />
      );
    case "date":
      return (
        <input
          key={key}
          className="base-cell-input"
          type="date"
          defaultValue={typeof value === "string" ? value : ""}
          // Si scrive all'uscita, non a ogni modifica: il campo nativo cambia a
          // ogni segmento digitato, e la ricarica a metà faceva perdere le cifre.
          onBlur={(e) => {
            const next = e.target.value || null;
            if (next !== (typeof value === "string" && value ? value : null)) onCommit(next);
          }}
          onKeyDown={onEnter}
        />
      );
    case "number":
      return (
        <input
          key={key}
          className="base-cell-input"
          type="number"
          defaultValue={typeof value === "number" ? value : ""}
          onBlur={(e) => {
            const n = e.target.value === "" ? null : Number(e.target.value);
            if (n !== (typeof value === "number" ? value : null)) onCommit(n);
          }}
          onKeyDown={onEnter}
        />
      );
    case "select": {
      const current = typeof value === "string" ? value : "";
      const options = current && !column.options.includes(current) ? [current, ...column.options] : column.options;
      return (
        <select
          className="base-cell-input"
          value={current}
          onChange={(e) => onCommit(e.target.value || null)}
        >
          <option value="">—</option>
          {options.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      );
    }
    case "multi_select": {
      const items = Array.isArray(value) ? value.map(display) : value ? [display(value)] : [];
      const free = column.options.filter((o) => !items.includes(o));
      return (
        <span className="base-chips">
          {items.map((it) => (
            <span key={it} className="base-chip">
              {it}
              <button
                className="base-chip-x"
                title="Togli"
                onClick={() => onCommit(items.filter((x) => x !== it))}
              >
                ×
              </button>
            </span>
          ))}
          {free.length > 0 && (
            <select
              className="base-cell-input base-chip-add"
              value=""
              onChange={(e) => e.target.value && onCommit([...items, e.target.value])}
            >
              <option value="">+</option>
              {free.map((o) => (
                <option key={o} value={o}>
                  {o}
                </option>
              ))}
            </select>
          )}
        </span>
      );
    }
    default:
      return (
        <input
          key={key}
          className="base-cell-input"
          type="text"
          defaultValue={display(value)}
          onBlur={(e) => commitText(e.target)}
          onKeyDown={onEnter}
        />
      );
  }
}
