import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";

interface Turn {
  text: string;
  toolCalls: { id: string; name: string; arguments: string }[];
}
interface TurnArgs {
  messages: { role: string; content: string; tool_call_id?: string }[];
  tools?: unknown[];
  id?: string;
  onChunk?: (t: string) => void;
}
const chatTurn = vi.fn<(o: TurnArgs) => Promise<Turn>>();
const streamChat = vi.fn();
const api = vi.hoisted(() => ({
  aiCancel: vi.fn(async () => {}),
  aiModels: vi.fn(async () => [{ id: "fast", size: 1, downloaded: true }]),
  createFile: vi.fn(async () => {}),
  writeFile: vi.fn(async () => {}),
  deletePath: vi.fn(async () => {}),
  readFile: vi.fn(async () => ""),
  searchVault: vi.fn(async () => []),
  renameNote: vi.fn(),
  movePath: vi.fn(),
}));
vi.mock("../lib/ai", () => ({
  chatTurn: (o: TurnArgs) => chatTurn(o),
  streamChat: (o: unknown) => streamChat(o),
}));
vi.mock("../lib/api", () => api);

import { MAX_ROUNDS, useFoxChat } from "./useFoxChat";
import { DEFAULT_SETTINGS, type Settings } from "../lib/settings";
import type { ToolDeps } from "../lib/aiTools";

const on = { ...DEFAULT_SETTINGS, aiEnabled: true };
const call = (name: string, args: object, id = "c1") => ({ id, name, arguments: JSON.stringify(args) });
// Like the engine: the text arrives in chunks, then the turn ends.
const reply = (text: string, ...toolCalls: Turn["toolCalls"]) =>
  chatTurn.mockImplementationOnce(async (o) => {
    if (text) o.onChunk?.(text);
    return { text, toolCalls };
  });

let settings: Settings;
let toolDeps: ToolDeps;

function setup() {
  settings = { ...on };
  toolDeps = {
    vault: "/v",
    settings,
    setSettings: vi.fn((p: Partial<Settings>) => Object.assign(settings, p)),
    commands: [{ id: "graph", label: "Apri Graph view", run: vi.fn() }],
    openFile: vi.fn(),
    refreshTree: vi.fn(),
    followPath: vi.fn(),
  saveUnder: vi.fn(async () => 0),
  };
  const hook = renderHook(() =>
    useFoxChat({
      settings: on,
      getNote: () => null,
      getTarget: () => null,
      applyAi: () => true,
      notify: vi.fn(),
      getToolDeps: () => toolDeps,
    }),
  );
  return () => hook.result.current;
}

const answer = (r: () => ReturnType<typeof useFoxChat>) => r().messages.at(-1)!;

beforeEach(() => {
  chatTurn.mockReset();
  for (const f of Object.values(api)) f.mockClear();
});

