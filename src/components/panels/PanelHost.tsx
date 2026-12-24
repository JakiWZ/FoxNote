// Hosts one of the side panels (files, search, starred, outline, tags,
// calendar, git) inside a sidebar. App.tsx renders <PanelHost id="files" ... />
// once per active sidebar; this switch picks the right body.
import { Suspense, lazy, memo } from "react";
import Icon from "../shell/Icon";
import StarredPanel from "./StarredPanel";
import FileTree from "./FileTree";
const GitPanel = lazy(() => import("./GitPanel"));
const Calendar = lazy(() => import("../views/Calendar"));
import type { PanelId } from "../../lib/panels";
import type { FileNode, SearchHit } from "../../lib/api";

interface OutlineItem {
  level: number;
  text: string;
  slug: string;
}

export interface PanelHostProps {
  id: PanelId;
  // Files panel
  vault: string;
  tree: FileNode[];
  activePath: string | null;
  openFile: (path: string) => void | Promise<void>;
  openToRight: (path: string) => void | Promise<void>;
  setMenu: (m: { node: { name: string; path: string; is_dir: boolean }; x: number; y: number } | null) => void;
  moveNode: (from: string, toDir: string) => Promise<void>;
  encrypted: Set<string>;
  askInput: (title: string, initial?: string) => Promise<string | null>;
  createFile: (path: string) => Promise<void>;
  createFolder: (path: string) => Promise<void>;
  refreshTree: (root: string) => Promise<void>;
  notify: (msg: string) => void;
  templateFiles: [string, string][];
  setTemplatePicker: (v: boolean) => void;
  // Starred
  starred: string[];
  toggleStar: (path: string) => void;
  // Search
  search: string;
  setSearch: (s: string) => void;
  hits: SearchHit[];
  // Outline
  outline: OutlineItem[];
  mode: string;
  setMode: (m: "live" | "source" | "preview" | "split") => void;
  // Tags
  tags: [string, number][];
  openPanel: (id: PanelId) => void;
  // Calendar
  dailyDates: Set<string>;
  openDay: (date: string) => Promise<void>;
  // Git
  gitRefresh: number;
  setGitRefresh: (updater: (n: number) => number) => void;
}

/** The headings of the active note. Memoized: a big note has thousands of
 *  them, and the host re-renders on every keystroke. */
export const OutlineList = memo(function OutlineList({ outline, mode, setMode }: {
  outline: OutlineItem[];
  mode: PanelHostProps["mode"];
  setMode: PanelHostProps["setMode"];
}) {
  if (outline.length === 0) return <div className="tree-empty">Nessun titolo</div>;
  return outline.map((h, i) => (
    <div
      key={i}
      className="outline-item"
      style={{ paddingLeft: 8 + (h.level - 1) * 14 }}
      onClick={() => {
        if (mode === "live" || mode === "source") setMode("split");
        setTimeout(() => {
          document
            .getElementById("h-" + h.slug)
            ?.scrollIntoView({ behavior: "smooth", block: "start" });
        }, 60);
      }}
    >
      {h.text}
    </div>
  ));
});

function Lazy({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={<div className="lazy-fallback">Caricamento…</div>}>
      {children}
    </Suspense>
  );
}

const ensureExt = (name: string) =>
  `${name.trim().replace(/\.[^./\\]+$/, "")}.md`;

