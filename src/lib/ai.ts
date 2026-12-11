// Streams a local-model reply: listens for the Rust events, then starts the chat.
import { listen } from "@tauri-apps/api/event";
import { aiChat, type ChatMessage } from "./api";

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
export async function streamChat({
  modelId,
  messages,
  idleMinutes,
  onChunk,
  id = crypto.randomUUID(),
}: StreamOptions): Promise<string> {
  let text = "";
  let finish!: (error: string | null) => void;
  const finished = new Promise<string | null>((r) => (finish = r));
  // Listen before starting, or the first chunks could arrive unheard.
  const offChunk = await listen<{ id: string; content: string }>("ai_chunk", (e) => {
    if (e.payload.id !== id) return;
    text += e.payload.content;
    onChunk?.(e.payload.content);
  });
  const offDone = await listen<{ id: string; error: string | null }>("ai_done", (e) => {
    if (e.payload.id === id) finish(e.payload.error);
  });
  try {
    await aiChat(id, modelId, messages, idleMinutes);
    const error = await finished;
    if (error) throw new Error(error);
    return text;
  } finally {
    offChunk();
    offDone();
  }
}
