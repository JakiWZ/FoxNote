import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import "@xterm/xterm/css/xterm.css";
import Icon from "../shell/Icon";
import {
  terminalCreate,
  terminalWrite,
  terminalResize,
  terminalClose,
} from "../../lib/api";

interface TermTab {
  id: string;
  title: string;
  /** Folder this tab's shell starts in; the vault when unset. */
  cwd?: string;
}

/** Asks the panel for a new tab in `dir`; `seq` changes on every request. */
export interface TerminalRequest {
  dir: string;
  seq: number;
}

// Each mount gets its own PTY session id: a cleanup that runs before or after
// the shell starts (StrictMode remounts, a quick close) must only ever end its
// own shell. Tab id → the session id of its current mount.
const sessionOf = new Map<string, string>();
let sessionSeq = 0;

// One xterm instance mounted per tab; hidden tabs stay alive in the background.
function TermInstance({
  id,
  active,
  cwd,
}: {
  id: string;
  active: boolean;
  cwd?: string;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const sidRef = useRef("");

  useEffect(() => {
    if (!hostRef.current) return;
    const term = new Terminal({
      fontFamily: '"SF Mono", "JetBrains Mono", Menlo, monospace',
      fontSize: 13,
      cursorBlink: true,
      theme: { background: "#111214", foreground: "#d4d4d4" },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.loadAddon(new WebLinksAddon());
    term.open(hostRef.current);
    termRef.current = term;
    fitRef.current = fit;

    const sid = `${id}.${++sessionSeq}`;
    sidRef.current = sid;
    sessionOf.set(id, sid);
    let unlistenOut: UnlistenFn | undefined;
    let unlistenExit: UnlistenFn | undefined;
    let disposed = false;

    (async () => {
      fit.fit();
      // Listen first: the shell starts printing before terminalCreate returns.
      unlistenOut = await listen<{ id: string; data: string }>(
        "terminal_output",
        (e) => {
          if (e.payload.id === sid && !disposed) term.write(e.payload.data);
        }
      );
      unlistenExit = await listen<{ id: string }>("terminal_exit", (e) => {
        if (e.payload.id === sid && !disposed)
          term.write("\r\n\x1b[90m[processo terminato]\x1b[0m\r\n");
      });
      if (disposed) {
        unlistenOut();
        unlistenExit();
        return;
      }
      await terminalCreate(sid, term.cols, term.rows, cwd);
      // Closed while starting: the cleanup's close found no session yet.
      if (disposed) terminalClose(sid);
    })();

    const onData = term.onData((data) => terminalWrite(sid, data));

    // Refit whenever the terminal's box changes — not only on window resize.
    // Bug fix: previously the only listener was window.resize, so dragging the
    // panel resizer, collapsing a sidebar, or resizing the sidepanels never
    // reached the PTY and the shell kept redrawing at the old cols/rows. The
    // no-op guard avoids flooding IPC when nothing actually changed (e.g.
    // ResizeObserver's initial callback).
    const onResize = () => {
      const prevCols = term.cols;
      const prevRows = term.rows;
      fit.fit();
      if (term.cols !== prevCols || term.rows !== prevRows) {
        terminalResize(sid, term.cols, term.rows);
      }
    };
    window.addEventListener("resize", onResize);
    const ro = hostRef.current
      ? new ResizeObserver(() => onResize())
      : null;
    ro?.observe(hostRef.current!);

    return () => {
      disposed = true;
      window.removeEventListener("resize", onResize);
      ro?.disconnect();
      onData.dispose();
      unlistenOut?.();
      unlistenExit?.();
      terminalClose(sid);
      if (sessionOf.get(id) === sid) sessionOf.delete(id);
      term.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // Refit when this tab becomes visible again.
  useEffect(() => {
    if (active && fitRef.current && termRef.current) {
      requestAnimationFrame(() => {
        fitRef.current!.fit();
        terminalResize(sidRef.current, termRef.current!.cols, termRef.current!.rows);
        termRef.current!.focus();
      });
    }
  }, [active, id]);

  return (
    <div className={"terminal-instance" + (active ? "" : " hidden")} ref={hostRef} />
  );
}

let termCounter = 0;

export default function TerminalPanel({
  cwd,
  openAt,
  onHide,
}: {
  cwd?: string;
  openAt?: TerminalRequest | null;
  onHide: () => void;
}) {
  const [tabs, setTabs] = useState<TermTab[]>(() => {
    termCounter += 1;
    return [{ id: `term-${termCounter}`, title: `Terminale ${termCounter}` }];
  });
  const [activeId, setActiveId] = useState(tabs[0].id);

  useEffect(() => {
    if (!openAt) return;
    termCounter += 1;
    const t = { id: `term-${termCounter}`, title: openAt.dir.split("/").filter(Boolean).pop() ?? openAt.dir, cwd: openAt.dir };
    setTabs((ts) => [...ts, t]);
    setActiveId(t.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openAt?.seq]);

  const addTab = () => {
    termCounter += 1;
    const t = { id: `term-${termCounter}`, title: `Terminale ${termCounter}` };
    setTabs((ts) => [...ts, t]);
    setActiveId(t.id);
  };

  const closeTab = (id: string) => {
    setTabs((ts) => {
      const next = ts.filter((t) => t.id !== id);
      if (next.length === 0) {
        // The tab stays mounted (component unmount happens later, whenever
        // the parent actually hides/unmounts the panel) but its PTY process
        // must die now, right when the user closes it — otherwise a closing
        // animation or a panel the parent keeps around leaves an orphaned
        // shell running for that whole window (bug fix).
        const sid = sessionOf.get(id);
        if (sid) terminalClose(sid);
        onHide();
        return ts; // panel is being hidden; keep until unmount
      }
      if (id === activeId) setActiveId(next[next.length - 1].id);
      return next;
    });
  };

  return (
    <div className="terminal-panel">
      <div className="terminal-tabs">
        {tabs.map((t) => (
          <div
            key={t.id}
            className={"tt" + (t.id === activeId ? " active" : "")}
            onClick={() => setActiveId(t.id)}
          >
            <Icon name="terminal" size={13} />
            <span>{t.title}</span>
            <button
              className="close"
              onClick={(e) => {
                e.stopPropagation();
                closeTab(t.id);
              }}
            >
              <Icon name="x" size={13} />
            </button>
          </div>
        ))}
        <button className="add" title="Nuovo terminale" onClick={addTab}>
          <Icon name="plus" size={15} />
        </button>
        <span className="spacer" />
        <button className="hide" title="Nascondi pannello" onClick={onHide}>
          <Icon name="chevronDown" size={15} />
        </button>
      </div>
      <div className="terminal-instances">
        {tabs.map((t) => (
          <TermInstance key={t.id} id={t.id} active={t.id === activeId} cwd={t.cwd ?? cwd} />
        ))}
      </div>
    </div>
  );
}
