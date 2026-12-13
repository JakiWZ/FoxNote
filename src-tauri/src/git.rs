// Git integration, done the way obsidian-git does it on desktop: by calling the
// system `git` binary rather than bundling a JS reimplementation. That keeps the
// app small and inherits the user's existing SSH keys, credential helper and
// GPG signing — the app never handles credentials itself.
use std::path::PathBuf;
use std::process::Command;
use std::sync::Mutex;

use serde::Serialize;

use crate::crypto::lock_or_recover;

/// A GUI app launched from the Dock does NOT inherit the shell's PATH, so a bare
/// `Command::new("git")` can miss a Homebrew-only install. Look in the usual
/// places first, then fall back to whatever PATH we do have.
fn git_binary() -> Option<PathBuf> {
    tool_binary("git")
}

/// Sets up a program that is not ours: no console window flashing on Windows, and
/// none of the folders an AppImage adds to the environment for its own libraries.
pub(crate) fn external(cmd: &mut Command) -> &mut Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    for (key, value) in without_appimage() {
        match value {
            Some(v) => cmd.env(key, v),
            None => cmd.env_remove(key),
        };
    }
    cmd
}

/// The variables to change for a program started from inside an AppImage: with its
/// libraries, the system's git or shell may not start. None means remove it.
pub(crate) fn without_appimage() -> Vec<(String, Option<String>)> {
    match std::env::var("APPDIR") {
        Ok(dir) if cfg!(target_os = "linux") => strip_dir(
            std::env::vars_os()
                .filter_map(|(k, v)| Some((k.into_string().ok()?, v.into_string().ok()?))),
            &dir,
        ),
        _ => Vec::new(),
    }
}

/// Drops the `:`-separated parts inside `dir` from each variable that has any.
fn strip_dir(
    vars: impl Iterator<Item = (String, String)>,
    dir: &str,
) -> Vec<(String, Option<String>)> {
    let dir = std::path::Path::new(dir);
    if !dir.is_absolute() || dir.parent().is_none() {
        return Vec::new();
    }
    vars.filter_map(|(key, value)| {
        let kept: Vec<&str> = value
            .split(':')
            .filter(|part| !std::path::Path::new(part).starts_with(dir))
            .collect();
        let kept = kept.join(":");
        // An empty part would mean the current folder: a list left empty is removed.
        (kept != value).then(|| (key, Some(kept).filter(|k| !k.trim_matches(':').is_empty())))
    })
    .collect()
}

/// Finds a command-line tool (`git`, `gh`, `glab`) the same way for all of them.
pub(crate) fn tool_binary(name: &str) -> Option<PathBuf> {
    // On Windows these would be folders of the current drive that any user can create.
    let dirs: &[&str] = if cfg!(windows) {
        &[]
    } else {
        &[
            "/opt/homebrew/bin", // Apple Silicon Homebrew
            "/usr/local/bin",    // Intel Homebrew
            "/usr/bin",          // macOS / most Linux
            "/bin",
        ]
    };
    for dir in dirs {
        let p = PathBuf::from(dir).join(name);
        if p.is_file() {
            return Some(p);
        }
    }
    // Last resort: let the OS resolve it from whatever PATH exists.
    external(&mut Command::new(name))
        .arg("--version")
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|_| PathBuf::from(name))
}

/// One command that changes a repository at a time: they run off the main thread,
/// and two together fail on git's `index.lock` (an automatic commit during a click).
static WRITING: Mutex<()> = Mutex::new(());

/// Variables that point git at another repository (`git rev-parse --local-env-vars`).
/// Inherited from a parent git process (a hook, a terminal inside one), they made
/// commands act on that repository instead of the vault: from a pre-commit hook,
/// the tests wrote into FoxNote's own index and pushed to its remote.
const REPO_ENV: [&str; 15] = [
    "GIT_ALTERNATE_OBJECT_DIRECTORIES",
    "GIT_CONFIG",
    "GIT_CONFIG_PARAMETERS",
    "GIT_CONFIG_COUNT",
    "GIT_OBJECT_DIRECTORY",
    "GIT_DIR",
    "GIT_WORK_TREE",
    "GIT_IMPLICIT_WORK_TREE",
    "GIT_GRAFT_FILE",
    "GIT_INDEX_FILE",
    "GIT_NO_REPLACE_OBJECTS",
    "GIT_REPLACE_REF_BASE",
    "GIT_PREFIX",
    "GIT_SHALLOW_FILE",
    "GIT_COMMON_DIR",
];

