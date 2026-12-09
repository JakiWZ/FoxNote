//! Link cards: fetch a public web page safely and read its Open Graph tags.

use std::fmt;
use std::fs;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::io::{self, Read};
use std::net::{IpAddr, Ipv4Addr};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::LazyLock;
use std::time::{Duration, Instant};

use base64::Engine;
use regex::Regex;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, Url};
use ureq::config::Config;
use ureq::http::Uri;
use ureq::unversioned::resolver::{DefaultResolver, ResolvedSocketAddrs, Resolver};
use ureq::unversioned::transport::{DefaultConnector, NextTimeout};

const TIMEOUT: Duration = Duration::from_secs(8);
const MAX_REDIRECTS: usize = 3;
const HTML_CAP: usize = 2 * 1024 * 1024;
const IMAGE_CAP: usize = 512 * 1024;
const CARD_MAX_AGE: Duration = Duration::from_secs(7 * 24 * 60 * 60);
const TITLE_MAX: usize = 200;
const DESCRIPTION_MAX: usize = 500;
const BLOCKED: &str = "address is not public";

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct Card {
    title: String,
    description: String,
    site: String,
    /// A `data:` URL once fetched; `parse_card` leaves the absolute image URL here.
    image: Option<String>,
    url: String,
}

#[derive(Debug)]
pub(crate) enum FetchError {
    BadUrl,
    Blocked,
    Status(u16),
    TooManyRedirects,
    Timeout,
    Net(String),
}

impl fmt::Display for FetchError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::BadUrl => f.write_str("not an http(s) URL"),
            Self::Blocked => f.write_str(BLOCKED),
            Self::Status(code) => write!(f, "HTTP status {code}"),
            Self::TooManyRedirects => f.write_str("too many redirects"),
            Self::Timeout => f.write_str("timed out"),
            Self::Net(msg) => f.write_str(msg),
        }
    }
}

impl From<ureq::Error> for FetchError {
    fn from(err: ureq::Error) -> Self {
        match err {
            ureq::Error::Io(e) if e.kind() == io::ErrorKind::PermissionDenied => Self::Blocked,
            // These variants echo the URL, query string included: keep it out of the logs.
            ureq::Error::BadUri(_) | ureq::Error::Http(_) => Self::BadUrl,
            ureq::Error::Timeout(_) => Self::Timeout,
            other => Self::Net(other.to_string()),
        }
    }
}

/// True only for globally routable unicast addresses.
fn is_public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_public_v4(v4),
        IpAddr::V6(v6) => {
            let seg = v6.segments();
            // IPv4-mapped ::ffff:0:0/96, IPv4-compatible ::/96 and NAT64 64:ff9b::/96
            // carry an IPv4 in the last 32 bits: judge that one, so DNS64 networks still work.
            if v6.to_ipv4_mapped().is_some()
                || (seg[..6] == [0; 6] && !v6.is_loopback() && !v6.is_unspecified())
                || seg[..6] == [0x64, 0xff9b, 0, 0, 0, 0]
            {
                let [.., a, b, c, d] = v6.octets();
                return is_public_v4(Ipv4Addr::new(a, b, c, d));
            }
            // 6to4 2002::/16 carries the IPv4 in segments 1-2.
            if seg[0] == 0x2002 {
                let [a, b] = seg[1].to_be_bytes();
                let [c, d] = seg[2].to_be_bytes();
                return is_public_v4(Ipv4Addr::new(a, b, c, d));
            }
            let first = seg[0];
            !(v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                || (first & 0xfe00) == 0xfc00 // unique local fc00::/7
                || (first & 0xffc0) == 0xfe80 // link-local fe80::/10
                || (first & 0xffc0) == 0xfec0 // deprecated site-local fec0::/10
                || (first == 0x2001 && seg[1] == 0) // Teredo 2001::/32
                || (first == 0x2001 && seg[1] == 0x0db8) // documentation 2001:db8::/32
                || seg[..4] == [0x100, 0, 0, 0]) // discard-only 100::/64
        }
    }
}

fn is_public_v4(ip: Ipv4Addr) -> bool {
    let [a, b, c, _] = ip.octets();
    !(ip.is_loopback()
        || ip.is_private()
        || ip.is_link_local()
        || ip.is_multicast()
        || ip.is_broadcast()
        || a == 0 // "this network" 0.0.0.0/8
        || (a == 100 && (b & 0xc0) == 64) // carrier-grade NAT 100.64.0.0/10
        || (a == 192 && b == 0 && c == 0) // IETF protocol assignments
        || (a == 198 && (b & 0xfe) == 18) // benchmarking 198.18.0.0/15
        || matches!((a, b, c), (192, 0, 2) | (198, 51, 100) | (203, 0, 113)) // documentation
        || a >= 240) // reserved 240.0.0.0/4
}

/// Resolves like ureq does, then refuses the whole host if any address is not public.
/// ureq connects only to the addresses returned here, so the check and the connection
/// use the same lookup: DNS cannot change the answer in between.
#[derive(Debug)]
struct PublicOnly(DefaultResolver);

impl Resolver for PublicOnly {
    fn resolve(
        &self,
        uri: &Uri,
        config: &Config,
        timeout: NextTimeout,
    ) -> Result<ResolvedSocketAddrs, ureq::Error> {
        let addrs = self.0.resolve(uri, config, timeout)?;
        if addrs.iter().all(|a| is_public(a.ip())) {
            Ok(addrs)
        } else {
            Err(io::Error::new(io::ErrorKind::PermissionDenied, BLOCKED).into())
        }
    }
}

fn agent() -> ureq::Agent {
    let config = ureq::Agent::config_builder()
        // Redirects are followed by hand so each hop is re-checked.
        .max_redirects(0)
        .http_status_as_error(false)
        // An environment proxy would be resolved instead of the target, skipping the check.
        .proxy(None)
        .user_agent("FoxNote")
        .build();
    ureq::Agent::with_parts(
        config,
        DefaultConnector::default(),
        PublicOnly(DefaultResolver::default()),
    )
}

/// Time left before `deadline`, or `Timeout` once it has passed.
fn remaining(deadline: Instant) -> Result<Duration, FetchError> {
    match deadline.checked_duration_since(Instant::now()) {
        Some(left) if !left.is_zero() => Ok(left),
        _ => Err(FetchError::Timeout),
    }
}

fn checked_url(url: &str) -> Result<Url, FetchError> {
    let url = Url::parse(url).map_err(|_| FetchError::BadUrl)?;
    if matches!(url.scheme(), "http" | "https") && url.host_str().is_some() {
        Ok(url)
    } else {
        Err(FetchError::BadUrl)
    }
}

/// Where a redirect from `current` to `location` leads; https never downgrades to http.
fn next_hop(current: &Url, location: &str) -> Result<Url, FetchError> {
    let next = checked_url(
        current
            .join(location)
            .map_err(|_| FetchError::BadUrl)?
            .as_str(),
    )?;
    if current.scheme() == "https" && next.scheme() == "http" {
        return Err(FetchError::BadUrl);
    }
    Ok(next)
}

/// GET a public http(s) URL before `deadline`: returns the final URL, the content type
/// and at most `cap` bytes of the body (a longer body is cut at `cap`).
fn safe_get_until(
    url: &str,
    cap: usize,
    deadline: Instant,
) -> Result<(String, String, Vec<u8>), FetchError> {
    safe_get_accepting(url, cap, None, deadline)
}

