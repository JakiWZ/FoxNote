import { useEffect, useRef, type ReactNode } from "react";
import {
  forceSimulation,
  forceManyBody,
  forceLink,
  forceCenter,
  forceCollide,
  forceX,
  forceY,
  type SimulationNodeDatum,
} from "d3-force";

export interface GraphNode extends SimulationNodeDatum {
  id: string; // note name (lower-case key)
  label: string;
  path: string;
  /** Set on folder nodes of a grouped graph: how many notes it holds. */
  count?: number;
}
export interface GraphLink {
  source: string | GraphNode;
  target: string | GraphNode;
}

interface Props {
  nodes: GraphNode[];
  links: GraphLink[];
  dark: boolean;
  onOpen: (path: string) => void;
  /** Click on a folder node of a grouped graph. */
  onEnter?: (folder: string) => void;
  /** Called with a "fit all nodes in view" handler, so the parent can wire a button. */
  onFitReady?: (fit: () => void) => void;
  /** Overlay controls, positioned against the graph host. */
  children?: ReactNode;
}

const MIN_ZOOM = 0.1;
const MAX_ZOOM = 5;
/** Pointer travel (screen px) beyond which a mousedown counts as a drag, not a click. */
const CLICK_SLOP = 4;

const BIG_GRAPH = 2000;

