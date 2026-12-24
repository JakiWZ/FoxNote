// File-tree context menu actions: new note, new folder, rename, encrypt /
// decrypt (per-note or per-folder), delete. Estratto da App.tsx perché la
// funzione era di 115 righe e nascondeva il resto del componente.
import { useCallback, useState } from "react";
import {
  cryptoCountNotes,
  cryptoDecryptFolder,
  cryptoDecryptNote,
  cryptoEncryptFolder,
  cryptoEncryptNote,
  cryptoNoteEncrypted,
  deletePath,
  renameNote,
  renameFile,
  type RenameResult,
} from "../lib/api";

export interface MenuNode {
  name: string;
  path: string;
  is_dir: boolean;
}

export interface MenuState {
  node: MenuNode;
  x: number;
  y: number;
}

export interface MenuOpsDeps {
  vault: string | null;
  refreshTree: (root: string) => Promise<void>;
  notify: (msg: string) => void;
  askInput: (title: string, initial?: string) => Promise<string | null>;
  askConfirm: (title: string, message?: string, options?: { destructive?: boolean }) => Promise<boolean>;
  /** Writes the edited notes at or under `path`; how many stay unsaved. */
  saveUnder: (path: string) => Promise<number>;
  closeTab: (path: string) => void;
  /** False if the text could not be written. */
  saveTab: (path: string) => Promise<unknown>;
  /** An open tab holds text recovered from a damaged note, with holes. */
  isRecovered: (path: string) => boolean;
  /** Move or close the open tabs of a renamed or deleted note or folder (see useTabs). */
  followPath: (from: string, to: string | null) => void;
  openFile: (path: string) => void | Promise<void>;
  openToRight: (path: string) => void | Promise<void>;
  createFile: (path: string) => Promise<void>;
  createFolder: (path: string) => Promise<void>;
  toggleStar: (path: string) => void;
  renamePath: (root: string, from: string, to: string) => Promise<RenameResult>;
}

