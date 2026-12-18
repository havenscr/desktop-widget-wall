//! Wall 2 Shelf "Share link": one capture uploaded to the user's own share service, the short link on the clipboard.
//!
//! What the page can and cannot do:
//! - `wall2_captures_share` takes only a capture id. Rust resolves it to the file with the same
//!   rules as Open and Copy (`wall2_captures::open_for`, which runs `resolve`: an allowed local
//!   path, a regular file, an allowed extension, checked again after links are followed). The page
//!   never sends or receives a path.
//! - The file is opened once, after `resolve`. Its size comes from that open handle's metadata (which
//!   must say a regular file), a file over 100 MB is refused before any byte is read, and the same
//!   handle is what the upload reads, so the Content-Length sent is the size of what is read.
//! - The upload key is typed once in Tools and kept in Windows Credential Manager at
//!   `crate::wall2_oauth::credential_target("share", "upload", 0)` (`WidgetWall2/share/upload/0`),
//!   with the desk token's store trait and value rule. Only Rust reads it. The page learns whether
//!   one is set (`set`, `unreadable`) and nothing else. The key can only upload.
//! - The share service address is `shareBaseUrl` in `feeds.json` (https only, `validate_base_url`).
//!   Without it, a key saved before the setting existed keeps using the old compiled address
//!   (`LEGACY_BASE`), so that install needs no setup; saving a new key without it is refused
//!   (`not-configured`), so a new install can never reach the old address.
//! - The upload is one POST of the file's bytes to `<base>/api/share` with the key as a
//!   bearer token, the file's name only (no folder, safe characters, capped) in `X-Filename`, and
//!   `X-Share-Source: wall`. The answer must be a 201 carrying a `code` of 1 to 32 URL-safe characters
//!   and a `url` that is exactly `<base>/s/` followed by that code; anything else is `failed`.
//! - The link goes on the clipboard as text. The page gets the link and whether the copy worked
//!   (`copied`); a clipboard that fails after the upload still answers the link, so a retry never
//!   uploads a second public copy.
//! - Nothing is logged or put in an error: not the key, the path, the file name or the link.
//!
//! Errors are fixed words: `no-key` (none saved, or the saved one cannot be read), `bad-key` (the
//! server answered 401 or 403), `too-big` (over 100 MB, or a 413), `missing` (the id or the file is
//! gone, or the path does not pass the capture rules), `not-configured` (no usable `shareBaseUrl` and
//! no earlier key), `failed`, `forbidden` (the wrong window).
//! The key commands answer `invalid` (a value that breaks the rule), `not-configured` or `failed`.

use crate::wall2_desk_token::{forget_with, read_with, set_with, status_with, valid_token, TokenStatus, TokenStore};
use crate::wall2_feeds::{validate_base_url, FileRead};
use crate::wall2_meet::store::{BlobStore, CredBlobs, Fetch};
use serde::Serialize;
use std::io::Read;
use std::time::Duration;
use tauri::Manager;

/// The compiled share address of installs that saved a key before `shareBaseUrl` existed. Used only
/// while `feeds.json` has no `shareBaseUrl` and a key is saved; never for a new key.
const LEGACY_BASE: &str = "https://go-ae.org";
/// The most the server takes: 100 MB.
pub(crate) const MAX_BYTES: u64 = 100 * 1024 * 1024;
const NAME_CHARS: usize = 100;
const CODE_CHARS: usize = 32;
const CONNECT_SECS: u64 = 10;
/// A stalled read or write ends the call; there is no overall cap, so a big file on a slow uplink can finish.
const IO_SECS: u64 = 60;
/// The most of an answer that is read.
const ANSWER_BYTES: u64 = 8 * 1024;

pub(crate) const NO_KEY: &str = "no-key";
pub(crate) const BAD_KEY: &str = "bad-key";
pub(crate) const TOO_BIG: &str = "too-big";
pub(crate) const MISSING: &str = "missing";
pub(crate) const FAILED: &str = "failed";
pub(crate) use crate::wall2_feeds::NOT_CONFIGURED;

// Section: the key

fn target() -> String {
    crate::wall2_oauth::credential_target("share", "upload", 0)
}

/// The share key's state for `wall2_connections`: only whether it exists is used, the value is dropped at once.
pub(crate) fn key_fetch() -> Fetch<String> {
    TokenStore::load(&RealStore)
}

struct RealStore;

impl TokenStore for RealStore {
    fn load(&self) -> Fetch<String> {
        match CredBlobs.read(&target()) {
            Fetch::Found(bytes) => String::from_utf8(bytes).map_or(Fetch::Failed, Fetch::Found),
            Fetch::Missing => Fetch::Missing,
            Fetch::Failed => Fetch::Failed,
        }
    }
    fn save(&self, value: &str) -> bool {
        CredBlobs.write(&target(), value.as_bytes())
    }
    fn delete(&self) {
        CredBlobs.remove(&target());
    }
}

