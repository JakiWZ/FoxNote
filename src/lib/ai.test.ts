import { beforeEach, describe, expect, it, vi } from "vitest";

type Handler = (e: { payload: unknown }) => void;
const handlers = new Map<string, Set<Handler>>();
const emit = (event: string, payload: unknown) =>
  handlers.get(event)?.forEach((h) => h({ payload }));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (event: string, h: Handler) => {
    if (!handlers.has(event)) handlers.set(event, new Set());
    handlers.get(event)!.add(h);
    return () => handlers.get(event)!.delete(h);
  }),
}));

const aiChat = vi.fn();
vi.mock("./api", () => ({ aiChat: (...a: unknown[]) => aiChat(...a) }));

import { chatTurn, streamChat } from "./ai";

const listeners = () => [...handlers.values()].reduce((n, s) => n + s.size, 0);
const msgs = [{ role: "user" as const, content: "ciao" }];

beforeEach(() => {
  handlers.clear();
  aiChat.mockReset();
});

describe("chatTurn", () => {
  it("offers the tools and returns the calls the model asked for", async () => {
    const calls = [{ id: "c1", name: "set_theme", arguments: '{"theme":"light"}' }];
    aiChat.mockImplementation(async (id: string) => {
      emit("ai_chunk", { id, content: "Fatto" });
      emit("ai_done", { id, error: null, toolCalls: calls });
    });
    const tools = [{ type: "function", function: { name: "set_theme" } }];
    const turn = await chatTurn({ modelId: "fast", messages: msgs, idleMinutes: 5, id: "t", tools });
    expect(turn).toEqual({ text: "Fatto", toolCalls: calls });
    expect(aiChat).toHaveBeenCalledWith("t", "fast", msgs, 5, tools);
  });

  it("returns no calls when the engine sends none", async () => {
    aiChat.mockImplementation(async (id: string) => emit("ai_done", { id, error: null }));
    const turn = await chatTurn({ modelId: "fast", messages: msgs, idleMinutes: 5, tools: [] });
    expect(turn.toolCalls).toEqual([]);
  });
});

describe("streamChat", () => {
  it("joins the chunks of its own reply, in order, and ignores other replies", async () => {
    aiChat.mockImplementation(async (id: string) => {
      emit("ai_chunk", { id, content: "Ciao" });
      emit("ai_chunk", { id: "altra", content: "INTRUSO" });
      emit("ai_chunk", { id, content: " 🦊" });
      emit("ai_done", { id: "altra", error: null });
      emit("ai_done", { id, error: null });
    });
    const pieces: string[] = [];
    const text = await streamChat({
      modelId: "fast",
      messages: msgs,
      idleMinutes: 5,
      onChunk: (c) => pieces.push(c),
      id: "mia",
    });
    expect(text).toBe("Ciao 🦊");
    expect(pieces).toEqual(["Ciao", " 🦊"]);
    expect(aiChat).toHaveBeenCalledWith("mia", "fast", msgs, 5);
  });

  it("listens before starting, so a reply that ends at once is not lost", async () => {
    aiChat.mockImplementation(async (id: string) => emit("ai_done", { id, error: null }));
    await expect(streamChat({ modelId: "fast", messages: msgs, idleMinutes: 5 })).resolves.toBe("");
  });

  it("rejects with the engine's message and stops listening", async () => {
    aiChat.mockImplementation(async (id: string) =>
      emit("ai_done", { id, error: "Il motore IA non ha risposto." })
    );
    await expect(streamChat({ modelId: "fast", messages: msgs, idleMinutes: 5 })).rejects.toThrow(
      "Il motore IA non ha risposto"
    );
    expect(listeners()).toBe(0);
  });

  it("rejects when the command itself fails (model not downloaded) and stops listening", async () => {
    aiChat.mockRejectedValue("Scarica il modello nelle impostazioni IA.");
    await expect(streamChat({ modelId: "", messages: msgs, idleMinutes: 5 })).rejects.toBe(
      "Scarica il modello nelle impostazioni IA."
    );
    expect(listeners()).toBe(0);
  });

  it("keeps two replies at the same time apart", async () => {
    aiChat.mockImplementation(async (id: string) => {
      setTimeout(() => {
        emit("ai_chunk", { id, content: id });
        emit("ai_done", { id, error: null });
      });
    });
    const [a, b] = await Promise.all([
      streamChat({ modelId: "fast", messages: msgs, idleMinutes: 5, id: "a" }),
      streamChat({ modelId: "fast", messages: msgs, idleMinutes: 5, id: "b" }),
    ]);
    expect([a, b]).toEqual(["a", "b"]);
  });
});