export function useMenuActions(deps: MenuOpsDeps) {
  const [menu, setMenu] = useState<MenuState | null>(null);
  const {
    vault, refreshTree, notify, askInput, askConfirm, closeTab, saveTab, isRecovered, saveUnder, followPath, openFile,
    openToRight, createFile, createFolder, toggleStar, renamePath,
  } = deps;

  const ensureExt = (name: string) =>
    `${name.trim().replace(/\.md$/i, "")}.md`;

  const runMenuAction = useCallback(async (action: string) => {
    // Bug fix: link rewrite failures during a rename used to be discarded
    // silently on the Rust side. Surface them so the user knows some links may
    // now point to the old, nonexistent name.
    const warnIfLinksUnresolved = (result: RenameResult) => {
      if (result.unresolved_links.length > 0) {
        notify(
          `Rinominato, ma ${result.unresolved_links.length} nota/e non è stato possibile aggiornare (link probabilmente rotti).`
        );
      } else if (result.skipped_locked_notes > 0) {
        notify(
          `Rinominato. ${result.skipped_locked_notes} nota/e cifrata/e è rimasta bloccata e non è stato possibile controllare se linkava questa nota: sblocca il vault e verifica.`
        );
      }
    };

    if (!menu || !vault) return;
    const node = menu.node;
    const dir = node.is_dir
      ? node.path
      : node.path.slice(0, node.path.lastIndexOf("/"));
    setMenu(null);
    // The vault folder itself is never renamed, encrypted, starred or deleted from here.
    if (node.path === vault && !action.startsWith("new-")) return;
    if (action === "star") {
      toggleStar(node.path);
      return;
    }
    if (action === "open-tab" || action === "open-right") {
      void (action === "open-tab" ? openFile : openToRight)(node.path);
      return;
    }
    try {
      if (action === "new-note") {
        const name = await askInput("Nome della nuova nota:");
        if (name) {
          const path = `${dir}/${ensureExt(name)}`;
          await createFile(path);
          await refreshTree(vault);
          openFile(path);
        }
      } else if (action === "new-folder") {
        const name = await askInput("Nome della cartella:");
        if (name) {
          await createFolder(`${dir}/${name.trim()}`);
          await refreshTree(vault);
        }
      } else if (action === "rename") {
        const cur = node.path.split("/").pop()!;
        // Links are rewritten on disk: unsaved text must get there first, or the
        // next autosave writes the old links back.
        if (node.is_dir) {
          const name = await askInput("Rinomina cartella:", cur);
          if (name && name !== cur) {
            // `dir` is the folder itself here: the new name goes in its parent.
            const parent = node.path.slice(0, node.path.lastIndexOf("/"));
            await saveUnder(vault);
            const result = await renamePath(vault, node.path, `${parent}/${name.trim()}`);
            warnIfLinksUnresolved(result);
            followPath(node.path, result.path);
            await refreshTree(vault);
          }
        } else if (cur.endsWith(".md")) {
          const curStem = cur.replace(/\.md$/, "");
          const name = await askInput(
            "Rinomina nota (i link verranno aggiornati):",
            curStem
          );
          if (name && name !== curStem) {
            await saveUnder(vault);
            const result = await renameNote(vault, node.path, name.trim());
            followPath(node.path, result.path);
            await refreshTree(vault);
            openFile(result.path);
            warnIfLinksUnresolved(result);
          }
        } else {
          const name = await askInput(
            "Rinomina file (embed e path verranno aggiornati):",
            cur
          );
          if (name && name !== cur) {
            await saveUnder(vault);
            const result = await renameFile(vault, node.path, name.trim());
            followPath(node.path, result.path);
            await refreshTree(vault);
            warnIfLinksUnresolved(result);
          }
        }
      } else if (action === "crypt" && node.is_dir) {
        // Refreshed on failure too: some notes may have been converted already.
        try {
          const [chiare, cifrate] = await cryptoCountNotes(vault, node.path);
          if (chiare === 0 && cifrate === 0) {
            notify("Nessuna nota in questa cartella.");
          } else if (chiare > 0) {
            const ok = await askConfirm(
              `Cifrare ${chiare} note in "${node.name}"${
                cifrate > 0 ? ` (${cifrate} già cifrate restano com'è)` : ""
              }? Senza la password del vault non saranno più recuperabili, nemmeno da te.`
            );
            if (ok) {
              const n = await cryptoEncryptFolder(vault, node.path);
              notify(`${n} note cifrate.`);
            }
          } else {
            const ok = await askConfirm(
              `Togliere la cifratura da ${cifrate} note in "${node.name}"? Torneranno leggibili sul disco.`
            );
            if (ok) {
              const n = await cryptoDecryptFolder(vault, node.path);
              notify(`${n} note riportate in chiaro.`);
            }
          }
        } finally {
          await refreshTree(vault);
        }
      } else if (action === "crypt") {
        if (isRecovered(node.path)) {
          notify("La nota recuperata ha dei vuoti: salvala o chiudila prima di cifrarla o decifrarla.");
          return;
        }
        const already = await cryptoNoteEncrypted(node.path);
        const ok = await askConfirm(
          already
            ? `Togliere la cifratura da "${node.name}"? Il contenuto tornerà leggibile sul disco.`
            : `Cifrare "${node.name}"? Senza la password del vault non sarà più recuperabile, nemmeno da te.`
        );
        if (ok) {
          // The backend converts the text on disk: unsaved edits must get there first.
          if ((await saveTab(node.path)) === false) return;
          await (already ? cryptoDecryptNote : cryptoEncryptNote)(vault, node.path);
          closeTab(node.path);
          await refreshTree(vault);
        }
      } else if (action === "delete") {
        if (await askConfirm(`Spostare "${node.name}" nel cestino (.trash)?`)) {
          // The trashed copy must hold what was typed, not the last autosave.
          if ((await saveUnder(node.path)) > 0 && !(await askConfirm(
            "Spostare comunque?",
            "Alcune modifiche non si salvano: nel cestino andrebbe la versione precedente.",
            { destructive: true }
          ))) return;
          await deletePath(vault, node.path);
          followPath(node.path, null);
          await refreshTree(vault);
        }
      }
    } catch (e) {
      notify(String(e));
    }
  }, [menu, vault, refreshTree, notify, askInput, askConfirm, closeTab, saveTab, isRecovered, saveUnder, followPath, openFile, openToRight, createFile, createFolder, toggleStar, renamePath]);

  return { menu, setMenu, runMenuAction };
}
