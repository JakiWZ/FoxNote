import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import Icon from "../shell/Icon";

// Obsidian-compatible .canvas format (JSON Canvas 1.0).
export interface CanvasNode {
  id: string;
  type: "text" | "file";
  text?: string;
  file?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  color?: string;
}
export interface CanvasEdge {
  id: string;
  fromNode: string;
  toNode: string;
  fromSide?: string;
  toSide?: string;
}
export interface CanvasData {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
}

interface Props {
  data: CanvasData;
  dark: boolean;
  noteNames: [string, string][]; // [name, path]
  onSave: (data: CanvasData) => unknown;
  onOpenNote: (path: string) => void;
  /** Set to a function that writes the edit still waiting, e.g. before the app quits. */
  flushRef?: MutableRefObject<(() => unknown) | null>;
}

const uid = () => Math.random().toString(36).slice(2, 10);

// Card accent colours (Obsidian-style palette).
const COLORS = ["#e0574d", "#e0913b", "#e3c43b", "#5ac26a", "#4aa3d6", "#9a6ad6"];

// Centre point of a node in canvas coordinates.
const signature = (d: CanvasData) => JSON.stringify({ nodes: d.nodes, edges: d.edges });

const centre = (n: CanvasNode) => ({ x: n.x + n.width / 2, y: n.y + n.height / 2 });