describe("fox agent", () => {
  it("runs a safe action at once, tells the model, then shows its answer", async () => {
    const r = setup();
    reply("", call("set_theme", { theme: "light" }));
    reply("Fatto, tema chiaro.");
    await act(async () => r().send("mettimi il tema chiaro"));
    await waitFor(() => expect(answer(r).status).toBe("done"));
    expect(settings.theme).toBe("light");
    expect(answer(r)).toMatchObject({ content: "Fatto, tema chiaro.", actions: [{ summary: "Tema chiaro", state: "done" }] });
    const second = chatTurn.mock.calls[1][0].messages;
    expect(second.at(-1)).toMatchObject({ role: "tool", tool_call_id: "c1" });
    expect(chatTurn.mock.calls[0][0].tools?.length).toBeGreaterThan(0);
    expect(chatTurn.mock.calls[0][0].messages[0].content).toMatch(/Puoi agire su FoxNote/);
    expect(chatTurn.mock.calls[0][0].messages[0].content).toMatch(/non fare un'azione diversa/);
    // Without this the small models refuse plain questions ("no tool can do sums").
    expect(chatTurn.mock.calls[0][0].messages[0].content).toMatch(/a domande, calcoli e richieste di testo rispondi direttamente/);
  });

  it("waits for «Esegui» before an action that changes notes", async () => {
    const r = setup();
    reply("", call("create_note", { path: "Prova", content: "ciao" }));
    reply("Creata.");
    act(() => r().send("crea una nota Prova"));
    await waitFor(() => expect(answer(r).pending).toBe("Crea la nota Prova.md"));
    expect(api.createFile).not.toHaveBeenCalled();
    await act(async () => r().decide(answer(r).id, true));
    await waitFor(() => expect(answer(r).status).toBe("done"));
    expect(api.createFile).toHaveBeenCalledWith("/v", "/v/Prova.md");
    expect(answer(r).pending).toBeUndefined();
  });

  it("switches a module off only after «Esegui»", async () => {
    const r = setup();
    reply("", call("set_module", { target: "git", on: false }));
    reply("Modulo Git spento.");
    act(() => r().send("spegni il modulo git"));
    await waitFor(() => expect(answer(r).pending).toBe("Spegni il modulo Git"));
    expect(settings.modules).toBeNull();
    await act(async () => r().decide(answer(r).id, true));
    await waitFor(() => expect(answer(r).status).toBe("done"));
    expect(settings.modules).toEqual(["dev", "lavoro", "vita"]);
  });

  it("«Salta» runs nothing and tells the model it was refused", async () => {
    const r = setup();
    reply("", call("delete_note", { path: "a.md" }));
    reply("Va bene, non la cancello.");
    act(() => r().send("cancella a"));
    await waitFor(() => expect(answer(r).pending).toBeTruthy());
    await act(async () => r().decide(answer(r).id, false));
    await waitFor(() => expect(answer(r).status).toBe("done"));
    expect(api.deletePath).not.toHaveBeenCalled();
    expect(answer(r).actions).toEqual([{ summary: "Sposta a.md nel cestino", state: "skipped" }]);
    expect(chatTurn.mock.calls[1][0].messages.at(-1)?.content).toMatch(/non farlo/);
  });

  it("a double click on «Esegui» runs the action once", async () => {
    const r = setup();
    reply("", call("create_note", { path: "x", content: "" }));
    reply("ok");
    act(() => r().send("crea x"));
    await waitFor(() => expect(answer(r).pending).toBeTruthy());
    const id = answer(r).id;
    await act(async () => {
      r().decide(id, true);
      r().decide(id, true);
    });
    await waitFor(() => expect(answer(r).status).toBe("done"));
    expect(api.createFile).toHaveBeenCalledTimes(1);
  });

  it("Stop while an action waits ends the reply and runs nothing", async () => {
    const r = setup();
    reply("", call("create_note", { path: "x", content: "" }));
    act(() => r().send("crea x"));
    await waitFor(() => expect(answer(r).pending).toBeTruthy());
    await act(async () => r().stop());
    expect(answer(r)).toMatchObject({ status: "stopped", pending: undefined });
    expect(r().busy).toBe(false);
    expect(api.createFile).not.toHaveBeenCalled();
    expect(chatTurn).toHaveBeenCalledTimes(1);
  });

  it("stops after a few rounds when the model keeps calling tools", async () => {
    const r = setup();
    chatTurn.mockResolvedValue({ text: "", toolCalls: [call("search_notes", { query: "x" })] });
    await act(async () => r().send("cerca all'infinito"));
    await waitFor(() => expect(answer(r).status).toBe("done"));
    expect(chatTurn).toHaveBeenCalledTimes(MAX_ROUNDS);
    expect(answer(r).content).toMatch(/troppi passaggi/);
    expect(r().busy).toBe(false);
  });

  it("a bad call goes back to the model as an error, without crashing", async () => {
    const r = setup();
    reply("", call("read_note", { path: "../segreti" }), call("rm_rf", {}, "c2"));
    reply("Non posso.");
    await act(async () => r().send("leggi fuori dal vault"));
    await waitFor(() => expect(answer(r).status).toBe("done"));
    const results = chatTurn.mock.calls[1][0].messages.filter((m) => m.role === "tool");
    expect(results.map((m) => m.content)).toEqual([
      expect.stringMatching(/^Errore: Percorso non valido/),
      expect.stringMatching(/^Errore: Strumento sconosciuto/),
    ]);
    expect(api.readFile).not.toHaveBeenCalled();
  });

  it("«Annulla tutto» undoes the reply's actions, newest first, once", async () => {
    const r = setup();
    reply("", call("set_theme", { theme: "light" }), call("set_theme", { theme: "auto" }, "c2"));
    reply("Fatto.");
    await act(async () => r().send("tema"));
    await waitFor(() => expect(answer(r).status).toBe("done"));
    expect(settings.theme).toBe("auto");
    expect(answer(r).undoable).toBe(true);
    await act(async () => {
      await r().undoAll(answer(r).id);
      await r().undoAll(answer(r).id);
    });
    expect(settings.theme).toBe("dark");
    expect(answer(r).undoable).toBe(false);
    expect(toolDeps.setSettings).toHaveBeenCalledTimes(4);
  });

  it("an action that fails is marked and the model is told", async () => {
    const r = setup();
    api.createFile.mockRejectedValueOnce(new Error("disco pieno"));
    reply("", call("create_note", { path: "x", content: "" }));
    reply("Non ci sono riuscita.");
    act(() => r().send("crea x"));
    await waitFor(() => expect(answer(r).pending).toBeTruthy());
    await act(async () => r().decide(answer(r).id, true));
    await waitFor(() => expect(answer(r).status).toBe("done"));
    expect(answer(r).actions).toEqual([{ summary: "Crea la nota x.md", state: "error" }]);
    expect(chatTurn.mock.calls[1][0].messages.at(-1)?.content).not.toMatch(/disco pieno/);
  });

  it("two module changes in one reply both stick", async () => {
    const r = setup();
    reply("", call("set_module", { target: "git", on: false }), call("set_module", { target: "vita", on: false }, "c2"));
    reply("Fatto.");
    act(() => r().send("spegni git e vita"));
    await waitFor(() => expect(answer(r).pending).toBe("Spegni il modulo Git"));
    await act(async () => r().decide(answer(r).id, true));
    await waitFor(() => expect(answer(r).pending).toBe("Spegni il modulo Diario e abitudini"));
    await act(async () => r().decide(answer(r).id, true));
    await waitFor(() => expect(answer(r).status).toBe("done"));
    expect(settings.modules).toEqual(["dev", "lavoro"]);
    await act(async () => r().undoAll(answer(r).id));
    expect(settings.modules).toBeNull(); // null: every module on, as before
  });

  it("«Nuova chat» while an action waits runs nothing", async () => {
    const r = setup();
    reply("", call("set_module", { target: "git", on: false }));
    act(() => r().send("spegni git"));
    await waitFor(() => expect(answer(r).pending).toBeTruthy());
    await act(async () => r().clear());
    expect(r().messages).toEqual([]);
    expect(r().busy).toBe(false);
    expect(settings.modules).toBeNull();
  });

  it("a click on «Esegui» of an old message does nothing", async () => {
    const r = setup();
    reply("", call("set_module", { target: "git", on: false }));
    act(() => r().send("spegni git"));
    await waitFor(() => expect(answer(r).pending).toBeTruthy());
    await act(async () => r().decide("altro-messaggio", true));
    expect(answer(r).pending).toBeTruthy();
    expect(settings.modules).toBeNull();
  });

  it("without the app's tools it chats as before, offering no tools", async () => {
    const hook = renderHook(() =>
      useFoxChat({ settings: on, getNote: () => null, getTarget: () => null, applyAi: () => true, notify: vi.fn() }),
    );
    streamChat.mockImplementationOnce(async (o: { onChunk: (t: string) => void }) => {
      o.onChunk("ciao");
      return "ciao";
    });
    await act(async () => hook.result.current.send("ciao"));
    await waitFor(() => expect(hook.result.current.messages.at(-1)?.status).toBe("done"));
    expect(chatTurn).not.toHaveBeenCalled();
  });
});
