// The user's repositories on GitHub and GitLab, listed through the official
// `gh` and `glab` CLIs: they keep the login in the keychain, so the app never
// sees a token.
use std::process::Command;

use serde::Serialize;
use serde_json::Value;

use crate::git::tool_binary;

#[derive(Serialize, Debug, PartialEq)]
pub struct RemoteRepo {
    pub provider: &'static str,
    pub id: String,
    pub name: String,
    pub full_name: String,
    pub owner: String,
    pub url_web: String,
    pub url_clone: String,
    /// `repo_key` of the clone URL, to pair it with a local clone.
    pub key: String,
    pub description: Option<String>,
    pub language: Option<String>,
    pub private: bool,
    pub archived: bool,
    pub fork: bool,
    pub updated_at: String,
}

/// What one provider gave: its repositories, or why there are none.
#[derive(Serialize, Debug)]
pub struct ProviderRepos {
    pub provider: &'static str,
    pub repos: Vec<RemoteRepo>,
    pub error: Option<String>,
}

/// Paginated output can be several JSON arrays one after the other: read them all.
fn items(out: &str) -> Result<Vec<Value>, String> {
    let mut all = Vec::new();
    for value in serde_json::Deserializer::from_str(out).into_iter::<Value>() {
        match value.map_err(|e| format!("Risposta non valida: {e}"))? {
            Value::Array(list) => all.extend(list),
            _ => return Err("Risposta non valida: attesa una lista".into()),
        }
    }
    Ok(all)
}

fn text(v: &Value, key: &str) -> String {
    v.get(key)
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string()
}

fn opt_text(v: &Value, key: &str) -> Option<String> {
    v.get(key)
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

fn flag(v: &Value, key: &str) -> bool {
    v.get(key).and_then(Value::as_bool).unwrap_or(false)
}

pub(crate) fn parse_github(out: &str) -> Result<Vec<RemoteRepo>, String> {
    Ok(items(out)?
        .iter()
        .filter(|r| r.get("id").is_some())
        .map(|r| RemoteRepo {
            provider: "github",
            id: r["id"].to_string(),
            name: text(r, "name"),
            full_name: text(r, "full_name"),
            owner: r.get("owner").map(|o| text(o, "login")).unwrap_or_default(),
            url_web: text(r, "html_url"),
            url_clone: text(r, "clone_url"),
            key: repo_key(&text(r, "clone_url")),
            description: opt_text(r, "description"),
            language: opt_text(r, "language"),
            private: flag(r, "private"),
            archived: flag(r, "archived"),
            fork: flag(r, "fork"),
            updated_at: text(r, "updated_at"),
        })
        .collect())
}

pub(crate) fn parse_gitlab(out: &str) -> Result<Vec<RemoteRepo>, String> {
    Ok(items(out)?
        .iter()
        .filter(|r| r.get("id").is_some())
        .map(|r| RemoteRepo {
            provider: "gitlab",
            id: r["id"].to_string(),
            name: text(r, "path"),
            full_name: text(r, "path_with_namespace"),
            owner: r
                .get("namespace")
                .map(|n| text(n, "full_path"))
                .unwrap_or_default(),
            url_web: text(r, "web_url"),
            url_clone: text(r, "http_url_to_repo"),
            key: repo_key(&text(r, "http_url_to_repo")),
            description: opt_text(r, "description"),
            // The project list does not carry languages; one call per project is not worth it.
            language: None,
            private: text(r, "visibility") != "public",
            archived: flag(r, "archived"),
            fork: r.get("forked_from_project").is_some_and(|f| !f.is_null()),
            updated_at: text(r, "last_activity_at"),
        })
        .collect())
}

/// Runs `tool api --paginate <path>` and returns stdout, or a message the user can act on.
fn api(tool: &str, path: &str) -> Result<String, String> {
    let bin = tool_binary(tool).ok_or_else(|| crate::git::not_found(tool))?;
    let out = crate::git::external(&mut Command::new(bin))
        .args(["api", "--paginate", path])
        .output()
        .map_err(|e| format!("Impossibile eseguire {tool}: {e}"))?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    } else {
        let err = String::from_utf8_lossy(&out.stderr);
        eprintln!("{tool} api failed: {}", err.trim());
        Err(format!(
            "{tool} non è collegato o non risponde: prova `{tool} auth login`"
        ))
    }
}

