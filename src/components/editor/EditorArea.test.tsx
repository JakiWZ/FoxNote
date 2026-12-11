import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { Suspense, type ComponentProps } from "react";
import EditorArea from "./EditorArea";

vi.mock("./EditorToolbar", () => ({ default: () => null }));

const noop = () => {};
// Vimeo stands in for any framed provider (YouTube became a card).
const YT = "```embed\nhttps://vimeo.com/76979871\n```";
const props: Omit<ComponentProps<typeof EditorArea>, "activeTab"> = {
  mode: "preview",
  setMode: noop,
  editorRef: { current: null },
  toolbarMenu: false,
  setToolbarMenu: noop,
  setCenter: noop,
  openInRightPane: noop,
  exportNote: async () => {},
  saveTab: async () => {},
  vault: "/v",
  dark: true,
  settings: { wrap: true, lineNumbers: false, memorySaver: true },
  mdFiles: [],
  updateContent: noop,
  notify: noop,
  knownNotes: new Set<string>(),
  resolveNote: async () => null,
  openWiki: async () => {},
  openPanel: noop,
  setSearch: noop,
  toggleTask: async () => {},
  backlinks: [],
  unlinked: [],
  openFile: noop,
  rightTab: null,
  closeRight: async () => {},
  saveRight: async () => {},
  updateRight: noop,
};
const tab = (path: string) => ({ path, name: path, content: YT, dirty: false });
const area = (path: string) => (
  <Suspense fallback={null}>
    <EditorArea {...props} activeTab={tab(path)} />
  </Suspense>
);

describe("EditorArea — embed nelle anteprime", () => {
  it("does not carry a loaded embed over to another note", async () => {
    const { container, rerender } = render(area("a.md"));
    fireEvent.click(await screen.findByRole("button", { name: "Carica Vimeo" }));
    expect(container.querySelectorAll("iframe")).toHaveLength(1);
    rerender(area("b.md"));
    expect(await screen.findByRole("button", { name: "Carica Vimeo" })).toBeTruthy();
    expect(container.querySelector("iframe")).toBeNull();
  });
});
