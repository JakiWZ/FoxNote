import { describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import AppModals from "./AppModals";
import { DEFAULT_SETTINGS } from "../../lib/settings";

vi.mock("../../lib/api", async (orig) => ({
  ...(await orig<typeof import("../../lib/api")>()),
  listTrash: vi.fn(async () => []),
  cryptoStatus: vi.fn(async () => ({ enabled: false })),
}));

const noop = () => {};
const base: React.ComponentProps<typeof AppModals> = {
  palette: false, paletteCmd: false, commands: [], recent: [], onPaletteClose: noop,
  onPickFile: noop, paletteFiles: [],
  templatePicker: false, templateFiles: [], onTemplatePick: noop, onTemplateClose: noop,
  showTrash: false, onTrashClose: noop, onTrashChanged: noop,
  showSettings: false, settings: DEFAULT_SETTINGS, vault: "/v", onSettingsSave: noop, onBeforeLock: async () => {},
  onSettingsClose: noop, onCryptoChanged: noop,
  menu: null, starred: [], onMenuAction: noop,
  needsUnlock: false, onUnlocked: noop, onSkipUnlock: noop,
  showHelp: false, onHelpClose: noop,
  toast: null, onToastClose: noop,
  embedDialog: false, onEmbedCancel: noop, onEmbedConfirm: noop,
  editorRef: { current: null },
  dialog: null, onDialogCancel: noop, onDialogConfirm: noop,
  notify: noop, askConfirm: async () => true,
};

describe("AppModals — overlay caricati su richiesta", () => {
  it("shows the unlock panel when the vault needs unlocking", async () => {
    render(<AppModals {...base} needsUnlock />);
    expect(await screen.findByText(/Continua bloccato/i)).toBeTruthy();
  });

  it("covers the app, with focus on the cover, while the unlock chunk loads", () => {
    const { container } = render(<AppModals {...base} needsUnlock />);
    const cover = container.querySelector("[data-cover]");
    expect(cover).not.toBeNull();
    expect(document.activeElement).toBe(cover);
    expect(container.querySelector(".settings-modal")).toBeNull();
  });

  it("keeps the focus on the cover across parent re-renders", () => {
    const { container, rerender } = render(<AppModals {...base} needsUnlock />);
    const cover = container.querySelector<HTMLElement>("[data-cover]")!;
    const spy = vi.spyOn(cover, "focus");
    rerender(<AppModals {...base} needsUnlock toast="x" />);
    rerender(<AppModals {...base} needsUnlock toast="y" />);
    expect(spy).not.toHaveBeenCalled();
  });

  it("does not show the unlock panel without a vault", () => {
    const { container } = render(<AppModals {...base} needsUnlock vault="" />);
    expect(container.innerHTML).toBe("");
  });

  it("shows the help panel after the chunk loads", async () => {
    render(<AppModals {...base} showHelp />);
    expect(await screen.findByText(/Aiuto — scorciatoie/)).toBeTruthy();
  });

  it("does not load settings or trash until they are opened", () => {
    const { container } = render(<AppModals {...base} showSettings showTrash />);
    expect(container.querySelector(".settings-modal")).toBeNull();
    expect(container.querySelector(".trash-list")).toBeNull();
  });

  it("shows the settings modal after the chunk loads", async () => {
    render(<AppModals {...base} showSettings />);
    expect(await screen.findByRole("button", { name: /Salva/i })).toBeTruthy();
  });

  it("shows the trash modal after the chunk loads", async () => {
    render(<AppModals {...base} showTrash />);
    expect(await screen.findByRole("heading", { name: "Cestino" })).toBeTruthy();
  });

  it("renders nothing for overlays that are closed", () => {
    const { container } = render(<AppModals {...base} />);
    expect(container.innerHTML).toBe("");
  });
});

// Failure path: the chunk import is mocked to reject, then the module is
// re-imported so AppModals sees the mock.
describe("AppModals — caricamento fallito", () => {
  const withImport = async (path: string, impl: () => unknown) => {
    vi.resetModules();
    vi.doMock(path, impl as () => object);
    return (await import("./AppModals")).default;
  };
  const fail = () => Promise.reject(new Error("chunk"));
  // Settles the failed lazy import without letting fake time pass.
  const toastShown = async () => {
    await act(async () => {
      await vi.dynamicImportSettled();
    });
    expect(screen.getByText("Impossibile caricare il pannello.")).toBeTruthy();
  };

  it("keeps the cover and offers only «Continua bloccato» when the unlock chunk fails", async () => {
    const Modals = await withImport("../crypto/UnlockPanel", fail);
    const onSkipUnlock = vi.fn();
    const { container } = render(<Modals {...base} needsUnlock onSkipUnlock={onSkipUnlock} />);
    expect(await screen.findByText("Impossibile caricare il pannello.")).toBeTruthy();
    expect(container.querySelector("[data-cover]")).not.toBeNull();
    expect(screen.getAllByRole("button")).toHaveLength(1);
    screen.getByRole("button", { name: "Continua bloccato" }).click();
    expect(onSkipUnlock).toHaveBeenCalledOnce();
  });

  it.each([
    ["Settings", "./SettingsModal", "onSettingsClose", "showSettings"],
    ["Trash", "./TrashModal", "onTrashClose", "showTrash"],
  ])("%s: shows the Italian message and closes when the chunk fails", async (_n, path, closeProp, showProp) => {
    const Modals = await withImport(path, fail);
    const onClose = vi.fn();
    render(<Modals {...base} {...{ [showProp]: true, [closeProp]: onClose }} />);
    expect(await screen.findByText("Impossibile caricare il pannello.")).toBeTruthy();
    expect(document.querySelector("[data-cover]")).toBeNull();
    screen.getByText("Impossibile caricare il pannello.").click();
    expect(onClose).toHaveBeenCalled();
  });

  it("the load-error toast closes itself, like the global one", async () => {
    const Modals = await withImport("./SettingsModal", fail);
    const onClose = vi.fn();
    // A clock that never moves on its own: a slow machine must not spend the
    // toast's 4.5 s while the failed chunk is still settling.
    vi.useFakeTimers();
    try {
      render(<Modals {...base} showSettings onSettingsClose={onClose} />);
      await toastShown();
      act(() => void vi.advanceTimersByTime(1000));
      expect(onClose).not.toHaveBeenCalled();
      act(() => void vi.advanceTimersByTime(4000));
      expect(onClose).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("the load-error toast still closes on time when the parent re-renders with a new onClose", async () => {
    const Modals = await withImport("./SettingsModal", fail);
    const first = vi.fn();
    const second = vi.fn();
    vi.useFakeTimers();
    try {
      const { rerender } = render(<Modals {...base} showSettings onSettingsClose={first} />);
      await toastShown();
      act(() => void vi.advanceTimersByTime(3000));
      // App passes a fresh arrow on every render (typing, autosave).
      rerender(<Modals {...base} showSettings onSettingsClose={second} />);
      act(() => void vi.advanceTimersByTime(1700));
      expect(second).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("retries the import when the overlay is opened again", async () => {
    let calls = 0;
    const Modals = await withImport("./SettingsModal", () =>
      ++calls === 1
        ? Promise.reject(new Error("chunk"))
        : { default: () => <h2>Pannello impostazioni</h2> },
    );
    const { rerender } = render(<Modals {...base} showSettings />);
    await screen.findByText("Impossibile caricare il pannello.");
    rerender(<Modals {...base} showSettings={false} />);
    rerender(<Modals {...base} showSettings />);
    expect(await screen.findByText("Pannello impostazioni")).toBeTruthy();
  });
});
