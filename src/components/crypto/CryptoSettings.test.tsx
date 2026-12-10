import { afterEach, describe, expect, it } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { mockIPC, clearMocks } from "@tauri-apps/api/mocks";
import CryptoSettings from "./CryptoSettings";
import UnlockPanel from "./UnlockPanel";
import SettingsModal from "../shell/SettingsModal";
import { DEFAULT_SETTINGS, type Settings } from "../../lib/settings";

/** Stand in for the Rust side: `handlers` maps command name → return value. */
function mockCrypto(handlers: Record<string, unknown>) {
  const calls: { cmd: string; args: Record<string, unknown> }[] = [];
  mockIPC((cmd, args) => {
    calls.push({ cmd, args: (args ?? {}) as Record<string, unknown> });
    if (cmd in handlers) {
      const v = handlers[cmd];
      if (v instanceof Error) throw v;
      return v;
    }
    return null;
  });
  return calls;
}

const SPENTA = { has_keyfile: false, unlocked: false };
const SBLOCCATO = { has_keyfile: true, unlocked: true };

afterEach(() => clearMocks());

describe("Impostazioni · Crittografia — il confronto fra le due scelte", () => {
  it("shows both options side by side, not a single switch", async () => {
    mockCrypto({ crypto_status: SPENTA });
    render(<CryptoSettings vault="/v" />);
    expect(await screen.findByText(/In chiaro/)).toBeTruthy();
    expect(screen.getByText("Cifrata")).toBeTruthy();
  });

  it("lists the drawbacks of encrypting, not only its benefits", async () => {
    mockCrypto({ crypto_status: SPENTA });
    render(<CryptoSettings vault="/v" />);
    await screen.findByText(/In chiaro/);
    // Il difetto grosso va scritto senza attenuazioni.
    expect(screen.getByText(/note perse per sempre/i)).toBeTruthy();
    expect(screen.getByText(/Illeggibile fuori da FoxNote/i)).toBeTruthy();
    expect(screen.getByText(/Ricerca solo a vault sbloccato/i)).toBeTruthy();
    expect(screen.getByText(/Git non mostra più differenze utili/i)).toBeTruthy();
  });

  it("lists the drawbacks of staying in the clear too", async () => {
    mockCrypto({ crypto_status: SPENTA });
    render(<CryptoSettings vault="/v" />);
    await screen.findByText(/In chiaro/);
    expect(screen.getByText(/Chi legge il disco legge tutto/i)).toBeTruthy();
    expect(screen.getByText(/Backup e sync vedono il testo/i)).toBeTruthy();
  });

  it("explains what encryption does not protect against", async () => {
    mockCrypto({ crypto_status: SPENTA });
    render(<CryptoSettings vault="/v" />);
    expect(await screen.findByText(/computer già compromesso/i)).toBeTruthy();
  });
});

describe("Impostazioni · Crittografia — attivazione", () => {
  it("refuses to activate until the password is typed twice and matches", async () => {
    mockCrypto({ crypto_status: SPENTA });
    render(<CryptoSettings vault="/v" />);
    const attiva = await screen.findByRole("button", { name: /attiva la cifratura/i });
    expect((attiva as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "segreta" } });
    expect((attiva as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(screen.getByLabelText("Ripeti la password"), {
      target: { value: "sbagliata" },
    });
    expect((attiva as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/non coincidono/i)).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Ripeti la password"), {
      target: { value: "segreta" },
    });
    expect((attiva as HTMLButtonElement).disabled).toBe(false);
  });

  it("does not touch the vault before the button is pressed", async () => {
    const calls = mockCrypto({ crypto_status: SPENTA });
    render(<CryptoSettings vault="/v" />);
    await screen.findByRole("button", { name: /attiva la cifratura/i });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "segreta" } });
    fireEvent.change(screen.getByLabelText("Ripeti la password"), {
      target: { value: "segreta" },
    });
    expect(calls.some((c) => c.cmd === "crypto_init")).toBe(false);
  });

  it("sends crypto_init on the open vault when pressed", async () => {
    const calls = mockCrypto({ crypto_status: SPENTA, crypto_init: null });
    render(<CryptoSettings vault="/mio/vault" />);
    await screen.findByRole("button", { name: /attiva la cifratura/i });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "segreta" } });
    fireEvent.change(screen.getByLabelText("Ripeti la password"), {
      target: { value: "segreta" },
    });
    fireEvent.click(screen.getByRole("button", { name: /attiva la cifratura/i }));

    await waitFor(() => expect(calls.some((c) => c.cmd === "crypto_init")).toBe(true));
    const call = calls.find((c) => c.cmd === "crypto_init")!;
    expect(call.args.root).toBe("/mio/vault");
    expect(call.args.password).toBe("segreta");
  });

  it("says the password cannot be recovered before it is chosen", async () => {
    mockCrypto({ crypto_status: SPENTA });
    render(<CryptoSettings vault="/v" />);
    expect(await screen.findByText(/Se perdi la password/i)).toBeTruthy();
    expect(screen.getByText(/Non esiste alcun recupero/i)).toBeTruthy();
  });

  it("promises that no existing note gets encrypted without consent", async () => {
    mockCrypto({ crypto_status: SPENTA });
    render(<CryptoSettings vault="/v" />);
    expect(await screen.findByText(/Nessuna nota esistente viene/i)).toBeTruthy();
  });
});

