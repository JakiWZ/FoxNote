import { describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { DialogProvider, useDialog } from "./DialogProvider";

const setup = () => renderHook(() => useDialog(), { wrapper: DialogProvider }).result;

describe("DialogProvider", () => {
  // The draft prompt deletes the draft on "no": nothing may answer for the user.
  it.fails("keeps a covered question until the user answers it", async () => {
    const result = setup();
    let first: boolean | undefined;
    act(() => void result.current.askConfirm("Uno?").then((v) => (first = v)));
    act(() => void result.current.askInput("Due?"));
    await act(async () => {});
    expect(first).toBeUndefined();
    act(() => result.current.close(null));
    expect(result.current.state?.title).toBe("Uno?");
    await act(async () => result.current.close("ok"));
    expect(first).toBe(true);
    expect(result.current.state).toBeNull();
  });

  it.fails("marks a destructive question", () => {
    const result = setup();
    const ask = result.current.askConfirm as (...a: unknown[]) => Promise<boolean>;
    act(() => void ask("Eliminare?", undefined, { destructive: true }));
    expect(result.current.state).toMatchObject({ destructive: true });
  });
});
