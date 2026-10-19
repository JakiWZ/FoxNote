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
  onBrowseLocation: async () => null,
  onCreateVaultAt: async () => null,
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

  it("mostra la versione dell'app in basso a destra", () => {
    const { container } = render(<Welcome {...props} />);
    const badge = container.querySelector(".vault-version");
    expect(badge).toBeTruthy();
    // The build-time APP_VERSION is injected by Vite; in tests it falls back
    // to the constant, which always starts with "v".
    expect(badge!.textContent?.startsWith("v")).toBe(true);
  });
});

describe("Welcome — Crea vault locale", () => {
  it("click su 'Crea' apre la vista dedicata (nome + posizione)", () => {
    render(<Welcome {...props} />);
    fireEvent.click(screen.getByText("Crea"));
    expect(screen.getByText("Crea vault locale")).toBeTruthy();
    expect(screen.getByPlaceholderText("Nome vault")).toBeTruthy();
    expect(screen.getByText("Sfoglia")).toBeTruthy();
  });

  it("'Indietro' torna alla lista dei vault", () => {
    render(<Welcome {...props} />);
    fireEvent.click(screen.getByText("Crea"));
    fireEvent.click(screen.getByText("Indietro"));
    expect(screen.queryByText("Crea vault locale")).toBeNull();
    expect(screen.getByText("cartella senza nome 3")).toBeTruthy();
  });

  it("il bottone di submit è disabilitato finché mancano nome o posizione", () => {
    render(<Welcome {...props} />);
    fireEvent.click(screen.getByText("Crea"));
    const submit = screen.getByRole("button", { name: "Crea" }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);

    fireEvent.change(screen.getByPlaceholderText("Nome vault"), {
      target: { value: "Nuovo" },
    });
    expect(submit.disabled).toBe(true);
  });

  it("'Sfoglia' imposta la posizione e la mostra al posto dell'hint", async () => {
    const onBrowseLocation = vi.fn().mockResolvedValue("/Users/user/Documents");
    render(<Welcome {...props} onBrowseLocation={onBrowseLocation} />);
    fireEvent.click(screen.getByText("Crea"));
    fireEvent.click(screen.getByText("Sfoglia"));
    expect(await screen.findByText("/Users/user/Documents")).toBeTruthy();
  });

  it("'Crea' chiama onCreateVaultAt con posizione e nome", async () => {
    const onBrowseLocation = vi.fn().mockResolvedValue("/Users/user/Documents");
    const onCreateVaultAt = vi.fn().mockResolvedValue(null);
    render(
      <Welcome {...props} onBrowseLocation={onBrowseLocation} onCreateVaultAt={onCreateVaultAt} />
    );
    fireEvent.click(screen.getByText("Crea"));
    fireEvent.click(screen.getByText("Sfoglia"));
    await screen.findByText("/Users/user/Documents");
    fireEvent.change(screen.getByPlaceholderText("Nome vault"), {
      target: { value: "Nuovo vault" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Crea" }));
    expect(onCreateVaultAt).toHaveBeenCalledWith("/Users/user/Documents", "Nuovo vault");
  });

  it("mostra l'errore inline se la creazione fallisce", async () => {
    const onBrowseLocation = vi.fn().mockResolvedValue("/Users/user/Documents");
    const onCreateVaultAt = vi.fn().mockResolvedValue("Errore nella creazione del vault: boom");
    render(
      <Welcome {...props} onBrowseLocation={onBrowseLocation} onCreateVaultAt={onCreateVaultAt} />
    );
    fireEvent.click(screen.getByText("Crea"));
    fireEvent.click(screen.getByText("Sfoglia"));
    await screen.findByText("/Users/user/Documents");
    fireEvent.change(screen.getByPlaceholderText("Nome vault"), {
      target: { value: "Nuovo vault" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Crea" }));
    expect(await screen.findByText(/errore nella creazione del vault/i)).toBeTruthy();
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
