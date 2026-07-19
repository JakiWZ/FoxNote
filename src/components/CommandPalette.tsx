import { useEffect, useMemo, useRef, useState } from "react";

interface Props {
  files: [string, string][]; // [name, path]
  onPick: (path: string) => void;
  onClose: () => void;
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

// ⌘P quick-switcher: fuzzy-open any note by name.
export default function CommandPalette({ files, onPick, onClose }: Props) {
  const [query, setQuery] = useState("");
  const [sel, setSel] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => inputRef.current?.focus(), []);

  const results = useMemo(() => {
    return files
      .map(([name, path]) => ({ name, path, score: fuzzy(query, name) }))
      .filter((r) => r.score !== null)
      .sort((a, b) => (a.score! - b.score!) || a.name.localeCompare(b.name))
      .slice(0, 50);
  }, [files, query]);

  useEffect(() => setSel(0), [query]);

  const choose = (i: number) => {
    const r = results[i];
    if (r) {
      onPick(r.path);
      onClose();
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
          value={query}
          placeholder="Apri nota…"
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setSel((s) => Math.min(s + 1, results.length - 1));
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
          {results.map((r, i) => (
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
          {results.length === 0 && (
            <div className="tree-empty">Nessuna nota</div>
          )}
        </div>
      </div>
    </div>
  );
}
