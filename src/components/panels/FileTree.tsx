import { useEffect, useMemo, useRef, useState } from "react";
import type { FileNode } from "../../lib/api";
import Icon from "../shell/Icon";
import { rowWindow } from "../../lib/virtual";

interface Props {
  nodes: FileNode[];
  activePath: string | null;
  onOpen: (path: string) => void;
  onContextMenu: (node: FileNode, x: number, y: number) => void;
  onMove: (from: string, toDir: string) => void;
  /** Percorsi delle note cifrate, per il lucchetto. */
  encrypted?: Set<string>;
}

// Shared drag/open state passed to every row.
interface Ctx {
  activePath: string | null;
  onOpen: (p: string) => void;
  onContextMenu: (n: FileNode, x: number, y: number) => void;
  openPaths: Set<string>;
  toggleOpen: (p: string) => void;
  startDrag: (path: string, e: React.MouseEvent) => void;
  overPath: string | null;
  dragPath: string | null;
  wasDragging: () => boolean;
  encrypted: Set<string>;
}

// Fixed row height (px) measured in the app: 13px JetBrains Mono line + 3px padding top and bottom.
const ROW_H = 23;
// Indent per nesting level, as the old nested `.tree-children` margin gave.
const INDENT = 12;

interface Row {
  node: FileNode;
  depth: number;
}

// Visible tree in display order: children only of open folders.
function flatten(nodes: FileNode[], openPaths: Set<string>, depth = 0, out: Row[] = []): Row[] {
  for (const node of nodes) {
    out.push({ node, depth });
    if (node.is_dir && openPaths.has(node.path)) flatten(node.children, openPaths, depth + 1, out);
  }
  return out;
}

function TreeRow({ node, depth, ctx }: Row & { ctx: Ctx }) {
  const style = { height: ROW_H, marginLeft: depth * INDENT };
  const onContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    ctx.onContextMenu(node, e.clientX, e.clientY);
  };

  if (node.is_dir) {
    const open = ctx.openPaths.has(node.path);
    return (
      <div
        className={
          "tree-row" +
          (ctx.overPath === node.path ? " drop-target" : "") +
          (ctx.dragPath === node.path ? " dragging" : "")
        }
        style={style}
        data-folder-path={node.path}
        onMouseDown={(e) => ctx.startDrag(node.path, e)}
        onClick={() => {
          if (ctx.wasDragging()) return;
          ctx.toggleOpen(node.path);
        }}
        onContextMenu={onContextMenu}
      >
        <span className="twisty">
          <Icon name={open ? "chevronDown" : "chevronRight"} size={12} />
        </span>
        <span className="icon">
          <Icon name={open ? "folderOpen" : "folder"} size={15} />
        </span>
        <span>{node.name}</span>
      </div>
    );
  }

  return (
    <div
      className={
        "tree-row" +
        (ctx.activePath === node.path ? " active" : "") +
        (ctx.dragPath === node.path ? " dragging" : "")
      }
      style={style}
      onMouseDown={(e) => ctx.startDrag(node.path, e)}
      onClick={() => {
        if (ctx.wasDragging()) return;
        ctx.onOpen(node.path);
      }}
      onContextMenu={onContextMenu}
    >
      <span className="twisty" />
      <span className="icon">
        <Icon name="file" size={14} />
      </span>
      <span>{node.name.replace(/\.md$/, "")}</span>
      {ctx.encrypted.has(node.path) && (
        <span className="tree-lock" title="Nota cifrata">
          <Icon name="lock" size={11} />
        </span>
      )}
    </div>
  );
}

export default function FileTree({
  nodes,
  activePath,
  onOpen,
  onContextMenu,
  onMove,
  encrypted,
}: Props) {
  const [openPaths, setOpenPaths] = useState<Set<string>>(new Set());
  const [dragPath, setDragPath] = useState<string | null>(null);
  const [overPath, setOverPath] = useState<string | null>(null);

  // Refs mirror state so the window listeners always read fresh values.
  const candidate = useRef<{ path: string; x: number; y: number } | null>(null);
  const dragRef = useRef<string | null>(null);
  const overRef = useRef<string | null>(null);
  const draggedFlag = useRef(false);

  // The sidebar body that hosts the tree is the scroller; the tree is its only child.
  const listRef = useRef<HTMLDivElement | null>(null);
  const [viewport, setViewport] = useState({ top: 0, height: 600 });
  const empty = nodes.length === 0;
  useEffect(() => {
    const el = listRef.current?.parentElement;
    if (!el) return;
    let frame = 0;
    const read = () => {
      frame = 0;
      setViewport((v) => (v.top === el.scrollTop && v.height === el.clientHeight ? v : { top: el.scrollTop, height: el.clientHeight }));
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(read);
    };
    read();
    el.addEventListener("scroll", schedule, { passive: true });
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    ro?.observe(el);
    return () => {
      el.removeEventListener("scroll", schedule);
      ro?.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [empty]);

  const toggleOpen = (p: string) =>
    setOpenPaths((s) => {
      const n = new Set(s);
      if (n.has(p)) n.delete(p);
      else n.add(p);
      return n;
    });

  // Pointer-based drag & drop — reliable inside WKWebView where the native
  // HTML5 drag events are flaky. A drag begins only after the pointer moves
  // past a small threshold, so plain clicks still open notes / toggle folders.
  useEffect(() => {
    const move = (e: MouseEvent) => {
      const c = candidate.current;
      if (!c) return;
      if (!dragRef.current) {
        if (Math.hypot(e.clientX - c.x, e.clientY - c.y) < 5) return;
        dragRef.current = c.path;
        draggedFlag.current = true;
        setDragPath(c.path);
      }
      const el = document.elementFromPoint(
        e.clientX,
        e.clientY
      ) as HTMLElement | null;
      const row = el?.closest("[data-folder-path]") as HTMLElement | null;
      const p = row?.getAttribute("data-folder-path") ?? null;
      const target = p && p !== dragRef.current ? p : null;
      overRef.current = target;
      setOverPath(target);
    };
    const up = () => {
      if (dragRef.current && overRef.current) {
        const to = overRef.current;
        onMove(dragRef.current, to);
        setOpenPaths((s) => new Set(s).add(to)); // reveal the destination
      }
      candidate.current = null;
      dragRef.current = null;
      overRef.current = null;
      setDragPath(null);
      setOverPath(null);
      // Let the pending click read the flag, then reset it.
      setTimeout(() => {
        draggedFlag.current = false;
      }, 0);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
    return () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    };
  }, [onMove]);

  const ctx: Ctx = {
    activePath,
    onOpen,
    onContextMenu,
    openPaths,
    toggleOpen,
    startDrag: (path, e) => {
      if (e.button !== 0) return;
      e.preventDefault(); // avoid text selection while dragging
      candidate.current = { path, x: e.clientX, y: e.clientY };
    },
    overPath,
    dragPath,
    wasDragging: () => draggedFlag.current,
    encrypted: encrypted ?? new Set(),
  };

  const rows = useMemo(() => flatten(nodes, openPaths), [nodes, openPaths]);
  const win = rowWindow(viewport.top, viewport.height, ROW_H, rows.length);

  if (nodes.length === 0) {
    return <div className="tree-empty">Cartella vuota</div>;
  }
  return (
    <div ref={listRef} style={{ paddingTop: win.padTop, paddingBottom: win.padBottom }}>
      {rows.slice(win.start, win.end).map((r) => (
        <TreeRow key={r.node.path} node={r.node} depth={r.depth} ctx={ctx} />
      ))}
    </div>
  );
}