/// `safe_get` with an `Accept` header (JSON APIs).
fn safe_get_accepting(
    url: &str,
    cap: usize,
    accept: Option<&str>,
    // One budget for the whole call, redirects and body included.
    deadline: Instant,
) -> Result<(String, String, Vec<u8>), FetchError> {
    let agent = agent();
    let mut current = checked_url(url)?;
    for _ in 0..=MAX_REDIRECTS {
        let mut request = agent.get(current.as_str());
        if let Some(accept) = accept {
            request = request.header("Accept", accept);
        }
        let mut resp = request
            .config()
            .timeout_global(Some(remaining(deadline)?))
            .build()
            .call()?;
        let status = resp.status();
        if status.is_redirection() {
            let location = resp
                .headers()
                .get("location")
                .and_then(|v| v.to_str().ok())
                .ok_or(FetchError::Status(status.as_u16()))?;
            current = next_hop(&current, location)?;
            continue;
        }
        if !status.is_success() {
            return Err(FetchError::Status(status.as_u16()));
        }
        let content_type = resp
            .headers()
            .get("content-type")
            .and_then(|v| v.to_str().ok())
            .unwrap_or_default()
            .to_string();
        let mut body = Vec::new();
        resp.body_mut()
            .as_reader()
            .take(cap as u64)
            .read_to_end(&mut body)
            .map_err(|e| FetchError::Net(e.to_string()))?;
        return Ok((current.into(), content_type, body));
    }
    Err(FetchError::TooManyRedirects)
}

/// The URL without query string, fragment or credentials, for logs.
fn loggable(url: &str) -> String {
    match Url::parse(url) {
        Ok(u) => format!(
            "{}://{}{}",
            u.scheme(),
            u.host_str().unwrap_or(""),
            u.path()
        ),
        Err(_) => "<invalid url>".to_string(),
    }
}

fn cache_path(app: &AppHandle, kind: &str, key: &str) -> Option<PathBuf> {
    // DefaultHasher may change across Rust versions: that only costs a cache miss.
    let mut hasher = DefaultHasher::new();
    key.hash(&mut hasher);
    let dir = app.path().app_cache_dir().ok()?;
    Some(
        dir.join("embeds")
            .join(kind)
            .join(format!("{:016x}.json", hasher.finish())),
    )
}

/// Files in the embed cache untouched for this long are removed at startup.
const CACHE_MAX_AGE: Duration = Duration::from_secs(30 * 24 * 60 * 60);

/// Remove files under `dir/<kind>/` older than `max_age`. Errors are ignored:
/// the cache is rebuilt on demand.
fn prune_old(dir: &Path, max_age: Duration) {
    let Ok(kinds) = fs::read_dir(dir) else { return };
    for kind in kinds.flatten() {
        let Ok(files) = fs::read_dir(kind.path()) else {
            continue;
        };
        for file in files.flatten() {
            let path = file.path();
            let old = file.metadata().is_ok_and(|m| m.is_file()) && !is_fresh(&path, max_age);
            if old {
                let _ = fs::remove_file(&path);
            }
        }
    }
}

/// Keeps the embed cache from growing forever; runs off the main thread.
pub fn prune_cache(app: &AppHandle) {
    if let Ok(dir) = app.path().app_cache_dir() {
        std::thread::spawn(move || prune_old(&dir.join("embeds"), CACHE_MAX_AGE));
    }
}

fn remove_vault_pdf_copies(cache: &Path) {
    let _ = fs::remove_dir_all(cache.join("embeds").join("vault-pdf"));
}

/// On a vault switch: the old vault's PDF copies stay allowed in the asset scope
/// for the session, so delete them; the new vault makes its own on demand.
pub fn forget_vault_pdfs(app: &AppHandle) {
    if let Ok(cache) = app.path().app_cache_dir() {
        remove_vault_pdf_copies(&cache);
    }
}

fn is_fresh(path: &Path, max_age: Duration) -> bool {
    // A modification time in the future fails `elapsed()` and counts as a miss.
    fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.elapsed().ok())
        .is_some_and(|age| age <= max_age)
}

fn read_fresh<T: DeserializeOwned>(path: &Path, max_age: Duration) -> Option<T> {
    if !is_fresh(path, max_age) {
        return None;
    }
    serde_json::from_slice(&fs::read(path).ok()?).ok()
}

fn write_json<T: Serialize>(path: &Path, value: &T) -> io::Result<()> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    fs::write(path, serde_json::to_vec(value)?)
}

/// The value cached at `path` when fresher than `max_age`, else `fetch` (stored on success);
/// if the fetch fails (offline, rate limit, 404), a cached copy of any age is still good.
fn fresh_or_fetch<T: Serialize + DeserializeOwned>(
    path: Option<PathBuf>,
    max_age: Duration,
    fetch: impl FnOnce() -> Result<T, FetchError>,
) -> Result<T, FetchError> {
    let Some(path) = path else {
        return fetch();
    };
    if let Some(value) = read_fresh(&path, max_age) {
        return Ok(value);
    }
    let value = match fetch() {
        Ok(value) => value,
        Err(e) => return read_fresh(&path, Duration::MAX).ok_or(e),
    };
    if let Err(e) = write_json(&path, &value) {
        eprintln!("embed cache write failed: {e}");
    }
    Ok(value)
}

static META: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"(?i)<meta\b(?:"[^"]*"|'[^']*'|[^'">])*>"#).unwrap());
static ATTR: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"([A-Za-z_:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))"#).unwrap()
});
static TITLE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?is)<title\b[^>]*>(.*?)</title\s*>").unwrap());
static ENTITY: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"&(#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z]+);").unwrap());

fn decode_entities(text: &str) -> String {
    ENTITY
        .replace_all(text, |c: &regex::Captures| {
            let name = &c[1];
            let ch = match name {
                "amp" => Some('&'),
                "lt" => Some('<'),
                "gt" => Some('>'),
                "quot" => Some('"'),
                "apos" => Some('\''),
                "nbsp" => Some('\u{a0}'),
                _ => {
                    let code = match name.strip_prefix("#x").or(name.strip_prefix("#X")) {
                        Some(hex) => u32::from_str_radix(hex, 16).ok(),
                        None => name.strip_prefix('#').and_then(|d| d.parse().ok()),
                    };
                    code.and_then(char::from_u32)
                }
            };
            ch.map_or_else(|| c[0].to_string(), String::from)
        })
        .into_owned()
}

/// Decoded, trimmed, capped at `max` chars; `None` when blank.
fn clean(raw: &str, max: usize) -> Option<String> {
    let text = decode_entities(raw);
    let text = text.trim();
    (!text.is_empty()).then(|| text.chars().take(max).collect())
}

/// Card data from a page's HTML. Pure: no network; the image stays an absolute URL.
fn parse_card(html: &str, base: &str) -> Card {
    let base_url = Url::parse(base).ok();
    let host = base_url
        .as_ref()
        .and_then(|u| u.host_str())
        .unwrap_or_default()
        .to_string();
    // First value of each `property`/`name` wins, as browsers and unfurlers do.
    let mut metas: Vec<(String, String)> = Vec::new();
    for tag in META.find_iter(html) {
        let (mut key, mut content) = (None, None);
        for a in ATTR.captures_iter(tag.as_str()) {
            let value = a
                .get(2)
                .or(a.get(3))
                .or(a.get(4))
                .map_or("", |m| m.as_str());
            match a[1].to_ascii_lowercase().as_str() {
                "property" | "name" => key = Some(value.to_ascii_lowercase()),
                "content" => content = Some(value.to_string()),
                _ => {}
            }
        }
        if let (Some(k), Some(c)) = (key, content) {
            metas.push((k, c));
        }
    }
    let meta = |key: &str, max: usize| {
        metas
            .iter()
            .filter(|(k, _)| k == key)
            .find_map(|(_, v)| clean(v, max))
    };
    let title = meta("og:title", TITLE_MAX)
        .or_else(|| TITLE.captures(html).and_then(|c| clean(&c[1], TITLE_MAX)))
        .unwrap_or_else(|| host.clone());
    let description = meta("og:description", DESCRIPTION_MAX)
        .or_else(|| meta("description", DESCRIPTION_MAX))
        .unwrap_or_default();
    let image = meta("og:image", usize::MAX)
        .and_then(|src| base_url.as_ref()?.join(&src).ok())
        .filter(|u| matches!(u.scheme(), "http" | "https"))
        .map(String::from);
    Card {
        title,
        description,
        site: meta("og:site_name", TITLE_MAX).unwrap_or(host),
        image,
        url: base.to_string(),
    }
}

/// The image as a `data:` URL, or `None` if it is not a small png/jpeg/gif/webp.
fn image_data_url(url: &str, deadline: Instant) -> Option<String> {
    let (_, content_type, bytes) = safe_get_until(url, IMAGE_CAP, deadline)
        .map_err(|e| eprintln!("embed image failed for {}: {e}", loggable(url)))
        .ok()?;
    data_url(&content_type, &bytes)
}

