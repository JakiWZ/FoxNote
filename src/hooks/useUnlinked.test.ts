import { describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { useUnlinked } from "./useUnlinked";
import { unlinkedMentions } from "../lib/api";

vi.mock("../lib/api", () => ({
  unlinkedMentions: vi.fn(async () => [{ path: "/v/B.md", name: "B", line: 1, text: "Idea" }]),
}));

describe("menzioni non collegate", () => {
  it("are read again after a rescan of the vault", async () => {
    const hook = renderHook(({ k }: { k: number }) => useUnlinked("/v", "/v/Idea.md", "Idea", k), {
      initialProps: { k: 1 },
    });
    await waitFor(() => expect(hook.result.current).toHaveLength(1));
    hook.rerender({ k: 2 });
    await waitFor(() => expect(unlinkedMentions).toHaveBeenCalledTimes(2));
  });

  it("no active note: none, and nothing is read", async () => {
    vi.mocked(unlinkedMentions).mockClear();
    const { result } = renderHook(() => useUnlinked("/v", null, undefined, 1));
    expect(result.current).toEqual([]);
    expect(unlinkedMentions).not.toHaveBeenCalled();
  });
});
