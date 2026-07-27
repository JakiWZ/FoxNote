import { useEffect, useRef, useState } from "react";
import type { FileNode } from "../../lib/api";
import Icon from "../shell/Icon";

interface Props {
  nodes: FileNode[];
  activePath: string | null;
  onOpen: (path: string) => void;
  onContextMenu: (node: FileNode, x: number, y: number) => void;
  onMove: (from: string, toDir: string) => void;
  /** Percorsi delle note cifrate, per il lucchetto. */
  encrypted?: Set<string>;
}

// Shared drag/open state passed down the recursive tree.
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

function TreeItem({ node, ctx }: { node: FileNode; ctx: Ctx }) {
  const open = ctx.openPaths.has(node.path);

  if (node.is_dir) {
    return (
      <div className="tree-item">
        <div
          className={
            "tree-row" +
            (ctx.overPath === node.path ? " drop-target" : "") +
            (ctx.dragPath === node.path ? " dragging" : "")
          }
          data-folder-path={node.path}
          onMouseDown={(e) => ctx.startDrag(node.path, e)}
          onClick={() => {
            if (ctx.wasDragging()) return;
            ctx.toggleOpen(node.path);
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            ctx.onContextMenu(node, e.clientX, e.clientY);
          }}
        >
          <span className="twisty">
            <Icon name={open ? "chevronDown" : "chevronRight"} size={12} />
          </span>
          <span className="icon">
            <Icon name={open ? "folderOpen" : "folder"} size={15} />
          </span>
          <span>{node.name}</span>
        </div>
        {open && (
          <div className="tree-children">
            {node.children.map((c) => (
              <TreeItem key={c.path} node={c} ctx={ctx} />
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="tree-item">
      <div
        className={
          "tree-row" +
          (ctx.activePath === node.path ? " active" : "") +
          (ctx.dragPath === node.path ? " dragging" : "")
        }
        onMouseDown={(e) => ctx.startDrag(node.path, e)}
        onClick={() => {
          if (ctx.wasDragging()) return;
          ctx.onOpen(node.path);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          ctx.onContextMenu(node, e.clientX, e.clientY);
        }}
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

  if (nodes.length === 0) {
    return <div className="tree-empty">Cartella vuota</div>;
  }
  return (
    <>
      {nodes.map((n) => (
        <TreeItem key={n.path} node={n} ctx={ctx} />
      ))}
    </>
  );
}
