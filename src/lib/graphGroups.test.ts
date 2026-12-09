import { describe, expect, it } from "vitest";
import { groupGraph } from "./graphGroups";

const V = "/v";
const files: [string, string][] = [
  ["Root", "/v/Root.md"],
  ["A1", "/v/a/A1.md"],
  ["A2", "/v/a/deep/A2.md"],
  ["B1", "/v/b/B1.md"],
  ["Volpe 🦊", "/v/c/Volpe 🦊.md"],
];
const pairs: [string, string][] = [
  ["a1", "a2"],
  ["a1", "b1"],
  ["a2", "b1"],
  ["root", "a1"],
  ["b1", "volpe 🦊"],
  ["a1", "missing"],
];
const ids = (r: { nodes: { id: string }[] }) => r.nodes.map((n) => n.id).sort();
const edges = (r: { links: { source: string; target: string }[] }) =>
  r.links.map((l) => `${l.source} > ${l.target}`).sort();

describe("groupGraph", () => {
  it("keeps every note when the scope is under the limit", () => {
    const r = groupGraph(files, pairs, V, V, 10);
    expect(ids(r)).toEqual(["a1", "a2", "b1", "root", "volpe 🦊"]);
    expect(edges(r)).toHaveLength(5);
  });

  it("turns first-level folders into nodes above the limit, links counted once", () => {
    const r = groupGraph(files, pairs, V, V, 2);
    expect(ids(r)).toEqual(["dir:/v/a", "dir:/v/b", "dir:/v/c", "root"]);
    expect(edges(r)).toEqual(["dir:/v/a > dir:/v/b", "dir:/v/b > dir:/v/c", "root > dir:/v/a"]);
    const a = r.nodes.find((n) => n.id === "dir:/v/a")!;
    expect(a).toMatchObject({ label: "a/", path: "/v/a", count: 2 });
  });

  it("inside a folder shows its notes and the outside folders linked to them", () => {
    const r = groupGraph(files, pairs, V, "/v/a", 10);
    expect(ids(r)).toEqual(["a1", "a2", "dir:/v", "dir:/v/b"]);
    expect(edges(r)).toEqual(["a1 > a2", "a1 > dir:/v/b", "a2 > dir:/v/b", "dir:/v > a1"]);
    expect(r.nodes.find((n) => n.id === "dir:/v/b")!.label).toBe("↑ b/");
  });

  it("groups subfolders again one level down", () => {
    const r = groupGraph(files, pairs, V, "/v/a", 1);
    expect(ids(r)).toContain("dir:/v/a/deep");
    expect(ids(r)).toContain("a1");
  });

  it("does not mistake a sibling with the same prefix for a subfolder", () => {
    const r = groupGraph([["X", "/v/ab/X.md"], ...files], [], V, "/v/a", 10);
    expect(ids(r)).not.toContain("x");
  });

  it("handles an empty vault", () => {
    expect(groupGraph([], [], V, V)).toEqual({ nodes: [], links: [] });
  });
});
