import { useMemo, useState } from "react";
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
  const [dragging, setDragging] = useState<BaseRow | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  if (!board) return null;
  const cardColumns = result.columns.filter(
    (c) => !c.key.startsWith("file.") && c.key !== result.groupBy && c.key !== result.subGroupBy
  );
  const lanes: (BoardGroup | null)[] = board.lanes ?? [null];

  const drop = (e: React.DragEvent, col: BoardGroup, lane: BoardGroup | null) => {
    e.preventDefault();
    setOver(null);
    if (!dragging) return;
    const updates = moveUpdates(board, dragging, col, lane);
    if (Object.keys(updates).length > 0) onMove(dragging, updates);
    setDragging(null);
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
                      onDragOver={(e) => {
                        e.preventDefault();
                        setOver(key);
                      }}
                      onDragLeave={() => setOver((o) => (o === key ? null : o))}
                      onDrop={(e) => drop(e, col, lane)}
                    >
                      {board.cell(col, lane).map((r) => (
                        <div
                          key={r.path}
                          className={`board-card${dragging?.path === r.path ? " board-dragging" : ""}`}
                          draggable
                          onDragStart={(e) => {
                            e.dataTransfer.setData("text/plain", r.path);
                            e.dataTransfer.effectAllowed = "move";
                            setDragging(r);
                          }}
                          onDragEnd={() => {
                            setDragging(null);
                            setOver(null);
                          }}
                          onClick={() => onOpenNote(r.path)}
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
    </div>
  );
}
