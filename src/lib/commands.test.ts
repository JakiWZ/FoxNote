import { describe, expect, it, vi } from "vitest";
import { buildCommands, type CommandDeps } from "./commands";

function commands(over: Partial<CommandDeps> = {}) {
  // Only the deps the commands under test touch; the rest is never called.
  return buildCommands({ vault: null, workspaces: {}, activeTab: null, ...over } as CommandDeps);
}

describe("dashboard command", () => {
  it("switches the center view to the dashboard", () => {
    const setCenter = vi.fn();
    commands({ setCenter }).find((c) => c.id === "dashboard")!.run();
    expect(setCenter).toHaveBeenCalledWith("dashboard");
  });

  it("works without an open note or vault", () => {
    const setCenter = vi.fn();
    const cmd = commands({ setCenter }).find((c) => c.id === "dashboard");
    expect(cmd?.label).toBe("Apri dashboard");
    cmd!.run();
    cmd!.run(); // double trigger is harmless
    expect(setCenter).toHaveBeenCalledTimes(2);
  });
});

describe("memory saver command", () => {
  it("offers to turn it on when off, and flips it", () => {
    const setMemorySaver = vi.fn();
    const cmd = commands({ memorySaver: false, setMemorySaver }).find((c) => c.id === "memory-saver")!;
    expect(cmd.label).toBe("Risparmio memoria: attiva");
    cmd.run();
    expect(setMemorySaver).toHaveBeenCalledWith(true);
  });

  it("offers to turn it off when on, and flips it", () => {
    const setMemorySaver = vi.fn();
    const cmd = commands({ memorySaver: true, setMemorySaver }).find((c) => c.id === "memory-saver")!;
    expect(cmd.label).toBe("Risparmio memoria: disattiva");
    cmd.run();
    expect(setMemorySaver).toHaveBeenCalledWith(false);
  });
});
describe("fox AI commands", () => {
  it("opens the chat", () => {
    const openFox = vi.fn();
    const cmd = commands({ openFox }).find((c) => c.label === "IA: Apri chat");
    cmd!.run();
    expect(openFox).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["IA: Riassumi", "summarize"],
    ["IA: Correggi", "fix"],
    ["IA: Traduci", "translate"],
    ["IA: Continua", "continue"],
  ])("%s runs the %s action", (label, action) => {
    const runAiAction = vi.fn();
    commands({ runAiAction }).find((c) => c.label === label)!.run();
    expect(runAiAction).toHaveBeenCalledWith(action);
  });
});

describe("split commands", () => {
  const note = { name: "a" };

  it.each([
    ["split-right", "right"],
    ["split-below", "below"],
  ])("%s splits the active note and shows the editor", (id, dir) => {
    const splitActive = vi.fn(() => true);
    const setCenter = vi.fn();
    commands({ activeTab: note, splitActive, setCenter }).find((c) => c.id === id)!.run();
    expect(splitActive).toHaveBeenCalledWith(dir);
    expect(setCenter).toHaveBeenCalledWith("editor");
  });

  it.each([
    ["split-right", "Non c'è spazio per dividere a destra"],
    ["split-below", "Non c'è spazio per dividere sotto"],
  ])("%s without room says why", (id, msg) => {
    const notify = vi.fn();
    const setCenter = vi.fn();
    commands({ activeTab: note, splitActive: () => false, notify, setCenter }).find((c) => c.id === id)!.run();
    expect(notify).toHaveBeenCalledWith(msg);
    expect(setCenter).not.toHaveBeenCalled();
  });

  it("does nothing without an open note", () => {
    const splitActive = vi.fn(() => true);
    const notify = vi.fn();
    commands({ splitActive, notify }).find((c) => c.id === "split-right")!.run();
    expect(splitActive).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });
});