export default function PanelHost(props: PanelHostProps) {
  const {
    id, vault, tree, activePath, openFile, openToRight, setMenu, moveNode, encrypted,
    askInput, createFile, createFolder, refreshTree, notify, templateFiles,
    setTemplatePicker, starred, toggleStar, search, setSearch, hits, outline,
    mode, setMode, tags, openPanel, dailyDates, openDay, gitRefresh, setGitRefresh,
  } = props;

  if (id === "starred") {
    return (
      <>
        <div className="sidepanel-header">
          <span>Preferiti</span>
        </div>
        <div className="sidepanel-body">
          <StarredPanel
            starred={starred}
            activePath={activePath}
            onOpen={openFile}
            onRemove={toggleStar}
          />
        </div>
      </>
    );
  }

  if (id === "files") {
    return (
      <>
        <div className="sidepanel-header">
          <span>{vault.split("/").pop()}</span>
          <div className="actions">
            <button
              title="Nuova nota"
              onClick={async () => {
                const name = await askInput("Nome della nuova nota:");
                if (name) {
                  const path = `${vault}/${ensureExt(name)}`;
                  try {
                    await createFile(path);
                    await refreshTree(vault);
                    openFile(path);
                  } catch (e) {
                    notify(`Errore nella creazione della nota: ${String(e)}`);
                  }
                }
              }}
            >
              <Icon name="plus" size={16} />
            </button>
            <button
              title="Nuova cartella"
              onClick={async () => {
                const name = await askInput("Nome della cartella:");
                if (name) {
                  try {
                    await createFolder(`${vault}/${name.trim()}`);
                    await refreshTree(vault);
                  } catch (e) {
                    notify(`Errore nella creazione della cartella: ${String(e)}`);
                  }
                }
              }}
            >
              <Icon name="folder" size={15} />
            </button>
            {templateFiles.length > 0 && (
              <button
                title="Nuova nota da template"
                onClick={() => setTemplatePicker(true)}
              >
                <Icon name="file" size={15} />
              </button>
            )}
            <button title="Aggiorna" onClick={() => refreshTree(vault)}>
              <Icon name="refresh" size={15} />
            </button>
          </div>
        </div>
        <div
          className="sidepanel-body"
          data-folder-path={vault}
          onContextMenu={(e) => {
            if (e.defaultPrevented) return; // a row already opened its own menu
            e.preventDefault();
            setMenu({ node: { name: vault.split("/").pop() ?? "", path: vault, is_dir: true }, x: e.clientX, y: e.clientY });
          }}
        >
          <FileTree
            nodes={tree}
            activePath={activePath}
            onOpen={openFile}
            onOpenRight={openToRight}
            onContextMenu={(node, x, y) => setMenu({ node, x, y })}
            onMove={moveNode}
            encrypted={encrypted}
          />
        </div>
      </>
    );
  }

  if (id === "search") {
    return (
      <>
        <div className="sidepanel-header">
          <span>Cerca nel vault</span>
        </div>
        <input
          spellCheck={false}
          autoCorrect="off"
          autoCapitalize="off"
          className="search-input"
          placeholder="Cerca…"
          autoFocus
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <div className="sidepanel-body">
          {hits.map((h, i) => (
            <div
              key={i}
              className="search-hit"
              onClick={() => openFile(h.path)}
            >
              <div className="file">
                {h.name.replace(/\.md$/, "")} : {h.line}
              </div>
              <div className="snippet">{h.text}</div>
            </div>
          ))}
          {search && hits.length === 0 && (
            <div className="tree-empty">Nessun risultato</div>
          )}
        </div>
      </>
    );
  }

  if (id === "outline") {
    return (
      <>
        <div className="sidepanel-header">
          <span>Struttura</span>
        </div>
        <div className="sidepanel-body">
          <OutlineList outline={outline} mode={mode} setMode={setMode} />
        </div>
      </>
    );
  }

  if (id === "git") {
    return (
      <>
        <div className="sidepanel-header">
          <span>Controllo versione</span>
          <div className="actions">
            <button title="Aggiorna" onClick={() => setGitRefresh((n) => n + 1)}>
              <Icon name="refresh" size={14} />
            </button>
          </div>
        </div>
        <div className="sidepanel-body">
          <Lazy>
            <GitPanel vault={vault} onNotify={notify} refreshKey={gitRefresh} />
          </Lazy>
        </div>
      </>
    );
  }

  if (id === "tags") {
    return (
      <>
        <div className="sidepanel-header">
          <span>Tag</span>
        </div>
        <div className="sidepanel-body">
          {tags.length === 0 ? (
            <div className="tree-empty">Nessun tag</div>
          ) : (
            tags.map(([tag, count]) => (
              <div
                key={tag}
                className="tag-item"
                onClick={() => {
                  openPanel("search");
                  setSearch("#" + tag);
                }}
              >
                <span>#{tag}</span>
                <span className="tag-count">{count}</span>
              </div>
            ))
          )}
        </div>
      </>
    );
  }

  if (id === "calendar") {
    return (
      <>
        <div className="sidepanel-header">
          <span>Calendario</span>
        </div>
        <div className="sidepanel-body">
          <Lazy>
            <Calendar existing={dailyDates} onOpenDay={openDay} />
          </Lazy>
        </div>
      </>
    );
  }

  return null;
}
