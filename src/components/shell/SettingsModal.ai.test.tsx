import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

const aiModels = vi.fn();
const aiDownload = vi.fn();
const aiDownloadCancel = vi.fn();
const streamChat = vi.fn();
vi.mock("../../lib/api", () => ({
  aiModels: () => aiModels(),
  aiDownload: (id: string) => aiDownload(id),
  aiDownloadCancel: (id: string) => aiDownloadCancel(id),
}));
vi.mock("../../lib/ai", () => ({ streamChat: (o: unknown) => streamChat(o) }));

const handlers = new Map<string, (e: { payload: unknown }) => void>();
const unlisten = vi.fn();
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (name: string, cb: (e: { payload: unknown }) => void) => {
    handlers.set(name, cb);
    return unlisten;
  },
}));

import SettingsModal from "./SettingsModal";
import { DEFAULT_SETTINGS } from "../../lib/settings";

const GB = 1e9;
const catalog = (fast = false, light = false) => [
  { id: "fast", size: 3.2 * GB, downloaded: fast },
  { id: "light", size: 2.8 * GB, downloaded: light },
  { id: "agent", size: 21.4 * GB, downloaded: false },
  { id: "embed", size: 0.3 * GB, downloaded: true },
];
const emit = (name: string, payload: unknown) => act(() => handlers.get(name)!({ payload }));

async function open(fastDownloaded = false, lightDownloaded = false) {
  aiModels.mockResolvedValue(catalog(fastDownloaded, lightDownloaded));
  render(<SettingsModal settings={DEFAULT_SETTINGS} onSave={() => {}} onClose={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: /IA locale/ }));
  await screen.findByText("Rapido — Gemma 4 E4B");
}

beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  vi.clearAllMocks();
  handlers.clear();
  aiDownload.mockResolvedValue(undefined);
  aiDownloadCancel.mockResolvedValue(undefined);
});

