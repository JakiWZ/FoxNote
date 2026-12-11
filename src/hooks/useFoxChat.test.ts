import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";

interface StreamArgs {
  modelId: string;
  messages: { role: string; content: string }[];
  idleMinutes: number;
  onChunk?: (t: string) => void;
  id?: string;
}
const streamChat = vi.fn<(o: StreamArgs) => Promise<string>>();
const aiCancel = vi.fn();
const aiModels = vi.fn();
vi.mock("../lib/ai", () => ({ streamChat: (o: StreamArgs) => streamChat(o) }));
vi.mock("../lib/api", () => ({
  aiCancel: (id: string) => aiCancel(id),
  aiModels: () => aiModels(),
}));

import { useFoxChat } from "./useFoxChat";
import { DEFAULT_SETTINGS } from "../lib/settings";
import { NOTE_CHAR_LIMIT } from "../lib/aiPrompts";
import type { AiTarget } from "../components/editor/aiApply";

const on = { ...DEFAULT_SETTINGS, aiEnabled: true, aiIdleMinutes: 7 };
const note = { path: "a.md", name: "a", text: "testo della nota" };
const target: AiTarget = { from: 0, to: 5, text: "testo" };

// A stream the test drives by hand: push chunks, then finish or fail.
function pending() {
  let args!: StreamArgs;
  let resolve!: (t: string) => void;
  let reject!: (e: unknown) => void;
  streamChat.mockImplementationOnce((o) => {
    args = o;
    return new Promise<string>((res, rej) => {
      resolve = res;
      reject = rej;
    });
  });
  return {
    args: () => args,
    chunk: (t: string) => act(() => args.onChunk?.(t)),
    finish: (t: string) => act(async () => resolve(t)),
    fail: (e: unknown) => act(async () => reject(e)),
  };
}

function setup(over: Partial<Parameters<typeof useFoxChat>[0]> = {}) {
  const deps = {
    settings: on,
    getNote: vi.fn(() => note as typeof note | null),
    getTarget: vi.fn(() => target as AiTarget | null),
    applyAi: vi.fn(() => true),
    notify: vi.fn(),
    ...over,
  };
  const hook = renderHook((d: typeof deps) => useFoxChat(d), { initialProps: deps });
  return { deps, hook, r: () => hook.result.current };
}

const last = (r: () => ReturnType<typeof useFoxChat>) => r().messages[r().messages.length - 1];

beforeEach(() => {
  streamChat.mockReset();
  aiCancel.mockReset().mockResolvedValue(undefined);
  aiModels.mockReset().mockResolvedValue([{ id: "fast", size: 1, downloaded: true }]);
});

