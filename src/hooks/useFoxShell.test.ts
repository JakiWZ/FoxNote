import { describe, expect, it, vi } from "vitest";
import { fireEvent, renderHook } from "@testing-library/react";
import { useFoxShell } from "./useFoxShell";

function setup(over: { open?: boolean; modalOpen?: boolean } = {}) {
  const props = {
    recheck: vi.fn(),
    open: true,
    modalOpen: false,
    onCloseChat: vi.fn(),
    onCloseSettings: vi.fn(),
    ...over,
  };
  const hook = renderHook(() => useFoxShell(props));
  return { props, hook };
}

describe("useFoxShell", () => {
  it("closing settings hides them and rechecks the model", () => {
    const { props, hook } = setup();
    hook.result.current.closeSettings();
    expect(props.onCloseSettings).toHaveBeenCalledTimes(1);
    expect(props.recheck).toHaveBeenCalledTimes(1);
  });

  it("window Escape closes the open chat", () => {
    const { props } = setup();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(props.onCloseChat).toHaveBeenCalledTimes(1);
  });

  it("ignores Escape when the chat is closed", () => {
    const { props } = setup({ open: false });
    fireEvent.keyDown(window, { key: "Escape" });
    expect(props.onCloseChat).not.toHaveBeenCalled();
  });

  it("ignores Escape while a modal is open", () => {
    const { props } = setup({ modalOpen: true });
    fireEvent.keyDown(window, { key: "Escape" });
    expect(props.onCloseChat).not.toHaveBeenCalled();
  });

  it("ignores an Escape another handler already used", () => {
    const { props } = setup();
    const e = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
    e.preventDefault();
    window.dispatchEvent(e);
    expect(props.onCloseChat).not.toHaveBeenCalled();
  });

  it("ignores other keys", () => {
    const { props } = setup();
    fireEvent.keyDown(window, { key: "a" });
    expect(props.onCloseChat).not.toHaveBeenCalled();
  });
});
