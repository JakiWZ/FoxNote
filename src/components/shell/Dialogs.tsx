// Modal dialog boxes: the in-app replacements for window.prompt/confirm that
// the packaged WKWebView does not allow. The DialogProvider owns which one is
// currently open; these are the visual components.
import { useEffect, useRef, useState } from "react";
import { resolveEmbed } from "../../lib/embeds";

export function InputDialog({
  kind,
  title,
  initial,
  onCancel,
  onConfirm,
}: {
  kind: "input" | "confirm";
  title: string;
  initial: string;
  onCancel: () => void;
  onConfirm: (v: string) => void;
}) {
  const [value, setValue] = useState(initial);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);
  const submit = () => {
    if (kind === "confirm") return onConfirm("ok");
    if (value.trim()) onConfirm(value);
    else onCancel();
  };
  return (
    <div className="modal-overlay" onClick={onCancel}>
      <div
        className="settings-modal"
        style={{ maxWidth: 420 }}
        onClick={(e) => e.stopPropagation()}
      >
        <h2 style={{ fontSize: 15 }}>{title}</h2>
        {kind === "input" && (
          <input
            ref={inputRef}
            spellCheck={false}
            autoCorrect="off"
            autoCapitalize="off"
            className="dialog-input"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") submit();
              if (e.key === "Escape") onCancel();
            }}
          />
        )}
        <div className="settings-actions">
          <span style={{ flex: 1 }} />
          <button className="btn-secondary" onClick={onCancel}>
            Annulla
          </button>
          <button className="btn-primary" onClick={submit}>
            {kind === "confirm" ? "Conferma" : "OK"}
          </button>
        </div>
      </div>
    </div>
  );
}

export function EmbedDialog({
  onCancel,
  onConfirm,
}: {
  onCancel: () => void;
  onConfirm: (url: string) => void;
}) {
  const [value, setValue] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => inputRef.current?.focus(), []);

  const trimmed = value.trim();
  const resolved = trimmed ? resolveEmbed(trimmed) : null;
  const hint = !trimmed
    ? "Incolla un link: Figma, Gist, Drive, YouTube, Excalidraw, un PDF…"
    : !resolved
      ? "Link non riconosciuto. Usa un URL http(s) o un PDF del vault."
      : resolved.kind === "link-card"
        ? resolved.src
          ? `Dominio non in elenco (${resolved.provider}): sarà mostrato come scheda, con «Apri nel browser».`
          : `${resolved.provider} non permette l'incorporamento: sarà mostrato come scheda.`
        : resolved.kind === "video-card"
          ? `${resolved.provider}: scheda con anteprima, il video si apre nel browser.`
          : `Riconosciuto: ${resolved.provider}`;

  const submit = () => {
    if (trimmed) onConfirm(trimmed);
    else onCancel();
  };

  return (
    <div className="modal-overlay" onClick={onCancel}>
      <div
        className="settings-modal"
        style={{ maxWidth: 460 }}
        onClick={(e) => e.stopPropagation()}
      >
        <h2 style={{ fontSize: 15 }}>Incorpora contenuto</h2>
        <input
          ref={inputRef}
          spellCheck={false}
          autoCorrect="off"
          autoCapitalize="off"
          className="dialog-input"
          placeholder="https://…  oppure  cartella/file.pdf"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") submit();
            if (e.key === "Escape") onCancel();
          }}
        />
        <p className="hint">{hint}</p>
        <div className="settings-actions">
          <button className="btn-secondary" onClick={onCancel}>
            Annulla
          </button>
          <button className="btn-primary" onClick={submit} disabled={!trimmed}>
            Incorpora
          </button>
        </div>
      </div>
    </div>
  );
}

export function ToastBox({ msg, onClose }: { msg: string; onClose: () => void }) {
  return (
    <div
      style={{
        position: "fixed",
        bottom: 44,
        left: "50%",
        transform: "translateX(-50%)",
        background: "var(--bg-alt)",
        border: "1px solid var(--border)",
        borderRadius: 8,
        padding: "10px 16px",
        boxShadow: "0 6px 20px rgba(0,0,0,0.4)",
        zIndex: 2000,
        maxWidth: 480,
        fontSize: 13,
        color: "var(--text)",
      }}
      onClick={onClose}
    >
      {msg}
    </div>
  );
}
