import { useCallback, useEffect, useRef, useState } from "react";
import {
  gitAvailable,
  gitIsRepo,
  gitStatus,
  gitBranch,
  gitStage,
  gitUnstage,
  gitCommit,
  gitPull,
  gitPush,
  gitLog,
  gitDiff,
  gitInit,
  gitSetRemote,
  gitTrust,
  gitTrusted,
  type GitAvailability,
  type GitBranch,
  type GitCommit,
  type GitFile,
} from "../../lib/api";
import { diffLineClass, isConflict } from "../../lib/gitGraph";
import Icon from "../shell/Icon";

interface Props {
  vault: string;
  onNotify: (msg: string) => void;
  /** Bumped by the caller when files change, to refresh without polling. */
  refreshKey?: number;
}

type Tab = "changes" | "history";

/** Single-letter git status → human label. */
function describe(f: GitFile): string {
  if (f.untracked) return "Nuovo";
  if (isConflict(f)) return "Conflitto";
  const code = f.staged !== " " ? f.staged : f.unstaged;
  switch (code) {
    case "M": return "Modificato";
    case "A": return "Aggiunto";
    case "D": return "Eliminato";
    case "R": return "Rinominato";
    case "C": return "Copiato";
    default: return code;
  }
}

const shortName = (p: string) => p.split("/").pop() || p;

