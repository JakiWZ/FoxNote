import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { aiDownload, aiDownloadCancel, aiModels, type AiModel } from "../../lib/api";
import { streamChat } from "../../lib/ai";
import type { AiChatModel } from "../../lib/settings";

// Peak RAM measured on the target Mac; the catalog only knows download sizes.
const CHOICES: { id: AiChatModel; label: string; ramGb: string }[] = [
  { id: "fast", label: "Rapido — Gemma 4 E4B", ramGb: "5.5" },
  { id: "light", label: "Leggero — Gemma 4 E2B", ramGb: "3.5" },
  { id: "agent", label: "Agente — Qwen3.6 35B-A3B", ramGb: "18" },
];

interface Props {
  model: AiChatModel;
  idleMinutes: number;
  onModel: (m: AiChatModel) => void;
}

export default function AiModelPicker({ model, idleMinutes, onModel }: Props) {
  const [models, setModels] = useState<AiModel[]>([]);
  // Percent per model while it downloads; a key is present for the whole download.
  const [progress, setProgress] = useState<Record<string, number>>({});
  // Per model, so one model finishing does not hide another one's failure.
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [reply, setReply] = useState<string | null>(null);
  const [trying, setTrying] = useState(false);
  // Synchronous guards: state updates land after a fast second click.
  const started = useRef(new Set<string>());
  const tryingRef = useRef(false);

  const refresh = () => aiModels().then(setModels).catch(() => {});

  useEffect(() => {
    refresh();
    const subs = [
      listen<{ id: string; done: number; total: number }>("ai_download_progress", (e) => {
        const { id, done, total } = e.payload;
        setProgress((p) => ({ ...p, [id]: total > 0 ? Math.floor((done / total) * 100) : 0 }));
      }),
      listen<{ id: string; error: string | null }>("ai_download_done", (e) => {
        const { id, error } = e.payload;
        started.current.delete(id);
        setProgress(({ [id]: _, ...rest }) => rest);
        setErrors(({ [id]: _, ...rest }) => (error ? { ...rest, [id]: error } : rest));
        if (!error) refresh();
      }),
    ];
    return () => subs.forEach((s) => s.then((off) => off()));
  }, []);

  const download = (id: string) => {
    if (started.current.has(id)) return;
    started.current.add(id);
    setErrors(({ [id]: _, ...rest }) => rest);
    setProgress((p) => ({ ...p, [id]: 0 }));
    aiDownload(id).catch(() => {
      started.current.delete(id);
      setProgress(({ [id]: _, ...rest }) => rest);
      setErrors((e) => ({ ...e, [id]: "Download non riuscito." }));
    });
  };

  const prova = async () => {
    if (tryingRef.current) return;
    tryingRef.current = true;
    setTrying(true);
    setReply("");
    try {
      await streamChat({
        modelId: model,
        idleMinutes,
        messages: [{ role: "user", content: "Rispondi solo: ok" }],
        onChunk: (t) => setReply((r) => (r ?? "") + t),
      });
    } catch (e) {
      setReply(e instanceof Error ? e.message : "Prova non riuscita.");
    } finally {
      tryingRef.current = false;
      setTrying(false);
    }
  };

  const selectedReady = models.find((m) => m.id === model)?.downloaded ?? false;

  return (
    <div className="ai-models">
      {CHOICES.map(({ id, label, ramGb }) => {
        const info = models.find((m) => m.id === id);
        const pct = progress[id];
        return (
          <div className="ai-model-row" key={id}>
            <label>
              <input
                type="radio"
                name="ai-model"
                checked={model === id}
                onChange={() => onModel(id)}
              />{" "}
              {label}
            </label>
            <span className="setting-hint">
              {info ? `${(info.size / 1e9).toFixed(1)} GB · ` : ""}
              {ramGb} GB di RAM
            </span>
            {pct !== undefined ? (
              <>
                <span>{pct}%</span>
                <button
                  className="btn-secondary"
                  aria-label={`Annulla download ${label}`}
                  onClick={() => aiDownloadCancel(id).catch(() => {})}>
                  Annulla
                </button>
              </>
            ) : info?.downloaded ? (
              <span>Scaricato</span>
            ) : (
              <button className="btn-secondary" onClick={() => download(id)}>
                Scarica
              </button>
            )}
          </div>
        );
      })}
      {Object.entries(errors).map(([id, msg]) => (
        <div className="hint" role="alert" key={id}>{msg}</div>
      ))}
      <div className="ai-model-row">
        <button className="btn-secondary" disabled={!selectedReady || trying} onClick={prova}>
          Prova
        </button>
        {reply !== null && <span aria-live="polite">{reply}</span>}
      </div>
    </div>
  );
}
