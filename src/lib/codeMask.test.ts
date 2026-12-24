import { describe, expect, it } from "vitest";
import { maskCode } from "./codeMask";

/** What is still visible to the rewriting of links, tags and math. */
const visible = (src: string) => maskCode(src).text.replace(/\uE000\d+\uE001/g, "·");

describe("maskCode", () => {
  it("hides code and leaves the rest where it was", () => {
    expect(visible("a `b` ``c ` d`` e")).toBe("a · · e");
    expect(visible("~~~\n[[a]]\n```\n~~~\n[[b]]")).toBe("~~~\n·\n·\n~~~\n[[b]]");
    expect(visible("> ```\n> a\n>\nfuori")).toBe("> ```\n> ·\n>\nfuori");
  });

  it("unclosed or escaped backticks hide nothing", () => {
    expect(visible("un ` solo e `` due [[a]]")).toBe("un ` solo e `` due [[a]]");
    expect(visible("\\`[[a]]`")).toBe("\\`[[a]]`");
    expect(visible("```x``` [[a]]")).toBe("· [[a]]");
  });

  it("gives back the text it was given, token look-alikes included", () => {
    for (const src of ["", "\n\n", "```\naperto\n\n#x", "\uE0007\uE001 `a`", "a\r\n`b`\r\n"]) {
      const m = maskCode(src);
      expect(m.restore(m.text)).toBe(src);
    }
  });

  it("stays quick on deeply quoted lines", () => {
    const src = "> ".repeat(2000) + "```\n" + ("> ".repeat(1999) + "x\n").repeat(200);
    const start = performance.now();
    maskCode(src);
    expect(performance.now() - start).toBeLessThan(1000);
  });
});