// Canvas force-directed graph of note ↔ [[wikilink]] relationships.
// Supports wheel zoom, background pan and node dragging, like Obsidian's graph.
export default function GraphView({
  nodes,
  links,
  dark,
  onOpen,
  onEnter,
  onFitReady,
  children,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // Viewport transform: world → screen is  screen = world * k + t
  const viewRef = useRef({ k: 1, tx: 0, ty: 0 });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d")!;
    const parent = canvas.parentElement!;

    let width = parent.clientWidth;
    let height = parent.clientHeight;
    let dpr = window.devicePixelRatio || 1;

    const resize = () => {
      width = parent.clientWidth;
      height = parent.clientHeight;
      dpr = window.devicePixelRatio || 1;
      canvas.width = Math.max(1, Math.round(width * dpr));
      canvas.height = Math.max(1, Math.round(height * dpr));
      draw();
    };

    const sim = forceSimulation(nodes)
      .force("charge", forceManyBody().strength(-160))
      .force(
        "link",
        forceLink(links)
          .id((d: any) => d.id)
          .distance(70)
      )
      .force("center", forceCenter(0, 0))
      .force("collide", forceCollide(18))
      // Weak pull toward the origin so orphan nodes don't drift away forever.
      .force("x", forceX(0).strength(0.02))
      .force("y", forceY(0).strength(0.02));
    // d3 settles in ~300 ticks; on a big vault that was ~9 s of full CPU.
    // Above BIG_GRAPH nodes it settles in ~100 (a slightly rougher layout).
    const big = nodes.length > BIG_GRAPH;
    if (big) sim.alphaDecay(1 - Math.pow(sim.alphaMin(), 1 / 100));

    const accent = "#e07b39";
    const nodeColor = dark ? "#9cb4d8" : "#3a6db0";
    const linkColor = dark ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.12)";
    const textColor = dark ? "#c9c9c9" : "#333";

    let hover: GraphNode | null = null;

    const degreeCache = new Map<string, number>();
    function degree(id: string): number {
      if (degreeCache.size === 0) {
        for (const l of links) {
          const s = typeof l.source === "string" ? l.source : (l.source as GraphNode).id;
          const t = typeof l.target === "string" ? l.target : (l.target as GraphNode).id;
          degreeCache.set(s, (degreeCache.get(s) || 0) + 1);
          degreeCache.set(t, (degreeCache.get(t) || 0) + 1);
        }
      }
      return degreeCache.get(id) || 0;
    }

    const radius = (n: GraphNode) => 5 + Math.min(8, degree(n.id));

    const draw = () => {
      const { k, tx, ty } = viewRef.current;
      // Clear in device space, then draw in world space.
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.setTransform(dpr * k, 0, 0, dpr * k, dpr * tx, dpr * ty);

      ctx.strokeStyle = linkColor;
      ctx.lineWidth = 1 / k; // keep hairlines constant on screen
      for (const l of links) {
        const s = l.source as GraphNode;
        const t = l.target as GraphNode;
        if (s?.x == null || t?.x == null) continue;
        ctx.beginPath();
        ctx.moveTo(s.x!, s.y!);
        ctx.lineTo(t.x!, t.y!);
        ctx.stroke();
      }
      for (const n of nodes) {
        if (n.x == null) continue;
        const r = radius(n);
        ctx.beginPath();
        ctx.arc(n.x!, n.y!, r, 0, Math.PI * 2);
        ctx.fillStyle = n === hover ? accent : nodeColor;
        ctx.fill();
        if (n === hover || nodes.length < 60 || n.count !== undefined) {
          ctx.fillStyle = textColor;
          ctx.font = `${11 / k}px -apple-system, sans-serif`;
          ctx.fillText(n.label, n.x! + r + 3 / k, n.y! + 3 / k);
        }
      }
    };

    /** Frame every node (orphans included) inside the viewport. */
    const fitToView = () => {
      const placed = nodes.filter((n) => n.x != null && n.y != null);
      if (!placed.length || width === 0 || height === 0) return;
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const n of placed) {
        const r = radius(n);
        minX = Math.min(minX, n.x! - r);
        minY = Math.min(minY, n.y! - r);
        maxX = Math.max(maxX, n.x! + r);
        maxY = Math.max(maxY, n.y! + r);
      }
      const pad = 40;
      const w = Math.max(1, maxX - minX);
      const h = Math.max(1, maxY - minY);
      const k = Math.max(
        MIN_ZOOM,
        Math.min(MAX_ZOOM, Math.min((width - pad * 2) / w, (height - pad * 2) / h))
      );
      viewRef.current = {
        k,
        tx: width / 2 - ((minX + maxX) / 2) * k,
        ty: height / 2 - ((minY + maxY) / 2) * k,
      };
      draw();
    };

    // World origin starts centred, so the graph is visible before the first fit.
    viewRef.current = { k: 1, tx: width / 2, ty: height / 2 };
    resize();
    // ResizeObserver catches sidebar/pane resizes; the window listener is a
    // fallback for environments that throttle observer delivery.
    const ro = new ResizeObserver(resize);
    ro.observe(parent);
    window.addEventListener("resize", resize);
    onFitReady?.(fitToView);

    // Pre-warm the layout so the opening view already frames every node,
    // orphans included, instead of showing them fly in from a corner.
    sim.tick(big ? 50 : 150);
    fitToView();

    sim.on("tick", draw);
    // Re-frame once the layout fully settles.
    sim.on("end", fitToView);

    /** Mouse event → world coordinates. */
    const toWorld = (e: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      const { k, tx, ty } = viewRef.current;
      return {
        x: (e.clientX - rect.left - tx) / k,
        y: (e.clientY - rect.top - ty) / k,
      };
    };

    const pick = (wx: number, wy: number): GraphNode | null => {
      // Iterate in reverse so nodes drawn last (on top) win the hit test.
      for (let i = nodes.length - 1; i >= 0; i--) {
        const n = nodes[i];
        if (n.x == null) continue;
        const r = radius(n) + 4;
        const dx = wx - n.x!;
        const dy = wy - n.y!;
        if (dx * dx + dy * dy < r * r) return n;
      }
      return null;
    };

    // --- interaction state ---
    let dragNode: GraphNode | null = null;
    let panning = false;
    let panStart = { x: 0, y: 0, tx: 0, ty: 0 };
    let downAt = { x: 0, y: 0 };
    let moved = false;

    const onDown = (e: MouseEvent) => {
      if (e.button !== 0) return;
      downAt = { x: e.clientX, y: e.clientY };
      moved = false;
      const w = toWorld(e);
      const n = pick(w.x, w.y);
      if (n) {
        dragNode = n;
        n.fx = n.x;
        n.fy = n.y;
        sim.alphaTarget(0.3).restart();
      } else {
        panning = true;
        const { tx, ty } = viewRef.current;
        panStart = { x: e.clientX, y: e.clientY, tx, ty };
        canvas.style.cursor = "grabbing";
      }
      e.preventDefault();
    };

    const onMove = (e: MouseEvent) => {
      if (
        !moved &&
        (Math.abs(e.clientX - downAt.x) > CLICK_SLOP ||
          Math.abs(e.clientY - downAt.y) > CLICK_SLOP)
      ) {
        moved = true;
      }

      if (dragNode) {
        const w = toWorld(e);
        dragNode.fx = w.x;
        dragNode.fy = w.y;
        return; // simulation ticks will redraw
      }
      if (panning) {
        viewRef.current.tx = panStart.tx + (e.clientX - panStart.x);
        viewRef.current.ty = panStart.ty + (e.clientY - panStart.y);
        draw();
        return;
      }
      // Plain hover — only meaningful while the pointer is over the canvas.
      if (e.target !== canvas) return;
      const w = toWorld(e);
      const n = pick(w.x, w.y);
      if (n !== hover) {
        hover = n;
        canvas.style.cursor = n ? "pointer" : "grab";
        draw();
      }
    };

    const onUp = (e: MouseEvent) => {
      if (dragNode) {
        sim.alphaTarget(0);
        dragNode.fx = null;
        dragNode.fy = null;
        // A press without meaningful movement is a click: open the note.
        if (!moved) {
          if (dragNode.count !== undefined) onEnter?.(dragNode.path);
          else onOpen(dragNode.path);
        }
        dragNode = null;
      } else if (panning) {
        panning = false;
        canvas.style.cursor = hover ? "pointer" : "grab";
      }
      void e;
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const v = viewRef.current;
      const factor = Math.exp(-e.deltaY * 0.0015);
      const k = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, v.k * factor));
      // Keep the point under the cursor fixed while zooming.
      viewRef.current = {
        k,
        tx: mx - ((mx - v.tx) / v.k) * k,
        ty: my - ((my - v.ty) / v.k) * k,
      };
      draw();
    };

    // Clear hover when the pointer leaves, unless a drag/pan is in flight.
    const onLeave = () => {
      if (dragNode || panning || !hover) return;
      hover = null;
      draw();
    };

    canvas.style.cursor = "grab";
    canvas.addEventListener("mousedown", onDown);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    canvas.addEventListener("mouseleave", onLeave);
    // Move/up live on the window so drags survive leaving the canvas.
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);

    return () => {
      sim.stop();
      ro.disconnect();
      window.removeEventListener("resize", resize);
      canvas.removeEventListener("mousedown", onDown);
      canvas.removeEventListener("wheel", onWheel);
      canvas.removeEventListener("mouseleave", onLeave);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodes, links, dark]);

  return (
    <div className="graph-host">
      <canvas ref={canvasRef} />
      {children}
    </div>
  );
}