export default function GitPanel({ vault, onNotify, refreshKey = 0 }: Props) {
  const [avail, setAvail] = useState<GitAvailability | null>(null);
  const [isRepo, setIsRepo] = useState<boolean | null>(null);
  const [trusted, setTrusted] = useState<boolean | null>(null);
  const [files, setFiles] = useState<GitFile[]>([]);
  const [branch, setBranch] = useState<GitBranch | null>(null);
  const [log, setLog] = useState<GitCommit[]>([]);
  const [message, setMessage] = useState("");
  const [remoteUrl, setRemoteUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<Tab>("changes");
  const [diff, setDiff] = useState<{ path: string; text: string } | null>(null);

  // The last refresh asked for: answers of an older one (another vault) are dropped.
  const turnRef = useRef(0);

  const refresh = useCallback(async () => {
    const turn = ++turnRef.current;
    const old = () => turn !== turnRef.current;
    const a = await gitAvailable();
    if (old()) return;
    setAvail(a);
    if (!a.available) return;
    const repo = await gitIsRepo(vault);
    if (old()) return;
    setIsRepo(repo);
    if (!repo) return;
    const ok = await gitTrusted(vault);
    if (old()) return;
    setTrusted(ok);
    if (!ok) return;
    try {
      const [s, b] = await Promise.all([gitStatus(vault), gitBranch(vault)]);
      if (old()) return;
      setFiles(s);
      setBranch(b);
    } catch (e) {
      onNotify(String(e));
    }
  }, [vault, onNotify]);

  useEffect(() => {
    void refresh();
  }, [refresh, refreshKey]);

  useEffect(() => {
    if (tab === "history" && isRepo && trusted) {
      gitLog(vault).then(setLog).catch((e) => onNotify(String(e)));
    }
  }, [tab, isRepo, trusted, vault, onNotify]);

  /** Wrap an action with the busy flag and a refresh, reporting failures. */
  const act = async (fn: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    try {
      await fn();
      if (done) onNotify(done);
    } catch (e) {
      onNotify(String(e));
    } finally {
      // Also after a failure: a commit stays even when its push does not go through.
      await refresh().catch(() => {});
      setBusy(false);
    }
  };

  const staged = files.filter((f) => f.staged !== " " && f.staged !== "?" && !isConflict(f));
  const unstaged = files.filter((f) => f.staged === " " || f.untracked || isConflict(f));

  const showDiff = async (f: GitFile) => {
    if (diff?.path === f.path) return setDiff(null);
    try {
      const text = await gitDiff(vault, f.path, f.staged !== " " && !f.untracked);
      setDiff({ path: f.path, text: text || "(nessuna differenza testuale)" });
    } catch (e) {
      onNotify(String(e));
    }
  };

  if (avail && !avail.available) {
    return (
      <div className="git-empty">
        <p>
          <strong>git non trovato</strong>
        </p>
        <p>
          Installalo da <code>git-scm.com</code> e riapri FoxNote.
        </p>
      </div>
    );
  }

  if (isRepo === false) {
    return (
      <div className="git-empty">
        <p>Questa cartella non è un repository git.</p>
        <button
          className="btn-primary"
          disabled={busy}
          onClick={() => act(() => gitInit(vault), "Repository inizializzato")}
        >
          Inizializza
        </button>
        <label className="git-remote">
          URL del remote (facoltativo)
          <input
            className="dialog-input"
            placeholder="git@github.com:utente/repo.git"
            value={remoteUrl}
            onChange={(e) => setRemoteUrl(e.target.value)}
          />
        </label>
        <button
          className="btn-secondary"
          disabled={busy || !remoteUrl.trim()}
          onClick={() =>
            act(async () => {
              await gitInit(vault); // a remote needs a repository
              await gitSetRemote(vault, remoteUrl);
            }, "Repository inizializzato con il remote")
          }
        >
          Imposta remote
        </button>
      </div>
    );
  }

  if (isRepo && trusted === false) {
    return (
      <div className="git-empty">
        <p>
          <strong>Ti fidi di questa cartella?</strong>
        </p>
        <p>
          Un repository può contenere comandi che Git esegue da solo sul tuo computer.
          Continua solo se la cartella è tua o di una persona di cui ti fidi.
        </p>
        <button className="btn-primary" disabled={busy} onClick={() => act(() => gitTrust([vault]))}>
          Mi fido, usa Git
        </button>
      </div>
    );
  }

  const row = (f: GitFile, isStaged: boolean) => (
    <div className="git-file" key={(isStaged ? "s:" : "u:") + f.path}>
      <button
        className="git-file-main"
        title={f.path}
        onClick={() => showDiff(f)}
      >
        <span className={"git-badge git-" + describe(f).toLowerCase()}>
          {(f.untracked ? "?" : f.staged !== " " ? f.staged : f.unstaged).trim() || "M"}
        </span>
        <span className="git-file-name">{shortName(f.path)}</span>
      </button>
      <button
        className="git-file-act"
        title={isStaged ? "Togli dallo stage" : "Aggiungi allo stage"}
        disabled={busy}
        onClick={() =>
          act(() =>
            isStaged ? gitUnstage(vault, [f.path]) : gitStage(vault, [f.path])
          )
        }
      >
        <Icon name={isStaged ? "x" : "plus"} size={13} />
      </button>
    </div>
  );

  return (
    <div className="git-panel">
      <div className="git-head">
        <span className="git-branch" title={branch?.upstream ?? "nessun upstream"}>
          <Icon name="graph" size={13} /> {branch?.name ?? "—"}
        </span>
        {branch && (branch.ahead > 0 || branch.behind > 0) && (
          <span className="git-counts">
            {branch.behind > 0 && `↓${branch.behind}`}
            {branch.ahead > 0 && `↑${branch.ahead}`}
          </span>
        )}
        <span style={{ flex: 1 }} />
        <button disabled={busy} title="Pull" onClick={() => act(() => gitPull(vault), "Pull eseguito")}>
          <Icon name="download" size={14} />
        </button>
        <button disabled={busy} title="Push" onClick={() => act(() => gitPush(vault), "Push eseguito")}>
          <Icon name="arrowRight" size={14} />
        </button>
      </div>

      <div className="git-tabs">
        <button className={tab === "changes" ? "active" : ""} onClick={() => setTab("changes")}>
          Modifiche
        </button>
        <button className={tab === "history" ? "active" : ""} onClick={() => setTab("history")}>
          Cronologia
        </button>
      </div>

      {tab === "changes" ? (
        <>
          {files.length === 0 && <p className="git-clean">Nessuna modifica.</p>}

          {staged.length > 0 && (
            <>
              <div className="git-section">
                In stage ({staged.length})
                <button
                  className="git-section-act"
                  disabled={busy}
                  onClick={() => act(() => gitUnstage(vault, staged.map((f) => f.path)))}
                >
                  togli tutto
                </button>
              </div>
              {staged.map((f) => row(f, true))}
            </>
          )}

          {unstaged.length > 0 && (
            <>
              <div className="git-section">
                Modifiche ({unstaged.length})
                <button
                  className="git-section-act"
                  disabled={busy}
                  // A conflict is added on its own, once solved: adding it tells git it is.
                  onClick={() => act(() => gitStage(vault, unstaged.filter((f) => !isConflict(f)).map((f) => f.path)))}
                >
                  aggiungi tutto
                </button>
              </div>
              {unstaged.map((f) => row(f, false))}
            </>
          )}

          {diff && (
            <pre className="git-diff">
              {diff.text.split("\n").map((line, i) => (
                <div
                  key={i}
                  className={diffLineClass(line)}
                >
                  {line || " "}
                </div>
              ))}
            </pre>
          )}

          <textarea
            className="git-message"
            placeholder="Messaggio di commit"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
          />
          <div className="git-actions">
            <button
              className="btn-primary"
              disabled={busy || !message.trim() || staged.length === 0}
              onClick={() =>
                act(async () => {
                  await gitCommit(vault, message);
                  setMessage("");
                }, "Commit creato")
              }
            >
              Commit
            </button>
            <button
              className="btn-secondary"
              disabled={busy || !message.trim() || staged.length === 0}
              title="Commit, poi push verso il remote"
              onClick={() =>
                act(async () => {
                  await gitCommit(vault, message);
                  setMessage("");
                  await gitPush(vault);
                }, "Commit e push eseguiti")
              }
            >
              Commit e push
            </button>
          </div>
        </>
      ) : (
        <div className="git-log">
          {log.length === 0 && <p className="git-clean">Nessun commit.</p>}
          {log.map((c) => (
            <div className="git-commit" key={c.hash}>
              <div className="git-commit-msg">{c.message}</div>
              <div className="git-commit-meta">
                <code>{c.hash}</code> · {c.author} · {c.date}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