// Section: the upload

/// What one upload needs. The key is borrowed and never copied into a message.
pub(crate) struct Upload<'a> {
    pub key: &'a str,
    /// The share service address, no trailing slash.
    pub base: &'a str,
    pub name: &'a str,
    pub size: u64,
}

/// A held capture, already resolved and opened once. `size` is from the open handle, and `body` is
/// that same handle, so what is announced is what is read.
pub(crate) struct Source {
    pub path: String,
    pub size: u64,
    pub body: Box<dyn Read>,
}

/// What the page learns from a finished share: the link, and whether it reached the clipboard.
#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct Shared {
    pub url: String,
    pub copied: bool,
}

/// The server's answer. `status` is 0 when no answer came (no connection, a timeout, a read error).
pub(crate) struct Reply {
    pub status: u16,
    pub body: String,
}

/// The HTTP layer, so tests never touch the network.
pub(crate) trait Uploader {
    fn post(&self, up: &Upload, body: &mut dyn Read) -> Reply;
}

struct RealUploader;

impl Uploader for RealUploader {
    fn post(&self, up: &Upload, body: &mut dyn Read) -> Reply {
        let none = Reply { status: 0, body: String::new() };
        let agent = ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_secs(CONNECT_SECS))
            .timeout_read(Duration::from_secs(IO_SECS))
            .timeout_write(Duration::from_secs(IO_SECS))
            .redirects(0)
            .build();
        let sent = agent
            .post(&format!("{}/api/share", up.base))
            .set("Authorization", &format!("Bearer {}", up.key))
            .set("Content-Length", &up.size.to_string())
            .set("Content-Type", "application/octet-stream")
            .set("X-Filename", up.name)
            .set("X-Share-Source", "wall")
            .send((&mut *body).take(up.size));
        match sent {
            Ok(resp) | Err(ureq::Error::Status(_, resp)) => {
                let status = resp.status();
                let mut text = String::new();
                if resp.into_reader().take(ANSWER_BYTES).read_to_string(&mut text).is_err() {
                    text.clear();
                }
                Reply { status, body: text }
            }
            Err(_) => none,
        }
    }
}

/// The file name only (no folder), every character outside letters, digits, `.`, `-` and `_`
/// turned into `_`, no leading dot, at most `NAME_CHARS` long with a short extension kept.
pub(crate) fn safe_name(path: &str) -> String {
    let last = path.rsplit(['\\', '/']).next().unwrap_or("");
    let cleaned: String = last
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_' { c } else { '_' })
        .collect();
    let cleaned = cleaned.trim_start_matches('.').to_string();
    if cleaned.is_empty() {
        return "capture".to_string();
    }
    if cleaned.chars().count() <= NAME_CHARS {
        return cleaned;
    }
    let (stem, ext) = match cleaned.rfind('.') {
        Some(i) if cleaned.len() - i <= 12 => (&cleaned[..i], &cleaned[i..]),
        _ => (cleaned.as_str(), ""),
    };
    let keep = NAME_CHARS.saturating_sub(ext.len());
    let short: String = stem.chars().take(keep).collect();
    format!("{short}{ext}")
}

/// Which address a share or a key save would use.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Base {
    /// `shareBaseUrl` from `feeds.json`, valid.
    Own(String),
    /// The compiled address, for the owner's key saved before `shareBaseUrl` existed.
    Legacy,
}

impl Base {
    fn url(&self) -> &str {
        match self {
            Base::Own(b) => b,
            Base::Legacy => LEGACY_BASE,
        }
    }
}

/// The share service address. A valid `shareBaseUrl` wins. The legacy address only when `feeds.json` is cleanly
/// absent or readable with no `shareBaseUrl` property at all, a key exists, and no marker says that key was saved for a
/// configured base. Every other doubt (unreadable or invalid file, a present but unusable value, a marker) is `not-configured`.
pub(crate) fn share_base(feeds: &FileRead, key_exists: bool, marked: bool) -> Result<Base, String> {
    let refuse = || NOT_CONFIGURED.to_string();
    let legacy = |ok: bool| if ok { Ok(Base::Legacy) } else { Err(refuse()) };
    let allowed = key_exists && !marked;
    match feeds {
        FileRead::Unknown => Err(refuse()),
        FileRead::Absent => legacy(allowed),
        FileRead::Text(t) => {
            let v: serde_json::Value = serde_json::from_str(t).map_err(|_| refuse())?;
            let obj = v.as_object().ok_or_else(refuse)?;
            match obj.get("shareBaseUrl") {
                None => legacy(allowed),
                Some(p) => p.as_str().and_then(|s| validate_base_url(s, true).ok()).map(Base::Own).ok_or_else(refuse),
            }
        }
    }
}

