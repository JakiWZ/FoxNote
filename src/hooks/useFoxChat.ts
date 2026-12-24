import { useCallback, useEffect, useRef, useState } from "react";
import { chatTurn, streamChat } from "../lib/ai";
import { aiCancel, aiModels, type ChatMessage } from "../lib/api";
import { ACTION_LABELS, AGENT_INTRO, NOTE_CHAR_LIMIT, noteMessages, selectionMessages, type AiAction } from "../lib/aiPrompts";
import { prepareCall, toolSchemas, type ToolDeps } from "../lib/aiTools";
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
  /** Actions the fox took or proposed while answering, in order. */
  actions?: { summary: string; state: "done" | "skipped" | "error" }[];
  /** An action waiting for «Esegui» / «Salta». */
  pending?: string;
  /** Some actions of this reply can be undone. */
  undoable?: boolean;
}

/** Tool rounds per question: a small model can loop on the same call. */
export const MAX_ROUNDS = 6;

interface Deps {
  settings: Settings;
  getNote: () => { path: string; name: string; text: string } | null;
  getTarget: () => AiTarget | null;
  // null: no editor is mounted (preview, Kanban…); false: the editor refused the change.
  applyAi: (t: AiTarget, result: string, mode: AiApplyMode) => boolean | null;
  notify: (msg: string) => void;
  /** Lets the fox act on the app; without it the chat only talks. */
  getToolDeps?: () => ToolDeps | null;
}

const hasModel = (modelId: string) =>
  aiModels().then(
    (models) => models.some((m) => m.id === modelId && m.downloaded),
    () => false,
  );

