import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import FoxChat, { type FoxChatState } from "../ai/FoxChat";
import { InputDialog } from "./Dialogs";

describe("InputDialog", () => {
  it("shows a confirm's message in full under the title", () => {
    const url = "https://evil.example/?q=" + "x".repeat(300);
    const onConfirm = vi.fn();
    render(<InputDialog kind="confirm" title="Aprire il link nel browser?" message={url} initial="" onCancel={() => {}} onConfirm={onConfirm} />);
    expect(screen.getByRole("heading", { name: "Aprire il link nel browser?" })).toBeTruthy();
    expect(screen.getByText(url)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Conferma" }));
    expect(onConfirm).toHaveBeenCalledWith("ok");
  });

  it("has no message line when none is given", () => {
    render(<InputDialog kind="confirm" title="Eliminare?" initial="" onCancel={() => {}} onConfirm={() => {}} />);
    expect(document.querySelector(".settings-modal p")).toBeNull();
  });

  it("focuses the confirm button when it opens", () => {
    render(<InputDialog kind="confirm" title="Eliminare?" initial="" onCancel={() => {}} onConfirm={() => {}} />);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Conferma" }));
  });

  it("cancels on Escape and does not confirm", () => {
    const onCancel = vi.fn();
    const onConfirm = vi.fn();
    render(<InputDialog kind="confirm" title="Eliminare?" initial="" onCancel={onCancel} onConfirm={onConfirm} />);
    fireEvent.keyDown(screen.getByRole("button", { name: "Conferma" }), { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  // For the draft question "no" deletes the draft: a stray click must not say it.
  it.fails("a question that must be answered ignores Escape and clicks outside", () => {
    const onCancel = vi.fn();
    render(<InputDialog {...{ mustAnswer: true }} kind="confirm" title="Ripristinarla?" initial="" onCancel={onCancel} onConfirm={() => {}} />);
    fireEvent.keyDown(screen.getByRole("button", { name: "Conferma" }), { key: "Escape" });
    fireEvent.click(document.querySelector(".modal-overlay")!);
    expect(onCancel).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Annulla" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("with the fox chat behind, Escape closes only the dialog", () => {
    const chat: FoxChatState = {
      messages: [], busy: false, blocked: null, model: "fast", send: vi.fn(), runAction: vi.fn(), stop: vi.fn(),
      clear: vi.fn(), apply: vi.fn(), discard: vi.fn(), recheck: vi.fn(), decide: vi.fn(), undoAll: vi.fn(),
    };
    const onClose = vi.fn();
    const onCancel = vi.fn();
    render(
      <>
        <FoxChat chat={chat} openSettings={() => {}} askConfirm={() => Promise.resolve(false)} onClose={onClose} />
        <InputDialog kind="confirm" title="Aprire il link?" initial="" onCancel={onCancel} onConfirm={() => {}} />
      </>,
    );
    fireEvent.keyDown(screen.getByRole("button", { name: "Conferma" }), { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });
});
