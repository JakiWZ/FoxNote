//! Keeps the main window on the app. `on_navigation` cancels navigation that
//! leaves the app; on macOS and Linux it also sees iframe navigations without
//! telling them apart, so the CSP `frame-src` embed hosts stay allowed there.
//! `on_page_load` only reports the main frame, so a main window that still
//! ends up on an embed host is sent back to the app.

use std::collections::HashMap;
use std::sync::OnceLock;

use tauri::plugin::{Builder, TauriPlugin};
use tauri::webview::PageLoadEvent;
use tauri::{Config, Manager, Runtime, Url};

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    let extra = OnceLock::new();
    Builder::new("nav-guard")
        .on_navigation(move |webview, url| {
            let extra = extra.get_or_init(|| extra_origins(webview.config(), tauri::is_dev()));
            let ok = allowed(url, extra);
            if !ok {
                log("blocked", url);
            }
            ok
        })
        .on_page_load(|webview, payload| {
            if payload.event() != PageLoadEvent::Started {
                return;
            }
            if let Some(home) = return_to_app(payload.url(), webview.config(), tauri::is_dev()) {
                log("main window left the app for", payload.url());
                if let Err(e) = webview.navigate(home) {
                    eprintln!("nav-guard: {e}");
                }
            }
        })
        .build()
}

// Scheme and host only: the rest of the URL may carry note text.
fn log(what: &str, url: &Url) {
    eprintln!(
        "nav-guard: {what} {}://{}",
        url.scheme(),
        url.host_str().unwrap_or("")
    );
}

/// Origins allowed besides the app's own: the CSP `frame-src` hosts and, in
/// dev, the dev server.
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

/// Where to send the main window once it started showing `url`: back to the
/// app (the dev server in dev) unless `url` is an app page. Embed hosts are
/// not app pages.
fn return_to_app(url: &Url, config: &Config, dev: bool) -> Option<Url> {
    let dev_url = config.build.dev_url.as_ref().filter(|_| dev);
    let app: Vec<String> = dev_url
        .map(|u| u.origin().ascii_serialization())
        .into_iter()
        .collect();
    if allowed(url, &app) {
        return None;
    }
    match dev_url {
        Some(u) => Some(u.clone()),
        // Tauri's own app URL (not public API); this app does not set `useHttpsScheme`.
        None if cfg!(any(windows, target_os = "android")) => {
            Url::parse("http://tauri.localhost/").ok()
        }
        None => Url::parse("tauri://localhost").ok(),
    }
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
            "https://player.vimeo.com/video/1",
            "https://embed.figma.com/file/x",
            "https://open.spotify.com/embed/track/x",
            "https://player.twitch.tv/?channel=x",
        ] {
            assert!(ok(url, &extra), "{url}");
        }
        assert!(!ok("https://example.com/", &extra));
    }

    #[test]
    fn lookalikes_of_embed_hosts_are_denied() {
        let extra = extra_origins(&shipped_config(), false);
        for url in [
            "https://embed.figma.com@evil.com/",
            "https://evil.com@embed.figma.com.evil.com/",
            "https://embed.figma.com./file/x",
            "https://embed.figma.com.evil.com/",
            // Cyrillic "і" in place of "i": punycode host, a different site.
            "https://embed.f\u{456}gma.com/",
            "https://www.youtube.com:8443/",
        ] {
            assert!(!ok(url, &extra), "{url}");
        }
        // Host case is not significant in URLs: this is the same site.
        assert!(ok("https://EMBED.FIGMA.COM/file/x", &extra));
    }

    #[test]
    fn main_window_on_an_embed_host_goes_back_to_the_app() {
        let config = shipped_config();
        let home = if cfg!(windows) {
            "http://tauri.localhost/"
        } else {
            "tauri://localhost"
        };
        for url in [
            "https://www.youtube.com/embed/abc",
            "https://embed.figma.com/file/x",
            "https://example.com/",
            "file:///etc/passwd",
            "http://localhost:1420/",
        ] {
            let back = return_to_app(&Url::parse(url).unwrap(), &config, false);
            assert_eq!(back.map(String::from).as_deref(), Some(home), "{url}");
        }
    }

    #[test]
    fn main_window_on_the_app_stays() {
        let config = shipped_config();
        for url in [
            "tauri://localhost",
            "tauri://localhost/index.html",
            "http://tauri.localhost/",
            "about:blank",
        ] {
            assert_eq!(
                return_to_app(&Url::parse(url).unwrap(), &config, false),
                None,
                "{url}"
            );
        }
    }

    #[test]
    fn in_dev_the_main_window_goes_back_to_the_dev_server() {
        let config = shipped_config();
        let dev = |url: &str| return_to_app(&Url::parse(url).unwrap(), &config, true);
        assert_eq!(dev("http://localhost:1420/"), None);
        assert_eq!(
            dev("https://www.youtube.com/embed/abc")
                .map(String::from)
                .as_deref(),
            Some("http://localhost:1420/")
        );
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
