import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { Suspense, type ComponentProps } from "react";
import EditorArea from "./EditorArea";

const noop = () => {};
const props: ComponentProps<typeof EditorArea> = {
  activeTab: { path: "a.md", name: "a", content: "x", dirty: false },
  mode: "preview",
  setMode: noop,
  editorRef: { current: null },
  toolbarMenu: false,
  setToolbarMenu: noop,
  setCenter: noop,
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
};
const view = (paneToolbar?: boolean) => (
  <Suspense fallback={null}>
    <EditorArea {...props} settings={{ ...props.settings, paneToolbar }} />
  </Suspense>
);

describe("EditorArea — note toolbar setting", () => {
  it("renders the Live button by default", async () => {
    render(view());
    expect(await screen.findByRole("button", { name: "Live" })).toBeTruthy();
  });

  it("renders no toolbar when paneToolbar is off", async () => {
    const { container } = render(view(false));
    await screen.findByText("x");
    expect(screen.queryByRole("button", { name: "Live" })).toBeNull();
    expect(container.querySelector(".editor-toolbar")).toBeNull();
  });
});
