import { useCallback, useEffect, useRef, useState } from "react";
import { streamChat } from "../lib/ai";
import { aiCancel, aiModels, type ChatMessage } from "../lib/api";
import { ACTION_LABELS, NOTE_CHAR_LIMIT, noteMessages, selectionMessages, type AiAction } from "../lib/aiPrompts";
import type { Settings } from "../lib/settings";
import type { AiApplyMode, AiTarget } from "../components/editor/aiApply";

export interface FoxMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  status: "streaming" | "done" | "error" | "stopped";
  // A reply to send(): shown as Markdown. Selection results stay raw even after their preview is gone.
  chat?: boolean;
  preview?: { path: string; target: AiTarget; action: AiAction };
}

interface Deps {
  settings: Settings;
  getNote: () => { path: string; name: string; text: string } | null;
  getTarget: () => AiTarget | null;
  // null: no editor is mounted (preview, Kanban…); false: the editor refused the change.
  applyAi: (t: AiTarget, result: string, mode: AiApplyMode) => boolean | null;
  notify: (msg: string) => void;
}

const hasModel = (modelId: string) =>
  aiModels().then(
    (models) => models.some((m) => m.id === modelId && m.downloaded),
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
  // Messages from send(): only these go back to the model as history.
  const chatIds = useRef(new Set<string>());
  const { aiEnabled, aiIdleMinutes, aiChatModel } = settings;

  const update = useCallback((fn: (m: FoxMessage[]) => FoxMessage[]) => {
    messagesRef.current = fn(messagesRef.current);
    setMessages(messagesRef.current);
  }, []);
  const patch = useCallback(
    (id: string, p: Partial<FoxMessage>) => update((ms) => ms.map((m) => (m.id === id ? { ...m, ...p } : m))),
    [update],
  );

  // Latest chosen model: a check that finishes after the choice changed must not apply.
  const chosenRef = useRef(aiChatModel);
  const check = useCallback((model: string) => {
    return hasModel(model).then((ok) => {
      if (chosenRef.current === model) setModelReady(ok);
      return ok;
    });
  }, []);

  const recheck = useCallback(() => {
    if (aiEnabled) void check(aiChatModel);
  }, [aiEnabled, aiChatModel, check]);

  useEffect(() => {
    chosenRef.current = aiChatModel;
    setModelReady(null);
    if (aiEnabled) void check(aiChatModel);
  }, [aiEnabled, aiChatModel, check]);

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
    current.current = null;
  }, []);

  // Runs one request; `build` is called only once the engine is known to be usable.
  const start = useCallback(
    async (
      build: () => { prompt: ChatMessage[]; user: string; preview?: FoxMessage["preview"]; chat?: boolean } | null,
    ) => {
      if (busyRef.current || !aiEnabled) return;
      const id = crypto.randomUUID();
      const messageId = crypto.randomUUID();
      // Claimed before the model check, so stop/clear/unmount during it call the request off.
      current.current = { id, messageId };
      busyRef.current = true;
      setBusy(true);
      const mine = () => current.current?.id === id;
      const release = () => {
        current.current = null;
        busyRef.current = false;
        setBusy(false);
      };
      if (modelReady !== true) {
        const ok = await check(aiChatModel);
        if (!mine()) return;
        if (!ok) return release();
      }
      const req = build();
      if (!req) return release();
      const userId = crypto.randomUUID();
      if (req.chat) chatIds.current.add(userId).add(messageId);
      update((ms) => [
        ...ms,
        { id: userId, role: "user", content: req.user, status: "done" },
        { id: messageId, role: "assistant", content: "", status: "streaming", preview: req.preview, ...(req.chat && { chat: true }) },
      ]);
      const append = (text: string) =>
        update((ms) => ms.map((m) => (m.id === messageId ? { ...m, content: m.content + text } : m)));
      let done: Partial<FoxMessage>;
      try {
        const content = await streamChat({
          modelId: aiChatModel,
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
      release();
      patch(messageId, done);
    },
    [aiEnabled, aiIdleMinutes, aiChatModel, modelReady, check, update, patch],
  );

  const send = useCallback(
    (q: string) => {
      const question = q.trim();
      if (!question) return;
      void start(() => {
        // Complete question/answer pairs only, so the roles alternate.
        const ms = messagesRef.current;
        const history = ms.flatMap((m, i) => {
          const reply = ms[i + 1];
          return chatIds.current.has(m.id) && m.role === "user" && reply?.status === "done" && chatIds.current.has(reply.id)
            ? [m, reply].map(({ role, content }) => ({ role, content }))
            : [];
        });
        return { prompt: noteMessages(getNote(), history, question), user: question, chat: true };
      });
    },
    [start, getNote],
  );

  const runAction = useCallback(
    (action: AiAction) => {
      if (busyRef.current) return notify("La volpe sta già rispondendo.");
      void start(() => {
        const notice = (content: string) => {
          update((ms) => [...ms, { id: crypto.randomUUID(), role: "assistant", content, status: "done" }]);
          return null;
        };
        const target = getTarget();
        if (!target) return notice("Seleziona del testo nella nota.");
        // A longer selection would be clipped for the model, and «Sostituisci» would then drop its tail.
        if (target.text.length > NOTE_CHAR_LIMIT) return notice("Selezione troppo lunga: selezionane una parte.");
        return {
          prompt: selectionMessages(action, target.text),
          user: ACTION_LABELS[action],
          preview: { path: getNote()?.path ?? "", target, action },
        };
      });
    },
    [start, getTarget, getNote, update, notify],
  );

  const apply = useCallback(
    (messageId: string, mode: AiApplyMode) => {
      const msg = messagesRef.current.find((m) => m.id === messageId);
      if (!msg?.preview || msg.status !== "done") return;
      if (getNote()?.path !== msg.preview.path) {
        notify("Apri la nota originale per applicare il risultato.");
        return;
      }
      const applied = applyAi(msg.preview.target, msg.content, mode);
      if (!applied) {
        notify(applied === null ? "Torna all'editor per applicare il risultato." : "La nota è cambiata: rilancia il comando.");
        return;
      }
      patch(messageId, { preview: undefined });
    },
    [getNote, applyAi, notify, patch],
  );

  const discard = useCallback((messageId: string) => patch(messageId, { preview: undefined }), [patch]);

  const clear = useCallback(() => {
    stop();
    chatIds.current.clear();
    update(() => []);
  }, [stop, update]);

  const blocked = !aiEnabled ? "disabled" : modelReady === false ? "no-model" : null;
  return { messages, busy, blocked, model: aiChatModel, send, runAction, stop, clear, apply, discard, recheck } as const;
}