/// `bytes` as a `data:` URL, or `None` if they are not a whole png/jpeg/gif/webp.
fn data_url(content_type: &str, bytes: &[u8]) -> Option<String> {
    let mime = content_type.split(';').next()?.trim().to_ascii_lowercase();
    // A body that fills the cap was probably cut: a broken image is worse than none.
    if bytes.len() >= IMAGE_CAP
        || !matches!(
            mime.as_str(),
            "image/png" | "image/jpeg" | "image/gif" | "image/webp"
        )
    {
        return None;
    }
    let data = base64::engine::general_purpose::STANDARD.encode(bytes);
    Some(format!("data:{mime};base64,{data}"))
}

/// True for an HTML page, or a response without a type; other bodies are not parsed.
fn is_page(content_type: &str) -> bool {
    let mime = content_type.split(';').next().unwrap_or("").trim();
    mime.is_empty()
        || mime.eq_ignore_ascii_case("text/html")
        || mime.eq_ignore_ascii_case("application/xhtml+xml")
}

/// The `charset=` value in a header or a `<meta>` content attribute.
fn charset_param(s: &str) -> Option<&str> {
    let lower = s.to_ascii_lowercase();
    let at = lower.find("charset=")? + "charset=".len();
    let v = s[at..].trim_start_matches(['"', '\'', ' ']);
    Some(&v[..v.find(['"', '\'', ';', ' ', '>', '/']).unwrap_or(v.len())])
}

/// The page as text: BOM, then the header's charset, then a `<meta>` in the first
/// 1 KB, then UTF-8. Old sites still send ISO-8859-1 / windows-1252.
fn decode_page(content_type: &str, body: &[u8]) -> String {
    let head = String::from_utf8_lossy(&body[..body.len().min(1024)]);
    let label = charset_param(content_type).or_else(|| {
        let lower = head.to_ascii_lowercase();
        let meta = lower.find("<meta")?;
        // The ASCII lowercasing keeps byte offsets, so `head` can be sliced with them.
        lower[meta..]
            .contains("charset")
            .then(|| charset_param(&head[meta..]))?
    });
    let encoding = label
        .and_then(|l| encoding_rs::Encoding::for_label(l.as_bytes()))
        .unwrap_or(encoding_rs::UTF_8);
    encoding.decode(body).0.into_owned()
}

fn fetch_card(url: &str) -> Result<Card, FetchError> {
    // Page and image share one 8 s budget.
    let deadline = Instant::now() + TIMEOUT;
    let (final_url, content_type, body) = safe_get_until(url, HTML_CAP, deadline)?;
    Ok(card_from(&final_url, &content_type, &body, |img| {
        image_data_url(img, deadline)
    }))
}

/// The card for a fetched response; `fetch_image` turns the page's image URL into a `data:` URL.
fn card_from(
    final_url: &str,
    content_type: &str,
    body: &[u8],
    fetch_image: impl FnOnce(&str) -> Option<String>,
) -> Card {
    // A direct image link (a video thumbnail) is its own card image.
    if let Some(image) = data_url(content_type, body) {
        return Card {
            image: Some(image),
            ..parse_card("", final_url)
        };
    }
    // A file that is not a page (zip, video…) gets the plain card: title = host.
    let html = if is_page(content_type) {
        decode_page(content_type, body)
    } else {
        String::new()
    };
    let mut card = parse_card(&html, final_url);
    card.image = card.image.and_then(|img| fetch_image(&img));
    card
}

const UNAVAILABLE: &str = "Anteprima non disponibile";
const GIST_MAX_AGE: Duration = Duration::from_secs(24 * 60 * 60);
const GIST_FILE_CAP: usize = 200 * 1024;

/// Link card for `url`, from the disk cache when fresher than 7 days.
#[tauri::command]
pub async fn embed_card(app: AppHandle, url: String) -> Result<Card, String> {
    // Blocking I/O goes to the blocking pool: on an async worker it would stall other IPC.
    tauri::async_runtime::spawn_blocking(move || {
        let fetch = || {
            fetch_card(&url).inspect_err(|e| {
                eprintln!("embed card failed for {}: {e}", loggable(&url));
            })
        };
        fresh_or_fetch(cache_path(&app, "card", &url), CARD_MAX_AGE, fetch)
            .map_err(|_| UNAVAILABLE.to_string())
    })
    .await
    .map_err(|e| {
        eprintln!("embed card task failed: {e}");
        UNAVAILABLE.to_string()
    })?
}

#[derive(Serialize, Deserialize)]
pub struct GistFile {
    name: String,
    language: Option<String>,
    content: String,
    truncated: bool,
    /// The API sends no content for binary files. Default: caches written before this field.
    #[serde(default)]
    binary: bool,
}

#[derive(Deserialize)]
struct ApiGist {
    files: std::collections::BTreeMap<String, ApiGistFile>,
}

#[derive(Deserialize)]
struct ApiGistFile {
    language: Option<String>,
    content: Option<String>,
    truncated: Option<bool>,
}

/// Gist ids are hex (new ones 32 digits, old ones decimal); the id goes into an API path.
fn is_gist_id(id: &str) -> bool {
    (1..=64).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_hexdigit())
}

fn parse_gist(json: &[u8]) -> Result<Vec<GistFile>, FetchError> {
    let gist: ApiGist = serde_json::from_slice(json).map_err(|e| FetchError::Net(e.to_string()))?;
    Ok(gist
        .files
        .into_iter()
        .map(|(name, f)| {
            let binary = f.content.is_none();
            let mut content = f.content.unwrap_or_default();
            let mut truncated = f.truncated.unwrap_or(false);
            if content.len() > GIST_FILE_CAP {
                let mut end = GIST_FILE_CAP;
                while !content.is_char_boundary(end) {
                    end -= 1;
                }
                content.truncate(end);
                truncated = true;
            }
            GistFile {
                name,
                language: f.language,
                content,
                truncated,
                binary,
            }
        })
        .collect())
}

fn fetch_gist(id: &str) -> Result<Vec<GistFile>, FetchError> {
    let (_, _, body) = safe_get_accepting(
        &format!("https://api.github.com/gists/{id}"),
        HTML_CAP,
        Some("application/vnd.github+json"),
        Instant::now() + TIMEOUT,
    )?;
    // Cut at the cap means the JSON is incomplete.
    if body.len() >= HTML_CAP {
        return Err(FetchError::Net("gist response too large".into()));
    }
    parse_gist(&body)
}

/// The files of gist `id` from the GitHub API, from the disk cache when fresher than a day.
#[tauri::command]
pub async fn embed_gist(app: AppHandle, id: String) -> Result<Vec<GistFile>, String> {
    if !is_gist_id(&id) {
        return Err(UNAVAILABLE.to_string());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let fetch = || {
            fetch_gist(&id).inspect_err(|e| {
                eprintln!("embed gist {id} failed: {e}");
            })
        };
        fresh_or_fetch(cache_path(&app, "gist", &id), GIST_MAX_AGE, fetch)
            .map_err(|_| UNAVAILABLE.to_string())
    })
    .await
    .map_err(|e| {
        eprintln!("embed gist task failed: {e}");
        UNAVAILABLE.to_string()
    })?
}

const POST_MAX_AGE: Duration = Duration::from_secs(7 * 24 * 60 * 60);
const POST_TEXT_CAP: usize = 2000;

#[derive(Serialize, Deserialize)]
pub struct Post {
    author: String,
    handle: String,
    text: String,
    date: String,
    url: String,
}

#[derive(Deserialize)]
struct Oembed {
    author_name: Option<String>,
    author_url: Option<String>,
    html: String,
}

static POST_PATH: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^/[A-Za-z0-9_]{1,50}/status/[0-9]{1,25}/?$").unwrap());
static P_BLOCK: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?is)<p\b[^>]*>(.*?)</p\s*>").unwrap());
static ANCHOR: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?is)<a\b[^>]*>(.*?)</a\s*>").unwrap());
static BR: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)<br\s*/?>").unwrap());
static TAG: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?s)<[^>]*>").unwrap());