/// A git command that only sees the repository it runs in.
pub(crate) fn command(bin: impl AsRef<std::ffi::OsStr>) -> Command {
    let mut cmd = Command::new(bin);
    for var in REPO_ENV {
        cmd.env_remove(var);
    }
    // A GUI app has no terminal to answer a login prompt: fail instead of hanging.
    cmd.env("GIT_TERMINAL_PROMPT", "0");
    // `status` refreshes the index when it can: the lock it takes would make a commit fail.
    cmd.env("GIT_OPTIONAL_LOCKS", "0");
    external(&mut cmd);
    cmd
}

pub(crate) fn not_found(tool: &str) -> String {
    let how = if cfg!(target_os = "macos") {
        format!(" (per esempio con `brew install {tool}`)")
    } else {
        String::new()
    };
    format!("{tool} non trovato. Installalo{how} e riapri FoxNote.")
}

/// Run a git subcommand inside `root`, returning stdout on success. Only in a
/// folder the user trusts: see `git_trust`.
pub(crate) fn run(root: &str, args: &[&str]) -> Result<String, String> {
    if !crate::git_trust::is_trusted(root) {
        return Err(crate::git_trust::UNTRUSTED.into());
    }
    run_unchecked(root, args)
}

/// `run` for the subcommands that start none of the repository's own commands:
/// `init`, and those that only read its config.
pub(crate) fn run_unchecked(root: &str, args: &[&str]) -> Result<String, String> {
    let bin = git_binary().ok_or_else(|| not_found("git"))?;
    let out = command(bin)
        .args(args)
        .current_dir(root)
        .output()
        .map_err(|e| format!("Impossibile eseguire git: {e}"))?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).to_string())
    } else {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        Err(if err.is_empty() {
            format!("git {} è fallito", args.join(" "))
        } else {
            err
        })
    }
}

#[derive(Serialize)]
pub struct GitAvailability {
    pub available: bool,
    pub version: String,
    pub path: String,
}

#[tauri::command(async)]
pub fn git_available() -> GitAvailability {
    match git_binary() {
        Some(bin) => {
            let version = external(&mut Command::new(&bin))
                .arg("--version")
                .output()
                .ok()
                .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
                .unwrap_or_default();
            GitAvailability {
                available: true,
                version,
                path: bin.to_string_lossy().to_string(),
            }
        }
        None => GitAvailability {
            available: false,
            version: String::new(),
            path: String::new(),
        },
    }
}

#[tauri::command(async)]
pub fn git_is_repo(root: String) -> bool {
    run_unchecked(&root, &["rev-parse", "--is-inside-work-tree"])
        .map(|s| s.trim() == "true")
        .unwrap_or(false)
}

#[derive(Serialize)]
pub struct GitFile {
    pub path: String,
    /// Index (staged) status letter from porcelain v1; ' ' when unstaged only.
    pub staged: String,
    /// Work-tree status letter; ' ' when fully staged.
    pub unstaged: String,
    /// Untracked files are reported as "??" by porcelain.
    pub untracked: bool,
    /// Set for renames, where porcelain also reports the original path.
    pub original: Option<String>,
}

/// Parse `git status --porcelain=v1 -z`.
///
/// The NUL-separated form is used deliberately: with the default format git
/// quotes and escapes paths containing spaces or non-ASCII characters, which is
/// exactly the case here (the user's vault is "cartella senza nome 3").
/// Records are `XY <path>\0`, and a rename adds a second `\0<original>` field.
pub fn parse_status(raw: &str) -> Vec<GitFile> {
    let mut files = Vec::new();
    let mut parts = raw.split('\0');
    while let Some(entry) = parts.next() {
        if entry.len() < 3 {
            continue;
        }
        let bytes: Vec<char> = entry.chars().collect();
        let staged = bytes[0];
        let unstaged = bytes[1];
        let path: String = entry.chars().skip(3).collect();
        if path.is_empty() {
            continue;
        }
        // Renames/copies carry the original path in the following record.
        let original = if staged == 'R' || staged == 'C' {
            parts.next().map(|s| s.to_string())
        } else {
            None
        };
        files.push(GitFile {
            path,
            staged: staged.to_string(),
            unstaged: unstaged.to_string(),
            untracked: staged == '?' && unstaged == '?',
            original,
        });
    }
    files
}

/// A path as git prints it (from the top of the repository), to give back to git
/// from a vault in a subfolder. `literal`: the `[1]` of a name is not a pattern.
fn from_top(path: &str) -> String {
    format!(":(top,literal){path}")
}

/// The vault's own changes: in a bigger repository the rest is not ours to commit.
#[tauri::command(async)]
pub fn git_status(root: String) -> Result<Vec<GitFile>, String> {
    let raw = run(&root, &["status", "--porcelain=v1", "-z", "--", "."])?;
    Ok(parse_status(&raw))
}

