import { useEffect, useMemo, useRef, useState } from "react";
import Icon from "../shell/Icon";
import { type Column, addCard, moveCard, parse, removeCard, serialize } from "../../lib/kanban";

interface Props {
  content: string;
  onChange: (content: string) => void;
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
        setCols((cs) => moveCard(cs, from, to));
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

  const newCard = (col: number) =>
    setCols((cs) => addCard(cs, col, { text: "Nuova attività", done: false, box: true }));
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
  const dropCard = (col: number, card: number) => setCols((cs) => removeCard(cs, col, card));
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
                  {/* Drag handle: the card text is editable, so a press there edits instead. */}
                  <span className="kanban-grip" title="Trascina per spostare">
                    <Icon name="grip" size={18} />
                  </span>
                  <input
                    type="checkbox"
                    checked={card.done}
                    onChange={() => toggleCard(ci, di)}
                  />
                  <textarea
                    className="kanban-card-text"
                    rows={1}
                    value={card.text}
                    // A card is one Markdown line: a newline would split it or hide text in the note.
                    onChange={(e) => editCard(ci, di, e.target.value.replace(/\s*\n\s*/g, " "))}
                    onKeyDown={(e) => {
                      if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
                      e.preventDefault();
                      e.currentTarget.blur();
                    }}
                  />
                  <button className="kanban-x" onClick={() => dropCard(ci, di)}>
                    <Icon name="x" size={11} />
                  </button>
                </div>
              ))}
            </div>
            <button className="kanban-add" onClick={() => newCard(ci)}>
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