/// `https://(www.|mobile.)?(twitter|x).com/<user>/status/<digits>` as a clean URL (no query).
fn post_url(url: &str) -> Option<String> {
    let url = checked_url(url).ok()?;
    let host = url.host_str()?.to_ascii_lowercase();
    let host = host
        .strip_prefix("www.")
        .or(host.strip_prefix("mobile."))
        .unwrap_or(&host);
    (matches!(host, "twitter.com" | "x.com") && POST_PATH.is_match(url.path()))
        .then(|| format!("https://{host}{}", url.path()))
}

/// Plain text of an HTML fragment: `<br>` becomes a newline, other tags are dropped.
fn html_text(html: &str) -> String {
    let text = BR.replace_all(html, "\n");
    decode_entities(&TAG.replace_all(&text, ""))
        .trim()
        .to_string()
}

fn parse_oembed_post(json: &[u8], url: &str) -> Result<Post, FetchError> {
    let o: Oembed = serde_json::from_slice(json).map_err(|e| FetchError::Net(e.to_string()))?;
    let text = P_BLOCK
        .captures(&o.html)
        .map(|c| html_text(&c[1]))
        .unwrap_or_default();
    if text.is_empty() {
        return Err(FetchError::Net("post without text".into()));
    }
    let handle = o
        .author_url
        .as_deref()
        .and_then(|u| u.trim_end_matches('/').rsplit('/').next())
        .filter(|h| !h.is_empty())
        .map_or_else(String::new, |h| format!("@{h}"));
    let date = ANCHOR
        .captures_iter(&o.html)
        .last()
        .map(|c| html_text(&c[1]))
        .unwrap_or_default();
    Ok(Post {
        author: o.author_name.unwrap_or_default().trim().to_string(),
        handle,
        text: text.chars().take(POST_TEXT_CAP).collect(),
        date,
        url: url.to_string(),
    })
}

fn fetch_post(url: &str) -> Result<Post, FetchError> {
    let mut api = Url::parse("https://publish.twitter.com/oembed").expect("static URL");
    api.query_pairs_mut()
        .append_pair("url", url)
        .append_pair("omit_script", "1")
        .append_pair("dnt", "true");
    let (_, _, body) = safe_get_accepting(
        api.as_str(),
        HTML_CAP,
        Some("application/json"),
        Instant::now() + TIMEOUT,
    )?;
    // Cut at the cap means the JSON is incomplete.
    if body.len() >= HTML_CAP {
        return Err(FetchError::Net("post response too large".into()));
    }
    parse_oembed_post(&body, url)
}

/// An X post through X's official oEmbed endpoint, from the disk cache when fresher than 7 days.
#[tauri::command]
pub async fn embed_post(app: AppHandle, url: String) -> Result<Post, String> {
    let Some(url) = post_url(&url) else {
        return Err(UNAVAILABLE.to_string());
    };
    tauri::async_runtime::spawn_blocking(move || {
        // The URL has no query string, so it can be logged.
        let fetch = || {
            fetch_post(&url).inspect_err(|e| {
                eprintln!("embed post {url} failed: {e}");
            })
        };
        fresh_or_fetch(cache_path(&app, "post", &url), POST_MAX_AGE, fetch)
            .map_err(|_| UNAVAILABLE.to_string())
    })
    .await
    .map_err(|e| {
        eprintln!("embed post task failed: {e}");
        UNAVAILABLE.to_string()
    })?
}

const PDF_CAP: usize = 20 * 1024 * 1024;
const PDF_MAX_AGE: Duration = Duration::from_secs(7 * 24 * 60 * 60);

/// A whole PDF: the server says so, the bytes say so, and it was not cut at the cap.
fn check_pdf(content_type: &str, body: &[u8]) -> Result<(), FetchError> {
    let mime = content_type.split(';').next().unwrap_or("").trim();
    if !mime.eq_ignore_ascii_case("application/pdf") || !body.starts_with(b"%PDF-") {
        return Err(FetchError::Net("not a PDF".into()));
    }
    if body.len() >= PDF_CAP {
        return Err(FetchError::Net("PDF too large".into()));
    }
    Ok(())
}

/// 20 MB in 8 s needs ~20 Mbit/s: PDFs get longer, so slow lines still show them.
const PDF_TIMEOUT: Duration = Duration::from_secs(30);

fn fetch_pdf(url: &str, path: &Path) -> Result<(), FetchError> {
    let (_, content_type, body) = safe_get_until(url, PDF_CAP, Instant::now() + PDF_TIMEOUT)?;
    check_pdf(&content_type, &body)?;
    write_whole(path, &body).map_err(|e| FetchError::Net(e.to_string()))
}

/// Write then rename: the viewer never sees a half-written file.
fn write_whole(path: &Path, body: &[u8]) -> io::Result<()> {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    // One temp file per call: two loads of the same PDF at once must not
    // rename each other's file away.
    let n = NEXT.fetch_add(1, Ordering::Relaxed);
    let tmp = path.with_extension(format!("{}-{n}.part", std::process::id()));
    let written = fs::write(&tmp, body).and_then(|()| fs::rename(&tmp, path));
    if written.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    written
}

/// Runs `fetch`; if it fails but an older copy is on disk, that copy is still good.
fn refresh_pdf(
    path: &Path,
    fetch: impl FnOnce() -> Result<(), FetchError>,
) -> Result<(), FetchError> {
    fetch().or_else(|e| if path.is_file() { Ok(()) } else { Err(e) })
}

/// A remote PDF downloaded into the embeds cache (reused for 7 days); returns its
/// absolute path, which is the only file this call opens to the asset protocol.
#[tauri::command]
pub async fn embed_pdf(app: AppHandle, url: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = cache_path(&app, "pdf", &url)
            .ok_or_else(|| UNAVAILABLE.to_string())?
            .with_extension("pdf");
        if !is_fresh(&path, PDF_MAX_AGE) {
            let fetch = || {
                fetch_pdf(&url, &path).inspect_err(|e| {
                    eprintln!("embed pdf failed for {}: {e}", loggable(&url));
                })
            };
            refresh_pdf(&path, fetch).map_err(|_| UNAVAILABLE.to_string())?;
        }
        // The asset protocol compares canonical paths.
        let path = path.canonicalize().map_err(|e| {
            eprintln!("embed pdf cache unreadable: {e}");
            UNAVAILABLE.to_string()
        })?;
        app.asset_protocol_scope().allow_file(&path).map_err(|e| {
            eprintln!("embed pdf scope failed: {e}");
            UNAVAILABLE.to_string()
        })?;
        Ok(path.to_string_lossy().into_owned())
    })
    .await
    .map_err(|e| {
        eprintln!("embed pdf task failed: {e}");
        UNAVAILABLE.to_string()
    })?
}

/// Copies `rel`, a whole PDF inside `root`, to `dest_for(<its canonical path>)`
/// and returns the copy. The frame loads the copy, never the vault file: the
/// asset protocol sniffs the bytes on every request, so a vault file swapped
/// for HTML after the check would run scripts able to read the whole vault.
fn vault_pdf_copy(
    root: &Path,
    rel: &str,
    dest_for: impl FnOnce(&Path) -> Option<PathBuf>,
) -> Result<PathBuf, String> {
    if rel.is_empty() || Path::new(rel).is_absolute() {
        return Err("Percorso non valido".into());
    }
    crate::vault::reject_traversal(rel)?;
    let root = root.canonicalize().map_err(|e| e.to_string())?;
    // Follows symlinks: one that leads out of the vault is refused here.
    let src = root.join(rel).canonicalize().map_err(|e| e.to_string())?;
    if !src.starts_with(&root) {
        return Err("Percorso fuori dal vault".into());
    }
    // Before opening: opening a FIFO named x.pdf would block forever.
    let meta = fs::metadata(&src).map_err(|e| e.to_string())?;
    if !meta.is_file() || meta.len() >= PDF_CAP as u64 {
        return Err("not a PDF".into());
    }
    let dest = dest_for(&src).ok_or("no cache dir")?;
    let copied = fs::metadata(&dest).ok();
    let fresh = copied.is_some_and(|c| {
        c.len() == meta.len() && matches!((c.modified(), meta.modified()), (Ok(c), Ok(m)) if c >= m)
    });
    if !fresh {
        // The bytes checked are the bytes written: one read from one handle.
        let mut body = Vec::new();
        fs::File::open(&src)
            .and_then(|f| f.take(PDF_CAP as u64).read_to_end(&mut body))
            .map_err(|e| e.to_string())?;
        check_pdf("application/pdf", &body).map_err(|e| e.to_string())?;
        write_whole(&dest, &body).map_err(|e| e.to_string())?;
    }
    Ok(dest)
}