// Section: the marker

/// `share-key.json` beside `feeds.json`: written when a key is saved while `shareBaseUrl` is set, so that key can never
/// use the legacy address. Only its existence is read.
const MARKER: &str = "share-key.json";

/// A marker exists, or the check failed for any reason but "not found" (then legacy is refused).
pub(crate) fn marker_present(dir: &std::path::Path) -> bool {
    match std::fs::metadata(dir.join(MARKER)) {
        Ok(_) => true,
        Err(e) => e.kind() != std::io::ErrorKind::NotFound,
    }
}

fn write_marker(dir: &std::path::Path, base: &str) -> bool {
    std::fs::create_dir_all(dir).is_ok() && std::fs::write(dir.join(MARKER), serde_json::json!({ "base": base }).to_string()).is_ok()
}

/// Save a key. Refused (`not-configured`) unless the address resolves; a key saved for a configured base gets the marker
/// first, so a failed marker write leaves no unmarked new key. A replacement under the legacy address writes none.
/// A key counts as existing when its read failed or its value is unusable, so an unreadable key can be replaced.
pub(crate) fn save_key_with(store: &dyn TokenStore, feeds: &FileRead, dir: Option<&std::path::Path>, raw: &str) -> Result<(), String> {
    let exists = !matches!(store.load(), Fetch::Missing);
    let marked = dir.is_none_or(marker_present);
    let base = share_base(feeds, exists, marked)?;
    if let Base::Own(b) = &base {
        let dir = dir.ok_or_else(|| FAILED.to_string())?;
        if valid_token(raw).is_some() && !write_marker(dir, b) {
            return Err(FAILED.to_string());
        }
    }
    // A marker left behind when the store below fails is deliberate: it fails safe (legacy stays refused).
    set_with(store, raw)
}

/// Forget the key, then its marker. Always allowed.
pub(crate) fn forget_key_with(store: &dyn TokenStore, dir: Option<&std::path::Path>) -> Result<(), String> {
    let r = forget_with(store);
    // Only once the key is really gone; after a failed delete the marker stays (a stale marker is the safe state).
    if r.is_ok() {
        if let Some(d) = dir {
            let _ = std::fs::remove_file(d.join(MARKER));
        }
    }
    r
}

/// The link in an answer, only when `code` is 1 to 32 URL-safe characters and `url` is exactly
/// `<base>/s/` followed by that code.
pub(crate) fn link_in(body: &str, base: &str) -> Option<String> {
    let prefix = format!("{base}/s/");
    let v: serde_json::Value = serde_json::from_str(body).ok()?;
    let url = v.get("url")?.as_str()?;
    let code = v.get("code")?.as_str()?;
    let ok = !code.is_empty() && code.len() <= CODE_CHARS && code.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    (ok && url.strip_prefix(prefix.as_str()) == Some(code)).then(|| url.to_string())
}

/// The whole job against injected parts: the held capture (`source` is the opened file, or why
/// not), the key store, the HTTP layer and the clipboard. Returns the link and whether it was
/// copied, or one fixed word. A clipboard that fails is not an error: the file is already public.
pub(crate) fn share_with(
    source: Result<Source, String>,
    feeds: &FileRead,
    marked: bool,
    store: &dyn TokenStore,
    http: &dyn Uploader,
    clip: &dyn Fn(&str) -> Result<(), String>,
) -> Result<Shared, String> {
    let Source { path, size, mut body } = source.map_err(|e| if e == FAILED { FAILED.to_string() } else { MISSING.to_string() })?;
    if size > MAX_BYTES {
        return Err(TOO_BIG.to_string());
    }
    let key = read_with(store).ok_or_else(|| NO_KEY.to_string())?;
    let base = share_base(feeds, true, marked)?;
    let base = base.url();
    let name = safe_name(&path);
    let reply = http.post(&Upload { key: &key, base, name: &name, size }, &mut *body);
    let url = match reply.status {
        201 => link_in(&reply.body, base).ok_or_else(|| FAILED.to_string())?,
        401 | 403 => return Err(BAD_KEY.to_string()),
        413 => return Err(TOO_BIG.to_string()),
        _ => return Err(FAILED.to_string()),
    };
    let copied = clip(&url).is_ok();
    Ok(Shared { url, copied })
}

fn config_dir(app: &tauri::AppHandle) -> Option<std::path::PathBuf> {
    app.path().app_config_dir().ok()
}

fn feeds_read(dir: Option<&std::path::Path>) -> FileRead {
    dir.map_or(FileRead::Unknown, |d| crate::wall2_feeds::read_file(&d.join("feeds.json")))
}

