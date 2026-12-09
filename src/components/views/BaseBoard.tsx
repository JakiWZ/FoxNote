import { useEffect, useMemo, useRef, useState } from "react";
import type { BaseColumn, BaseResult, BaseRow } from "../../lib/api";
import { display } from "./BaseCell";
import { buildBoard, moveUpdates, type BoardGroup } from "./boardModel";
import OptionPill from "./OptionPill";

interface Props {
  result: BaseResult;
  /** Scrive le proprietà cambiate dal trascinamento di una carta. */
  onMove: (row: BaseRow, updates: Record<string, string | null>) => void;
  onOpenNote: (path: string) => void;
}

/** Cards drawn per cell at first: a board of 10k notes took ~2 s to draw. */
const CELL_PAGE = 60;

/** Una proprietà sulla carta: pillola per le opzioni, testo per il resto. */
function CardValue({ column, value }: { column: BaseColumn; value: unknown }) {
  if (value === null || value === undefined || value === "" || (Array.isArray(value) && value.length === 0)) {
    return null;
  }
  if (column.type === "select" || column.type === "status") {
    return <OptionPill column={column} name={display(value)} />;
  }
  if (column.type === "multi_select") {
    const items = Array.isArray(value) ? value : [value];
    return (
      <>
        {items.map((v) => (
          <OptionPill key={display(v)} column={column} name={display(v)} />
        ))}
      </>
    );
  }
  if (column.type === "checkbox") return value === true ? <span className="board-prop">✓ {column.label}</span> : null;
  return <span className="board-prop">{display(value)}</span>;
}

/** Colonne per una proprietà select o status, corsie per un'altra; trascinare
 *  una carta in un'altra cella scrive le proprietà. */
export default function BaseBoard({ result, onMove, onOpenNote }: Props) {
  const board = useMemo(() => buildBoard(result), [result]);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [over, setOver] = useState<string | null>(null);
  // Il trascinamento usa i pointer events, non il drag HTML5: questo non è affidabile
  // nelle webview (su Windows Tauri lo disattiva) e non si può simulare nei test.
  // The ghost follows the pointer through its own style, not through state:
  // a state update per move redrew every card of the board.
  const [dragged, setDragged] = useState<BaseRow | null>(null);
  const ghostAt = useRef({ x: 0, y: 0 });
  const ghostRef = useRef<HTMLDivElement | null>(null);
  const placeGhost = (el: HTMLDivElement | null) => {
    ghostRef.current = el;
    if (el) {
      el.style.left = `${ghostAt.current.x + 10}px`;
      el.style.top = `${ghostAt.current.y + 10}px`;
    }
  };
  // Cards drawn per cell; the rest wait for "Mostra altre".
  const [shown, setShown] = useState<Map<string, number>>(new Map());
  const press = useRef<{ row: BaseRow; sx: number; sy: number; active: boolean } | null>(null);
  const target = useRef<{ key: string; col: BoardGroup; lane: BoardGroup | null } | null>(null);
  const justDragged = useRef(false);
  const boardRef = useRef(board);
  boardRef.current = board;
  const onMoveRef = useRef(onMove);
  onMoveRef.current = onMove;
  const [pressed, setPressed] = useState(false);

  useEffect(() => {
    if (!pressed) return;
    const move = (e: MouseEvent) => {
      const p = press.current;
      if (!p) return;
      if (!p.active && Math.hypot(e.clientX - p.sx, e.clientY - p.sy) > 5) {
        p.active = true;
        setDragged(p.row);
      }
      if (!p.active) return;
      ghostAt.current = { x: e.clientX, y: e.clientY };
      placeGhost(ghostRef.current);
    };
    const up = () => {
      const p = press.current;
      const t = target.current;
      press.current = null;
      target.current = null;
      justDragged.current = p?.active ?? false;
      if (p?.active && t && boardRef.current) {
        const updates = moveUpdates(boardRef.current, p.row, t.col, t.lane);
        if (Object.keys(updates).length > 0) onMoveRef.current(p.row, updates);
      }
      setDragged(null);
      setOver(null);
      setPressed(false);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
  }, [pressed]);

  if (!board) return null;
  const cardColumns = result.columns.filter(
    (c) => !c.key.startsWith("file.") && c.key !== result.groupBy && c.key !== result.subGroupBy
  );
  const lanes: (BoardGroup | null)[] = board.lanes ?? [null];

  const hover = (key: string, col: BoardGroup, lane: BoardGroup | null) => {
    if (!press.current?.active) return;
    target.current = { key, col, lane };
    setOver(key);
  };
  const leave = (key: string) => {
    if (target.current?.key !== key) return;
    target.current = null;
    setOver(null);
  };

  return (
    <div className="board">
      <div className="board-row board-heads">
        {board.columns.map((col) => (
          <div key={col.id} className="board-head">
            {col.value === null ? (
              <span className="board-none">{col.label}</span>
            ) : (
              <OptionPill column={board.groupColumn} name={col.label} />
            )}
          </div>
        ))}
      </div>
      {lanes.map((lane) => {
        const laneId = lane?.id ?? "";
        const shut = collapsed.has(laneId);
        const count = board.columns.reduce((n, col) => n + board.cell(col, lane).length, 0);
        return (
          <section key={laneId || "single"} className="board-lane">
            {lane && board.laneColumn && (
              <button
                className="board-lane-head"
                onClick={() =>
                  setCollapsed((s) => {
                    const next = new Set(s);
                    if (next.has(laneId)) next.delete(laneId);
                    else next.add(laneId);
                    return next;
                  })
                }
              >
                <span>{shut ? "▶" : "▼"}</span>
                {lane.value === null ? (
                  <span className="board-none">{lane.label}</span>
                ) : (
                  <OptionPill column={board.laneColumn} name={lane.label} />
                )}
                <span className="board-count">{count}</span>
              </button>
            )}
            {!shut && (
              <div className="board-row">
                {board.columns.map((col) => {
                  const key = `${col.id}|${laneId}`;
                  const rows = board.cell(col, lane);
                  const limit = shown.get(key) ?? CELL_PAGE;
                  const hidden = rows.length - limit;
                  return (
                    <div
                      key={key}
                      className={`board-cell${over === key ? " board-over" : ""}`}
                      onPointerMove={() => hover(key, col, lane)}
                      onPointerLeave={() => leave(key)}
                    >
                      {rows.slice(0, limit).map((r) => (
                        <div
                          key={r.path}
                          className={`board-card${dragged?.path === r.path ? " board-dragging" : ""}`}
                          onPointerDown={(e) => {
                            if (e.button !== 0) return;
                            press.current = { row: r, sx: e.clientX, sy: e.clientY, active: false };
                            setPressed(true);
                          }}
                          onClick={() => {
                            // Un trascinamento che finisce sulla carta non è un clic.
                            if (justDragged.current) justDragged.current = false;
                            else onOpenNote(r.path);
                          }}
                        >
                          <div className="board-title">{r.name}</div>
                          <div className="board-props">
                            {cardColumns.map((c) => (
                              <CardValue key={c.key} column={c} value={r.values[c.key]} />
                            ))}
                          </div>
                        </div>
                      ))}
                      {hidden > 0 && (
                        <button
                          className="board-more"
                          onClick={() => setShown((m) => new Map(m).set(key, limit + CELL_PAGE))}
                        >
                          Mostra altre {Math.min(CELL_PAGE, hidden)} ({hidden} nascoste)
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        );
      })}
      {dragged && (
        <div ref={placeGhost} className="board-ghost">
          {dragged.name}
        </div>
      )}
    </div>
  );
}
