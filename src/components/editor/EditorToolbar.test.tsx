import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import EditorToolbar from "./EditorToolbar";

const menu = (kanban?: boolean) => {
  const setCenter = vi.fn();
  render(
    <EditorToolbar
      mode="live"
      setMode={vi.fn()}
      editorRef={{ current: null }}
      activeTab={{ path: "/v/a.md", name: "a", content: "", dirty: false }}
      toolbarMenu
      setToolbarMenu={vi.fn()}
      setCenter={setCenter}
      openInRightPane={vi.fn()}
      exportNote={async () => {}}
      saveTab={vi.fn()}
      kanban={kanban}
    />
  );
  return setCenter;
};

describe("EditorToolbar — Kanban", () => {
  it("offers the Kanban view by default", () => {
    const setCenter = menu();
    fireEvent.click(screen.getByText("Vista Kanban"));
    expect(setCenter).toHaveBeenCalledWith("kanban");
  });

  it("hides it when the Lavoro module is off", () => {
    menu(false);
    expect(screen.queryByText("Vista Kanban")).toBeNull();
    expect(screen.getByText("Apri a lato")).toBeTruthy();
  });
});

const toolbar = (mode: "live" | "split", toolbarMenu = false) => {
  const setMode = vi.fn();
  render(
    <EditorToolbar
      mode={mode}
      setMode={setMode}
      editorRef={{ current: null }}
      activeTab={{ path: "/v/a.md", name: "a", content: "", dirty: false }}
      toolbarMenu={toolbarMenu}
      setToolbarMenu={vi.fn()}
      setCenter={vi.fn()}
      openInRightPane={vi.fn()}
      exportNote={async () => {}}
      saveTab={vi.fn()}
    />
  );
  return setMode;
};
const button = (name: string) => screen.queryByRole("button", { name });

describe("EditorToolbar — modes", () => {
  it("shows only the two everyday modes", () => {
    toolbar("live");
    expect(button("Live")).toBeTruthy();
    expect(button("Anteprima")).toBeTruthy();
    expect(button("Sorgente")).toBeNull();
    expect(button("Split")).toBeNull();
  });

  it("keeps the current mode in view", () => {
    toolbar("split");
    expect(button("Split")!.className).toBe("active");
  });

  it("offers the other modes in the menu", () => {
    const setMode = toolbar("live", true);
    fireEvent.click(button("Sorgente")!);
    expect(setMode).toHaveBeenCalledWith("source");
  });
});