describe("useFoxChat", () => {
  it("exposes the chosen chat model", () => {
    expect(setup().r().model).toBe("fast");
    expect(setup({ settings: { ...on, aiChatModel: "light" } }).r().model).toBe("light");
  });

  it("send_streams_reply", async () => {
    const s = pending();
    const { r } = setup();
    await act(async () => r().send("  ciao?  "));
    expect(r().busy).toBe(true);
    expect(r().messages[0]).toMatchObject({ role: "user", content: "ciao?" });
    expect(s.args().modelId).toBe("fast");
    expect(s.args().idleMinutes).toBe(7);
    expect(s.args().messages.at(-1)).toEqual({ role: "user", content: "ciao?" });
    expect(s.args().messages[0].content).toContain("testo della nota");
    s.chunk("Ci");
    s.chunk("ao");
    expect(last(r)).toMatchObject({ content: "Ciao", status: "streaming" });
    await s.finish("Ciao");
    expect(last(r)).toMatchObject({ role: "assistant", content: "Ciao", status: "done", chat: true });
    expect(r().busy).toBe(false);
  });

  it("sends earlier done messages as history", async () => {
    const s1 = pending();
    const { r } = setup();
    await act(async () => r().send("uno"));
    await s1.finish("risposta");
    const s2 = pending();
    await act(async () => r().send("due"));
    expect(s2.args().messages.slice(1)).toEqual([
      { role: "user", content: "uno" },
      { role: "assistant", content: "risposta" },
      { role: "user", content: "due" },
    ]);
  });

  it("ignores empty and blank questions", async () => {
    const { r } = setup();
    await act(async () => {
      r().send("");
      r().send("   \n ");
    });
    expect(streamChat).not.toHaveBeenCalled();
    expect(r().messages).toEqual([]);
  });

  it("second_send_while_busy_is_ignored", async () => {
    pending();
    const { r } = setup();
    await act(async () => {
      r().send("uno");
      r().send("due");
      r().runAction("fix");
    });
    expect(streamChat).toHaveBeenCalledTimes(1);
    expect(r().messages).toHaveLength(2);
  });

  it("palette_action_while_busy_tells_the_user", async () => {
    pending();
    const { deps, r } = setup();
    await act(async () => r().send("uno"));
    act(() => r().runAction("fix"));
    expect(deps.notify).toHaveBeenCalledWith("La volpe sta già rispondendo.");
    expect(streamChat).toHaveBeenCalledTimes(1);
  });

  it("palette_action_when_idle_does_not_notify", async () => {
    pending();
    const { deps, r } = setup();
    await act(async () => r().runAction("fix"));
    expect(deps.notify).not.toHaveBeenCalled();
  });

  it("stop_marks_stopped_and_drops_late_chunks", async () => {
    const s = pending();
    const { r } = setup();
    await act(async () => r().send("ciao"));
    s.chunk("Ci");
    act(() => r().stop());
    expect(aiCancel).toHaveBeenCalledWith(s.args().id);
    expect(last(r)).toMatchObject({ content: "Ci", status: "stopped" });
    expect(r().busy).toBe(false);
    s.chunk("ao");
    await s.finish("Ciao");
    expect(last(r)).toMatchObject({ content: "Ci", status: "stopped" });
  });

  it("empty_selection_asks_to_select", async () => {
    const { r } = setup({ getTarget: vi.fn(() => null) });
    await act(async () => r().runAction("fix"));
    expect(streamChat).not.toHaveBeenCalled();
    expect(last(r)).toMatchObject({
      role: "assistant",
      content: "Seleziona del testo nella nota.",
      status: "done",
    });
    expect(r().busy).toBe(false);
  });

  it("refuses a selection too long to send whole", async () => {
    const big = { from: 0, to: NOTE_CHAR_LIMIT + 1, text: "a".repeat(NOTE_CHAR_LIMIT + 1) };
    const { r } = setup({ getTarget: vi.fn(() => big) });
    await act(async () => r().runAction("fix"));
    expect(streamChat).not.toHaveBeenCalled();
    expect(last(r)).toMatchObject({
      role: "assistant",
      content: "Selezione troppo lunga: selezionane una parte.",
      status: "done",
    });
    expect(last(r).preview).toBeUndefined();
    expect(r().busy).toBe(false);
  });

  it("accepts a selection exactly at the limit", async () => {
    const s = pending();
    const edge = { from: 0, to: NOTE_CHAR_LIMIT, text: "a".repeat(NOTE_CHAR_LIMIT) };
    const { r } = setup({ getTarget: vi.fn(() => edge) });
    await act(async () => r().runAction("fix"));
    expect(s.args().messages.at(-1)).toEqual({ role: "user", content: edge.text });
  });

  it("action_result_carries_preview", async () => {
    const s = pending();
    const { r } = setup();
    await act(async () => r().runAction("fix"));
    expect(r().messages[0]).toMatchObject({ role: "user", content: "Correggi" });
    expect(s.args().messages.at(-1)).toEqual({ role: "user", content: "testo" });
    await s.finish("Testo.");
    expect(last(r)).toMatchObject({
      content: "Testo.",
      status: "done",
      preview: { path: "a.md", target, action: "fix" },
    });
    expect(last(r).chat).toBeUndefined();
  });

  it("applies a result and drops its preview, keeping the text", async () => {
    const s = pending();
    const { r, deps } = setup();
    await act(async () => r().runAction("fix"));
    await s.finish("Testo.");
    act(() => r().apply(last(r).id, "below"));
    expect(deps.applyAi).toHaveBeenCalledWith(target, "Testo.", "below");
    expect(last(r).preview).toBeUndefined();
    expect(last(r).content).toBe("Testo.");
  });

  it("does not apply a result twice or while it streams", async () => {
    const s = pending();
    const { r, deps } = setup();
    await act(async () => r().runAction("fix"));
    act(() => r().apply(last(r).id, "replace"));
    expect(deps.applyAi).not.toHaveBeenCalled();
    await s.finish("Testo.");
    const id = last(r).id;
    act(() => {
      r().apply(id, "replace");
      r().apply(id, "replace");
    });
    expect(deps.applyAi).toHaveBeenCalledTimes(1);
  });

  it("discard drops the preview only", async () => {
    const s = pending();
    const { r, deps } = setup();
    await act(async () => r().runAction("fix"));
    await s.finish("Testo.");
    act(() => r().discard(last(r).id));
    expect(last(r)).toMatchObject({ content: "Testo.", status: "done" });
    expect(last(r).preview).toBeUndefined();
    expect(deps.applyAi).not.toHaveBeenCalled();
  });

  it("apply_on_other_note_refuses", async () => {
    const s = pending();
    const getNote = vi.fn(() => note as typeof note | null);
    const { r, deps } = setup({ getNote });
    await act(async () => r().runAction("fix"));
    await s.finish("Testo.");
    getNote.mockReturnValue({ ...note, path: "b.md" });
    act(() => r().apply(last(r).id, "replace"));
    expect(deps.applyAi).not.toHaveBeenCalled();
    expect(deps.notify).toHaveBeenCalledWith("Apri la nota originale per applicare il risultato.");
    expect(last(r).preview).toBeDefined();
    getNote.mockReturnValue(null);
    act(() => r().apply(last(r).id, "replace"));
    expect(deps.applyAi).not.toHaveBeenCalled();
  });

  it("apply_refusal_from_editor_notifies", async () => {
    const s = pending();
    const { r, deps } = setup({ applyAi: vi.fn(() => false) });
    await act(async () => r().runAction("fix"));
    await s.finish("Testo.");
    act(() => r().apply(last(r).id, "replace"));
    expect(deps.notify).toHaveBeenCalledWith("La nota è cambiata: rilancia il comando.");
    expect(last(r).preview).toBeDefined();
  });

  it("asks to go back to the editor when none is open", async () => {
    const s = pending();
    const { r, deps } = setup({ applyAi: vi.fn(() => null) });
    await act(async () => r().runAction("fix"));
    await s.finish("Testo.");
    act(() => r().apply(last(r).id, "replace"));
    expect(deps.notify).toHaveBeenCalledWith("Torna all'editor per applicare il risultato.");
    expect(deps.notify).toHaveBeenCalledTimes(1);
    expect(last(r).preview).toBeDefined();
  });

  it("disabled_ai_does_not_call_engine", async () => {
    const { r } = setup({ settings: { ...on, aiEnabled: false } });
    expect(r().blocked).toBe("disabled");
    await act(async () => {
      r().send("ciao");
      r().runAction("fix");
    });
    expect(streamChat).not.toHaveBeenCalled();
    expect(r().messages).toEqual([]);
  });

  it("blocks without the fast model, and unblocks once it is downloaded", async () => {
    aiModels.mockResolvedValue([{ id: "fast", size: 1, downloaded: false }]);
    const { r } = setup();
    await waitFor(() => expect(r().blocked).toBe("no-model"));
    await act(async () => r().send("ciao"));
    expect(streamChat).not.toHaveBeenCalled();
    expect(r().busy).toBe(false);

    aiModels.mockResolvedValue([{ id: "fast", size: 1, downloaded: true }]);
    pending();
    await act(async () => r().send("ciao"));
    expect(r().blocked).toBeNull();
    expect(streamChat).toHaveBeenCalledTimes(1);
  });

  it("uses the chosen light model for the stream and for the missing-model check", async () => {
    const light = { ...on, aiChatModel: "light" as const };
    aiModels.mockResolvedValue([
      { id: "fast", size: 1, downloaded: true },
      { id: "light", size: 1, downloaded: false },
    ]);
    const { r } = setup({ settings: light });
    await waitFor(() => expect(r().blocked).toBe("no-model"));

    aiModels.mockResolvedValue([{ id: "light", size: 1, downloaded: true }]);
    const s = pending();
    await act(async () => r().send("ciao"));
    expect(r().blocked).toBeNull();
    expect(s.args().modelId).toBe("light");
  });

  it("sends with the model chosen after the hook was first rendered", async () => {
    aiModels.mockResolvedValue([
      { id: "fast", size: 1, downloaded: true },
      { id: "light", size: 1, downloaded: true },
    ]);
    const { r, hook, deps } = setup();
    await waitFor(() => expect(r().blocked).toBeNull());
    hook.rerender({ ...deps, settings: { ...on, aiChatModel: "light" } });
    const s = pending();
    await act(async () => r().send("ciao"));
    expect(s.args().modelId).toBe("light");
  });

  it("blocks at once when the chosen model changes to one that is not downloaded", async () => {
    aiModels.mockResolvedValue([
      { id: "fast", size: 1, downloaded: true },
      { id: "light", size: 1, downloaded: false },
    ]);
    const { r, hook, deps } = setup();
    await waitFor(() => expect(aiModels).toHaveBeenCalled());
    await act(async () => {});
    hook.rerender({ ...deps, settings: { ...on, aiChatModel: "light" } });
    await act(async () => r().send("ciao"));
    expect(streamChat).not.toHaveBeenCalled();
    expect(r().blocked).toBe("no-model");
  });

  it("ignores a recheck of the old model that resolves after the choice changed", async () => {
    const { r, hook, deps } = setup();
    await act(async () => {});
    let answerOld!: (m: unknown) => void;
    aiModels.mockImplementationOnce(() => new Promise((res) => (answerOld = res)));
    act(() => r().recheck());
    aiModels.mockResolvedValue([
      { id: "fast", size: 1, downloaded: true },
      { id: "light", size: 1, downloaded: false },
    ]);
    hook.rerender({ ...deps, settings: { ...on, aiChatModel: "light" } });
    await waitFor(() => expect(r().blocked).toBe("no-model"));
    await act(async () => answerOld([{ id: "fast", size: 1, downloaded: true }]));
    expect(r().blocked).toBe("no-model");
  });

  it("rechecks the models when AI is turned on", async () => {
    const { r, hook, deps } = setup({ settings: { ...on, aiEnabled: false } });
    expect(aiModels).not.toHaveBeenCalled();
    hook.rerender({ ...deps, settings: on });
    await waitFor(() => expect(aiModels).toHaveBeenCalled());
    expect(r().blocked).toBeNull();
  });

  it("treats a failed model check as no model", async () => {
    aiModels.mockRejectedValue(new Error("boom"));
    const { r } = setup();
    await waitFor(() => expect(r().blocked).toBe("no-model"));
  });

  it("engine_error_is_shown", async () => {
    const s = pending();
    const { r } = setup();
    await act(async () => r().send("ciao"));
    s.chunk("mezza");
    await s.fail(new Error("Il modello non risponde."));
    expect(last(r)).toMatchObject({ content: "Il modello non risponde.", status: "error" });
    expect(r().busy).toBe(false);
  });

  it("clear_empties_and_stops", async () => {
    const s = pending();
    const { r } = setup();
    await act(async () => r().send("ciao"));
    act(() => r().clear());
    expect(aiCancel).toHaveBeenCalledWith(s.args().id);
    expect(r().messages).toEqual([]);
    expect(r().busy).toBe(false);
    s.chunk("tardi");
    await s.finish("tardi");
    expect(r().messages).toEqual([]);
  });

  it("cancels the reply when unmounted", async () => {
    const s = pending();
    const { r, hook } = setup();
    await act(async () => r().send("ciao"));
    hook.unmount();
    expect(aiCancel).toHaveBeenCalledWith(s.args().id);
  });

  it("keeps action turns and notices out of the chat history", async () => {
    const getTarget = vi.fn(() => target as AiTarget | null);
    const s1 = pending();
    const { r } = setup({ getTarget });
    await act(async () => r().runAction("fix"));
    await s1.finish("RISULTATO");
    getTarget.mockReturnValue(null);
    await act(async () => r().runAction("fix"));
    const s2 = pending();
    await act(async () => r().send("domanda"));
    const sent = JSON.stringify(s2.args().messages);
    expect(sent).not.toContain("Correggi");
    expect(sent).not.toContain("RISULTATO");
    expect(sent).not.toContain("Seleziona del testo");
    expect(s2.args().messages.slice(1)).toEqual([{ role: "user", content: "domanda" }]);
  });

  it("drops a question whose reply was stopped or failed", async () => {
    const s1 = pending();
    const { r } = setup();
    await act(async () => r().send("fermata"));
    s1.chunk("mez");
    act(() => r().stop());
    const s2 = pending();
    await act(async () => r().send("fallita"));
    await s2.fail(new Error("errore"));
    const s3 = pending();
    await act(async () => r().send("ultima"));
    expect(s3.args().messages.slice(1)).toEqual([{ role: "user", content: "ultima" }]);
  });

  it("clear during the model check makes no request", async () => {
    let answer!: (m: unknown) => void;
    aiModels.mockReturnValue(new Promise((res) => (answer = res)));
    const { r } = setup();
    act(() => r().send("ciao"));
    expect(r().busy).toBe(true);
    act(() => r().clear());
    await act(async () => answer([{ id: "fast", size: 1, downloaded: true }]));
    expect(streamChat).not.toHaveBeenCalled();
    expect(r().messages).toEqual([]);
    expect(r().busy).toBe(false);
  });

  it("a stopped reply's late events do not touch the next one", async () => {
    const s1 = pending();
    const { r } = setup();
    await act(async () => r().send("uno"));
    act(() => r().stop());
    const s2 = pending();
    await act(async () => r().send("due"));
    s1.chunk("vecchio");
    await s1.finish("vecchio");
    expect(last(r)).toMatchObject({ content: "", status: "streaming" });
    expect(r().busy).toBe(true);
    s2.chunk("nuovo");
    await s2.finish("nuovo");
    expect(last(r)).toMatchObject({ content: "nuovo", status: "done" });
  });

  it("recheck unblocks once the model is downloaded", async () => {
    aiModels.mockResolvedValue([{ id: "fast", size: 1, downloaded: false }]);
    const { r } = setup();
    await waitFor(() => expect(r().blocked).toBe("no-model"));
    aiModels.mockResolvedValue([{ id: "fast", size: 1, downloaded: true }]);
    await act(async () => r().recheck());
    expect(r().blocked).toBeNull();
    expect(streamChat).not.toHaveBeenCalled();
  });
});
