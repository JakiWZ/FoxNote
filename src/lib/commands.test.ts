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
