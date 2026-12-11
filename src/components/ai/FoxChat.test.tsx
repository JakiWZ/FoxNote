import { describe, expect, it, vi } from "vitest";

const { openUrl } = vi.hoisted(() => ({ openUrl: vi.fn<(u: string) => Promise<void>>(() => Promise.resolve()) }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: (u: string) => openUrl(u) }));
import { act, fireEvent, render, screen } from "@testing-library/react";
import FoxChat, { type FoxChatState } from "./FoxChat";
import type { FoxMessage } from "../../hooks/useFoxChat";

function setup(over: Partial<FoxChatState> = {}, confirm = true) {
  const chat: FoxChatState = {
    messages: [],
    busy: false,
    blocked: null,
    model: "fast",
    send: vi.fn(),
    runAction: vi.fn(),
    stop: vi.fn(),
    clear: vi.fn(),
    apply: vi.fn(),
    discard: vi.fn(),
    recheck: vi.fn(),
    decide: vi.fn(),
    undoAll: vi.fn(),
    ...over,
  };
  const onClose = vi.fn();
  const openSettings = vi.fn();
  const askConfirm = vi.fn<(title: string, message?: string) => Promise<boolean>>(() => Promise.resolve(confirm));
  const props = { onClose, openSettings, askConfirm };
  const { rerender } = render(<FoxChat chat={chat} {...props} />);
  const update = (next: Partial<FoxChatState>) => rerender(<FoxChat chat={{ ...chat, ...next }} {...props} />);
  return { chat, onClose, openSettings, askConfirm, update, input: screen.getByRole("textbox") as HTMLTextAreaElement };
}

const preview: FoxMessage["preview"] = { path: "a.md", target: { from: 0, to: 3, text: "abc" }, action: "fix" };

