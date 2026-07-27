import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import Welcome, { HelpPanel } from "./Welcome";
import { DEFAULT_SETTINGS } from "../../lib/settings";
import type { RecentVault } from "../../lib/vaults";

const VAULTS: RecentVault[] = [
  { path: "/Users/user/Documents/cartella senza nome 3", name: "cartella senza nome 3", openedAt: 2 },
  { path: "/Volumes/Disco/Note", name: "Note", openedAt: 1 },
];

const props = {
  vaults: VAULTS,
  missing: null,
  autoOpen: false,
  onOpenVault: () => {},
  onCreateVault: () => {},
  onPickVault: () => {},
  onForgetVault: () => {},
  onToggleAutoOpen: () => {},
};

describe("Welcome — selettore dei vault", () => {
  it("lists the recent vaults with their paths", () => {
    render(<Welcome {...props} />);
    expect(screen.getByText("cartella senza nome 3")).toBeTruthy();
    expect(screen.getByText("/Users/user/Documents/cartella senza nome 3")).toBeTruthy();
  });

  it("flags a vault whose folder no longer exists", () => {
    render(<Welcome {...props} missing="/Volumes/Disco/Note" />);
    expect(screen.getByText(/non trovata/i)).toBeTruthy();
    // The healthy vault keeps showing its path.
    expect(screen.getByText("/Users/user/Documents/cartella senza nome 3")).toBeTruthy();
  });

  it("opens the vault that was clicked", () => {
    const onPickVault = vi.fn();
    render(<Welcome {...props} onPickVault={onPickVault} />);
    fireEvent.click(screen.getByText("cartella senza nome 3"));
    expect(onPickVault).toHaveBeenCalledWith("/Users/user/Documents/cartella senza nome 3");
  });

  it("says so when there is no recent vault", () => {
    render(<Welcome {...props} vaults={[]} />);
    expect(screen.getByText(/nessun vault recente/i)).toBeTruthy();
  });

  it("removing a vault from the list does not open it", () => {
    const onForgetVault = vi.fn();
    const onPickVault = vi.fn();
    render(<Welcome {...props} onForgetVault={onForgetVault} onPickVault={onPickVault} />);
    fireEvent.click(screen.getAllByTitle(/rimuovi dall'elenco/i)[0]);
    expect(onForgetVault).toHaveBeenCalled();
    expect(onPickVault).not.toHaveBeenCalled();
  });

  it("exposes the auto-open switch, off by default", () => {
    render(<Welcome {...props} />);
    const box = screen.getByRole("checkbox") as HTMLInputElement;
    expect(box.checked).toBe(false);
  });
});

// Regression guard: these modals share `.settings-modal` with the settings
// dialog. Turning that class into a two-column flex container silently broke
// them once already, so assert the single-column structure stays intact.
describe("HelpPanel — regressione dei modali", () => {
  it("renders as a plain modal card, not the settings two-column panel", () => {
    const { container } = render(
      <HelpPanel settings={DEFAULT_SETTINGS} onClose={() => {}} />
    );
    expect(container.querySelector(".settings-modal")).toBeTruthy();
    expect(container.querySelector(".settings-panel")).toBeNull();
    expect(container.querySelector(".settings-nav")).toBeNull();
  });

  it("lists the configured shortcuts, not a hardcoded set", () => {
    render(<HelpPanel settings={DEFAULT_SETTINGS} onClose={() => {}} />);
    // These three were missing before the panel started reading settings.
    expect(screen.getByText(/terminale/i)).toBeTruthy();
    expect(screen.getByText(/nota di oggi/i)).toBeTruthy();
    expect(screen.getByText(/impostazioni/i)).toBeTruthy();
  });

  it("reflects a remapped shortcut", () => {
    const settings = {
      ...DEFAULT_SETTINGS,
      hotkeys: { ...DEFAULT_SETTINGS.hotkeys, save: "mod+alt+s" },
    };
    const { container } = render(<HelpPanel settings={settings} onClose={() => {}} />);
    const keys = [...container.querySelectorAll("kbd")].map((k) => k.textContent);
    expect(keys.some((k) => k?.includes("S"))).toBe(true);
  });
});
