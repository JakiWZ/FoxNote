import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import ContextMenu from "./ContextMenu";

const menu = (is_dir: boolean) =>
  render(
    <ContextMenu
      node={{ name: "Progetti", path: "/v/Progetti" + (is_dir ? "" : ".md"), is_dir }}
      x={0}
      y={0}
      starred={[]}
      onAction={() => {}}
    />
  );

describe("ContextMenu", () => {
  it("offers to star a note", () => {
    menu(false);
    expect(screen.getByText("Aggiungi preferito")).toBeTruthy();
  });

  // The starred panel opens a star as a note: a folder only gives "Is a directory".
  it("offers only new notes and folders on the vault itself", () => {
    render(
      <ContextMenu node={{ name: "v", path: "/v", is_dir: true }} x={0} y={0} starred={[]} root onAction={() => {}} />
    );
    expect(screen.getByText("Nuova nota")).toBeTruthy();
    expect(screen.getByText("Nuova cartella")).toBeTruthy();
    expect(screen.queryByText("Elimina")).toBeNull();
    expect(screen.queryByText("Rinomina")).toBeNull();
  });

  it("does not offer to star a folder", () => {
    menu(true);
    expect(screen.queryByText("Aggiungi preferito")).toBeNull();
  });

  it("opens a note in a new tab or to the right, from the top of its menu", () => {
    const onAction = vi.fn();
    render(
      <ContextMenu node={{ name: "P1.md", path: "/v/P1.md", is_dir: false }} x={0} y={0} starred={[]} onAction={onAction} />
    );
    const rows = screen.getAllByText(/./, { selector: ".tree-row" }).map((r) => r.textContent?.trim());
    expect(rows.slice(0, 2)).toEqual(["Apri in nuova scheda", "Apri a destra"]);
    fireEvent.click(screen.getByText("Apri a destra"));
    expect(onAction).toHaveBeenCalledWith("open-right");
    fireEvent.click(screen.getByText("Apri in nuova scheda"));
    expect(onAction).toHaveBeenCalledWith("open-tab");
  });

  it("offers no opening on a folder or the vault itself", () => {
    menu(true);
    render(
      <ContextMenu node={{ name: "v", path: "/v", is_dir: true }} x={0} y={0} starred={[]} root onAction={() => {}} />
    );
    expect(screen.queryByText("Apri in nuova scheda")).toBeNull();
    expect(screen.queryByText("Apri a destra")).toBeNull();
  });
});

