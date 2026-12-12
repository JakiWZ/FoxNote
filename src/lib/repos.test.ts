import { describe, expect, it } from "vitest";
import type { RemoteRepo } from "./api";
import { choices, describeGit, filterRepos, mergeRepos, NO_FILTER, parseGroups, primaryAction, repoNotePath, repoNoteText, setGroup, shortPath, summarizeRepos } from "./repos";

const remote = (over: Partial<RemoteRepo>): RemoteRepo => ({
  provider: "github",
  id: "1",
  name: "fox",
  full_name: "me/fox",
  owner: "me",
  url_web: "https://github.com/me/fox",
  url_clone: "https://github.com/me/fox.git",
  key: "github.com/me/fox",
  description: null,
  language: null,
  private: false,
  archived: false,
  fork: false,
  updated_at: "2026-01-01T00:00:00Z",
  ...over,
});

describe("mergeRepos", () => {
  it("pairs a remote with its clone and sorts newest first", () => {
    const repos = mergeRepos(
      [remote({ id: "1", updated_at: "2026-01-01" }), remote({ id: "2", full_name: "me/wolf", key: "github.com/me/wolf", updated_at: "2026-06-01" })],
      [{ path: "/p/fox", key: "github.com/me/fox" }, { path: "/p/nokey", key: null }],
    );
    expect(repos.map((r) => [r.full_name, r.local])).toEqual([
      ["me/wolf", null],
      ["me/fox", "/p/fox"],
    ]);
  });

  it("handles no remotes and no clones", () => {
    expect(mergeRepos([], [{ path: "/p", key: "x" }])).toEqual([]);
    expect(mergeRepos([remote({})], [])[0].local).toBeNull();
  });
});

describe("filterRepos", () => {
  const repos = mergeRepos(
    [
      remote({ id: "1", full_name: "me/Fox 🦊", description: "Note app", language: "Rust" }),
      remote({ id: "2", provider: "gitlab", full_name: "group/ossido", owner: "group", key: "gitlab.com/group/ossido" }),
      remote({ id: "3", full_name: "me/old", archived: true, key: "github.com/me/old" }),
    ],
    [{ path: "/p/ossido", key: "gitlab.com/group/ossido" }],
  );
  const names = (f: Partial<typeof NO_FILTER>) => filterRepos(repos, { ...NO_FILTER, ...f }).map((r) => r.full_name);

  it("hides archived unless asked", () => {
    expect(names({})).toEqual(["me/Fox 🦊", "group/ossido"]);
    expect(names({ archived: true })).toHaveLength(3);
  });

  it("searches name and description, ignoring case and pasted spaces", () => {
    expect(names({ text: "  FOX " })).toEqual(["me/Fox 🦊"]);
    expect(names({ text: "note app" })).toEqual(["me/Fox 🦊"]);
    expect(names({ text: "🦊" })).toEqual(["me/Fox 🦊"]);
    expect(names({ text: "nothing" })).toEqual([]);
  });

  it("filters by platform, owner, language and clone", () => {
    expect(names({ provider: "gitlab" })).toEqual(["group/ossido"]);
    expect(names({ owner: "me" })).toEqual(["me/Fox 🦊"]);
    expect(names({ language: "Rust" })).toEqual(["me/Fox 🦊"]);
    expect(names({ cloned: "yes" })).toEqual(["group/ossido"]);
    expect(names({ cloned: "no" })).toEqual(["me/Fox 🦊"]);
    expect(names({ cloned: "changed" })).toEqual([]);
    expect(filterRepos(repos, { ...NO_FILTER, cloned: "changed" }, new Set(["/p/ossido"])).map((r) => r.full_name)).toEqual(["group/ossido"]);
  });

  it("filters by personal group", () => {
    const groups = { "gitlab.com/group/ossido": "Lavoro" };
    expect(filterRepos(repos, { ...NO_FILTER, group: "Lavoro" }, new Set(), groups).map((r) => r.full_name)).toEqual(["group/ossido"]);
    expect(names({ group: "Lavoro" })).toEqual([]);
  });

  it("offers each choice once, without blanks", () => {
    expect(choices(repos, (r) => r.owner)).toEqual(["group", "me"]);
    expect(choices(repos, (r) => r.language)).toEqual(["Rust"]);
  });
});

