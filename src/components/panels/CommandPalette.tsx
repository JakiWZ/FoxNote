import { useEffect, useMemo, useRef, useState } from "react";
import Icon from "../shell/Icon";

export interface Command {
  id: string;
  label: string;
  hint?: string;
  run: () => void;
}

interface Props {
  files: [string, string][]; // [name, path]
  onPick: (path: string) => void;
  onClose: () => void;
  commands?: Command[];
  // Start directly in command mode (">") — used by the ⌘⇧P shortcut.
  commandMode?: boolean;
  // Recently opened note paths, shown first when the query is empty.
  recent?: string[];
}

// Simple fuzzy subsequence match with a score (lower = better).
function fuzzy(query: string, text: string): number | null {
  const q = query.toLowerCase();
  const t = text.toLowerCase();
  if (!q) return 0;
  let ti = 0;
  let score = 0;
  let lastMatch = -1;
  for (let qi = 0; qi < q.length; qi++) {
    const c = q[qi];
    const found = t.indexOf(c, ti);
    if (found === -1) return null;
    score += found - lastMatch - 1; // penalise gaps
    lastMatch = found;
    ti = found + 1;
  }
  return score;
}

// ⌘P quick-switcher (notes) + ⌘⇧P command palette (type ">").
export default function CommandPalette({
  files,
  onPick,
  onClose,
  commands = [],
  commandMode = false,
  recent = [],
}: Props) {
  const [query, setQuery] = useState(commandMode ? ">" : "");
  const [sel, setSel] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    // put the caret after the leading ">"
    const el = inputRef.current;
    if (el && commandMode) el.setSelectionRange(1, 1);
  }, [commandMode]);

  const isCmd = query.startsWith(">");

  const cmdResults = useMemo(() => {
    if (!isCmd) return [] as Command[];
    const term = query.slice(1).trim();
    return commands
      .map((c) => ({ c, score: fuzzy(term, c.label) }))
      .filter((r) => r.score !== null)
      .sort((a, b) => (a.score! - b.score!) || a.c.label.localeCompare(b.c.label))
      .map((r) => r.c)
      .slice(0, 50);
  }, [isCmd, query, commands]);

  const fileResults = useMemo(() => {
    if (isCmd) return [];
    if (!query.trim() && recent.length) {
      // No query: surface recently-opened notes first.
      return recent
        .map((path) => ({
          name: path.split("/").pop()!.replace(/\.md$/, ""),
          path,
        }))
        .filter((r) => files.some(([, p]) => p === r.path));
    }
    return files
      .map(([name, path]) => ({ name, path, score: fuzzy(query, name) }))
      .filter((r) => r.score !== null)
      .sort((a, b) => (a.score! - b.score!) || a.name.localeCompare(b.name))
      .slice(0, 50);
  }, [files, query, isCmd, recent]);

  const count = isCmd ? cmdResults.length : fileResults.length;

  useEffect(() => setSel(0), [query]);

  const choose = (i: number) => {
    if (isCmd) {
      const c = cmdResults[i];
      if (c) {
        onClose();
        c.run();
      }
    } else {
      const r = fileResults[i];
      if (r) {
        onPick(r.path);
        onClose();
      }
    }
  };

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0,0,0,0.4)",
        zIndex: 2000,
        display: "flex",
        justifyContent: "center",
        alignItems: "flex-start",
        paddingTop: "12vh",
      }}
      onClick={onClose}
    >
      <div
        style={{
          width: 520,
          maxWidth: "90vw",
          background: "var(--bg-alt)",
          border: "1px solid var(--border)",
          borderRadius: 10,
          overflow: "hidden",
          boxShadow: "0 12px 40px rgba(0,0,0,0.5)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <input
          ref={inputRef}
          spellCheck={false}
          autoCorrect="off"
          autoCapitalize="off"
          value={query}
          placeholder="Apri nota…  ( > per i comandi )"
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setSel((s) => Math.min(s + 1, count - 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setSel((s) => Math.max(s - 1, 0));
            } else if (e.key === "Enter") {
              e.preventDefault();
              choose(sel);
            } else if (e.key === "Escape") {
              onClose();
            }
          }}
          style={{
            width: "100%",
            padding: "14px 16px",
            border: "none",
            borderBottom: "1px solid var(--border)",
            background: "transparent",
            color: "var(--text)",
            fontSize: 15,
            outline: "none",
            fontFamily: "var(--font-ui)",
          }}
        />
        <div style={{ maxHeight: "50vh", overflowY: "auto" }}>
          {isCmd
            ? cmdResults.map((c, i) => (
                <div
                  key={c.id}
                  className={"search-hit" + (i === sel ? " active-row" : "")}
                  style={{
                    background: i === sel ? "var(--bg-active)" : undefined,
                    padding: "8px 16px",
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                  }}
                  onMouseEnter={() => setSel(i)}
                  onClick={() => choose(i)}
                >
                  <Icon name="command" size={13} />
                  <div style={{ color: "var(--text)", flex: 1 }}>{c.label}</div>
                  {c.hint && <div className="snippet">{c.hint}</div>}
                </div>
              ))
            : fileResults.map((r, i) => (
                <div
                  key={r.path}
                  className={"search-hit" + (i === sel ? " active-row" : "")}
                  style={{
                    background: i === sel ? "var(--bg-active)" : undefined,
                    padding: "8px 16px",
                    cursor: "pointer",
                  }}
                  onMouseEnter={() => setSel(i)}
                  onClick={() => choose(i)}
                >
                  <div style={{ color: "var(--text)" }}>{r.name}</div>
                  <div className="snippet">{r.path}</div>
                </div>
              ))}
          {count === 0 && (
            <div className="tree-empty">
              {isCmd ? "Nessun comando" : "Nessuna nota"}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