describe("Impostazioni · Crittografia — cambio password", () => {
  it("requires the current password and the new one twice", async () => {
    mockCrypto({ crypto_status: SBLOCCATO });
    render(<CryptoSettings vault="/v" />);
    const cambia = await screen.findByRole("button", { name: /cambia password/i });
    expect((cambia as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(screen.getByLabelText("Password attuale"), {
      target: { value: "vecchia" },
    });
    fireEvent.change(screen.getByLabelText("Nuova password"), {
      target: { value: "nuova" },
    });
    expect((cambia as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(screen.getByLabelText("Ripeti la nuova password"), {
      target: { value: "nuova" },
    });
    expect((cambia as HTMLButtonElement).disabled).toBe(false);
  });

  it("says the change does not re-encrypt the notes", async () => {
    mockCrypto({ crypto_status: SBLOCCATO });
    render(<CryptoSettings vault="/v" />);
    expect(await screen.findByText(/le note non vengono ricifrate/i)).toBeTruthy();
  });
});

describe("Impostazioni · chiave del vault", () => {
  it("offers a keyfile backup and says why it matters", async () => {
    mockCrypto({ crypto_status: SBLOCCATO });
    render(<CryptoSettings vault="/v" />);
    expect(await screen.findByRole("button", { name: /esporta/i })).toBeTruthy();
    // Il motivo va detto: senza, un pulsante «Esporta» non significa niente.
    expect(screen.getByText(/punto singolo di rottura/i)).toBeTruthy();
    expect(screen.getByText(/anche sapendo la\s+password/i)).toBeTruthy();
  });

  it("warns when no keyfile backup has ever been made", async () => {
    // Il keyfile è un punto singolo di rottura: se si corrompe, le note
    // cifrate sono perdute anche con la password giusta. L'app deve dirlo,
    // non star zitta.
    mockCrypto({ crypto_status: SBLOCCATO });
    render(<CryptoSettings vault="/v" />);
    expect(await screen.findByText(/Non hai ancora una copia della chiave/i)).toBeTruthy();
  });

  it.fails("keeps warning when the backup export fails", async () => {
    localStorage.clear();
    mockCrypto({
      crypto_status: SBLOCCATO,
      "plugin:dialog|save": "/v/.foxnote-key",
      crypto_export_keyfile: new Error("Scegli un file diverso dalla chiave del vault"),
    });
    render(<CryptoSettings vault="/v" />);
    fireEvent.click(await screen.findByRole("button", { name: /esporta/i }));
    expect(await screen.findByText(/Scegli un file diverso/)).toBeTruthy();
    expect(screen.getByText(/Non hai ancora una copia della chiave/i)).toBeTruthy();
  });

  it("does not nag after a backup has been made recently", async () => {
    mockCrypto({ crypto_status: SBLOCCATO });
    localStorage.setItem("foxnote.keyfile.backup./v", String(Date.now()));
    render(<CryptoSettings vault="/v" />);
    await screen.findByRole("button", { name: /esporta/i });
    expect(screen.queryByText(/Non hai ancora una copia della chiave/i)).toBeNull();
    expect(screen.queryByText(/L'ultimo backup della chiave è vecchio/i)).toBeNull();
  });

  it("says that rotating the key leaves existing notes alone", async () => {
    mockCrypto({ crypto_status: SBLOCCATO });
    render(<CryptoSettings vault="/v" />);
    expect(await screen.findByRole("button", { name: /^ruota$/i })).toBeTruthy();
    expect(screen.getByText(/non vengono toccate/i)).toBeTruthy();
  });

  it("sends crypto_rotate_key with the typed password", async () => {
    const calls = mockCrypto({ crypto_status: SBLOCCATO, crypto_rotate_key: null });
    render(<CryptoSettings vault="/mio/vault" />);
    await screen.findByRole("button", { name: /^ruota$/i });
    fireEvent.change(screen.getByLabelText("Password per ruotare la chiave"), {
      target: { value: "segreta" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^ruota$/i }));

    await waitFor(() =>
      expect(calls.some((c) => c.cmd === "crypto_rotate_key")).toBe(true)
    );
    const call = calls.find((c) => c.cmd === "crypto_rotate_key")!;
    expect(call.args.root).toBe("/mio/vault");
    expect(call.args.password).toBe("segreta");
  });

  it("does not offer key management on a vault without encryption", async () => {
    mockCrypto({ crypto_status: SPENTA });
    render(<CryptoSettings vault="/v" />);
    await screen.findByText(/In chiaro/);
    expect(screen.queryByRole("button", { name: /esporta/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /^ruota$/i })).toBeNull();
  });
});

describe("Impostazioni · blocco automatico", () => {
  it("is on by default, because a key left in memory protects nothing", () => {
    // La cifratura senza blocco automatico protegge il disco spento ma non il
    // portatile lasciato aperto, che è lo scenario più comune.
    expect(DEFAULT_SETTINGS.autoLockMinutes).toBeGreaterThan(0);
  });

  it("offers the setting and lets it be turned off", () => {
    let salvato: Settings | null = null;
    mockCrypto({ crypto_status: SPENTA });
    const { container } = render(
      <SettingsModal
        settings={DEFAULT_SETTINGS}
        vault="/v"
        onSave={(s) => (salvato = s)}
        onClose={() => {}}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: /crittografia/i }));
    const slider = container.querySelector(
      'input[type="range"]'
    ) as HTMLInputElement;
    expect(slider).toBeTruthy();

    fireEvent.change(slider, { target: { value: "0" } });
    expect(screen.getByText("mai")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^salva$/i }));
    expect(salvato!.autoLockMinutes).toBe(0);
  });
});

describe("UnlockPanel", () => {
  it("sends crypto_unlock with the vault and the typed password", async () => {
    const calls = mockCrypto({ crypto_unlock: true });
    let unlocked = false;
    render(
      <UnlockPanel vault="/mio/vault" onUnlocked={() => (unlocked = true)} onSkip={() => {}} />
    );
    fireEvent.change(screen.getByLabelText("Password del vault"), {
      target: { value: "apriti" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^sblocca$/i }));

    await waitFor(() => expect(unlocked).toBe(true));
    const call = calls.find((c) => c.cmd === "crypto_unlock")!;
    expect(call.args.root).toBe("/mio/vault");
    expect(call.args.password).toBe("apriti");
  });

  it("stays locked and says so when the password is wrong", async () => {
    mockCrypto({ crypto_unlock: false });
    let unlocked = false;
    render(
      <UnlockPanel vault="/v" onUnlocked={() => (unlocked = true)} onSkip={() => {}} />
    );
    fireEvent.change(screen.getByLabelText("Password del vault"), {
      target: { value: "sbagliata" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^sblocca$/i }));

    expect(await screen.findByText(/password errata/i)).toBeTruthy();
    expect(unlocked).toBe(false);
  });

  it("lets the user carry on locked, and says what that costs", () => {
    let skipped = false;
    mockCrypto({});
    render(<UnlockPanel vault="/v" onUnlocked={() => {}} onSkip={() => (skipped = true)} />);
    expect(screen.getByText(/le note in chiaro restano usabili/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /continua bloccato/i }));
    expect(skipped).toBe(true);
  });
});

describe("Impostazioni · Crittografia — Blocca", () => {
  it("saves and closes the decrypted notes before dropping the key", async () => {
    const order: string[] = [];
    const calls = mockCrypto({ crypto_status: SBLOCCATO });
    const onBeforeLock = async () => void order.push("seal:" + calls.filter((c) => c.cmd === "crypto_lock").length);
    render(<CryptoSettings vault="/v" onBeforeLock={onBeforeLock} />);
    fireEvent.click(await screen.findByRole("button", { name: "Blocca" }));
    await waitFor(() => expect(calls.some((c) => c.cmd === "crypto_lock")).toBe(true));
    // Sealed while no lock had been sent yet.
    expect(order).toEqual(["seal:0"]);
  });
});
