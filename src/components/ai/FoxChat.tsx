import { useEffect, useRef, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import Icon from "../shell/Icon";
import { ACTION_LABELS, type AiAction } from "../../lib/aiPrompts";
import type { useFoxChat } from "../../hooks/useFoxChat";
import { foxMarkdown } from "./foxMarkdown";

export type FoxChatState = ReturnType<typeof useFoxChat>;

interface Props {
  chat: FoxChatState;
  onClose: () => void;
  openSettings: () => void;
  askConfirm: (title: string, message?: string) => Promise<boolean>;
}

const MODEL_NAME = { fast: "Rapido", light: "Leggero" };

/** The floating fox chat window. */
export default function FoxChat({ chat, onClose, openSettings, askConfirm }: Props) {
  const { messages, busy, blocked, model, send, runAction, stop, clear, apply, discard, recheck, decide, undoAll } = chat;
  const [text, setText] = useState("");
  const modelName = MODEL_NAME[model];
  const blockedText = {
    disabled: "L'IA locale è spenta.",
    "no-model": `Scarica il modello ${modelName} per usare la volpe.`,
  };
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => inputRef.current?.focus(), []);
  // Own effect: recheck changes when IA is toggled in Settings, and must not refocus the chat then.
  useEffect(() => recheck(), [recheck]);

  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [messages]);

  // Never let a reply navigate the webview: http(s) opens in the browser, the rest is ignored.
  // Ask first: a prompt-injected note can make the model put the note's text into a URL.
  const openLink = (e: React.MouseEvent) => {
    const link = (e.target as HTMLElement).closest("a");
    if (!link) return;
    e.preventDefault();
    const href = link.getAttribute("href") ?? "";
    if (!/^https?:\/\//i.test(href)) return;
    void askConfirm("Aprire il link nel browser?", href)
      .then((ok) => (ok ? openUrl(href) : undefined))
      .catch(() => {});
  };

  const submit = () => {
    if (!text.trim()) return;
    send(text);
    setText("");
  };

  return (
    <div
      className="fox-chat"
      role="dialog"
      aria-label="Volpe IA"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <div className="fox-chat-head">
        <span className="fox-chat-title">Volpe · {modelName}</span>
        <button onClick={clear}>Nuova chat</button>
        <button onClick={onClose} aria-label="Chiudi" title="Chiudi">
          <Icon name="x" size={14} />
        </button>
      </div>
      {blocked && (
        <div className="fox-chat-blocked">
          <span>{blockedText[blocked]}</span>
          <button onClick={openSettings}>Apri impostazioni</button>
        </div>
      )}
      <div
        className="fox-chat-list"
        ref={listRef}
        onClick={openLink}
        onAuxClick={openLink}
      >
        {messages.map((m) => (
          <div key={m.id} className={`fox-msg ${m.role} ${m.status}`}>
            {/* Selection results stay raw: they are exactly what goes into the note. */}
            {m.chat && m.status !== "error" && m.content ? (
              <div className="fox-msg-md" dangerouslySetInnerHTML={{ __html: foxMarkdown(m.content) }} />
            ) : (
              <div className="fox-msg-text">{m.content || (m.status === "streaming" ? "…" : "")}</div>
            )}
            {m.actions && (
              <ul className="fox-msg-done">
                {m.actions.map((a, i) => (
                  <li key={i} className={a.state}>
                    {a.state === "done" ? "✓" : a.state === "skipped" ? "–" : "✗"} {a.summary}
                  </li>
                ))}
              </ul>
            )}
            {m.pending && (
              <div className="fox-msg-pending">
                <div>La volpe vuole: {m.pending}</div>
                <div className="fox-msg-actions">
                  <button onClick={() => decide(m.id, true)}>Esegui</button>
                  <button onClick={() => decide(m.id, false)}>Salta</button>
                </div>
              </div>
            )}
            {m.undoable && m.status === "done" && (
              <div className="fox-msg-actions">
                <button onClick={() => void undoAll(m.id)}>Annulla tutto</button>
              </div>
            )}
            {m.status === "stopped" && <div className="fox-msg-note">Interrotto</div>}
            {m.preview && m.status === "done" && (
              <div className="fox-msg-actions">
                {/* «Continua» returns only the continuation: replacing would delete the selection. */}
                {m.preview.action !== "continue" && <button onClick={() => apply(m.id, "replace")}>Sostituisci</button>}
                <button onClick={() => apply(m.id, "below")}>Inserisci sotto</button>
                <button onClick={() => discard(m.id)}>Scarta</button>
              </div>
            )}
          </div>
        ))}
      </div>
      <div className="fox-chat-chips">
        {(Object.keys(ACTION_LABELS) as AiAction[]).map((a) => (
          <button key={a} onClick={() => runAction(a)} disabled={busy}>
            {ACTION_LABELS[a]}
          </button>
        ))}
        {busy && (
          <button className="fox-chat-stop" onClick={stop}>
            Ferma
          </button>
        )}
      </div>
      <textarea
        ref={inputRef}
        className="fox-chat-input"
        rows={2}
        placeholder="Chiedi alla volpe…"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          // Enter during an IME composition confirms the characters, it does not send.
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            submit();
          }
        }}
      />
    </div>
  );
}