/// A PDF of the open vault, copied by `vault_pdf_copy` into the embeds cache;
/// returns the copy's path, the only file this call opens to the asset protocol.
#[tauri::command]
pub async fn vault_pdf(app: AppHandle, path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = crate::vault::current_asset_vault().ok_or_else(|| UNAVAILABLE.to_string())?;
        let dest_for = |src: &Path| {
            cache_path(&app, "vault-pdf", &src.to_string_lossy()).map(|p| p.with_extension("pdf"))
        };
        let copy = vault_pdf_copy(&root, &path, dest_for)
            // The asset protocol compares canonical paths.
            .and_then(|p| p.canonicalize().map_err(|e| e.to_string()))
            .map_err(|e| {
                eprintln!("vault pdf refused: {e}");
                UNAVAILABLE.to_string()
            })?;
        app.asset_protocol_scope().allow_file(&copy).map_err(|e| {
            eprintln!("vault pdf scope failed: {e}");
            UNAVAILABLE.to_string()
        })?;
        Ok(copy.to_string_lossy().into_owned())
    })
    .await
    .map_err(|e| {
        eprintln!("vault pdf task failed: {e}");
        UNAVAILABLE.to_string()
    })?
}

#[cfg(test)]
mod tests {

    #[test]
    fn card_from_handles_images_pages_and_other_files() {
        let no_fetch = |_: &str| -> Option<String> { panic!("no image request expected") };
        // A direct image link is its own image, with no second request.
        let c = card_from(
            "https://i.ytimg.com/vi/x/hq.jpg",
            "image/jpeg",
            b"jpg",
            no_fetch,
        );
        assert_eq!(c.image.as_deref(), Some("data:image/jpeg;base64,anBn"));
        assert_eq!(c.title, "i.ytimg.com");
        // A page: its og:image, made absolute, goes to the image fetch.
        let page = [
            &br#"<meta property="og:title" content="Caff"#[..],
            b"\xe8",
            br#""><meta property="og:image" content="/a.png">"#,
        ]
        .concat();
        let mut asked = String::new();
        let c = card_from("https://ex.it/p", "text/html; charset=latin1", &page, |u| {
            asked = u.to_string();
            Some("data:image/png;base64,AA==".into())
        });
        assert_eq!(asked, "https://ex.it/a.png");
        assert_eq!(c.title, "Caffè");
        assert_eq!(c.image.as_deref(), Some("data:image/png;base64,AA=="));
        // An image the fetch refuses leaves the card without one.
        assert_eq!(
            card_from("https://ex.it/p", "text/html", &page, |_| None).image,
            None
        );
        // A zip is not read: plain card with the host.
        let c = card_from("https://ex.it/f.zip", "application/zip", &page, no_fetch);
        assert_eq!((c.title.as_str(), c.image), ("ex.it", None));
    }

    #[test]
    fn tunnels_and_documentation_ranges_are_not_public() {
        let ip = |s: &str| s.parse::<IpAddr>().unwrap();
        // 6to4 carries the IPv4 in segments 1-2: a private one is refused, a public one allowed.
        assert!(!is_public(ip("2002:7f00:1::1")));
        assert!(!is_public(ip("2002:c0a8:101::1")));
        assert!(is_public(ip("2002:5db8:d822::1")));
        // Teredo, documentation and discard-only prefixes.
        assert!(!is_public(ip("2001:0:4136:e378::1")));
        assert!(!is_public(ip("2001:db8::1")));
        assert!(!is_public(ip("100::1")));
        assert!(!is_public(ip("192.0.2.1")));
        assert!(!is_public(ip("198.51.100.7")));
        assert!(!is_public(ip("203.0.113.9")));
        // Ordinary public addresses still pass.
        assert!(is_public(ip("2606:4700::1111")));
        assert!(is_public(ip("2001:4860:4860::8888")));
        assert!(is_public(ip("93.184.216.34")));
    }

    #[test]
    fn pages_are_decoded_with_their_charset() {
        // "Caffè €" in windows-1252: è = 0xE8, € = 0x80.
        let latin = b"<title>Caff\xe8 \x80</title>";
        assert_eq!(
            decode_page("text/html; charset=ISO-8859-1", latin),
            "<title>Caffè €</title>"
        );
        assert_eq!(
            decode_page("text/html;charset=\"windows-1252\"", latin),
            "<title>Caffè €</title>"
        );
        let meta = b"<meta charset=\"iso-8859-1\"><title>Caff\xe8</title>";
        assert!(decode_page("text/html", meta).ends_with("<title>Caffè</title>"));
        let equiv = b"<meta http-equiv=\"Content-Type\" content=\"text/html; charset=windows-1252\"><p>\xe8";
        assert!(decode_page("", equiv).ends_with("<p>è"));
        // The header wins over the page; no hint means UTF-8; a BOM wins over both.
        assert_eq!(
            decode_page(
                "text/html; charset=utf-8",
                "<meta charset=latin1>è".as_bytes()
            ),
            "<meta charset=latin1>è"
        );
        assert_eq!(decode_page("text/html", "Caffè".as_bytes()), "Caffè");
        assert_eq!(
            decode_page("text/html; charset=latin1", b"\xef\xbb\xbfCaff\xc3\xa8"),
            "Caffè"
        );
        // An unknown label falls back to UTF-8, never fails.
        assert_eq!(decode_page("text/html; charset=bogus", "è".as_bytes()), "è");
        assert_eq!(decode_page("text/html", b""), "");
    }

    #[test]
    fn redirects_may_not_downgrade_https_to_http() {
        let https = Url::parse("https://a.example/x").unwrap();
        assert!(matches!(
            next_hop(&https, "http://a.example/y"),
            Err(FetchError::BadUrl)
        ));
        assert_eq!(
            next_hop(&https, "/y").unwrap().as_str(),
            "https://a.example/y"
        );
        let http = Url::parse("http://a.example/x").unwrap();
        assert_eq!(
            next_hop(&http, "https://b.example/").unwrap().as_str(),
            "https://b.example/"
        );
        assert_eq!(
            next_hop(&http, "http://b.example/").unwrap().as_str(),
            "http://b.example/"
        );
        assert!(matches!(
            next_hop(&https, "file:///etc/passwd"),
            Err(FetchError::BadUrl)
        ));
    }

    #[test]
    fn only_html_pages_are_parsed() {
        assert!(is_page("text/html; charset=utf-8"));
        assert!(is_page("application/xhtml+xml"));
        assert!(is_page("TEXT/HTML"));
        // Some servers send no type at all: still worth a look.
        assert!(is_page(""));
        assert!(!is_page("application/zip"));
        assert!(!is_page("application/octet-stream"));
        assert!(!is_page("video/mp4"));
    }

    #[test]
    fn the_card_image_shares_the_page_deadline() {
        // A spent deadline stops the image before any connection.
        let spent = Instant::now();
        assert_eq!(image_data_url("https://example.com/a.png", spent), None);
    }

