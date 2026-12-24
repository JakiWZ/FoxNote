import { describe, expect, it } from "vitest";
import { buildNoteIndex, resolveNote } from "./useNoteIndex";

const index = (...paths: string[]) =>
  buildNoteIndex(paths.map((p) => [p.slice(p.lastIndexOf("/") + 1).replace(/\.md$/, ""), p]));

describe("risoluzione dei [[link]]", () => {
  it("trova l'unica nota col nome, senza badare a maiuscole e .md", () => {
    const i = index("/v/Progetti/Idea.md");
    expect(resolveNote(i, "idea", null)).toBe("/v/Progetti/Idea.md");
    expect(resolveNote(i, "IDEA.md", null)).toBe("/v/Progetti/Idea.md");
  });

  it("nome sconosciuto o vuoto: nessuna nota", () => {
    const i = index("/v/Idea.md");
    expect(resolveNote(i, "Altro", null)).toBeUndefined();
    expect(resolveNote(i, "", null)).toBeUndefined();
    expect(resolveNote(buildNoteIndex([]), "Idea", null)).toBeUndefined();
  });

  it("con due note omonime preferisce quella nella cartella di chi linka", () => {
    const i = index("/v/a/Nota.md", "/v/b/Nota.md");
    expect(resolveNote(i, "Nota", "/v/b/Indice.md")).toBe("/v/b/Nota.md");
    expect(resolveNote(i, "Nota", "/v/a/Indice.md")).toBe("/v/a/Nota.md");
  });

  it("altrimenti la meno profonda, poi in ordine alfabetico, sempre la stessa", () => {
    const i = index("/v/z/y/Nota.md", "/v/b/Nota.md", "/v/a/Nota.md");
    expect(resolveNote(i, "Nota", null)).toBe("/v/a/Nota.md");
    expect(resolveNote(i, "Nota", "/v/altrove/Indice.md")).toBe("/v/a/Nota.md");
    const reversed = index("/v/a/Nota.md", "/v/b/Nota.md", "/v/z/y/Nota.md");
    expect(resolveNote(reversed, "Nota", null)).toBe("/v/a/Nota.md");
  });

  describe("link con percorso, come [[Progetti/Idea]]", () => {
    const withVault = (...paths: string[]) =>
      buildNoteIndex(
        paths.map((p) => [p.slice(p.lastIndexOf("/") + 1).replace(/\.md$/, ""), p]),
        "/v"
      );

    it("trovano la nota dal percorso relativo al vault, senza badare a maiuscole e .md", () => {
      const i = withVault("/v/Progetti/Idea.md");
      expect(resolveNote(i, "Progetti/Idea", null)).toBe("/v/Progetti/Idea.md");
      expect(resolveNote(i, "progetti/IDEA.md", null)).toBe("/v/Progetti/Idea.md");
    });

    it("bastano le ultime cartelle del percorso", () => {
      const i = withVault("/v/Lavoro/Progetti/Idea.md", "/v/Idea.md");
      expect(resolveNote(i, "Progetti/Idea", null)).toBe("/v/Lavoro/Progetti/Idea.md");
      expect(resolveNote(i, "Idea", null)).toBe("/v/Idea.md");
    });

    it("tra due note con lo stesso finale vale la regola dei nomi omonimi", () => {
      const i = withVault("/v/a/x/Nota.md", "/v/b/x/Nota.md");
      expect(resolveNote(i, "x/Nota", "/v/b/x/Indice.md")).toBe("/v/b/x/Nota.md");
      expect(resolveNote(i, "x/Nota", null)).toBe("/v/a/x/Nota.md");
    });

    it("una cartella sbagliata o fuori dal vault non trova nulla", () => {
      const i = withVault("/v/Progetti/Idea.md");
      expect(resolveNote(i, "Altro/Idea", null)).toBeUndefined();
      expect(resolveNote(i, "v/Progetti/Idea", null)).toBeUndefined();
      expect(resolveNote(i, "/Idea", null)).toBeUndefined();
    });
  });

  it("nomi con emoji e spazi", () => {
    const i = index("/v/Diario 🦊.md");
    expect(resolveNote(i, "diario 🦊", null)).toBe("/v/Diario 🦊.md");
  });
});

// The backend's `link_target` orders the same way: a rename rewrites the links that open the note.
it("a pari profondità ordina come il backend, non secondo la lingua", () => {
  const i = index("/v/Èta/Nota.md", "/v/zeta/Nota.md");
  expect(resolveNote(i, "Nota", null)).toBe("/v/zeta/Nota.md");
});
