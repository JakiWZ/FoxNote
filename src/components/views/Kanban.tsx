import { useEffect, useMemo, useRef, useState } from "react";
import Icon from "../shell/Icon";

interface Props {
  content: string;
  onChange: (content: string) => void;
}

interface Card {
  text: string;
  done: boolean;
}
interface Column {
  title: string;
  cards: Card[];
}

// Parse a note into a board: `## Heading` = column, `- ` / `- [ ]` = card.
// Any preamble before the first heading is preserved verbatim on save.
function parse(content: string): { preamble: string; cols: Column[] } {
  const lines = content.split("\n");
  const cols: Column[] = [];
  const preamble: string[] = [];
  let cur: Column | null = null;
  for (const line of lines) {
    const h = line.match(/^##\s+(.*)$/);
    if (h) {
      cur = { title: h[1].trim(), cards: [] };
      cols.push(cur);
      continue;
    }
    const item = line.match(/^\s*-\s+(?:\[( |x|X)\]\s+)?(.*)$/);
    if (item && cur) {
      cur.cards.push({ text: item[2].trim(), done: (item[1] ?? "").toLowerCase() === "x" });
    } else if (!cur && line.trim()) {
      preamble.push(line);
    }
  }
  return { preamble: preamble.join("\n"), cols };
}

function serialize(preamble: string, cols: Column[]): string {
  let out = preamble ? preamble + "\n\n" : "";
  out += cols
    .map(
      (c) =>
        `## ${c.title}\n\n` +
        c.cards.map((card) => `- [${card.done ? "x" : " "}] ${card.text}`).join("\n")
    )
    .join("\n\n");
  return out + "\n";
}

export default function Kanban({ content, onChange }: Props) {
  const parsed = useMemo(() => parse(content), [content]);
  const [preamble, setPreamble] = useState(parsed.preamble);
  const [cols, setCols] = useState<Column[]>(parsed.cols);
  const [drag, setDrag] = useState<{ col: number; card: number } | null>(null);
  const dragRef = useRef<{ col: number; card: number } | null>(null);
  const overRef = useRef<number | null>(null);
  const [over, setOver] = useState<number | null>(null);

  // Push serialized markdown up whenever the board changes.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    onChange(serialize(preamble, cols));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cols]);

  // Sync incoming `content` into local state. Bug fix: previously the board
  // was captured once on mount, so external edits (git pull, another editor)
  // or reopening the same note left the user editing a stale board. The guard
  // compares the parsed payload against the current local state, so our own
  // onChange echo (which round-trips through serialize to the same value) does
  // not trigger a redundant overwrite — only genuine external changes do.
  useEffect(() => {
    const incoming = JSON.stringify(parsed);
    const current = JSON.stringify({ preamble, cols });
    if (incoming === current) return;
    setPreamble(parsed.preamble);
    setCols(parsed.cols);
    // Suppress the redundant "first edit" save that this sync would schedule.
    first.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [content]);

  const startDrag = (col: number, card: number, e: React.MouseEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    dragRef.current = { col, card };
    setDrag({ col, card });
    const move = (ev: MouseEvent) => {
      const el = document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null;
      const colEl = el?.closest("[data-kcol]") as HTMLElement | null;
      const idx = colEl ? Number(colEl.getAttribute("data-kcol")) : null;
      overRef.current = idx;
      setOver(idx);
    };
    const up = () => {
      const from = dragRef.current;
      const to = overRef.current;
      if (from && to !== null && to !== from.col) {
        setCols((cs) => {
          const next = cs.map((c) => ({ ...c, cards: [...c.cards] }));
          const [moved] = next[from.col].cards.splice(from.card, 1);
          next[to].cards.push(moved);
          return next;
        });
      }
      dragRef.current = null;
      overRef.current = null;
      setDrag(null);
      setOver(null);
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };

  const addCard = (col: number) =>
    setCols((cs) =>
      cs.map((c, i) =>
        i === col ? { ...c, cards: [...c.cards, { text: "Nuova attività", done: false }] } : c
      )
    );
  const editCard = (col: number, card: number, text: string) =>
    setCols((cs) =>
      cs.map((c, i) =>
        i === col
          ? { ...c, cards: c.cards.map((cc, j) => (j === card ? { ...cc, text } : cc)) }
          : c
      )
    );
  const toggleCard = (col: number, card: number) =>
    setCols((cs) =>
      cs.map((c, i) =>
        i === col
          ? { ...c, cards: c.cards.map((cc, j) => (j === card ? { ...cc, done: !cc.done } : cc)) }
          : c
      )
    );
  const removeCard = (col: number, card: number) =>
    setCols((cs) =>
      cs.map((c, i) => (i === col ? { ...c, cards: c.cards.filter((_, j) => j !== card) } : c))
    );
  const addColumn = () =>
    setCols((cs) => [...cs, { title: `Colonna ${cs.length + 1}`, cards: [] }]);
  const renameColumn = (col: number, title: string) =>
    setCols((cs) => cs.map((c, i) => (i === col ? { ...c, title } : c)));
  const removeColumn = (col: number) =>
    setCols((cs) => cs.filter((_, i) => i !== col));

  return (
    <div className="kanban-host">
      <div className="kanban-board">
        {cols.map((c, ci) => (
          <div
            key={ci}
            className={"kanban-col" + (over === ci ? " over" : "")}
            data-kcol={ci}
          >
            <div className="kanban-col-head">
              <input
                className="kanban-title"
                value={c.title}
                onChange={(e) => renameColumn(ci, e.target.value)}
              />
              <span className="kanban-count">{c.cards.length}</span>
              <button className="kanban-x" title="Elimina colonna" onClick={() => removeColumn(ci)}>
                <Icon name="x" size={12} />
              </button>
            </div>
            <div className="kanban-cards">
              {c.cards.map((card, di) => (
                <div
                  key={di}
                  className={
                    "kanban-card" +
                    (card.done ? " done" : "") +
                    (drag && drag.col === ci && drag.card === di ? " dragging" : "")
                  }
                  onMouseDown={(e) => {
                    // Ignore drags that start on the checkbox / textarea / buttons.
                    if ((e.target as HTMLElement).closest("input,textarea,button")) return;
                    startDrag(ci, di, e);
                  }}
                >
                  <input
                    type="checkbox"
                    checked={card.done}
                    onChange={() => toggleCard(ci, di)}
                  />
                  <textarea
                    className="kanban-card-text"
                    rows={1}
                    value={card.text}
                    onChange={(e) => editCard(ci, di, e.target.value)}
                  />
                  <button className="kanban-x" onClick={() => removeCard(ci, di)}>
                    <Icon name="x" size={11} />
                  </button>
                </div>
              ))}
            </div>
            <button className="kanban-add" onClick={() => addCard(ci)}>
              <Icon name="plus" size={13} /> Aggiungi
            </button>
          </div>
        ))}
        <button className="kanban-add-col" onClick={addColumn}>
          <Icon name="plus" size={14} /> Colonna
        </button>
      </div>
    </div>
  );
}
