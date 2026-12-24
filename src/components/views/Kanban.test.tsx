import { describe, expect, it } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import { useState } from "react";
import Kanban from "./Kanban";

const NOTE = "## Todo\n- [ ] uno\n- [ ] due\n";

// The board as the app uses it: every change comes back as the new content.
function setup() {
  const file = { content: NOTE };
  function Host() {
    const [content, setContent] = useState(NOTE);
    file.content = content;
    return <Kanban content={content} onChange={setContent} />;
  }
  const { container } = render(<Host />);
  const cardText = (i: number) => container.querySelectorAll("textarea")[i] as HTMLTextAreaElement;
  const cards = () => [...container.querySelectorAll("textarea")].map((t) => t.value);
  const title = () => container.querySelector("input.kanban-title") as HTMLInputElement;
  return { file, cardText, cards, title };
}

describe("Kanban card text", () => {
  it("Enter confirms the card instead of writing a newline", () => {
    const { file, cardText } = setup();
    cardText(0).focus();
    const typed = fireEvent.keyDown(cardText(0), { key: "Enter" });
    expect(typed).toBe(false);
    expect(document.activeElement).not.toBe(cardText(0));
    expect(file.content).toBe(NOTE);
  });

  it("pasted lines stay in one card, joined by spaces", () => {
    const { file, cards, cardText } = setup();
    fireEvent.change(cardText(0), { target: { value: "uno\r\n- nuova\n\naltro" } });
    expect(cards()).toEqual(["uno - nuova altro", "due"]);
    expect(file.content).toBe("## Todo\n- [ ] uno - nuova altro\n- [ ] due\n");
  });

  it("Enter while composing (IME) is left to the input method", () => {
    const { cardText } = setup();
    cardText(0).focus();
    const typed = fireEvent.keyDown(cardText(0), { key: "Enter", isComposing: true });
    expect(typed).toBe(true);
    expect(document.activeElement).toBe(cardText(0));
  });

  it("ordinary typing still edits the card", () => {
    const { file, cardText } = setup();
    fireEvent.change(cardText(1), { target: { value: "due 🦊  " } });
    expect(file.content).toBe("## Todo\n- [ ] uno\n- [ ] due 🦊  \n");
  });
});

describe("Kanban column title", () => {
  it.fails("a space can be typed between two words", () => {
    const { file, title } = setup();
    fireEvent.change(title(), { target: { value: "In " } });
    expect(title().value).toBe("In ");
    fireEvent.change(title(), { target: { value: title().value + "corso" } });
    expect(title().value).toBe("In corso");
    expect(file.content).toBe("## In corso\n- [ ] uno\n- [ ] due\n");
  });

  it("a change made elsewhere still replaces the board", () => {
    const { container, rerender } = render(<Kanban content={NOTE} onChange={() => {}} />);
    rerender(<Kanban content={"## Altro\n- [ ] tre\n"} onChange={() => {}} />);
    expect((container.querySelector("input.kanban-title") as HTMLInputElement).value).toBe("Altro");
    expect(container.querySelectorAll("textarea")).toHaveLength(1);
  });
});
