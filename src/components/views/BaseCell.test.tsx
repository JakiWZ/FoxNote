import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import BaseCell from "./BaseCell";
import type { BaseColumn } from "../../lib/api";

const col = (type: BaseColumn["type"], extra: Partial<BaseColumn> = {}): BaseColumn => ({
  key: "p",
  label: "P",
  type,
  options: [],
  declared: true,
  ...extra,
});

describe("BaseCell", () => {
  it("una proprietà senza tipo dichiarato è solo testo, mai un editor", () => {
    const { container } = render(
      <BaseCell column={col("text", { declared: false })} value={["a", "b"]} onCommit={vi.fn()} />
    );
    expect(container.textContent).toBe("a, b");
    expect(container.querySelector("input,select")).toBeNull();
  });

  it("una proprietà assente (riga nuova) ha comunque l'editor del suo tipo", () => {
    const cases: BaseColumn["type"][] = ["text", "number", "date", "select", "checkbox", "multi_select", "relation"];
    for (const type of cases) {
      const { container, unmount } = render(
        <BaseCell column={col(type, { options: ["a"] })} value={undefined} onCommit={vi.fn()} />
      );
      expect(container.querySelector("input,select"), type).not.toBeNull();
      unmount();
    }
  });

  it("la casella scrive true/false", () => {
    const onCommit = vi.fn();
    render(<BaseCell column={col("checkbox")} value={false} onCommit={onCommit} />);
    fireEvent.click(screen.getByRole("checkbox"));
    expect(onCommit).toHaveBeenCalledWith(true);
  });

  it("la select propone le opzioni e svuotare scrive null", () => {
    const onCommit = vi.fn();
    render(<BaseCell column={col("select", { options: ["todo", "done"] })} value="todo" onCommit={onCommit} />);
    const sel = screen.getByRole("combobox") as HTMLSelectElement;
    expect([...sel.options].map((o) => o.value)).toEqual(["", "todo", "done"]);
    fireEvent.change(sel, { target: { value: "done" } });
    expect(onCommit).toHaveBeenLastCalledWith("done");
    fireEvent.change(sel, { target: { value: "" } });
    expect(onCommit).toHaveBeenLastCalledWith(null);
  });

  it("un valore fuori dalle opzioni resta visibile invece di sparire", () => {
    render(<BaseCell column={col("select", { options: ["a"] })} value="strano" onCommit={vi.fn()} />);
    expect((screen.getByRole("combobox") as HTMLSelectElement).value).toBe("strano");
  });

  it("la multi-select aggiunge e toglie elementi", () => {
    const onCommit = vi.fn();
    render(<BaseCell column={col("multi_select", { options: ["a", "b", "c"] })} value={["a", "b"]} onCommit={onCommit} />);
    fireEvent.click(screen.getAllByTitle("Togli")[0]);
    expect(onCommit).toHaveBeenLastCalledWith(["b"]);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "c" } });
    expect(onCommit).toHaveBeenLastCalledWith(["a", "b", "c"]);
  });

  it("la data scrive YYYY-MM-DD, e una data con ora non si tocca", () => {
    const onCommit = vi.fn();
    const { container, rerender } = render(<BaseCell column={col("date")} value="2026-10-21" onCommit={onCommit} />);
    const input = container.querySelector("input[type=date]")!;
    // Scrive all'uscita dal campo, non a ogni segmento digitato.
    fireEvent.change(input, { target: { value: "2026-11-02" } });
    expect(onCommit).not.toHaveBeenCalled();
    fireEvent.blur(input);
    expect(onCommit).toHaveBeenCalledWith("2026-11-02");
    rerender(<BaseCell column={col("date")} value="2026-10-21T10:30" onCommit={onCommit} />);
    expect(container.querySelector("input")).toBeNull();
    expect(container.textContent).toBe("2026-10-21T10:30");
  });

  it("il numero scrive un numero, e vuoto scrive null; senza modifiche non scrive", () => {
    const onCommit = vi.fn();
    render(<BaseCell column={col("number")} value={3} onCommit={onCommit} />);
    const input = screen.getByRole("spinbutton") as HTMLInputElement;
    fireEvent.blur(input);
    expect(onCommit).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "7" } });
    fireEvent.blur(input);
    expect(onCommit).toHaveBeenLastCalledWith(7);
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.blur(input);
    expect(onCommit).toHaveBeenLastCalledWith(null);
  });

  it("il testo scrive all'uscita dal campo, solo se è cambiato", () => {
    const onCommit = vi.fn();
    render(<BaseCell column={col("text")} value="ciao" onCommit={onCommit} />);
    const input = screen.getByRole("textbox") as HTMLInputElement;
    fireEvent.blur(input);
    expect(onCommit).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "ciao!" } });
    fireEvent.blur(input);
    expect(onCommit).toHaveBeenCalledWith("ciao!");
  });
});
