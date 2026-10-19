import { useEffect, useRef, useState } from "react";
import type { BaseColumn } from "../../lib/api";
import OptionPill from "./OptionPill";
import { STATUS_GROUPS, statusGroup } from "./optionColors";

interface Props {
  column: BaseColumn;
  /** select e status: un nome o null; multi-select: una lista. */
  value: string | string[] | null;
  multi: boolean;
  onChange: (next: string | string[] | null) => void;
  /** Aggiunge un'opzione al `.base`. Senza, non si possono creare opzioni dalla cella. */
  onCreate?: (name: string) => Promise<void>;
}

/** Il valore di una select/status/multi-select: pillole, e al clic un elenco
 *  dove cercare, scegliere o creare un'opzione. */
export default function OptionPicker({ column, value, multi, onChange, onCreate }: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [pos, setPos] = useState({ top: 0, left: 0 });
  const root = useRef<HTMLSpanElement>(null);
  const selected = multi ? (Array.isArray(value) ? value : value ? [String(value)] : []) : value ? [String(value)] : [];

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open]);

  const openMenu = (e: React.MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setPos({ top: r.bottom + 4, left: r.left });
    setQuery("");
    setOpen((o) => !o);
  };

  const q = query.trim().toLowerCase();
  const shown = column.options.filter((o) => !q || o.name.toLowerCase().includes(q));
  const canCreate =
    !!onCreate && q !== "" && !column.options.some((o) => o.name.toLowerCase() === q);

  const pick = (name: string) => {
    if (multi) {
      onChange(selected.includes(name) ? selected.filter((x) => x !== name) : [...selected, name]);
    } else {
      onChange(name);
      setOpen(false);
    }
  };
  const create = async () => {
    if (!onCreate) return;
    const name = query.trim();
    try {
      await onCreate(name);
      pick(name);
    } finally {
      setQuery("");
    }
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") setOpen(false);
    if (e.key === "Enter") {
      if (shown.length > 0 && q) pick(shown[0].name);
      else if (canCreate) void create();
    }
  };

  const item = (name: string) => (
    <button key={name} className="opt-item" onClick={() => pick(name)}>
      <OptionPill column={column} name={name} />
      {selected.includes(name) && <span className="opt-check">✓</span>}
    </button>
  );

  return (
    <span className="base-pick" ref={root}>
      <button className="base-pick-trigger" onClick={openMenu}>
        {selected.length === 0 ? (
          <span className="base-pick-empty">—</span>
        ) : (
          selected.map((n) => (
            <OptionPill
              key={n}
              column={column}
              name={n}
              onRemove={multi ? () => onChange(selected.filter((x) => x !== n)) : undefined}
            />
          ))
        )}
      </button>
      {open && (
        <div className="opt-menu" style={{ top: pos.top, left: pos.left }}>
          <input
            className="opt-search"
            autoFocus
            placeholder={onCreate ? "Cerca o crea…" : "Cerca…"}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKey}
          />
          {column.type === "status"
            ? STATUS_GROUPS.map(([g, label]) => {
                const inGroup = shown.filter((o) => statusGroup(o) === g);
                return inGroup.length === 0 ? null : (
                  <div key={g}>
                    <div className="opt-heading">{label}</div>
                    {inGroup.map((o) => item(o.name))}
                  </div>
                );
              })
            : shown.map((o) => item(o.name))}
          {canCreate && (
            <button className="opt-item opt-create" onClick={() => void create()}>
              ＋ Crea «{query.trim()}»
            </button>
          )}
          {!multi && selected.length > 0 && (
            <button
              className="opt-item opt-clear"
              onClick={() => {
                onChange(null);
                setOpen(false);
              }}
            >
              Svuota
            </button>
          )}
          {shown.length === 0 && !canCreate && <div className="opt-empty">Nessuna opzione</div>}
        </div>
      )}
    </span>
  );
}
