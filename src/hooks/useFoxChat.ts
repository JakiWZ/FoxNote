import { useCallback, useEffect, useRef, useState } from "react";
import { streamChat } from "../lib/ai";
import { aiCancel, aiModels, type ChatMessage } from "../lib/api";
import { ACTION_LABELS, noteMessages, selectionMessages, type AiAction } from "../lib/aiPrompts";
import type { Settings } from "../lib/settings";
import type { AiApplyMode, AiTarget } from "../components/editor/aiApply";

export interface FoxMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  status: "streaming" | "done" | "error" | "stopped";
  preview?: { path: string; target: AiTarget; action: AiAction };
}

interface Deps {
  settings: Settings;
  getNote: () => { path: string; name: string; text: string } | null;
  getTarget: () => AiTarget | null;
  applyAi: (t: AiTarget, result: string, mode: AiApplyMode) => boolean;
  notify: (msg: string) => void;
}

const MODEL_ID = "fast";

const hasModel = () =>
  aiModels().then(
    (models) => models.some((m) => m.id === MODEL_ID && m.downloaded),
    () => false,
  );

/** The fox chat's conversation, kept in memory only. */
export function useFoxChat({ settings, getNote, getTarget, applyAi, notify }: Deps) {
  const [messages, setMessages] = useState<FoxMessage[]>([]);
  const [busy, setBusy] = useState(false);
  // null = not checked yet: a send checks it before asking the engine.
  const [modelReady, setModelReady] = useState<boolean | null>(null);
  // Refs, so two calls in the same tick see each other and late callbacks see the latest state.
  const messagesRef = useRef(messages);
  const busyRef = useRef(false);
  const current = useRef<{ id: string; messageId: string } | null>(null);
  const { aiEnabled, aiIdleMinutes } = settings;

  const update = useCallback((fn: (m: FoxMessage[]) => FoxMessage[]) => {
    messagesRef.current = fn(messagesRef.current);
    setMessages(messagesRef.current);
  }, []);
  const patch = useCallback(
    (id: string, p: Partial<FoxMessage>) => update((ms) => ms.map((m) => (m.id === id ? { ...m, ...p } : m))),
    [update],
  );

  useEffect(() => {
    if (!aiEnabled) return;
    let live = true;
    void hasModel().then((ok) => live && setModelReady(ok));
    return () => {
      live = false;
    };
  }, [aiEnabled]);

  const stop = useCallback(() => {
    const run = current.current;
    if (!run) return;
    current.current = null;
    busyRef.current = false;
    setBusy(false);
    aiCancel(run.id).catch(() => {});
    patch(run.messageId, { status: "stopped", preview: undefined });
  }, [patch]);

  useEffect(() => () => {
    if (current.current) aiCancel(current.current.id).catch(() => {});
  }, []);

  // Runs one request; `build` is called only once the engine is known to be usable.
  const start = useCallback(
    async (build: () => { prompt: ChatMessage[]; user: string; preview?: FoxMessage["preview"] } | null) => {
      if (busyRef.current || !aiEnabled) return;
      busyRef.current = true;
      setBusy(true);
      if (modelReady !== true) {
        const ok = await hasModel();
        setModelReady(ok);
        if (!ok) {
          busyRef.current = false;
          setBusy(false);
          return;
        }
      }
      const req = build();
      if (!req) {
        busyRef.current = false;
        setBusy(false);
        return;
      }
      const id = crypto.randomUUID();
      const messageId = crypto.randomUUID();
      current.current = { id, messageId };
      update((ms) => [
        ...ms,
        { id: crypto.randomUUID(), role: "user", content: req.user, status: "done" },
        { id: messageId, role: "assistant", content: "", status: "streaming", preview: req.preview },
      ]);
      const mine = () => current.current?.id === id;
      const append = (text: string) =>
        update((ms) => ms.map((m) => (m.id === messageId ? { ...m, content: m.content + text } : m)));
      let done: Partial<FoxMessage>;
      try {
        const content = await streamChat({
          modelId: MODEL_ID,
          messages: req.prompt,
          idleMinutes: aiIdleMinutes,
          id,
          onChunk: (t) => mine() && append(t),
        });
        done = { status: "done", content };
      } catch (e) {
        done = { status: "error", content: e instanceof Error ? e.message : String(e), preview: undefined };
      }
      if (!mine()) return;
      current.current = null;
      busyRef.current = false;
      setBusy(false);
      patch(messageId, done);
    },
    [aiEnabled, aiIdleMinutes, modelReady, update, patch],
  );

  const send = useCallback(
    (q: string) => {
      const question = q.trim();
      if (!question) return;
      void start(() => {
        const history = messagesRef.current
          .filter((m) => m.status === "done")
          .map(({ role, content }) => ({ role, content }));
        return { prompt: noteMessages(getNote(), history, question), user: question };
      });
    },
    [start, getNote],
  );

  const runAction = useCallback(
    (action: AiAction) => {
      void start(() => {
        const target = getTarget();
        if (!target) {
          update((ms) => [
            ...ms,
            { id: crypto.randomUUID(), role: "assistant", content: "Seleziona del testo nella nota.", status: "done" },
          ]);
          return null;
        }
        return {
          prompt: selectionMessages(action, target.text),
          user: ACTION_LABELS[action],
          preview: { path: getNote()?.path ?? "", target, action },
        };
      });
    },
    [start, getTarget, getNote, update],
  );

  const apply = useCallback(
    (messageId: string, mode: AiApplyMode) => {
      const msg = messagesRef.current.find((m) => m.id === messageId);
      if (!msg?.preview || msg.status !== "done") return;
      if (getNote()?.path !== msg.preview.path) {
        notify("Apri la nota originale per applicare il risultato.");
        return;
      }
      if (!applyAi(msg.preview.target, msg.content, mode)) {
        notify("La nota è cambiata: rilancia il comando.");
        return;
      }
      patch(messageId, { preview: undefined });
    },
    [getNote, applyAi, notify, patch],
  );

  const discard = useCallback((messageId: string) => patch(messageId, { preview: undefined }), [patch]);

  const clear = useCallback(() => {
    stop();
    update(() => []);
  }, [stop, update]);

  const blocked = !aiEnabled ? "disabled" : modelReady === false ? "no-model" : null;
  return { messages, busy, blocked, send, runAction, stop, clear, apply, discard } as const;
}
