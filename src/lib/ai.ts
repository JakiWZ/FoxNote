// Streams a local-model reply: listens for the Rust events, then starts the chat.
import { listen } from "@tauri-apps/api/event";
import { aiChat, type ChatMessage } from "./api";
import type { Settings } from "./settings";

interface StreamOptions {
  model: string;
  messages: ChatMessage[];
  keepAlive: string;
  onChunk?: (text: string) => void;
  /** Pass your own id to stop the reply later with `aiCancel(id)`. */
  id?: string;
}

/** Resolves with the whole reply; rejects with Ollama's error message. */
export async function streamChat({
  model,
  messages,
  keepAlive,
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
    await aiChat(id, model, messages, keepAlive);
    const error = await finished;
    if (error) throw new Error(error);
    return text;
  } finally {
    offChunk();
    offDone();
  }
}

/** How long Ollama keeps the model loaded after the last request. */
export const keepAlive = (s: Settings) => `${s.aiIdleMinutes}m`;