/// Every repository the user can see on GitHub and GitLab; one failing provider
/// does not hide the other.
#[tauri::command(async)]
pub fn remote_repos() -> Vec<ProviderRepos> {
    let one = |provider: &'static str,
               tool: &str,
               path: &str,
               parse: fn(&str) -> Result<Vec<RemoteRepo>, String>| {
        match api(tool, path).and_then(|out| parse(&out)) {
            Ok(repos) => ProviderRepos {
                provider,
                repos,
                error: None,
            },
            Err(e) => ProviderRepos {
                provider,
                repos: vec![],
                error: Some(e),
            },
        }
    };
    vec![
        one(
            "github",
            "gh",
            "user/repos?affiliation=owner,collaborator,organization_member&per_page=100",
            parse_github,
        ),
        one(
            "gitlab",
            "glab",
            "projects?membership=true&per_page=100",
            parse_gitlab,
        ),
    ]
}

/// `git@github.com:Me/Fox.git`, `https://user@github.com/me/fox/` and
/// `ssh://git@github.com/me/fox` all become `github.com/me/fox`, to pair a clone
/// with its remote.
pub(crate) fn repo_key(url: &str) -> String {
    let url = url.trim();
    let rest = url.split_once("://").map_or(url, |(_, r)| r);
    let rest = rest.split_once('@').map_or(rest, |(_, r)| r);
    // scp-like `host:owner/name`: the first ':' separates the host (no port in this form).
    let rest = if url.contains("://") {
        rest.to_string()
    } else {
        rest.replacen(':', "/", 1)
    };
    let rest = rest.trim_end_matches('/');
    rest.strip_suffix(".git").unwrap_or(rest).to_lowercase()
}

#[derive(Serialize, Debug, PartialEq)]
pub struct LocalRepo {
    pub path: String,
    /// `repo_key` of `origin`, if there is one.
    pub key: Option<String>,
}

// Not ~/Documents or ~/Desktop: macOS asks the user for permission to read them.
const COMMON_DIRS: [&str; 6] = ["Progetti", "Developer", "Code", "src", "GitHub", "Projects"];
const SKIP: [&str; 4] = ["Library", "node_modules", "target", "Pods"];

/// Git repositories under `roots`, at most `depth` levels down. Hidden and
/// build folders are skipped, links are not followed, and a repository is not
/// searched for nested ones.
pub(crate) fn find_repos(roots: &[std::path::PathBuf], depth: usize) -> Vec<LocalRepo> {
    let mut seen = std::collections::HashSet::new();
    let mut found = Vec::new();
    for root in roots {
        let mut walk = walkdir::WalkDir::new(root)
            .max_depth(depth)
            .follow_links(false)
            .into_iter();
        while let Some(entry) = walk.next() {
            let Ok(entry) = entry else { continue };
            if !entry.file_type().is_dir() {
                continue;
            }
            let name = entry.file_name().to_string_lossy();
            if entry.depth() > 0 && (name.starts_with('.') || SKIP.contains(&name.as_ref())) {
                walk.skip_current_dir();
                continue;
            }
            if entry.path().join(".git").exists() {
                walk.skip_current_dir();
                let path = crate::vault::path_str(entry.path());
                if seen.insert(path.clone()) {
                    let key = crate::git::run_unchecked(&path, &["remote", "get-url", "origin"])
                        .ok()
                        .map(|u| repo_key(&u))
                        .filter(|k| !k.is_empty());
                    found.push(LocalRepo { path, key });
                }
            }
        }
    }
    found.sort_by(|a, b| a.path.cmp(&b.path));
    found
}

