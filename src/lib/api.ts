// Thin typed wrappers around the Rust commands defined in src-tauri.
import { invoke } from "@tauri-apps/api/core";

export interface FileNode {
  name: string;
  path: string;
  is_dir: boolean;
  children: FileNode[];
}

export interface SearchHit {
  path: string;
  name: string;
  line: number;
  text: string;
}

export const dirExists = (path: string) => invoke<boolean>("dir_exists", { path });
/** Make this the vault whose images vault:// serves and whose PDFs can be shown. */
export const allowVaultAssets = (root: string) =>
  invoke<void>("allow_vault_assets", { root });

// ---- Git (calls the system binary; credentials stay with git itself) ----
export interface GitAvailability {
  available: boolean;
  version: string;
  path: string;
}
export interface GitFile {
  path: string;
  staged: string;
  unstaged: string;
  untracked: boolean;
  original: string | null;
}
export interface GitBranch {
  name: string;
  ahead: number;
  behind: number;
  upstream: string | null;
}
export interface GitCommit {
  hash: string;
  author: string;
  date: string;
  message: string;
}

export const gitAvailable = () => invoke<GitAvailability>("git_available");
export const gitIsRepo = (root: string) => invoke<boolean>("git_is_repo", { root });
/** Whether the user lets git run in this folder: a repository can name commands that git runs. */
export const gitTrusted = (root: string) => invoke<boolean>("git_trusted", { root });
export const gitTrust = (paths: string[]) => invoke<void>("git_trust", { paths });
export const gitStatus = (root: string) => invoke<GitFile[]>("git_status", { root });
export const gitBranch = (root: string) => invoke<GitBranch>("git_branch", { root });
export const gitStage = (root: string, paths: string[]) =>
  invoke<void>("git_stage", { root, paths });
export const gitUnstage = (root: string, paths: string[]) =>
  invoke<void>("git_unstage", { root, paths });
export const gitCommit = (root: string, message: string) =>
  invoke<string>("git_commit", { root, message });
export const gitPull = (root: string) => invoke<string>("git_pull", { root });
export const gitPush = (root: string) => invoke<string>("git_push", { root });
export const gitLog = (root: string, limit = 30) =>
  invoke<GitCommit[]>("git_log", { root, limit });
export interface GraphCommit {
  hash: string;
  parents: string[];
  refs: string[];
  author: string;
  date: string;
  message: string;
}
export interface ChangedFile {
  status: string;
  path: string;
  from: string | null;
}
export const gitCommitFiles = (root: string, hash: string, parent: string | null) =>
  invoke<ChangedFile[]>("git_commit_files", { root, hash, parent });
export const gitGraph = (root: string, limit = 300, branch: string | null = null) =>
  invoke<GraphCommit[]>("git_graph", { root, limit, branch });
export const gitCommitDiff = (root: string, hash: string, parent: string | null, path: string, from: string | null) =>
  invoke<string>("git_commit_diff", { root, hash, parent, path, from });
export const gitBranches = (root: string) => invoke<string[]>("git_branches", { root });
export const gitDiff = (root: string, path: string, staged: boolean) =>
  invoke<string>("git_diff", { root, path, staged });
export const gitInit = (root: string) => invoke<string>("git_init", { root });
export const gitSetRemote = (root: string, url: string) =>
  invoke<void>("git_set_remote", { root, url });
export const scanVault = (root: string) =>
  invoke<{ tree: FileNode[]; notes: [string, string][]; encrypted: string[] }>("scan_vault", { root });
/** `root` serve al backend per rifiutare percorsi fuori dal vault. */
// A leading BOM (some Windows editors write one) would hide the frontmatter,
// which every parser looks for on line 1. Saving then drops it: UTF-8 needs none.
export const readFile = (root: string, path: string) =>
  invoke<string>("read_file", { root, path }).then((t) => t.replace(/^\uFEFF/, ""));
/** With `expected`, Rust replaces the note only if it holds one of those texts. */
export const writeFile = (root: string, path: string, content: string, expected?: string[]) =>
  invoke<void>("write_file", { root, path, content, expected });
/** Writes an exported note anywhere the user chose; Rust accepts only `.html`/`.htm`. */
export const exportHtml = (dest: string, html: string) =>
  invoke<void>("export_html", { dest, html });
export const createFile = (root: string, path: string) =>
  invoke<void>("create_file", { root, path });
export const createFolder = (root: string, path: string) =>
  invoke<void>("create_folder", { root, path });
export interface RenameResult {
  path: string;
  /** Notes whose link rewrite was attempted but failed. */
  unresolved_links: string[];
  /** Encrypted notes skipped entirely because the vault was locked — they
   * may still reference the old name and were never checked. */
  skipped_locked_notes: number;
}
export const renamePath = (root: string, from: string, to: string) =>
  invoke<RenameResult>("rename_path", { root, from, to });
