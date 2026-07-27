import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import VaultSwitcher from "./VaultSwitcher";
import type { RecentVault } from "../../lib/vaults";

const TWO: RecentVault[] = [
  { path: "/a/Work", name: "Work", openedAt: 2 },
  { path: "/b/Personal", name: "Personal", openedAt: 1 },
];

describe("VaultSwitcher — visibilità", () => {
  it("render nulla con 0 vault (il caller già lo nasconde, ma l'hook gestisce)", () => {
    const { container } = render(
      <VaultSwitcher current="/a" vaults={[]} onSwitch={() => {}} />
    );
    expect(container.querySelector(".vault-switcher")).toBeTruthy();
    // Niente menu aperto all'avvio.
    expect(container.querySelector(".vault-menu")).toBeNull();
  });
});

describe("VaultSwitcher — apertura menu", () => {
  it("il menu parte chiuso", () => {
    const { container } = render(
      <VaultSwitcher current="/a/Work" vaults={TWO} onSwitch={() => {}} />
    );
    expect(container.querySelector(".vault-menu")).toBeNull();
  });

  it("click sul bottone lo apre", () => {
    const { container } = render(
      <VaultSwitcher current="/a/Work" vaults={TWO} onSwitch={() => {}} />
    );
    fireEvent.click(screen.getByTitle(/Vault: Work/));
    expect(container.querySelector(".vault-menu")).toBeTruthy();
    expect(screen.getByText("Work")).toBeTruthy();
    expect(screen.getByText("Personal")).toBeTruthy();
  });

  it("Escape chiude il menu", () => {
    const { container } = render(
      <VaultSwitcher current="/a/Work" vaults={TWO} onSwitch={() => {}} />
    );
    fireEvent.click(screen.getByTitle(/Vault: Work/));
    expect(container.querySelector(".vault-menu")).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(container.querySelector(".vault-menu")).toBeNull();
  });
});

describe("VaultSwitcher — selezione", () => {
  it("cliccare un altro vault chiama onSwitch con il path giusto", () => {
    const onSwitch = vi.fn();
    render(
      <VaultSwitcher current="/a/Work" vaults={TWO} onSwitch={onSwitch} />
    );
    fireEvent.click(screen.getByTitle(/Vault: Work/));
    fireEvent.click(screen.getByText("Personal"));
    expect(onSwitch).toHaveBeenCalledWith("/b/Personal");
  });

  it("cliccare il vault corrente NON chiama onSwitch", () => {
    const onSwitch = vi.fn();
    render(
      <VaultSwitcher current="/a/Work" vaults={TWO} onSwitch={onSwitch} />
    );
    fireEvent.click(screen.getByTitle(/Vault: Work/));
    fireEvent.click(screen.getByText("Work"));
    expect(onSwitch).not.toHaveBeenCalled();
  });

  it("il vault corrente ha il pallino (classe current)", () => {
    const { container } = render(
      <VaultSwitcher current="/a/Work" vaults={TWO} onSwitch={() => {}} />
    );
    fireEvent.click(screen.getByTitle(/Vault: Work/));
    const current = container.querySelector(".vault-menu button.current");
    expect(current).toBeTruthy();
    expect(current?.querySelector(".dot")).toBeTruthy();
  });
});