/// Repositories already on this Mac: the usual places under the home folder
/// plus the folders the user added (`~/` allowed).
#[tauri::command(async)]
pub fn local_repos(extra: Vec<String>) -> Vec<LocalRepo> {
    // Not `$HOME`: Windows does not set it.
    let home = std::env::home_dir().unwrap_or_default();
    let roots: Vec<_> = COMMON_DIRS
        .iter()
        .map(|d| home.join(d))
        .chain(extra.iter().map(|e| match e.trim().strip_prefix("~/") {
            Some(rest) => home.join(rest),
            None => std::path::PathBuf::from(e.trim()),
        }))
        .filter(|p| p.is_dir())
        .collect();
    // 6 levels: ~/Progetti/IA/desktop-macos/Fox/FoxNote/<repo> is 5; measured ~0.1 s either way.
    find_repos(&roots, 6)
}

/// Checks a clone request before anything touches the disk: only https
/// GitHub/GitLab URLs, a plain folder name, an existing parent, a free target.
pub(crate) fn clone_target(
    url: &str,
    base: &str,
    name: &str,
) -> Result<std::path::PathBuf, String> {
    let host_ok = ["https://github.com/", "https://gitlab.com/"]
        .iter()
        .any(|h| url.starts_with(h));
    if !host_ok || url.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("Si possono clonare solo indirizzi https di GitHub o GitLab".into());
    }
    let bad_name = name.is_empty()
        || name == "."
        || name == ".."
        || name.starts_with('-')
        || name.contains(['/', '\\'])
        || name.chars().any(char::is_control);
    if bad_name {
        return Err(format!("Nome di cartella non valido: «{name}»"));
    }
    let base = std::path::Path::new(base);
    if !base.is_dir() {
        return Err("La cartella scelta non esiste".into());
    }
    let target = base.join(name);
    if target.exists() {
        return Err(format!("Esiste già «{}»", target.display()));
    }
    Ok(target)
}

/// Clones `url` into `base/name` and returns the new folder.
#[tauri::command(async)]
pub fn git_clone(url: String, base: String, name: String) -> Result<String, String> {
    let target = clone_target(&url, &base, &name)?;
    let bin = tool_binary("git").ok_or_else(|| crate::git::not_found("git"))?;
    let out = crate::git::command(bin)
        .args(["clone", "--", &url])
        .arg(&target)
        .output()
        .map_err(|e| format!("Impossibile eseguire git: {e}"))?;
    if out.status.success() {
        // A clone never carries the config or the hooks of its origin.
        let path = crate::vault::path_str(&target);
        crate::git_trust::add(std::slice::from_ref(&path))?;
        Ok(path)
    } else {
        eprintln!(
            "git clone failed: {}",
            String::from_utf8_lossy(&out.stderr).trim()
        );
        Err("Clonazione non riuscita: controlla l'accesso con `gh auth status` o `glab auth status`".into())
    }
}

#[derive(Serialize)]
pub struct RepoState {
    pub path: String,
    pub branch: Option<crate::git::GitBranch>,
    /// Files changed, staged or untracked.
    pub changed: usize,
    pub error: Option<String>,
    /// The folder is there, but the user has not let git run in it yet.
    pub untrusted: bool,
}

fn state_of(path: &str) -> RepoState {
    let untrusted = std::path::Path::new(path).is_dir() && !crate::git_trust::is_trusted(path);
    let read = || -> Result<_, String> {
        Ok((
            crate::git::git_branch(path.into())?,
            crate::git::git_status(path.into())?.len(),
        ))
    };
    match read() {
        Ok((branch, changed)) => RepoState {
            path: path.into(),
            branch: Some(branch),
            changed,
            error: None,
            untrusted,
        },
        Err(e) => RepoState {
            path: path.into(),
            branch: None,
            changed: 0,
            error: Some(e),
            untrusted,
        },
    }
}

