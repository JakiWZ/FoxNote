import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const conf = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8"));

// Tauri's native drag-drop swallows HTML5 drops on macOS: tab and panel drags never land.
it.fails("lets HTML5 drag and drop reach the page", () => {
  expect(conf.app.windows[0]).toMatchObject({ dragDropEnabled: false });
});