/** The fox chat's conversation, kept in memory only. */
export function useFoxChat({ settings, getNote, getTarget, applyAi, notify, getToolDeps }: Deps) {
  const [messages, setMessages] = useState<FoxMessage[]>([]);
  const [busy, setBusy] = useState(false);
  // null = not checked yet: a send checks it before asking the engine.
  const [modelReady, setModelReady] = useState<boolean | null>(null);
  // Refs, so two calls in the same tick see each other and late callbacks see the latest state.
  const messagesRef = useRef(messages);
  const busyRef = useRef(false);
  // `engineId`: the request now under way, when a tool loop sends more than one.
  const current = useRef<{ id: string; messageId: string; engineId?: string } | null>(null);
  // Messages from send(): only these go back to the model as history.
  const chatIds = useRef(new Set<string>());
  // The answer the waiting action gets: true = run it.
  const decideRef = useRef<{ messageId: string; resolve: (run: boolean) => void } | null>(null);
  const undos = useRef(new Map<string, (() => Promise<void>)[]>());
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
    aiCancel(run.engineId ?? run.id).catch(() => {});
    decideRef.current?.resolve(false);
    decideRef.current = null;
    patch(run.messageId, { status: "stopped", preview: undefined, pending: undefined });
  }, [patch]);

  useEffect(() => () => {
    if (current.current) aiCancel(current.current.engineId ?? current.current.id).catch(() => {});
    current.current = null;
  }, []);

  // Model turn → tool calls → results back, until the model answers in words.
  const agentLoop = useCallback(async (
    convo: ChatMessage[],
    deps: ToolDeps,
    opts: { modelId: string; idleMinutes: number; id: string; onChunk: (t: string) => void },
    messageId: string,
    mine: () => boolean,
  ) => {
    const tools = toolSchemas(deps.commands);
    const msg = () => messagesRef.current.find((m) => m.id === messageId);
    const note = (a: NonNullable<FoxMessage["actions"]>[number]) =>
      patch(messageId, { actions: [...(msg()?.actions ?? []), a] });
    for (let round = 0; round < MAX_ROUNDS; round++) {
      // Each round is its own engine request; Stop cancels the one under way.
      const id = round === 0 ? opts.id : crypto.randomUUID();
      if (mine()) current.current = { ...current.current!, engineId: id };
      const turn = await chatTurn({ ...opts, id, messages: convo, tools });
      if (!mine() || turn.toolCalls.length === 0) return;
      convo = [
        ...convo,
        {
          role: "assistant",
          content: turn.text,
          tool_calls: turn.toolCalls.map((c) => ({ id: c.id, type: "function" as const, function: { name: c.name, arguments: c.arguments } })),
        },
      ];
      for (const call of turn.toolCalls) {
        const p = prepareCall(call, deps);
        let result: string;
        if (!p.ok) {
          result = `Errore: ${p.error}`;
        } else {
          let run = p.risk === "safe";
          if (!run) {
            patch(messageId, { pending: p.summary });
            run = await new Promise<boolean>((resolve) => (decideRef.current = { messageId, resolve }));
            decideRef.current = null;
            if (!mine()) return;
            patch(messageId, { pending: undefined });
          }
          if (!run) {
            note({ summary: p.summary, state: "skipped" });
            result = "L'utente ha scelto di non farlo.";
          } else {
            try {
              const out = await p.run();
              if (out.undo) {
                undos.current.set(messageId, [...(undos.current.get(messageId) ?? []), out.undo]);
                patch(messageId, { undoable: true });
              }
              note({ summary: p.summary, state: "done" });
              result = out.result;
            } catch (e) {
              console.error("fox tool failed", e);
              note({ summary: p.summary, state: "error" });
              result = "Errore: l'azione non è riuscita.";
            }
          }
        }
        if (!mine()) return;
        convo = [...convo, { role: "tool", tool_call_id: call.id, content: result }];
      }
    }
    patch(messageId, { content: `${msg()?.content ?? ""}\n\n_Mi fermo qui: troppi passaggi per una richiesta._` });
  }, [patch]);

  // Runs one request; `build` is called only once the engine is known to be usable.
  const start = useCallback(
    async (
      build: () => { prompt: ChatMessage[]; user: string; preview?: FoxMessage["preview"]; chat?: boolean; tools?: ToolDeps } | null,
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
      // One reply per request: each round of the loop goes out with a fresh id.
      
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
        const opts = { modelId: aiChatModel, idleMinutes: aiIdleMinutes, id, onChunk: (t: string) => mine() && append(t) };
        if (req.tools) {
          await agentLoop(req.prompt, req.tools, opts, messageId, mine);
          if (!mine()) return;
          const last = messagesRef.current.find((m) => m.id === messageId);
          done = { status: "done", content: last?.content ?? "" };
        } else {
          done = { status: "done", content: await streamChat({ ...opts, messages: req.prompt }) };
        }
      } catch (e) {
        done = { status: "error", content: e instanceof Error ? e.message : String(e), preview: undefined };
      }
      if (!mine()) return;
      release();
      patch(messageId, done);
    },
    [aiEnabled, aiIdleMinutes, aiChatModel, modelReady, check, update, patch, agentLoop],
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
        const prompt = noteMessages(getNote(), history, question);
        const tools = getToolDeps?.() ?? undefined;
        if (tools) prompt[0] = { ...prompt[0], content: `${AGENT_INTRO}\n\n${prompt[0].content}` };
        return { prompt, user: question, chat: true, tools };
      });
    },
    [start, getNote, getToolDeps],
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

  /** «Esegui» (true) or «Salta» (false) for the action waiting in `messageId`. */
  const decide = useCallback((messageId: string, run: boolean) => {
    const d = decideRef.current;
    // A double click finds it already answered.
    if (d?.messageId !== messageId) return;
    decideRef.current = null;
    d.resolve(run);
  }, []);

  /** Undoes this reply's actions, newest first. */
  const undoAll = useCallback(
    async (messageId: string) => {
      const list = undos.current.get(messageId);
      if (!list) return;
      undos.current.delete(messageId);
      patch(messageId, { undoable: false });
      try {
        for (const undo of [...list].reverse()) await undo();
        notify("Azioni della volpe annullate.");
      } catch (e) {
        console.error("fox undo failed", e);
        notify("Non sono riuscita ad annullare tutto.");
      }
    },
    [patch, notify],
  );

  const clear = useCallback(() => {
    stop();
    chatIds.current.clear();
    undos.current.clear();
    update(() => []);
  }, [stop, update]);

  const blocked = !aiEnabled ? "disabled" : modelReady === false ? "no-model" : null;
  return { messages, busy, blocked, model: aiChatModel, send, runAction, stop, clear, apply, discard, recheck, decide, undoAll } as const;
}
