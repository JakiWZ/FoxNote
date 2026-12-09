import { afterEach, describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useStarred } from "./useStarred";

const A = "/Users/me/Work";
const B = "/Users/me/Work Old";

// The fix adds `follow` and the vault argument; until then they are reached through casts.
type Starred = ReturnType<typeof useStarred> & {
  follow: (from: string, to: string | null) => void;
};
const render = (vault: string | null) =>
  renderHook(({ v }) => (useStarred as unknown as (v: never) => Starred)(v as never), {
    initialProps: { v: vault },
  });

afterEach(() => localStorage.clear());

describe("useStarred", () => {
  it("toggles a note in and out", () => {
    const { result } = render(A);
    act(() => result.current.toggle(`${A}/Idea.md`));
    expect(result.current.starred).toEqual([`${A}/Idea.md`]);
    act(() => result.current.toggle(`${A}/Idea.md`));
    expect(result.current.starred).toEqual([]);
  });

  it.fails("shows only the stars of the open vault, and keeps the others", () => {
    const { result, rerender } = render(A);
    act(() => result.current.toggle(`${A}/Idea.md`));
    rerender({ v: B });
    // A vault whose path starts like the other one's is still another vault.
    expect(result.current.starred).toEqual([]);
    act(() => result.current.toggle(`${B}/Old.md`));
    rerender({ v: A });
    expect(result.current.starred).toEqual([`${A}/Idea.md`]);
  });

  it.fails("a renamed or moved note keeps its star", () => {
    const { result } = render(A);
    act(() => result.current.toggle(`${A}/Idea.md`));
    act(() => result.current.follow(`${A}/Idea.md`, `${A}/Progetto.md`));
    expect(result.current.starred).toEqual([`${A}/Progetto.md`]);
  });

  it.fails("renaming a folder moves the stars inside it, not those of a look-alike folder", () => {
    const { result } = render(A);
    act(() => result.current.toggle(`${A}/Dir/x.md`));
    act(() => result.current.toggle(`${A}/Dir2/y.md`));
    act(() => result.current.follow(`${A}/Dir`, `${A}/Cartella`));
    expect(result.current.starred).toEqual([`${A}/Cartella/x.md`, `${A}/Dir2/y.md`]);
  });

  it.fails("a deleted note loses its star", () => {
    const { result } = render(A);
    act(() => result.current.toggle(`${A}/Idea.md`));
    act(() => result.current.toggle(`${A}/Altro.md`));
    act(() => result.current.follow(`${A}/Idea.md`, null));
    expect(result.current.starred).toEqual([`${A}/Altro.md`]);
  });
});
