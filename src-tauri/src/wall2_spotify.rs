//! Spotify Web API for Wall 2. Secrets stay in Credential Manager and upstream text is bounded.

use crate::wall2_meet::store::{BlobStore, CredBlobs, Fetch, CHUNK, MAX_CHUNKS};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::io::Read;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{Manager, WebviewWindow};
use tauri_plugin_opener::OpenerExt;

const NOT_SETUP: &str = "not set up";
const SIGN_AGAIN: &str = "sign in again";
const BUSY: &str = "busy";
const NO_DEVICE: &str = "no device";
const NO_CONNECTION: &str = "no connection";
const NOT_YOURS: &str = "not yours";
const GONE: &str = "no longer offered";
const NEEDS_SIGN_IN: &str = "needs sign in";
/// The one permission that saves and removes a track in the library. The sign-in asks for it; a sign-in made before it was added does not hold it.
const LIBRARY_SCOPE: &str = "user-library-modify";
const STARTING: &str = "starting";
const CHOOSE: &str = "choose";
const RESTRICTED: &str = "restricted";
const DEVICE_GONE: &str = "device gone";
const NOT_INSTALLED: &str = "not installed";
/// How long a start waits for a computer to appear. The front end counts the same time in
/// `START_WAIT_S` (wall/src/unwind/spotify/model.ts); change both together.
const START_WAIT: Duration = Duration::from_secs(30);
const CALLBACK: &str = "/callback";
const SCOPE: &str = "user-read-playback-state user-modify-playback-state user-read-currently-playing playlist-read-private playlist-read-collaborative user-library-read user-read-recently-played user-library-modify";
const MAX_BODY: u64 = 1_000_000;
const ANSWER_BODY: u64 = 64 * 1024;
/// The most of a 403 answer that is read.
const FORBIDDEN_BODY: u64 = 4 * 1024;
const TRACK_BODY: u64 = 512 * 1024;
/// The saved albums list: every saved album carries its songs (up to 50 each), so 50 albums run past `TRACK_BODY`.
const ALBUMS_BODY: u64 = 8 * 1024 * 1024;
const PAGE_SIZE: usize = 50;

#[derive(Clone, Debug, PartialEq)]
struct Config { client_id: String, redirect_port: u16 }

fn parse_config(text: Option<&str>) -> Result<Config, &'static str> {
    let text = text.ok_or(NOT_SETUP)?;
    if text.len() > 4096 { return Err(NOT_SETUP) }
    let value: Value = serde_json::from_str(text).map_err(|_| NOT_SETUP)?;
    let client_id = value.get("clientId").and_then(Value::as_str).ok_or(NOT_SETUP)?;
    if client_id.len() != 32 || !client_id.bytes().all(|b| b.is_ascii_hexdigit()) { return Err(NOT_SETUP) }
    let port = match value.get("redirectPort") { None => 8898, Some(v) => v.as_u64().ok_or(NOT_SETUP)? };
    if !(1024..=65535).contains(&port) { return Err(NOT_SETUP) }
    Ok(Config { client_id: client_id.to_string(), redirect_port: port as u16 })
}

fn config(app: &tauri::AppHandle) -> Result<Config, String> {
    let dir = app.path().app_config_dir().map_err(|_| NOT_SETUP.to_string())?;
    read_config_file(&dir.join("spotify.json"))
}

fn read_config_file(path: &std::path::Path) -> Result<Config, String> {
    let mut bytes = Vec::new();
    let mut file = std::fs::File::open(path).map_err(|_| NOT_SETUP.to_string())?;
    file.take(4097).read_to_end(&mut bytes).map_err(|_| NOT_SETUP.to_string())?;
    if bytes.len() > 4096 { return Err(NOT_SETUP.to_string()) }
    let text = String::from_utf8(bytes).map_err(|_| NOT_SETUP.to_string())?;
    parse_config(Some(&text)).map_err(str::to_string)
}

fn require(window: &WebviewWindow) -> Result<(), String> { crate::wall2_meet::require_wall2(window.label()) }

fn authorize_url(cfg: &Config, challenge: &str, state: &str) -> String {
    use urlencoding::encode;
    let redirect = format!("http://127.0.0.1:{}{CALLBACK}", cfg.redirect_port);
    format!("https://accounts.spotify.com/authorize?client_id={}&response_type=code&redirect_uri={}&scope={}&code_challenge_method=S256&code_challenge={}&state={}",
        encode(&cfg.client_id), encode(&redirect), encode(SCOPE), encode(challenge), encode(state))
}

fn secret_target(n: usize) -> String { crate::wall2_oauth::credential_target("spotify", "refresh", n) }

fn load_refresh() -> Result<Option<String>, &'static str> {
    let mut bytes = Vec::new();
    for n in 0..MAX_CHUNKS {
        match CredBlobs.read(&secret_target(n)) {
            Fetch::Found(v) => bytes.extend(v),
            Fetch::Missing if n == 0 => return Ok(None),
            Fetch::Missing => break,
            Fetch::Failed => return Err("failed"),
        }
    }
    String::from_utf8(bytes).map(Some).map_err(|_| "failed")
}

fn save_refresh(value: &str) -> bool {
    if value.len() > CHUNK * MAX_CHUNKS { return false }
    for (n, part) in value.as_bytes().chunks(CHUNK).enumerate() {
        if !CredBlobs.write(&secret_target(n), part) { return false }
    }
    let used = value.as_bytes().chunks(CHUNK).count();
    for n in used..MAX_CHUNKS { CredBlobs.remove(&secret_target(n)) }
    true
}

fn delete_refresh() { for n in 0..MAX_CHUNKS { CredBlobs.remove(&secret_target(n)) } }

trait Creds: Send + Sync {
    fn load(&self) -> Result<Option<String>, &'static str>;
    fn save(&self, value: &str) -> bool;
    fn delete(&self);
    fn delete_if_equal(&self, expected: &str) { if self.load().ok().flatten().as_deref() == Some(expected) { self.delete(); } }
}

struct RealCreds;
impl Creds for RealCreds {
    fn load(&self) -> Result<Option<String>, &'static str> { load_refresh() }
    fn save(&self, value: &str) -> bool { save_refresh(value) }
    fn delete(&self) { delete_refresh() }
}

#[derive(Clone, Debug)]
struct HttpReply { status: u16, retry_after: Option<u64>, body: Vec<u8> }
trait Http: Send + Sync {
    fn token(&self, form: &[(&str, &str)]) -> Result<HttpReply, ()>;
    fn token_timeout(&self, form: &[(&str, &str)], _timeout: Duration) -> Result<HttpReply, ()> { self.token(form) }
    fn api(&self, method: &str, path: &str, bearer: &str, payload: Option<&Value>, limit: u64) -> Result<HttpReply, ()>;
    fn api_timeout(&self, method: &str, path: &str, bearer: &str, payload: Option<&Value>, limit: u64, _timeout: Duration) -> Result<HttpReply, ()> {
        self.api(method, path, bearer, payload, limit)
    }
}

struct RealHttp;
impl Http for RealHttp {
    fn token(&self, form: &[(&str, &str)]) -> Result<HttpReply, ()> {
        http_reply(agent().post("https://accounts.spotify.com/api/token").send_form(form))
    }
    fn token_timeout(&self, form: &[(&str, &str)], timeout: Duration) -> Result<HttpReply, ()> {
        let bounded=ureq::AgentBuilder::new().timeout(timeout.max(Duration::from_millis(1))).redirects(0).build();
        http_reply(bounded.post("https://accounts.spotify.com/api/token").send_form(form))
    }
    fn api(&self, method: &str, path: &str, bearer: &str, payload: Option<&Value>, limit: u64) -> Result<HttpReply, ()> {
        self.api_timeout(method, path, bearer, payload, limit, Duration::from_secs(6))
    }
    fn api_timeout(&self, method: &str, path: &str, bearer: &str, payload: Option<&Value>, limit: u64, timeout: Duration) -> Result<HttpReply, ()> {
        let url = format!("https://api.spotify.com/v1{path}");
        let bounded = ureq::AgentBuilder::new().timeout(timeout.max(Duration::from_millis(1))).redirects(0).build();
        let request = match method { "GET" => bounded.get(&url), "PUT" => bounded.put(&url), "POST" => bounded.post(&url), "DELETE" => bounded.delete(&url), _ => return Err(()) }.set("Authorization", &format!("Bearer {bearer}"));
        let result = match payload { Some(value) => request.set("Content-Type", "application/json").send_string(&value.to_string()), None if sends_empty_body(method) => request.send_string(""), None => request.call() };
        http_reply_with_limit(result, limit)
    }
}

/// A POST or PUT with no payload still sends an empty body, so the request carries `Content-Length: 0`: without it Spotify
/// answers 411 Length Required, and pause, resume, play and transfer never happen.
fn sends_empty_body(method: &str) -> bool { matches!(method, "POST" | "PUT") }
fn http_reply(result: Result<ureq::Response, ureq::Error>) -> Result<HttpReply, ()> {
    let response = match result { Ok(r) | Err(ureq::Error::Status(_, r)) => r, Err(_) => return Err(()) };
    let status = response.status();
    let retry_after = response.header("Retry-After").and_then(|v| v.parse::<u64>().ok());
    let body = if (200..300).contains(&status) || status == 400 { match body(response, MAX_BODY) { Ok(bytes) => bytes, Err(_) => return Ok(HttpReply { status: 598, retry_after: None, body: Vec::new() }) } } else { Vec::new() };
    Ok(HttpReply { status, retry_after, body })
}
fn http_reply_with_limit(result: Result<ureq::Response, ureq::Error>, limit: u64) -> Result<HttpReply, ()> {
    let response = match result { Ok(r) | Err(ureq::Error::Status(_, r)) => r, Err(_) => return Err(()) };
    let status = response.status();
    let retry_after = response.header("Retry-After").and_then(|v| v.parse::<u64>().ok());
    let bytes = if (200..300).contains(&status) { match body(response, limit) { Ok(bytes) => bytes, Err(_) => return Ok(HttpReply { status: 598, retry_after: None, body: Vec::new() }) } }
        // API error text is kept only long enough to choose a fixed reason. Oversized text is dropped.
        else if (400..500).contains(&status) { body(response, FORBIDDEN_BODY).unwrap_or_default() } else { Vec::new() };
    Ok(HttpReply { status, retry_after, body: bytes })
}

struct Token { access: String, expires: Instant }
static TOKEN: OnceLock<Mutex<Option<Token>>> = OnceLock::new();
fn token() -> &'static Mutex<Option<Token>> { TOKEN.get_or_init(|| Mutex::new(None)) }
static REFRESH: OnceLock<Mutex<()>> = OnceLock::new();
fn refresh_lock() -> &'static Mutex<()> { REFRESH.get_or_init(|| Mutex::new(())) }
static NOT_BEFORE: OnceLock<Mutex<Option<Instant>>> = OnceLock::new();
fn not_before() -> &'static Mutex<Option<Instant>> { NOT_BEFORE.get_or_init(|| Mutex::new(None)) }
#[derive(Clone, Debug, PartialEq)] struct Profile { id: String, display_name: Option<String> }
static PROFILE: OnceLock<Mutex<Option<Profile>>> = OnceLock::new();
fn profile_cache() -> &'static Mutex<Option<Profile>> { PROFILE.get_or_init(|| Mutex::new(None)) }
static PROFILE_FETCH: OnceLock<Mutex<()>> = OnceLock::new();
fn profile_fetch_lock() -> &'static Mutex<()> { PROFILE_FETCH.get_or_init(|| Mutex::new(())) }
static PROFILE_GEN: AtomicU64 = AtomicU64::new(0);

fn retry_after(seconds: Option<u64>) -> Duration {
    Duration::from_secs(seconds.unwrap_or(5).min(60))
}
fn back_off_for(wait: Duration) { *not_before().lock().unwrap() = Some(Instant::now() + wait); }
fn check_backoff() -> Result<(), String> {
    if not_before().lock().unwrap().is_some_and(|at| at > Instant::now()) { Err(BUSY.into()) } else { Ok(()) }
}

fn agent() -> &'static ureq::Agent {
    static AGENT: OnceLock<ureq::Agent> = OnceLock::new();
    AGENT.get_or_init(|| ureq::AgentBuilder::new().timeout(Duration::from_secs(6)).redirects(0).build())
}

fn read_limited(reader: &mut dyn Read, limit: u64) -> Result<Vec<u8>, &'static str> {
    let mut out = Vec::new();
    reader.take(limit + 1).read_to_end(&mut out).map_err(|_| "down")?;
    if out.len() as u64 > limit { Err("down") } else { Ok(out) }
}
fn body(resp: ureq::Response, limit: u64) -> Result<Vec<u8>, &'static str> { read_limited(&mut resp.into_reader(), limit) }

#[derive(Debug, PartialEq)]
/// `Ok(access token, seconds it lasts, a replacement refresh token, the scopes Spotify says the token holds)`.
enum TokenReply { Ok(String, u64, Option<String>, Option<String>), Refused, Busy(Duration), Down }

/// The `scope` field of a token answer, or nothing when it is absent, not text or implausibly long.
fn scope_field(v: &Value) -> Option<String> { v.get("scope").and_then(Value::as_str).filter(|s| s.len() <= 2048).map(str::to_string) }

/// The scopes the last token answer named. Nothing until an answer has: after a restart only a refresh token is stored, so the list is
/// unknown until the first refresh answers. A refresh answer without the field leaves the last known list.
static SCOPES: OnceLock<Mutex<Option<String>>> = OnceLock::new();
fn scopes() -> &'static Mutex<Option<String>> { SCOPES.get_or_init(|| Mutex::new(None)) }
fn has_scope(list: Option<&str>, wanted: &str) -> bool { list.is_some_and(|l| l.split_whitespace().any(|s| s == wanted)) }
/// What the page is told about saving songs: `Yes` when the list is known and holds the library permission, `No` when it is known and does not,
/// `Unknown` until a token answer has named a list (after a restart, or when no answer ever does). Only `No` dims the heart.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
enum CanSave { Yes, No, Unknown }
fn can_save() -> CanSave { match scopes().lock().unwrap().as_deref() { None => CanSave::Unknown, Some(l) if has_scope(Some(l), LIBRARY_SCOPE) => CanSave::Yes, Some(_) => CanSave::No } }
/// A refresh answer: replace the list when it names one, keep the last known list when it does not.
fn note_refresh_scope(scope: Option<String>) { if scope.is_some() { *scopes().lock().unwrap() = scope } }
/// Spotify refused a save for a missing scope: the list no longer holds the library permission, whatever it said before.
fn note_scope_missing() {
    let mut list = scopes().lock().unwrap();
    let kept = list.as_deref().unwrap_or("").split_whitespace().filter(|s| *s != LIBRARY_SCOPE).collect::<Vec<_>>().join(" ");
    *list = Some(kept);
}

fn token_reply(result: Result<HttpReply, ()>) -> TokenReply {
    match result {
        Ok(resp) if (200..300).contains(&resp.status) => {
            let Ok(v) = serde_json::from_slice::<Value>(&resp.body) else { return TokenReply::Down };
            let Some(access) = v.get("access_token").and_then(Value::as_str) else { return TokenReply::Down };
            let expiry = v.get("expires_in").and_then(Value::as_u64).unwrap_or(3600).min(86400);
            let refresh = v.get("refresh_token").and_then(Value::as_str).map(str::to_string);
            TokenReply::Ok(access.to_string(), expiry, refresh, scope_field(&v))
        }
        Ok(resp) if resp.status == 429 => TokenReply::Busy(retry_after(resp.retry_after)),
        Ok(resp) if resp.status == 401 => TokenReply::Refused,
        Ok(resp) if resp.status == 400 && serde_json::from_slice::<Value>(&resp.body).ok().and_then(|v| v.get("error")?.as_str().map(str::to_string)).as_deref() == Some("invalid_grant") => TokenReply::Refused,
        _ => TokenReply::Down,
    }
}

fn exchange(http: &dyn Http, cfg: &Config, code: &str, verifier: &str) -> TokenReply {
    let redirect = format!("http://127.0.0.1:{}{CALLBACK}", cfg.redirect_port);
    token_reply(http.token(&[
        ("client_id", cfg.client_id.as_str()), ("grant_type", "authorization_code"), ("code", code),
        ("redirect_uri", redirect.as_str()), ("code_verifier", verifier),
    ]))
}

fn refresh(http: &dyn Http, cfg: &Config, value: &str, timeout: Option<Duration>) -> TokenReply {
    let form=[
        ("client_id", cfg.client_id.as_str()), ("grant_type", "refresh_token"), ("refresh_token", value),
    ];
    token_reply(match timeout { Some(limit)=>http.token_timeout(&form,limit), None=>http.token(&form) })
}

fn access_with(cfg: &Config, force: bool, http: &dyn Http, creds: &dyn Creds) -> Result<String, String> {
    access_with_deadline(cfg,force,http,creds,None)
}
fn access_with_deadline(cfg: &Config, force: bool, http: &dyn Http, creds: &dyn Creds, deadline: Option<Instant>) -> Result<String, String> {
    check_backoff()?;
    if !force {
        if let Some(t) = token().lock().unwrap().as_ref() {
            if t.expires > Instant::now() + Duration::from_secs(60) { return Ok(t.access.clone()) }
        }
    }
    let _refresh_guard = refresh_lock().lock().unwrap();
    if !force {
        if let Some(t) = token().lock().unwrap().as_ref() {
            if t.expires > Instant::now() + Duration::from_secs(60) { return Ok(t.access.clone()) }
        }
    }
    let refresh_value = creds.load().map_err(|_| SIGN_AGAIN.to_string())?.ok_or_else(|| SIGN_AGAIN.to_string())?;
    let started = Instant::now();
    let timeout=deadline.map(|at| at.saturating_duration_since(Instant::now()));
    if timeout.is_some_and(|left| left.is_zero()) { return Err(NO_DEVICE.into()) }
    match refresh(http, cfg, &refresh_value, timeout) {
        TokenReply::Ok(access, seconds, replacement, scope) => {
            if let Some(v) = replacement { if !creds.save(&v) { return Err("failed".into()) } }
            note_refresh_scope(scope);
            *token().lock().unwrap() = Some(Token { access: access.clone(), expires: Instant::now() + Duration::from_secs(seconds) });
            crate::wall2_spotify_log::write(crate::wall2_spotify_log::Event::RefreshOk, crate::wall2_spotify_log::Reason::None, 200, started.elapsed().as_millis());
            Ok(access)
        }
        TokenReply::Refused => {
            creds.delete_if_equal(&refresh_value);
            *token().lock().unwrap() = None;
            crate::wall2_spotify_log::write(crate::wall2_spotify_log::Event::RefreshRefused, crate::wall2_spotify_log::Reason::SignInAgain, 400, started.elapsed().as_millis());
            Err(SIGN_AGAIN.into())
        }
        TokenReply::Busy(wait) => { back_off_for(wait); Err(BUSY.into()) }
        TokenReply::Down => { crate::wall2_spotify_log::write(crate::wall2_spotify_log::Event::ApiFailed, crate::wall2_spotify_log::Reason::Down, 0, started.elapsed().as_millis()); Err("down".into()) },
    }
}

fn access(cfg: &Config, force: bool) -> Result<String, String> { access_with(cfg, force, &RealHttp, &RealCreds) }

pub(crate) fn clean(value: Option<&Value>, max: usize) -> Option<String> {
    let s: String = value?.as_str()?.chars().filter(|c| !c.is_control() && !matches!(*c, '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{206f}')).collect();
    let s: String = s.trim().chars().take(max).collect();
    (!s.is_empty()).then_some(s)
}

