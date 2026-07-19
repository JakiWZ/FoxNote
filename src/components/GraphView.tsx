import { useEffect, useRef } from "react";
import {
  forceSimulation,
  forceManyBody,
  forceLink,
  forceCenter,
  forceCollide,
  type SimulationNodeDatum,
} from "d3-force";

export interface GraphNode extends SimulationNodeDatum {
  id: string; // note name (lower-case key)
  label: string;
  path: string;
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
}

// Canvas force-directed graph of note ↔ [[wikilink]] relationships.
export default function GraphView({ nodes, links, dark, onOpen }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const nodesRef = useRef(nodes);
  const linksRef = useRef(links);
  nodesRef.current = nodes;
  linksRef.current = links;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d")!;
    const parent = canvas.parentElement!;

    let width = parent.clientWidth;
    let height = parent.clientHeight;
    const dpr = window.devicePixelRatio || 1;
    const resize = () => {
      width = parent.clientWidth;
      height = parent.clientHeight;
      canvas.width = width * dpr;
      canvas.height = height * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener("resize", resize);

    const sim = forceSimulation(nodes)
      .force("charge", forceManyBody().strength(-160))
      .force(
        "link",
        forceLink(links)
          .id((d: any) => d.id)
          .distance(70)
      )
      .force("center", forceCenter(width / 2, height / 2))
      .force("collide", forceCollide(18));

    const accent = "#e07b39";
    const nodeColor = dark ? "#9cb4d8" : "#3a6db0";
    const linkColor = dark ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.12)";
    const textColor = dark ? "#c9c9c9" : "#333";

    let hover: GraphNode | null = null;

    const draw = () => {
      ctx.clearRect(0, 0, width, height);
      ctx.strokeStyle = linkColor;
      ctx.lineWidth = 1;
      for (const l of links) {
        const s = l.source as GraphNode;
        const t = l.target as GraphNode;
        ctx.beginPath();
        ctx.moveTo(s.x!, s.y!);
        ctx.lineTo(t.x!, t.y!);
        ctx.stroke();
      }
      for (const n of nodes) {
        const r = 5 + Math.min(8, degree(n.id));
        ctx.beginPath();
        ctx.arc(n.x!, n.y!, r, 0, Math.PI * 2);
        ctx.fillStyle = n === hover ? accent : nodeColor;
        ctx.fill();
        if (n === hover || nodes.length < 60) {
          ctx.fillStyle = textColor;
          ctx.font = "11px -apple-system, sans-serif";
          ctx.fillText(n.label, n.x! + r + 3, n.y! + 3);
        }
      }
    };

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

    sim.on("tick", draw);

    const pick = (mx: number, my: number): GraphNode | null => {
      for (const n of nodes) {
        const dx = mx - n.x!;
        const dy = my - n.y!;
        if (dx * dx + dy * dy < 144) return n;
      }
      return null;
    };

    const onMove = (e: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      hover = pick(e.clientX - rect.left, e.clientY - rect.top);
      canvas.style.cursor = hover ? "pointer" : "default";
      draw();
    };
    const onClick = (e: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      const n = pick(e.clientX - rect.left, e.clientY - rect.top);
      if (n) onOpen(n.path);
    };
    canvas.addEventListener("mousemove", onMove);
    canvas.addEventListener("click", onClick);

    return () => {
      sim.stop();
      window.removeEventListener("resize", resize);
      canvas.removeEventListener("mousemove", onMove);
      canvas.removeEventListener("click", onClick);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodes, links, dark]);

  return (
    <div className="graph-host">
      <canvas ref={canvasRef} />
    </div>
  );
}