export default function Canvas({ data, noteNames, onSave, onOpenNote, flushRef }: Props) {
  const [nodes, setNodes] = useState<CanvasNode[]>(data.nodes);
  const [edges, setEdges] = useState<CanvasEdge[]>(data.edges);
  const [pan, setPan] = useState({ x: 200, y: 160 });
  const [zoom, setZoom] = useState(1);
  const [sel, setSel] = useState<string | null>(null);
  const [connectFrom, setConnectFrom] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [picker, setPicker] = useState(false);
  const hostRef = useRef<HTMLDivElement>(null);

  // Persist (debounced) whenever the board differs from what is on disk.
  // Comparing with the saved text, not skipping a "first" run, keeps the
  // user's first edit; onSave comes from a ref so a parent re-render is not a
  // change.
  const dataSig = useMemo(() => signature(data), [data]);
  const savedSig = useRef(dataSig);
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;
  // The edit not yet written: closing the board or quitting writes it at once.
  const pending = useRef<CanvasData | null>(null);
  // Resolves to false when the write failed; the edit then stays pending.
  const flush = useRef(async () => {
    const d = pending.current;
    if (!d) return true;
    pending.current = null;
    const before = savedSig.current;
    savedSig.current = signature(d);
    if ((await onSaveRef.current(d)) !== false) return true;
    pending.current ??= d;
    savedSig.current = before;
    return false;
  });
  useEffect(() => {
    if (signature({ nodes, edges }) === savedSig.current) {
      pending.current = null;
      return;
    }
    pending.current = { nodes, edges };
    const t = setTimeout(flush.current, 500);
    return () => clearTimeout(t);
  }, [nodes, edges]);
  useEffect(() => {
    const write = flush.current;
    if (flushRef) flushRef.current = write;
    return () => {
      if (flushRef?.current === write) flushRef.current = null;
      void write();
    };
  }, [flushRef]);

  // Sync incoming `data` into local edit state. Bug fix: previously only the
  // initial value of `data` was used (the component is keyed by canvasPath in
  // CenterView, so reopening the same board, or an external edit landing while
  // it is mounted, left the editor showing the stale snapshot). `onSave` does
  // not feed back into `data`, so this cannot loop. The serialised signature
  // avoids redundant updates on identity-only re-renders.
  useEffect(() => {
    // What we saved, read back after a vault change: an edit made since must stay.
    if (dataSig === savedSig.current) return;
    savedSig.current = dataSig;
    setNodes(data.nodes);
    setEdges(data.edges);
    // Intentionally keyed on the serialised signature, not on data.nodes /
    // data.edges: we want to sync only when the payload's value changes, not
    // on every identity churn of the parent arrays.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataSig]);

  // Native non-passive wheel listener so preventDefault actually takes effect
  // on ⌘/Ctrl + wheel zoom (React's synthetic onWheel is passive in many
  // setups, making the browser zoom the whole page instead of the canvas).
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const handler = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.1 : 0.9;
      setZoom((z) => Math.max(0.2, Math.min(2.5, z * factor)));
    };
    host.addEventListener("wheel", handler, { passive: false });
    return () => host.removeEventListener("wheel", handler);
  }, []);

  const toCanvas = useCallback(
    (clientX: number, clientY: number) => {
      const rect = hostRef.current!.getBoundingClientRect();
      return {
        x: (clientX - rect.left - pan.x) / zoom,
        y: (clientY - rect.top - pan.y) / zoom,
      };
    },
    [pan, zoom]
  );

  const updateNode = (id: string, patch: Partial<CanvasNode>) =>
    setNodes((ns) => ns.map((n) => (n.id === id ? { ...n, ...patch } : n)));

  const addText = () => {
    const c = toCanvas(
      (hostRef.current?.clientWidth ?? 800) / 2 + (hostRef.current?.getBoundingClientRect().left ?? 0),
      (hostRef.current?.clientHeight ?? 600) / 2 + (hostRef.current?.getBoundingClientRect().top ?? 0)
    );
    const node: CanvasNode = {
      id: uid(),
      type: "text",
      text: "",
      x: Math.round(c.x - 110),
      y: Math.round(c.y - 40),
      width: 220,
      height: 90,
    };
    setNodes((ns) => [...ns, node]);
    setEditing(node.id);
    setSel(node.id);
  };

  const addFile = (path: string, name: string) => {
    const c = toCanvas(
      (hostRef.current?.clientWidth ?? 800) / 2 + (hostRef.current?.getBoundingClientRect().left ?? 0),
      (hostRef.current?.clientHeight ?? 600) / 2 + (hostRef.current?.getBoundingClientRect().top ?? 0)
    );
    setNodes((ns) => [
      ...ns,
      {
        id: uid(),
        type: "file",
        file: path,
        text: name,
        x: Math.round(c.x - 130),
        y: Math.round(c.y - 80),
        width: 260,
        height: 160,
      },
    ]);
    setPicker(false);
  };

  const removeNode = (id: string) => {
    setNodes((ns) => ns.filter((n) => n.id !== id));
    setEdges((es) => es.filter((e) => e.fromNode !== id && e.toNode !== id));
    setSel(null);
  };

  // ---- Pan (drag background) & zoom (wheel) ----
  const panDrag = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    setSel(null);
    setConnectFrom(null);
    const start = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y };
    const move = (ev: MouseEvent) =>
      setPan({ x: start.px + (ev.clientX - start.x), y: start.py + (ev.clientY - start.y) });
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };

  const onWheel = (e: React.WheelEvent) => {
    // Pan on plain wheel. Zoom on ⌘/Ctrl + wheel is handled by the native
    // non-passive listener above (so preventDefault actually works); here we
    // only need to avoid also panning while zooming.
    if (e.ctrlKey || e.metaKey) return;
    setPan((p) => ({ x: p.x - e.deltaX, y: p.y - e.deltaY }));
  };

  // ---- Node drag ----
  const nodeDrag = (e: React.MouseEvent, node: CanvasNode) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    setSel(node.id);
    if (connectFrom) {
      if (connectFrom !== node.id) {
        setEdges((es) => [
          ...es,
          { id: uid(), fromNode: connectFrom, toNode: node.id },
        ]);
      }
      setConnectFrom(null);
      return;
    }
    const start = { x: e.clientX, y: e.clientY, nx: node.x, ny: node.y };
    const move = (ev: MouseEvent) =>
      updateNode(node.id, {
        x: Math.round(start.nx + (ev.clientX - start.x) / zoom),
        y: Math.round(start.ny + (ev.clientY - start.y) / zoom),
      });
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };

  const resizeDrag = (e: React.MouseEvent, node: CanvasNode) => {
    e.stopPropagation();
    const start = { x: e.clientX, y: e.clientY, w: node.width, h: node.height };
    const move = (ev: MouseEvent) =>
      updateNode(node.id, {
        width: Math.max(120, Math.round(start.w + (ev.clientX - start.x) / zoom)),
        height: Math.max(60, Math.round(start.h + (ev.clientY - start.y) / zoom)),
      });
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };

  // Delete selected node with Backspace/Delete (unless editing text).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (editing) return;
      if ((e.key === "Backspace" || e.key === "Delete") && sel) {
        e.preventDefault();
        removeNode(sel);
      }
      if (e.key === "Escape") setConnectFrom(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sel, editing]);

  return (
    <div className="canvas-host" ref={hostRef} onMouseDown={panDrag} onWheel={onWheel}>
      <div className="canvas-toolbar">
        <button onClick={addText} title="Aggiungi scheda di testo">
          <Icon name="plus" size={14} /> Testo
        </button>
        <button onClick={() => setPicker(true)} title="Aggiungi nota">
          <Icon name="file" size={14} /> Nota
        </button>
        <span className="canvas-hint">
          {connectFrom
            ? "Clicca la scheda di destinazione (Esc per annullare)"
            : "Per collegare: seleziona una scheda e premi la catena · ⌘+rotella per zoom"}
        </span>
        <span style={{ flex: 1 }} />
        <button onClick={() => setZoom((z) => Math.min(2.5, z * 1.1))}>+</button>
        <button onClick={() => setZoom((z) => Math.max(0.2, z * 0.9))}>−</button>
        <button onClick={() => { setZoom(1); setPan({ x: 200, y: 160 }); }} title="Reimposta vista">
          {Math.round(zoom * 100)}%
        </button>
      </div>

      <div
        className="canvas-plane"
        style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
      >
        {/* Edges */}
        <svg className="canvas-edges" style={{ overflow: "visible" }}>
          {edges.map((edge) => {
            const a = nodes.find((n) => n.id === edge.fromNode);
            const b = nodes.find((n) => n.id === edge.toNode);
            if (!a || !b) return null;
            const p1 = centre(a);
            const p2 = centre(b);
            return (
              <g key={edge.id}>
                <line
                  x1={p1.x}
                  y1={p1.y}
                  x2={p2.x}
                  y2={p2.y}
                  stroke="var(--accent)"
                  strokeWidth={2}
                  markerEnd="url(#arrow)"
                />
              </g>
            );
          })}
          <defs>
            <marker
              id="arrow"
              markerWidth="10"
              markerHeight="10"
              refX="8"
              refY="3"
              orient="auto"
            >
              <path d="M0,0 L8,3 L0,6 Z" fill="var(--accent)" />
            </marker>
          </defs>
        </svg>

        {/* Nodes */}
        {nodes.map((node) => (
          <div
            key={node.id}
            className={
              "canvas-node" +
              (sel === node.id ? " selected" : "") +
              (connectFrom && connectFrom !== node.id ? " connectable" : "")
            }
            style={{
              left: node.x,
              top: node.y,
              width: node.width,
              height: node.height,
              borderTop: node.color ? `4px solid ${node.color}` : undefined,
            }}
            onMouseDown={(e) => nodeDrag(e, node)}
            onDoubleClick={(e) => {
              e.stopPropagation();
              if (node.type === "file" && node.file) onOpenNote(node.file);
              else setEditing(node.id);
            }}
          >
            {node.type === "file" ? (
              <div className="canvas-file">
                <div className="canvas-file-title">
                  <Icon name="file" size={13} /> {node.text}
                </div>
                <div className="canvas-file-hint">Doppio click per aprire</div>
              </div>
            ) : editing === node.id ? (
              <textarea
                autoFocus
                className="canvas-text-edit"
                value={node.text}
                placeholder="Scrivi qui"
                onMouseDown={(e) => e.stopPropagation()}
                onChange={(e) => updateNode(node.id, { text: e.target.value })}
                onBlur={() => setEditing(null)}
              />
            ) : (
              <div className="canvas-text">{node.text || <span className="canvas-placeholder">Scrivi qui</span>}</div>
            )}

            {sel === node.id && (
              <div className="canvas-node-actions" onMouseDown={(e) => e.stopPropagation()}>
                {COLORS.map((col) => (
                  <button
                    key={col}
                    className="canvas-swatch"
                    style={{ background: col }}
                    title="Colore"
                    onClick={() =>
                      updateNode(node.id, { color: node.color === col ? undefined : col })
                    }
                  />
                ))}
                <button title="Collega" onClick={() => setConnectFrom(node.id)}>
                  <Icon name="link" size={12} />
                </button>
                <button title="Elimina" onClick={() => removeNode(node.id)}>
                  <Icon name="trash" size={12} />
                </button>
              </div>
            )}
            {sel === node.id && (
              <div
                className="canvas-resize"
                onMouseDown={(e) => resizeDrag(e, node)}
              />
            )}
          </div>
        ))}
      </div>

      {nodes.length > 0 && <Minimap nodes={nodes} />}

      {picker && (
        <NotePicker
          notes={noteNames}
          onPick={addFile}
          onClose={() => setPicker(false)}
        />
      )}
    </div>
  );
}

