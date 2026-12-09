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
  return { file, cardText, cards };
}

describe("Kanban card text", () => {
  it.fails("Enter confirms the card instead of writing a newline", () => {
    const { file, cardText } = setup();
    cardText(0).focus();
    const typed = fireEvent.keyDown(cardText(0), { key: "Enter" });
    expect(typed).toBe(false);
    expect(document.activeElement).not.toBe(cardText(0));
    expect(file.content).toBe(NOTE);
  });

  it.fails("pasted lines stay in one card, joined by spaces", () => {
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