export const renameNote = (root: string, from: string, newName: string) =>
  invoke<RenameResult>("rename_note", { root, from, newName });
export const renameFile = (root: string, from: string, newName: string) =>
  invoke<RenameResult>("rename_file", { root, from, newName });
export const movePath = (root: string, from: string, toDir: string) =>
  invoke<string>("move_path", { root, from, toDir });

export interface TrashEntry {
  name: string;
  is_dir: boolean;
}
export const listTrash = (root: string) => invoke<TrashEntry[]>("list_trash", { root });
export const restoreTrash = (root: string, name: string) =>
  invoke<void>("restore_trash", { root, name });
export const deleteTrashItem = (root: string, name: string) =>
  invoke<void>("delete_trash_item", { root, name });
export const emptyTrash = (root: string) => invoke<void>("empty_trash", { root });
export const graphLinks = (root: string) =>
  invoke<[string, string][]>("graph_links", { root });
export const backlinkPaths = (root: string, name: string, exclude: string) =>
  invoke<string[]>("backlinks", { root, name, exclude });
export interface Project {
  path: string;
  name: string;
  status: string | null;
}
export const projects = (root: string) => invoke<Project[]>("projects", { root });
export interface Deadline {
  path: string;
  name: string;
  /** AAAA-MM-GG */
  date: string;
}
export interface LifeData {
  /** Property → value → number of notes. */
  counts: Record<string, Record<string, number>>;
  /** Property → notes with at least one value for it. */
  notes: Record<string, number>;
  deadlines: Deadline[];
}
export const lifeData = (root: string, props: string[], days: number) =>
  invoke<LifeData>("life_data", { root, props, days });
/** Repository key → path of the note whose frontmatter `repo:` points to it. */
export const repoNotes = (root: string) => invoke<Record<string, string>>("repo_notes", { root });
export interface CodeNote {
  path: string;
  name: string;
  tagged: boolean;
  code: boolean;
}
export const codeNotes = (root: string) => invoke<CodeNote[]>("code_notes", { root });
export const openTasks = (root: string) => invoke<SearchHit[]>("open_tasks", { root });
export const unlinkedMentions = (root: string, name: string, exclude: string) =>
  invoke<SearchHit[]>("unlinked_mentions", { root, name, exclude });
export const deletePath = (root: string, path: string) =>
  invoke<void>("delete_path", { root, path });
export const watchVault = (path: string) => invoke<void>("watch_vault", { path });
/** Ends the app, once the open notes are saved (see `quit-requested`). */
export const quitApp = () => invoke<void>("quit");
export const holdQuit = () => invoke<void>("hold_quit");
export const searchVault = (root: string, query: string) =>
  invoke<SearchHit[]>("search_vault", { root, query });
export const listMarkdownFiles = (root: string) =>
  invoke<[string, string][]>("list_markdown_files", { root });
/** I percorsi delle note cifrate: una chiamata per tutto l'albero, non una per riga. */
export const collectTags = (root: string) =>
  invoke<[string, number][]>("collect_tags", { root });
// ---- Database (file .base): righe, colonne tipizzate, viste, modifica delle celle ----
export type BaseColumnType =
  | "text"
  | "number"
  | "date"
  | "checkbox"
  | "select"
  | "status"
  | "multi_select"
  | "relation";
/** Un'opzione di select, multi-select o status. */
export interface BaseOption {
  name: string;
  /** Colore di Notion (`gray`, `blue`, ...); assente = scelto in automatico. */
  color: string | null;
  /** Solo status: `todo`, `in_progress` o `complete`. */
  group: string | null;
}
export interface BaseColumn {
  /** `file.name`, `file.folder`, oppure il nome della proprietà. */
  key: string;
  label: string;
  type: BaseColumnType;
  options: BaseOption[];
  /** Tipo dichiarato nel `.base`: solo allora la cella si modifica. */
  declared: boolean;
}
export interface BaseRow {
  path: string;
  name: string;
  folder: string;
  values: Record<string, unknown>;
}
interface BaseViewInfo {
  name: string;
  /** `table`, `board`; altri tipi (cards, list, map) si leggono come tabella. */
  type: string;
}
export interface BaseResult {
  name: string;
  views: BaseViewInfo[];
  view: number;
  viewType: string;
  columns: BaseColumn[];
  rows: BaseRow[];
  sort: { key: string; desc: boolean } | null;
  /** Cartella (relativa al vault) dove nasce una riga nuova, se il `.base` la dichiara. */
  new_folder: string | null;
  /** Board: proprietà delle colonne e delle corsie. */
  groupBy: string | null;
  subGroupBy: string | null;
  /** Le proprietà select e status dichiarate: quelle che si possono raggruppare. */
  groupable: { key: string; label: string }[];
  /** Qualcosa nella vista non si può mostrare. */
  notice: string | null;
}
export const listBases = (root: string) => invoke<string[]>("list_bases", { root });
/** Senza `basePath`: tutte le note, con le proprietà che hanno. */
export const queryBase = (root: string, basePath: string | null, view = 0) =>
  invoke<BaseResult>("query_base", { root, basePath, view });
