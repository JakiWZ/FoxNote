# Local Embeds Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** make FoxNote's ```embed blocks show something useful for every link, like Notion, without sending links to any intermediate service.

**Architecture:** three levels, chosen by `resolveEmbed` in `src/lib/embeds.ts`. (1) Official iframe where the service allows it (existing). (2) Content rebuilt by FoxNote for services whose official embed needs their script: Gist (code via GitHub API, coloured with highlight.js) and X posts (oEmbed text). (3) A link card (title, description, image, site) read from the page's Open Graph tags for everything else. All network reads happen in Rust (`src-tauri/src/unfurl.rs`) with a safe GET and a disk cache; the WebView only receives plain data. Then a «Incolla come…» menu in the Live editor.

**Tech Stack:** Tauri 2, Rust (`ureq` 3.6 + `regex` + `serde_json`), React 19, CodeMirror 6, highlight.js `lib/common`, Vitest.

**Spec:** user decisions of 2026-12-08 (CHECKPOINT.md and `.superpowers/sdd/2026-12-07-debts/progress.md`, lines «Embed comparison» and after); live comparison: Notion 9/9, FoxNote 2/9 on the 9 links below.

**Branch:** `feat/local-embeds` from `perf/lighter-app` (after Task 13 of the debts plan is committed or dropped). New PR after #36.

## Global Constraints

- No intermediate service: FoxNote talks only to the site in the link (or its official API/oEmbed endpoint). No Iframely, no proxy, no self-hosted server.
- No third-party JavaScript runs in FoxNote: no `<script>` from Gist/X/sites; remote text is rendered as text (textContent / escaped), never as HTML. highlight.js output is the only generated markup.
- CSP in `src-tauri/tauri.conf.json` unchanged except where a task states it; images from cards arrive as `data:` URLs (already allowed by `img-src`).
- Rust network: only `http`/`https`; refuse hosts that resolve to loopback, private, link-local, unspecified or multicast addresses (IPv4 and IPv6); timeout 8 s; body cap 2 MB for HTML/JSON, 512 KB per image, 20 MB per PDF; no cookies; User-Agent `FoxNote`; redirects max 3, each re-checked against the address rules.
- New dependency allowed: `ureq = { version = "3.6", default-features = false, features = ["json", "rustls"] }` — the same line as `feat/local-ai`, so the merge unifies them. No other new crates or npm packages.
- Errors: the user sees a generic Italian fallback card («Anteprima non disponibile» + the link); details only in logs, without the URL's query string.
- «Risparmio memoria» keeps governing only iframes (Task 12). Cards and rebuilt content are not iframes and load normally.
- Italian UI copy, English code comments; lint baseline 6 warnings; every task verified live on note `tutti.md` (the 9 links) and the result screenshot described in the report.
- The 9 links: `https://www.youtube.com/watch?v=aqz-KE-bpKQ`, `https://gist.github.com/octocat/6cad326836d38bd3a7ae`, `https://www.google.com/maps/place/Colosseum`, `https://x.com/jack/status/20`, `https://vimeo.com/76979871`, `https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT`, `https://www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf`, `https://github.com/tauri-apps/tauri`, `https://example.com`.

## Review Focus

- Offline or a slow site while opening a note with many embeds → each block shows the cached version or the fallback card within the timeout; the editor never freezes. (Task 2 test: unreachable host → `Err`, no panic; Task 3 test: rejected promise → fallback card.)
- A link to `http://localhost`, `192.168.x.x`, `10.x`, `169.254.169.254`, `[::1]`, or a public name that resolves there, or a redirect to one → refused before connecting. (Task 2 tests.)
- Hostile or huge responses: 10 MB HTML, non-UTF-8, binary, `<script>` or `<img onerror>` inside title/description/gist code/post text → capped, decoded lossily, shown as inert text. (Task 2 and Task 3/4 tests.)
- Switching note while fetches are pending → a late result never lands in another note (check `isConnected` / nonce, as Preview already does for mermaid). (Task 3 test.)
- GitHub API rate limit (60 requests/hour without a token) or 404 → cached result reused; otherwise fallback card with the link. (Task 4 test.)

---

### Task 1: Official iframes — Google Maps place links and YouTube

**Files:** Modify `src/lib/embeds.ts` (gmaps `toEmbedUrl`), `src/lib/embeds.test.ts`.

- [ ] Failing tests in `embeds.test.ts`:
  - `toEmbedUrl` for `https://www.google.com/maps/place/Colosseum` → `https://maps.google.com/maps?q=Colosseum&output=embed`.
  - `…/maps/place/Colosseo,+Piazza+del+Colosseo/@41.89,12.49,17z/…` → `q=Colosseo%2C%20Piazza%20del%20Colosseo` and `&ll=41.89,12.49&z=17`.
  - `…/maps/@41.89,12.49,15z` (no place) → `q=41.89,12.49&z=15`.
  - existing `?q=` and `/maps/embed` cases unchanged.
