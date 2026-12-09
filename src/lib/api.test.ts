import { afterEach, describe, expect, it } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { readFile } from "./api";

afterEach(() => clearMocks());

describe("readFile — nota salvata con BOM", () => {
  it.fails("drops a leading BOM, so the frontmatter is seen on line 1", async () => {
    mockIPC(() => "﻿---\nstato: aperto\n---\n# Bom\n");
    expect(await readFile("/v", "/v/Bom.md")).toBe("---\nstato: aperto\n---\n# Bom\n");
  });

  it("keeps a BOM-like character that is not at the start", async () => {
    mockIPC(() => "a﻿b");
    expect(await readFile("/v", "/v/x.md")).toBe("a﻿b");
  });
});
