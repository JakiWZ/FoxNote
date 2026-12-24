import { describe, expect, it, vi } from "vitest";
import { fireEvent, renderHook } from "@testing-library/react";
import { useFoxShell } from "./useFoxShell";

function setup(over: { open?: boolean } = {}) {
  const props = { recheck: vi.fn(), open: true, onCloseChat: vi.fn(), onCloseSettings: vi.fn(), ...over };
  const hook = renderHook((p: typeof props) => useFoxShell(p), { initialProps: props });
  return { props, hook };
}

function host(cls?: string) {
  const el = document.createElement("div");
  if (cls) el.className = cls;
  document.body.appendChild(el);
  return el;
}

describe("useFoxShell", () => {
  it("closing settings hides them and rechecks the model", () => {
    const { props, hook } = setup();
    hook.result.current.closeSettings();
    expect(props.onCloseSettings).toHaveBeenCalledTimes(1);
    expect(props.recheck).toHaveBeenCalledTimes(1);
  });

  it("Escape on the page body closes the chat", () => {
    const { props } = setup();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(props.onCloseChat).toHaveBeenCalledTimes(1);
  });

  it("Escape inside the note editor closes the chat", () => {
    const { props } = setup();
    const inner = document.createElement("span");
    host("cm-editor").appendChild(inner);
    fireEvent.keyDown(inner, { key: "Escape" });
    expect(props.onCloseChat).toHaveBeenCalledTimes(1);
  });

  it("Escape inside an overlay that closes itself leaves the chat open", () => {
    const { props } = setup();
    const overlay = host("palette");
    overlay.addEventListener("keydown", () => overlay.remove());
    fireEvent.keyDown(overlay, { key: "Escape" });
    expect(props.onCloseChat).not.toHaveBeenCalled();
  });

  it("ignores Escape when the chat is closed", () => {
    const { props } = setup({ open: false });
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(props.onCloseChat).not.toHaveBeenCalled();
  });

  it("ignores an Escape another handler already used", () => {
    const { props } = setup();
    const e = new KeyboardEvent("keydown", { key: "Escape", cancelable: true, bubbles: true });
    document.body.addEventListener("keydown", (ev) => ev.preventDefault(), { once: true });
    document.body.dispatchEvent(e);
    expect(props.onCloseChat).not.toHaveBeenCalled();
  });

  it("ignores other keys", () => {
    const { props } = setup();
    fireEvent.keyDown(document.body, { key: "a" });
    expect(props.onCloseChat).not.toHaveBeenCalled();
  });

  it("keeps a single window listener across rerenders and follows the latest props", () => {
    const add = vi.spyOn(window, "addEventListener");
    const { props, hook } = setup({ open: false });
    const onCloseChat = vi.fn();
    hook.rerender({ ...props, open: true, onCloseChat });
    hook.rerender({ ...props, open: true, onCloseChat });
    expect(add.mock.calls.filter(([t]) => t === "keydown")).toHaveLength(1);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onCloseChat).toHaveBeenCalledTimes(1);
    add.mockRestore();
  });
});
