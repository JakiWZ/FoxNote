import { describe, expect, it } from "vitest";
import { saveUnder } from "./saveUnder";

describe("saveUnder", () => {
  it("writes the open board before the notes under the path", async () => {
    const order: string[] = [];
    const left = await saveUnder(
      "/v/D",
      async () => void order.push("board"),
      async (p) => (order.push(p), 0)
    );
    expect([order, left]).toEqual([["board", "/v/D"], 0]);
  });

  it("counts a board that could not be written", async () => {
    expect(await saveUnder("/v", async () => false, async () => 2)).toBe(3);
  });

  it("with no board open only the notes count", async () => {
    expect(await saveUnder("/v", null, async () => 0)).toBe(0);
  });
});
