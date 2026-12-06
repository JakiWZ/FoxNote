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

import { keepAlive, streamChat } from "./ai";
import { DEFAULT_SETTINGS } from "./settings";

const listeners = () => [...handlers.values()].reduce((n, s) => n + s.size, 0);
const msgs = [{ role: "user" as const, content: "ciao" }];

beforeEach(() => {
  handlers.clear();
  aiChat.mockReset();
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
      model: "m",
      messages: msgs,
      keepAlive: "5m",
      onChunk: (c) => pieces.push(c),
      id: "mia",
    });
    expect(text).toBe("Ciao 🦊");
    expect(pieces).toEqual(["Ciao", " 🦊"]);
    expect(aiChat).toHaveBeenCalledWith("mia", "m", msgs, "5m");
  });

  it("listens before starting, so a reply that ends at once is not lost", async () => {
    aiChat.mockImplementation(async (id: string) => emit("ai_done", { id, error: null }));
    await expect(streamChat({ model: "m", messages: msgs, keepAlive: "5m" })).resolves.toBe("");
  });

  it("rejects with Ollama's message and stops listening", async () => {
    aiChat.mockImplementation(async (id: string) =>
      emit("ai_done", { id, error: "Ollama non risponde: è avviato?" })
    );
    await expect(streamChat({ model: "m", messages: msgs, keepAlive: "5m" })).rejects.toThrow(
      "Ollama non risponde"
    );
    expect(listeners()).toBe(0);
  });

  it("rejects when the command itself fails (no model chosen) and stops listening", async () => {
    aiChat.mockRejectedValue("Scegli un modello nelle impostazioni IA.");
    await expect(streamChat({ model: "", messages: msgs, keepAlive: "5m" })).rejects.toBe(
      "Scegli un modello nelle impostazioni IA."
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
      streamChat({ model: "m", messages: msgs, keepAlive: "5m", id: "a" }),
      streamChat({ model: "m", messages: msgs, keepAlive: "5m", id: "b" }),
    ]);
    expect([a, b]).toEqual(["a", "b"]);
  });
});

describe("keepAlive", () => {
  it("turns the idle minutes into Ollama's duration", () => {
    expect(keepAlive({ ...DEFAULT_SETTINGS, aiIdleMinutes: 12 })).toBe("12m");
  });
});