/** `null` o testo vuoto tolgono la proprietà dal frontmatter. */
export const setProperty = (root: string, path: string, key: string, value: unknown) =>
  invoke<void>("set_property", { root, path, key, value });
export const saveBaseSort = (
  root: string,
  basePath: string,
  view: number,
  key: string | null,
  desc: boolean
) => invoke<void>("save_base_sort", { root, basePath, view, key, desc });
/** Aggiunge una vista in coda al `.base` e ne restituisce l'indice. */
export const addBaseView = (root: string, basePath: string, name: string, kind: "table" | "board") =>
  invoke<number>("add_base_view", { root, basePath, name, kind });
/** Colonne e corsie di una board (`null` toglie). */
export const saveBaseGroup = (
  root: string,
  basePath: string,
  view: number,
  group: string | null,
  sub: string | null
) => invoke<void>("save_base_group", { root, basePath, view, group, sub });
/** Aggiunge un'opzione a una proprietà select, multi-select o status. */
export const addBaseOption = (root: string, basePath: string, key: string, name: string) =>
  invoke<void>("add_base_option", { root, basePath, key, name });
export const savePastedImage = (
  root: string,
  dir: string,
  ext: string,
  dataBase64: string
) => invoke<string>("save_pasted_image", { root, dir, ext, dataBase64 });

// ---- Cifratura (opzionale, nota per nota) ----
// La chiave vive solo in memoria nel backend: qui passano password e percorsi,
// mai chiavi. read_file/write_file cifrano e decifrano da soli, quindi il resto
// dell'app non ha bisogno di sapere che una nota è cifrata.
export interface CryptoStatus {
  has_keyfile: boolean;
  unlocked: boolean;
  /** Quante master key contiene il vault: >1 dopo una rotazione. */
  key_count: number;
}
export const cryptoStatus = (root: string) =>
  invoke<CryptoStatus>("crypto_status", { root });
/** Attiva la cifratura sul vault: crea il keyfile e sblocca. Non cifra nessuna nota. */
export const cryptoInit = (root: string, password: string) =>
  invoke<void>("crypto_init", { root, password });
/** `false` = password errata. Nessun altro dettaglio, di proposito. */
export const cryptoUnlock = (root: string, password: string) =>
  invoke<boolean>("crypto_unlock", { root, password });
export const cryptoLock = () => invoke<void>("crypto_lock");
export const cryptoChangePassword = (
  root: string,
  oldPassword: string,
  newPassword: string
) => invoke<void>("crypto_change_password", { root, oldPassword, newPassword });
/** Aggiunge una chiave e la rende attiva. Le note esistenti non si toccano. */
export const cryptoRotateKey = (root: string, password: string) =>
  invoke<void>("crypto_rotate_key", { root, password });
/** Copia il keyfile altrove: è un punto singolo di rottura, va avuto in doppio. */
export const cryptoExportKeyfile = (root: string, dest: string) =>
  invoke<void>("crypto_export_keyfile", { root, dest });
/** Quante note in chiaro e quante cifrate ci sono sotto una cartella. */
export const cryptoCountNotes = (root: string, dir: string) =>
  invoke<[number, number]>("crypto_count_notes", { root, dir });
/** Cifra tutte le note in chiaro della cartella; ritorna quante ne ha fatte. */
export const cryptoEncryptFolder = (root: string, dir: string) =>
  invoke<number>("crypto_encrypt_folder", { root, dir });
export const cryptoDecryptFolder = (root: string, dir: string) =>
  invoke<number>("crypto_decrypt_folder", { root, dir });
/**
 * Recupera i blocchi leggibili di una nota danneggiata, con i buchi marcati.
 * Va offerto solo dopo che l'apertura normale è fallita: una nota monca non
 * deve mai comparire al posto di quella intera senza che l'utente lo sappia.
 */
export const cryptoRecoverNote = (root: string, path: string) =>
  invoke<string>("crypto_recover_note", { root, path });
export const cryptoNoteEncrypted = (path: string) =>
  invoke<boolean>("crypto_note_encrypted", { path });
export const cryptoEncryptNote = (root: string, path: string) =>
  invoke<void>("crypto_encrypt_note", { root, path });
export const cryptoDecryptNote = (root: string, path: string) =>
  invoke<void>("crypto_decrypt_note", { root, path });