pub(crate) fn valid_id(s: &str) -> bool { s.len() == 22 && s.bytes().all(|b| b.is_ascii_alphanumeric()) }
fn valid_device_id(s: &str) -> bool { (1..=64).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-')) }
fn spotify_image_host(host: &str) -> bool {
    let host = host.to_ascii_lowercase();
    !host.is_empty() && !host.ends_with('.') && !host.split('.').any(str::is_empty) && [".scdn.co", ".spotifycdn.com"].iter().any(|parent| host.strip_suffix(parent).is_some_and(|prefix| !prefix.is_empty()))
}
fn valid_image(s: &str) -> bool {
    s.len() <= 2048 && tauri::Url::parse(s).ok().is_some_and(|u| u.scheme() == "https" && u.port().is_none() && u.username().is_empty() && u.password().is_none() && u.host_str().is_some_and(spotify_image_host))
}
fn refused_cover_count(v: &Value) -> usize {
    match v {
        Value::Array(values) => values.iter().map(refused_cover_count).sum(),
        Value::Object(object) => object.iter().map(|(key, value)| {
            if key == "images" { value.as_array().into_iter().flatten().filter_map(|image| image.get("url").and_then(Value::as_str)).filter(|url| !valid_image(url)).count() } else { refused_cover_count(value) }
        }).sum(),
        _ => 0,
    }
}
fn log_refused_covers(v: &Value) {
    let count = refused_cover_count(v);
    if count > 0 { crate::wall2_spotify_log::write(crate::wall2_spotify_log::Event::CoverRefused, crate::wall2_spotify_log::Reason::None, count.min(u16::MAX as usize) as u16, 0); }
}
fn image_near(v: &Value, target: u64) -> Option<String> {
    let images = v.as_array()?;
    images.iter().filter_map(|x| {
        let url = x.get("url")?.as_str()?;
        Some((x.get("width")?.as_u64()?, url)).filter(|(_, url)| valid_image(url))
    }).min_by_key(|(width, _)| width.abs_diff(target)).map(|(_, url)| url.to_string()).or_else(|| images.iter().find_map(|x| x.get("url").and_then(Value::as_str).filter(|url| valid_image(url)).map(str::to_string)))
}

fn artists(v: &Value) -> Option<String> {
    let joined = v.as_array()?.iter().filter_map(|a| clean(a.get("name"), 80)).collect::<Vec<_>>().join(", ");
    clean(Some(&Value::String(joined)), 80)
}

// Only a song of a search answer carries `duration_ms`; every other list leaves the key out.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Item { pub id: String, pub name: String, pub kind: String, pub image_url: Option<String>, pub thumb_url: Option<String>, pub subtitle: Option<String>, pub count: Option<u32>, #[serde(default, skip_serializing_if = "Option::is_none")] pub duration_ms: Option<u32> }

fn shape_item(v: &Value, kind: &str, current_user: Option<&Profile>) -> Option<Item> {
    let id = v.get("id")?.as_str()?;
    if !valid_id(id) { return None }
    let images = if kind == "track" { v.get("album").and_then(|a| a.get("images")).unwrap_or(&Value::Null) } else { v.get("images").unwrap_or(&Value::Null) };
    let subtitle = match kind {
        "playlist" => {
            let own = current_user.is_some_and(|me| v.pointer("/owner/id").and_then(Value::as_str) == Some(&me.id));
            let owner = own.then(|| clean(v.pointer("/owner/display_name"), 71).or_else(|| current_user.and_then(|me| me.display_name.as_ref().and_then(|name| clean(Some(&Value::String(name.clone())), 71))))).flatten();
            Some(owner.map_or_else(|| "Playlist".to_string(), |name| format!("Playlist, {name}")))
        }
        "album" => artists(v.get("artists").unwrap_or(&Value::Null)),
        "track" => artists(v.get("artists").unwrap_or(&Value::Null)),
        _ => None,
    }.and_then(|s| clean(Some(&Value::String(s)), 80));
    let count = match kind { "playlist" => v.pointer("/items/total").or_else(|| v.pointer("/tracks/total")), "album" => v.get("total_tracks"), _ => None }.and_then(Value::as_u64).and_then(|n| u32::try_from(n).ok());
    Some(Item { id: id.into(), name: clean(v.get("name"), 160)?, kind: kind.into(), image_url: image_near(images, 300), thumb_url: image_near(images, 64), subtitle, count, duration_ms: None })
}

fn shape_list(v: &Value, kind: &str, current_user: Option<&Profile>) -> Vec<Item> {
    v.get("items").and_then(Value::as_array).into_iter().flatten().take(PAGE_SIZE).filter_map(|x| {
        let candidate = if kind == "album" { x.get("album").unwrap_or(x) } else if kind == "track" { x.get("track").unwrap_or(x) } else { x };
        shape_item(candidate, kind, current_user)
    }).collect()
}

#[derive(Debug, PartialEq)] enum ReadAnswer { Empty, Json(Value) }
#[derive(Clone, Copy, Debug, PartialEq)]
enum RefusalReason { Scope, NotAllowedUser, Premium, Market, BadRequest, Other }
impl RefusalReason {
    fn word(self) -> &'static str { match self { Self::Scope => "scope", Self::NotAllowedUser => "not-allowed-user", Self::Premium => "premium", Self::Market => "market", Self::BadRequest => "bad-request", Self::Other => "other" } }
    fn log_reason(self) -> crate::wall2_spotify_log::Reason { match self { Self::Scope => crate::wall2_spotify_log::Reason::Scope, Self::NotAllowedUser => crate::wall2_spotify_log::Reason::NotAllowedUser, Self::Premium => crate::wall2_spotify_log::Reason::Premium, Self::Market => crate::wall2_spotify_log::Reason::Market, Self::BadRequest => crate::wall2_spotify_log::Reason::BadRequest, Self::Other => crate::wall2_spotify_log::Reason::Other } }
}
fn refusal_reason(status: u16, body: &[u8]) -> RefusalReason {
    if body.len() as u64 > FORBIDDEN_BODY { return RefusalReason::Other }
    let Some(error) = serde_json::from_slice::<Value>(body).ok().and_then(|v| v.get("error").cloned()) else { return RefusalReason::Other };
    let message = error.get("message").and_then(Value::as_str).unwrap_or("");
    let reason = error.get("reason").and_then(Value::as_str).unwrap_or("");
    let text = format!("{message} {reason}").to_lowercase();
    if text.contains("developer dashboard") || text.contains("allow-list") || text.contains("allow list") || text.contains("register") || text.contains("user management") { RefusalReason::NotAllowedUser }
    else if text.contains("premium") { RefusalReason::Premium }
    else if text.contains("scope") || text.contains("permission") { RefusalReason::Scope }
    else if status == 400 && (text.contains("parameter") || text.contains("query parameter")) { RefusalReason::BadRequest }
    else if text.contains("market") || text.contains("country") || text.contains("availability") || text.contains("available in") { RefusalReason::Market }
    else { RefusalReason::Other }
}
fn refused_answer(status: u16, body: &[u8]) -> (String, RefusalReason) {
    let reason = refusal_reason(status, body);
    (format!("refused-{}", reason.word()), reason)
}
fn status_answer(status: u16, playlist_items: bool) -> String {
    match status {
        403 if playlist_items => NOT_YOURS.into(),
        403 => "refused".into(),
        404 | 410 => GONE.into(),
        429 => BUSY.into(),
        500..=599 if status != 598 => format!("server-{status}"),
        598 => "down".into(),
        _ => format!("status-{status}"),
    }
}
/// The answer of a 400 whose message names the page limit; only `search_half` reads it, and it never leaves that function.
const LIMIT_REFUSED: &str = "status-400-limit";
/// True when Spotify's `{"error":{"status":400,"message":"..."}}` body names the limit (case-insensitive).
fn refuses_limit(body: &[u8]) -> bool {
    serde_json::from_slice::<Value>(body).ok().and_then(|v| v.pointer("/error/message").and_then(Value::as_str).map(|m| m.to_lowercase().contains("limit"))).unwrap_or(false)
}
fn read_with(cfg: &Config, path: &str, limit: u64, http: &dyn Http, creds: &dyn Creds) -> Result<ReadAnswer, String> {
    check_backoff()?;
    let started = Instant::now();
    for attempt in 0..2 {
        let bearer = access_with(cfg, attempt == 1, http, creds)?;
        match http.api("GET", path, &bearer, None, limit) {
            Ok(resp) if resp.status == 204 => return Ok(ReadAnswer::Empty),
            Ok(resp) if (200..300).contains(&resp.status) => return serde_json::from_slice(&resp.body).map(ReadAnswer::Json).map_err(|_| "down".into()),
            Ok(resp) if resp.status == 401 && attempt == 0 => { crate::wall2_spotify_log::write(crate::wall2_spotify_log::Event::ApiFailed, crate::wall2_spotify_log::Reason::SignInAgain, 401, started.elapsed().as_millis()); continue },
            Ok(resp) if resp.status == 401 => return Err(SIGN_AGAIN.into()),
            Ok(resp) if resp.status == 429 => { back_off_for(retry_after(resp.retry_after)); crate::wall2_spotify_log::write(crate::wall2_spotify_log::Event::ApiFailed, crate::wall2_spotify_log::Reason::Busy, 429, started.elapsed().as_millis()); return Err(BUSY.into()) }
            Ok(resp) => {
                let playlist_items = path.contains("/playlists/") && path.contains("/items?");
                if (400..500).contains(&resp.status) {
                    let (answer, reason) = refused_answer(resp.status, &resp.body);
                    crate::wall2_spotify_log::write(crate::wall2_spotify_log::Event::ApiFailed, reason.log_reason(), resp.status, started.elapsed().as_millis());
                    if resp.status == 400 && refuses_limit(&resp.body) { return Err(LIMIT_REFUSED.into()) }
                    return Err(if resp.status == 403 && playlist_items { NOT_YOURS.into() } else if resp.status == 403 { answer } else { status_answer(resp.status, playlist_items) })
                }
                crate::wall2_spotify_log::write(crate::wall2_spotify_log::Event::ApiFailed, crate::wall2_spotify_log::Reason::Down, resp.status, started.elapsed().as_millis());
                return Err(status_answer(resp.status, playlist_items))
            }
            Err(_) => { crate::wall2_spotify_log::write(crate::wall2_spotify_log::Event::ApiFailed, crate::wall2_spotify_log::Reason::Down, 0, started.elapsed().as_millis()); return Err(NO_CONNECTION.into()) },
        }
    }
    Err(SIGN_AGAIN.into())
}
fn get_json_with_limit(cfg: &Config, path: &str, limit: u64, http: &dyn Http, creds: &dyn Creds) -> Result<Value, String> { match read_with(cfg, path, limit, http, creds)? { ReadAnswer::Json(value) => Ok(value), ReadAnswer::Empty => Err("down".into()) } }
fn get_json_with(cfg: &Config, path: &str, http: &dyn Http, creds: &dyn Creds) -> Result<Value, String> { get_json_with_limit(cfg, path, ANSWER_BODY, http, creds) }

fn get_json(cfg: &Config, path: &str) -> Result<Value, String> { get_json_with(cfg, path, &RealHttp, &RealCreds) }
fn get_track_json(cfg: &Config, path: &str) -> Result<Value, String> { get_json_with_limit(cfg, path, TRACK_BODY, &RealHttp, &RealCreds) }

fn page_path(page: Option<u32>) -> usize { (page.unwrap_or(0).min(100) as usize) * PAGE_SIZE }

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status { setup: bool, signed_in: bool, reason: Option<String>, can_save: CanSave }

#[tauri::command]
pub async fn wall2_spotify_status(window: WebviewWindow) -> Result<Status, String> {
    require(&window)?;
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || {
        if config(&app).is_err() { return Ok(Status { setup: false, signed_in: false, reason: Some(NOT_SETUP.into()), can_save: CanSave::Unknown }) }
        match load_refresh() { Ok(Some(_)) => Ok(Status { setup: true, signed_in: true, reason: None, can_save: can_save() }), Ok(None) => Ok(Status { setup: true, signed_in: false, reason: None, can_save: CanSave::Unknown }), Err(_) => Ok(Status { setup: true, signed_in: false, reason: Some("failed".into()), can_save: CanSave::Unknown }) }
    }).await.map_err(|_| "failed".to_string())?
}

static SIGNING_IN: AtomicBool = AtomicBool::new(false);
static CANCEL_SIGN_IN: AtomicBool = AtomicBool::new(false);
fn begin_sign_in() -> Result<(), String> { if SIGNING_IN.swap(true, Ordering::SeqCst) { Err(BUSY.into()) } else { CANCEL_SIGN_IN.store(false, Ordering::SeqCst); Ok(()) } }
fn save_sign_in(creds: &dyn Creds, refresh_value: &str, access_value: String, seconds: u64, scope: Option<String>) -> Result<(), String> {
    let _refresh_guard = refresh_lock().lock().unwrap();
    if CANCEL_SIGN_IN.load(Ordering::SeqCst) || !creds.save(refresh_value) { return Err("cancelled".into()) }
    *token().lock().unwrap() = Some(Token { access: access_value, expires: Instant::now() + Duration::from_secs(seconds) });
    // A new sign-in is a new grant: its list replaces the old one, and is unknown when the answer names none.
    *scopes().lock().unwrap() = scope;
    PROFILE_GEN.fetch_add(1, Ordering::SeqCst); *profile_cache().lock().unwrap() = None;
    Ok(())
}
fn sign_out_with(creds: &dyn Creds) {
    CANCEL_SIGN_IN.store(true, Ordering::SeqCst);
    let _refresh_guard = refresh_lock().lock().unwrap();
    creds.delete();
    *token().lock().unwrap() = None;
    *scopes().lock().unwrap() = None;
    PROFILE_GEN.fetch_add(1, Ordering::SeqCst); *profile_cache().lock().unwrap() = None;
}
struct SignInGuard { started: Instant, success: bool }
impl Drop for SignInGuard {
    fn drop(&mut self) {
        SIGNING_IN.store(false, Ordering::SeqCst);
        let event = if self.success { crate::wall2_spotify_log::Event::SignInOk } else { crate::wall2_spotify_log::Event::SignInFailed };
        let reason = if self.success { crate::wall2_spotify_log::Reason::None } else { crate::wall2_spotify_log::Reason::Failed };
        crate::wall2_spotify_log::write(event, reason, if self.success { 200 } else { 0 }, self.started.elapsed().as_millis());
    }
}

#[tauri::command]
pub async fn wall2_spotify_sign_in(window: WebviewWindow) -> Result<(), String> {
    require(&window)?;
    let cfg = config(window.app_handle())?;
    begin_sign_in()?;
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut guard = SignInGuard { started: Instant::now(), success: false };
        crate::wall2_spotify_log::write(crate::wall2_spotify_log::Event::SignInStart, crate::wall2_spotify_log::Reason::None, 0, 0);
        let verifier = crate::wall2_oauth::random_b64(32).ok_or_else(|| "failed".to_string())?;
        let state = crate::wall2_oauth::random_b64(16).ok_or_else(|| "failed".to_string())?;
        let challenge = crate::wall2_oauth::challenge_for(&verifier).ok_or_else(|| "failed".to_string())?;
        let server = tiny_http::Server::http(format!("127.0.0.1:{}", cfg.redirect_port)).map_err(|_| "port busy".to_string())?;
        app.opener().open_url(authorize_url(&cfg, &challenge, &state), None::<&str>).map_err(|_| "failed".to_string())?;
        let code = crate::wall2_oauth::wait_for_callback_cancelled(&server, CALLBACK, &state, Duration::from_secs(180), || CANCEL_SIGN_IN.load(Ordering::SeqCst)).map_err(str::to_string)?;
        if CANCEL_SIGN_IN.load(Ordering::SeqCst) { return Err("cancelled".into()) }
        let result = match exchange(&RealHttp, &cfg, &code, &verifier) {
            TokenReply::Ok(access_value, seconds, Some(refresh_value), scope) => {
                save_sign_in(&RealCreds, &refresh_value, access_value, seconds, scope)?; guard.success = true; Ok(())
            }
            TokenReply::Busy(wait) => { back_off_for(wait); Err(BUSY.into()) },
            _ => Err("failed".into()),
        };
        result
    }).await.map_err(|_| "failed".to_string())?
}

#[tauri::command]
pub async fn wall2_spotify_cancel_sign_in(window: WebviewWindow) -> Result<(), String> { require(&window)?; CANCEL_SIGN_IN.store(true, Ordering::SeqCst); Ok(()) }

#[tauri::command]
pub async fn wall2_spotify_sign_out(window: WebviewWindow) -> Result<(), String> {
    require(&window)?; CANCEL_SIGN_IN.store(true, Ordering::SeqCst);
    tauri::async_runtime::spawn_blocking(move || { sign_out_with(&RealCreds); crate::wall2_spotify_log::write(crate::wall2_spotify_log::Event::SignOut, crate::wall2_spotify_log::Reason::None, 0, 0); Ok(()) }).await.map_err(|_| "failed".to_string())?
}

fn profile_with(cfg: &Config, http: &dyn Http, creds: &dyn Creds) -> Result<Profile, String> {
    if let Some(profile) = profile_cache().lock().unwrap().clone() { return Ok(profile) }
    let _fetch = profile_fetch_lock().lock().unwrap();
    if let Some(profile) = profile_cache().lock().unwrap().clone() { return Ok(profile) }
    let generation = PROFILE_GEN.load(Ordering::SeqCst);
    let value = get_json_with(cfg, "/me", http, creds)?;
    let id = clean(value.get("id"), 80).ok_or_else(|| "down".to_string())?;
    let profile = Profile { id, display_name: clean(value.get("display_name"), 80) };
    if PROFILE_GEN.load(Ordering::SeqCst) == generation { *profile_cache().lock().unwrap() = Some(profile.clone()); }
    Ok(profile)
}
fn profile(cfg: &Config) -> Result<Profile, String> { profile_with(cfg, &RealHttp, &RealCreds) }
fn list(window: &WebviewWindow, endpoint: &str, kind: &str) -> Result<Vec<Item>, String> { let cfg = config(window.app_handle())?; let current_user = if kind == "playlist" { Some(profile(&cfg)?) } else { None }; let value = get_track_json(&cfg, endpoint)?; log_refused_covers(&value); Ok(shape_list(&value, kind, current_user.as_ref())) }

#[tauri::command] pub async fn wall2_spotify_playlists(window: WebviewWindow, page: Option<u32>) -> Result<Vec<Item>, String> { require(&window)?; tauri::async_runtime::spawn_blocking(move || list(&window, &format!("/me/playlists?limit=50&offset={}", page_path(page)), "playlist")).await.map_err(|_| "failed".to_string())? }
#[tauri::command] pub async fn wall2_spotify_albums(window: WebviewWindow, page: Option<u32>) -> Result<Vec<Item>, String> { require(&window)?; tauri::async_runtime::spawn_blocking(move || { let cfg = config(window.app_handle())?; albums_with(&cfg, page, &RealHttp, &RealCreds) }).await.map_err(|_| "failed".to_string())? }
fn albums_with(cfg: &Config, page: Option<u32>, http: &dyn Http, creds: &dyn Creds) -> Result<Vec<Item>, String> { let value = get_json_with_limit(cfg, &format!("/me/albums?limit=50&offset={}", page_path(page)), ALBUMS_BODY, http, creds)?; log_refused_covers(&value); Ok(shape_list(&value, "album", None)) }
#[tauri::command] pub async fn wall2_spotify_liked(window: WebviewWindow, page: Option<u32>) -> Result<Vec<Item>, String> { require(&window)?; tauri::async_runtime::spawn_blocking(move || list(&window, &format!("/me/tracks?market=from_token&limit=50&offset={}", page_path(page)), "track")).await.map_err(|_| "failed".to_string())? }
#[tauri::command] pub async fn wall2_spotify_recent(window: WebviewWindow) -> Result<Vec<Item>, String> { require(&window)?; tauri::async_runtime::spawn_blocking(move || list(&window, "/me/player/recently-played?market=from_token&limit=50", "track")).await.map_err(|_| "failed".to_string())? }

#[derive(Debug, Serialize)] pub struct Search { tracks: Vec<Item>, albums: Vec<Item>, playlists: Vec<Item> }
fn valid_query(query: &str) -> Result<String, String> {
    let clean: String = query.chars().filter(|c| !c.is_control()).collect();
    let clean: String = clean.trim().chars().take(80).collect();
    if clean.is_empty() { Err("invalid query".into()) } else { Ok(clean) }
}

