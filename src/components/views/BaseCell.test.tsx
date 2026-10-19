import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import BaseCell from "./BaseCell";
import type { BaseColumn, BaseOption } from "../../lib/api";

const opts = (...names: string[]): BaseOption[] => names.map((name) => ({ name, color: null, group: null }));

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
    const cases: BaseColumn["type"][] = ["text", "number", "date", "select", "status", "checkbox", "multi_select", "relation"];
    for (const type of cases) {
      const { container, unmount } = render(
        <BaseCell column={col(type, { options: opts("a") })} value={undefined} onCommit={vi.fn()} />
      );
      expect(container.querySelector("input,select,.base-pick-trigger"), type).not.toBeNull();
      unmount();
    }
  });

  it("la casella scrive true/false", () => {
    const onCommit = vi.fn();
    render(<BaseCell column={col("checkbox")} value={false} onCommit={onCommit} />);
    fireEvent.click(screen.getByRole("checkbox"));
    expect(onCommit).toHaveBeenCalledWith(true);
  });

  const trigger = (c: HTMLElement) => c.querySelector(".base-pick-trigger") as HTMLElement;

  it("la select mostra il valore come pillola; al clic elenca le opzioni; scegliere scrive; Svuota scrive null", () => {
    const onCommit = vi.fn();
    const { container } = render(
      <BaseCell column={col("select", { options: opts("todo", "done") })} value="todo" onCommit={onCommit} />
    );
    expect(container.querySelector(".opt")?.textContent).toBe("todo");
    fireEvent.click(trigger(container));
    expect([...document.querySelectorAll(".opt-menu .opt-item")].map((e) => e.textContent)).toEqual(["todo✓", "done", "Svuota"]);
    fireEvent.click(screen.getByText("done"));
    expect(onCommit).toHaveBeenLastCalledWith("done");
    fireEvent.click(trigger(container));
    fireEvent.click(screen.getByText("Svuota"));
    expect(onCommit).toHaveBeenLastCalledWith(null);
  });

  it("un valore fuori dalle opzioni resta visibile invece di sparire", () => {
    const { container } = render(
      <BaseCell column={col("select", { options: opts("a") })} value="strano" onCommit={vi.fn()} />
    );
    expect(container.querySelector(".opt")?.textContent).toBe("strano");
  });

  it("lo status raggruppa le opzioni per gruppo e mostra il puntino", () => {
    const status = col("status", {
      options: [
        { name: "Idea", color: null, group: "todo" },
        { name: "Ora", color: "blue", group: "in_progress" },
        { name: "Fine", color: null, group: "complete" },
      ],
    });
    const { container } = render(<BaseCell column={status} value="Ora" onCommit={vi.fn()} />);
    expect(container.querySelector(".opt-blue .opt-dot")).not.toBeNull();
    fireEvent.click(trigger(container));
    expect([...document.querySelectorAll(".opt-heading")].map((e) => e.textContent)).toEqual(["Da fare", "In corso", "Completato"]);
  });

  it("scrivendo nel menu si filtra, e si può creare un'opzione nuova", async () => {
    const onCommit = vi.fn();
    const onCreateOption = vi.fn().mockResolvedValue(undefined);
    const { container } = render(
      <BaseCell column={col("select", { options: opts("casa", "lavoro") })} value={null} onCommit={onCommit} onCreateOption={onCreateOption} />
    );
    fireEvent.click(trigger(container));
    const input = screen.getByPlaceholderText("Cerca o crea…");
    fireEvent.change(input, { target: { value: "la" } });
    expect([...document.querySelectorAll(".opt-menu .opt-item")].map((e) => e.textContent)).toEqual(["lavoro", "＋ Crea «la»"]);
    fireEvent.change(input, { target: { value: "studio" } });
    fireEvent.click(screen.getByText("＋ Crea «studio»"));
    await waitFor(() => expect(onCommit).toHaveBeenCalledWith("studio"));
    expect(onCreateOption).toHaveBeenCalledWith("studio");
  });

  it("senza onCreateOption il menu non propone di creare", () => {
    const { container } = render(<BaseCell column={col("select", { options: opts("a") })} value={null} onCommit={vi.fn()} />);
    fireEvent.click(trigger(container));
    fireEvent.change(screen.getByPlaceholderText("Cerca…"), { target: { value: "nuova" } });
    expect(screen.queryByText(/Crea/)).toBeNull();
  });

  it("Invio sceglie la prima opzione filtrata; Escape chiude", () => {
    const onCommit = vi.fn();
    const { container } = render(<BaseCell column={col("select", { options: opts("alta", "bassa") })} value={null} onCommit={onCommit} />);
    fireEvent.click(trigger(container));
    const input = screen.getByPlaceholderText("Cerca…");
    fireEvent.change(input, { target: { value: "bas" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onCommit).toHaveBeenCalledWith("bassa");
    fireEvent.click(trigger(container));
    fireEvent.keyDown(screen.getByPlaceholderText("Cerca…"), { key: "Escape" });
    expect(document.querySelector(".opt-menu")).toBeNull();
  });

  it("la multi-select aggiunge e toglie elementi", () => {
    const onCommit = vi.fn();
    const { container } = render(
      <BaseCell column={col("multi_select", { options: opts("a", "b", "c") })} value={["a", "b"]} onCommit={onCommit} />
    );
    fireEvent.click(screen.getAllByTitle("Togli")[0]);
    expect(onCommit).toHaveBeenLastCalledWith(["b"]);
    fireEvent.click(trigger(container));
    fireEvent.click(screen.getByText("c"));
    expect(onCommit).toHaveBeenLastCalledWith(["a", "b", "c"]);
    // Il menu resta aperto per sceglierne altre.
    expect(document.querySelector(".opt-menu")).not.toBeNull();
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