// Small overview of the whole board in the bottom-right corner.
function Minimap({ nodes }: { nodes: CanvasNode[] }) {
  const W = 160;
  const H = 110;
  const pad = 40;
  const minX = Math.min(...nodes.map((n) => n.x)) - pad;
  const minY = Math.min(...nodes.map((n) => n.y)) - pad;
  const maxX = Math.max(...nodes.map((n) => n.x + n.width)) + pad;
  const maxY = Math.max(...nodes.map((n) => n.y + n.height)) + pad;
  const scale = Math.min(W / (maxX - minX), H / (maxY - minY));
  return (
    <div className="canvas-minimap" style={{ width: W, height: H }}>
      {nodes.map((n) => (
        <div
          key={n.id}
          className="canvas-minimap-node"
          style={{
            left: (n.x - minX) * scale,
            top: (n.y - minY) * scale,
            width: Math.max(2, n.width * scale),
            height: Math.max(2, n.height * scale),
            background: n.color || "var(--accent)",
          }}
        />
      ))}
    </div>
  );
}

function NotePicker({
  notes,
  onPick,
  onClose,
}: {
  notes: [string, string][];
  onPick: (path: string, name: string) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const filtered = notes
    .filter(([n]) => n.toLowerCase().includes(q.toLowerCase()))
    .slice(0, 60);
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="settings-modal" style={{ maxWidth: 420 }} onClick={(e) => e.stopPropagation()}>
        <h2 style={{ fontSize: 15 }}>Aggiungi una nota alla lavagna</h2>
        <input
          autoFocus
          className="dialog-input"
          placeholder="Cerca nota…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <div style={{ maxHeight: "40vh", overflowY: "auto", marginTop: 8 }}>
          {filtered.map(([name, path]) => (
            <div key={path} className="tree-row" onClick={() => onPick(path, name)}>
              <span className="icon">
                <Icon name="file" size={14} />
              </span>
              <span>{name}</span>
            </div>
          ))}
          {filtered.length === 0 && <div className="tree-empty">Nessuna nota</div>}
        </div>
      </div>
    </div>
  );
}