#[tauri::command]
pub async fn wall2_spotify_search(window: WebviewWindow, query: String) -> Result<Search, String> {
    require(&window)?;
    let query = valid_query(&query)?;
    tauri::async_runtime::spawn_blocking(move || { let cfg = config(window.app_handle())?; let current_user = profile(&cfg)?; search_with(&cfg, &query, &current_user, &RealHttp, &RealCreds) }).await.map_err(|_| "failed".to_string())?
}
/// Two reads fill the shelves: 20 albums and 20 playlists in one, 50 songs in the other.
const SEARCH_SHELF: usize = 20;
const SEARCH_SONGS: usize = 50;
/// The page size the fallback uses when Spotify refuses the larger limit.
const SEARCH_PAGE: usize = 10;
/// Set once Spotify has refused the larger limit: later searches start with pages of 10.
static SEARCH_PAGED: AtomicBool = AtomicBool::new(false);
fn search_path(query: &str, types: &str, limit: usize, offset: usize) -> String {
    let offset = if offset == 0 { String::new() } else { format!("&offset={offset}") };
    format!("/search?type={types}&limit={limit}{offset}&q={}", urlencoding::encode(query))
}
/// A song's length in milliseconds when Spotify gives one: a whole number, at most a day, else absent.
fn song_length(v: &Value) -> Option<u32> { v.get("duration_ms").and_then(Value::as_u64).filter(|n| *n <= 86_400_000).and_then(|n| u32::try_from(n).ok()) }
/// The songs of a search answer, each with its length (the grouped search shows it); no other list is shaped this way.
fn shape_search_tracks(v: &Value) -> Vec<Item> {
    v.get("items").and_then(Value::as_array).into_iter().flatten().take(PAGE_SIZE).filter_map(|x| shape_item(x, "track", None).map(|item| Item { duration_ms: song_length(x), ..item })).collect()
}
/// One search read for `types` (comma separated) asking `target` items of each. When Spotify answers 400 to the
/// larger limit, the same target is read in pages of `SEARCH_PAGE` with an offset; any failing page fails the read.
fn search_half(cfg: &Config, query: &str, types: &str, target: usize, http: &dyn Http, creds: &dyn Creds) -> Result<Value, String> {
    if !SEARCH_PAGED.load(Ordering::SeqCst) {
        match get_json_with_limit(cfg, &search_path(query, types, target, 0), TRACK_BODY, http, creds) {
            Err(answer) if answer == LIMIT_REFUSED => SEARCH_PAGED.store(true, Ordering::SeqCst),
            other => return other,
        }
    }
    let keys: Vec<&str> = types.split(',').map(|t| match t { "track" => "tracks", "album" => "albums", _ => "playlists" }).collect();
    let mut merged: Vec<Vec<Value>> = keys.iter().map(|_| Vec::new()).collect();
    let mut offset = 0;
    while offset < target {
        let page = get_json_with_limit(cfg, &search_path(query, types, SEARCH_PAGE, offset), TRACK_BODY, http, creds).map_err(|a| if a == LIMIT_REFUSED { "status-400".to_string() } else { a })?;
        let mut full = false;
        for (key, into) in keys.iter().zip(merged.iter_mut()) {
            let items = page.pointer(&format!("/{key}/items")).and_then(Value::as_array).cloned().unwrap_or_default();
            full |= items.len() >= SEARCH_PAGE;
            into.extend(items);
        }
        if !full { break }
        offset += SEARCH_PAGE;
    }
    let mut out = serde_json::Map::new();
    for (key, items) in keys.iter().zip(merged) { out.insert((*key).to_string(), json!({ "items": items })); }
    Ok(Value::Object(out))
}
fn search_with(cfg: &Config, query: &str, current_user: &Profile, http: &dyn Http, creds: &dyn Creds) -> Result<Search, String> {
    let shelves = search_half(cfg, query, "album,playlist", SEARCH_SHELF, http, creds)?;
    let songs = search_half(cfg, query, "track", SEARCH_SONGS, http, creds)?;
    log_refused_covers(&shelves);
    log_refused_covers(&songs);
    Ok(Search { tracks: shape_search_tracks(songs.get("tracks").unwrap_or(&Value::Null)), albums: shape_list(shelves.get("albums").unwrap_or(&Value::Null), "album", None), playlists: shape_list(shelves.get("playlists").unwrap_or(&Value::Null), "playlist", Some(current_user)) })
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Track { pub(crate) id: Option<String>, pub(crate) name: String, pub(crate) artists: String, pub(crate) album: String, pub(crate) duration_ms: u32, pub(crate) image_url: Option<String>, pub(crate) thumb_url: Option<String>, pub(crate) playable: bool }
impl Track {
    /// A row read from a playlist's public page: no album and no pictures, the same shape as every other row.
    pub(crate) fn page_row(id: Option<String>, name: String, artists: String, duration_ms: u32, playable: bool) -> Track {
        Track { id, name, artists, album: String::new(), duration_ms, image_url: None, thumb_url: None, playable }
    }
}
#[derive(Debug, Serialize, PartialEq)]
pub struct TrackPage { items: Vec<Track>, total: u32, more: bool }
fn shape_track(v: &Value) -> Option<Track> {
    let local = v.get("is_local").and_then(Value::as_bool).unwrap_or(false);
    let playable = !local && v.get("is_playable").and_then(Value::as_bool).unwrap_or(true) && v.get("restrictions").is_none_or(Value::is_null) && v.get("type").and_then(Value::as_str).unwrap_or("track") == "track";
    let id = v.get("id").and_then(Value::as_str).filter(|id| valid_id(id) && playable).map(str::to_string);
    let images = v.pointer("/album/images").unwrap_or(&Value::Null);
    let playable = playable && id.is_some();
    Some(Track { id, name: clean(v.get("name"), 80)?, artists: artists(v.get("artists").unwrap_or(&Value::Null)).unwrap_or_default(), album: clean(v.pointer("/album/name"), 80).unwrap_or_default(), duration_ms: v.get("duration_ms").and_then(Value::as_u64).and_then(|n| u32::try_from(n).ok()).unwrap_or(0), image_url: image_near(images, 300), thumb_url: image_near(images, 64), playable })
}
fn shape_track_page(v: &Value, kind: &str) -> TrackPage {
    let items = v.get("items").and_then(Value::as_array).into_iter().flatten().take(PAGE_SIZE).filter_map(|entry| {
        let item = if kind == "playlist" { entry.get("item").or_else(|| entry.get("track")).unwrap_or(entry) } else { entry };
        shape_track(item)
    }).collect::<Vec<_>>();
    let total = v.get("total").and_then(Value::as_u64).and_then(|n| u32::try_from(n).ok()).unwrap_or(items.len() as u32);
    TrackPage { more: v.get("next").is_some_and(|n| !n.is_null()), items, total }
}
fn add_album_to_tracks(page: &mut Value, album: &Value) {
    let summary = json!({"name":album.get("name").cloned().unwrap_or(Value::Null),"images":album.get("images").cloned().unwrap_or(Value::Array(Vec::new()))});
    if let Some(items) = page.get_mut("items").and_then(Value::as_array_mut) { for item in items { if let Some(object) = item.as_object_mut() { object.insert("album".into(), summary.clone()); } } }
}
fn validate_tracks(kind: &str, id: &str, page: Option<u32>) -> Result<u32, String> { let page = page.unwrap_or(0); if !matches!(kind, "playlist" | "album") || !valid_id(id) || page > 39 { Err("invalid id".into()) } else { Ok(page) } }
fn tracks_path(kind: &str, id: &str, page: u32) -> String { if kind == "playlist" { format!("/playlists/{id}/items?market=from_token&limit=50&offset={}&additional_types=track&fields=items(item(id,name,type,is_local,is_playable,restrictions,artists(name),album(name,images),duration_ms)),next,total", page as usize * PAGE_SIZE) } else { format!("/albums/{id}/tracks?market=from_token&limit=50&offset={}", page as usize * PAGE_SIZE) } }
fn tracks_with(cfg:&Config,kind:&str,id:&str,page:u32,http:&dyn Http,creds:&dyn Creds)->Result<TrackPage,String>{ let value=get_json_with_limit(cfg,&tracks_path(kind,id,page),TRACK_BODY,http,creds)?; log_refused_covers(&value); Ok(shape_track_page(&value,kind)) }
#[tauri::command]
pub async fn wall2_spotify_tracks(window: WebviewWindow, kind: String, id: String, page: Option<u32>) -> Result<TrackPage, String> { require(&window)?; let page = validate_tracks(&kind, &id, page)?; tauri::async_runtime::spawn_blocking(move || { let cfg = config(window.app_handle())?; if kind=="playlist" { return tracks_with(&cfg,&kind,&id,page,&RealHttp,&RealCreds) } let path = tracks_path(&kind, &id, page); let mut value = get_track_json(&cfg, &path)?; let album = get_track_json(&cfg, &format!("/albums/{id}?market=from_token"))?; log_refused_covers(&album); add_album_to_tracks(&mut value, &album); Ok(shape_track_page(&value, &kind)) }).await.map_err(|_| "failed".to_string())? }

#[derive(Debug, Serialize, PartialEq)] pub struct Queue { current: Option<Track>, next: Vec<Track> }
fn shape_queue(v: &Value) -> Queue { Queue { current: v.get("currently_playing").and_then(shape_track), next: v.get("queue").and_then(Value::as_array).into_iter().flatten().filter_map(shape_track).take(20).collect() } }
fn get_queue_with(cfg: &Config, http: &dyn Http, creds: &dyn Creds) -> Result<Queue, String> { match read_with(cfg, "/me/player/queue?market=from_token", TRACK_BODY, http, creds)? { ReadAnswer::Empty => Ok(Queue { current: None, next: Vec::new() }), ReadAnswer::Json(value) => { log_refused_covers(&value); Ok(shape_queue(&value)) } } }
#[tauri::command] pub async fn wall2_spotify_queue(window: WebviewWindow) -> Result<Queue, String> { require(&window)?; tauri::async_runtime::spawn_blocking(move || { let cfg = config(window.app_handle())?; get_queue_with(&cfg, &RealHttp, &RealCreds) }).await.map_err(|_| "failed".to_string())? }

#[derive(Debug, Serialize, PartialEq)] #[serde(rename_all = "camelCase")] pub struct PlaybackDevice { id: Option<String>, name: String, kind: String, volume: Option<u8>, supports_volume: Option<bool>, this_pc: bool }
#[derive(Debug, Serialize, PartialEq)] #[serde(rename_all = "camelCase")] pub struct Playback { playing: bool, device: Option<PlaybackDevice>, track: Option<Track>, progress_ms: u32, shuffle: bool, repeat_state: &'static str, playlist_id: Option<String> }
/// Device ids proven to be this PC: the player the wall launched itself on a cold start, or a device its own play picked whose name
/// names this PC. A pause never adds one, and a "Web Player" name alone never counts; the front end's media-session check covers the
/// Microsoft Edge web app, which Spotify names "Web Player (Microsoft Edge)". Process-wide, in memory only.
static HERE_IDS: Mutex<Vec<String>> = Mutex::new(Vec::new());
const MAX_HERE_IDS: usize = 16;
fn remember_here(id: &str) {
    if !valid_device_id(id) { return }
    let mut ids = HERE_IDS.lock().unwrap_or_else(|e| e.into_inner());
    if ids.iter().any(|known| known == id) { return }
    if ids.len() >= MAX_HERE_IDS { ids.remove(0); }
    ids.push(id.to_string());
}
fn is_remembered_here(id: &str) -> bool { HERE_IDS.lock().unwrap_or_else(|e| e.into_inner()).iter().any(|known| known == id) }
/// Remembers `id` as this PC only when the device list shows it passing the this-PC name test (a device already remembered stays so).
/// A player the wall merely played on, without a name match, is never trusted: it may be the owner's other computer.
fn remember_if_this_pc(devices: &[Device], id: &str, computer: Option<&str>) {
    let own = computer.map(str::trim).filter(|n| !n.is_empty());
    let named = own.is_some() && devices.iter().any(|d| d.id == id && is_this_pc_with(&d.kind, d.restricted, &d.name, own, full_hostname(), false));
    if named { remember_here(id); }
}
/// The full DNS host name of this PC (COMPUTERNAME is cut to 15 characters, the name Spotify shows may not be). Read once.
#[cfg(windows)]
fn read_full_hostname() -> Option<String> {
    use std::os::windows::process::CommandExt;
    let out = std::process::Command::new("hostname").creation_flags(0x0800_0000).output().ok()?;
    if !out.status.success() { return None }
    Some(String::from_utf8(out.stdout).ok()?.trim().to_string()).filter(|n| !n.is_empty())
}
#[cfg(not(windows))]
fn read_full_hostname() -> Option<String> { std::env::var("HOSTNAME").ok().map(|n| n.trim().to_string()).filter(|n| !n.is_empty()) }
fn full_hostname() -> Option<&'static str> { static NAME: OnceLock<Option<String>> = OnceLock::new(); NAME.get_or_init(read_full_hostname).as_deref() }
/// True when `name` is this PC's NetBIOS name (`computer`), its full host name, or the first label of that host name.
fn names_this_pc(name: &str, computer: &str, full: Option<&str>) -> bool {
    let full = full.map(str::trim).filter(|n| !n.is_empty());
    name.eq_ignore_ascii_case(computer) || full.is_some_and(|f| name.eq_ignore_ascii_case(f) || f.split('.').next().is_some_and(|label| name.eq_ignore_ascii_case(label)))
}
/// True for a computer that is this PC: kind Computer, not restricted, and either a device id the wall itself played on (`remembered`) or,
/// where this PC's name can be read, the same name (NetBIOS or full host name). "Web Player" in a name never counts by itself.
/// One rule for the volume and for the one-source pause.
fn is_this_pc_with(kind: &str, restricted: bool, name: &str, computer: Option<&str>, full: Option<&str>, remembered: bool) -> bool { let own = computer.map(str::trim).filter(|n| !n.is_empty()); kind.eq_ignore_ascii_case("computer") && !restricted && (remembered || own.map_or(true, |n| names_this_pc(name, n, full))) }
fn shape_playback(v: &Value, computer: Option<&str>) -> Playback { shape_playback_with(v, computer, full_hostname(), &is_remembered_here) }
fn shape_playback_with(v: &Value, computer: Option<&str>, full: Option<&str>, here: &dyn Fn(&str) -> bool) -> Playback { Playback { playing: v.get("is_playing").and_then(Value::as_bool).unwrap_or(false), device: v.get("device").and_then(|d| { let name = clean(d.get("name"), 40)?; let kind = clean(d.get("type"), 40).unwrap_or_else(|| "unknown".into()); let id = d.get("id").and_then(Value::as_str).filter(|i| valid_device_id(i)).map(str::to_string); let this_pc = is_this_pc_with(&kind, d.get("is_restricted").and_then(Value::as_bool).unwrap_or(false), &name, computer, full, id.as_deref().is_some_and(here)); Some(PlaybackDevice { id, name, kind, this_pc, volume: d.get("volume_percent").and_then(Value::as_u64).filter(|n| *n <= 100).map(|n| n as u8), supports_volume: d.get("supports_volume").and_then(Value::as_bool) }) }), track: v.get("item").and_then(shape_track), progress_ms: v.get("progress_ms").and_then(Value::as_u64).and_then(|n| u32::try_from(n).ok()).unwrap_or(0), shuffle: v.get("shuffle_state").and_then(Value::as_bool).unwrap_or(false), repeat_state: repeat_of(v.get("repeat_state")), playlist_id: context_playlist(v.pointer("/context/uri")) } }
/// The playlist a context uri names, in the `spotify:playlist:<id>` form only; any other context, form or id gives nothing.
fn context_playlist(uri: Option<&Value>) -> Option<String> { uri?.as_str()?.strip_prefix("spotify:playlist:").filter(|id| valid_id(id)).map(str::to_string) }
fn get_playback_with(cfg: &Config, http: &dyn Http, creds: &dyn Creds) -> Result<Option<Playback>, String> {
    match read_with(cfg, "/me/player", ANSWER_BODY, http, creds)? { ReadAnswer::Empty => Ok(None), ReadAnswer::Json(value) => Ok(Some(shape_playback(&value, std::env::var("COMPUTERNAME").ok().as_deref()))) }
}
#[tauri::command] pub async fn wall2_spotify_playback(window: WebviewWindow) -> Result<Option<Playback>, String> { require(&window)?; tauri::async_runtime::spawn_blocking(move || { let cfg = config(window.app_handle())?; get_playback_with(&cfg, &RealHttp, &RealCreds) }).await.map_err(|_| "failed".to_string())? }

/// The songs of Spotify's recently played list that were played from one playlist, newest first, each song once, at most 50. Nothing is kept: every call reads the list again.
fn shape_heard(v: &Value, id: &str) -> Vec<Track> {
    let uri = format!("spotify:playlist:{id}");
    let mut seen: Vec<String> = Vec::new();
    let mut out: Vec<Track> = Vec::new();
    for entry in v.get("items").and_then(Value::as_array).into_iter().flatten() {
        if entry.pointer("/context/uri").and_then(Value::as_str) != Some(uri.as_str()) { continue }
        let Some(track) = entry.get("track").and_then(shape_track) else { continue };
        if let Some(track_id) = &track.id { if seen.contains(track_id) { continue } seen.push(track_id.clone()); }
        out.push(track);
        if out.len() >= PAGE_SIZE { break }
    }
    out
}
fn get_heard_with(cfg: &Config, id: &str, http: &dyn Http, creds: &dyn Creds) -> Result<Vec<Track>, String> {
    let value = get_json_with_limit(cfg, "/me/player/recently-played?market=from_token&limit=50", TRACK_BODY, http, creds)?;
    log_refused_covers(&value);
    Ok(shape_heard(&value, id))
}
#[tauri::command] pub async fn wall2_spotify_heard(window: WebviewWindow, id: String) -> Result<Vec<Track>, String> { require(&window)?; if !valid_id(&id) { return Err("invalid id".into()) } tauri::async_runtime::spawn_blocking(move || { let cfg = config(window.app_handle())?; get_heard_with(&cfg, &id, &RealHttp, &RealCreds) }).await.map_err(|_| "failed".to_string())? }

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Device { id: String, name: String, kind: String, active: bool, restricted: bool, volume: Option<u8> }
fn shape_devices(v: &Value) -> Vec<Device> {
    v.get("devices").and_then(Value::as_array).into_iter().flatten().take(50).filter_map(|d| {
        let id = d.get("id")?.as_str()?; if !valid_device_id(id) { return None }
        Some(Device { id: id.into(), name: clean(d.get("name"), 100)?, kind: clean(d.get("type"), 40).unwrap_or_else(|| "unknown".into()), active: d.get("is_active").and_then(Value::as_bool).unwrap_or(false), restricted: d.get("is_restricted").and_then(Value::as_bool).unwrap_or(false), volume: d.get("volume_percent").and_then(Value::as_u64).filter(|n| *n <= 100).map(|n| n as u8) })
    }).collect()
}
#[tauri::command] pub async fn wall2_spotify_devices(window: WebviewWindow) -> Result<Vec<Device>, String> { require(&window)?; tauri::async_runtime::spawn_blocking(move || { let cfg = config(window.app_handle())?; Ok(shape_devices(&get_json(&cfg, "/me/player/devices")?)) }).await.map_err(|_| "failed".to_string())? }

#[derive(Debug, PartialEq)]
enum DeviceChoice { Ready(String), Start, Choose, Restricted, Gone }
fn choose_device(devices: &[Device], requested: Option<&str>, computer: Option<&str>) -> DeviceChoice {
    let any_computer=devices.iter().any(|d| d.kind.eq_ignore_ascii_case("computer"));
    let computers = devices.iter().filter(|d| !d.restricted && d.kind.eq_ignore_ascii_case("computer")).collect::<Vec<_>>();
    // A device the owner chose in the "Play on" list (a phone or speaker too) is used when it is awake and allows control.
    // One that is no longer listed (asleep) or does not allow control is never swapped for another player: the answer says so.
    if let Some(id) = requested {
        return match devices.iter().find(|d| d.id == id) { Some(d) if !d.restricted => DeviceChoice::Ready(d.id.clone()), Some(_) => DeviceChoice::Restricted, None => DeviceChoice::Gone };
    }
    if let Some(found) = computers.iter().find(|d| d.active) { return DeviceChoice::Ready(found.id.clone()) }
    if let Some(found) = computer.and_then(|name| computers.iter().find(|d| d.name.eq_ignore_ascii_case(name))) { return DeviceChoice::Ready(found.id.clone()) }
    match computers.as_slice() { [] if any_computer => DeviceChoice::Restricted, [] => DeviceChoice::Start, [only] => DeviceChoice::Ready(only.id.clone()), _ => DeviceChoice::Choose }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayContext { kind: String, id: String }
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayRequest { kind: String, id: String, device_id: Option<String>, context: Option<PlayContext>, offset_id: Option<String>, #[serde(default)] shuffle: bool }
static WRITE: OnceLock<Mutex<()>> = OnceLock::new();
static STARTING_PLAYER: AtomicBool = AtomicBool::new(false);
static CANCEL_PLAYER: AtomicBool = AtomicBool::new(false);
static START_RESULT: OnceLock<Mutex<Option<String>>> = OnceLock::new();
fn start_result() -> &'static Mutex<Option<String>> { START_RESULT.get_or_init(|| Mutex::new(None)) }
struct StartingGuard;
impl StartingGuard {
    fn take() -> Result<Self, String> {
        STARTING_PLAYER.compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst).map_err(|_| STARTING.to_string())?;
        CANCEL_PLAYER.store(false, Ordering::SeqCst);
        *start_result().lock().unwrap() = None;
        Ok(Self)
    }
}
impl Drop for StartingGuard { fn drop(&mut self) { STARTING_PLAYER.store(false, Ordering::SeqCst); } }
fn write_lock() -> &'static Mutex<()> { WRITE.get_or_init(|| Mutex::new(())) }
fn begin_write() -> Result<std::sync::MutexGuard<'static, ()>, String> { write_lock().try_lock().map_err(|_| BUSY.to_string()) }

fn put_with(cfg: &Config, path: &str, payload: Option<Value>, http: &dyn Http, creds: &dyn Creds) -> Result<(), String> { send_with(cfg, "PUT", path, payload, http, creds) }
fn send_with(cfg: &Config, method: &str, path: &str, payload: Option<Value>, http: &dyn Http, creds: &dyn Creds) -> Result<(), String> {
    send_with_backoff(cfg, method, path, payload, http, creds, true)
}
fn send_with_backoff(cfg: &Config, method: &str, path: &str, payload: Option<Value>, http: &dyn Http, creds: &dyn Creds, arm_backoff: bool) -> Result<(), String> {
    let _guard = begin_write()?;
    check_backoff()?;
    let mut bearer = access_with(cfg, false, http, creds)?;
    let started = Instant::now();
    for attempt in 0..2 {
        match http.api(method, path, &bearer, payload.as_ref(), ANSWER_BODY) {
            Ok(resp) if (200..300).contains(&resp.status) => return Ok(()),
            Ok(resp) if resp.status == 404 => { crate::wall2_spotify_log::write(crate::wall2_spotify_log::Event::ApiFailed, crate::wall2_spotify_log::Reason::NoDevice, 404, started.elapsed().as_millis()); return Err(NO_DEVICE.into()) },
            Ok(resp) if resp.status == 429 => {
                if arm_backoff { back_off_for(retry_after(resp.retry_after)); }
                crate::wall2_spotify_log::write(crate::wall2_spotify_log::Event::ApiFailed, crate::wall2_spotify_log::Reason::Busy, 429, started.elapsed().as_millis());
                return Err(BUSY.into());
            }
            Ok(resp) if resp.status == 401 && attempt == 0 => { bearer = access_with(cfg, true, http, creds)?; }
            Ok(resp) if resp.status == 401 => return Err(SIGN_AGAIN.into()),
            Ok(resp) => { crate::wall2_spotify_log::write(crate::wall2_spotify_log::Event::ApiFailed, crate::wall2_spotify_log::Reason::Down, resp.status, started.elapsed().as_millis()); return Err(status_answer(resp.status, false)) },
            Err(_) => { crate::wall2_spotify_log::write(crate::wall2_spotify_log::Event::ApiFailed, crate::wall2_spotify_log::Reason::Down, 0, started.elapsed().as_millis()); return Err(NO_CONNECTION.into()) },
        }
    }
    Err(SIGN_AGAIN.into())
}
fn put(cfg: &Config, path: &str, payload: Option<Value>) -> Result<(), String> { put_with(cfg, path, payload, &RealHttp, &RealCreds) }

fn validate_play(request: &PlayRequest) -> Result<(), String> {
    if !valid_id(&request.id) || !matches!(request.kind.as_str(), "track" | "album" | "playlist") || request.device_id.as_deref().is_some_and(|id| !valid_device_id(id)) || request.offset_id.as_deref().is_some_and(|id| !valid_id(id)) || request.offset_id.is_some() && request.context.is_none() || request.context.as_ref().is_some_and(|c| !matches!(c.kind.as_str(), "playlist" | "album") || !valid_id(&c.id)) { Err("invalid id".into()) } else { Ok(()) }
}
fn play_payload(request: &PlayRequest) -> Value {
    let uri = format!("spotify:{}:{}", request.kind, request.id);
    match (&request.context, &request.offset_id) { (Some(context), Some(offset)) => json!({"context_uri":format!("spotify:{}:{}", context.kind, context.id),"offset":{"uri":format!("spotify:track:{offset}")}}), (Some(context), None) => json!({"context_uri":format!("spotify:{}:{}", context.kind, context.id)}), _ if request.kind == "track" => json!({"uris":[uri]}), _ => json!({"context_uri":uri}) }
}

fn device_counts(devices: &[Device]) -> (usize, usize, usize, usize) {
    let computers = devices.iter().filter(|d| d.kind.eq_ignore_ascii_case("computer")).count();
    let phones = devices.iter().filter(|d| d.kind.eq_ignore_ascii_case("smartphone")).count();
    (devices.len(), computers, phones, devices.len().saturating_sub(computers + phones))
}
fn devices_before(cfg: &Config, deadline: Instant) -> Result<Vec<Device>, String> {
    let left = deadline.saturating_duration_since(Instant::now());
    if left.is_zero() { return Err(NO_DEVICE.into()) }
    let bearer = access_with_deadline(cfg,false,&RealHttp,&RealCreds,Some(deadline))?;
    let reply = RealHttp.api_timeout("GET", "/me/player/devices", &bearer, None, ANSWER_BODY, left.min(Duration::from_secs(1))).map_err(|_| NO_CONNECTION.to_string())?;
    if !(200..300).contains(&reply.status) { return Err(status_answer(reply.status, false)) }
    let value: Value = serde_json::from_slice(&reply.body).map_err(|_| "unreadable reply".to_string())?;
    Ok(shape_devices(&value))
}
/// During a cold start the only computer that counts is this PC: another computer on the account
/// must never take the play. A chosen device, or a PC name that cannot be read, keeps today's rule.
fn this_pc_only(devices: &[Device], requested: Option<&str>, computer: Option<&str>) -> Vec<Device> {
    match computer.map(str::trim).filter(|n| !n.is_empty()) {
        Some(name) if requested.is_none() => devices.iter().filter(|d| !d.kind.eq_ignore_ascii_case("computer") || d.name.eq_ignore_ascii_case(name)).cloned().collect(),
        _ => devices.to_vec(),
    }
}
fn play_unless_cancelled<C, P>(waited: Result<String, String>, cancelled: C, play: P) -> Result<(), String>
where C: FnOnce() -> bool, P: FnOnce(&str) -> Result<(), String> {
    let device = waited?;
    if cancelled() { return Err("cancelled".into()) }
    play(&device)
}
fn wait_for_computer<N, S, C, D>(mut devices: Vec<Device>, requested: Option<&str>, computer: Option<&str>, limit: Duration, mut now: N, mut sleep: S, mut cancelled: C, mut source: D) -> Result<String, String>
where N: FnMut() -> Duration, S: FnMut(Duration), C: FnMut() -> bool, D: FnMut(Duration) -> Result<Vec<Device>, String> {
    loop {
        if cancelled() { return Err("cancelled".into()) }
        let elapsed = now();
        if elapsed >= limit { return Err(NO_DEVICE.into()) }
        match choose_device(&this_pc_only(&devices, requested, computer), requested, computer) { DeviceChoice::Ready(device) => return Ok(device), DeviceChoice::Restricted => return Err(RESTRICTED.into()), DeviceChoice::Gone => return Err(DEVICE_GONE.into()), _ => {} }
        sleep(Duration::from_secs(1).min(limit.saturating_sub(elapsed)));
        let left = limit.saturating_sub(now());
        if left.is_zero() { return Err(NO_DEVICE.into()) }
        devices = source(left)?;
    }
}
fn play_on_device(cfg: &Config, request: &PlayRequest, device: &str) -> Result<(), String> {
    play_on_device_with(cfg, request, device, &RealHttp, &RealCreds)
}
fn play_on_device_with(cfg: &Config, request: &PlayRequest, device: &str, http: &dyn Http, creds: &dyn Creds) -> Result<(), String> {
    // Optional shuffle must not prevent the requested play from being sent.
    if request.shuffle { let _ = send_with_backoff(cfg, "PUT", &format!("/me/player/shuffle?state=true&device_id={device}"), None, http, creds, false); }
    put_with(cfg, &format!("/me/player/play?device_id={device}"), Some(play_payload(request)), http, creds)
}
fn finish_start(cfg: &Config, request: &PlayRequest, began: Instant, devices: Vec<Device>) -> Result<(), String> {
    use crate::wall2_spotify_log as log;
    use crate::wall2_spotify_launch as launch;
    let mut minimiser = launch::Minimiser::new();
    let launched = launch::launch_with(&crate::wall2_lightsync::huesync::PowerShell);
    log::write_start_launch(match launched { Ok(launch::OPENED_APP) => log::Reason::App, Ok(launch::OPENED_URI) => log::Reason::Uri, Ok(_) => log::Reason::Missing, Err(_) => log::Reason::Failed }, began.elapsed().as_millis());
    match launched {
        Ok(launch::OPENED_APP) | Ok(launch::OPENED_URI) => {}
        Ok(_) => return Err(NOT_INSTALLED.into()),
        Err(word) => return Err(word.into()),
    }
    minimiser.tick();
    if CANCEL_PLAYER.load(Ordering::SeqCst) { return Err("cancelled".into()) }
    let computer = std::env::var("COMPUTERNAME").ok();
    let seen = std::cell::RefCell::new(devices.clone());
    let waited = wait_for_computer(devices, request.device_id.as_deref(), computer.as_deref(), START_WAIT, || began.elapsed(), |d| { std::thread::sleep(d); minimiser.tick(); }, || CANCEL_PLAYER.load(Ordering::SeqCst), |left| { let got = devices_before(cfg, Instant::now() + left)?; *seen.borrow_mut() = got.clone(); Ok(got) });
    let seen = seen.into_inner();
    let matched = computer.as_deref().is_some_and(|name| seen.iter().any(|d| d.kind.eq_ignore_ascii_case("computer") && d.name.eq_ignore_ascii_case(name)));
    log::write_start_end(waited.is_ok().then(|| began.elapsed().as_secs()), matched, seen.iter().any(|d| d.restricted), minimiser.count());
    play_unless_cancelled(waited, || CANCEL_PLAYER.load(Ordering::SeqCst), |device| { play_on_device(cfg, request, device)?; if request.device_id.is_none() { remember_here(device); } Ok(()) })
}

#[tauri::command]
pub async fn wall2_spotify_play(window: WebviewWindow, request: PlayRequest) -> Result<String, String> {
    require(&window)?; validate_play(&request)?;
    tauri::async_runtime::spawn_blocking(move || {
        let guard = StartingGuard::take()?;
        let cfg = config(window.app_handle())?;
        let devices = shape_devices(&get_json(&cfg, "/me/player/devices")?);
        match choose_device(&devices, request.device_id.as_deref(), std::env::var("COMPUTERNAME").ok().as_deref()) {
            DeviceChoice::Ready(device) => { play_on_device(&cfg, &request, &device)?; if request.device_id.is_none() { remember_if_this_pc(&devices, &device, std::env::var("COMPUTERNAME").ok().as_deref()); } Ok("played".into()) }
            DeviceChoice::Choose => Err(CHOOSE.into()),
            DeviceChoice::Restricted => Err(RESTRICTED.into()),
            DeviceChoice::Gone => Err(DEVICE_GONE.into()),
            DeviceChoice::Start => {
                let counts = device_counts(&devices);
                crate::wall2_spotify_log::write_devices(counts.0, counts.1, counts.2, counts.3);
                let began = Instant::now();
                std::thread::spawn(move || {
                    let result = finish_start(&cfg, &request, began, devices).err();
                    *start_result().lock().unwrap() = Some(result.unwrap_or_else(|| "played".into()));
                    drop(guard);
                });
                Ok(STARTING.into())
            }
        }
    }).await.map_err(|_| "failed".to_string())?
}

#[derive(Serialize)] #[serde(rename_all = "camelCase")] pub struct StartStatus { starting: bool, result: Option<String> }
#[tauri::command] pub async fn wall2_spotify_start_status(window: WebviewWindow) -> Result<StartStatus, String> { require(&window)?; Ok(StartStatus { starting: STARTING_PLAYER.load(Ordering::SeqCst), result: start_result().lock().unwrap().clone() }) }
#[tauri::command] pub async fn wall2_spotify_cancel_start(window: WebviewWindow) -> Result<(), String> { require(&window)?; CANCEL_PLAYER.store(true, Ordering::SeqCst); Ok(()) }

#[tauri::command] pub async fn wall2_spotify_transfer(window: WebviewWindow, device_id: String) -> Result<(), String> { require(&window)?; if !valid_device_id(&device_id) { return Err("invalid id".into()) } tauri::async_runtime::spawn_blocking(move || { let cfg = config(window.app_handle())?; put(&cfg, "/me/player", Some(json!({"device_ids":[device_id],"play":false}))) }).await.map_err(|_| "failed".to_string())? }
/// Pause, resume, next and previous act on the player Spotify reports as active (no device is named), whichever
/// device that is, so the row controls what plays even when it plays on a phone or speaker. Resume is a play
/// with no item: the existing play command needs one, so it has its own command. No new scope: these use
/// `user-modify-playback-state`, which the sign-in already asks for.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Transport { Pause, Resume, Next, Previous }
fn transport_request(t: Transport) -> (&'static str, &'static str) {
    match t { Transport::Pause => ("PUT", "/me/player/pause"), Transport::Resume => ("PUT", "/me/player/play"), Transport::Next => ("POST", "/me/player/next"), Transport::Previous => ("POST", "/me/player/previous") }
}
fn transport_with(cfg: &Config, t: Transport, http: &dyn Http, creds: &dyn Creds) -> Result<(), String> { transport_on_with(cfg, t, None, http, creds) }
/// The same, aimed at one device when `device` is given (a bad id is refused, never sent).
fn transport_on_with(cfg: &Config, t: Transport, device: Option<&str>, http: &dyn Http, creds: &dyn Creds) -> Result<(), String> {
    let (method, path) = transport_request(t);
    match device {
        Some(id) if !valid_device_id(id) => Err("invalid device".into()),
        Some(id) => send_with(cfg, method, &format!("{path}?device_id={id}"), None, http, creds),
        None => send_with(cfg, method, path, None, http, creds),
    }
}
async fn transport(window: WebviewWindow, t: Transport) -> Result<(), String> { require(&window)?; tauri::async_runtime::spawn_blocking(move || { let cfg = config(window.app_handle())?; transport_with(&cfg, t, &RealHttp, &RealCreds) }).await.map_err(|_| "failed".to_string())? }
/// Pauses the active player, or the one device the wall judged to be this PC. A pause never adds a device to the remembered set: the id may come from the front end's weak check.
#[tauri::command] pub async fn wall2_spotify_pause(window: WebviewWindow, device_id: Option<String>) -> Result<(), String> {
    let Some(id) = device_id else { return transport(window, Transport::Pause).await };
    require(&window)?;
    tauri::async_runtime::spawn_blocking(move || { let cfg = config(window.app_handle())?; transport_on_with(&cfg, Transport::Pause, Some(&id), &RealHttp, &RealCreds) }).await.map_err(|_| "failed".to_string())?
}
#[tauri::command] pub async fn wall2_spotify_resume(window: WebviewWindow) -> Result<(), String> { transport(window, Transport::Resume).await }
#[tauri::command] pub async fn wall2_spotify_next(window: WebviewWindow) -> Result<(), String> { transport(window, Transport::Next).await }
#[tauri::command] pub async fn wall2_spotify_previous(window: WebviewWindow) -> Result<(), String> { transport(window, Transport::Previous).await }
const MAX_SEEK_MS: u32 = 86_400_000;
fn seek_path(position_ms: u32) -> Result<String, String> {
    if position_ms > MAX_SEEK_MS { return Err("invalid position".into()) }
    Ok(format!("/me/player/seek?position_ms={position_ms}"))
}
#[tauri::command] pub async fn wall2_spotify_seek(window: WebviewWindow, position_ms: u32) -> Result<(), String> { require(&window)?; let path = seek_path(position_ms)?; tauri::async_runtime::spawn_blocking(move || { let cfg = config(window.app_handle())?; put(&cfg, &path, None) }).await.map_err(|_| "failed".to_string())? }
/// The volume of the player on this computer, 0 to 100 (a larger number is cut to 100).
fn volume_path(level: u32, device: &str) -> String { format!("/me/player/volume?volume_percent={}&device_id={device}", level.min(100)) }
/// The device that takes the wall's volume: the one Spotify reports active, and only when it is a computer and, where this PC's name can be read, this PC.
/// A speaker, a phone or another computer is never touched from the wall.
fn volume_device(devices: &[Device], computer: Option<&str>) -> Result<String, String> {
    match devices.iter().find(|d| d.active) {
        Some(d) if is_this_pc_with(&d.kind, d.restricted, &d.name, computer, full_hostname(), is_remembered_here(&d.id)) => Ok(d.id.clone()),
        Some(_) => Err("not this computer".into()),
        None => Err(NO_DEVICE.into()),
    }
}
fn volume_with(cfg: &Config, level: u32, http: &dyn Http, creds: &dyn Creds, computer: Option<&str>) -> Result<(), String> { let devices = shape_devices(&get_json_with(cfg, "/me/player/devices", http, creds)?); let device = volume_device(&devices, computer)?; put_with(cfg, &volume_path(level, &device), None, http, creds) }
#[tauri::command] pub async fn wall2_spotify_volume(window: WebviewWindow, level: u32) -> Result<(), String> { require(&window)?; tauri::async_runtime::spawn_blocking(move || { let cfg = config(window.app_handle())?; let computer = std::env::var("COMPUTERNAME").ok(); volume_with(&cfg, level, &RealHttp, &RealCreds, computer.as_deref()) }).await.map_err(|_| "failed".to_string())? }
fn shuffle_with(cfg: &Config, on: bool, http: &dyn Http, creds: &dyn Creds, computer: Option<&str>) -> Result<(), String> { let devices = shape_devices(&get_json_with(cfg, "/me/player/devices", http, creds)?); let DeviceChoice::Ready(device) = choose_device(&devices, None, computer) else { return Err(NO_DEVICE.into()) }; put_with(cfg, &format!("/me/player/shuffle?state={on}&device_id={device}"), None, http, creds) }
/// Spotify's repeat as the wall knows it: `off`, `context` (the whole list) or `track` (this one); anything else is `off`.
fn repeat_of(v: Option<&Value>) -> &'static str { match v.and_then(Value::as_str) { Some("context") => "context", Some("track") => "track", _ => "off" } }
/// The one check on the repeat a caller asks for: only `off`, `context` or `track`, exactly.
fn repeat_arg(state: &str) -> Result<&'static str, String> { match state { "off" => Ok("off"), "context" => Ok("context"), "track" => Ok("track"), _ => Err("bad repeat".into()) } }
fn repeat_with(cfg: &Config, state: &str, http: &dyn Http, creds: &dyn Creds, computer: Option<&str>) -> Result<(), String> { let state = repeat_arg(state)?; let devices = shape_devices(&get_json_with(cfg, "/me/player/devices", http, creds)?); let DeviceChoice::Ready(device) = choose_device(&devices, None, computer) else { return Err(NO_DEVICE.into()) }; put_with(cfg, &format!("/me/player/repeat?state={state}&device_id={device}"), None, http, creds) }
#[tauri::command] pub async fn wall2_spotify_repeat(window: WebviewWindow, state: String) -> Result<(), String> { require(&window)?; repeat_arg(&state)?; tauri::async_runtime::spawn_blocking(move || { let cfg = config(window.app_handle())?; let computer = std::env::var("COMPUTERNAME").ok(); repeat_with(&cfg, &state, &RealHttp, &RealCreds, computer.as_deref()) }).await.map_err(|_| "failed".to_string())? }
#[tauri::command] pub async fn wall2_spotify_shuffle(window: WebviewWindow, on: bool) -> Result<(), String> { require(&window)?; tauri::async_runtime::spawn_blocking(move || { let cfg = config(window.app_handle())?; let computer = std::env::var("COMPUTERNAME").ok(); shuffle_with(&cfg, on, &RealHttp, &RealCreds, computer.as_deref()) }).await.map_err(|_| "failed".to_string())? }

/// Saved songs: the playing song's heart. Spotify's 2026 library calls take a track URI in the `uris` query, one at a time here.
fn track_uri_query(id: &str) -> String { format!("uris=spotify%3Atrack%3A{id}") }
fn saved_path(id: &str) -> String { format!("/me/library/contains?{}", track_uri_query(id)) }
fn library_path(id: &str) -> String { format!("/me/library?{}", track_uri_query(id)) }
/// The answer of "check saved" for one URI: an array of one boolean. Anything else is not an answer.
fn shape_saved(v: &Value) -> Result<bool, String> { match v.as_array().map(Vec::as_slice) { Some([one]) => one.as_bool().ok_or_else(|| "down".to_string()), _ => Err("down".into()) } }
fn saved_with(cfg: &Config, id: &str, http: &dyn Http, creds: &dyn Creds) -> Result<bool, String> {
    if !valid_id(id) { return Err("invalid id".into()) }
    shape_saved(&get_json_with(cfg, &saved_path(id), http, creds)?)
}
/// Spotify's own wording for a 403 that means the token lacks a scope: the error object's message, whatever its case. Nothing from the body is kept.
fn insufficient_scope(body: &[u8]) -> bool {
    body.len() as u64 <= FORBIDDEN_BODY && serde_json::from_slice::<Value>(body).ok().and_then(|v| v.get("error")?.get("message")?.as_str().map(|m| m.trim().eq_ignore_ascii_case("insufficient client scope"))).unwrap_or(false)
}
/// The list is known and does not hold the library permission.
fn scope_known_lacking() -> bool { can_save() == CanSave::No }
/// Saves (`on`) or removes one track. A 403 means the sign-in lacks the library permission only when Spotify's answer says so, or when the kept list is
/// known and lacks it: the fixed word asks for a new sign-in and the list loses the permission until a token answer says otherwise. Any other 403
/// keeps the list and answers `refused`. A 401 refreshes the token and tries once more. Nothing but the fixed words leaves this function.
fn save_with(cfg: &Config, id: &str, on: bool, http: &dyn Http, creds: &dyn Creds) -> Result<(), String> {
    if !valid_id(id) { return Err("invalid id".into()) }
    let _guard = begin_write()?;
    check_backoff()?;
    let started = Instant::now();
    for attempt in 0..2 {
        let bearer = access_with(cfg, attempt == 1, http, creds)?;
        match http.api(if on { "PUT" } else { "DELETE" }, &library_path(id), &bearer, None, ANSWER_BODY) {
            Ok(resp) if (200..300).contains(&resp.status) => return Ok(()),
            Ok(resp) if resp.status == 403 && (insufficient_scope(&resp.body) || scope_known_lacking()) => { note_scope_missing(); crate::wall2_spotify_log::write(crate::wall2_spotify_log::Event::ApiFailed, crate::wall2_spotify_log::Reason::SignInAgain, 403, started.elapsed().as_millis()); return Err(NEEDS_SIGN_IN.into()) }
            Ok(resp) if resp.status == 403 => { crate::wall2_spotify_log::write(crate::wall2_spotify_log::Event::ApiFailed, crate::wall2_spotify_log::Reason::Down, 403, started.elapsed().as_millis()); return Err("refused".into()) }
            Ok(resp) if resp.status == 429 => { back_off_for(retry_after(resp.retry_after)); crate::wall2_spotify_log::write(crate::wall2_spotify_log::Event::ApiFailed, crate::wall2_spotify_log::Reason::Busy, 429, started.elapsed().as_millis()); return Err(BUSY.into()) }
            Ok(resp) if resp.status == 401 && attempt == 0 => continue,
            Ok(resp) if resp.status == 401 => return Err(SIGN_AGAIN.into()),
            Ok(resp) => { crate::wall2_spotify_log::write(crate::wall2_spotify_log::Event::ApiFailed, crate::wall2_spotify_log::Reason::Down, resp.status, started.elapsed().as_millis()); return Err(status_answer(resp.status, false)) }
            Err(_) => { crate::wall2_spotify_log::write(crate::wall2_spotify_log::Event::ApiFailed, crate::wall2_spotify_log::Reason::Down, 0, started.elapsed().as_millis()); return Err(NO_CONNECTION.into()) }
        }
    }
    Err(SIGN_AGAIN.into())
}
#[tauri::command] pub async fn wall2_spotify_saved(window: WebviewWindow, id: String) -> Result<bool, String> { require(&window)?; if !valid_id(&id) { return Err("invalid id".into()) } tauri::async_runtime::spawn_blocking(move || { let cfg = config(window.app_handle())?; saved_with(&cfg, &id, &RealHttp, &RealCreds) }).await.map_err(|_| "failed".to_string())? }
#[tauri::command] pub async fn wall2_spotify_save(window: WebviewWindow, id: String, on: bool) -> Result<(), String> { require(&window)?; if !valid_id(&id) { return Err("invalid id".into()) } tauri::async_runtime::spawn_blocking(move || { let cfg = config(window.app_handle())?; save_with(&cfg, &id, on, &RealHttp, &RealCreds) }).await.map_err(|_| "failed".to_string())? }

pub fn start_log(dir: Option<std::path::PathBuf>) { crate::wall2_spotify_log::start(dir); }

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::VecDeque;
    use std::sync::{Arc, Condvar};
    static TEST_LOCK: Mutex<()> = Mutex::new(());
    const ID: &str = "0123456789ABCDEFGHIJKL";
    const DEVICE: &str = "0123456789abcdef0123456789abcdef01234567";
    const COVER: &str = "https://i.scdn.co/image/cover";
    #[test]
    fn put_and_post_with_no_payload_send_an_empty_body() {
        assert!(sends_empty_body("PUT"));
        assert!(sends_empty_body("POST"));
        assert!(!sends_empty_body("GET"));
        assert!(!sends_empty_body("DELETE"));
    }

    #[test]
    fn optional_shuffle_throttle_does_not_block_play() {
        let _test_guard = TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        for shuffle_throttled in [true, false] {
            reset_state();
            *token().lock().unwrap() = Some(Token { access: "ok".into(), expires: Instant::now() + Duration::from_secs(3600) });
            let throttle = Ok(HttpReply { status: 429, retry_after: Some(30), body: vec![] });
            let replies = if shuffle_throttled { vec![throttle, hr(204, "")] } else { vec![hr(204, ""), throttle] };
            let http = FakeHttp::new(vec![], replies);
            let request = PlayRequest { kind: "playlist".into(), id: ID.into(), device_id: None, context: None, offset_id: None, shuffle: true };
            let result = play_on_device_with(&cfg(), &request, "desktop", &http, &FakeCreds::new(Some("old")));
            assert_eq!(result, if shuffle_throttled { Ok(()) } else { Err(BUSY.into()) });
            assert_eq!(http.counts(), (0, 2));
            assert_eq!(http.paths(), vec!["/me/player/shuffle?state=true&device_id=desktop", "/me/player/play?device_id=desktop"]);
            assert_eq!(not_before().lock().unwrap().is_some(), !shuffle_throttled);
        }
    }

    #[test]
    fn expired_access_deadline_sends_no_request() {
        let _test_guard = TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        reset_state();
        let http = FakeHttp::new(vec![], vec![]);
        let result = access_with_deadline(&cfg(), false, &http, &FakeCreds::new(Some("old")), Some(Instant::now() - Duration::from_secs(1)));
        assert_eq!(result, Err(NO_DEVICE.into()));
        assert_eq!(http.counts(), (0, 0));
    }

    #[test]
    fn restricted_device_stops_startup_without_waiting() {
        let device = Device { id: DEVICE.into(), name: "Desk".into(), kind: "Computer".into(), active: false, restricted: true, volume: None };
        let result = wait_for_computer(vec![device], None, None, START_WAIT, || Duration::ZERO,
            |_| panic!("must not wait"), || false, |_| panic!("must not read"));
        assert_eq!(result, Err(RESTRICTED.into()));
    }

    #[test]
    fn cover_ports_allow_only_default_https() {
        assert!(valid_image("https://i.scdn.co:443/image/fixture"));
        assert!(!valid_image("https://i.scdn.co:8443/image/fixture"));
    }

    #[test]
    fn spotify_image_hosts_require_a_nonempty_subdomain_on_a_label_boundary() {
        assert!(spotify_image_host("a.scdn.co"));
        for host in ["scdn.co", "", ".scdn.co", "a..scdn.co", "a.scdn.co.", "ascdn.co"] { assert!(!spotify_image_host(host), "{host}"); }
    }

    #[test]
    fn spotify_cover_addresses_accept_all_allowed_picture_subdomains() {
        for url in ["https://i.scdn.co/image/a", "https://mosaic.scdn.co/640/a", "https://image-cdn-ak.spotifycdn.com/image/a", "https://image-cdn-fa.spotifycdn.com/image/a", "https://lineup-images.scdn.co/a.jpg", "https://I.SCDN.CO/image/a", "https://i.scdn.co:443/image/a"] { assert!(valid_image(url), "{url}"); }
    }

    #[test]
    fn spotify_cover_addresses_refuse_bad_schemes_hosts_credentials_ports_and_lengths() {
        for url in ["http://i.scdn.co/image/a", "https://scdn.co/a", "https://spotifycdn.com/a", "https://i.scdn.co.evil.example/a", "https://evilscdn.co/a", "https://evil-scdn.co/a", "https://i.scdn.co:8443/a", "https://user@i.scdn.co/a", "https://i.scdn.co./a", "https://example.com/i.scdn.co", "https://evil.example/?x=.scdn.co", "https://evil.example#.scdn.co"] { assert!(!valid_image(url), "{url}"); }
        let oversized = format!("https://i.scdn.co/{}", "a".repeat(2049 - "https://i.scdn.co/".len()));
        assert_eq!(oversized.len(), 2049);
        assert!(!valid_image(&oversized));
    }

    #[test]
    fn album_cover_refusals_are_counted_before_the_cover_is_copied_to_tracks() {
        let album = json!({"images":[{"url":"https://example.com/refused"}]});
        let mut page = json!({"items":[{}, {}, {}]});
        assert_eq!(refused_cover_count(&album), 1);
        add_album_to_tracks(&mut page, &album);
        assert_eq!(refused_cover_count(&page), 3);
    }

    #[test]
    fn config_rules_and_bounds() {
        let base = |extra: &str| format!(r#"{{"clientId":"0123456789abcdef0123456789abcdef"{extra}}}"#);
        assert_eq!(parse_config(Some(&base(""))).unwrap().redirect_port, 8898);
        assert_eq!(parse_config(Some(&base(r#", "redirectPort":65535"#))).unwrap().redirect_port, 65535);
        for bad in [base(r#", "redirectPort":1023"#), base(r#", "redirectPort":65536"#), r#"{"clientId":"xyz"}"#.into(), r#"{"clientId":12}"#.into(), r#"{"clientId":"0123456789abcdef0123456789abcdef","redirectPort":"8898"}"#.into()] { assert!(parse_config(Some(&bad)).is_err(), "{bad}"); }
        let path = std::env::temp_dir().join("wall2-spotify-oversize-test.json");
        let prefix = r#"{"clientId":"0123456789abcdef0123456789abcdef","pad":""#;
        let suffix = r#""}"#;
        let oversized = format!("{prefix}{}{suffix}", "x".repeat(4097 - prefix.len() - suffix.len()));
        assert_eq!(oversized.len(), 4097); assert!(serde_json::from_str::<Value>(&oversized).is_ok());
        std::fs::write(&path, oversized).unwrap();
        assert_eq!(read_config_file(&path), Err(NOT_SETUP.into()));
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn url_and_callback_checks_are_exact() {
        let c = Config { client_id: "a".repeat(32), redirect_port: 8898 };
        assert!(authorize_url(&c, "challenge", "state").contains("redirect_uri=http%3A%2F%2F127.0.0.1%3A8898%2Fcallback"));
        use crate::wall2_oauth::{parse_callback, Callback};
        assert_eq!(parse_callback("/callback?code=x&state=s", CALLBACK, "s"), Callback::Code("x".into()));
        for target in ["/wrong?code=x&state=s", "/callback?code=x&state=z", "/callback?code=x", "/callback?code=x&state=s&state=s"] { assert_ne!(parse_callback(target, CALLBACK, "s"), Callback::Code("x".into())); }
    }

    #[test]
    fn ids_queries_and_images_are_strict() {
        assert!(valid_id(ID)); assert!(!valid_id("short"));
        assert!(valid_device_id(DEVICE)); assert!(valid_device_id("a_B-9")); assert!(!valid_device_id("")); assert!(!valid_device_id(&"a".repeat(65))); assert!(!valid_device_id("bad id"));
        assert_eq!(valid_query(&format!("  a\n{}  ", "b".repeat(100))).unwrap().chars().count(), 80); assert!(valid_query("\n\t").is_err());
        assert!(valid_image(COVER)); assert!(!valid_image("https://example.com/a")); assert!(!valid_image("https://i.scdn.co:444/a")); assert!(!valid_image("https://user@i.scdn.co/a"));
    }

    #[test]
    fn every_item_shape_is_bounded_cleaned_and_gets_track_art() {
        let track = json!({"id":ID,"name":"hello\nworld","album":{"images":[{"url":COVER}]}});
        for root in [json!({"items":[track.clone()]}), json!({"items":[{"track":track.clone()}]})] { let got = shape_list(&root, "track", None); assert_eq!(got[0].image_url.as_deref(), Some(COVER)); assert_eq!(got[0].name, "helloworld"); }
        let huge = json!({"items":(0..1000).map(|_| json!({"id":ID,"name":"ok","images":null})).collect::<Vec<_>>()});
        assert_eq!(shape_list(&huge, "album", None).len(), 50);
        for hostile in [Value::Null, json!({"items":null}), json!({"items":[null, 3, {"id":ID,"name":"\n"}]})] { assert!(shape_list(&hostile, "playlist", None).is_empty()); }
    }

    #[test]
    fn item_metadata_selects_nearest_images_and_bounds_fields() {
        let item = json!({"id":ID,"name":"List","owner":{"id":"me","display_name":"x".repeat(100)},"tracks":{"total":42},"images":[
            {"url":"https://i.scdn.co/image/no-width"},{"url":"https://example.com/bad","width":300},{"url":"https://i.scdn.co/image/large","width":640},{"url":"https://i.scdn.co/image/main","width":320},{"url":"https://i.scdn.co/image/thumb","width":60}]});
        let me = Profile { id:"me".into(), display_name:Some("Cached owner".into()) }; let got = shape_item(&item, "playlist", Some(&me)).unwrap();
        assert_eq!(got.image_url.as_deref(), Some("https://i.scdn.co/image/main"));
        assert_eq!(got.thumb_url.as_deref(), Some("https://i.scdn.co/image/thumb"));
        assert_eq!(got.subtitle.as_ref().unwrap().chars().count(), 80); assert_eq!(got.count, Some(42));
        let other_profile = Profile { id:"other".into(), display_name:None }; let other = shape_item(&item, "playlist", Some(&other_profile)).unwrap(); assert_eq!(other.subtitle.as_deref(), Some("Playlist"));
        let none = shape_item(&json!({"id":ID,"name":"No art","images":null,"total_tracks":u64::MAX}), "album", None).unwrap(); assert_eq!((none.image_url, none.thumb_url, none.count), (None, None, None));
    }

    #[test]
    fn track_pages_refuse_bad_inputs_and_keep_unplayable_rows() {
        for (kind, id, page) in [("track", ID, Some(0)), ("playlist", "bad", Some(0)), ("album", ID, Some(40))] { assert_eq!(validate_tracks(kind, id, page), Err("invalid id".into())); }
        let page = shape_track_page(&json!({"total":4,"next":"next","items":[{"track":{"id":ID,"name":"Song","artists":[{"name":"Artist"}],"album":{"name":"Album","images":[]},"duration_ms":123}},{"track":{"id":ID,"name":"Unavailable","is_playable":false,"artists":[],"album":{"name":"Album","images":[]}}},{"track":{"id":ID,"name":"Restricted","restrictions":{"reason":"market"},"artists":[],"album":{"name":"Album","images":[]}}},{"track":{"id":null,"name":"Local","type":"track","is_local":true,"artists":[],"album":{"name":"","images":[]}}}]}), "playlist");
        assert_eq!((page.items.len(), page.total, page.more), (4, 4, true)); assert!(page.items[0].playable); for row in &page.items[1..] { assert!(!row.playable); assert_eq!(row.id, None); }
        let mut album_page = json!({"items":[{"id":ID,"name":"Song","artists":[]}],"total":1}); add_album_to_tracks(&mut album_page, &json!({"name":"Record","images":[{"url":COVER,"width":300}]})); let album = shape_track_page(&album_page,"album"); assert_eq!(album.items[0].album,"Record"); assert_eq!(album.items[0].image_url.as_deref(),Some(COVER));
    }

    #[test]
    fn playlist_pages_accept_current_and_legacy_entries_and_ignore_nulls() {
        let track = json!({"id":ID,"name":"Song","type":"track","artists":[],"album":{"name":"Album","images":[]}});
        let current = shape_track_page(&json!({"total":3,"items":[{"item":track.clone()},{"item":null},{"item":{"id":ID,"name":"Talk","type":"episode","artists":[],"album":{}}}]}), "playlist");
        assert_eq!(current.items.len(), 2);
        assert!(current.items[0].playable);
        assert!(!current.items[1].playable);
        let legacy = shape_track_page(&json!({"items":[{"track":track}]}), "playlist");
        assert_eq!(legacy.items.len(), 1);
        let me = Profile { id:"me".into(), display_name:None };
        let item = shape_item(&json!({"id":ID,"name":"List","items":{"total":7},"owner":{"id":"me"}}), "playlist", Some(&me)).unwrap();
        assert_eq!(item.count, Some(7));
    }

    #[test]
    fn contextual_play_validation_and_payload_are_exact() {
        let other = "ABCDEFGHIJKL0123456789";
        let request = PlayRequest { kind:"album".into(), id:other.into(), device_id:None, context:Some(PlayContext { kind:"playlist".into(), id:ID.into() }), offset_id:Some(ID.into()), shuffle:false };
        assert!(validate_play(&request).is_ok()); assert_eq!(play_payload(&request), json!({"context_uri":format!("spotify:playlist:{ID}"),"offset":{"uri":format!("spotify:track:{ID}")}}));
        let make = |context:Option<PlayContext>, offset:&str| PlayRequest { kind:"track".into(), id:ID.into(), device_id:None, context, offset_id:Some(offset.into()), shuffle:false };
        assert_eq!(validate_play(&make(None, ID)), Err("invalid id".into()));
        assert_eq!(validate_play(&make(Some(PlayContext { kind:"track".into(), id:ID.into() }), ID)), Err("invalid id".into()));
        assert_eq!(validate_play(&make(Some(PlayContext { kind:"playlist".into(), id:"bad".into() }), ID)), Err("invalid id".into()));
        assert_eq!(validate_play(&make(Some(PlayContext { kind:"playlist".into(), id:ID.into() }), "bad")), Err("invalid id".into()));
    }

    #[test]
    fn queue_caps_next_and_playback_maps_empty_response() {
        let song = json!({"id":ID,"name":"Song","artists":[],"album":{"name":"Album","images":[]}});
        let q = shape_queue(&json!({"currently_playing":song.clone(),"queue":vec![song; 25]})); assert!(q.current.is_some()); assert_eq!(q.next.len(), 20);
        let _test_guard = TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner()); reset_state(); *token().lock().unwrap()=Some(Token{access:"ok".into(),expires:Instant::now()+Duration::from_secs(3600)}); let creds=FakeCreds::new(Some("old")); let http=FakeHttp::new(vec![],vec![hr(204,"")]); assert_eq!(get_playback_with(&cfg(),&http,&creds),Ok(None));
        let empty = FakeHttp::new(vec![],vec![hr(204,"")]); assert_eq!(get_queue_with(&cfg(),&empty,&creds),Ok(Queue { current:None, next:vec![] }));
    }

    #[test]
    fn playback_names_the_playlist_only_in_the_plain_context_form() {
        let id = "AAAAAAAAAAAAAAAAAAAAA1";
        let with = |uri: &str| shape_playback(&json!({"is_playing":true,"context":{"type":"playlist","uri":uri}}), None);
        assert_eq!(with(&format!("spotify:playlist:{id}")).playlist_id, Some(id.to_string()));
        assert_eq!(with(&format!("spotify:album:{id}")).playlist_id, None);
        assert_eq!(with(&format!("spotify:user:someone:playlist:{id}")).playlist_id, None);
        assert_eq!(with("spotify:playlist:short").playlist_id, None);
        assert_eq!(with(&format!("spotify:playlist:{id}x")).playlist_id, None);
        assert_eq!(shape_playback(&json!({"is_playing":true}), None).playlist_id, None);
        assert_eq!(shape_playback(&json!({"is_playing":true,"context":null}), None).playlist_id, None);
        assert_eq!(shape_playback(&json!({"is_playing":true,"context":{"uri":7}}), None).playlist_id, None);
        assert_eq!(serde_json::to_value(with(&format!("spotify:playlist:{id}"))).unwrap()["playlistId"], json!(id));
    }

    #[test]
    fn heard_keeps_only_the_playlist_newest_first_without_repeats() {
        let list = "AAAAAAAAAAAAAAAAAAAAA1";
        let other = "BBBBBBBBBBBBBBBBBBBBB2";
        let track = |n: usize| json!({"id":format!("T{n:021}"),"name":format!("Song {n}"),"artists":[],"album":{"name":"Album","images":[]}});
        let play = |n: usize, id: &str| json!({"track":track(n),"played_at":"2026-01-01T00:00:00Z","context":{"type":"playlist","uri":format!("spotify:playlist:{id}")}});
        let items = vec![play(1, list), play(2, other), play(3, list), play(1, list), json!({"track":track(4),"context":null}), json!({"track":track(5)})];
        let got = shape_heard(&json!({"items":items}), list);
        let names: Vec<_> = got.iter().map(|t| t.name.as_str()).collect();
        assert_eq!(names, ["Song 1", "Song 3"]);
        let many: Vec<Value> = (0..60).map(|n| play(n, list)).collect();
        assert_eq!(shape_heard(&json!({"items":many}), list).len(), 50);
        let local = json!({"track":{"id":null,"name":"Local file","is_local":true,"artists":[],"album":{"name":"","images":[]}},"context":{"uri":format!("spotify:playlist:{list}")}});
        let got = shape_heard(&json!({"items":[local]}), list);
        assert_eq!(got.len(), 1);
        assert_eq!(got[0].id, None);
        assert!(!got[0].playable);
        assert!(shape_heard(&json!({}), list).is_empty());
    }

    #[test]
    fn response_limits_accept_exact_limit_and_refuse_one_more() {
        for limit in [ANSWER_BODY, TRACK_BODY] { let under = vec![b'x'; limit as usize - 1]; assert_eq!(read_limited(&mut std::io::Cursor::new(under),limit).unwrap().len(),limit as usize - 1); let over=vec![b'x'; limit as usize + 1]; assert_eq!(read_limited(&mut std::io::Cursor::new(over),limit),Err("down")); }
    }

    #[test]
    fn list_reads_accept_realistic_pages_and_small_reads_keep_the_small_limit() {
        let _test_guard = TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner()); reset_state();
        *token().lock().unwrap()=Some(Token{access:"ok".into(),expires:Instant::now()+Duration::from_secs(3600)});
        let creds=FakeCreds::new(Some("old"));
        let tracks=(0..50).map(|_| json!({"id":ID,"name":"Song","artists":[{"name":"Artist"}],"album":{"name":"Album","images":[]},"padding":"x".repeat(3900)})).collect::<Vec<_>>();
        let body=serde_json::to_vec(&json!({"items":tracks})).unwrap(); assert!((190_000..220_000).contains(&body.len()));
        let list_http=FakeHttp::new(vec![],vec![Ok(HttpReply{status:200,retry_after:None,body})]);
        assert!(get_json_with_limit(&cfg(),"/list",TRACK_BODY,&list_http,&creds).is_ok()); assert_eq!(list_http.limits(),vec![TRACK_BODY]);
        let small_body=serde_json::to_vec(&json!({"padding":"x".repeat(ANSWER_BODY as usize)})).unwrap();
        let small_http=FakeHttp::new(vec![],vec![Ok(HttpReply{status:200,retry_after:None,body:small_body})]);
        assert_eq!(get_json_with(&cfg(),"/small",&small_http,&creds),Err("down".into())); assert_eq!(small_http.limits(),vec![ANSWER_BODY]);
    }

    #[test]
    fn device_shaper_and_choice_cover_every_branch() {
        let shaped = shape_devices(&json!({"devices":[{"id":DEVICE,"name":"Desk","type":"Computer","is_active":false,"volume_percent":44}, null, {"id":"bad id","name":"Bad"}]}));
        assert_eq!(shaped.len(), 1); assert_eq!(shaped[0].volume, Some(44));
        let other = "abcdef0123456789abcdef0123456789abcdef01";
        let d = |id:&str,name:&str,active| Device{id:id.into(),name:name.into(),kind:"computer".into(),active,restricted:false,volume:None};
        let active = vec![d(DEVICE,"Desk",false),d(other,"Other",true)];
        assert_eq!(choose_device(&active,None,Some("Desk")),DeviceChoice::Ready(other.into()));
        assert_eq!(choose_device(&active,Some(DEVICE),None),DeviceChoice::Ready(DEVICE.into()));
        let named = vec![d(DEVICE,"Desk",false)]; assert_eq!(choose_device(&named,None,Some("desk")),DeviceChoice::Ready(DEVICE.into()));
        assert_eq!(choose_device(&named,None,Some("Missing")),DeviceChoice::Ready(DEVICE.into()));
        let restricted = vec![Device { restricted:true, ..d(DEVICE,"Desk",false) }]; assert_eq!(choose_device(&restricted,None,None),DeviceChoice::Restricted);
        let two = vec![d(DEVICE,"Desk",false),d(other,"Other",false)]; assert_eq!(choose_device(&two,None,None),DeviceChoice::Choose);
        assert_eq!(choose_device(&two,None,None),DeviceChoice::Choose); assert_eq!(choose_device(&two,Some("gone"),None),DeviceChoice::Gone);
        assert_eq!(choose_device(&[],None,None),DeviceChoice::Start);
    }

    #[test]
    fn a_chosen_speaker_or_phone_is_played_on_when_it_is_awake_and_allows_control() {
        let other = "abcdef0123456789abcdef0123456789abcdef01";
        let dev = |id: &str, kind: &str, restricted: bool| Device { id: id.into(), name: "X".into(), kind: kind.into(), active: false, restricted, volume: None };
        let list = vec![dev(DEVICE, "Computer", false), dev(other, "Speaker", false)];
        assert_eq!(choose_device(&list, Some(other), None), DeviceChoice::Ready(other.into()));
        assert_eq!(choose_device(&list, None, None), DeviceChoice::Ready(DEVICE.into()));
        // A chosen player that does not allow control, or is no longer listed, is never swapped for another.
        let shut = vec![dev(DEVICE, "Computer", false), dev(other, "Speaker", true)];
        assert_eq!(choose_device(&shut, Some(other), None), DeviceChoice::Restricted);
        assert_eq!(choose_device(&list, Some("zzzz"), None), DeviceChoice::Gone);
        assert_eq!(choose_device(&[], Some(other), None), DeviceChoice::Gone);
    }

    #[test]
    fn volume_path_is_clamped_and_names_the_device() {
        assert_eq!(volume_path(0, DEVICE), format!("/me/player/volume?volume_percent=0&device_id={DEVICE}"));
        assert_eq!(volume_path(55, DEVICE), format!("/me/player/volume?volume_percent=55&device_id={DEVICE}"));
        assert_eq!(volume_path(100, DEVICE), format!("/me/player/volume?volume_percent=100&device_id={DEVICE}"));
        assert_eq!(volume_path(4000, DEVICE), format!("/me/player/volume?volume_percent=100&device_id={DEVICE}"));
    }

    #[test]
    fn volume_goes_only_to_the_active_computer() {
        let other = "abcdef0123456789abcdef0123456789abcdef01";
        let d = |id:&str,name:&str,kind:&str,active,restricted| Device{id:id.into(),name:name.into(),kind:kind.into(),active,restricted,volume:Some(30)};
        let pc = vec![d(DEVICE,"Desk","Computer",true,false), d(other,"Kitchen","Speaker",false,false)];
        assert_eq!(volume_device(&pc, Some("desk")), Ok(DEVICE.into()));
        assert_eq!(volume_device(&pc, None), Ok(DEVICE.into()));
        let speaker = vec![d(DEVICE,"Desk","Computer",false,false), d(other,"Kitchen","Speaker",true,false)];
        assert_eq!(volume_device(&speaker, Some("Desk")), Err("not this computer".into()));
        let elsewhere = vec![d(other,"Laptop","Computer",true,false)];
        assert_eq!(volume_device(&elsewhere, Some("Desk")), Err("not this computer".into()));
        assert_eq!(volume_device(&[d(DEVICE,"Desk","Computer",true,true)], Some("Desk")), Err("not this computer".into()));
        assert_eq!(volume_device(&[d(DEVICE,"Desk","Computer",false,false)], Some("Desk")), Err(NO_DEVICE.into()));
        assert_eq!(volume_device(&[], None), Err(NO_DEVICE.into()));
    }

    #[test]
    fn playback_marks_this_pc_by_the_volume_rule() {
        let dev = |name: &str, kind: &str, restricted: bool| json!({"is_playing":true,"device":{"name":name,"type":kind,"is_restricted":restricted}});
        let flag = |v: Value, pc: Option<&str>| shape_playback(&v, pc).device.map(|d| d.this_pc);
        assert_eq!(flag(dev("Desk","Computer",false), Some("desk")), Some(true));
        assert_eq!(flag(dev("Laptop","Computer",false), Some("Desk")), Some(false));
        assert_eq!(flag(dev("Desk","Computer",true), Some("Desk")), Some(false));
        assert_eq!(flag(dev("Kitchen","Speaker",false), None), Some(false));
        assert_eq!(flag(dev("Anything","Computer",false), None), Some(true));
        assert_eq!(flag(dev("Anything","Computer",false), Some("  ")), Some(true));
    }

    #[test]
    fn a_device_the_wall_played_on_is_this_pc_whatever_it_is_called() {
        let edge = |id: &str| json!({"is_playing":true,"device":{"id":id,"name":"Web Player (Microsoft Edge)","type":"Computer","is_restricted":false}});
        let flag = |v: Value, here: &str| shape_playback_with(&v, Some("DESK"), Some("desk"), &|id| id == here).device.map(|d| d.this_pc);
        assert_eq!(flag(edge("edge-id-1"), "edge-id-1"), Some(true));
        // Another device id, or none remembered: the same name is left alone.
        assert_eq!(flag(edge("edge-id-2"), "edge-id-1"), Some(false));
        assert_eq!(flag(edge("edge-id-2"), ""), Some(false));
        // A remembered speaker is still not a computer; a restricted computer is still not controlled.
        let speaker = json!({"is_playing":true,"device":{"id":"edge-id-1","name":"Kitchen","type":"Speaker"}});
        assert_eq!(shape_playback_with(&speaker, Some("DESK"), None, &|_| true).device.map(|d| d.this_pc), Some(false));
        let locked = json!({"is_playing":true,"device":{"id":"edge-id-1","name":"X","type":"Computer","is_restricted":true}});
        assert_eq!(shape_playback_with(&locked, Some("DESK"), None, &|_| true).device.map(|d| d.this_pc), Some(false));
        // The id is carried to the front end.
        assert_eq!(shape_playback_with(&edge("edge-id-1"), None, None, &|_| false).device.and_then(|d| d.id), Some("edge-id-1".into()));
    }

    #[test]
    fn a_long_name_matches_through_the_full_host_name() {
        let long = json!({"is_playing":true,"device":{"id":"pc-1","name":"Long-Computer-Name-01","type":"Computer"}});
        let flag = |v: &Value, full: Option<&str>| shape_playback_with(v, Some("LONG-COMPUTER-N"), full, &|_| false).device.map(|d| d.this_pc);
        // COMPUTERNAME is cut to 15 characters, so only the full host name ties the longer name to this PC.
        assert_eq!(flag(&long, None), Some(false));
        assert_eq!(flag(&long, Some("long-computer-name-01")), Some(true));
        assert_eq!(flag(&long, Some("Long-Computer-Name-01.corp.example.com")), Some(true));
        assert_eq!(flag(&long, Some("other-host.corp.example.com")), Some(false));
        assert!(names_this_pc("desk", "DESK", None));
        assert!(!names_this_pc("Web Player (Microsoft Edge)", "DESK", Some("desk.local")));
    }

    #[test]
    fn another_computers_web_player_stays_false() {
        let web = json!({"is_playing":true,"device":{"id":"web-9","name":"Web Player (Microsoft Edge)","type":"Computer"}});
        assert_eq!(shape_playback_with(&web, Some("DESK"), Some("desk.corp.local"), &|_| false).device.map(|d| d.this_pc), Some(false));
        // When this PC's name cannot be read at all, today's rule (any computer) is unchanged.
        assert_eq!(shape_playback_with(&web, None, None, &|_| false).device.map(|d| d.this_pc), Some(true));
    }

    #[test]
    fn remembered_ids_are_checked_and_pause_can_name_a_device() {
        let _test_guard = TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        remember_here("unit-test-id-A");
        remember_here("bad id!");
        assert!(is_remembered_here("unit-test-id-A"));
        assert!(!is_remembered_here("bad id!"));
        assert!(!is_remembered_here("unit-test-id-B"));
        let creds = FakeCreds::new(Some("old"));
        let known = || { reset_state(); *token().lock().unwrap()=Some(Token{access:"ok".into(),expires:Instant::now()+Duration::from_secs(3600)}); FakeHttp::new(vec![],vec![hr(204,"")]) };
        let named = known();
        assert_eq!(transport_on_with(&cfg(), Transport::Pause, Some("unit-test-id-A"), &named, &creds), Ok(()));
        assert_eq!(named.paths(), vec!["/me/player/pause?device_id=unit-test-id-A".to_string()]);
        assert_eq!(named.methods(), vec!["PUT".to_string()]);
        let bad = known();
        assert_eq!(transport_on_with(&cfg(), Transport::Pause, Some("a&b=c"), &bad, &creds), Err("invalid device".into()));
        assert!(bad.paths().is_empty());
        // A pause never adds its device id to the remembered set.
        let fresh = known();
        assert_eq!(transport_on_with(&cfg(), Transport::Pause, Some("unit-test-pause-C"), &fresh, &creds), Ok(()));
        assert!(!is_remembered_here("unit-test-pause-C"));
    }

    #[test]
    fn play_remembers_only_a_device_that_names_this_pc() {
        let _test_guard = TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let dev = |id: &str, name: &str| Device { id: id.into(), name: name.into(), kind: "Computer".into(), active: true, restricted: false, volume: None };
        let devices = vec![dev("unit-test-play-L", "Owner-Laptop-zz"), dev("unit-test-play-P", "UNIT-PC-ZZ")];
        remember_if_this_pc(&devices, "unit-test-play-L", Some("UNIT-PC-ZZ"));
        assert!(!is_remembered_here("unit-test-play-L"));
        remember_if_this_pc(&devices, "unit-test-play-P", None);
        assert!(!is_remembered_here("unit-test-play-P"));
        remember_if_this_pc(&devices, "unit-test-play-P", Some("UNIT-PC-ZZ"));
        assert!(is_remembered_here("unit-test-play-P"));
    }

    #[test]
    fn seek_position_is_bounded_and_encoded_as_digits() {
        assert_eq!(seek_path(0), Ok("/me/player/seek?position_ms=0".into()));
        assert_eq!(seek_path(MAX_SEEK_MS), Ok(format!("/me/player/seek?position_ms={MAX_SEEK_MS}")));
        assert_eq!(seek_path(MAX_SEEK_MS + 1), Err("invalid position".into()));
    }

    #[test]
    fn only_search_songs_carry_a_length_and_a_bad_one_stays_absent() {
        let song = |len: Value| json!({"id":ID,"name":"Song","artists":[{"name":"A"}],"album":{"images":[]},"duration_ms":len});
        let got = shape_search_tracks(&json!({"items":[song(json!(215000)), song(json!(null)), song(json!("215000")), song(json!(86400001u64)), song(json!(-5)), {"id":ID,"name":"No length","artists":[],"album":{"images":[]}}]}));
        assert_eq!(got.iter().map(|i| i.duration_ms).collect::<Vec<_>>(), vec![Some(215000), None, None, None, None, None]);
        // The key is sent only when there is a length, and the other lists never get it.
        assert_eq!(serde_json::to_value(&got[0]).unwrap()["durationMs"], json!(215000));
        assert!(serde_json::to_value(&got[1]).unwrap().get("durationMs").is_none());
        let liked = shape_list(&json!({"items":[{"track":song(json!(215000))}]}), "track", None);
        assert_eq!(liked.len(), 1);
        assert!(serde_json::to_value(&liked[0]).unwrap().get("durationMs").is_none());
        assert_eq!(song_length(&json!({"duration_ms":86400000u64})), Some(86_400_000));
    }

    #[test]
    fn pause_resume_next_and_previous_act_on_the_active_player_and_answer_in_fixed_words() {
        let _test_guard = TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let known = |status: u16| { reset_state(); *token().lock().unwrap()=Some(Token{access:"ok".into(),expires:Instant::now()+Duration::from_secs(3600)}); FakeHttp::new(vec![],vec![hr(status,"")]) };
        let creds = FakeCreds::new(Some("old"));
        for (t, method, path) in [(Transport::Pause, "PUT", "/me/player/pause"), (Transport::Resume, "PUT", "/me/player/play"), (Transport::Next, "POST", "/me/player/next"), (Transport::Previous, "POST", "/me/player/previous")] {
            // No device is named, so Spotify acts on its active one; nothing but the path and the method is sent.
            let ok = known(204);
            assert_eq!(transport_with(&cfg(), t, &ok, &creds), Ok(()));
            assert_eq!(ok.paths(), vec![path.to_string()]);
            assert_eq!(ok.methods(), vec![method.to_string()]);
            // No player at all, a refusal and a failed server each answer one fixed word.
            assert_eq!(transport_with(&cfg(), t, &known(404), &creds), Err(NO_DEVICE.into()));
            assert_eq!(transport_with(&cfg(), t, &known(403), &creds), Err("refused".into()));
            assert_eq!(transport_with(&cfg(), t, &known(503), &creds), Err("server-503".into()));
        }
        assert_eq!(transport_request(Transport::Pause), ("PUT", "/me/player/pause"));
    }

    #[test]
    fn startup_wait_is_bounded_cancellable_and_never_plays_a_late_device() {
        let device = Device { id:DEVICE.into(), name:"Desk".into(), kind:"Computer".into(), active:false, restricted:false, volume:None };
        let elapsed = std::cell::Cell::new(Duration::ZERO); let mut reads = VecDeque::from([Ok(Vec::new()), Ok(vec![device.clone()])]);
        let got = wait_for_computer(Vec::new(),None,None,START_WAIT,||elapsed.get(),|d|elapsed.set(elapsed.get()+d),||false,|left|{assert!(left<=START_WAIT);reads.pop_front().unwrap()});
        assert_eq!(got,Ok(DEVICE.into())); assert_eq!(elapsed.get(),Duration::from_secs(2));

        elapsed.set(Duration::ZERO);
        let never = wait_for_computer(Vec::new(),None,None,START_WAIT,||elapsed.get(),|d|elapsed.set(elapsed.get()+d),||false,|_|Ok(Vec::new()));
        assert_eq!(never,Err(NO_DEVICE.into())); assert_eq!(elapsed.get(),START_WAIT);

        elapsed.set(Duration::ZERO);
        let cancelled = wait_for_computer(Vec::new(),None,None,START_WAIT,||elapsed.get(),|d|elapsed.set(elapsed.get()+d),||elapsed.get()>=Duration::from_secs(3),|_|Ok(Vec::new()));
        assert_eq!(cancelled,Err("cancelled".into())); assert_eq!(elapsed.get(),Duration::from_secs(3));

        elapsed.set(Duration::ZERO);
        let late = wait_for_computer(Vec::new(),None,None,START_WAIT,||elapsed.get(),|d|elapsed.set(elapsed.get()+d),||false,|_|{elapsed.set(START_WAIT+Duration::from_secs(1));Ok(vec![device.clone()])});
        assert_eq!(late,Err(NO_DEVICE.into()));
    }

    #[test]
    fn a_cancel_after_the_wait_never_plays() {
        let played = std::cell::Cell::new(false);
        let got = play_unless_cancelled(Ok(DEVICE.into()), || true, |_| { played.set(true); Ok(()) });
        assert_eq!(got, Err("cancelled".into()));
        assert!(!played.get());
        let got = play_unless_cancelled(Ok(DEVICE.into()), || false, |d| { assert_eq!(d, DEVICE); played.set(true); Ok(()) });
        assert_eq!(got, Ok(()));
        assert!(played.get());
        assert_eq!(play_unless_cancelled(Err(NO_DEVICE.into()), || panic!("not asked"), |_| panic!("no play")), Err(NO_DEVICE.into()));
    }

    #[test]
    fn a_cold_start_waits_for_this_pc_not_another_computer() {
        let other = Device { id: "other".into(), name: "Kitchen".into(), kind: "Computer".into(), active: false, restricted: false, volume: None };
        let mine = Device { id: DEVICE.into(), name: "DESK".into(), kind: "Computer".into(), active: false, restricted: false, volume: None };
        let elapsed = std::cell::Cell::new(Duration::ZERO);
        let never = wait_for_computer(vec![other.clone()], None, Some("Desk"), START_WAIT, || elapsed.get(), |d| elapsed.set(elapsed.get() + d), || false, |_| Ok(vec![other.clone()]));
        assert_eq!(never, Err(NO_DEVICE.into()));
        let mut reads = VecDeque::from([Ok(vec![other.clone(), mine.clone()])]);
        elapsed.set(Duration::ZERO);
        let got = wait_for_computer(vec![other.clone()], None, Some("Desk"), START_WAIT, || elapsed.get(), |d| elapsed.set(elapsed.get() + d), || false, |_| reads.pop_front().unwrap());
        assert_eq!(got, Ok(DEVICE.into()));
        // The name cannot be read: today's rule, a sole computer is taken.
        let got = wait_for_computer(vec![other.clone()], None, None, START_WAIT, || Duration::ZERO, |_| panic!("no wait"), || false, |_| panic!("no read"));
        assert_eq!(got, Ok("other".into()));
    }

    #[test]
    fn the_start_wait_is_thirty_seconds() {
        assert_eq!(START_WAIT, Duration::from_secs(30));
    }

    #[test]
    fn startup_guard_has_one_owner_and_clears_after_a_panic() {
        STARTING_PLAYER.store(false,Ordering::SeqCst);
        let guard=StartingGuard::take().unwrap();
        assert_eq!(StartingGuard::take().err().as_deref(),Some(STARTING));
        drop(guard); assert!(!STARTING_PLAYER.load(Ordering::SeqCst));
        let _=std::panic::catch_unwind(||{let _guard=StartingGuard::take().unwrap();panic!("test panic")});
        assert!(!STARTING_PLAYER.load(Ordering::SeqCst));
    }

    #[test]
    fn status_answers_and_2026_paths_are_exact() {
        let cases=[(403,false,"refused"),(403,true,NOT_YOURS),(404,false,GONE),(410,false,GONE),(429,false,BUSY),(503,false,"server-503"),(400,false,"status-400"),(598,false,"down")];
        for (status,items,want) in cases { assert_eq!(status_answer(status,items),want); }
        let path=tracks_path("playlist",ID,2);
        assert!(path.starts_with(&format!("/playlists/{ID}/items?")));
        for part in ["limit=50","offset=100","additional_types=track","fields=items(item("] { assert!(path.contains(part),"{part}"); }
        assert!(search_path("two words", "track", 50, 0).contains("limit=50"));
        assert!(!search_path("two words", "track", 50, 0).contains("market"));
        for path in [tracks_path("playlist", ID, 0), tracks_path("album", ID, 0), "/me/tracks?market=from_token".into()] { assert!(path.contains("market=from_token"), "{path}"); }
    }

    #[test]
    fn refusal_bodies_choose_only_fixed_reasons() {
        let cases = [
            (403, r#"{"error":{"message":"Insufficient client scope"}}"#, RefusalReason::Scope),
            (403, r#"{"error":{"message":"This user is not registered"}}"#, RefusalReason::NotAllowedUser),
            (403, r#"{"error":{"reason":"PREMIUM required"}}"#, RefusalReason::Premium),
            (403, r#"{"error":{"message":"Not available in this COUNTRY"}}"#, RefusalReason::Market),
            (400, r#"{"error":{"message":"Invalid query parameter q"}}"#, RefusalReason::BadRequest),
            (403, r#"{"error":{"message":"Forbidden"}}"#, RefusalReason::Other),
            (403, r#"{"error":{"message":"User permission missing; add the account in User management"}}"#, RefusalReason::NotAllowedUser),
            (400, r#"{"error":{"message":"Invalid market parameter"}}"#, RefusalReason::BadRequest),
        ];
        for (status, body, want) in cases { assert_eq!(refusal_reason(status, body.as_bytes()), want, "{body}"); }
        for body in [b"".as_slice(), b"not json", br#"{"error":{"message":7}}"#, br#"{"error":{"message":"Forbid\u202eden\u0000"}}"#] { assert_eq!(refusal_reason(403, body), RefusalReason::Other); }
        let oversized = format!(r#"{{"error":{{"message":"scope","pad":"{}"}}}}"#, "x".repeat(FORBIDDEN_BODY as usize));
        assert!(oversized.len() as u64 > FORBIDDEN_BODY);
        assert_eq!(refusal_reason(403, oversized.as_bytes()), RefusalReason::Other);
    }

    #[test]
    fn refusal_text_never_reaches_the_answer_or_log_line() {
        let marker = "private-marker";
        let body = format!(r#"{{"error":{{"message":"Premium required {marker}"}}}}"#);
        let (answer, reason) = refused_answer(403, body.as_bytes());
        let logged = crate::wall2_spotify_log::line(crate::wall2_spotify_log::Event::ApiFailed, reason.log_reason(), 403, 8);
        assert_eq!(answer, "refused-premium");
        assert!(!answer.contains(marker));
        assert!(!logged.contains(marker));
    }

    #[test]
    fn token_errors_keep_only_the_old_400_body_rule_while_api_4xx_bodies_are_bounded() {
        let marker = r#"{"error":{"message":"Premium marker"}}"#;
        let token_403 = http_reply(Ok(ureq::Response::new(403, "Forbidden", marker).unwrap())).unwrap();
        let token_400 = http_reply(Ok(ureq::Response::new(400, "Bad Request", marker).unwrap())).unwrap();
        let api_403 = http_reply_with_limit(Ok(ureq::Response::new(403, "Forbidden", marker).unwrap()), TRACK_BODY).unwrap();
        assert!(token_403.body.is_empty());
        assert_eq!(token_400.body, marker.as_bytes());
        assert_eq!(api_403.body, marker.as_bytes());

        let long_invalid_grant = format!(r#"{{"error":"invalid_grant","error_description":"{}"}}"#, "x".repeat(FORBIDDEN_BODY as usize));
        assert!(long_invalid_grant.len() as u64 > FORBIDDEN_BODY);
        let reply = http_reply(Ok(ureq::Response::new(400, "Bad Request", &long_invalid_grant).unwrap())).unwrap();
        assert_eq!(token_reply(Ok(reply)), TokenReply::Refused);
    }

    #[test]
    fn read_path_maps_403_reasons_and_preserves_every_other_status_answer() {
        let _test_guard = TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let creds = FakeCreds::new(Some("old"));
        let run = |path: &str, status: u16, body: &str| {
            reset_state(); signed_token();
            read_with(&cfg(), path, TRACK_BODY, &FakeHttp::new(vec![], vec![hr(status, body)]), &creds)
        };
        for (body, answer) in [
            (r#"{"error":{"message":"permission missing"}}"#, "refused-scope"),
            (r#"{"error":{"message":"user not registered"}}"#, "refused-not-allowed-user"),
            (r#"{"error":{"message":"Premium required"}}"#, "refused-premium"),
            (r#"{"error":{"message":"not available in this country"}}"#, "refused-market"),
            (r#"{"error":{"message":"Forbidden"}}"#, "refused-other"),
        ] { assert_eq!(run("/search?type=track", 403, body), Err(answer.into()), "{body}"); }
        let body = r#"{"error":{"message":"market parameter unavailable"}}"#;
        for (path, status, answer) in [
            ("/search?type=track", 400, "status-400"),
            ("/search?type=track", 404, GONE),
            ("/search?type=track", 410, GONE),
            ("/search?type=track", 429, BUSY),
            ("/search?type=track", 503, "server-503"),
            ("/playlists/id/items?limit=50", 403, NOT_YOURS),
        ] { assert_eq!(run(path, status, body), Err(answer.into()), "{status}"); }
    }

    #[test]
    fn token_replies_cover_success_refused_network_and_retry_after() {
        let reply = |status, body: &str| HttpReply { status, retry_after: None, body: body.as_bytes().to_vec() };
        assert_eq!(token_reply(Ok(reply(200,r#"{"access_token":"a","expires_in":90,"refresh_token":"r"}"#))), TokenReply::Ok("a".into(),90,Some("r".into()),None));
        assert_eq!(token_reply(Ok(reply(200,r#"{"access_token":"a","expires_in":90,"scope":"user-library-read user-library-modify"}"#))), TokenReply::Ok("a".into(),90,None,Some("user-library-read user-library-modify".into())));
        assert_eq!(token_reply(Ok(reply(200,r#"{"access_token":"a","scope":7}"#))), TokenReply::Ok("a".into(),3600,None,None));
        assert_eq!(token_reply(Ok(HttpReply { status:429,retry_after:Some(90),body:vec![] })), TokenReply::Busy(Duration::from_secs(60)));
        assert_eq!(token_reply(Ok(reply(400,r#"{"error":"invalid_grant"}"#))), TokenReply::Refused);
        assert_eq!(token_reply(Ok(reply(403,r#"{"error":"forbidden"}"#))), TokenReply::Down);
        assert_eq!(token_reply(Err(())), TokenReply::Down);
    }

    struct FakeCreds(Mutex<Option<String>>);
    impl FakeCreds { fn new(value: Option<&str>) -> Self { Self(Mutex::new(value.map(str::to_string))) } fn value(&self) -> Option<String> { self.0.lock().unwrap().clone() } }
    impl Creds for FakeCreds {
        fn load(&self) -> Result<Option<String>, &'static str> { Ok(self.value()) }
        fn save(&self, value: &str) -> bool { *self.0.lock().unwrap() = Some(value.into()); true }
        fn delete(&self) { *self.0.lock().unwrap() = None; }
        fn delete_if_equal(&self, expected: &str) { let mut value = self.0.lock().unwrap(); if value.as_deref() == Some(expected) { *value = None; } }
    }
    struct FakeHttp { tokens: Mutex<VecDeque<Result<HttpReply, ()>>>, apis: Mutex<VecDeque<Result<HttpReply, ()>>>, limits: Mutex<Vec<u64>>, paths: Mutex<Vec<String>>, methods: Mutex<Vec<String>>, token_calls: std::sync::atomic::AtomicUsize, api_calls: std::sync::atomic::AtomicUsize }
    impl FakeHttp {
        fn new(tokens: Vec<Result<HttpReply,()>>, apis: Vec<Result<HttpReply,()>>) -> Self { Self { tokens: Mutex::new(tokens.into()), apis: Mutex::new(apis.into()), limits: Mutex::new(Vec::new()), paths: Mutex::new(Vec::new()), methods: Mutex::new(Vec::new()), token_calls: 0.into(), api_calls: 0.into() } }
        fn counts(&self) -> (usize,usize) { (self.token_calls.load(Ordering::SeqCst), self.api_calls.load(Ordering::SeqCst)) }
        fn limits(&self) -> Vec<u64> { self.limits.lock().unwrap().clone() }
        fn paths(&self) -> Vec<String> { self.paths.lock().unwrap().clone() }
        fn methods(&self) -> Vec<String> { self.methods.lock().unwrap().clone() }
    }
    impl Http for FakeHttp {
        fn token(&self, _form: &[(&str,&str)]) -> Result<HttpReply,()> { self.token_calls.fetch_add(1,Ordering::SeqCst); self.tokens.lock().unwrap().pop_front().unwrap_or(Err(())) }
        fn api(&self, method:&str, path:&str, _bearer:&str, _payload:Option<&Value>, limit:u64) -> Result<HttpReply,()> { self.api_calls.fetch_add(1,Ordering::SeqCst); self.methods.lock().unwrap().push(method.into()); self.limits.lock().unwrap().push(limit); self.paths.lock().unwrap().push(path.into()); match self.apis.lock().unwrap().pop_front().unwrap_or(Err(())) { Ok(reply) if reply.body.len() as u64 > limit => Ok(HttpReply { status:598, retry_after:None, body:Vec::new() }), answer => answer } }
    }
    fn hr(status:u16, body:&str) -> Result<HttpReply,()> { Ok(HttpReply{status,retry_after:None,body:body.as_bytes().to_vec()}) }
    fn token_ok(refresh: Option<&str>) -> Result<HttpReply,()> { hr(200, &format!(r#"{{"access_token":"access","expires_in":3600{}}}"#, refresh.map(|r| format!(r#", "refresh_token":"{r}""#)).unwrap_or_default())) }
    fn reset_state() { *scopes().lock().unwrap()=None; *token().lock().unwrap()=None; *not_before().lock().unwrap()=None; *profile_cache().lock().unwrap()=None; CANCEL_SIGN_IN.store(false,Ordering::SeqCst); SIGNING_IN.store(false,Ordering::SeqCst); SEARCH_PAGED.store(false,Ordering::SeqCst); }
    fn cfg() -> Config { Config { client_id:"a".repeat(32),redirect_port:8898 } }

    #[test]
    fn search_and_playlist_track_reads_send_the_2026_request_paths() {
        let _test_guard = TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        reset_state();
        *token().lock().unwrap()=Some(Token{access:"ok".into(),expires:Instant::now()+Duration::from_secs(3600)});
        let http=FakeHttp::new(vec![],vec![hr(200,r#"{"items":[],"total":0,"next":null}"#),hr(200,r#"{"albums":{"items":[]},"playlists":{"items":[]}}"#),hr(200,r#"{"tracks":{"items":[]}}"#)]);
        let creds=FakeCreds::new(Some("old"));
        tracks_with(&cfg(),"playlist",ID,2,&http,&creds).unwrap();
        search_with(&cfg(),"two words",&Profile{id:"me".into(),display_name:None},&http,&creds).unwrap();
        let paths=http.paths();
        assert!(paths[0].starts_with(&format!("/playlists/{ID}/items?")));
        for part in ["limit=50","offset=100","additional_types=track","fields=items(item("] { assert!(paths[0].contains(part),"{part}"); }
        assert!(paths[1].starts_with("/search?"));
        assert!(paths[1].contains("type=album,playlist") && paths[1].contains("limit=20"));
        assert!(paths[2].contains("type=track") && paths[2].contains("limit=50"));
    }

    fn search_id(prefix: &str, n: usize) -> String { format!("{prefix}{n:021}") }
    fn search_images() -> Value { json!([{"height":640,"url":"https://i.scdn.co/image/ab67616d0000b273aaaaaaaaaaaaaaaaaaaaaaaa","width":640},{"height":300,"url":"https://i.scdn.co/image/ab67616d00001e02aaaaaaaaaaaaaaaaaaaaaaaa","width":300},{"height":64,"url":"https://i.scdn.co/image/ab67616d00004851aaaaaaaaaaaaaaaaaaaaaaaa","width":64}]) }
    /// `n` search songs starting at `from`, each with its album, artists and links like Spotify's reply.
    fn search_songs(from: usize, n: usize) -> Vec<Value> {
        (from..from + n).map(|i| json!({"id":search_id("T",i),"name":format!("Song {i}"),"duration_ms":215_000,"artists":[{"id":search_id("R",i),"name":"Night Signals","type":"artist","uri":format!("spotify:artist:{}",search_id("R",i)),"href":format!("https://api.spotify.com/v1/artists/{}",search_id("R",i)),"external_urls":{"spotify":format!("https://open.spotify.com/artist/{}",search_id("R",i))}}],"album":{"id":search_id("A",i),"name":format!("Album {i}"),"album_type":"album","images":search_images(),"release_date":"2026-01-01","total_tracks":12,"type":"album","uri":format!("spotify:album:{}",search_id("A",i))},"explicit":false,"is_playable":true,"popularity":50,"type":"track","uri":format!("spotify:track:{}",search_id("T",i)),"href":format!("https://api.spotify.com/v1/tracks/{}",search_id("T",i)),"external_urls":{"spotify":format!("https://open.spotify.com/track/{}",search_id("T",i))}})).collect()
    }
    fn search_albums(from: usize, n: usize) -> Vec<Value> { (from..from + n).map(|i| json!({"id":search_id("A",i),"name":format!("Album {i}"),"images":search_images(),"total_tracks":10,"artists":[{"name":"Night Signals"}]})).collect() }
    fn search_playlists(from: usize, n: usize) -> Vec<Value> { (from..from + n).map(|i| json!({"id":search_id("P",i),"name":format!("Playlist {i}"),"images":search_images(),"owner":{"id":"other"},"tracks":{"total":30}})).collect() }
    fn shelves_reply(albums: usize, playlists: usize, from: usize) -> Result<HttpReply,()> { hr(200,&json!({"albums":{"items":search_albums(from,albums)},"playlists":{"items":search_playlists(from,playlists)}}).to_string()) }
    fn songs_reply(n: usize, from: usize) -> Result<HttpReply,()> { hr(200,&json!({"tracks":{"items":search_songs(from,n)}}).to_string()) }
    fn run_search(apis: Vec<Result<HttpReply,()>>) -> (Result<Search,String>, FakeHttp) {
        reset_state();
        *token().lock().unwrap()=Some(Token{access:"ok".into(),expires:Instant::now()+Duration::from_secs(3600)});
        let http=FakeHttp::new(vec![],apis);
        let creds=FakeCreds::new(Some("old"));
        let out=search_with(&cfg(),"two words",&Profile{id:"me".into(),display_name:None},&http,&creds);
        (out,http)
    }

    #[test]
    fn search_keeps_kinds_apart_in_two_reads_and_a_50_song_reply_fits_the_body_limit() {
        let _test_guard = TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let songs=songs_reply(50,0);
        assert!((songs.as_ref().unwrap().body.len() as u64) < TRACK_BODY);
        let (out,http)=run_search(vec![shelves_reply(20,20,0),songs]);
        let found=out.unwrap();
        assert_eq!((found.albums.len(),found.playlists.len(),found.tracks.len()),(20,20,50));
        assert!(found.albums.iter().all(|i| i.kind=="album" && i.id.starts_with('A')));
        assert!(found.playlists.iter().all(|i| i.kind=="playlist" && i.id.starts_with('P')));
        assert!(found.tracks.iter().all(|i| i.kind=="track" && i.id.starts_with('T') && i.duration_ms==Some(215_000)));
        let paths=http.paths();
        assert_eq!(paths.len(),2);
        assert!(paths[0].starts_with("/search?type=album,playlist&limit=20&q="));
        assert!(paths[1].starts_with("/search?type=track&limit=50&q="));
        assert_eq!(http.limits(),vec![TRACK_BODY,TRACK_BODY]);
    }

    #[test]
    fn search_falls_back_to_pages_of_ten_when_the_limit_is_refused() {
        let _test_guard = TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let mut apis=vec![hr(400,LIMIT_BODY),shelves_reply(10,10,0),shelves_reply(10,10,10)];
        for page in 0..5 { apis.push(songs_reply(10,page*10)); }
        let (out,http)=run_search(apis);
        let found=out.unwrap();
        assert_eq!((found.albums.len(),found.playlists.len(),found.tracks.len()),(20,20,50));
        assert_eq!(found.tracks[49].id,search_id("T",49));
        let paths=http.paths();
        // The shelves refusal sets the paged flag, so the songs half starts with pages of ten.
        assert_eq!(paths.len(),8);
        let want=["type=album,playlist&limit=20&q=","type=album,playlist&limit=10&q=","type=album,playlist&limit=10&offset=10&q=","type=track&limit=10&q=","type=track&limit=10&offset=10&q=","type=track&limit=10&offset=20&q=","type=track&limit=10&offset=30&q=","type=track&limit=10&offset=40&q="];
        for (path,part) in paths.iter().zip(want) { assert!(path.starts_with(&format!("/search?{part}")),"{path} {part}"); }
    }

    const LIMIT_BODY: &str = r#"{"error":{"status":400,"message":"Invalid limit"}}"#;

    #[test]
    fn a_400_that_is_not_about_the_limit_surfaces_without_a_retry() {
        let _test_guard = TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        for body in ["", r#"{"error":{"status":400,"message":"Invalid market"}}"#, "not json"] {
            let (out,http)=run_search(vec![hr(400,body)]);
            assert_eq!(out.unwrap_err(),"status-400");
            assert_eq!(http.paths().len(),1);
        }
        let (out,http)=run_search(vec![hr(400,r#"{"error":{"status":400,"message":"INVALID LIMIT"}}"#),hr(400,LIMIT_BODY)]);
        assert_eq!(out.unwrap_err(),"status-400");
        assert_eq!(http.paths().len(),2);
        reset_state();
    }

    #[test]
    fn after_a_limit_refusal_later_searches_start_with_pages_of_ten() {
        let _test_guard = TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let mut apis=vec![hr(400,LIMIT_BODY),shelves_reply(10,10,0),shelves_reply(10,10,10)];
        for page in 0..5 { apis.push(songs_reply(10,page*10)); }
        let (out,_)=run_search(apis);
        out.unwrap();
        assert!(SEARCH_PAGED.load(Ordering::SeqCst));
        let mut apis=vec![shelves_reply(10,10,0),shelves_reply(10,10,10)];
        for page in 0..5 { apis.push(songs_reply(10,page*10)); }
        *token().lock().unwrap()=Some(Token{access:"ok".into(),expires:Instant::now()+Duration::from_secs(3600)});
        let http=FakeHttp::new(vec![],apis);
        let creds=FakeCreds::new(Some("old"));
        let found=search_with(&cfg(),"two words",&Profile{id:"me".into(),display_name:None},&http,&creds).unwrap();
        assert_eq!((found.albums.len(),found.playlists.len(),found.tracks.len()),(20,20,50));
        let paths=http.paths();
        assert_eq!(paths.len(),7);
        assert!(paths.iter().all(|p| p.contains("limit=10")),"{paths:?}");
        reset_state();
        assert!(!SEARCH_PAGED.load(Ordering::SeqCst));
    }

    #[test]
    fn one_failing_half_fails_the_whole_search_and_a_429_arms_the_backoff() {
        let _test_guard = TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let (out,http)=run_search(vec![hr(503,"")]);
        assert_eq!(out.unwrap_err(),"server-503");
        assert_eq!(http.counts().1,1);
        let (out,http)=run_search(vec![shelves_reply(20,20,0),hr(503,"")]);
        assert_eq!(out.unwrap_err(),"server-503");
        assert_eq!(http.counts().1,2);
        let (out,_)=run_search(vec![shelves_reply(20,20,0),hr(429,"")]);
        assert_eq!(out.unwrap_err(),BUSY);
        assert_eq!(check_backoff(),Err(BUSY.to_string()));
        reset_state();
    }

    /// A saved-albums page in the shape Spotify's reference gives for `/me/albums` (each saved album
    /// carries its songs page), serialized compact so its size does not depend on whitespace.
    fn saved_albums_body(albums: usize, songs: usize) -> String {
        let artist = |n: usize| json!({"external_urls":{"spotify":format!("https://open.spotify.com/artist/{:022}", n)},"href":format!("https://api.spotify.com/v1/artists/{:022}", n),"id":format!("{:022}", n),"name":"Night Signals","type":"artist","uri":format!("spotify:artist:{:022}", n)});
        let items: Vec<Value> = (0..albums).map(|a| {
            let id = format!("{:022}", a);
            let tracks: Vec<Value> = (0..songs).map(|t| json!({"artists":[artist(a)],"disc_number":1,"duration_ms":215_000,"explicit":false,"external_urls":{"spotify":format!("https://open.spotify.com/track/{:011}{:011}", a, t)},"href":format!("https://api.spotify.com/v1/tracks/{:011}{:011}", a, t),"id":format!("{:011}{:011}", a, t),"is_local":false,"is_playable":true,"name":format!("Song {t}"),"preview_url":null,"track_number":t + 1,"type":"track","uri":format!("spotify:track:{:011}{:011}", a, t)})).collect();
            json!({"added_at":"2026-01-02T03:04:05Z","album":{"album_type":"album","artists":[artist(a)],"copyrights":[{"text":"2026 Night Signals","type":"C"},{"text":"2026 Night Signals","type":"P"}],"external_ids":{"upc":"000000000000"},"external_urls":{"spotify":format!("https://open.spotify.com/album/{id}")},"genres":[],"href":format!("https://api.spotify.com/v1/albums/{id}"),"id":id,"images":[{"height":640,"url":"https://i.scdn.co/image/ab67616d0000b273aaaaaaaaaaaaaaaaaaaaaaaa","width":640},{"height":300,"url":"https://i.scdn.co/image/ab67616d00001e02aaaaaaaaaaaaaaaaaaaaaaaa","width":300},{"height":64,"url":"https://i.scdn.co/image/ab67616d00004851aaaaaaaaaaaaaaaaaaaaaaaa","width":64}],"name":format!("Album {a}"),"release_date":"2026-01-01","release_date_precision":"day","total_tracks":songs,"tracks":{"href":format!("https://api.spotify.com/v1/albums/{id}/tracks?offset=0&limit=50"),"items":tracks,"limit":50,"next":null,"offset":0,"previous":null,"total":songs},"type":"album","uri":format!("spotify:album:{id}")}})
        }).collect();
        serde_json::to_string(&json!({"href":"https://api.spotify.com/v1/me/albums?offset=0&limit=50","items":items,"limit":50,"next":"https://api.spotify.com/v1/me/albums?offset=50&limit=50","offset":0,"previous":null,"total":120})).unwrap()
    }

    #[test]
    fn a_full_saved_albums_page_reads_past_the_song_page_cap() {
        let _test_guard = TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        reset_state();
        *token().lock().unwrap()=Some(Token{access:"ok".into(),expires:Instant::now()+Duration::from_secs(3600)});
        let creds=FakeCreds::new(Some("old"));
        // A full page of 50 saved albums with 20 songs each. Compact byte count, hand-traced (the body
        // has no escapes or non-ASCII, so serde_json writes the same bytes as a compact JSON writer):
        // 731,830 bytes, over TRACK_BODY (524,288) and far under ALBUMS_BODY (8,388,608).
        let typical=saved_albums_body(50,20);
        assert!(typical.len() as u64 > TRACK_BODY && (typical.len() as u64) < ALBUMS_BODY, "{}", typical.len());
        assert!(typical.len() as u64 > TRACK_BODY, "{}", typical.len());
        let old=FakeHttp::new(vec![],vec![hr(200,&typical)]);
        assert_eq!(get_json_with_limit(&cfg(),"/me/albums?limit=50&offset=0",TRACK_BODY,&old,&creds),Err("down".into()));
        let http=FakeHttp::new(vec![],vec![hr(200,&typical)]);
        let got=albums_with(&cfg(),Some(1),&http,&creds).unwrap();
        assert_eq!(got.len(),50);
        assert_eq!((got[0].name.as_str(),got[0].kind.as_str(),got[0].count,got[0].subtitle.as_deref()),("Album 0","album",Some(20),Some("Night Signals")));
        assert_eq!(http.paths(),vec!["/me/albums?limit=50&offset=50".to_string()]);
        assert_eq!(http.limits(),vec![ALBUMS_BODY]);
        // A page of 50 albums with 50 songs each is 1,732,330 bytes compact: about a fifth of the 8 MB
        // limit, so a longer real body (longer names, more images) still fits. The 8 MB read plus the
        // Value parse is bounded memory, and it runs only on the Albums tab.
        let largest=saved_albums_body(50,50);
        assert!((largest.len() as u64) < ALBUMS_BODY, "{}", largest.len());
        let http=FakeHttp::new(vec![],vec![hr(200,&largest)]);
        assert_eq!(albums_with(&cfg(),None,&http,&creds).unwrap().len(),50);
    }

    #[test]
    fn playback_reads_repeat_as_off_context_or_track_only() {
        let rep = |v: Value| shape_playback(&v, None).repeat_state;
        assert_eq!(rep(json!({"is_playing":true,"repeat_state":"context"})), "context");
        assert_eq!(rep(json!({"is_playing":true,"repeat_state":"track"})), "track");
        assert_eq!(rep(json!({"is_playing":true,"repeat_state":"off"})), "off");
        for odd in [json!("Track"), json!("all"), json!(""), json!(1), json!(true), Value::Null] { assert_eq!(rep(json!({"is_playing":true,"repeat_state":odd})), "off"); }
        assert_eq!(rep(json!({"is_playing":true})), "off");
        assert_eq!(serde_json::to_value(shape_playback(&json!({"repeat_state":"track"}), None)).unwrap()["repeatState"], json!("track"));
    }

    #[test]
    fn repeat_takes_only_off_context_or_track_and_sends_it_to_this_pc() {
        let _test_guard = TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        for good in ["off", "context", "track"] { assert_eq!(repeat_arg(good), Ok(good)); }
        for bad in ["", "Off", "TRACK", "all", "one", "context ", "track&device_id=x", "off\n"] { assert_eq!(repeat_arg(bad), Err("bad repeat".into())); }
        for state in ["off", "context", "track"] {
            reset_state();
            *token().lock().unwrap()=Some(Token{access:"ok".into(),expires:Instant::now()+Duration::from_secs(3600)});
            let devices=format!(r#"{{"devices":[{{"id":"{DEVICE}","name":"Desk","type":"Computer","is_active":true}}]}}"#);
            let http=FakeHttp::new(vec![],vec![hr(200,&devices),hr(204,"")]);
            assert_eq!(repeat_with(&cfg(),state,&http,&FakeCreds::new(Some("old")),None),Ok(()));
            assert_eq!(http.paths(),vec!["/me/player/devices".to_string(),format!("/me/player/repeat?state={state}&device_id={DEVICE}")]);
        }
        // A bad state is refused before anything is sent.
        reset_state();
        let http=FakeHttp::new(vec![],vec![]);
        assert_eq!(repeat_with(&cfg(),"all",&http,&FakeCreds::new(Some("old")),None),Err("bad repeat".into()));
        assert_eq!(http.counts(),(0,0));
        // No device to act on.
        reset_state();
        *token().lock().unwrap()=Some(Token{access:"ok".into(),expires:Instant::now()+Duration::from_secs(3600)});
        let none=FakeHttp::new(vec![],vec![hr(200,r#"{"devices":[]}"#)]);
        assert_eq!(repeat_with(&cfg(),"track",&none,&FakeCreds::new(Some("old")),None),Err(NO_DEVICE.into()));
    }

    #[test]
    fn shuffled_play_sets_shuffle_before_play_and_ignores_only_shuffle_failure() {
        let _test_guard = TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        reset_state();
        *token().lock().unwrap()=Some(Token{access:"ok".into(),expires:Instant::now()+Duration::from_secs(3600)});
        let http=FakeHttp::new(vec![],vec![hr(500,""),hr(204,"")]);
        let request=PlayRequest{kind:"playlist".into(),id:ID.into(),device_id:None,context:None,offset_id:None,shuffle:true};
        let device="desktop";
        let shuffle=format!("/me/player/shuffle?state=true&device_id={device}");
        let play=format!("/me/player/play?device_id={device}");
        let result = play_on_device_with(&cfg(), &request, device, &http, &FakeCreds::new(Some("old")));
        assert_eq!(result,Ok(()));
        assert_eq!(http.paths(),vec![shuffle,play]);
    }

    #[test]
    fn seam_pins_refresh_throttle_retry_write_and_cancel_behaviour() {
        let _test_guard = TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        reset_state();
        let creds=FakeCreds::new(Some("old")); let refused=FakeHttp::new(vec![hr(400,r#"{"error":"invalid_grant"}"#)],vec![]);
        assert_eq!(access_with(&cfg(),true,&refused,&creds),Err(SIGN_AGAIN.into())); assert_eq!(creds.value(),None); assert!(token().lock().unwrap().is_none());

        reset_state(); let creds=FakeCreds::new(Some("old")); let down=FakeHttp::new(vec![Err(())],vec![]);
        assert_eq!(access_with(&cfg(),true,&down,&creds),Err("down".into())); assert_eq!(creds.value().as_deref(),Some("old"));

        reset_state(); let creds=FakeCreds::new(Some("old")); let rotate=FakeHttp::new(vec![token_ok(Some("new"))],vec![]);
        assert_eq!(access_with(&cfg(),true,&rotate,&creds).unwrap(),"access"); assert_eq!(creds.value().as_deref(),Some("new"));

        reset_state(); let creds=FakeCreds::new(Some("old")); let throttle=FakeHttp::new(vec![Ok(HttpReply{status:429,retry_after:Some(90),body:vec![]}),token_ok(None)],vec![]);
        assert_eq!(access_with(&cfg(),true,&throttle,&creds),Err(BUSY.into())); assert_eq!(throttle.counts().0,1); assert!(not_before().lock().unwrap().unwrap()>Instant::now());
        assert_eq!(access_with(&cfg(),true,&throttle,&creds),Err(BUSY.into())); assert_eq!(throttle.counts().0,1); *not_before().lock().unwrap()=Some(Instant::now()-Duration::from_secs(1)); assert!(access_with(&cfg(),true,&throttle,&creds).is_ok());

        reset_state(); let creds=FakeCreds::new(Some("old")); *token().lock().unwrap()=Some(Token{access:"ok".into(),expires:Instant::now()+Duration::from_secs(3600)}); let api_throttle=FakeHttp::new(vec![],vec![Ok(HttpReply{status:429,retry_after:Some(70),body:vec![]}),hr(200,"{}")]);
        assert_eq!(get_json_with(&cfg(),"/x",&api_throttle,&creds),Err(BUSY.into())); assert_eq!(api_throttle.counts().1,1); assert_eq!(get_json_with(&cfg(),"/x",&api_throttle,&creds),Err(BUSY.into())); assert_eq!(api_throttle.counts().1,1); *not_before().lock().unwrap()=Some(Instant::now()-Duration::from_secs(1)); assert!(get_json_with(&cfg(),"/x",&api_throttle,&creds).is_ok());

        reset_state(); let creds=FakeCreds::new(Some("old")); *token().lock().unwrap()=Some(Token{access:"stale".into(),expires:Instant::now()+Duration::from_secs(3600)}); let read=FakeHttp::new(vec![token_ok(None)],vec![hr(401,""),hr(200,"{}")]);
        assert!(get_json_with(&cfg(),"/x",&read,&creds).is_ok()); assert_eq!(read.counts(),(1,2));
        reset_state(); let creds=FakeCreds::new(Some("old")); *token().lock().unwrap()=Some(Token{access:"stale".into(),expires:Instant::now()+Duration::from_secs(3600)}); let twice=FakeHttp::new(vec![token_ok(None)],vec![hr(401,""),hr(401,"")]);
        assert_eq!(get_json_with(&cfg(),"/x",&twice,&creds),Err(SIGN_AGAIN.into())); assert_eq!(twice.counts(),(1,2));

        reset_state(); let creds=FakeCreds::new(Some("old")); *token().lock().unwrap()=Some(Token{access:"stale".into(),expires:Instant::now()+Duration::from_secs(3600)}); let playback=FakeHttp::new(vec![token_ok(None)],vec![hr(401,""),hr(200,"{}")]); assert!(get_playback_with(&cfg(),&playback,&creds).is_ok()); assert_eq!(playback.counts(),(1,2));
        reset_state(); let creds=FakeCreds::new(Some("old")); *token().lock().unwrap()=Some(Token{access:"stale".into(),expires:Instant::now()+Duration::from_secs(3600)}); let playback_twice=FakeHttp::new(vec![token_ok(None)],vec![hr(401,""),hr(401,"")]); assert_eq!(get_playback_with(&cfg(),&playback_twice,&creds),Err(SIGN_AGAIN.into())); assert_eq!(playback_twice.counts(),(1,2));
        reset_state(); let creds=FakeCreds::new(Some("old")); *token().lock().unwrap()=Some(Token{access:"ok".into(),expires:Instant::now()+Duration::from_secs(3600)}); let playback_busy=FakeHttp::new(vec![],vec![Ok(HttpReply{status:429,retry_after:Some(90),body:vec![]})]); assert_eq!(get_playback_with(&cfg(),&playback_busy,&creds),Err(BUSY.into())); assert_eq!(playback_busy.counts().1,1); assert!(not_before().lock().unwrap().unwrap()>Instant::now());

        reset_state(); let creds=FakeCreds::new(Some("old")); *token().lock().unwrap()=Some(Token{access:"stale".into(),expires:Instant::now()+Duration::from_secs(3600)}); let write=FakeHttp::new(vec![token_ok(None)],vec![hr(401,""),hr(204,"")]);
        assert_eq!(put_with(&cfg(),"/x",None,&write,&creds),Ok(())); assert_eq!(write.counts(),(1,2));
        reset_state(); let creds=FakeCreds::new(Some("old")); *token().lock().unwrap()=Some(Token{access:"stale".into(),expires:Instant::now()+Duration::from_secs(3600)}); let write_twice=FakeHttp::new(vec![token_ok(None)],vec![hr(401,""),hr(401,"")]);
        assert_eq!(put_with(&cfg(),"/x",None,&write_twice,&creds),Err(SIGN_AGAIN.into())); assert_eq!(write_twice.counts(),(1,2));
        for status in [404u16] { reset_state(); let creds=FakeCreds::new(Some("old")); *token().lock().unwrap()=Some(Token{access:"ok".into(),expires:Instant::now()+Duration::from_secs(3600)}); let http=FakeHttp::new(vec![],vec![hr(status,"")]); assert_eq!(put_with(&cfg(),"/x",None,&http,&creds),Err(NO_DEVICE.into())); }

        reset_state(); assert!(begin_sign_in().is_ok()); assert_eq!(begin_sign_in(),Err(BUSY.into())); CANCEL_SIGN_IN.store(true,Ordering::SeqCst); let creds=FakeCreds::new(None); assert_eq!(save_sign_in(&creds,"new","access".into(),3600,None),Err("cancelled".into())); assert_eq!(creds.value(),None); SIGNING_IN.store(false,Ordering::SeqCst);

        reset_state(); let creds=Arc::new(FakeCreds::new(Some("old"))); let replaced=ReplacingRefusedHttp(creds.clone());
        assert_eq!(access_with(&cfg(),true,&replaced,&*creds),Err(SIGN_AGAIN.into())); assert_eq!(creds.value().as_deref(),Some("newer"));

        reset_state(); let creds=FakeCreds::new(Some("old")); *token().lock().unwrap()=Some(Token{access:"ok".into(),expires:Instant::now()+Duration::from_secs(3600)}); let no_devices=FakeHttp::new(vec![],vec![hr(200,r#"{"devices":[]}"#)]); assert_eq!(shuffle_with(&cfg(),true,&no_devices,&creds,None),Err(NO_DEVICE.into())); assert_eq!(no_devices.counts().1,1);
        reset_state(); let creds=FakeCreds::new(Some("old")); let other4xx=FakeHttp::new(vec![hr(403,r#"{"error":"forbidden"}"#)],vec![]); assert_eq!(access_with(&cfg(),true,&other4xx,&creds),Err("down".into())); assert_eq!(creds.value().as_deref(),Some("old"));
        reset_state(); let creds=FakeCreds::new(Some("old")); let refused401=FakeHttp::new(vec![hr(401,"")],vec![]); assert_eq!(access_with(&cfg(),true,&refused401,&creds),Err(SIGN_AGAIN.into())); assert_eq!(creds.value(),None);
        reset_state(); let creds=FakeCreds::new(Some("old")); let other400=FakeHttp::new(vec![hr(400,r#"{"error":"invalid_client"}"#)],vec![]); assert_eq!(access_with(&cfg(),true,&other400,&creds),Err("down".into())); assert_eq!(creds.value().as_deref(),Some("old"));
    }

    #[test]
    fn profile_is_cached_until_account_changes() {
        let _test_guard = TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner()); reset_state();
        *token().lock().unwrap()=Some(Token{access:"ok".into(),expires:Instant::now()+Duration::from_secs(3600)});
        let creds=FakeCreds::new(Some("old")); let http=FakeHttp::new(vec![],vec![hr(200,r#"{"id":"me","display_name":"Owner"}"#)]);
        let first=profile_with(&cfg(),&http,&creds).unwrap(); let second=profile_with(&cfg(),&http,&creds).unwrap();
        assert_eq!(first,second); assert_eq!(first.display_name.as_deref(),Some("Owner")); assert_eq!(http.counts().1,1);
        assert!(save_sign_in(&creds,"new","access".into(),3600,None).is_ok()); assert!(profile_cache().lock().unwrap().is_none());
        *profile_cache().lock().unwrap()=Some(first);
        sign_out_with(&creds); assert!(profile_cache().lock().unwrap().is_none());
    }

    struct ReplacingRefusedHttp(Arc<FakeCreds>);
    impl Http for ReplacingRefusedHttp {
        fn token(&self,_:&[(&str,&str)])->Result<HttpReply,()>{ assert!(self.0.save("newer")); hr(400,r#"{"error":"invalid_grant"}"#) }
        fn api(&self,_:&str,_:&str,_:&str,_:Option<&Value>,_:u64)->Result<HttpReply,()>{ Err(()) }
    }

    struct BlockingHttp { entered: (Mutex<bool>,Condvar), released: (Mutex<bool>,Condvar), calls: std::sync::atomic::AtomicUsize }
    impl BlockingHttp { fn new()->Self{Self{entered:(Mutex::new(false),Condvar::new()),released:(Mutex::new(false),Condvar::new()),calls:0.into()}} fn wait_entered(&self){let(v,cv)=(&self.entered.0,&self.entered.1);let mut g=v.lock().unwrap();while !*g{g=cv.wait(g).unwrap();}} fn release(&self){*self.released.0.lock().unwrap()=true;self.released.1.notify_all();} }
    impl Http for BlockingHttp { fn token(&self,_:&[(&str,&str)])->Result<HttpReply,()>{Err(())} fn api(&self,_:&str,_:&str,_:&str,_:Option<&Value>,_:u64)->Result<HttpReply,()>{self.calls.fetch_add(1,Ordering::SeqCst);*self.entered.0.lock().unwrap()=true;self.entered.1.notify_all();let mut g=self.released.0.lock().unwrap();while !*g{g=self.released.1.wait(g).unwrap();}hr(204,"")} }

    #[test]
    fn concurrent_play_and_transfer_writes_send_once() {
        let _test_guard = TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        for path in ["/me/player/play?device_id=x","/me/player"] {
            reset_state(); *token().lock().unwrap()=Some(Token{access:"ok".into(),expires:Instant::now()+Duration::from_secs(3600)}); let http=Arc::new(BlockingHttp::new()); let creds=Arc::new(FakeCreds::new(Some("old")));
            std::thread::scope(|scope| { let h=http.clone(); let c=creds.clone(); let first=scope.spawn(move||put_with(&cfg(),path,None,&*h,&*c)); http.wait_entered(); assert_eq!(put_with(&cfg(),path,None,&*http,&*creds),Err(BUSY.into())); assert_eq!(http.calls.load(Ordering::SeqCst),1); http.release(); assert_eq!(first.join().unwrap(),Ok(())); });
        }
    }

    struct BlockingRefreshHttp { entered: (Mutex<bool>,Condvar), released: (Mutex<bool>,Condvar) }
    impl BlockingRefreshHttp { fn new()->Self{Self{entered:(Mutex::new(false),Condvar::new()),released:(Mutex::new(false),Condvar::new())}} fn wait_entered(&self){let(v,cv)=(&self.entered.0,&self.entered.1);let mut g=v.lock().unwrap();while !*g{g=cv.wait(g).unwrap();}} fn release(&self){*self.released.0.lock().unwrap()=true;self.released.1.notify_all();} }
    impl Http for BlockingRefreshHttp {
        fn token(&self,_:&[(&str,&str)])->Result<HttpReply,()>{*self.entered.0.lock().unwrap()=true;self.entered.1.notify_all();let mut g=self.released.0.lock().unwrap();while !*g{g=self.released.1.wait(g).unwrap();}token_ok(Some("rotated"))}
        fn api(&self,_:&str,_:&str,_:&str,_:Option<&Value>,_:u64)->Result<HttpReply,()>{Err(())}
    }

    #[test]
    fn sign_out_waits_for_refresh_then_clears_store_and_cache() {
        let _test_guard = TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        reset_state();
        let http=Arc::new(BlockingRefreshHttp::new()); let creds=Arc::new(FakeCreds::new(Some("old")));
        std::thread::scope(|scope| {
            let h=http.clone(); let c=creds.clone(); let refreshing=scope.spawn(move||access_with(&cfg(),true,&*h,&*c));
            http.wait_entered();
            let (done_tx,done_rx)=std::sync::mpsc::channel(); let c=creds.clone(); let signing_out=scope.spawn(move||{sign_out_with(&*c);done_tx.send(()).unwrap();});
            assert_eq!(done_rx.recv_timeout(Duration::from_millis(50)),Err(std::sync::mpsc::RecvTimeoutError::Timeout)); http.release(); assert_eq!(refreshing.join().unwrap(),Ok("access".into())); signing_out.join().unwrap();
        });
        assert_eq!(creds.value(),None); assert!(token().lock().unwrap().is_none());
    }

    #[test]
    fn cancelling_sign_in_ends_callback_wait_promptly() {
        let _test_guard = TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        reset_state();
        let server=tiny_http::Server::http("127.0.0.1:0").unwrap(); let started=Instant::now();
        std::thread::scope(|scope| {
            let waiting=scope.spawn(||crate::wall2_oauth::wait_for_callback_cancelled(&server,CALLBACK,"state",Duration::from_secs(5),||CANCEL_SIGN_IN.load(Ordering::SeqCst)));
            std::thread::sleep(Duration::from_millis(25)); CANCEL_SIGN_IN.store(true,Ordering::SeqCst);
            assert_eq!(waiting.join().unwrap(),Err("cancelled"));
        });
        assert!(started.elapsed()<Duration::from_secs(1));
    }

    fn token_with_scope(refresh: Option<&str>, scope: Option<&str>) -> Result<HttpReply,()> {
        let mut body = json!({"access_token":"access","expires_in":3600});
        if let Some(r) = refresh { body["refresh_token"] = json!(r); }
        if let Some(sc) = scope { body["scope"] = json!(sc); }
        hr(200, &body.to_string())
    }
    fn signed_token() { *token().lock().unwrap()=Some(Token{access:"ok".into(),expires:Instant::now()+Duration::from_secs(3600)}); }
    const OLD_SCOPES: &str = "user-read-playback-state user-library-read";
    const NEW_SCOPES: &str = "user-read-playback-state user-library-read user-library-modify";

    #[test]
    fn the_sign_in_asks_for_the_library_permission_and_only_that_one_more() {
        let words: Vec<&str> = SCOPE.split_whitespace().collect();
        assert_eq!(words.iter().filter(|w| **w == LIBRARY_SCOPE).count(), 1);
        assert_eq!(LIBRARY_SCOPE, "user-library-modify");
        assert_eq!(words.last(), Some(&LIBRARY_SCOPE));
        // The seven permissions the wall already used, in order, then the one new one.
        assert_eq!(words[..7], ["user-read-playback-state","user-modify-playback-state","user-read-currently-playing","playlist-read-private","playlist-read-collaborative","user-library-read","user-read-recently-played"]);
        assert_eq!(words.len(), 8);
        let c = Config { client_id: "a".repeat(32), redirect_port: 8898 };
        assert!(authorize_url(&c, "challenge", "state").contains("user-library-modify"));
    }

    #[test]
    fn scope_bookkeeping_follows_the_exchange_the_refresh_and_a_refusal() {
        let _test_guard = TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        // Unknown until a token answer names the list.
        reset_state(); assert_eq!(can_save(), CanSave::Unknown);
        // A sign-in made before the permission existed: the refresh answer lists the old scopes, so saving is off.
        let creds=FakeCreds::new(Some("old")); let http=FakeHttp::new(vec![token_with_scope(None,Some(OLD_SCOPES))],vec![]);
        assert!(access_with(&cfg(),true,&http,&creds).is_ok()); assert_eq!(can_save(), CanSave::No);
        // A refresh answer without the field keeps the last known list.
        let http=FakeHttp::new(vec![token_with_scope(None,None)],vec![]); assert!(access_with(&cfg(),true,&http,&creds).is_ok()); assert_eq!(can_save(), CanSave::No);
        assert_eq!(scopes().lock().unwrap().as_deref(), Some(OLD_SCOPES));
        // A fresh sign-in whose exchange lists the new scope turns saving on at once, with no restart.
        assert!(save_sign_in(&creds,"new","access".into(),3600,Some(NEW_SCOPES.into())).is_ok()); assert_eq!(can_save(), CanSave::Yes);
        // A later refresh without the field keeps it on; one with a shorter list turns it off.
        let http=FakeHttp::new(vec![token_with_scope(None,None)],vec![]); assert!(access_with(&cfg(),true,&http,&creds).is_ok()); assert_eq!(can_save(), CanSave::Yes);
        let http=FakeHttp::new(vec![token_with_scope(None,Some(OLD_SCOPES))],vec![]); assert!(access_with(&cfg(),true,&http,&creds).is_ok()); assert_eq!(can_save(), CanSave::No);
        // The word must match whole: a longer permission name does not count.
        assert!(!has_scope(Some("user-library-modify-extra"), LIBRARY_SCOPE)); assert!(has_scope(Some("a  user-library-modify\tb"), LIBRARY_SCOPE)); assert!(!has_scope(None, LIBRARY_SCOPE));
        // An exchange that names no list leaves it unknown; signing out forgets it.
        assert!(save_sign_in(&creds,"new","access".into(),3600,Some(NEW_SCOPES.into())).is_ok()); assert!(save_sign_in(&creds,"new","access".into(),3600,None).is_ok()); assert_eq!(can_save(), CanSave::Unknown);
        assert!(save_sign_in(&creds,"new","access".into(),3600,Some(NEW_SCOPES.into())).is_ok()); sign_out_with(&creds); assert_eq!(can_save(), CanSave::Unknown); assert_eq!(*scopes().lock().unwrap(), None);
        assert_eq!(scope_field(&json!({"scope":"x".repeat(2049)})), None); assert_eq!(scope_field(&json!({"scope":"a b"})).as_deref(), Some("a b"));
    }

    #[test]
    fn track_ids_for_the_heart_are_exactly_22_letters_and_digits() {
        assert!(valid_id(ID)); assert!(valid_id("abcdefghijklmnopqrstuv")); assert!(valid_id("ABCDEFGHIJKLMNOPQRSTUV"));
        for bad in ["", "short", "0123456789ABCDEFGHIJK", "0123456789ABCDEFGHIJKLM", "0123456789ABCDEFGHIJK-", "0123456789ABCDEFGHIJK/", "0123456789ABCDEFGHIJK?", "spotify:track:0123456789ABCDEFGHIJKL", "https://open.spotify.com/track/0123456789ABCDEFGHIJKL", "0123456789ABCDEFGHIJK,L", "0123456789ABCDEFGHIJK L", "0123456789ABCDEFGHIJK\n", "0123456789ABCDEFGHIJK\u{e9}"] { assert!(!valid_id(bad), "{bad:?}"); }
        // Nothing reaches the network for a bad id.
        let _test_guard = TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner()); reset_state(); signed_token(); let creds=FakeCreds::new(Some("old")); let http=FakeHttp::new(vec![],vec![hr(200,"[true]")]);
        assert_eq!(saved_with(&cfg(),"short",&http,&creds), Err("invalid id".into())); assert_eq!(save_with(&cfg(),"a/../b",true,&http,&creds), Err("invalid id".into())); assert_eq!(http.counts(), (0,0));
    }

    #[test]
    fn the_library_calls_use_the_2026_paths_with_one_track_uri_each() {
        assert_eq!(saved_path(ID), format!("/me/library/contains?uris=spotify%3Atrack%3A{ID}"));
        assert_eq!(library_path(ID), format!("/me/library?uris=spotify%3Atrack%3A{ID}"));
        let _test_guard = TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner()); reset_state(); signed_token(); let creds=FakeCreds::new(Some("old"));
        let http=FakeHttp::new(vec![],vec![hr(200,"[true]"),hr(200,""),hr(200,"")]);
        assert_eq!(saved_with(&cfg(),ID,&http,&creds), Ok(true)); assert_eq!(save_with(&cfg(),ID,true,&http,&creds), Ok(())); assert_eq!(save_with(&cfg(),ID,false,&http,&creds), Ok(()));
        assert_eq!(http.methods(), vec!["GET","PUT","DELETE"]);
        assert_eq!(http.paths(), vec![saved_path(ID), library_path(ID), library_path(ID)]);
    }

    #[test]
    fn a_saved_read_answers_true_false_or_a_fixed_word() {
        let _test_guard = TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner()); let creds=FakeCreds::new(Some("old"));
        let ask = |status: u16, body: &str| { reset_state(); signed_token(); saved_with(&cfg(),ID,&FakeHttp::new(vec![],vec![hr(status,body)]),&creds) };
        assert_eq!(ask(200,"[true]"), Ok(true)); assert_eq!(ask(200,"[false]"), Ok(false));
        for bad in ["[]", "[true,false]", "[1]", "{}", "null", "nope", "[\"true\"]"] { assert_eq!(ask(200,bad), Err("down".into()), "{bad}"); }
        assert_eq!(ask(204,""), Err("down".into()));
        assert_eq!(ask(403,""), Err("refused-other".into())); assert_eq!(ask(404,""), Err(GONE.into())); assert_eq!(ask(429,""), Err(BUSY.into())); assert_eq!(ask(503,""), Err("server-503".into()));
        reset_state(); signed_token(); assert_eq!(saved_with(&cfg(),ID,&FakeHttp::new(vec![],vec![Err(())]),&creds), Err(NO_CONNECTION.into()));
    }

    #[test]
    fn a_save_or_remove_answers_in_fixed_words() {
        let _test_guard = TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner()); let creds=FakeCreds::new(Some("old"));
        let run = |on: bool, status: u16| { reset_state(); *scopes().lock().unwrap()=Some(NEW_SCOPES.into()); signed_token(); save_with(&cfg(),ID,on,&FakeHttp::new(vec![],vec![hr(status,"")]),&creds) };
        for on in [true,false] {
            assert_eq!(run(on,200), Ok(())); assert_eq!(can_save(), CanSave::Yes);
            assert_eq!(run(on,404), Err(GONE.into())); assert_eq!(run(on,400), Err("status-400".into())); assert_eq!(run(on,503), Err("server-503".into())); assert_eq!(can_save(), CanSave::Yes);
            assert_eq!(run(on,429), Err(BUSY.into())); assert!(not_before().lock().unwrap().is_some());
            // An empty 403 with a known grant is some other refusal: its own fixed word, and the list is kept.
            assert_eq!(run(on,403), Err("refused".into())); assert_eq!(can_save(), CanSave::Yes);
        }
        reset_state(); signed_token(); assert_eq!(save_with(&cfg(),ID,true,&FakeHttp::new(vec![],vec![Err(())]),&creds), Err(NO_CONNECTION.into()));
        reset_state(); *scopes().lock().unwrap()=Some(NEW_SCOPES.into()); note_scope_missing(); assert_eq!(scopes().lock().unwrap().as_deref(), Some(OLD_SCOPES));
        // The word the card reads maps to its "sign in" problem; the other one does not.
        assert!(NEEDS_SIGN_IN.contains("sign in")); assert!(!"refused".contains("sign in"));
    }

    const INSUFFICIENT: &str = r#"{"error":{"status":403,"message":"Insufficient client scope"}}"#;
    #[test]
    fn only_spotifys_own_wording_for_a_403_means_the_permission_is_missing() {
        let _test_guard = TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner()); let creds=FakeCreds::new(Some("old"));
        let run = |known: Option<&str>, body: &str| { reset_state(); *scopes().lock().unwrap()=known.map(str::to_string); signed_token(); save_with(&cfg(),ID,true,&FakeHttp::new(vec![],vec![hr(403,body)]),&creds) };
        // A known grant: the insufficient-scope body flips it; an empty body, other JSON, text that is not JSON do not.
        assert_eq!(run(Some(NEW_SCOPES),INSUFFICIENT), Err(NEEDS_SIGN_IN.into())); assert_eq!(can_save(), CanSave::No);
        assert_eq!(scopes().lock().unwrap().as_deref(), Some(OLD_SCOPES));
        for body in ["", r#"{"error":{"status":403,"message":"Spotify is unavailable in this country"}}"#, "Insufficient client scope", "<html>Insufficient client scope</html>", r#"{"error":"Insufficient client scope"}"#, r#"{"message":"Insufficient client scope"}"#, r#"{"error":{"message":7}}"#, "null"] {
            assert_eq!(run(Some(NEW_SCOPES),body), Err("refused".into()), "{body}"); assert_eq!(can_save(), CanSave::Yes, "{body}"); assert_eq!(scopes().lock().unwrap().as_deref(), Some(NEW_SCOPES));
        }
        // The case of the wording does not matter, and spaces around it do not either.
        for body in [r#"{"error":{"message":"insufficient client scope"}}"#, r#"{"error":{"message":"INSUFFICIENT CLIENT SCOPE "}}"#] { assert_eq!(run(Some(NEW_SCOPES),body), Err(NEEDS_SIGN_IN.into()), "{body}"); }
        // An unknown list: the wording flips it to known and lacking; anything else leaves it unknown.
        assert_eq!(run(None,INSUFFICIENT), Err(NEEDS_SIGN_IN.into())); assert_eq!(can_save(), CanSave::No);
        for body in ["", "nope", r#"{"error":{"message":"Forbidden"}}"#] { assert_eq!(run(None,body), Err("refused".into()), "{body}"); assert_eq!(can_save(), CanSave::Unknown, "{body}"); assert_eq!(*scopes().lock().unwrap(), None); }
        // A list that is known and lacks the permission: any 403 asks for the sign-in.
        assert_eq!(run(Some(OLD_SCOPES),""), Err(NEEDS_SIGN_IN.into())); assert_eq!(can_save(), CanSave::No);
        // An oversized body is not trusted, even if it holds the wording.
        let pad = "x".repeat(5000); let big = format!(r#"{{"error":{{"message":"Insufficient client scope","pad":"{pad}"}}}}"#);
        assert!(big.len() > 4096); assert_eq!(run(Some(NEW_SCOPES),&big), Err("refused".into())); assert_eq!(can_save(), CanSave::Yes);
        assert!(insufficient_scope(INSUFFICIENT.as_bytes())); assert!(!insufficient_scope(big.as_bytes())); assert!(!insufficient_scope(&[0xff, 0xfe]));
        // Exactly 4096 bytes is still read; one more is not.
        let head = r#"{"error":{"message":"Insufficient client scope"},"pad":""#; let exact = format!("{head}{}\"}}", "x".repeat(4096 - head.len() - 2)); let over = format!("{head}{}\"}}", "x".repeat(4096 - head.len() - 1));
        assert_eq!((exact.len(), over.len()), (4096, 4097)); assert!(insufficient_scope(exact.as_bytes())); assert!(!insufficient_scope(over.as_bytes()));
        assert_eq!(FORBIDDEN_BODY, 4096);
    }

    #[test]
    fn the_status_is_yes_no_or_unknown_and_only_yes_and_no_are_named() {
        let _test_guard = TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        reset_state(); assert_eq!(can_save(), CanSave::Unknown);
        *scopes().lock().unwrap()=Some(NEW_SCOPES.into()); assert_eq!(can_save(), CanSave::Yes);
        *scopes().lock().unwrap()=Some(OLD_SCOPES.into()); assert_eq!(can_save(), CanSave::No);
        *scopes().lock().unwrap()=Some(String::new()); assert_eq!(can_save(), CanSave::No);
        assert_eq!(serde_json::to_value(CanSave::Yes).unwrap(), json!("yes")); assert_eq!(serde_json::to_value(CanSave::No).unwrap(), json!("no")); assert_eq!(serde_json::to_value(CanSave::Unknown).unwrap(), json!("unknown"));
        let st = serde_json::to_value(Status { setup: true, signed_in: true, reason: None, can_save: CanSave::Unknown }).unwrap(); assert_eq!(st["canSave"], json!("unknown"));
        // A refresh that never names the list leaves it unknown for good.
        reset_state(); let creds=FakeCreds::new(Some("old")); for _ in 0..2 { let http=FakeHttp::new(vec![token_with_scope(None,None)],vec![]); assert!(access_with(&cfg(),true,&http,&creds).is_ok()); assert_eq!(can_save(), CanSave::Unknown); }
    }

    #[test]
    fn a_401_on_a_save_refreshes_the_token_and_tries_once_more() {
        let _test_guard = TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner()); let creds=FakeCreds::new(Some("old"));
        let setup = || { reset_state(); *token().lock().unwrap()=Some(Token{access:"stale".into(),expires:Instant::now()+Duration::from_secs(3600)}); };
        for on in [true,false] {
            setup(); let http=FakeHttp::new(vec![token_ok(None)],vec![hr(401,""),hr(200,"")]);
            assert_eq!(save_with(&cfg(),ID,on,&http,&creds), Ok(())); assert_eq!(http.counts(),(1,2)); assert_eq!(http.paths(),vec![library_path(ID),library_path(ID)]); assert_eq!(http.methods(), vec![if on {"PUT"} else {"DELETE"}; 2]);
        }
        setup(); let twice=FakeHttp::new(vec![token_ok(None)],vec![hr(401,""),hr(401,"")]); assert_eq!(save_with(&cfg(),ID,true,&twice,&creds), Err(SIGN_AGAIN.into())); assert_eq!(twice.counts(),(1,2));
        // The retry meets a refusal: its own answer. The refresh fails: the refresh's answer, with one call sent.
        setup(); let then403=FakeHttp::new(vec![token_ok(None)],vec![hr(401,""),hr(403,"")]); *scopes().lock().unwrap()=Some(NEW_SCOPES.into()); assert_eq!(save_with(&cfg(),ID,true,&then403,&creds), Err("refused".into()));
        setup(); let down=FakeHttp::new(vec![Err(())],vec![hr(401,"")]); assert_eq!(save_with(&cfg(),ID,true,&down,&creds), Err("down".into())); assert_eq!(down.counts(),(1,1));
    }

    #[test]
    fn the_two_commands_check_the_window_first() {
        assert_eq!(crate::wall2_meet::require_wall2("main"), Err("forbidden".to_string())); assert!(crate::wall2_meet::require_wall2(crate::WALL2_LABEL).is_ok());
        let src = include_str!("wall2_spotify.rs");
        for name in ["pub async fn wall2_spotify_saved(", "pub async fn wall2_spotify_save("] {
            let at = src.find(name).expect("command"); let body = &src[at..]; let open = body.find('{').expect("body"); let first = body[open + 1..].trim_start();
            assert!(first.starts_with("require(&window)?;"), "{name}"); assert!(body[..body.find("\n").unwrap()].contains("spawn_blocking"), "{name}");
        }
    }
}