- [ ] Implement in the gmaps provider: decode the `/maps/place/<name>` segment (`+` → space), read `@lat,lng,zoom` when present.
- [ ] YouTube: debts-plan Task 13 was NOT FIXED (referrerpolicy and youtube-nocookie both still give Error 153 from the `tauri://localhost` origin). YouTube is handled at the end of Task 3 instead (see there).
- [ ] Live check on `tutti.md`: the Maps block shows the Colosseum map. Commit `fix(embeds): Google Maps place links embed the map`.

### Task 2: Rust safe fetch, Open Graph parser and cache

**Files:** Create `src-tauri/src/unfurl.rs` (`mod unfurl;` + commands in `lib.rs` `generate_handler!`), modify `src-tauri/Cargo.toml`.

**Interfaces — Produces:**
- `#[tauri::command] async fn embed_card(app: AppHandle, url: String) -> Result<Card, String>` with `#[derive(Serialize)] struct Card { title: String, description: String, site: String, image: Option<String> /* data: URL */, url: String }`.
- `fn safe_get(url: &str, cap: usize) -> Result<(String /*final url*/, String /*content-type*/, Vec<u8>), FetchError>` (used by Tasks 4–6).
- `fn cache_get<T: DeserializeOwned>(app, kind: &str, key: &str, max_age: Duration) -> Option<T>` / `fn cache_put<T: Serialize>(app, kind, key, &T)`: JSON files under the app cache dir `embeds/<kind>/<hex of std DefaultHasher(key)>.json`, max age 7 days.
- `fn parse_card(html: &str, base: &str) -> Card` (pure).

- [ ] Failing unit tests (pure, no network): `parse_card` reads `og:title`/`og:description`/`og:site_name`/`og:image`, falls back to `<title>`/`meta name=description`/host; resolves relative `og:image` against `base`; decodes `&amp;` `&#39;`; trims and caps title 200 / description 500 chars on char boundaries; a title containing `<script>` stays literal text; empty HTML → title = host.
- [ ] Failing unit tests for `fn is_public(ip: IpAddr) -> bool`: false for 127.0.0.1, 10.0.0.1, 172.16.0.1, 192.168.1.1, 169.254.169.254, 0.0.0.0, 100.64.0.1, ::1, fe80::1, fc00::1, ::ffff:127.0.0.1; true for 93.184.215.14 and 2606:4700::1111.
- [ ] Implement `safe_get`: parse with `url` from ureq's re-export or `http::Uri`; resolve with `std::net::ToSocketAddrs`; refuse non-public; connect to the checked address (pin it, so DNS cannot change between check and connect); redirects handled manually (max 3, re-check each); timeouts and caps from Global Constraints; read at most `cap` bytes.
- [ ] Implement `embed_card`: cache hit → return; else `safe_get(url, 2 MB)`, `parse_card`, fetch the image with `safe_get(img, 512 KB)` only if content-type is `image/(png|jpeg|gif|webp)` → base64 `data:` URL (use the `base64` already in the tree? if not, a 20-line encoder in `unfurl.rs`), `cache_put`, return. Errors map to a generic message, logged without query string.
- [ ] `cargo test`, `cargo clippy --all-targets -- -D warnings`. Commit `feat(embeds): safe fetch and link card data in Rust`.

### Task 3: Link cards in Preview and Live (level 3)