// Terminal
export const terminalCreate = (id: string, cols: number, rows: number, cwd?: string) =>
  invoke<void>("terminal_create", { id, cols, rows, cwd });
export const terminalWrite = (id: string, data: string) =>
  invoke<void>("terminal_write", { id, data });
export const terminalResize = (id: string, cols: number, rows: number) =>
  invoke<void>("terminal_resize", { id, cols, rows });
export const terminalClose = (id: string) => invoke<void>("terminal_close", { id });

// ---- Local AI (bundled llama-server on 127.0.0.1, started on demand from Rust) ----
export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  /** Assistant turn that asked for tools: the calls in OpenAI form. */
  tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[];
  /** Tool turn: the call it answers. */
  tool_call_id?: string;
}
/** A tool call the model asked for; `arguments` is unchecked JSON text. */
export interface ToolCall {
  id: string;
  name: string;
  arguments: string;
}
export interface AiStatus {
  running: boolean;
  model: string | null;
}
export interface AiModel {
  id: string;
  size: number;
  downloaded: boolean;
}
export const aiStatus = () => invoke<AiStatus>("ai_status");
export const aiChat = (
  id: string,
  modelId: string,
  messages: ChatMessage[],
  idleMinutes: number,
  tools?: unknown[]
) => invoke<void>("ai_chat", { id, modelId, messages, idleMinutes, tools: tools ?? null });
export const aiCancel = (id: string) => invoke<void>("ai_cancel", { id });
export const aiUnload = () => invoke<void>("ai_unload");
export const aiModels = () => invoke<AiModel[]>("ai_models");
export const aiDownload = (id: string) => invoke<void>("ai_download", { id });
export const aiDownloadCancel = (id: string) => invoke<void>("ai_download_cancel", { id });

// ---- Repositories (GitHub/GitLab through gh and glab; local clones) ----
export interface RemoteRepo {
  provider: "github" | "gitlab";
  id: string;
  name: string;
  full_name: string;
  owner: string;
  url_web: string;
  url_clone: string;
  /** Pairs it with a local clone (`LocalRepo.key`). */
  key: string;
  description: string | null;
  language: string | null;
  private: boolean;
  archived: boolean;
  fork: boolean;
  updated_at: string;
}
export interface ProviderRepos {
  provider: "github" | "gitlab";
  repos: RemoteRepo[];
  error: string | null;
}
export interface LocalRepo {
  path: string;
  key: string | null;
}
export const remoteRepos = () => invoke<ProviderRepos[]>("remote_repos");
export const localRepos = (extra: string[]) => invoke<LocalRepo[]>("local_repos", { extra });
export interface RepoState {
  path: string;
  branch: GitBranch | null;
  changed: number;
  error: string | null;
  /** The user has not let git run in this folder yet. */
  untrusted?: boolean;
}
export const repoStates = (paths: string[]) => invoke<RepoState[]>("repo_states", { paths });
export const repoFetch = (path: string) => invoke<RepoState>("repo_fetch", { path });
export const repoPull = (path: string) => invoke<RepoState>("repo_pull", { path });
/** Clones into `base/name` and returns the new folder. */
export const gitClone = (url: string, base: string, name: string) =>
  invoke<string>("git_clone", { url, base, name });

// ---- Link cards (Open Graph, fetched by Rust from the linked site only) ----
export interface Card {
  title: string;
  description: string;
  site: string;
  /** A `data:` URL, or null when the page has no usable image. */
  image: string | null;
  url: string;
}
/** Rejects with the generic «Anteprima non disponibile». */
export const embedCard = (url: string) => invoke<Card>("embed_card", { url });

// ---- GitHub Gists (the files come from api.github.com, fetched by Rust) ----
export interface GistFile {
  name: string;
  language: string | null;
  content: string;
  truncated: boolean;
  /** No content from GitHub: shown as a link, not as empty code. */
  binary: boolean;
}
/** Rejects with the generic «Anteprima non disponibile». */
export const embedGist = (id: string) => invoke<GistFile[]>("embed_gist", { id });

// ---- X posts (from X's oEmbed endpoint, read and reduced to plain text by Rust) ----
export interface Post {
  author: string;
  handle: string;
  text: string;
  date: string;
  url: string;
}
/** Rejects with the generic «Anteprima non disponibile». */
export const embedPost = (url: string) => invoke<Post>("embed_post", { url });

// ---- Remote PDFs (downloaded by Rust into the app cache, framed from there) ----
/** Absolute path of the cached copy; rejects with the generic «Anteprima non disponibile». */
export const embedPdf = (url: string) => invoke<string>("embed_pdf", { url });
/** Path of a checked copy of a vault PDF (inside the open vault, < 20 MB, starts with %PDF-). */
export const vaultPdf = (path: string) => invoke<string>("vault_pdf", { path });
