import { describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { DialogProvider, useDialog } from "./DialogProvider";

describe("DialogProvider", () => {
  it.fails("cancels the question a new one replaces", async () => {
    const { result } = renderHook(() => useDialog(), { wrapper: DialogProvider });
    let first: boolean | undefined;
    act(() => void result.current.askConfirm("Uno?").then((v) => (first = v)));
    act(() => void result.current.askConfirm("Due?"));
    await act(async () => {});
    expect(first).toBe(false);
  });
});