/// Branch and changes of every clone, read side by side: one slow repository
/// does not hold the others back.
#[tauri::command(async)]
pub fn repo_states(paths: Vec<String>) -> Vec<RepoState> {
    std::thread::scope(|s| {
        let jobs: Vec<_> = paths.iter().map(|p| s.spawn(move || state_of(p))).collect();
        jobs.into_iter()
            .zip(&paths)
            .map(|(job, p)| {
                job.join().unwrap_or_else(|_| RepoState {
                    path: p.clone(),
                    branch: None,
                    changed: 0,
                    error: Some("Lettura dello stato interrotta".into()),
                    untrusted: false,
                })
            })
            .collect()
    })
}

/// Downloads what is new on the remote without touching the working tree.
#[tauri::command(async)]
pub fn repo_fetch(path: String) -> Result<RepoState, String> {
    crate::git::run(&path, &["fetch", "--quiet"])?;
    Ok(state_of(&path))
}

/// Brings the branch up to date only when no merge is needed: never a hidden merge commit.
#[tauri::command(async)]
pub fn repo_pull(path: String) -> Result<RepoState, String> {
    crate::git::run(&path, &["pull", "--ff-only", "--quiet"])?;
    Ok(state_of(&path))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn states_fetch_and_pull_follow_the_remote() {
        let root = std::env::temp_dir().join(format!("foxnote_repo_state_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let (origin, work, other) = (
            root.join("origin.git"),
            root.join("work 🦊"),
            root.join("other"),
        );
        std::fs::create_dir_all(&root).unwrap();
        let git = |dir: &std::path::Path, args: &[&str]| {
            crate::git::run_unchecked(dir.to_str().unwrap(), args).unwrap()
        };
        let id = ["-c", "user.name=t", "-c", "user.email=t@t"];
        git(
            &root,
            &[
                "init",
                "-q",
                "--bare",
                "-b",
                "main",
                origin.to_str().unwrap(),
            ],
        );
        for dir in [&work, &other] {
            git(
                &root,
                &[
                    "clone",
                    "-q",
                    origin.to_str().unwrap(),
                    dir.to_str().unwrap(),
                ],
            );
        }
        std::fs::write(other.join("a.txt"), "1").unwrap();
        git(&other, &["add", "."]);
        git(&other, &[&id[..], &["commit", "-qm", "one"]].concat());
        git(&other, &["push", "-q", "origin", "HEAD:main"]);
        git(&work, &["pull", "-q", "origin", "main"]);
        git(&work, &["branch", "-q", "--set-upstream-to=origin/main"]);

        std::fs::write(other.join("b.txt"), "2").unwrap();
        git(&other, &["add", "."]);
        git(&other, &[&id[..], &["commit", "-qm", "two"]].concat());
        git(&other, &["push", "-q", "origin", "HEAD:main"]);
        std::fs::write(work.join("draft.md"), "x").unwrap();

        let w = work.to_str().unwrap().to_string();
        let missing = root.join("missing").to_string_lossy().to_string();
        let before = repo_states(vec![w.clone(), missing.clone()]);
        assert!(before[0].untrusted && before[0].branch.is_none());
        assert!(!before[1].untrusted, "nothing to trust in a missing folder");
        assert!(repo_fetch(w.clone()).is_err() && repo_pull(w.clone()).is_err());
        crate::git_trust::add(std::slice::from_ref(&w)).unwrap();
        let states = repo_states(vec![w.clone(), missing.clone()]);
        assert!(!states[0].untrusted);
        assert_eq!(states[0].changed, 1, "the untracked draft");
        assert_eq!(
            states[0].branch.as_ref().unwrap().behind,
            0,
            "not fetched yet"
        );
        assert!(
            states[1].error.is_some() && states[1].path == missing,
            "a broken path keeps its place"
        );

        let fetched = repo_fetch(w.clone()).unwrap();
        assert_eq!(fetched.branch.as_ref().unwrap().behind, 1);
        assert!(
            !work.join("b.txt").exists(),
            "fetch does not touch the files"
        );

        let pulled = repo_pull(w.clone()).unwrap();
        assert_eq!(pulled.branch.as_ref().unwrap().behind, 0);
        assert!(work.join("b.txt").exists());
        assert_eq!(pulled.changed, 1, "the draft is kept");

        // Diverged history: pull refuses instead of merging.
        std::fs::write(work.join("c.txt"), "local").unwrap();
        git(&work, &["add", "c.txt"]);
        git(&work, &[&id[..], &["commit", "-qm", "local"]].concat());
        std::fs::write(other.join("d.txt"), "remote").unwrap();
        git(&other, &["pull", "-q", "origin", "main"]);
        git(&other, &["add", "."]);
        git(&other, &[&id[..], &["commit", "-qm", "remote"]].concat());
        git(&other, &["push", "-q", "origin", "HEAD:main"]);
        assert!(repo_pull(w.clone()).is_err());
        assert_eq!(
            git(&work, &["rev-list", "--merges", "--count", "HEAD"]).trim(),
            "0",
            "no merge commit"
        );
        assert!(repo_states(vec![]).is_empty());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_clone_goes_only_to_a_free_plain_folder_from_github_or_gitlab() {
        let base = std::env::temp_dir().join(format!("foxnote_clone_{}", std::process::id()));
        std::fs::create_dir_all(base.join("taken")).unwrap();
        let b = base.to_str().unwrap();
        let gh = "https://github.com/me/fox.git";
        assert_eq!(clone_target(gh, b, "fox 🦊").unwrap(), base.join("fox 🦊"));
        assert!(clone_target("https://gitlab.com/g/sub/x.git", b, "x").is_ok());
        for url in [
            "http://github.com/me/fox",
            "https://evil.com/github.com/",
            "git@github.com:me/fox.git",
            "file:///etc",
            "https://github.com/me/fox\n--upload-pack=x",
            "",
        ] {
            assert!(clone_target(url, b, "fox").is_err(), "{url:?}");
        }
        for name in [
            "",
            ".",
            "..",
            "-x",
            "--upload-pack=sh",
            "a/b",
            "../up",
            "a\\b",
            "a\u{0}b",
        ] {
            assert!(clone_target(gh, b, name).is_err(), "{name:?}");
        }
        assert!(clone_target(gh, b, "taken")
            .unwrap_err()
            .contains("Esiste già"));
        assert!(clone_target(gh, base.join("missing").to_str().unwrap(), "fox").is_err());
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn remote_urls_of_the_same_repo_share_a_key() {
        let key = "github.com/me/fox";
        for url in [
            "git@github.com:Me/Fox.git",
            "https://github.com/me/fox.git",
            "https://user@github.com/me/fox/",
            "ssh://git@github.com/me/fox",
            "  https://github.com/me/fox\n",
        ] {
            assert_eq!(repo_key(url), key, "{url}");
        }
        assert_eq!(
            repo_key("https://gitlab.com/group/sub/ossido.git"),
            "gitlab.com/group/sub/ossido"
        );
        assert_ne!(repo_key("https://github.com/me/fox2"), key);
        assert_eq!(repo_key(""), "");
    }

    #[test]
    fn finds_repos_but_not_hidden_build_or_nested_ones() {
        let root = std::env::temp_dir().join(format!("foxnote_find_repos_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let git = |dir: &std::path::Path, origin: Option<&str>| {
            std::fs::create_dir_all(dir).unwrap();
            let ok =
                |args: &[&str]| crate::git::run_unchecked(dir.to_str().unwrap(), args).unwrap();
            ok(&["init", "-q"]);
            if let Some(url) = origin {
                ok(&["remote", "add", "origin", url]);
            }
        };
        git(&root.join("a fox 🦊"), Some("git@github.com:me/fox.git"));
        git(&root.join("group/no-remote"), None);
        git(
            &root.join("a fox 🦊/nested"),
            Some("https://github.com/me/nested"),
        );
        git(
            &root.join("app/node_modules/dep"),
            Some("https://github.com/x/dep"),
        );
        git(&root.join(".hidden/repo"), None);
        std::fs::create_dir_all(root.join("plain")).unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(root.join("a fox 🦊"), root.join("link")).unwrap();

        let found = find_repos(&[root.clone(), root.clone()], 4);
        let rel: Vec<_> = found
            .iter()
            .map(|r| {
                (
                    r.path
                        .strip_prefix(&crate::vault::path_str(&root))
                        .unwrap()
                        .to_string(),
                    r.key.clone(),
                )
            })
            .collect();
        assert_eq!(
            rel,
            vec![
                (
                    "/a fox 🦊".to_string(),
                    Some("github.com/me/fox".to_string())
                ),
                ("/group/no-remote".to_string(), None),
            ],
            "the same root twice gives each repo once"
        );
        assert!(find_repos(&[root.join("missing")], 4).is_empty());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn github_repos_are_read_across_pages_with_missing_and_null_fields() {
        let out = r#"[{"id":1,"name":"fox 🦊","full_name":"me/fox 🦊","owner":{"login":"me"},
            "html_url":"https://github.com/me/fox","clone_url":"https://github.com/me/fox.git",
            "description":null,"language":"Rust","private":true,"archived":false,"fork":true,
            "updated_at":"2026-12-01T00:00:00Z"}]
            [{"id":2,"name":"bare"}]"#;
        let repos = parse_github(out).unwrap();
        assert_eq!(repos.len(), 2, "both pages");
        assert_eq!(repos[0].name, "fox 🦊");
        assert_eq!(repos[0].owner, "me");
        assert_eq!(repos[0].key, "github.com/me/fox");
        assert_eq!(repos[0].description, None);
        assert_eq!(repos[0].language.as_deref(), Some("Rust"));
        assert!(repos[0].private && repos[0].fork && !repos[0].archived);
        assert_eq!(repos[1].owner, "", "missing owner is empty, not a crash");
        assert!(!repos[1].private);
    }

    #[test]
    fn gitlab_projects_map_visibility_namespace_and_forks() {
        let out = r#"[{"id":7,"path":"ossido","path_with_namespace":"group/sub/ossido",
            "namespace":{"full_path":"group/sub"},"web_url":"https://gitlab.com/group/sub/ossido",
            "http_url_to_repo":"https://gitlab.com/group/sub/ossido.git","description":"",
            "visibility":"internal","archived":true,"forked_from_project":{"id":1},
            "last_activity_at":"2026-12-01T13:22:37Z"},
            {"id":8,"path":"pub","visibility":"public","forked_from_project":null}]"#;
        let repos = parse_gitlab(out).unwrap();
        assert_eq!(repos[0].owner, "group/sub");
        assert_eq!(repos[0].key, "gitlab.com/group/sub/ossido");
        assert_eq!(
            repos[0].description, None,
            "empty description is no description"
        );
        assert!(repos[0].private && repos[0].archived && repos[0].fork);
        assert!(!repos[1].private && !repos[1].fork);
        assert_eq!(repos[1].provider, "gitlab");
    }

    #[test]
    fn empty_and_broken_answers() {
        assert!(parse_github("[]").unwrap().is_empty());
        assert!(parse_github("").unwrap().is_empty());
        assert!(parse_github("[{\"id\":1").is_err());
        assert!(parse_gitlab("{\"message\":\"401 Unauthorized\"}").is_err());
        assert_eq!(parse_github("[{\"no_id\":true}]").unwrap().len(), 0);
    }
}