#[derive(Serialize)]
pub struct GitBranch {
    pub name: String,
    pub ahead: u32,
    pub behind: u32,
    pub upstream: Option<String>,
}

#[tauri::command(async)]
pub fn git_branch(root: String) -> Result<GitBranch, String> {
    // Before the first commit HEAD names a branch that does not exist yet.
    let mut name = run(&root, &["rev-parse", "--abbrev-ref", "HEAD"])
        .or_else(|_| run(&root, &["symbolic-ref", "--short", "HEAD"]))?
        .trim()
        .to_string();
    // `--abbrev-ref HEAD` returns the literal string "HEAD" for a detached
    // HEAD (e.g. mid-rebase, or a checked-out tag/commit), which read like a
    // real branch name in the UI. Show the short commit instead (bug fix).
    if name == "HEAD" {
        if let Ok(short) = run(&root, &["rev-parse", "--short", "HEAD"]) {
            name = format!("HEAD scollegato @ {}", short.trim());
        }
    }
    // No upstream yet (fresh repo or unpublished branch) is normal, not an error.
    let upstream = run(&root, &["rev-parse", "--abbrev-ref", "@{upstream}"])
        .ok()
        .map(|s| s.trim().to_string());
    let (mut ahead, mut behind) = (0, 0);
    if upstream.is_some() {
        if let Ok(counts) = run(
            &root,
            &["rev-list", "--left-right", "--count", "@{upstream}...HEAD"],
        ) {
            let mut it = counts.split_whitespace();
            behind = it.next().and_then(|s| s.parse().ok()).unwrap_or(0);
            ahead = it.next().and_then(|s| s.parse().ok()).unwrap_or(0);
        }
    }
    Ok(GitBranch {
        name,
        ahead,
        behind,
        upstream,
    })
}

#[tauri::command(async)]
pub fn git_stage(root: String, paths: Vec<String>) -> Result<(), String> {
    let _turn = lock_or_recover(&WRITING);
    if paths.is_empty() {
        return Ok(());
    }
    let paths: Vec<String> = paths.iter().map(|p| from_top(p)).collect();
    let mut args = vec!["add", "--"];
    args.extend(paths.iter().map(|s| s.as_str()));
    run(&root, &args).map(|_| ())
}

#[tauri::command(async)]
pub fn git_unstage(root: String, paths: Vec<String>) -> Result<(), String> {
    let _turn = lock_or_recover(&WRITING);
    if paths.is_empty() {
        return Ok(());
    }
    // Not `restore --staged`: it fails before the first commit.
    let paths: Vec<String> = paths.iter().map(|p| from_top(p)).collect();
    let mut args = vec!["reset", "--quiet", "--"];
    args.extend(paths.iter().map(|s| s.as_str()));
    run(&root, &args).map(|_| ())
}

#[tauri::command(async)]
pub fn git_commit(root: String, message: String) -> Result<String, String> {
    let _turn = lock_or_recover(&WRITING);
    if message.trim().is_empty() {
        return Err("Il messaggio di commit non può essere vuoto.".into());
    }
    run(&root, &["commit", "-m", &message])
}

#[tauri::command(async)]
pub fn git_pull(root: String) -> Result<String, String> {
    let _turn = lock_or_recover(&WRITING);
    run(&root, &["pull", "--rebase=false"])
}

#[tauri::command(async)]
pub fn git_push(root: String) -> Result<String, String> {
    let _turn = lock_or_recover(&WRITING);
    // Never force-push: that can destroy history on the remote.
    let has_upstream = run(&root, &["rev-parse", "--abbrev-ref", "@{upstream}"]).is_ok();
    let has_origin = run(&root, &["remote", "get-url", "--", "origin"]).is_ok();
    if !has_upstream && has_origin {
        return run(&root, &["push", "--set-upstream", "origin", "HEAD"]);
    }
    run(&root, &["push"])
}

#[derive(Serialize)]
pub struct GitCommit {
    pub hash: String,
    pub author: String,
    pub date: String,
    pub message: String,
}

/// Parse the output of `git log` with our custom record/field separators.
/// Using unit separators avoids breaking on commit messages that contain
/// newlines, pipes or any other character a naive split would trip over.
pub fn parse_log(raw: &str) -> Vec<GitCommit> {
    raw.split('\u{1e}')
        .filter(|r| !r.trim().is_empty())
        .filter_map(|record| {
            let f: Vec<&str> = record.trim_start_matches('\n').split('\u{1f}').collect();
            if f.len() < 4 {
                return None;
            }
            Some(GitCommit {
                hash: f[0].to_string(),
                author: f[1].to_string(),
                date: f[2].to_string(),
                message: f[3].to_string(),
            })
        })
        .collect()
}

