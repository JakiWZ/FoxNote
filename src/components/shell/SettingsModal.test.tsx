import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import SettingsModal from "./SettingsModal";
import { DEFAULT_SETTINGS } from "../../lib/settings";

vi.mock("../../lib/api", async (orig) => ({
  ...(await orig<typeof import("../../lib/api")>()),
  cryptoStatus: vi.fn(async () => ({ enabled: false })),
}));

describe("SettingsModal — Crittografia", () => {
  it("shows the auto-lock heading once", async () => {
    render(<SettingsModal settings={DEFAULT_SETTINGS} onSave={() => {}} onClose={() => {}} vault="/v" />);
    fireEvent.click(screen.getByRole("button", { name: /Crittografia/ }));
    expect(await screen.findAllByText("Blocco automatico")).toHaveLength(1);
  });
});

describe("SettingsModal — Moduli", () => {
  it("says where a module and a part of it can be found", () => {
    render(<SettingsModal settings={DEFAULT_SETTINGS} onSave={() => {}} onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /Moduli/ }));
    expect(screen.getByText(/Nella Dashboard/)).toBeTruthy();
    expect(screen.getByText("Pulsante Terminale in basso a sinistra.")).toBeTruthy();
  });

  it("names the Git panel once in its hint", () => {
    render(<SettingsModal settings={DEFAULT_SETTINGS} onSave={() => {}} onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /Moduli/ }));
    const hint = screen.getByText(/Pulsante Versione tra i pannelli\./).textContent ?? "";
    expect(hint.match(/Controllo versione/g)).toHaveLength(1);
  });

  it("switches a module off and saves the choice", () => {
    const onSave = vi.fn();
    render(<SettingsModal settings={DEFAULT_SETTINGS} onSave={onSave} onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /Moduli/ }));
    const git = screen.getByRole("checkbox", { name: "Git" }) as HTMLInputElement;
    expect(git.checked).toBe(true); // not chosen yet = all on
    fireEvent.click(git);
    fireEvent.click(screen.getByRole("button", { name: "Salva" }));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ modules: ["dev", "lavoro", "vita"] })
    );
  });

  it("hides the settings of a module as soon as it is switched off", () => {
    render(<SettingsModal settings={DEFAULT_SETTINGS} onSave={() => {}} onClose={() => {}} />);
    expect(screen.getByRole("button", { name: /^Git$/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Moduli/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Git" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Diario e abitudini" }));
    expect(screen.queryByRole("button", { name: /^Git$/ })).toBeNull();
    fireEvent.change(screen.getByPlaceholderText("Cerca impostazione…"), { target: { value: "push" } });
    expect(screen.getByText(/Nessuna corrispondenza/)).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText("Cerca impostazione…"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: /Generale/ }));
    expect(screen.queryByText("Grafici del riquadro Vita")).toBeNull();
    expect(screen.getByText("Cartelle dei repository")).toBeTruthy();
  });

  it("switches off one part of a module and keeps the rest", () => {
    const onSave = vi.fn();
    render(<SettingsModal settings={DEFAULT_SETTINGS} onSave={onSave} onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /Moduli/ }));
    const terminal = screen.getByRole("checkbox", { name: "Terminale" }) as HTMLInputElement;
    expect(terminal.checked).toBe(true);
    fireEvent.click(terminal);
    fireEvent.click(screen.getByRole("button", { name: "Salva" }));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ modules: null, featuresOff: ["terminal"] })
    );
  });

  it("lets the parts of a module be chosen before the module is on", () => {
    const onSave = vi.fn();
    render(<SettingsModal settings={{ ...DEFAULT_SETTINGS, modules: [] }} onSave={onSave} onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /Moduli/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Vista Repository" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Sviluppo" }));
    fireEvent.click(screen.getByRole("button", { name: "Salva" }));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ modules: ["dev"], featuresOff: ["repos"] })
    );
  });

  it("keeps the parts of a module in view while it is off", () => {
    render(<SettingsModal settings={DEFAULT_SETTINGS} onSave={() => {}} onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /Moduli/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Database e bacheche" }));
    expect(screen.getByRole("checkbox", { name: "Kanban" })).toBeTruthy();
  });
});

describe("SettingsModal — Aspetto", () => {
  it("switches the names under the bar icons on and saves it", () => {
    const onSave = vi.fn();
    render(<SettingsModal settings={{ ...DEFAULT_SETTINGS, barLabels: false }} onSave={onSave} onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /Aspetto/ }));
    expect(screen.getByText(/Si cambia anche col tasto destro sulla barra/)).toBeTruthy();
    const box = screen.getByRole("checkbox", { name: "Nomi sotto le icone" }) as HTMLInputElement;
    expect(box.checked).toBe(false);
    fireEvent.click(box);
    fireEvent.click(screen.getByRole("button", { name: "Salva" }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ barLabels: true }));
  });

  it("switches the note toolbar off and saves it", () => {
    const onSave = vi.fn();
    render(<SettingsModal settings={DEFAULT_SETTINGS} onSave={onSave} onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /Aspetto/ }));
    expect(screen.getByText("Spegnila per vedere solo il testo.")).toBeTruthy();
    const box = screen.getByRole("checkbox", { name: "Barra strumenti nelle note" }) as HTMLInputElement;
    expect(box.checked).toBe(true);
    fireEvent.click(box);
    fireEvent.click(screen.getByRole("button", { name: "Salva" }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ paneToolbar: false }));
  });
});
