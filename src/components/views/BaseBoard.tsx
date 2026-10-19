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
  const [ghost, setGhost] = useState<{ row: BaseRow; x: number; y: number } | null>(null);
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
      if (!p.active && Math.hypot(e.clientX - p.sx, e.clientY - p.sy) > 5) p.active = true;
      if (p.active) setGhost({ row: p.row, x: e.clientX, y: e.clientY });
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
      setGhost(null);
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
                  return (
                    <div
                      key={key}
                      className={`board-cell${over === key ? " board-over" : ""}`}
                      onPointerMove={() => hover(key, col, lane)}
                      onPointerLeave={() => leave(key)}
                    >
                      {board.cell(col, lane).map((r) => (
                        <div
                          key={r.path}
                          className={`board-card${ghost?.row.path === r.path ? " board-dragging" : ""}`}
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
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        );
      })}
      {ghost && (
        <div className="board-ghost" style={{ left: ghost.x + 10, top: ghost.y + 10 }}>
          {ghost.row.name}
        </div>
      )}
    </div>
  );
}
