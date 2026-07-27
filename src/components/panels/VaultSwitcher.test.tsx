import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import VaultSwitcher from "./VaultSwitcher";
import type { RecentVault } from "../../lib/vaults";

const TWO: RecentVault[] = [
  { path: "/a/Work", name: "Work", openedAt: 2 },
  { path: "/b/Personal", name: "Personal", openedAt: 1 },
];

const noop = () => {};
const PROPS = { onCreateVault: noop, onOpenVault: noop, onSwitch: noop };

describe("VaultSwitcher — apertura menu", () => {
  it("il menu parte chiuso", () => {
    const { container } = render(
      <VaultSwitcher current="/a/Work" vaults={TWO} {...PROPS} />
    );
    expect(container.querySelector(".vault-menu")).toBeNull();
  });

  it("click sul bottone lo apre", () => {
    const { container } = render(
      <VaultSwitcher current="/a/Work" vaults={TWO} {...PROPS} />
    );
    fireEvent.click(screen.getByTitle(/Vault corrente/));
    expect(container.querySelector(".vault-menu")).toBeTruthy();
    // Header visibile.
    expect(screen.getByText("Cambia vault")).toBeTruthy();
    // Lista: entrambi i vault con nome.
    expect(screen.getByText("Work")).toBeTruthy();
    expect(screen.getByText("Personal")).toBeTruthy();
    // Path visibili (testo secondario).
    expect(screen.getByText("/a/Work")).toBeTruthy();
  });

  it("Escape chiude il menu", () => {
    const { container } = render(
      <VaultSwitcher current="/a/Work" vaults={TWO} {...PROPS} />
    );
    fireEvent.click(screen.getByTitle(/Vault corrente/));
    expect(container.querySelector(".vault-menu")).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(container.querySelector(".vault-menu")).toBeNull();
  });

  it("click sulla X chiude il menu", () => {
    const { container } = render(
      <VaultSwitcher current="/a/Work" vaults={TWO} {...PROPS} />
    );
    fireEvent.click(screen.getByTitle(/Vault corrente/));
    fireEvent.click(screen.getByTitle("Chiudi"));
    expect(container.querySelector(".vault-menu")).toBeNull();
  });
});

describe("VaultSwitcher — selezione", () => {
  it("cliccare un altro vault chiama onSwitch con il path giusto", () => {
    const onSwitch = vi.fn();
    render(
      <VaultSwitcher current="/a/Work" vaults={TWO} {...PROPS} onSwitch={onSwitch} />
    );
    fireEvent.click(screen.getByTitle(/Vault corrente/));
    fireEvent.click(screen.getByText("Personal"));
    expect(onSwitch).toHaveBeenCalledWith("/b/Personal");
  });

  it("cliccare il vault corrente NON chiama onSwitch", () => {
    const onSwitch = vi.fn();
    render(
      <VaultSwitcher current="/a/Work" vaults={TWO} {...PROPS} onSwitch={onSwitch} />
    );
    fireEvent.click(screen.getByTitle(/Vault corrente/));
    fireEvent.click(screen.getByText("Work"));
    expect(onSwitch).not.toHaveBeenCalled();
  });

  it("il vault corrente ha il pallino (classe current)", () => {
    const { container } = render(
      <VaultSwitcher current="/a/Work" vaults={TWO} {...PROPS} />
    );
    fireEvent.click(screen.getByTitle(/Vault corrente/));
    const current = container.querySelector(".vault-menu-item.current");
    expect(current).toBeTruthy();
    expect(current?.querySelector(".dot")).toBeTruthy();
  });
});

describe("VaultSwitcher — posizionamento", () => {
  it("il popover usa position: fixed quando aperto (così non esce dal viewport)", () => {
    const { container } = render(
      <VaultSwitcher current="/a/Work" vaults={TWO} {...PROPS} />
    );
    fireEvent.click(screen.getByTitle(/Vault corrente/));
    const menu = container.querySelector(".vault-menu") as HTMLElement;
    expect(menu).toBeTruthy();
    expect(menu.style.position).toBe("fixed");
  });
});

describe("VaultSwitcher — footer actions", () => {
  it("click 'Crea nuovo vault' chiama onCreateVault e chiude", () => {
    const onCreateVault = vi.fn();
    const { container } = render(
      <VaultSwitcher
        current="/a/Work"
        vaults={TWO}
        {...PROPS}
        onCreateVault={onCreateVault}
      />
    );
    fireEvent.click(screen.getByTitle(/Vault corrente/));
    fireEvent.click(screen.getByText("Crea nuovo vault"));
    expect(onCreateVault).toHaveBeenCalled();
    expect(container.querySelector(".vault-menu")).toBeNull();
  });

  it("click 'Apri cartella come vault' chiama onOpenVault e chiude", () => {
    const onOpenVault = vi.fn();
    const { container } = render(
      <VaultSwitcher
        current="/a/Work"
        vaults={TWO}
        {...PROPS}
        onOpenVault={onOpenVault}
      />
    );
    fireEvent.click(screen.getByTitle(/Vault corrente/));
    fireEvent.click(screen.getByText("Apri cartella come vault"));
    expect(onOpenVault).toHaveBeenCalled();
    expect(container.querySelector(".vault-menu")).toBeNull();
  });
});
