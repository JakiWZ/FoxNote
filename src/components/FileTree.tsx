import { useState } from "react";
import type { FileNode } from "../lib/api";
import Icon from "./Icon";

interface Props {
  nodes: FileNode[];
  activePath: string | null;
  onOpen: (path: string) => void;
  onContextMenu: (node: FileNode, x: number, y: number) => void;
  onMove: (from: string, toDir: string) => void;
}

function TreeItem({
  node,
  activePath,
  onOpen,
  onContextMenu,
  onMove,
}: {
  node: FileNode;
  activePath: string | null;
  onOpen: (p: string) => void;
  onContextMenu: (n: FileNode, x: number, y: number) => void;
  onMove: (from: string, toDir: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [dropTarget, setDropTarget] = useState(false);

  if (node.is_dir) {
    return (
      <div className="tree-item">
        <div
          className={"tree-row" + (dropTarget ? " drop-target" : "")}
          draggable
          onDragStart={(e) => {
            e.stopPropagation();
            e.dataTransfer.setData("text/foxnote-path", node.path);
          }}
          onDragOver={(e) => {
            e.preventDefault();
            setDropTarget(true);
          }}
          onDragLeave={() => setDropTarget(false)}
          onDrop={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setDropTarget(false);
            const from = e.dataTransfer.getData("text/foxnote-path");
            if (from && from !== node.path) onMove(from, node.path);
          }}
          onClick={() => setOpen((o) => !o)}
          onContextMenu={(e) => {
            e.preventDefault();
            onContextMenu(node, e.clientX, e.clientY);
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
              <TreeItem
                key={c.path}
                node={c}
                activePath={activePath}
                onOpen={onOpen}
                onContextMenu={onContextMenu}
                onMove={onMove}
              />
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="tree-item">
      <div
        className={"tree-row" + (activePath === node.path ? " active" : "")}
        draggable
        onDragStart={(e) => {
          e.stopPropagation();
          e.dataTransfer.setData("text/foxnote-path", node.path);
        }}
        onClick={() => onOpen(node.path)}
        onContextMenu={(e) => {
          e.preventDefault();
          onContextMenu(node, e.clientX, e.clientY);
        }}
      >
        <span className="twisty" />
        <span className="icon">
          <Icon name="file" size={14} />
        </span>
        <span>{node.name.replace(/\.md$/, "")}</span>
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
}: Props) {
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
          onMove={onMove}
        />
      ))}
    </>
  );
}