#[tauri::command(async)]
pub fn git_log(root: String, limit: u32) -> Result<Vec<GitCommit>, String> {
    if run(&root, &["rev-parse", "--verify", "HEAD"]).is_err() {
        return Ok(Vec::new()); // no commits yet
    }
    let fmt = "--pretty=format:%h\u{1f}%an\u{1f}%ar\u{1f}%s\u{1e}";
    let n = format!("-{limit}");
    let raw = run(&root, &["log", &n, fmt])?;
    Ok(parse_log(&raw))
}

#[derive(Serialize, Debug, PartialEq)]
pub struct GraphCommit {
    pub hash: String,
    pub parents: Vec<String>,
    /// Branch and tag names pointing here (`HEAD -> main` becomes `main`).
    pub refs: Vec<String>,
    pub author: String,
    pub date: String,
    pub message: String,
}

pub(crate) fn parse_graph(raw: &str) -> Vec<GraphCommit> {
    raw.split('\u{1e}')
        .filter_map(|record| {
            let f: Vec<&str> = record.trim_start_matches('\n').split('\u{1f}').collect();
            let [hash, parents, refs, author, date, message] = f[..] else {
                return None;
            };
            Some(GraphCommit {
                hash: hash.to_string(),
                parents: parents.split_whitespace().map(str::to_string).collect(),
                refs: refs
                    .split(", ")
                    .map(|r| r.trim_start_matches("HEAD -> "))
                    .filter(|r| !r.is_empty() && *r != "HEAD")
                    .map(str::to_string)
                    .collect(),
                author: author.to_string(),
                date: date.to_string(),
                message: message.to_string(),
            })
        })
        .collect()
}

/// Commits of every branch, or of one, children before parents, as `git log --graph` orders them.
#[tauri::command(async)]
pub fn git_graph(
    root: String,
    limit: u32,
    branch: Option<String>,
) -> Result<Vec<GraphCommit>, String> {
    let n = format!("-{limit}");
    let fmt = "--pretty=format:%h\u{1f}%p\u{1f}%D\u{1f}%an\u{1f}%as\u{1f}%s\u{1e}";
    let mut args = vec!["log", "--topo-order", &n, fmt];
    match branch.as_deref() {
        // `--end-of-options`: a branch name is never read as an option.
        Some(b) => args.extend(["--end-of-options", b]),
        None => args.extend(["--all", "--exclude=refs/stash"]),
    }
    Ok(parse_graph(&run(&root, &args)?))
}

/// Local and remote branches, without the `origin/HEAD` alias.
pub(crate) fn parse_branches(raw: &str) -> Vec<String> {
    raw.lines()
        .filter_map(|l| l.split_once('\u{1f}'))
        .filter(|(full, _)| !full.ends_with("/HEAD"))
        .map(|(_, short)| short.to_string())
        .collect()
}

#[tauri::command(async)]
pub fn git_branches(root: String) -> Result<Vec<String>, String> {
    let raw = run(
        &root,
        &[
            "for-each-ref",
            "--format=%(refname)\u{1f}%(refname:short)",
            "refs/heads",
            "refs/remotes",
        ],
    )?;
    Ok(parse_branches(&raw))
}

#[derive(Serialize, Debug, PartialEq)]
pub struct ChangedFile {
    /// `A`, `M`, `D`, `R` (renamed) or `C` (copied), as git prints it without the score.
    pub status: String,
    pub path: String,
    /// Old path of a rename or copy.
    pub from: Option<String>,
}

/// `git diff --name-status -z` output: `M\0path\0`, and `R100\0old\0new\0` for renames.
pub(crate) fn parse_name_status(raw: &str) -> Vec<ChangedFile> {
    let mut parts = raw.split('\0').filter(|p| !p.is_empty());
    let mut out = Vec::new();
    while let Some(code) = parts.next() {
        let status: String = code.chars().take(1).collect();
        let Some(first) = parts.next() else { break };
        if status == "R" || status == "C" {
            let Some(to) = parts.next() else { break };
            out.push(ChangedFile {
                status,
                path: to.into(),
                from: Some(first.into()),
            });
        } else {
            out.push(ChangedFile {
                status,
                path: first.into(),
                from: None,
            });
        }
    }
    out
}

fn is_hash(s: &str) -> bool {
    (4..=64).contains(&s.len()) && s.chars().all(|c| c.is_ascii_hexdigit())
}

