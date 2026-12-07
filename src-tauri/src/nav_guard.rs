//! Keeps the main window on the app: any navigation that leaves it is
//! cancelled. On macOS and Linux the hook also sees iframe navigations, so the
//! embed hosts listed in the CSP `frame-src` stay allowed.

use std::collections::HashMap;

use tauri::plugin::{Builder, TauriPlugin};
use tauri::{Config, Manager, Runtime, Url};

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("nav-guard")
        .on_navigation(|webview, url| {
            let ok = allowed(
                url,
                &extra_origins(webview.config(), cfg!(debug_assertions)),
            );
            if !ok {
                // Scheme and host only: the rest of the URL may carry note text.
                eprintln!(
                    "nav-guard: blocked {}://{}",
                    url.scheme(),
                    url.host_str().unwrap_or("")
                );
            }
            ok
        })
        .build()
}

/// Origins allowed besides the app's own: the CSP `frame-src` hosts and, in
/// debug builds, the dev server.
fn extra_origins(config: &Config, debug: bool) -> Vec<String> {
    let mut origins: Vec<String> = config
        .app
        .security
        .csp
        .clone()
        .and_then(|csp| HashMap::from(csp).remove("frame-src"))
        .map(Vec::from)
        .unwrap_or_default();
    if debug {
        if let Some(dev) = &config.build.dev_url {
            origins.push(dev.origin().ascii_serialization());
        }
    }
    origins
}

/// `extra` holds origins such as `https://www.youtube.com`.
/// Wildcard sources (`https://*.x.com`) are not expanded and never match.
fn allowed(url: &Url, extra: &[String]) -> bool {
    match url.scheme() {
        "tauri" | "asset" => url.host_str() == Some("localhost"),
        // Empty iframes and HTML embeds (`srcdoc`).
        "about" => matches!(url.path(), "blank" | "srcdoc"),
        "http" | "https" => {
            matches!(url.host_str(), Some("tauri.localhost" | "asset.localhost"))
                || extra.contains(&url.origin().ascii_serialization())
        }
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ok(url: &str, extra: &[String]) -> bool {
        allowed(&Url::parse(url).unwrap(), extra)
    }

    fn shipped_config() -> Config {
        serde_json::from_str(include_str!("../tauri.conf.json")).unwrap()
    }

    #[test]
    fn app_origins_are_allowed() {
        for url in [
            "tauri://localhost",
            "tauri://localhost/index.html#/note",
            "http://tauri.localhost/",
            "https://tauri.localhost/x",
            "asset://localhost/%2FUsers%2Fa%2Fb.pdf",
            "http://asset.localhost/%2FUsers%2Fa.png",
            "about:blank",
            "about:srcdoc",
        ] {
            assert!(ok(url, &[]), "{url}");
        }
    }

    #[test]
    fn everything_else_is_denied() {
        for url in [
            "https://example.com/",
            "http://example.com/",
            "https://tauri.localhost.evil.com/",
            "https://evil.com/tauri.localhost",
            "tauri://evil",
            "asset://evil/x",
            "file:///etc/passwd",
            "javascript:alert(1)",
            "data:text/html,<script>alert(1)</script>",
            "blob:https://example.com/123",
            "about:config",
            "http://localhost:1420/",
            "ftp://example.com/",
        ] {
            assert!(!ok(url, &[]), "{url}");
        }
    }

    #[test]
    fn extra_origins_match_scheme_host_and_port() {
        let extra = vec![
            "https://www.youtube.com".to_string(),
            "http://localhost:1420".to_string(),
        ];
        assert!(ok("https://www.youtube.com/embed/abc?x=1", &extra));
        assert!(ok("http://localhost:1420/src/main.tsx", &extra));
        assert!(!ok("http://www.youtube.com/embed/abc", &extra));
        assert!(!ok("https://youtube.com.evil.com/", &extra));
        assert!(!ok("http://localhost:1421/", &extra));
    }

    #[test]
    fn shipped_csp_embed_hosts_are_allowed() {
        let extra = extra_origins(&shipped_config(), false);
        for url in [
            "https://www.youtube.com/embed/abc",
            "https://embed.figma.com/file/x",
            "https://gist.github.com/a/b.pibb",
            "https://player.twitch.tv/?channel=x",
        ] {
            assert!(ok(url, &extra), "{url}");
        }
        assert!(!ok("https://example.com/", &extra));
    }

    #[test]
    fn dev_server_only_in_debug() {
        let config = shipped_config();
        assert!(ok("http://localhost:1420/", &extra_origins(&config, true)));
        assert!(!ok(
            "http://localhost:1420/",
            &extra_origins(&config, false)
        ));
    }

    #[test]
    fn no_csp_means_no_extra_origins() {
        let mut config = shipped_config();
        config.app.security.csp = None;
        assert!(extra_origins(&config, false).is_empty());
    }
}
