import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import Canvas, { type CanvasData } from "./Canvas";

const board = (): CanvasData => ({
  nodes: [{ id: "a", type: "text", text: "Ciao 🦊", x: 0, y: 0, width: 200, height: 80 }],
  edges: [],
});

function show(onSave: (d: CanvasData) => void, data = board()) {
  return render(
    <Canvas data={data} dark noteNames={[]} onSave={(d) => onSave(d)} onOpenNote={() => {}} />
  );
}

describe("Canvas — salvataggio", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("saves the first edit after opening the board", () => {
    const onSave = vi.fn();
    show(onSave);
    fireEvent.click(screen.getByTitle("Aggiungi scheda di testo"));
    act(() => vi.advanceTimersByTime(600));
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0][0].nodes).toHaveLength(2);
  });

  it("saves an edit when the board closes before the wait is over", () => {
    const onSave = vi.fn();
    const { unmount } = show(onSave);
    fireEvent.click(screen.getByTitle("Aggiungi scheda di testo"));
    act(() => vi.advanceTimersByTime(100));
    unmount();
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0][0].nodes).toHaveLength(2);
  });

  it("writes the waiting edit at once through flushRef, and only once", () => {
    const onSave = vi.fn();
    const flushRef: { current: (() => void | Promise<void>) | null } = { current: null };
    render(<Canvas data={board()} dark noteNames={[]} onSave={onSave} onOpenNote={() => {}} flushRef={flushRef} />);
    fireEvent.click(screen.getByTitle("Aggiungi scheda di testo"));
    act(() => void flushRef.current?.());
    expect(onSave).toHaveBeenCalledTimes(1);
    act(() => vi.advanceTimersByTime(600));
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it.fails("keeps an edit whose write failed, to try it again", async () => {
    const onSave = vi.fn(async () => false);
    const flushRef: { current: (() => unknown) | null } = { current: null };
    render(<Canvas data={board()} dark noteNames={[]} onSave={onSave as never} onOpenNote={() => {}} flushRef={flushRef as never} />);
    fireEvent.click(screen.getByTitle("Aggiungi scheda di testo"));
    await act(async () => void (await flushRef.current?.()));
    await act(async () => void (await flushRef.current?.()));
    expect(onSave).toHaveBeenCalledTimes(2);
  });

  it("does not save on close when nothing changed", () => {
    const onSave = vi.fn();
    show(onSave).unmount();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("does not write the board again when only the parent re-renders", () => {
    const onSave = vi.fn();
    const data = board();
    const { rerender } = show(onSave, data);
    fireEvent.click(screen.getByTitle("Aggiungi scheda di testo"));
    act(() => vi.advanceTimersByTime(600));
    onSave.mockClear();
    for (let i = 0; i < 3; i++) {
      rerender(<Canvas data={data} dark noteNames={[]} onSave={(d) => onSave(d)} onOpenNote={() => {}} />);
      act(() => vi.advanceTimersByTime(600));
    }
    expect(onSave).not.toHaveBeenCalled();
  });

  it("does not save a board that was only opened", () => {
    const onSave = vi.fn();
    show(onSave);
    act(() => vi.advanceTimersByTime(2_000));
    expect(onSave).not.toHaveBeenCalled();
  });

  // A reload from disk after any vault change brings back what we saved: it
  // must not wipe an edit made since, still waiting for its save.
  it("a reload of the board as last saved keeps the newer edit", () => {
    const onSave = vi.fn();
    const { rerender } = show(onSave);
    fireEvent.click(screen.getByTitle("Aggiungi scheda di testo"));
    act(() => vi.advanceTimersByTime(600));
    const saved = onSave.mock.calls[0][0] as CanvasData;
    fireEvent.click(screen.getByTitle("Aggiungi scheda di testo"));
    rerender(<Canvas data={structuredClone(saved)} dark noteNames={[]} onSave={(d) => onSave(d)} onOpenNote={() => {}} />);
    act(() => vi.advanceTimersByTime(600));
    expect(onSave).toHaveBeenCalledTimes(2);
    expect(onSave.mock.calls[1][0].nodes).toHaveLength(3);
  });
});
