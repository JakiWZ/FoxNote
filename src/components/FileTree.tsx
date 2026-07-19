import { useState } from "react";
import type { FileNode } from "../lib/api";

interface Props {
  nodes: FileNode[];
  activePath: string | null;
  onOpen: (path: string) => void;
  onContextMenu: (node: FileNode, x: number, y: number) => void;
}

function TreeItem({
  node,
  activePath,
  onOpen,
  onContextMenu,
}: {
  node: FileNode;
  activePath: string | null;
  onOpen: (p: string) => void;
  onContextMenu: (n: FileNode, x: number, y: number) => void;
}) {
  const [open, setOpen] = useState(false);

  if (node.is_dir) {
    return (
      <div className="tree-item">
        <div
          className="tree-row"
          onClick={() => setOpen((o) => !o)}
          onContextMenu={(e) => {
            e.preventDefault();
            onContextMenu(node, e.clientX, e.clientY);
          }}
        >
          <span className="twisty">{open ? "▾" : "▸"}</span>
          <span className="icon">{open ? "📂" : "📁"}</span>
          <span>{node.name}</span>
        </div>
        {open && (
          <div className="tree-children">
            {node.children.map((c) => (
              <TreeItem
                key={c.path}
                node={c}
                activePath={activePath}
                onOpen={onOpen}
                onContextMenu={onContextMenu}
              />
            ))}
          </div>
        )}
      </div>
    );
  }

  const isMd = node.name.endsWith(".md");
  return (
    <div className="tree-item">
      <div
        className={"tree-row" + (activePath === node.path ? " active" : "")}
        onClick={() => onOpen(node.path)}
        onContextMenu={(e) => {
          e.preventDefault();
          onContextMenu(node, e.clientX, e.clientY);
        }}
      >
        <span className="twisty" />
        <span className="icon">{isMd ? "📄" : "🗎"}</span>
        <span>{node.name.replace(/\.md$/, "")}</span>
      </div>
    </div>
  );
}

export default function FileTree({ nodes, activePath, onOpen, onContextMenu }: Props) {
  if (nodes.length === 0) {
    return <div className="tree-empty">Cartella vuota</div>;
  }
  return (
    <>
      {nodes.map((n) => (
        <TreeItem
          key={n.path}
          node={n}
          activePath={activePath}
          onOpen={onOpen}
          onContextMenu={onContextMenu}
        />
      ))}
    </>
  );
}