describe("describeGit", () => {
  const branch = { name: "main", ahead: 0, behind: 0, upstream: "origin/main" };
  it("says what matters in one line", () => {
    expect(describeGit(branch, 0)).toBe("main · nessuna modifica");
    expect(describeGit(branch, 1)).toBe("main · 1 file modificato");
    expect(describeGit({ ...branch, ahead: 2, behind: 1 }, 3)).toBe("main · 3 file modificati · 2 da inviare · 1 da ricevere");
    expect(describeGit({ ...branch, upstream: null }, 0)).toBe("main · nessuna modifica · nessun remoto");
  });
});

describe("groups", () => {
  it("reads a valid file and ignores everything broken", () => {
    expect(parseGroups('{"a":" Lavoro ","b":"🦊 Giochi"}')).toEqual({ a: "Lavoro", b: "🦊 Giochi" });
    for (const raw of ["", "not json", "null", "[]", '"x"', "42"]) expect(parseGroups(raw)).toEqual({});
    expect(parseGroups('{"a":"","b":"  ","c":3,"d":null,"e":"ok"}')).toEqual({ e: "ok" });
  });

  it("sets, renames and removes a group", () => {
    const g = setGroup({}, "a", "  Lavoro ");
    expect(g).toEqual({ a: "Lavoro" });
    expect(setGroup(g, "a", "Casa")).toEqual({ a: "Casa" });
    expect(setGroup(g, "a", "   ")).toEqual({});
    expect(setGroup({}, "missing", "")).toEqual({});
  });
});

describe("repo notes", () => {
  it("puts the note in Repos/ with a safe name", () => {
    expect(repoNotePath("/v", remote({}))).toBe("/v/Repos/fox.md");
    expect(repoNotePath("/v", remote({ name: "../a/b:c" }))).toBe("/v/Repos/-a-b-c.md");
    expect(repoNotePath("/v", remote({ name: "..." }))).toBe("/v/Repos/repo.md");
    expect(repoNotePath("/v", remote({ name: "Fox 🦊" }))).toBe("/v/Repos/Fox 🦊.md");
  });

  it("writes frontmatter that survives quotes, colons and new lines", () => {
    const text = repoNoteText(remote({ description: 'Note: "fast"\nsecond' }));
    expect(text).toBe('---\ntype: repo\nrepo: "https://github.com/me/fox"\ndescription: "Note: \\"fast\\"\\nsecond"\n---\n\n# me/fox\n');
    expect(repoNoteText(remote({}))).not.toContain("description");
  });
});

describe("summarizeRepos", () => {
  const st = (changed: number, behind: number | null) => ({
    path: "/p", changed, error: behind === null ? "x" : null,
    branch: behind === null ? null : { name: "main", ahead: 0, behind, upstream: "origin/main" },
  });
  it("counts clones, changes and pending updates", () => {
    expect(summarizeRepos([])).toBe("0 repo sul Mac");
    expect(summarizeRepos([st(0, 0), st(2, 0), st(1, 3), st(0, null)])).toBe("4 repo sul Mac · 2 con modifiche · 1 da aggiornare");
    expect(summarizeRepos([st(0, 0), { ...st(0, null), untrusted: true }])).toBe("2 repo sul Mac · 1 da autorizzare");
  });
});

describe("primaryAction", () => {
  const clone = { ...remote({}), local: "/p/fox" };
  const state = (behind: number) => ({
    path: "/p/fox", changed: 0, error: null, branch: { name: "main", ahead: 0, behind, upstream: "origin/main" },
  });
  it("offers what the repository needs now", () => {
    expect(primaryAction({ ...clone, local: null }, undefined)).toBe("clone");
    expect(primaryAction(clone, state(2))).toBe("pull");
    expect(primaryAction(clone, state(0))).toBe("terminal");
    expect(primaryAction(clone, undefined)).toBe("terminal");
    expect(primaryAction(clone, { ...state(0), branch: null, error: "x" })).toBe("terminal");
  });
});

describe("shortPath", () => {
  it("writes the home as ~ and leaves other paths alone", () => {
    expect(shortPath("/Users/me/Code/fox 🦊", "/Users/me")).toBe("~/Code/fox 🦊");
    expect(shortPath("/Users/me/Code", "/Users/me/")).toBe("~/Code");
    expect(shortPath("/Users/me", "/Users/me")).toBe("~");
    expect(shortPath("/Users/meow/x", "/Users/me")).toBe("/Users/meow/x");
    expect(shortPath("/Volumes/Disk/x", "/Users/me")).toBe("/Volumes/Disk/x");
    expect(shortPath("/Users/me/x", "")).toBe("/Users/me/x");
  });
});
