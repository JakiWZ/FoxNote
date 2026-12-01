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
    v.get(key).and_then(Value::as_str).unwrap_or_default().to_string()
}

fn opt_text(v: &Value, key: &str) -> Option<String> {
    v.get(key).and_then(Value::as_str).filter(|s| !s.is_empty()).map(str::to_string)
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
            owner: r.get("namespace").map(|n| text(n, "full_path")).unwrap_or_default(),
            url_web: text(r, "web_url"),
            url_clone: text(r, "http_url_to_repo"),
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
    let bin = tool_binary(tool)
        .ok_or_else(|| format!("{tool} non trovato: installalo con `brew install {tool}`"))?;
    let out = Command::new(bin)
        .args(["api", "--paginate", path])
        .output()
        .map_err(|e| format!("Impossibile eseguire {tool}: {e}"))?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    } else {
        let err = String::from_utf8_lossy(&out.stderr);
        eprintln!("{tool} api failed: {}", err.trim());
        Err(format!("{tool} non è collegato o non risponde: prova `{tool} auth login`"))
    }
}

/// Every repository the user can see on GitHub and GitLab; one failing provider
/// does not hide the other.
#[tauri::command(async)]
pub fn remote_repos() -> Vec<ProviderRepos> {
    let one = |provider: &'static str, tool: &str, path: &str, parse: fn(&str) -> Result<Vec<RemoteRepo>, String>| {
        match api(tool, path).and_then(|out| parse(&out)) {
            Ok(repos) => ProviderRepos { provider, repos, error: None },
            Err(e) => ProviderRepos { provider, repos: vec![], error: Some(e) },
        }
    };
    vec![
        one("github", "gh", "user/repos?affiliation=owner,collaborator,organization_member&per_page=100", parse_github),
        one("gitlab", "glab", "projects?membership=true&per_page=100", parse_gitlab),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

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
        assert_eq!(repos[0].description, None, "empty description is no description");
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
