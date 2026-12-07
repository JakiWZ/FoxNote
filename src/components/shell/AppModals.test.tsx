import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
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
  showSettings: false, settings: DEFAULT_SETTINGS, vault: "/v", onSettingsSave: noop,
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

  it("covers the app with an overlay while the unlock chunk loads", () => {
    const { container } = render(<AppModals {...base} needsUnlock />);
    expect(container.querySelector(".modal-overlay")).not.toBeNull();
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