    #[test]
    fn vault_pdf_copies_are_removed_and_other_kinds_kept() {
        let dir = std::env::temp_dir().join(format!("foxnote-forget-{}", std::process::id()));
        let copy = dir.join("embeds/vault-pdf/0123.pdf");
        let card = dir.join("embeds/card/0123.json");
        for f in [&copy, &card] {
            fs::create_dir_all(f.parent().unwrap()).unwrap();
            fs::write(f, b"x").unwrap();
        }
        remove_vault_pdf_copies(&dir);
        assert!(!copy.exists());
        assert!(card.exists());
        // Nothing to remove is not an error.
        remove_vault_pdf_copies(&dir);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn prune_old_removes_only_files_past_the_age() {
        let dir = std::env::temp_dir().join(format!("foxnote-prune-{}", std::process::id()));
        let kind = dir.join("card");
        fs::create_dir_all(&kind).unwrap();
        let old = kind.join("old.json");
        let new = kind.join("new.json");
        fs::write(&old, b"{}").unwrap();
        fs::write(&new, b"{}").unwrap();
        let long_ago = std::time::SystemTime::now() - Duration::from_secs(40 * 24 * 60 * 60);
        fs::File::options()
            .write(true)
            .open(&old)
            .unwrap()
            .set_modified(long_ago)
            .unwrap();
        prune_old(&dir, CACHE_MAX_AGE);
        assert!(!old.exists());
        assert!(new.exists());
        // A missing cache directory is not an error.
        prune_old(&dir.join("missing"), CACHE_MAX_AGE);
        fs::remove_dir_all(&dir).unwrap();
    }
    use super::*;
    use std::io::Write;

    const BASE: &str = "https://example.com/a/page?x=1";

    #[test]
    fn reads_open_graph_tags() {
        let html = r#"<html><head>
            <meta property="og:title" content="OG title">
            <meta content='OG desc' property='og:description' />
            <meta property="og:site_name" content="Site">
            <meta property="og:image" content="https://cdn.example.com/i.png">
            <title>Fallback</title></head></html>"#;
        let c = parse_card(html, BASE);
        assert_eq!(c.title, "OG title");
        assert_eq!(c.description, "OG desc");
        assert_eq!(c.site, "Site");
        assert_eq!(c.image.as_deref(), Some("https://cdn.example.com/i.png"));
        assert_eq!(c.url, BASE);
    }

    #[test]
    fn falls_back_to_title_description_and_host() {
        let html = r#"<head><TITLE> Plain
            title </TITLE><meta name="Description" content="Plain desc"></head>"#;
        let c = parse_card(html, BASE);
        assert_eq!(c.title, "Plain\n            title");
        assert_eq!(c.description, "Plain desc");
        assert_eq!(c.site, "example.com");
        assert_eq!(c.image, None);
    }

    #[test]
    fn resolves_relative_image_against_base() {
        let html = r#"<meta property="og:image" content="../img/x.jpg">"#;
        assert_eq!(
            parse_card(html, BASE).image.as_deref(),
            Some("https://example.com/img/x.jpg")
        );
        let html = r#"<meta property="og:image" content="//cdn.example.org/y.png">"#;
        assert_eq!(
            parse_card(html, BASE).image.as_deref(),
            Some("https://cdn.example.org/y.png")
        );
    }

    #[test]
    fn decodes_entities() {
        let html = r#"<meta property="og:title" content="Tom &amp; Jerry&#39;s &quot;show&quot; &#x41;&lt;3">"#;
        assert_eq!(parse_card(html, BASE).title, r#"Tom & Jerry's "show" A<3"#);
    }

    #[test]
    fn trims_and_caps_on_char_boundaries() {
        let long_title = "é".repeat(300);
        let long_desc = "🦊".repeat(600);
        let html = format!(
            r#"<meta property="og:title" content="  {long_title}  "><meta property="og:description" content="{long_desc}">"#
        );
        let c = parse_card(&html, BASE);
        assert_eq!(c.title.chars().count(), 200);
        assert!(c.title.starts_with('é'));
        assert_eq!(c.description.chars().count(), 500);
    }

    #[test]
    fn script_in_title_stays_literal() {
        let c = parse_card("<title><script>alert(1)</script></title>", BASE);
        assert_eq!(c.title, "<script>alert(1)</script>");
        let c = parse_card(
            r#"<meta property="og:title" content="&lt;script&gt;x&lt;/script&gt;">"#,
            BASE,
        );
        assert_eq!(c.title, "<script>x</script>");
    }

    #[test]
    fn empty_html_uses_host() {
        let c = parse_card("", BASE);
        assert_eq!(c.title, "example.com");
        assert_eq!(c.site, "example.com");
        assert_eq!(c.description, "");
        assert_eq!(c.image, None);
    }

    #[test]
    fn blank_og_values_fall_back() {
        let html = r#"<meta property="og:title" content="   "><title>Real</title>"#;
        assert_eq!(parse_card(html, BASE).title, "Real");
    }

    #[test]
    fn non_public_addresses_are_refused() {
        for ip in [
            "127.0.0.1",
            "10.0.0.1",
            "172.16.0.1",
            "192.168.1.1",
            "169.254.169.254",
            "0.0.0.0",
            "100.64.0.1",
            "224.0.0.1",
            "255.255.255.255",
            "::1",
            "::",
            "fe80::1",
            "fc00::1",
            "ff02::1",
            "::ffff:127.0.0.1",
            "::ffff:10.0.0.1",
            "64:ff9b::7f00:1",
            "64:ff9b::a00:1",
            "::7f00:1",
        ] {
            assert!(!is_public(ip.parse().unwrap()), "{ip} must be refused");
        }
    }

    #[test]
    fn public_addresses_are_allowed() {
        for ip in [
            "93.184.215.14",
            "2606:4700::1111",
            "8.8.8.8",
            "64:ff9b::5db8:d70e",
        ] {
            assert!(is_public(ip.parse().unwrap()), "{ip} must be allowed");
        }
    }

    #[test]
    fn safe_get_refuses_bad_schemes_and_private_hosts_without_connecting() {
        for url in [
            "file:///etc/passwd",
            "ftp://example.com/",
            "not a url",
            "data:,x",
        ] {
            assert!(
                matches!(
                    safe_get_until(url, 10, Instant::now() + TIMEOUT),
                    Err(FetchError::BadUrl)
                ),
                "{url}"
            );
        }
        // Literal IPs need no DNS; 2130706433 is 127.0.0.1 written as one number.
        for url in [
            "http://127.0.0.1:9/",
            "http://[::1]:9/",
            "http://2130706433/",
            "http://169.254.169.254/latest/meta-data/",
            "https://[::ffff:10.0.0.1]/",
        ] {
            assert!(
                matches!(
                    safe_get_until(url, 10, Instant::now() + TIMEOUT),
                    Err(FetchError::Blocked)
                ),
                "{url}"
            );
        }
    }

    #[test]
    fn loggable_drops_query_fragment_and_credentials() {
        assert_eq!(
            loggable("https://user:pw@example.com/p/a?token=secret#frag"),
            "https://example.com/p/a"
        );
        assert_eq!(loggable("%%"), "<invalid url>");
    }

    #[test]
    fn cache_files_round_trip_and_expire() {
        let dir = std::env::temp_dir().join(format!("foxnote-unfurl-{}", std::process::id()));
        let path = dir.join("embeds/card/x.json");
        let card = parse_card("<title>Cached 🦊</title>", BASE);
        write_json(&path, &card).unwrap();
        assert_eq!(read_fresh::<Card>(&path, CARD_MAX_AGE), Some(card));
        assert_eq!(read_fresh::<Card>(&path, Duration::ZERO), None);
        fs::write(&path, "{not json").unwrap();
        assert_eq!(read_fresh::<Card>(&path, CARD_MAX_AGE), None);
        assert_eq!(
            read_fresh::<Card>(&dir.join("missing.json"), CARD_MAX_AGE),
            None
        );
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    #[ignore = "needs the network"]
    fn live_example_com() {
        let card = fetch_card("https://example.com").unwrap();
        assert_eq!(card.title, "Example Domain");
    }

    #[test]
    fn data_url_keeps_only_whole_small_images() {
        assert_eq!(
            data_url("image/JPEG; charset=binary", b"abc").as_deref(),
            Some("data:image/jpeg;base64,YWJj")
        );
        assert!(data_url("image/png", b"\x89PNG").is_some());
        assert_eq!(data_url("text/html", b"<html>"), None);
        assert_eq!(data_url("image/svg+xml", b"<svg/>"), None);
        assert_eq!(data_url("", b"abc"), None);
        assert_eq!(data_url("image/png", &vec![0; IMAGE_CAP]), None);
    }

    #[test]
    fn deadline_leaves_the_remaining_time_then_times_out() {
        let left = remaining(Instant::now() + Duration::from_secs(5)).unwrap();
        assert!(left <= Duration::from_secs(5) && left > Duration::from_secs(4));
        assert!(matches!(
            remaining(Instant::now()),
            Err(FetchError::Timeout)
        ));
        let past = Instant::now() - Duration::from_secs(1);
        assert!(matches!(remaining(past), Err(FetchError::Timeout)));
    }

    #[test]
    fn is_gist_id_accepts_only_hex_ids_that_are_safe_in_a_path() {
        for ok in [
            "6cad326836d38bd3a7ae",
            "6cad326836d38bd3a7ae6cad326836d3",
            "12345",
            "ABCdef0",
        ] {
            assert!(is_gist_id(ok), "{ok}");
        }
        let too_long = "a".repeat(65);
        for bad in [
            "",
            "..",
            "a/b",
            "abc%2f",
            "abc?x",
            "abc#x",
            "abc.js",
            " abc",
            "abc\n",
            "ｂａｃ",
            "ａbc",
            "xyz",
            &too_long,
        ] {
            assert!(!is_gist_id(bad), "{bad:?}");
        }
        assert!(is_gist_id(&"a".repeat(64)));
    }

    #[test]
    fn parse_gist_reads_files_and_caps_content() {
        // One ASCII byte then 3-byte chars: the cap falls inside a character.
        let big = format!("a{}", "€".repeat(GIST_FILE_CAP));
        let json = serde_json::json!({"files": {
            "b.rb": {"language": "Ruby", "content": "puts 1", "truncated": false},
            "a.txt": {"language": null, "content": big, "truncated": false},
            "c.md": {"language": "Markdown", "content": "x", "truncated": true},
            "d.bin": {"language": null}
        }})
        .to_string();
        let files = parse_gist(json.as_bytes()).unwrap();
        let names: Vec<_> = files.iter().map(|f| f.name.as_str()).collect();
        assert_eq!(names, ["a.txt", "b.rb", "c.md", "d.bin"]);
        assert!(files[0].truncated);
        assert!(files[0].content.len() < GIST_FILE_CAP);
        assert_eq!(files[0].content.len(), 1 + 3 * ((GIST_FILE_CAP - 1) / 3));
        assert!(files[0].content[1..].chars().all(|c| c == '€'));
        assert_eq!(files[1].language.as_deref(), Some("Ruby"));
        assert!(!files[1].truncated);
        assert!(files[2].truncated);
        assert_eq!(files[3].content, "");
        // No content from the API: a binary file, not an empty one.
        assert!(files[3].binary);
        assert!(!files[1].binary);
    }

    #[test]
    fn parse_gist_rejects_garbage() {
        assert!(parse_gist(b"<html>").is_err());
        assert!(parse_gist(br#"{"message":"Not Found"}"#).is_err());
    }

    const OEMBED: &str = r#"{"url":"https://twitter.com/jack/status/20","author_name":"jack","author_url":"https://twitter.com/jack","html":"<blockquote class=\"twitter-tweet\"><p lang=\"en\" dir=\"ltr\">just setting up my twttr &amp; <a href=\"https://t.co/x\">pic.twitter.com/x</a><br>second &lt;b&gt;line&lt;/b&gt;</p>&mdash; jack (@jack) <a href=\"https://twitter.com/jack/status/20?ref_src=twsrc%5Etfw\">March 21, 2006</a></blockquote>\n"}"#;

    #[test]
    fn parse_oembed_post_extracts_the_card_fields() {
        let p = parse_oembed_post(OEMBED.as_bytes(), "https://x.com/jack/status/20").unwrap();
        assert_eq!(p.author, "jack");
        assert_eq!(p.handle, "@jack");
        assert_eq!(
            p.text,
            "just setting up my twttr & pic.twitter.com/x\nsecond <b>line</b>"
        );
        assert_eq!(p.date, "March 21, 2006");
        assert_eq!(p.url, "https://x.com/jack/status/20");
    }

    #[test]
    fn parse_oembed_post_keeps_hostile_text_inert_and_capped() {
        let html = format!(
            "<blockquote><p><script>alert(1)</script>{}</p><a>d</a></blockquote>",
            "é".repeat(5000)
        );
        let json =
            serde_json::json!({"author_name": "a", "author_url": "https://x.com/a/", "html": html})
                .to_string();
        let p = parse_oembed_post(json.as_bytes(), "u").unwrap();
        assert!(p.text.starts_with("alert(1)é"));
        assert_eq!(p.text.chars().count(), POST_TEXT_CAP);
        assert_eq!(p.handle, "@a");
    }

    #[test]
    fn parse_oembed_post_rejects_garbage() {
        assert!(parse_oembed_post(b"<html>", "u").is_err());
        assert!(parse_oembed_post(br#"{"error":"nope"}"#, "u").is_err());
        assert!(parse_oembed_post(br#"{"html":"<blockquote></blockquote>"}"#, "u").is_err());
    }

    #[test]
    fn post_url_accepts_only_status_links_on_x() {
        for url in [
            "https://x.com/jack/status/20",
            "https://twitter.com/jack/status/20?s=20&t=abc",
            "https://www.twitter.com/jack/status/20/",
            "https://mobile.twitter.com/jack/status/20#x",
        ] {
            assert!(post_url(url).is_some(), "{url}");
        }
        assert_eq!(
            post_url("https://twitter.com/jack/status/20?s=1").unwrap(),
            "https://twitter.com/jack/status/20"
        );
        for url in [
            "https://x.com/jack",
            "https://x.com/jack/status/abc",
            "https://x.com/jack/status/20/photo/1",
            "https://evil.com/jack/status/20",
            "https://x.com.evil.com/jack/status/20",
            "http://localhost/jack/status/20",
            "ftp://x.com/jack/status/20",
            "nonsense",
        ] {
            assert_eq!(post_url(url), None, "{url}");
        }
    }

    #[test]
    fn check_pdf_accepts_only_whole_pdfs() {
        assert!(check_pdf("application/pdf", b"%PDF-1.4\n...").is_ok());
        assert!(check_pdf("Application/PDF; charset=binary", b"%PDF-1.7").is_ok());
        // Wrong content type, even with PDF bytes.
        for ct in [
            "text/html",
            "application/octet-stream",
            "",
            "application/pdfx",
        ] {
            assert!(check_pdf(ct, b"%PDF-1.4").is_err(), "{ct}");
        }
        // PDF content type, but not a PDF body.
        for body in [&b"<html>%PDF-"[..], b"", b"%PDF", b"\xff\xfe"] {
            assert!(check_pdf("application/pdf", body).is_err());
        }
        // Cut at the cap: too large, never a half PDF.
        let mut big = b"%PDF-1.4".to_vec();
        big.resize(PDF_CAP, b' ');
        assert!(check_pdf("application/pdf", &big).is_err());
        big.truncate(PDF_CAP - 1);
        assert!(check_pdf("application/pdf", &big).is_ok());
    }

    #[test]
    fn is_fresh_follows_the_modification_time() {
        let dir = std::env::temp_dir().join(format!("foxnote-pdf-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("a.pdf");
        fs::write(&path, b"%PDF-1.4").unwrap();
        assert!(is_fresh(&path, PDF_MAX_AGE));
        assert!(!is_fresh(&path, Duration::ZERO));
        assert!(!is_fresh(&dir.join("missing.pdf"), PDF_MAX_AGE));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn concurrent_writes_to_the_same_copy_both_succeed() {
        let dir = std::env::temp_dir().join(format!("foxnote-race-{}", std::process::id()));
        let dest = dir.join("copy.pdf");
        for _ in 0..200 {
            let barrier = std::sync::Barrier::new(2);
            let results: Vec<io::Result<()>> = std::thread::scope(|s| {
                let a = s.spawn(|| {
                    barrier.wait();
                    write_whole(&dest, b"%PDF-1.4 a")
                });
                let b = s.spawn(|| {
                    barrier.wait();
                    write_whole(&dest, b"%PDF-1.4 b")
                });
                vec![a.join().unwrap(), b.join().unwrap()]
            });
            for r in results {
                r.unwrap();
            }
            let body = fs::read(&dest).unwrap();
            assert!(body == b"%PDF-1.4 a" || body == b"%PDF-1.4 b");
        }
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn stale_pdf_copy_survives_a_failed_refresh() {
        let dir = std::env::temp_dir().join(format!("foxnote-stale-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let old = dir.join("old.pdf");
        fs::write(&old, b"%PDF-1.4").unwrap();
        let fail = || Err(FetchError::Net("offline".into()));
        // Failed refresh with an older copy on disk: keep using the copy.
        assert!(refresh_pdf(&old, fail).is_ok());
        // Failed refresh and nothing on disk: the error surfaces.
        assert!(refresh_pdf(&dir.join("none.pdf"), fail).is_err());
        // A successful refresh is not touched by the fallback.
        assert!(refresh_pdf(&old, || Ok(())).is_ok());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn stale_cache_survives_a_failed_fetch() {
        let dir = std::env::temp_dir().join(format!("foxnote-cache-{}", std::process::id()));
        let path = dir.join("embeds/card/x.json");
        let card = parse_card("<title>Old 🦊</title>", BASE);
        write_json(&path, &card).unwrap();
        let fail = || Err(FetchError::Net("offline".into()));
        // Expired entry and a failed fetch: the old copy is still shown.
        assert_eq!(
            fresh_or_fetch(Some(path.clone()), Duration::ZERO, fail).ok(),
            Some(card)
        );
        // Nothing cached: the error surfaces.
        assert!(fresh_or_fetch::<Card>(Some(dir.join("none.json")), Duration::ZERO, fail).is_err());
        // A successful fetch wins over the stale copy and replaces it.
        let new = parse_card("<title>New</title>", BASE);
        let fetched = fresh_or_fetch(Some(path.clone()), Duration::ZERO, || Ok(new.clone()));
        assert_eq!(fetched.ok().as_ref(), Some(&new));
        assert_eq!(read_fresh::<Card>(&path, CARD_MAX_AGE), Some(new));
        fs::remove_dir_all(&dir).unwrap();
    }

    /// A vault in a fresh temp dir, plus a folder next to it (outside the vault).
    fn vault_for(name: &str) -> (PathBuf, PathBuf) {
        let base = std::env::temp_dir().join(format!("foxnote-vpdf-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let vault = base.join("vault");
        fs::create_dir_all(vault.join("docs")).unwrap();
        fs::create_dir_all(base.join("outside")).unwrap();
        (base, vault)
    }

    /// `vault_pdf_copy` with the copy going to `<base>/cache/copy.pdf`.
    fn copy(base: &Path, vault: &Path, rel: &str) -> Result<PathBuf, String> {
        vault_pdf_copy(vault, rel, |_| Some(base.join("cache/copy.pdf")))
    }

    #[test]
    fn vault_pdf_copies_a_real_pdf_and_returns_the_copy() {
        let (base, vault) = vault_for("ok");
        fs::write(vault.join("docs/paper.pdf"), b"%PDF-1.7\n...").unwrap();
        let got = copy(&base, &vault, "docs/paper.pdf").unwrap();
        assert_eq!(got, base.join("cache/copy.pdf"));
        assert_eq!(fs::read(&got).unwrap(), b"%PDF-1.7\n...");
        fs::remove_dir_all(&base).unwrap();
    }

    #[test]
    fn vault_pdf_refuses_html_renamed_pdf() {
        let (base, vault) = vault_for("html");
        fs::write(vault.join("evil.pdf"), b"<html><script>1</script>%PDF-").unwrap();
        fs::write(vault.join("short.pdf"), b"%PD").unwrap();
        fs::write(vault.join("empty.pdf"), b"").unwrap();
        for f in ["evil.pdf", "short.pdf", "empty.pdf"] {
            assert!(copy(&base, &vault, f).is_err(), "{f}");
        }
        assert!(!base.join("cache/copy.pdf").exists());
        fs::remove_dir_all(&base).unwrap();
    }

    #[test]
    fn vault_pdf_refuses_paths_outside_the_vault() {
        let (base, vault) = vault_for("escape");
        let outside = base.join("outside/secret.pdf");
        fs::write(&outside, b"%PDF-1.4").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(&outside, vault.join("link.pdf")).unwrap();
        for p in [
            "../outside/secret.pdf",
            "docs/../../outside/secret.pdf",
            outside.to_str().unwrap(),
            "link.pdf",
            "docs",
            "",
        ] {
            assert!(copy(&base, &vault, p).is_err(), "{p}");
        }
        fs::remove_dir_all(&base).unwrap();
    }

    #[test]
    fn vault_pdf_refuses_a_file_at_the_cap_and_a_missing_file() {
        let (base, vault) = vault_for("cap");
        let f = fs::File::create(vault.join("big.pdf")).unwrap();
        (&f).write_all(b"%PDF-1.4").unwrap();
        // Same rule as remote PDFs: reaching the cap counts as too large.
        f.set_len(PDF_CAP as u64).unwrap();
        assert!(copy(&base, &vault, "big.pdf").is_err());
        f.set_len(PDF_CAP as u64 - 1).unwrap();
        assert!(copy(&base, &vault, "big.pdf").is_ok());
        assert!(copy(&base, &vault, "missing.pdf").is_err());
        fs::remove_dir_all(&base).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn vault_pdf_refuses_a_fifo_without_blocking() {
        let (base, vault) = vault_for("fifo");
        let fifo = vault.join("pipe.pdf");
        let made = std::process::Command::new("mkfifo")
            .arg(&fifo)
            .status()
            .unwrap();
        assert!(made.success());
        // Opening a FIFO with no writer would block this test forever.
        assert!(copy(&base, &vault, "pipe.pdf").is_err());
        fs::remove_dir_all(&base).unwrap();
    }

    #[test]
    fn vault_pdf_copy_survives_a_swap_to_html() {
        let (base, vault) = vault_for("swap");
        let src = vault.join("paper.pdf");
        fs::write(&src, b"%PDF-1.4 real").unwrap();
        let got = copy(&base, &vault, "paper.pdf").unwrap();
        // The file the frame loads is the checked copy, whatever happens to the source.
        fs::write(&src, b"<html><script>alert(1)</script></html>").unwrap();
        assert_eq!(fs::read(&got).unwrap(), b"%PDF-1.4 real");
        assert!(copy(&base, &vault, "paper.pdf").is_err());
        assert_eq!(fs::read(&got).unwrap(), b"%PDF-1.4 real");
        fs::remove_dir_all(&base).unwrap();
    }

    #[test]
    fn vault_pdf_copy_is_reused_until_the_source_changes() {
        let (base, vault) = vault_for("refresh");
        let src = vault.join("paper.pdf");
        fs::write(&src, b"%PDF-1.4 one").unwrap();
        let got = copy(&base, &vault, "paper.pdf").unwrap();
        // Same size, older source: the copy is kept as it is.
        fs::write(&got, b"%PDF-1.4 old").unwrap();
        assert_eq!(
            fs::read(copy(&base, &vault, "paper.pdf").unwrap()).unwrap(),
            b"%PDF-1.4 old"
        );
        // Same size but newer: copied again.
        fs::write(&src, b"%PDF-1.4 two").unwrap();
        let later = std::time::SystemTime::now() + Duration::from_secs(60);
        fs::File::options()
            .write(true)
            .open(&src)
            .unwrap()
            .set_modified(later)
            .unwrap();
        assert_eq!(
            fs::read(copy(&base, &vault, "paper.pdf").unwrap()).unwrap(),
            b"%PDF-1.4 two"
        );
        // Other size: copied again.
        fs::write(&src, b"%PDF-1.4 three").unwrap();
        assert_eq!(
            fs::read(copy(&base, &vault, "paper.pdf").unwrap()).unwrap(),
            b"%PDF-1.4 three"
        );
        fs::remove_dir_all(&base).unwrap();
    }
}
