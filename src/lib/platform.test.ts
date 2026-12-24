import { afterEach, describe, expect, it, vi } from "vitest";
import { slashed } from "./platform";

const on = (platform: string) => vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
afterEach(() => vi.restoreAllMocks());

describe("slashed", () => {
  it("turns Windows separators into slashes", () => {
    on("Win32");
    expect(slashed("C:\\Users\\Ada\\Le mie note 🦊")).toBe("C:/Users/Ada/Le mie note 🦊");
    expect(slashed("\\\\nas\\note")).toBe("//nas/note");
    expect(slashed("C:/già/pronto")).toBe("C:/già/pronto");
    expect(slashed("")).toBe("");
  });

  it("keeps a backslash that belongs to a name elsewhere", () => {
    on("MacIntel");
    expect(slashed("/Note/a\\b")).toBe("/Note/a\\b");
    on("Linux x86_64");
    expect(slashed("/Note/a\\b")).toBe("/Note/a\\b");
  });
});
