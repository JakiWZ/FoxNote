import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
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
});