**Files:** `src/lib/api.ts` (wrapper `embedCard(url): Promise<Card>` + contract test entry), `src/lib/embeds.ts` (non-frameable known providers and unknown domains resolve to `link-card`; unknown keeps a «Carica sito» button that triggers today's confirm flow), `src/components/editor/Preview.tsx`, `src/components/editor/livePreview.ts`, `src/styles.css`, tests.

**Interfaces — Consumes:** `embed_card` (Task 2). **Produces:** `renderLinkCard(box: HTMLElement, card: Card | null, href: string): void` in a new `src/components/editor/embedCards.ts`, used by Tasks 4 and 5 for their fallbacks.

- [ ] Failing tests: link-card block shows a skeleton, then title/description/site/image from a mocked `embedCard`; title `"<img src=x onerror=alert(1)>"` renders as text (no `img` element); rejected `embedCard` → «Anteprima non disponibile» + link; switching note before the promise resolves → the old card is not written into the new note; unknown domain card has «Carica sito», clicking it shows today's confirm/iframe flow; clicking the card title opens the link in the system browser (existing `openUrl` path).
- [ ] Implement; card layout: image left (or top when narrow), title bold, description 2 lines, site + favicon-less host in grey; same `.embed-card` styling family.
- [ ] YouTube (and `youtu.be`, `/shorts/`): resolve to a video card instead of an iframe — thumbnail `https://i.ytimg.com/vi/<id>/hqdefault.jpg` fetched through `embed_card`'s image path, title from `embed_card(url)`, a centred play icon, and «Guarda su YouTube» opening the link in the system browser. Tests: ids from watch/youtu.be/shorts URLs; no iframe created for YouTube; button calls `openUrl` with the original link. Remove the YouTube hosts from CSP `frame-src`.
- [ ] Live check: GitHub repo and example.com show cards, YouTube shows the thumbnail card. Commit `feat(embeds): link cards from Open Graph`.

### Task 4: GitHub Gist rebuilt locally (level 2)

**Files:** `unfurl.rs` (`#[tauri::command] async fn embed_gist(app, id: String) -> Result<Vec<GistFile>, String>`, `struct GistFile { name: String, language: Option<String>, content: String, truncated: bool }`), `api.ts`, `embeds.ts` (gist provider → new kind `"gist"` with the id), `embedCards.ts`, Preview/Live, tests.

- [ ] Failing tests: Rust — `gist_id("https://gist.github.com/octocat/6cad326836d38bd3a7ae")` = `6cad326836d38bd3a7ae`, also with `#file-x`, `.js`, `.pibb` suffixes; invalid → `None`. TS — mocked files render as `<pre><code class="hljs">` per file with the file name header and «view raw» link; code with `</pre><script>` stays text; `truncated` shows «File troncato — apri su GitHub»; API error → link card via `renderLinkCard`.
- [ ] Implement: `GET https://api.github.com/gists/<id>` with `Accept: application/vnd.github+json` through `safe_get` (2 MB), cache 1 day; content per file capped at 200 KB; colour with `highlight.js/lib/common` using `language` lowercased, else `highlightAuto`.
- [ ] Remove `https://gist.github.com` from CSP `frame-src` (no longer framed).
- [ ] Live check: the Gist shows `hello_world.rb` coloured. Commit `feat(embeds): render gists locally`.

### Task 5: X posts rebuilt locally (level 2)

**Files:** `unfurl.rs` (`#[tauri::command] async fn embed_post(app, url: String) -> Result<Post, String>`, `struct Post { author: String, handle: String, text: String, date: String, url: String }`), `api.ts`, `embeds.ts` (x provider → kind `"post"`), `embedCards.ts`, Preview/Live, tests.

- [ ] Failing tests: Rust — `parse_oembed_post(json)` from a fixture of `publish.twitter.com/oembed` output extracts author name, `@handle` from `author_url`, text from the `<p>` inside the blockquote with tags stripped and entities decoded, date from the last `<a>`; links inside text kept as plain text. TS — card shows author, handle, text, date, «Apri su X»; text with HTML stays text; error → link card.
- [ ] Implement: `GET https://publish.twitter.com/oembed?url=<encoded>&omit_script=1&dnt=true` via `safe_get`, cache 7 days.
- [ ] Live check: «just setting up my twttr» card. Commit `feat(embeds): render X posts locally`.

### Task 6: Remote PDFs (level 4)

**Files:** `unfurl.rs` (`#[tauri::command] async fn embed_pdf(app, url: String) -> Result<String /* absolute cache path */, String>`), `tauri.conf.json`/asset scope only if the cache dir is not already allowed (check how `allow_vault_assets` scopes paths and add the embeds cache dir the same way), `embeds.ts`/Preview/Live, tests.

- [ ] Failing tests: Rust — non-PDF content-type or body not starting with `%PDF-` → `Err`; >20 MB → `Err`. TS — remote PDF block calls `embedPdf` and frames `convertFileSrc(path)`; error → link card.
- [ ] Implement: download via `safe_get(url, 20 MB)`, store under the embeds cache dir as `<hash>.pdf`, reuse if younger than 7 days.
- [ ] Live check: «Dummy PDF file» visible. Commit `feat(embeds): show remote PDFs from a local copy`.

### Task 7: «Incolla come…» menu in the Live editor

**Files:** `src/components/editor/livePreview.ts` or a new `src/components/editor/pasteAs.ts` (CodeMirror `EditorView.domEventHandlers({ paste })`), `src/components/editor/Editor.tsx` (register), styles, tests.

- [ ] Behaviour: pasting text that is exactly one http(s) URL (after trim) inserts it as typed and opens a small menu at the cursor: «URL» (keep as is), «Link» (`[host](url)`), «Embed <provider>» (only when `resolveEmbed` gives `iframe`, `gist`, `post` or `pdf`; replaces the URL with an ```embed block on its own lines), «Scheda» (replaces with an ```embed block whose resolved kind is a card — add `card:` prefix support in `resolveEmbed`: ```embed\ncard:https://…``` forces `link-card`). Esc or click outside keeps the URL. Arrow keys + Enter work. One undo step reverts the transformation.
- [ ] Failing tests: single URL paste opens the menu with the right labels for YouTube («Embed YouTube»), GitHub repo (no Embed entry, has «Scheda»), example.com; multi-word paste → no menu; «Embed» produces the exact block text; ⌘Z restores the plain URL; `card:` prefix resolves to link-card.
- [ ] Live check: paste the 9 links. Commit `feat(editor): paste-as menu for links`.
