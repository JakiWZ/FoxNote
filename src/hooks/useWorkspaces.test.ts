import { afterEach, describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useWorkspaces } from "./useWorkspaces";

const A = "/Users/me/Work";
const B = "/Users/me/Work Old";

// The fix adds the vault argument; until then it is passed through a cast.
const render = (vault: string | null) =>
  renderHook(({ v }) => (useWorkspaces as (v: never) => ReturnType<typeof useWorkspaces>)(v as never), {
    initialProps: { v: vault },
  });

afterEach(() => localStorage.clear());

describe("useWorkspaces", () => {
  it("saves the open notes under a trimmed name and loads them back", () => {
    const { result } = render(A);
    act(() => result.current.save("  Lavoro ", [`${A}/a.md`, `${A}/b.md`]));
    expect(result.current.load("Lavoro")).toEqual([`${A}/a.md`, `${A}/b.md`]);
    expect(result.current.load("Altro")).toBeNull();
  });

  it.fails("lists only the workspaces of the open vault", () => {
    const { result, rerender } = render(A);
    act(() => result.current.save("Lavoro", [`${A}/a.md`]));
    rerender({ v: B });
    expect(Object.keys(result.current.workspaces)).toEqual([]);
    expect(result.current.load("Lavoro")).toBeNull();
    rerender({ v: A });
    expect(Object.keys(result.current.workspaces)).toEqual(["Lavoro"]);
  });
});
