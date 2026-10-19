import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import VaultSwitcher from "./VaultSwitcher";
import type { RecentVault } from "../../lib/vaults";

const TWO: RecentVault[] = [
  { path: "/a/Work", name: "Work", openedAt: 2 },
  { path: "/b/Personal", name: "Personal", openedAt: 1 },
];

const noop = () => {};
const PROPS = { onManage: noop, onSwitch: noop };

function openMenu(container: HTMLElement) {
  fireEvent.click(screen.getByTitle(/Vault corrente/));
  return container.querySelector(".vault-menu") as HTMLElement;
}

describe("VaultSwitcher — apertura menu", () => {
  it("il menu parte chiuso", () => {
    const { container } = render(
      <VaultSwitcher current="/a/Work" vaults={TWO} {...PROPS} />
    );
    expect(container.querySelector(".vault-menu")).toBeNull();
  });

  it("click sul bottone lo apre e mostra la lista vault", () => {
    const { container } = render(
      <VaultSwitcher current="/a/Work" vaults={TWO} {...PROPS} />
    );
    const menu = openMenu(container);
    expect(menu).toBeTruthy();
    expect(within(menu).getByText("Work")).toBeTruthy();
    expect(within(menu).getByText("Personal")).toBeTruthy();
    expect(within(menu).getByText("/a/Work")).toBeTruthy();
  });

  it("Escape chiude il menu", () => {
    const { container } = render(
      <VaultSwitcher current="/a/Work" vaults={TWO} {...PROPS} />
    );
    openMenu(container);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(container.querySelector(".vault-menu")).toBeNull();
  });

  it("click fuori chiude il menu", () => {
    const { container } = render(
      <VaultSwitcher current="/a/Work" vaults={TWO} {...PROPS} />
    );
    openMenu(container);
    fireEvent.mouseDown(document.body);
    expect(container.querySelector(".vault-menu")).toBeNull();
  });
});

describe("VaultSwitcher — selezione", () => {
  it("cliccare un altro vault chiama onSwitch con il path giusto", () => {
    const onSwitch = vi.fn();
    const { container } = render(
      <VaultSwitcher current="/a/Work" vaults={TWO} {...PROPS} onSwitch={onSwitch} />
    );
    const menu = openMenu(container);
    fireEvent.click(within(menu).getByText("Personal"));
    expect(onSwitch).toHaveBeenCalledWith("/b/Personal");
  });

  it("cliccare il vault corrente NON chiama onSwitch", () => {
    const onSwitch = vi.fn();
    const { container } = render(
      <VaultSwitcher current="/a/Work" vaults={TWO} {...PROPS} onSwitch={onSwitch} />
    );
    const menu = openMenu(container);
    fireEvent.click(within(menu).getByText("Work"));
    expect(onSwitch).not.toHaveBeenCalled();
  });

  it("il vault corrente ha il pallino (classe current)", () => {
    const { container } = render(
      <VaultSwitcher current="/a/Work" vaults={TWO} {...PROPS} />
    );
    openMenu(container);
    const current = container.querySelector(".vault-menu-item.current");
    expect(current).toBeTruthy();
    expect(current?.querySelector(".dot")).toBeTruthy();
  });
});

describe("VaultSwitcher — Gestisci vault", () => {
  it("click 'Gestisci vault...' chiama onManage e chiude il menu", () => {
    const onManage = vi.fn();
    const { container } = render(
      <VaultSwitcher current="/a/Work" vaults={TWO} {...PROPS} onManage={onManage} />
    );
    const menu = openMenu(container);
    fireEvent.click(within(menu).getByText("Gestisci vault..."));
    expect(onManage).toHaveBeenCalled();
    expect(container.querySelector(".vault-menu")).toBeNull();
  });

  it("con un solo vault la pill resta visibile e il menu mostra comunque 'Gestisci vault...'", () => {
    const ONE: RecentVault[] = [{ path: "/a/Work", name: "Work", openedAt: 1 }];
    const { container } = render(
      <VaultSwitcher current="/a/Work" vaults={ONE} {...PROPS} />
    );
    expect(screen.getByTitle(/Vault corrente/)).toBeTruthy();
    const menu = openMenu(container);
    expect(within(menu).getByText("Gestisci vault...")).toBeTruthy();
  });
});