describe("SettingsModal — IA locale", () => {
  it("shows_size_and_download_button_for_missing_model", async () => {
    await open();
    expect(screen.getByText(/3\.2 GB/)).toBeTruthy();
    expect(screen.getByText(/21\.4 GB/)).toBeTruthy();
    expect(screen.getByText("Leggero — Gemma 4 E2B")).toBeTruthy();
    expect(screen.getByText(/2\.8 GB · 3\.5 GB di RAM/)).toBeTruthy();
    expect(screen.getByText(/5\.5 GB di RAM/)).toBeTruthy();
    expect(screen.getByText(/18 GB di RAM/)).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Scarica" })).toHaveLength(3);
    expect(screen.queryByText(/embed/i)).toBeNull();
  });

  it("offers one radio per chat model, fast selected", async () => {
    await open();
    expect((screen.getByRole("radio", { name: /Rapido/ }) as HTMLInputElement).checked).toBe(true);
    expect(screen.getAllByRole("radio")).toHaveLength(3);
  });

  it("choosing Leggero makes Prova chat with the light model", async () => {
    await open(true, true);
    streamChat.mockResolvedValue("ok");
    fireEvent.click(screen.getByRole("radio", { name: /Leggero/ }));
    expect((screen.getByRole("radio", { name: /Leggero/ }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Prova" }));
    await waitFor(() =>
      expect(streamChat).toHaveBeenCalledWith(expect.objectContaining({ modelId: "light" }))
    );
  });

  it("Prova is disabled when Leggero is chosen but not downloaded", async () => {
    await open(true, false);
    fireEvent.click(screen.getByRole("radio", { name: /Leggero/ }));
    expect((screen.getByRole("button", { name: "Prova" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("progress_updates_from_events", async () => {
    await open();
    fireEvent.click(screen.getAllByRole("button", { name: "Scarica" })[0]);
    await screen.findByRole("button", { name: "Annulla download Rapido — Gemma 4 E4B" });
    await emit("ai_download_progress", { id: "fast", done: 45, total: 100 });
    expect(screen.getByText("45%")).toBeTruthy();
  });

  it("double_click_on_download_starts_once", async () => {
    await open();
    const btn = screen.getAllByRole("button", { name: "Scarica" })[0];
    fireEvent.click(btn);
    fireEvent.click(btn);
    expect(aiDownload).toHaveBeenCalledTimes(1);
    expect(aiDownload).toHaveBeenCalledWith("fast");
  });

  it("download_error_shows_generic_message", async () => {
    await open();
    fireEvent.click(screen.getAllByRole("button", { name: "Scarica" })[0]);
    await screen.findByRole("button", { name: "Annulla download Rapido — Gemma 4 E4B" });
    await emit("ai_download_done", { id: "fast", error: "Download non riuscito." });
    expect(screen.getByText("Download non riuscito.")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Scarica" })).toHaveLength(3);
  });

  it("a successful download keeps the error of another model", async () => {
    await open();
    const [fast, , agent] = screen.getAllByRole("button", { name: "Scarica" });
    fireEvent.click(fast);
    fireEvent.click(agent);
    await emit("ai_download_done", { id: "agent", error: "Spazio su disco insufficiente." });
    await emit("ai_download_done", { id: "fast", error: null });
    expect(screen.getByText("Spazio su disco insufficiente.")).toBeTruthy();
  });

  it("hides the category off macOS, also from search", () => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
    render(<SettingsModal settings={DEFAULT_SETTINGS} onSave={() => {}} onClose={() => {}} />);
    expect(screen.queryByRole("button", { name: /IA locale/ })).toBeNull();
    fireEvent.change(screen.getByPlaceholderText(/cerca/i), { target: { value: "IA locale" } });
    expect(screen.queryByText("Usa l'IA locale")).toBeNull();
  });

  it("refreshes the catalog after a successful download", async () => {
    await open();
    fireEvent.click(screen.getAllByRole("button", { name: "Scarica" })[0]);
    await screen.findByRole("button", { name: "Annulla download Rapido — Gemma 4 E4B" });
    aiModels.mockResolvedValue(catalog(true));
    await emit("ai_download_done", { id: "fast", error: null });
    expect(await screen.findByText("Scaricato")).toBeTruthy();
  });

  it("cancel calls aiDownloadCancel", async () => {
    await open();
    fireEvent.click(screen.getAllByRole("button", { name: "Scarica" })[0]);
    fireEvent.click(await screen.findByRole("button", { name: "Annulla download Rapido — Gemma 4 E4B" }));
    expect(aiDownloadCancel).toHaveBeenCalledWith("fast");
  });

  it("stops listening on unmount", async () => {
    aiModels.mockResolvedValue(catalog());
    const { unmount } = render(
      <SettingsModal settings={DEFAULT_SETTINGS} onSave={() => {}} onClose={() => {}} />
    );
    fireEvent.click(screen.getByRole("button", { name: /IA locale/ }));
    await screen.findByText("Rapido — Gemma 4 E4B");
    unmount();
    await waitFor(() => expect(unlisten).toHaveBeenCalledTimes(2));
  });

  it("Prova is disabled while the selected model is missing", async () => {
    await open(false);
    expect((screen.getByRole("button", { name: "Prova" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("Prova streams the reply once even on double click", async () => {
    await open(true);
    streamChat.mockImplementation(async ({ onChunk }) => {
      onChunk("ok");
      return "ok";
    });
    const btn = screen.getByRole("button", { name: "Prova" });
    fireEvent.click(btn);
    fireEvent.click(btn);
    expect(await screen.findByText("ok")).toBeTruthy();
    expect(streamChat).toHaveBeenCalledTimes(1);
    expect(streamChat).toHaveBeenCalledWith(
      expect.objectContaining({
        modelId: "fast",
        idleMinutes: 5,
        messages: [{ role: "user", content: "Rispondi solo: ok" }],
      })
    );
  });

  it("Prova shows the error message when the engine fails", async () => {
    await open(true);
    streamChat.mockRejectedValue(new Error("Motore non disponibile."));
    fireEvent.click(screen.getByRole("button", { name: "Prova" }));
    await waitFor(() => expect(screen.getByText("Motore non disponibile.")).toBeTruthy());
    expect((screen.getByRole("button", { name: "Prova" }) as HTMLButtonElement).disabled).toBe(false);
  });
});