fn share_now(app: &tauri::AppHandle, id: &str) -> Result<Shared, String> {
    let dir = config_dir(app);
    let feeds = feeds_read(dir.as_deref());
    let marked = dir.as_deref().is_none_or(marker_present);
    let source = crate::wall2_captures::open_for(id).map(|(path, file, size)| Source { path, size, body: Box::new(file) });
    share_with(source, &feeds, marked, &RealStore, &RealUploader, &|t| crate::wall2_captures::copy_text(t))
}

// Section: commands (wall2 window only; blocking work off the async thread)

/// Upload one capture by id and put its short link on the clipboard. Answers the link and whether the copy worked.
#[tauri::command]
pub async fn wall2_captures_share(window: tauri::WebviewWindow, app: tauri::AppHandle, id: String) -> Result<Shared, String> {
    crate::wall2_meet::require_wall2(window.label())?;
    crate::wall2_desk::off_thread(move || share_now(&app, &id)).await
}

#[tauri::command]
pub async fn wall2_share_key_status(window: tauri::WebviewWindow) -> Result<TokenStatus, String> {
    crate::wall2_meet::require_wall2(window.label())?;
    crate::wall2_desk::off_thread(|| Ok(status_with(&RealStore))).await
}

#[tauri::command]
pub async fn wall2_share_key_set(window: tauri::WebviewWindow, app: tauri::AppHandle, key: String) -> Result<(), String> {
    crate::wall2_meet::require_wall2(window.label())?;
    crate::wall2_desk::off_thread(move || {
        let dir = config_dir(&app);
        save_key_with(&RealStore, &feeds_read(dir.as_deref()), dir.as_deref(), &key)
    }).await
}