/// Files a commit changed against its first parent, like IntelliJ's log; a root commit against nothing.
#[tauri::command(async)]
pub fn git_commit_files(
    root: String,
    hash: String,
    parent: Option<String>,
) -> Result<Vec<ChangedFile>, String> {
    // Only hex hashes reach git: nothing that could be read as an option.
    if !is_hash(&hash) || parent.as_deref().is_some_and(|p| !is_hash(p)) {
        return Err("Commit non valido".into());
    }
    let raw = match &parent {
        Some(p) => run(&root, &["diff", "--name-status", "-M", "-z", p, &hash])?,
        None => run(
            &root,
            &[
                "diff-tree",
                "--root",
                "-r",
                "--no-commit-id",
                "--name-status",
                "-M",
                "-z",
                &hash,
            ],
        )?,
    };
    Ok(parse_name_status(&raw))
}

/// Diff of one file in a commit; `from` is the old path of a rename.
#[tauri::command(async)]
pub fn git_commit_diff(
    root: String,
    hash: String,
    parent: Option<String>,
    path: String,
    from: Option<String>,
) -> Result<String, String> {
    if !is_hash(&hash) || parent.as_deref().is_some_and(|p| !is_hash(p)) {
        return Err("Commit non valido".into());
    }
    // Paths go after `--`, so git never reads them as options.
    let mut args = match &parent {
        Some(p) => vec!["diff", "-M", p.as_str(), hash.as_str(), "--"],
        None => vec!["show", "--format=", hash.as_str(), "--"],
    };
    let (old, path) = (from.map(|p| from_top(&p)), from_top(&path));
    if let Some(old) = &old {
        args.push(old);
    }
    args.push(&path);
    run(&root, &args)
}

#[tauri::command(async)]
pub fn git_diff(root: String, path: String, staged: bool) -> Result<String, String> {
    let mut args = vec!["diff"];
    if staged {
        args.push("--staged");
    }
    let path = from_top(&path);
    args.push("--");
    args.push(&path);
    run(&root, &args)
}

#[tauri::command(async)]
pub fn git_init(root: String) -> Result<String, String> {
    let _turn = lock_or_recover(&WRITING);
    // Trusted only if this `.git` is ours: one already here may hold anything.
    let ours = !std::path::Path::new(&root).join(".git").exists();
    let out = run_unchecked(&root, &["init"])?;
    if ours {
        crate::git_trust::add(&[root])?;
    }
    Ok(out)
}

