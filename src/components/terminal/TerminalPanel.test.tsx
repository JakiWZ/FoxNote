import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render } from "@testing-library/react";
import TerminalPanel from "./TerminalPanel";
import { terminalClose, terminalCreate } from "../../lib/api";

// xterm needs a real canvas/layout: a stand-in that records what is written.
const written: string[] = [];
vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    cols = 80;
    rows = 24;
    loadAddon() {}
    open() {}
    write(s: string) {
      written.push(s);
    }
    onData() {
      return { dispose() {} };
    }
    focus() {}
    dispose() {}
  },
}));
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class { fit() {} } }));
vi.mock("@xterm/addon-web-links", () => ({ WebLinksAddon: class {} }));
vi.mock("@xterm/xterm/css/xterm.css", () => ({}));

type Handler = (e: { payload: { id: string; data?: string } }) => void;
const handlers = new Map<string, Set<Handler>>();
const emit = (event: string, payload: { id: string; data?: string }) =>
  handlers.get(event)?.forEach((h) => h({ payload }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (event: string, h: Handler) => {
    if (!handlers.has(event)) handlers.set(event, new Set());
    handlers.get(event)!.add(h);
    return () => handlers.get(event)!.delete(h);
  }),
}));

vi.mock("../../lib/api", () => ({
  terminalCreate: vi.fn(async () => {}),
  terminalWrite: vi.fn(async () => {}),
  terminalResize: vi.fn(async () => {}),
  terminalClose: vi.fn(async () => {}),
}));

globalThis.ResizeObserver ??= class {
  observe() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

beforeEach(() => {
  written.length = 0;
  handlers.clear();
  vi.mocked(terminalCreate).mockReset().mockResolvedValue(undefined);
  vi.mocked(terminalClose).mockClear();
});

describe("terminale — avvio e chiusura", () => {
  it("shows what the shell prints right away, before the create call returns", async () => {
    // The PTY reader starts inside terminal_create: its first output can come
    // before the command's reply.
    vi.mocked(terminalCreate).mockImplementation(async (id: string) => {
      emit("terminal_output", { id, data: "prompt$ " });
    });
    render(<TerminalPanel onHide={() => {}} />);
    await act(async () => {});
    expect(written).toContain("prompt$ ");
  });

  it("closing the panel while the shell is still starting leaves no shell behind", async () => {
    // Like Rust: a close before the session exists does nothing.
    const live = new Set<string>();
    let finish!: () => void;
    vi.mocked(terminalCreate).mockImplementation(
      (id: string) => new Promise<void>((r) => (finish = () => (live.add(id), r())))
    );
    vi.mocked(terminalClose).mockImplementation(async (id: string) => void live.delete(id));
    const { unmount } = render(<TerminalPanel onHide={() => {}} />);
    await act(async () => {});
    unmount();
    await act(async () => finish());
    expect([...live]).toEqual([]);
  });

  it("closing the last tab ends its shell right away and hides the panel", async () => {
    const onHide = vi.fn();
    const { container } = render(<TerminalPanel onHide={onHide} />);
    await act(async () => {});
    const created = vi.mocked(terminalCreate).mock.calls[0][0];
    act(() => (container.querySelector("button.close") as HTMLButtonElement).click());
    expect(terminalClose).toHaveBeenCalledWith(created);
    expect(onHide).toHaveBeenCalled();
  });

  it("an exit of another session does not mark this one as ended", async () => {
    render(<TerminalPanel onHide={() => {}} />);
    await act(async () => {});
    emit("terminal_exit", { id: "altro" });
    expect(written.join("")).not.toContain("processo terminato");
  });
});