describe("FoxChat — actions", () => {
  const msg = (over: Partial<FoxMessage>): FoxMessage => ({
    id: "m1", role: "assistant", content: "", status: "streaming", chat: true, ...over,
  });

  it("asks before a waiting action and passes on the answer", () => {
    const { chat } = setup({ messages: [msg({ pending: "Crea la nota x.md" })] });
    expect(screen.getByText(/La volpe vuole: Crea la nota x.md/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Esegui" }));
    expect(chat.decide).toHaveBeenCalledWith("m1", true);
    fireEvent.click(screen.getByRole("button", { name: "Salta" }));
    expect(chat.decide).toHaveBeenCalledWith("m1", false);
  });

  it("lists what was done and offers «Annulla tutto» once the reply is over", () => {
    const actions = [
      { summary: "Tema chiaro", state: "done" as const },
      { summary: "Sposta a.md nel cestino", state: "skipped" as const },
    ];
    const { chat, update } = setup({ messages: [msg({ actions, undoable: true })] });
    expect(screen.getByText(/✓ Tema chiaro/)).toBeTruthy();
    expect(screen.getByText(/– Sposta a.md nel cestino/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Annulla tutto" })).toBeNull();
    update({ messages: [msg({ actions, undoable: true, status: "done" })] });
    fireEvent.click(screen.getByRole("button", { name: "Annulla tutto" }));
    expect(chat.undoAll).toHaveBeenCalledWith("m1");
  });
});

describe("FoxChat", () => {
  it("enter_sends_shift_enter_newlines", () => {
    const { chat, input } = setup();
    expect(document.activeElement).toBe(input);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(chat.send).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "   " } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(chat.send).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "ciao" } });
    expect(fireEvent.keyDown(input, { key: "Enter", shiftKey: true })).toBe(true);
    expect(chat.send).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(chat.send).toHaveBeenCalledWith("ciao");
    expect(input.value).toBe("");
  });

  it("does not send while an IME composition is open", () => {
    const { chat, input } = setup();
    fireEvent.change(input, { target: { value: "かな" } });
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    expect(chat.send).not.toHaveBeenCalled();
  });

  it("preview_buttons_apply_or_discard", () => {
    const msg: FoxMessage = { id: "m1", role: "assistant", content: "abc!", status: "done", preview };
    const { chat } = setup({ messages: [msg] });
    fireEvent.click(screen.getByRole("button", { name: "Sostituisci" }));
    expect(chat.apply).toHaveBeenCalledWith("m1", "replace");
    fireEvent.click(screen.getByRole("button", { name: "Inserisci sotto" }));
    expect(chat.apply).toHaveBeenCalledWith("m1", "below");
    fireEvent.click(screen.getByRole("button", { name: "Scarta" }));
    expect(chat.discard).toHaveBeenCalledWith("m1");
  });

  it("offers no «Sostituisci» for a «Continua» result", () => {
    const msg: FoxMessage = { id: "m1", role: "assistant", content: "e poi…", status: "done", preview: { ...preview, action: "continue" } };
    const { chat } = setup({ messages: [msg] });
    expect(screen.queryByRole("button", { name: "Sostituisci" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Inserisci sotto" }));
    expect(chat.apply).toHaveBeenCalledWith("m1", "below");
  });

  it("hides the preview buttons while the reply is streaming", () => {
    const msg: FoxMessage = { id: "m1", role: "assistant", content: "ab", status: "streaming", preview };
    setup({ messages: [msg], busy: true });
    expect(screen.queryByRole("button", { name: "Sostituisci" })).toBeNull();
  });

  it("renders model output as text, not HTML", () => {
    const content = '<img src=x onerror=alert(1)>\n<script>alert(2)</script>\n[x](javascript:alert(3)) <a href="#" onclick="alert(4)">y</a>\n\nriga 2';
    const msg: FoxMessage = { id: "m1", role: "assistant", content, status: "done", chat: true };
    setup({ messages: [msg] });
    const bubble = document.querySelector(".fox-msg")!;
    expect(bubble.querySelector("img, script")).toBeNull();
    for (const el of Array.from(bubble.querySelectorAll("*"))) {
      expect(el.getAttributeNames().filter((n) => n.startsWith("on"))).toEqual([]);
      expect(el.getAttribute("href") ?? "").not.toMatch(/^javascript:/i);
    }
    expect(bubble.textContent).toContain("riga 2");
  });

  it("renders chat replies as Markdown", () => {
    setup({ messages: [{ id: "m1", role: "assistant", content: "**ciao**\n\n## Titolo", status: "done", chat: true }] });
    expect(screen.getByText("ciao").tagName).toBe("STRONG");
    expect(screen.getByRole("heading", { name: "Titolo" })).toBeTruthy();
  });

  it("drops UI-spoofing markup from replies", () => {
    const content =
      '<style>body{display:none}</style><p style="position:fixed;inset:0">x</p>' +
      "<form><input><button>ok</button></form><svg><circle/></svg><video src=v></video><audio src=a></audio>";
    setup({ messages: [{ id: "m1", role: "assistant", content, status: "done", chat: true }] });
    const bubble = document.querySelector(".fox-msg")!;
    expect(bubble.querySelector("style, form, input, button, svg, video, audio, source, [style]")).toBeNull();
  });

  it("still renders normal Markdown", () => {
    const content = "**b**\n\n- uno\n- due\n\n`cod`\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n[l](https://example.com)";
    setup({ messages: [{ id: "m1", role: "assistant", content, status: "done", chat: true }] });
    const bubble = document.querySelector(".fox-msg")!;
    for (const sel of ["strong", "ul li", "code", "table td", 'a[href="https://example.com"]']) {
      expect(bubble.querySelector(sel), sel).not.toBeNull();
    }
  });

  it("keeps selection results and user messages raw", () => {
    setup({
      messages: [
        { id: "u", role: "user", content: "**domanda**", status: "done" },
        { id: "m1", role: "assistant", content: "**x**", status: "done", preview },
      ],
    });
    expect(screen.getByText("**x**")).toBeTruthy();
    expect(screen.getByText("**domanda**")).toBeTruthy();
    expect(document.querySelector(".fox-chat strong")).toBeNull();
  });

  it("keeps a selection result raw after apply or discard drops its preview", () => {
    setup({ messages: [{ id: "m1", role: "assistant", content: "**x**", status: "done" }] });
    expect(screen.getByText("**x**")).toBeTruthy();
    expect(document.querySelector(".fox-chat strong")).toBeNull();
  });

  it("opens http links in the browser and ignores other links", async () => {
    openUrl.mockClear();
    setup({ messages: [{ id: "m1", role: "assistant", content: "[sito](https://example.com) [file](file:///etc/passwd)", status: "done", chat: true }] });
    const web = screen.getByRole("link", { name: "sito" });
    expect(fireEvent.click(web)).toBe(false); // default prevented: the webview does not navigate
    await act(async () => {});
    expect(openUrl).toHaveBeenCalledWith("https://example.com");
    openUrl.mockClear();
    const file = screen.getByText("file").closest("a")!;
    expect(file).not.toBeNull();
    expect(fireEvent.click(file)).toBe(false);
    await act(async () => {});
    expect(openUrl).not.toHaveBeenCalled();
  });

  it("asks before opening a link, showing the whole URL", async () => {
    openUrl.mockClear();
    const url = "https://evil.example/?q=testo%20della%20nota&x=1";
    const { askConfirm } = setup({ messages: [{ id: "m1", role: "assistant", content: `[leggi](${url})`, status: "done", chat: true }] });
    fireEvent.click(screen.getByRole("link", { name: "leggi" }));
    expect(askConfirm).toHaveBeenCalledWith("Aprire il link nel browser?", url);
    await act(async () => {});
    expect(openUrl).toHaveBeenCalledTimes(1);
    expect(openUrl).toHaveBeenCalledWith(url);
  });

  it("does not open the link when the confirmation is cancelled", async () => {
    openUrl.mockClear();
    const { askConfirm } = setup(
      { messages: [{ id: "m1", role: "assistant", content: "[sito](https://example.com)", status: "done", chat: true }] },
      false,
    );
    const web = screen.getByRole("link", { name: "sito" });
    expect(fireEvent.click(web)).toBe(false);
    fireEvent(web, new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 }));
    await act(async () => {});
    expect(askConfirm).toHaveBeenCalledTimes(2);
    expect(openUrl).not.toHaveBeenCalled();
  });

  it("does not let a middle-click open a link in the webview", async () => {
    openUrl.mockClear();
    setup({ messages: [{ id: "m1", role: "assistant", content: "[sito](https://example.com)", status: "done", chat: true }] });
    const web = screen.getByRole("link", { name: "sito" });
    expect(fireEvent(web, new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 }))).toBe(false);
    await act(async () => {});
    expect(openUrl).toHaveBeenCalledWith("https://example.com");
  });

  it("marks stopped and error messages", () => {
    setup({
      messages: [
        { id: "a", role: "assistant", content: "mezza", status: "stopped" },
        { id: "b", role: "assistant", content: "motore spento", status: "error" },
      ],
    });
    expect(screen.getByText("Interrotto")).toBeTruthy();
    expect(screen.getByText("motore spento").closest(".fox-msg")!.classList).toContain("error");
  });

  it("stop_visible_only_while_busy", () => {
    const { chat } = setup({ busy: true });
    fireEvent.click(screen.getByRole("button", { name: "Ferma" }));
    expect(chat.stop).toHaveBeenCalled();
  });

  it("has no stop button when idle", () => {
    setup();
    expect(screen.queryByRole("button", { name: "Ferma" })).toBeNull();
  });

  it("blocked_shows_settings_button", () => {
    const { openSettings, input } = setup({ blocked: "no-model" });
    expect(screen.getByText("Scarica il modello Rapido per usare la volpe.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Apri impostazioni" }));
    expect(openSettings).toHaveBeenCalled();
    expect(input.disabled).toBe(false);
  });

  it("names the chosen chat model in the title and the download hint", () => {
    setup({ blocked: "no-model", model: "light" });
    expect(screen.getByText("Volpe · Leggero")).toBeTruthy();
    expect(screen.getByText("Scarica il modello Leggero per usare la volpe.")).toBeTruthy();
    expect(screen.queryByText(/Rapido/)).toBeNull();
  });

  it("names the fast model by default", () => {
    setup();
    expect(screen.getByText("Volpe · Rapido")).toBeTruthy();
  });

  it("says when the local AI is off", () => {
    setup({ blocked: "disabled" });
    expect(screen.getByText("L'IA locale è spenta.")).toBeTruthy();
  });

  it("action chips and new chat call the hook", () => {
    const { chat } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Correggi" }));
    expect(chat.runAction).toHaveBeenCalledWith("fix");
    fireEvent.click(screen.getByRole("button", { name: "Nuova chat" }));
    expect(chat.clear).toHaveBeenCalled();
  });

  it("rechecks the model when opened", () => {
    const { chat } = setup();
    expect(chat.recheck).toHaveBeenCalledTimes(1);
  });

  it("does not steal focus back when recheck changes", () => {
    const { update, input } = setup();
    const outside = document.body.appendChild(document.createElement("button"));
    outside.focus();
    const recheck = vi.fn();
    update({ recheck });
    expect(recheck).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(outside);
    expect(document.activeElement).not.toBe(input);
    outside.remove();
  });

  it("escape_closes", () => {
    const { onClose, input } = setup();
    expect(screen.getByRole("dialog", { name: "Volpe IA" })).toBeTruthy();
    fireEvent.keyDown(input, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