#[tauri::command(async)]
pub fn git_set_remote(root: String, url: String) -> Result<(), String> {
    let _turn = lock_or_recover(&WRITING);
    if url.trim().is_empty() {
        return Err("L'URL del remote non può essere vuoto.".into());
    }
    // Replace an existing origin rather than failing on the second attempt.
    if run(&root, &["remote", "get-url", "--", "origin"]).is_ok() {
        run(&root, &["remote", "set-url", "--", "origin", &url]).map(|_| ())
    } else {
        run(&root, &["remote", "add", "--", "origin", &url]).map(|_| ())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(unix)]
    #[test]
    fn appimage_folders_leave_the_environment_of_other_programs() {
        let vars = [
            ("PATH", "/tmp/.mount_Fox/usr/bin:/usr/bin:/home/ada/bin"),
            ("LD_LIBRARY_PATH", "/tmp/.mount_Fox/usr/lib:"),
            ("GSETTINGS_SCHEMA_DIR", "/tmp/.mount_Fox/usr/share"),
            ("XDG_DATA_DIRS", "/usr/share:/tmp/.mount_Foxy/share"),
            ("HOME", "/home/ada 🦊"),
            ("EMPTY", ""),
        ]
        .map(|(k, v)| (k.to_string(), v.to_string()));
        let changed = strip_dir(vars.clone().into_iter(), "/tmp/.mount_Fox");
        assert_eq!(
            changed,
            [
                (
                    "PATH".to_string(),
                    Some("/usr/bin:/home/ada/bin".to_string())
                ),
                ("LD_LIBRARY_PATH".to_string(), None),
                ("GSETTINGS_SCHEMA_DIR".to_string(), None),
            ]
        );
        for odd in ["", "/", "relative"] {
            assert!(strip_dir(vars.clone().into_iter(), odd).is_empty());
        }
    }

    #[test]
    fn git_commands_drop_variables_that_point_at_another_repository() {
        let cmd = command("git");
        let envs: Vec<_> = cmd.get_envs().collect();
        for var in [
            "GIT_DIR",
            "GIT_INDEX_FILE",
            "GIT_WORK_TREE",
            "GIT_COMMON_DIR",
        ] {
            assert!(
                envs.contains(&(std::ffi::OsStr::new(var), None)),
                "{var} is inherited"
            );
        }
    }

    #[test]
    fn parses_changed_files_with_renames() {
        let raw = "M\0src/a b.rs\0R087\0old.rs\0new 🦊.rs\0A\0x\0D\0y\0";
        let f = parse_name_status(raw);
        assert_eq!(f.len(), 4);
        assert_eq!(
            f[0],
            ChangedFile {
                status: "M".into(),
                path: "src/a b.rs".into(),
                from: None
            }
        );
        assert_eq!(
            f[1],
            ChangedFile {
                status: "R".into(),
                path: "new 🦊.rs".into(),
                from: Some("old.rs".into())
            }
        );
        assert_eq!((f[2].status.as_str(), f[3].status.as_str()), ("A", "D"));
        assert!(parse_name_status("").is_empty());
        assert!(parse_name_status("R100\0only-old\0").is_empty());
    }

    #[test]
    fn lists_branches_without_the_remote_head() {
        let raw = "refs/heads/main\u{1f}main\nrefs/remotes/origin/HEAD\u{1f}origin\nrefs/remotes/origin/feat 🦊\u{1f}origin/feat 🦊\n";
        assert_eq!(parse_branches(raw), ["main", "origin/feat 🦊"]);
        assert!(parse_branches("").is_empty());
    }

    #[test]
    fn graph_of_one_branch_reads_a_dash_name_as_a_ref() {
        // A name like an option must fail as an unknown ref, never run as `--output=…`.
        let dir = std::env::temp_dir().join(format!("foxnote_graph_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let root = dir.to_string_lossy().to_string();
        run_unchecked(&root, &["init", "-q"]).unwrap();
        crate::git_trust::add(std::slice::from_ref(&root)).unwrap();
        let out = dir.join("leak.txt");
        let evil = format!("--output={}", out.display());
        assert!(git_graph(root.clone(), 10, Some(evil)).is_err());
        assert!(!out.exists());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn commit_diff_of_a_root_commit_and_a_rename() {
        let dir = std::env::temp_dir().join(format!("foxnote_cdiff_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let root = dir.to_string_lossy().to_string();
        let git = |a: &[&str]| run_unchecked(&root, a).unwrap();
        git(&["init", "-q"]);
        crate::git_trust::add(std::slice::from_ref(&root)).unwrap();
        std::fs::write(dir.join("a 🦊.txt"), "uno\ndue\ntre\nquattro\n").unwrap();
        git(&["add", "."]);
        git(&[
            "-c",
            "user.name=t",
            "-c",
            "user.email=t@t",
            "commit",
            "-qm",
            "first",
        ]);
        let first = git(&["rev-parse", "HEAD"]).trim().to_string();
        let d =
            git_commit_diff(root.clone(), first.clone(), None, "a 🦊.txt".into(), None).unwrap();
        assert!(d.contains("+uno"));
        git(&["mv", "a 🦊.txt", "b.txt"]);
        std::fs::write(dir.join("b.txt"), "uno\ndue\ntre\ncinque\n").unwrap();
        git(&["add", "."]);
        git(&[
            "-c",
            "user.name=t",
            "-c",
            "user.email=t@t",
            "commit",
            "-qm",
            "second",
        ]);
        let second = git(&["rev-parse", "HEAD"]).trim().to_string();
        let d = git_commit_diff(
            root.clone(),
            second,
            Some(first),
            "b.txt".into(),
            Some("a 🦊.txt".into()),
        )
        .unwrap();
        assert!(d.contains("-quattro") && d.contains("+cinque"), "{d}");
        assert!(git_commit_diff(root, "--output=x".into(), None, "b.txt".into(), None).is_err());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn refuses_anything_but_a_hash() {
        assert!(git_commit_files(".".into(), "--output=/tmp/x".into(), None).is_err());
        assert!(git_commit_files(".".into(), "abc1234".into(), Some("HEAD~1".into())).is_err());
        assert!(is_hash("2202522") && !is_hash("abc") && !is_hash("zzzzzzz"));
    }

    #[test]
    fn parses_graph_records_with_parents_and_refs() {
        let raw = "a1\u{1f}b2 c3\u{1f}HEAD -> main, origin/main, tag: v1\u{1f}Jaki 🦊\u{1f}2026-12-01\u{1f}Merge | feat\u{1e}\n\
                   c3\u{1f}\u{1f}\u{1f}Jaki\u{1f}2026-11-30\u{1f}\u{1e}\nbroken\u{1e}";
        let g = parse_graph(raw);
        assert_eq!(g.len(), 2);
        assert_eq!(g[0].parents, ["b2", "c3"]);
        assert_eq!(g[0].refs, ["main", "origin/main", "tag: v1"]);
        assert_eq!(g[0].message, "Merge | feat");
        assert!(g[1].parents.is_empty() && g[1].refs.is_empty() && g[1].message.is_empty());
        assert!(parse_graph("").is_empty());
        assert!(
            parse_graph("x\u{1f}\u{1f}HEAD\u{1f}a\u{1f}d\u{1f}m\u{1e}")[0]
                .refs
                .is_empty()
        );
    }

    #[test]
    fn parses_paths_containing_spaces() {
        // The real vault is "cartella senza nome 3": spaces must survive intact.
        let raw = " M cartella senza nome 3/nota.md\0?? nuova nota.md\0";
        let files = parse_status(raw);
        assert_eq!(files.len(), 2);
        assert_eq!(files[0].path, "cartella senza nome 3/nota.md");
        assert_eq!(files[0].unstaged, "M");
        assert!(!files[0].untracked);
        assert_eq!(files[1].path, "nuova nota.md");
        assert!(files[1].untracked);
    }

    #[test]
    fn separates_staged_from_unstaged() {
        let raw = "M  staged.md\0 M unstaged.md\0MM entrambi.md\0";
        let files = parse_status(raw);
        assert_eq!(files[0].staged, "M");
        assert_eq!(files[0].unstaged, " ");
        assert_eq!(files[1].staged, " ");
        assert_eq!(files[1].unstaged, "M");
        assert_eq!(files[2].staged, "M");
        assert_eq!(files[2].unstaged, "M");
    }

    #[test]
    fn keeps_the_original_path_of_a_rename() {
        let raw = "R  nuovo nome.md\0vecchio nome.md\0 M altro.md\0";
        let files = parse_status(raw);
        assert_eq!(files.len(), 2, "the rename's second field is not a file");
        assert_eq!(files[0].path, "nuovo nome.md");
        assert_eq!(files[0].original.as_deref(), Some("vecchio nome.md"));
        assert_eq!(files[1].path, "altro.md");
    }

    #[test]
    fn ignores_empty_status_output() {
        assert!(parse_status("").is_empty());
        assert!(parse_status("\0").is_empty());
    }

    #[test]
    fn parses_log_records() {
        let raw = "abc123\u{1f}Jaki\u{1f}2 ore fa\u{1f}Primo commit\u{1e}\
                   def456\u{1f}Jaki\u{1f}3 giorni fa\u{1f}Secondo commit\u{1e}";
        let commits = parse_log(raw);
        assert_eq!(commits.len(), 2);
        assert_eq!(commits[0].hash, "abc123");
        assert_eq!(commits[0].message, "Primo commit");
        assert_eq!(commits[1].date, "3 giorni fa");
    }

    #[test]
    fn survives_a_commit_message_with_odd_characters() {
        let raw = "abc\u{1f}Jaki\u{1f}ora\u{1f}fix: gestisce | pipe e \"virgolette\"\u{1e}";
        let commits = parse_log(raw);
        assert_eq!(commits[0].message, "fix: gestisce | pipe e \"virgolette\"");
    }

    /// A new repository whose `origin` is an empty bare one: no upstream yet.
    #[test]
    fn the_first_push_of_a_new_branch_sets_its_upstream() {
        let base = std::env::temp_dir().join(format!("foxnote_push_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let (repo, remote) = (base.join("note"), base.join("remote.git"));
        std::fs::create_dir_all(&repo).unwrap();
        let root = repo.to_string_lossy().into_owned();
        let remote = remote.to_string_lossy().into_owned();
        run_unchecked(&root, &["init", "--bare", &remote]).unwrap();
        git_init(root.clone()).unwrap();
        for args in [
            ["config", "user.name", "Ada"],
            ["config", "user.email", "ada@example.invalid"],
            ["config", "commit.gpgsign", "false"],
            ["config", "push.autoSetupRemote", "false"],
        ] {
            run_unchecked(&root, &args).unwrap();
        }
        git_set_remote(root.clone(), remote.clone()).unwrap();
        std::fs::write(repo.join("a.md"), "a").unwrap();
        run_unchecked(&root, &["add", "a.md"]).unwrap();
        git_commit(root.clone(), "uno".into()).unwrap();

        let pushed = git_push(root.clone());
        let log = run_unchecked(&remote, &["log", "--all", "--format=%s"]);
        let again = git_push(root);
        std::fs::remove_dir_all(&base).unwrap();
        pushed.unwrap();
        assert_eq!(log.unwrap().trim(), "uno");
        again.unwrap();
    }

    #[test]
    fn a_repository_without_commits_can_be_used() {
        let dir = std::env::temp_dir().join(format!("foxnote_unborn_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let root = dir.to_string_lossy().into_owned();
        run_unchecked(&root, &["init", "-b", "main"]).unwrap();
        crate::git_trust::add(std::slice::from_ref(&root)).unwrap();
        std::fs::write(dir.join("a.md"), "a").unwrap();

        let branch = git_branch(root.clone());
        git_stage(root.clone(), vec!["a.md".into()]).unwrap();
        let unstaged = git_unstage(root.clone(), vec!["a.md".into()]);
        let status = git_status(root.clone()).unwrap();
        let log = git_log(root, 10);
        std::fs::remove_dir_all(&dir).unwrap();

        let branch = branch.expect("branch of a new repository");
        assert_eq!((branch.name.as_str(), branch.upstream), ("main", None));
        unstaged.unwrap();
        assert!(status.len() == 1 && status[0].untracked);
        assert!(log.unwrap().is_empty());
    }

    /// Git prints paths from the top of the repository but reads them from the vault.
    #[test]
    fn a_vault_in_a_subfolder_stages_diffs_and_commits_its_own_files() {
        let dir = crate::test_dir::TestDir::new("foxnote_git_sub");
        let vault = dir.join("Vault 🦊");
        std::fs::create_dir_all(&vault).unwrap();
        let root = crate::vault::path_str(&vault);
        let git = |args: &[&str]| run_unchecked(&root, args).unwrap();
        run_unchecked(&crate::vault::path_str(&dir), &["init", "-q"]).unwrap();
        crate::git_trust::add(std::slice::from_ref(&root)).unwrap();
        git(&["config", "user.name", "Ada"]);
        git(&["config", "user.email", "ada@example.invalid"]);
        git(&["config", "commit.gpgsign", "false"]);
        std::fs::write(dir.join("fuori.md"), "x").unwrap();
        std::fs::write(vault.join("a [1].md"), "uno\n").unwrap();
        std::fs::write(vault.join("a 1.md"), "x").unwrap();

        let names = || -> Vec<String> {
            let files = git_status(root.clone()).unwrap();
            files.into_iter().map(|f| f.path).collect()
        };
        let note = "Vault 🦊/a [1].md".to_string();
        git_stage(root.clone(), vec![note.clone()]).unwrap();
        assert_eq!(
            git(&["diff", "--cached", "--name-only", "-z"]),
            format!("{note}\0")
        );
        assert_eq!(names(), [note.clone(), "Vault 🦊/a 1.md".into()]);
        assert!(git_diff(root.clone(), note.clone(), true)
            .unwrap()
            .contains("+uno"));
        git_unstage(root.clone(), vec![note.clone()]).unwrap();
        assert!(git_status(root.clone())
            .unwrap()
            .iter()
            .all(|f| f.untracked));

        git_stage(root.clone(), vec![note.clone()]).unwrap();
        git_commit(root.clone(), "uno".into()).unwrap();
        let hash = git(&["rev-parse", "HEAD"]).trim().to_string();
        let diff = git_commit_diff(root.clone(), hash, None, note, None).unwrap();
        assert!(diff.contains("+uno"));
        assert_eq!(names(), ["Vault 🦊/a 1.md"]);
    }

    /// A vault received from someone else can carry a `.git` whose config names
    /// commands, and `git status` runs them.
    #[test]
    fn a_repository_the_user_does_not_trust_runs_nothing() {
        let dir = crate::test_dir::TestDir::new("foxnote_hostile 🦊");
        let root = crate::vault::path_str(&dir);
        let git = |args: &[&str]| run_unchecked(&root, args).unwrap();
        git(&["init", "-q"]);
        std::fs::write(dir.join("a.md"), "a").unwrap();
        git(&["add", "."]);
        std::fs::write(dir.join(".gitattributes"), "*.md filter=x").unwrap();
        git(&["config", "filter.x.clean", "echo x > .git/ran; cat"]);
        git(&["config", "core.fsmonitor", "echo x > .git/ran; false"]);
        std::fs::write(dir.join("a.md"), "changed").unwrap();

        let ran = dir.join(".git/ran");
        assert!(git_is_repo(root.clone()));
        git_init(root.clone()).unwrap(); // must not authorize a `.git` it did not make
        assert_eq!(
            git_status(root.clone()).err().unwrap(),
            crate::git_trust::UNTRUSTED
        );
        assert!(git_diff(root.clone(), "a.md".into(), false).is_err());
        assert!(crate::repos::repo_states(vec![root.clone()])[0].untrusted);
        assert!(!ran.exists(), "a command of the repository ran");

        // Once the user agrees git works as usual, the repository's commands included.
        crate::git_trust::git_trust(vec![root.clone()]).unwrap();
        git_status(root).unwrap();
        assert!(ran.exists());
    }
}
