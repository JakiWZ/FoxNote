// Streams a local-model reply: listens for the Rust events, then starts the chat.
import { listen } from "@tauri-apps/api/event";
import { aiChat, type ChatMessage, type ToolCall } from "./api";

interface StreamOptions {
  /** Catalog id of the downloaded model, e.g. "fast". */
  modelId: string;
  messages: ChatMessage[];
  /** Minutes without requests after which the engine frees the model. */
  idleMinutes: number;
  onChunk?: (text: string) => void;
  /** Pass your own id to stop the reply later with `aiCancel(id)`. */
  id?: string;
}

/** Resolves with the whole reply; rejects with the engine's error message. */
export async function streamChat(options: StreamOptions): Promise<string> {
  return (await chatTurn(options)).text;
}

/** One model turn with tools offered: its text and the tool calls it asked for. */
export async function chatTurn({
  modelId,
  messages,
  idleMinutes,
  onChunk,
  id = crypto.randomUUID(),
  tools,
}: StreamOptions & { tools?: unknown[] }): Promise<{ text: string; toolCalls: ToolCall[] }> {
  let text = "";
  type Done = { error: string | null; toolCalls?: ToolCall[] };
  let finish!: (done: Done) => void;
  const finished = new Promise<Done>((r) => (finish = r));
  // Listen before starting, or the first chunks could arrive unheard.
  const offChunk = await listen<{ id: string; content: string }>("ai_chunk", (e) => {
    if (e.payload.id !== id) return;
    text += e.payload.content;
    onChunk?.(e.payload.content);
  });
  const offDone = await listen<Done & { id: string }>("ai_done", (e) => {
    if (e.payload.id === id) finish(e.payload);
  });
  try {
    // Plain chats keep the four-argument call.
    if (tools) await aiChat(id, modelId, messages, idleMinutes, tools);
    else await aiChat(id, modelId, messages, idleMinutes);
    const { error, toolCalls = [] } = await finished;
    if (error) throw new Error(error);
    return { text, toolCalls };
  } finally {
    offChunk();
    offDone();
  }
}