#[tauri::command]
pub async fn wall2_share_key_forget(window: tauri::WebviewWindow, app: tauri::AppHandle) -> Result<(), String> {
    crate::wall2_meet::require_wall2(window.label())?;
    crate::wall2_desk::off_thread(move || forget_key_with(&RealStore, config_dir(&app).as_deref())).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::{Cell, RefCell};

    const KEY: &str = "example-upload-key-0123456789";
    const GOOD: &str = r#"{"url":"https://go-ae.org/s/k7Qm2x","code":"k7Qm2x","kind":"image","size":10}"#;

    #[derive(Default)]
    struct Fake {
        value: RefCell<Option<String>>,
        read_fails: Cell<bool>,
    }

    impl TokenStore for Fake {
        fn load(&self) -> Fetch<String> {
            if self.read_fails.get() {
                return Fetch::Failed;
            }
            match self.value.borrow().clone() {
                Some(v) => Fetch::Found(v),
                None => Fetch::Missing,
            }
        }
        fn save(&self, value: &str) -> bool {
            *self.value.borrow_mut() = Some(value.to_string());
            true
        }
        fn delete(&self) {
            *self.value.borrow_mut() = None;
        }
    }

    fn keyed() -> Fake {
        let f = Fake::default();
        set_with(&f, KEY).unwrap();
        f
    }

    /// A fake HTTP layer: one canned answer, and a record of what it was asked.
    struct Http {
        status: u16,
        body: String,
        seen: RefCell<Vec<(String, String, u64)>>,
        read: RefCell<Vec<usize>>,
        bases: RefCell<Vec<String>>,
    }

    impl Http {
        fn new(status: u16, body: &str) -> Http {
            Http { status, body: body.to_string(), seen: RefCell::new(Vec::new()), read: RefCell::new(Vec::new()), bases: RefCell::new(Vec::new()) }
        }
    }

    impl Uploader for Http {
        fn post(&self, up: &Upload, body: &mut dyn Read) -> Reply {
            let mut bytes = Vec::new();
            body.read_to_end(&mut bytes).unwrap();
            self.read.borrow_mut().push(bytes.len());
            self.bases.borrow_mut().push(up.base.to_string());
            self.seen.borrow_mut().push((up.key.to_string(), up.name.to_string(), up.size));
            Reply { status: self.status, body: self.body.clone() }
        }
    }

    /// A held capture of `size` bytes: the announced size, and a body of that many bytes.
    fn src(size: u64) -> Result<Source, String> {
        let body: Box<dyn Read> = Box::new(std::io::repeat(7).take(size.min(4096)));
        Ok(Source { path: r"C:\Users\example\Pictures\Sales overview.png".to_string(), size, body })
    }

    fn link(url: &str) -> Result<Shared, String> {
        Ok(Shared { url: url.to_string(), copied: true })
    }

    fn run(source: Result<Source, String>, store: &Fake, http: &Http) -> (Result<Shared, String>, Vec<String>) {
        run_with(None, source, store, http)
    }

    fn run_with(feeds: Option<&str>, source: Result<Source, String>, store: &Fake, http: &Http) -> (Result<Shared, String>, Vec<String>) {
        run_marked(feeds, false, source, store, http)
    }

    fn run_marked(feeds: Option<&str>, marked: bool, source: Result<Source, String>, store: &Fake, http: &Http) -> (Result<Shared, String>, Vec<String>) {
        let copied = RefCell::new(Vec::new());
        let fr = feeds.map_or(FileRead::Absent, |t| FileRead::Text(t.to_string()));
        let r = share_with(source, &fr, marked, store, http, &|t| {
            copied.borrow_mut().push(t.to_string());
            Ok(())
        });
        (r, copied.into_inner())
    }

    #[test]
    fn success_returns_the_link_and_puts_it_on_the_clipboard() {
        let http = Http::new(201, GOOD);
        let (r, copied) = run(src(1234), &keyed(), &http);
        assert_eq!(r, link("https://go-ae.org/s/k7Qm2x"));
        assert_eq!(copied, vec!["https://go-ae.org/s/k7Qm2x".to_string()]);
        let seen = http.seen.borrow();
        assert_eq!(seen.len(), 1);
        assert_eq!(seen[0], (KEY.to_string(), "Sales_overview.png".to_string(), 1234));
        // The uploader is handed the held body itself.
        assert_eq!(*http.read.borrow(), vec![1234]);
    }

    const OWN: &str = r#"{"shareBaseUrl":"https://share.example.invalid"}"#;
    const OWN_GOOD: &str = r#"{"url":"https://share.example.invalid/s/k7Qm2x","code":"k7Qm2x"}"#;

    #[test]
    fn a_set_base_is_used_for_the_upload_and_the_link_check() {
        let http = Http::new(201, OWN_GOOD);
        let (r, copied) = run_with(Some(OWN), src(10), &keyed(), &http);
        assert_eq!(r, link("https://share.example.invalid/s/k7Qm2x"));
        assert_eq!(copied.len(), 1);
        assert_eq!(*http.bases.borrow(), vec!["https://share.example.invalid".to_string()]);
        // A link on the legacy host is refused when the base is set.
        let http = Http::new(201, GOOD);
        let (r, copied) = run_with(Some(OWN), src(10), &keyed(), &http);
        assert_eq!(r, Err(FAILED.to_string()));
        assert!(copied.is_empty());
    }

    #[test]
    fn no_base_with_a_key_keeps_the_legacy_address() {
        let http = Http::new(201, GOOD);
        let (r, _) = run_with(Some("{}"), src(10), &keyed(), &http);
        assert!(r.is_ok());
        assert_eq!(*http.bases.borrow(), vec![LEGACY_BASE.to_string()]);
        let http = Http::new(201, GOOD);
        assert!(run_with(None, src(10), &keyed(), &http).0.is_ok());
    }

    #[test]
    fn a_non_https_or_invalid_base_is_refused_and_never_falls_back() {
        for feeds in [r#"{"shareBaseUrl":"http://share.example.invalid"}"#, r#"{"shareBaseUrl":"https://share.example.invalid/api"}"#, "not json"] {
            let http = Http::new(201, OWN_GOOD);
            let (r, _) = run_with(Some(feeds), src(10), &keyed(), &http);
            assert_eq!(r, Err(NOT_CONFIGURED.to_string()), "{feeds}");
            assert!(http.seen.borrow().is_empty(), "{feeds}");
        }
    }

    fn tmp(name: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("ww-share-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn text(t: &str) -> FileRead {
        FileRead::Text(t.to_string())
    }

    #[test]
    fn the_owner_path_uses_legacy_only_with_a_key_no_marker_and_no_property() {
        assert_eq!(share_base(&FileRead::Absent, true, false), Ok(Base::Legacy));
        assert_eq!(share_base(&text("{}"), true, false), Ok(Base::Legacy));
        assert_eq!(share_base(&FileRead::Absent, false, false), Err(NOT_CONFIGURED.to_string()));
        assert_eq!(share_base(&text("{}"), true, true), Err(NOT_CONFIGURED.to_string()));
        assert_eq!(share_base(&text(OWN), true, true), Ok(Base::Own("https://share.example.invalid".to_string())));
    }

    #[test]
    fn a_present_but_unusable_base_never_falls_back() {
        for v in ["null", "\"\"", "123", "{}", "[]", "\"http://share.example.invalid\"", "\"  \""] {
            let feeds = text(&format!(r#"{{"shareBaseUrl":{v}}}"#));
            assert_eq!(share_base(&feeds, true, false), Err(NOT_CONFIGURED.to_string()), "{v}");
        }
    }

    #[test]
    fn an_unreadable_or_invalid_feeds_file_never_falls_back_even_for_an_unmarked_key() {
        for f in [FileRead::Unknown, text("not json"), text("[]"), text("")] {
            assert_eq!(share_base(&f, true, false), Err(NOT_CONFIGURED.to_string()));
        }
        let http = Http::new(201, GOOD);
        let fr = FileRead::Unknown;
        let r = share_with(src(10), &fr, false, &keyed(), &http, &|_| Ok(()));
        assert_eq!(r, Err(NOT_CONFIGURED.to_string()));
        assert!(http.seen.borrow().is_empty());
        let none = Fake::default();
        assert_eq!(save_key_with(&keyed(), &fr, None, KEY), Err(NOT_CONFIGURED.to_string()));
        assert!(none.value.borrow().is_none());
    }

    #[test]
    fn a_marked_key_with_its_base_removed_is_refused() {
        let http = Http::new(201, GOOD);
        let (r, _) = run_marked(Some("{}"), true, src(10), &keyed(), &http);
        assert_eq!(r, Err(NOT_CONFIGURED.to_string()));
        assert!(http.seen.borrow().is_empty());
    }

    #[test]
    fn a_new_key_with_a_base_writes_the_marker_and_forget_removes_it() {
        let dir = tmp("marker");
        let store = Fake::default();
        assert_eq!(save_key_with(&store, &FileRead::Absent, Some(&dir), KEY), Err(NOT_CONFIGURED.to_string()));
        assert!(!marker_present(&dir) && store.value.borrow().is_none());
        assert!(save_key_with(&store, &text(OWN), Some(&dir), KEY).is_ok());
        assert!(marker_present(&dir));
        assert!(std::fs::read_to_string(dir.join("share-key.json")).unwrap().contains("share.example.invalid"));
        // The marked key cannot be replaced or used without the base.
        assert_eq!(save_key_with(&store, &FileRead::Absent, Some(&dir), KEY), Err(NOT_CONFIGURED.to_string()));
        assert!(forget_key_with(&store, Some(&dir)).is_ok());
        assert!(!marker_present(&dir));
        assert!(store.value.borrow().is_none());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_failed_forget_keeps_the_marker_and_legacy_stays_refused() {
        struct Stuck(Fake);
        impl TokenStore for Stuck {
            fn load(&self) -> Fetch<String> {
                self.0.load()
            }
            fn save(&self, v: &str) -> bool {
                self.0.save(v)
            }
            fn delete(&self) {}
        }
        let dir = tmp("stuck");
        let store = Stuck(Fake::default());
        assert!(save_key_with(&store, &text(OWN), Some(&dir), KEY).is_ok());
        assert_eq!(forget_key_with(&store, Some(&dir)), Err(FAILED.to_string()));
        assert!(marker_present(&dir));
        assert_eq!(share_base(&FileRead::Absent, true, marker_present(&dir)), Err(NOT_CONFIGURED.to_string()));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_failed_marker_write_refuses_the_save_and_stores_no_key() {
        let dir = tmp("nowrite");
        // The config dir path is a regular file, so the marker cannot be written.
        let blocked = dir.join("f");
        std::fs::write(&blocked, "x").unwrap();
        let store = Fake::default();
        assert_eq!(save_key_with(&store, &text(OWN), Some(&blocked), KEY), Err(FAILED.to_string()));
        assert!(store.value.borrow().is_none());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_marker_for_another_base_still_blocks_legacy_once_the_base_is_removed() {
        let dir = tmp("otherbase");
        std::fs::write(dir.join("share-key.json"), r#"{"base":"https://old.example.invalid"}"#).unwrap();
        assert!(marker_present(&dir));
        let http = Http::new(201, GOOD);
        let (r, _) = run_marked(Some("{}"), marker_present(&dir), src(10), &keyed(), &http);
        assert_eq!(r, Err(NOT_CONFIGURED.to_string()));
        assert!(http.seen.borrow().is_empty());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn the_owner_can_rotate_without_a_base_and_no_marker_is_written() {
        let dir = tmp("rotate");
        assert!(save_key_with(&keyed(), &FileRead::Absent, Some(&dir), "another-upload-key-0123456789").is_ok());
        assert!(!marker_present(&dir));
        // A key whose read failed counts as existing, so it can be replaced.
        let broken = Fake::default();
        broken.read_fails.set(true);
        assert!(save_key_with(&broken, &text("{}"), Some(&dir), KEY).is_ok());
        assert!(!marker_present(&dir));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_marker_that_cannot_be_checked_counts_as_present() {
        // A path under a regular file is not "not found", so the check refuses legacy.
        let dir = tmp("badmarker");
        let file = dir.join("f");
        std::fs::write(&file, "x").unwrap();
        assert!(marker_present(&file));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn no_key_is_no_key_and_nothing_is_sent() {
        let http = Http::new(201, GOOD);
        let (r, copied) = run(src(10), &Fake::default(), &http);
        assert_eq!(r, Err(NO_KEY.to_string()));
        assert!(http.seen.borrow().is_empty());
        assert!(copied.is_empty());
        // A store that cannot be read is the same word.
        let broken = Fake::default();
        broken.read_fails.set(true);
        assert_eq!(run(src(10), &broken, &http).0, Err(NO_KEY.to_string()));
        assert!(http.seen.borrow().is_empty());
    }

    #[test]
    fn a_refused_key_is_bad_key() {
        for status in [401u16, 403] {
            let http = Http::new(status, r#"{"error":"unauthorized"}"#);
            let (r, copied) = run(src(10), &keyed(), &http);
            assert_eq!(r, Err(BAD_KEY.to_string()));
            assert!(copied.is_empty());
        }
    }

    #[test]
    fn a_413_is_too_big() {
        let http = Http::new(413, r#"{"error":"too-big"}"#);
        assert_eq!(run(src(10), &keyed(), &http).0, Err(TOO_BIG.to_string()));
    }

    #[test]
    fn the_size_check_comes_before_any_read_or_send() {
        let http = Http::new(201, GOOD);
        assert_eq!(run(src(MAX_BYTES + 1), &keyed(), &http).0, Err(TOO_BIG.to_string()));
        assert!(http.seen.borrow().is_empty());
        assert!(http.read.borrow().is_empty());
        // Exactly 100 MB is allowed.
        assert!(run(src(MAX_BYTES), &keyed(), &http).0.is_ok());
    }

    #[test]
    fn a_gone_or_refused_file_is_missing() {
        let http = Http::new(201, GOOD);
        for why in ["missing", "refused", "anything"] {
            assert_eq!(run(Err(why.to_string()), &keyed(), &http).0, Err(MISSING.to_string()));
        }
        assert_eq!(run(Err(FAILED.to_string()), &keyed(), &http).0, Err(FAILED.to_string()));
        assert!(http.seen.borrow().is_empty());
    }

    #[test]
    fn other_statuses_and_no_answer_are_failed() {
        for status in [0u16, 200, 400, 404, 429, 500, 502] {
            let http = Http::new(status, GOOD);
            assert_eq!(run(src(10), &keyed(), &http).0, Err(FAILED.to_string()), "{status}");
        }
    }

    #[test]
    fn a_malformed_or_foreign_link_is_failed_and_not_copied() {
        let long = "a".repeat(33);
        let long_url = format!("https://go-ae.org/s/{long}");
        // (url, code): each pair breaks one rule while the other half looks fine.
        let pairs: [(&str, &str); 14] = [
            ("https://evil.example/s/abc", "abc"),
            ("http://go-ae.org/s/abc", "abc"),
            ("https://go-ae.org.evil.example/s/abc", "abc"),
            ("https://go-ae.org/s/", ""),
            ("https://go-ae.org/s/a/b", "a/b"),
            ("https://go-ae.org/s/a b", "a b"),
            ("https://go-ae.org/s/abc?x=1", "abc?x=1"),
            ("https://go-ae.org/s/abc#x", "abc#x"),
            ("https://go-ae.org/api/share", "share"),
            ("https://go-ae.org/s/ab\ncd", "ab\ncd"),
            (long_url.as_str(), long.as_str()),
            ("https://go-ae.org/s/abc", "abd"),
            ("https://go-ae.org/s/abc/", "abc"),
            ("https://go-ae.org/s/abc", "https://go-ae.org/s/abc"),
        ];
        let mut bodies: Vec<String> = pairs.iter().map(|(u, c)| serde_json::json!({ "url": u, "code": c }).to_string()).collect();
        bodies.extend(["", "not json", "{}", r#"{"url":42,"code":"abc"}"#, r#"{"url":"https://go-ae.org/s/abc","code":42}"#].map(String::from));
        for body in &bodies {
            let http = Http::new(201, body);
            let (r, copied) = run(src(10), &keyed(), &http);
            assert_eq!(r, Err(FAILED.to_string()), "{body}");
            assert!(copied.is_empty(), "{body}");
        }
    }

    #[test]
    fn an_answer_without_a_code_or_with_another_code_is_failed() {
        for body in [
            r#"{"url":"https://go-ae.org/s/k7Qm2x"}"#,
            r#"{"url":"https://go-ae.org/s/k7Qm2x","code":null}"#,
            r#"{"url":"https://go-ae.org/s/k7Qm2x","code":"other1"}"#,
            r#"{"url":"https://go-ae.org/s/k7Qm2x","code":"k7Qm2"}"#,
            r#"{"url":"https://go-ae.org/s/k7Qm2x","code":""}"#,
        ] {
            let http = Http::new(201, body);
            let (r, copied) = run(src(10), &keyed(), &http);
            assert_eq!(r, Err(FAILED.to_string()), "{body}");
            assert!(copied.is_empty(), "{body}");
        }
        assert_eq!(link_in(GOOD, LEGACY_BASE), Some("https://go-ae.org/s/k7Qm2x".to_string()));
    }

    #[test]
    fn a_clipboard_that_fails_still_answers_the_link() {
        let http = Http::new(201, GOOD);
        let r = share_with(src(10), &FileRead::Absent, false, &keyed(), &http, &|_| Err("failed".to_string()));
        assert_eq!(r, Ok(Shared { url: "https://go-ae.org/s/k7Qm2x".to_string(), copied: false }));
        // The file went up once.
        assert_eq!(http.seen.borrow().len(), 1);
    }

    #[test]
    fn the_answer_to_the_page_is_url_and_copied() {
        let shown = serde_json::to_string(&Shared { url: "https://go-ae.org/s/k7Qm2x".to_string(), copied: false }).unwrap();
        assert_eq!(shown, r#"{"url":"https://go-ae.org/s/k7Qm2x","copied":false}"#);
    }

    #[test]
    fn file_names_are_only_the_name_with_safe_characters_and_a_cap() {
        assert_eq!(safe_name(r"C:\Users\example\Pictures\Sales overview.png"), "Sales_overview.png");
        assert_eq!(safe_name("/home/example/a.b.gif"), "a.b.gif");
        assert_eq!(safe_name(r"C:\x\y\name.mp4"), "name.mp4");
        assert_eq!(safe_name("caf\u{e9}\r\n\t:*?.png"), "caf_______.png");
        assert_eq!(safe_name(r"C:\x\.hidden"), "hidden");
        assert_eq!(safe_name(r"C:\x\..."), "capture");
        assert_eq!(safe_name(""), "capture");
        let long = format!(r"C:\x\{}.png", "a".repeat(300));
        let got = safe_name(&long);
        assert_eq!(got.chars().count(), NAME_CHARS);
        assert!(got.ends_with(".png"));
        let no_ext = safe_name(&"b".repeat(300));
        assert_eq!(no_ext.chars().count(), NAME_CHARS);
        assert!(safe_name(&long).chars().all(|c| c.is_ascii_graphic()));
    }

    #[test]
    fn the_key_is_never_in_any_answer() {
        let mut answers: Vec<String> = Vec::new();
        for status in [0u16, 201, 401, 403, 413, 500] {
            // The server echoing the key back must not change what the page sees.
            let body = format!(r#"{{"error":"{KEY}","url":"https://evil.example/{KEY}"}}"#);
            let http = Http::new(status, &body);
            if let Err(e) = run(src(10), &keyed(), &http).0 {
                answers.push(e);
            }
        }
        answers.push(run(src(10), &Fake::default(), &Http::new(201, GOOD)).0.unwrap_err());
        answers.push(run(Err(KEY.to_string()), &keyed(), &Http::new(201, GOOD)).0.unwrap_err());
        assert!(answers.len() >= 7);
        for a in answers {
            assert!(!a.contains(KEY), "{a}");
            assert!(["no-key", "bad-key", "too-big", "missing", "failed", "not-configured"].contains(&a.as_str()), "{a}");
        }
        let shown = format!("{:?}", status_with(&keyed()));
        assert!(!shown.contains(KEY));
        assert_eq!(serde_json::to_string(&status_with(&keyed())).unwrap(), "{\"set\":true,\"unreadable\":false}");
    }

    #[test]
    fn the_credential_target_is_the_share_upload_one() {
        assert_eq!(target(), "WidgetWall2/share/upload/0");
        assert_ne!(target(), crate::wall2_oauth::credential_target("home", "desk", 0));
    }

    #[test]
    fn only_the_wall_window_may_ask_and_it_is_checked_first() {
        assert!(crate::wall2_meet::require_wall2("main").is_err());
        let src = include_str!("wall2_share.rs").replace("\r\n", "\n");
        for name in ["wall2_captures_share", "wall2_share_key_status", "wall2_share_key_set", "wall2_share_key_forget"] {
            let needle = format!("pub async fn {}(", name);
            let at = src.find(&needle).expect("command");
            let body = &src[at..];
            let open = body.find('{').expect("body");
            let first = body[open + 1..].trim_start();
            assert!(first.starts_with("crate::wall2_meet::require_wall2(window.label())?;"), "{name}");
        }
    }

    #[test]
    fn the_source_never_logs() {
        let src = include_str!("wall2_share.rs").replace("\r\n", "\n");
        for m in ["print", "eprint", "dbg", "log", "info", "warn", "debug"] {
            assert!(!src.contains(&format!("{m}!(")), "{m}");
        }
    }
}
