import { afterEach, describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useRecent } from "./useRecent";

// The fix adds `follow`; until then it is reached through a cast.
type Recent = ReturnType<typeof useRecent> & {
  follow: (from: string, to: string | null) => void;
};
const render = () => renderHook(() => (useRecent as unknown as () => Recent)());

afterEach(() => localStorage.clear());

describe("useRecent", () => {
  it("puts the last opened note first, once", () => {
    const { result } = render();
    act(() => result.current.remember("/v/a.md"));
    act(() => result.current.remember("/v/b.md"));
    act(() => result.current.remember("/v/a.md"));
    expect(result.current.recent).toEqual(["/v/a.md", "/v/b.md"]);
  });

  it.fails("keeps a renamed note, in its place, and drops a deleted one", () => {
    const { result } = render();
    act(() => result.current.remember("/v/Dir/a.md"));
    act(() => result.current.remember("/v/b.md"));
    act(() => result.current.follow("/v/Dir", "/v/Cartella"));
    expect(result.current.recent).toEqual(["/v/b.md", "/v/Cartella/a.md"]);
    act(() => result.current.follow("/v/b.md", null));
    expect(result.current.recent).toEqual(["/v/Cartella/a.md"]);
  });
});
