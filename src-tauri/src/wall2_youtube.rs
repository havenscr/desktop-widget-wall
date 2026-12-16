//! YouTube sign-in for Wall 2 (the read-only scope). Google's client id and secret and the
//! refresh token live in Windows Credential Manager, the access token in memory only, and
//! nothing but a fixed status word ever reaches the web view. The library and playback arrive
//! in later changes; this module only signs in, signs out and keeps the setup.
//!
//! Everything before the `commands` marker is plain Rust over the `Http` and `Creds` traits,
//! so every path runs with fakes. The marker splits off the thin Tauri layer.

use crate::wall2_meet::store::{BlobStore, CredBlobs, Fetch, CHUNK, MAX_CHUNKS};
use serde::Serialize;
use serde_json::{json, Value};
use std::fmt;
use std::io::Read;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, Instant};

pub mod live;
pub mod mood;
pub mod post_auth;
pub mod post;
pub mod channels;
pub mod music_search;
pub mod discover;

const NOT_SETUP: &str = "not set up";
const SIGN_AGAIN: &str = "sign in again";
const SIGN_OUT_FIRST: &str = "sign out first";
/// A posting slot signed in with the read client: its grant is this client's, so the client must stay.
const SIGN_OUT_POSTING_FIRST: &str = "sign posting out first";
const SETUP_BROKEN: &str = "setup broken";
/// A client is stored but cannot be read back: only a new setup helps.
const UNREADABLE: &str = "setup unreadable";
/// A refresh token is stored but no client can be found (the file was moved or deleted).
const SETUP_MISSING: &str = "setup missing";
/// A sign-in is waiting for the browser (the page may have been reloaded in the middle of it).
const SIGNING: &str = "signing in";
const INVALID: &str = "invalid";
const FAILED: &str = "failed";
const BUSY: &str = "busy";
const DOWN: &str = "down";
const DENIED: &str = "denied";
const CANCELLED: &str = "cancelled";
const TIMED_OUT: &str = "timed-out";

const AUTH_URL: &str = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL: &str = "https://oauth2.googleapis.com/token";
const REVOKE_URL: &str = "https://oauth2.googleapis.com/revoke";
const SCOPE: &str = "https://www.googleapis.com/auth/youtube.readonly";
const CALLBACK: &str = "/callback";
const SIGN_IN_WAIT: Duration = Duration::from_secs(300);
const TOKEN_TIMEOUT: Duration = Duration::from_secs(6);
const REVOKE_TIMEOUT: Duration = Duration::from_secs(5);
const TOKEN_BODY: u64 = 64 * 1024;
const ERROR_BODY: u64 = 16 * 1024;
const FILE_MAX: usize = 4096;

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> { m.lock().unwrap_or_else(|e| e.into_inner()) }

// ---- the client (id and secret) -------------------------------------------------------------

/// Google's OAuth client id and secret. No `Debug` output, no `Serialize`: never inside an
/// error string, a log line or an event.
#[derive(Clone, PartialEq)]
struct Client { id: String, secret: String }
impl fmt::Debug for Client { fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result { f.write_str("Client(<hidden>)") } }

/// `^[0-9]{6,20}-[a-z0-9]{20,64}\.apps\.googleusercontent\.com$`, at most 120 bytes.
fn valid_client_id(id: &str) -> bool {
    if id.len() > 120 { return false }
    let Some(rest) = id.strip_suffix(".apps.googleusercontent.com") else { return false };
    let Some((digits, name)) = rest.split_once('-') else { return false };
    (6..=20).contains(&digits.len()) && digits.bytes().all(|b| b.is_ascii_digit())
        && (20..=64).contains(&name.len()) && name.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
}

/// `^[A-Za-z0-9_-]{20,64}$`.
fn valid_secret(secret: &str) -> bool {
    (20..=64).contains(&secret.len()) && secret.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
}

/// Trim, check the lengths, then the patterns.
fn check_client(id: &str, secret: &str) -> Option<Client> {
    let (id, secret) = (id.trim(), secret.trim());
    if id.len() > 120 || secret.len() > 64 { return None }
    (valid_client_id(id) && valid_secret(secret)).then(|| Client { id: id.to_string(), secret: secret.to_string() })
}

/// Google's downloaded file (`installed`) or the wall's own shape, reading only the two named
/// fields. A `web` client is refused. Every other field, endpoints included, is ignored.
fn parse_client_file(bytes: &[u8]) -> Option<Client> {
    if bytes.len() > FILE_MAX { return None }
    let bytes = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes);
    let value: Value = serde_json::from_str(std::str::from_utf8(bytes).ok()?).ok()?;
    let top = value.as_object()?;
    if top.contains_key("web") { return None }
    let source = match top.get("installed") { Some(inner) => inner.as_object()?, None => top };
    let pick = |a: &str, b: &str| source.get(a).or_else(|| source.get(b)).and_then(Value::as_str);
    check_client(pick("client_id", "clientId")?, pick("client_secret", "clientSecret")?)
}

fn read_client_file(path: &std::path::Path) -> Option<Client> {
    let mut bytes = Vec::new();
    std::fs::File::open(path).ok()?.take(FILE_MAX as u64 + 1).read_to_end(&mut bytes).ok()?;
    parse_client_file(&bytes)
}

/// The blob kept in Credential Manager, built by `serde_json`, never by string formatting.
fn client_blob(client: &Client) -> String { json!({ "clientId": client.id, "clientSecret": client.secret }).to_string() }

fn parse_client_blob(text: &str) -> Option<Client> {
    let value: Value = serde_json::from_str(text).ok()?;
    check_client(value.get("clientId")?.as_str()?, value.get("clientSecret")?.as_str()?)
}

// ---- credentials and HTTP seams -------------------------------------------------------------

trait Creds: Send + Sync {
    fn load(&self) -> Result<Option<String>, &'static str>;
    fn save(&self, value: &str) -> bool;
    fn delete(&self);
    fn delete_if_equal(&self, expected: &str) { if self.load().ok().flatten().as_deref() == Some(expected) { self.delete(); } }
    fn load_client(&self) -> Fetch<String>;
    fn save_client(&self, blob: &str) -> bool;
    fn delete_client(&self);
}

fn refresh_target(n: usize) -> String { crate::wall2_oauth::credential_target("youtube", "refresh", n) }
fn client_target() -> String { crate::wall2_oauth::credential_target("youtube", "client", 0) }

struct RealCreds;
impl Creds for RealCreds {
    fn load(&self) -> Result<Option<String>, &'static str> {
        let mut bytes = Vec::new();
        for n in 0..MAX_CHUNKS {
            match CredBlobs.read(&refresh_target(n)) {
                Fetch::Found(v) => bytes.extend(v),
                Fetch::Missing if n == 0 => return Ok(None),
                Fetch::Missing => break,
                Fetch::Failed => return Err(FAILED),
            }
        }
        String::from_utf8(bytes).map(Some).map_err(|_| FAILED)
    }
    fn save(&self, value: &str) -> bool {
        if value.len() > CHUNK * MAX_CHUNKS { return false }
        for (n, part) in value.as_bytes().chunks(CHUNK).enumerate() {
            if !CredBlobs.write(&refresh_target(n), part) { return false }
        }
        let used = value.as_bytes().chunks(CHUNK).count();
        for n in used..MAX_CHUNKS { CredBlobs.remove(&refresh_target(n)) }
        true
    }
    fn delete(&self) { for n in 0..MAX_CHUNKS { CredBlobs.remove(&refresh_target(n)) } }
    fn load_client(&self) -> Fetch<String> {
        match CredBlobs.read(&client_target()) {
            Fetch::Found(v) => String::from_utf8(v).map_or(Fetch::Failed, Fetch::Found),
            Fetch::Missing => Fetch::Missing,
            Fetch::Failed => Fetch::Failed,
        }
    }
    fn save_client(&self, blob: &str) -> bool { CredBlobs.write(&client_target(), blob.as_bytes()) }
    fn delete_client(&self) { CredBlobs.remove(&client_target()) }
}

/// What came back, with the body (which may carry tokens) never printed.
struct HttpReply { status: u16, body: Vec<u8> }
impl fmt::Debug for HttpReply {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result { write!(f, "HttpReply({}, {} bytes)", self.status, self.body.len()) }
}

trait Http: Send + Sync {
    /// One form POST to a fixed address, with a time limit. `Err` is a network failure.
    fn post_form(&self, url: &str, form: &[(&str, &str)], timeout: Duration) -> Result<HttpReply, ()>;
    /// One GET to a fixed address with a bearer token. A 2xx body may be up to `limit` bytes, any
    /// other body up to `ERROR_BODY`; a longer one comes back as status 598 with no body.
    fn get(&self, url: &str, bearer: &str, limit: u64, timeout: Duration) -> Result<HttpReply, ()>;
    /// One JSON POST to a fixed address with a bearer token (the one write call). Same body
    /// limits as `get`. Fakes that never post keep this default, which is a network failure.
    fn post_json(&self, _url: &str, _bearer: &str, _body: &str, _limit: u64, _timeout: Duration) -> Result<HttpReply, ()> { Err(()) }
    /// One GET to a fixed public address: no token, no cookies, no redirects. Body limits as `get`.
    /// Fakes that never read a public address keep this default, which is a network failure.
    fn get_public(&self, _url: &str, _limit: u64, _timeout: Duration) -> Result<HttpReply, ()> { Err(()) }
    /// One JSON POST to a fixed public address (YouTube Music search): no token, no cookies, no redirects, only
    /// `music_search::HEADERS`. Body limits as `get`. `Err(false)` means the request never left the machine (no
    /// name lookup or connection), `Err(true)` that it failed after it went out. Fakes keep this default.
    fn post_public(&self, _url: &str, _body: &str, _limit: u64, _timeout: Duration) -> Result<HttpReply, bool> { Err(false) }
    /// One GET of a fixed public page (YouTube Music Discover): no token, no cookies, no redirects, only the search's
    /// User-Agent. Only a 2xx body is read, up to `limit` (longer is status 598 with no body). `Err` as `post_public`.
    fn get_page(&self, _url: &str, _limit: u64, _timeout: Duration) -> Result<HttpReply, bool> { Err(false) }
}

fn read_limited(reader: &mut dyn Read, limit: u64) -> Result<Vec<u8>, &'static str> {
    let mut out = Vec::new();
    reader.take(limit + 1).read_to_end(&mut out).map_err(|_| DOWN)?;
    if out.len() as u64 > limit { Err(DOWN) } else { Ok(out) }
}

/// A page's status, with its body only for a 2xx. A body that stops part way is a failure after the request went out.
fn page_reply(status: u16, reader: &mut dyn Read, limit: u64) -> Result<HttpReply, bool> {
    let mut body = Vec::new();
    if !(200..300).contains(&status) { return Ok(HttpReply { status, body }) }
    reader.take(limit.saturating_add(1)).read_to_end(&mut body).map_err(|_| true)?;
    if body.len() as u64 > limit { return Ok(HttpReply { status: 598, body: Vec::new() }) }
    Ok(HttpReply { status, body })
}

/// A status and a body cut to its limit: an oversized body is never parsed in part.
fn bounded_reply(status: u16, reader: &mut dyn Read, ok_limit: u64) -> HttpReply {
    let limit = if (200..300).contains(&status) { ok_limit } else { ERROR_BODY };
    match read_limited(reader, limit) {
        Ok(body) => HttpReply { status, body },
        Err(_) => HttpReply { status: 598, body: Vec::new() },
    }
}

// ---- tokens ---------------------------------------------------------------------------------

struct Token { access: String, expires: Instant }
static TOKEN: Mutex<Option<Token>> = Mutex::new(None);
static REFRESH: Mutex<()> = Mutex::new(());
static CLIENT: Mutex<()> = Mutex::new(());
/// Why the last sign-in or refresh went wrong, as a fixed word, until the next success or sign-out.
static NOTE: Mutex<Option<&'static str>> = Mutex::new(None);
static SIGNING_IN: AtomicBool = AtomicBool::new(false);
static CANCEL_SIGN_IN: AtomicBool = AtomicBool::new(false);

fn set_note(word: Option<&'static str>) { *lock(&NOTE) = word; }
/// Forget the access token, the note, every cache and the search count: sign-out, a client
/// change and a forgotten client all come through here.
fn reset_session() { *lock(&TOKEN) = None; set_note(None); clear_library(false); live::clear(false); }

#[derive(PartialEq)]
enum TokenReply {
    Ok { access: String, seconds: u64, refresh: Option<String>, scope: Option<String> },
    /// 400 `invalid_grant`: the grant is dead.
    InvalidGrant,
    /// 400 or 401 `invalid_client` or `unauthorized_client`: only a new setup can fix it.
    SetupBroken(u16),
    Busy,
    Down,
}
impl fmt::Debug for TokenReply {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self { Self::Ok { .. } => "Ok(<hidden>)", Self::InvalidGrant => "InvalidGrant", Self::SetupBroken(_) => "SetupBroken", Self::Busy => "Busy", Self::Down => "Down" })
    }
}

fn oauth_error(body: &[u8]) -> Option<String> {
    serde_json::from_slice::<Value>(body).ok()?.get("error")?.as_str().map(str::to_string)
}

fn token_reply(result: Result<HttpReply, ()>) -> TokenReply {
    let Ok(reply) = result else { return TokenReply::Down };
    match reply.status {
        200..=299 => {
            let Ok(v) = serde_json::from_slice::<Value>(&reply.body) else { return TokenReply::Down };
            let Some(access) = v.get("access_token").and_then(Value::as_str).filter(|s| !s.is_empty()) else { return TokenReply::Down };
            TokenReply::Ok {
                access: access.to_string(),
                seconds: v.get("expires_in").and_then(Value::as_u64).unwrap_or(3600).clamp(1, 86_400),
                refresh: v.get("refresh_token").and_then(Value::as_str).filter(|s| !s.is_empty()).map(str::to_string),
                scope: v.get("scope").and_then(Value::as_str).map(str::to_string),
            }
        }
        400 | 401 => match oauth_error(&reply.body).as_deref() {
            Some("invalid_grant") if reply.status == 400 => TokenReply::InvalidGrant,
            Some("invalid_client" | "unauthorized_client") => TokenReply::SetupBroken(reply.status),
            _ => TokenReply::Down,
        },
        429 => TokenReply::Busy,
        _ => TokenReply::Down,
    }
}

fn exchange(http: &dyn Http, client: &Client, redirect: &str, code: &str, verifier: &str) -> TokenReply {
    token_reply(http.post_form(TOKEN_URL, &[
        ("client_id", client.id.as_str()), ("client_secret", client.secret.as_str()), ("code", code),
        ("code_verifier", verifier), ("grant_type", "authorization_code"), ("redirect_uri", redirect),
    ], TOKEN_TIMEOUT))
}

fn refresh(http: &dyn Http, client: &Client, refresh_value: &str) -> TokenReply {
    token_reply(http.post_form(TOKEN_URL, &[
        ("client_id", client.id.as_str()), ("client_secret", client.secret.as_str()),
        ("grant_type", "refresh_token"), ("refresh_token", refresh_value),
    ], TOKEN_TIMEOUT))
}

/// Ask Google to forget a grant. True only when it answered 2xx; the caller clears locally either way.
fn revoke(http: &dyn Http, token: &str) -> bool {
    let done = matches!(http.post_form(REVOKE_URL, &[("token", token)], REVOKE_TIMEOUT), Ok(r) if (200..300).contains(&r.status));
    if !done { crate::wall2_youtube_log::write(crate::wall2_youtube_log::Event::RevokeFailed, crate::wall2_youtube_log::Reason::Failed, 0, 0); }
    done
}

/// A fresh access token for the reads: the one in memory while over 60 s
/// remain, otherwise one refresh under the lock. Only `invalid_grant` deletes the stored token,
/// and only if it is still the one that was tried; a refused client deletes nothing.
fn access_with(client: &Client, force: bool, http: &dyn Http, creds: &dyn Creds) -> Result<String, &'static str> {
    let fresh = |t: &Option<Token>| t.as_ref().filter(|t| t.expires > Instant::now() + Duration::from_secs(60)).map(|t| t.access.clone());
    if !force { if let Some(a) = fresh(&lock(&TOKEN)) { return Ok(a) } }
    let _guard = lock(&REFRESH);
    if !force { if let Some(a) = fresh(&lock(&TOKEN)) { return Ok(a) } }
    let stored = creds.load().map_err(|_| SIGN_AGAIN)?.ok_or(SIGN_AGAIN)?;
    let started = Instant::now();
    use crate::wall2_youtube_log::{write, Event, Reason};
    match refresh(http, client, &stored) {
        TokenReply::Ok { access, seconds, refresh: replacement, .. } => {
            if let Some(v) = replacement { if !creds.save(&v) { return Err(FAILED) } }
            *lock(&TOKEN) = Some(Token { access: access.clone(), expires: Instant::now() + Duration::from_secs(seconds) });
            set_note(None);
            write(Event::RefreshOk, Reason::None, 200, started.elapsed().as_millis());
            Ok(access)
        }
        TokenReply::InvalidGrant => {
            creds.delete_if_equal(&stored);
            *lock(&TOKEN) = None;
            // Whatever the library holds was read under this grant: a later sign-in (maybe another account)
            // must not be served it. The day's search count stays (see `clear_library`).
            clear_library(true);
            live::clear(true);
            set_note(Some(SIGN_AGAIN));
            write(Event::RefreshRefused, Reason::SignInAgain, 400, started.elapsed().as_millis());
            Err(SIGN_AGAIN)
        }
        TokenReply::SetupBroken(status) => {
            set_note(Some(SETUP_BROKEN));
            write(Event::RefreshRefused, Reason::SetupBroken, status, started.elapsed().as_millis());
            Err(SETUP_BROKEN)
        }
        TokenReply::Busy => { write(Event::RefreshFailed, Reason::Busy, 429, started.elapsed().as_millis()); Err(BUSY) }
        TokenReply::Down => { write(Event::RefreshFailed, Reason::Down, 0, started.elapsed().as_millis()); Err(DOWN) }
    }
}

// ---- which client is in use -----------------------------------------------------------------

/// A client stored through the form wins; `youtube.json` is read only when none is stored. A
/// stored entry that cannot be parsed is a broken setup: the file is not consulted then.
fn resolve_client(creds: &dyn Creds, file: impl FnOnce() -> Option<Client>) -> Result<Client, &'static str> {
    match creds.load_client() {
        Fetch::Found(blob) => return parse_client_blob(&blob).ok_or(UNREADABLE),
        Fetch::Missing => {}
        Fetch::Failed => return Err(FAILED),
    }
    file().ok_or(NOT_SETUP)
}

/// The client may change only while signed out and no sign-in runs (the rule lives here, not on the page).
/// `posting_shared`: a posting slot holds a grant made with this client, which a changed client would strand.
fn changeable(creds: &dyn Creds, posting_shared: bool) -> Result<(), &'static str> {
    if SIGNING_IN.load(Ordering::SeqCst) { return Err(SIGN_OUT_FIRST) }
    match creds.load() { Ok(None) => {} Ok(Some(_)) => return Err(SIGN_OUT_FIRST), Err(_) => return Err(FAILED) }
    if posting_shared { return Err(SIGN_OUT_POSTING_FIRST) }
    Ok(())
}

fn set_client_with(creds: &dyn Creds, id: &str, secret: &str, posting_shared: bool) -> Result<(), &'static str> {
    let client = check_client(id, secret).ok_or(INVALID)?;
    let _guard = lock(&CLIENT);
    changeable(creds, posting_shared)?;
    if !creds.save_client(&client_blob(&client)) { return Err(FAILED) }
    reset_session();
    crate::wall2_youtube_log::write(crate::wall2_youtube_log::Event::ClientSaved, crate::wall2_youtube_log::Reason::None, 0, 0);
    Ok(())
}

fn forget_client_with(creds: &dyn Creds, posting_shared: bool) -> Result<(), &'static str> {
    let _guard = lock(&CLIENT);
    changeable(creds, posting_shared)?;
    creds.delete_client();
    reset_session();
    crate::wall2_youtube_log::write(crate::wall2_youtube_log::Event::ClientForgotten, crate::wall2_youtube_log::Reason::None, 0, 0);
    Ok(())
}

// ---- status ---------------------------------------------------------------------------------

/// All the page ever learns: whether a client is set up, whether a sign-in is stored, and one
/// fixed word. `searchesLeft` is the search budget of the day, only while signed in.
#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Status { setup: bool, signed_in: bool, reason: Option<String>, searches_left: Option<u32> }

fn status_with(creds: &dyn Creds, file: impl FnOnce() -> Option<Client>) -> Status {
    let status = |setup: bool, signed_in: bool, reason: Option<&str>| Status { setup, signed_in, reason: reason.map(str::to_string), searches_left: searches_left(signed_in, unix_now()) };
    // Signed in comes from the stored token alone, so Sign out stays reachable whatever happened to the client.
    let token = creds.load();
    let signed_in = matches!(token, Ok(Some(_)));
    match resolve_client(creds, file) {
        Ok(_) => {
            let reason = if token.is_err() { Some(FAILED) } else if SIGNING_IN.load(Ordering::SeqCst) { Some(SIGNING) } else { *lock(&NOTE) };
            status(true, signed_in, reason)
        }
        Err(NOT_SETUP) => status(false, signed_in, Some(if signed_in { SETUP_MISSING } else { NOT_SETUP })),
        Err(UNREADABLE) => status(true, signed_in, Some(UNREADABLE)),
        Err(word) => status(false, signed_in, Some(word)),
    }
}

// ---- sign-in --------------------------------------------------------------------------------

/// The three one-time values of one sign-in. Never logged, never sent to the page.
struct Pkce { verifier: String, challenge: String, state: String }

fn authorize_url(client_id: &str, scope: &str, redirect: &str, challenge: &str, state: &str) -> String {
    use urlencoding::encode;
    format!(
        "{AUTH_URL}?client_id={}&redirect_uri={}&response_type=code&scope={}&code_challenge={}&code_challenge_method=S256&state={}&prompt={}&access_type=offline",
        encode(client_id), encode(redirect), encode(scope), encode(challenge), encode(state), encode("select_account consent"),
    )
}

/// Wait for the one valid callback, then drop the listener at once: it is not open while the
/// code is exchanged.
fn listen_for_code(server: tiny_http::Server, state: &str, wait: Duration, cancelled: impl Fn() -> bool) -> Result<String, &'static str> {
    crate::wall2_oauth::wait_for_callback_cancelled(&server, CALLBACK, state, wait, cancelled)
}

fn save_sign_in(creds: &dyn Creds, refresh_value: &str, access_value: String, seconds: u64) -> Result<(), &'static str> {
    let _guard = lock(&REFRESH);
    if CANCEL_SIGN_IN.load(Ordering::SeqCst) { return Err(CANCELLED) }
    if !creds.save(refresh_value) { return Err(FAILED) }
    *lock(&TOKEN) = Some(Token { access: access_value, expires: Instant::now() + Duration::from_secs(seconds) });
    // A new sign-in starts with an empty library, whoever signed in before (the search count stays).
    clear_library(true);
    live::clear(true);
    set_note(None);
    Ok(())
}

fn finish_sign_in(http: &dyn Http, creds: &dyn Creds, client: &Client, redirect: &str, code: &str, verifier: &str) -> Result<(), &'static str> {
    match exchange(http, client, redirect, code, verifier) {
        TokenReply::Ok { access, seconds, refresh: Some(refresh_value), scope: Some(scope) } if scope.split_whitespace().any(|s| s == SCOPE) => {
            match save_sign_in(creds, &refresh_value, access, seconds) {
                Ok(()) => Ok(()),
                Err(word) => { revoke(http, &refresh_value); Err(word) }
            }
        }
        // A grant without the one scope, or without a refresh token, is not kept: give it back.
        TokenReply::Ok { access, refresh: replacement, .. } => {
            revoke(http, replacement.as_deref().unwrap_or(&access));
            Err(DENIED)
        }
        TokenReply::InvalidGrant => Err(FAILED),
        TokenReply::SetupBroken(_) => { set_note(Some(SETUP_BROKEN)); Err(SETUP_BROKEN) }
        TokenReply::Busy => Err(BUSY),
        TokenReply::Down => Err(DOWN),
    }
}

fn reason_for(word: &str) -> crate::wall2_youtube_log::Reason {
    use crate::wall2_youtube_log::Reason;
    match word { BUSY => Reason::Busy, DOWN => Reason::Down, SIGN_AGAIN => Reason::SignInAgain, SETUP_BROKEN => Reason::SetupBroken, DENIED => Reason::Denied, CANCELLED => Reason::Cancelled, TIMED_OUT => Reason::TimedOut, _ => Reason::Failed }
}

/// The whole browser sign-in: a listener on a random free loopback port, the browser opened
/// through `open`, one valid callback, the exchange and the save.
fn run_sign_in(client: &Client, http: &dyn Http, creds: &dyn Creds, pkce: &Pkce, wait: Duration, open: impl FnOnce(&str) -> bool) -> Result<(), &'static str> {
    use crate::wall2_youtube_log::{write, Event, Reason};
    let started = Instant::now();
    write(Event::SignInStart, Reason::None, 0, 0);
    let result: Result<(), &'static str> = (|| -> Result<(), &'static str> {
        let server = tiny_http::Server::http("127.0.0.1:0").map_err(|_| FAILED)?;
        let port = server.server_addr().to_ip().map(|a| a.port()).ok_or(FAILED)?;
        let redirect = format!("http://127.0.0.1:{port}{CALLBACK}");
        if !open(&authorize_url(&client.id, SCOPE, &redirect, &pkce.challenge, &pkce.state)) { return Err(FAILED) }
        let code = listen_for_code(server, &pkce.state, wait, || CANCEL_SIGN_IN.load(Ordering::SeqCst))?;
        if CANCEL_SIGN_IN.load(Ordering::SeqCst) { return Err(CANCELLED) }
        finish_sign_in(http, creds, client, &redirect, &code, &pkce.verifier)
    })();
    match result {
        Ok(()) => write(Event::SignInOk, Reason::None, 200, started.elapsed().as_millis()),
        Err(word) => write(Event::SignInFailed, reason_for(word), 0, started.elapsed().as_millis()),
    }
    result
}

/// Clears `SIGNING_IN` however the sign-in ends.
struct SignInGuard;
impl Drop for SignInGuard { fn drop(&mut self) { SIGNING_IN.store(false, Ordering::SeqCst); } }

/// Reads the client and marks a sign-in as running in one step, so the client cannot change in between.
fn begin_sign_in(creds: &dyn Creds, file: impl FnOnce() -> Option<Client>) -> Result<(Client, SignInGuard), &'static str> {
    let _guard = lock(&CLIENT);
    let client = resolve_client(creds, file)?;
    // A stale page must not overwrite a stored token and leave the old grant unrevoked.
    match creds.load() { Ok(None) => {} Ok(Some(_)) => return Err(SIGN_OUT_FIRST), Err(_) => return Err(FAILED) }
    if SIGNING_IN.swap(true, Ordering::SeqCst) { return Err(BUSY) }
    CANCEL_SIGN_IN.store(false, Ordering::SeqCst);
    Ok((client, SignInGuard))
}

/// Revoke the grant, then always clear: the stored token, the one in memory, the note.
/// The client stays. A refused or failed revoke changes nothing about the clearing.
/// `posting_shared`: a posting slot holds a grant made with this client. Google keeps one grant per account
/// and client, so a revoke here could end that slot's grant: the token is only dropped locally.
fn sign_out_with(http: &dyn Http, creds: &dyn Creds, posting_shared: bool) {
    CANCEL_SIGN_IN.store(true, Ordering::SeqCst);
    let _guard = lock(&REFRESH);
    if !posting_shared { if let Ok(Some(stored)) = creds.load() { revoke(http, &stored); } }
    creds.delete();
    reset_session();
    crate::wall2_youtube_log::write(crate::wall2_youtube_log::Event::SignOut, crate::wall2_youtube_log::Reason::None, 0, 0);
}

// ---- reads: the library ---------------------------------------------------------------------

const API: &str = "https://www.googleapis.com/youtube/v3/";
const EP_PLAYLISTS: &str = "playlists";
const EP_ITEMS: &str = "playlistItems";
const EP_VIDEOS: &str = "videos";
const EP_SEARCH: &str = "search";
const EP_CATEGORIES: &str = "videoCategories";
const READ_BODY: u64 = 512 * 1024;
const READ_TIMEOUT: Duration = Duration::from_secs(6);
const PAGE_SIZE: &str = "50";
const SEARCH_SIZE: &str = "25";
const PLAYLIST_SEARCH_SIZE: &str = "20";
/// The wall's region for the "blocked here" check.
const REGION: &str = "US";
const MAX_SECONDS: u64 = 7 * 24 * 3600;
/// `search.list` calls allowed a day, counted from midnight Pacific. Each costs 100 units of the
/// project's 10,000 a day, so 20 is 2,000. The whole plan is written beside STATUS_DAILY_UNITS in live.rs.
const SEARCH_DAILY: u32 = 20;
/// Hourly `videos.list` calls for own playlists (1 unit each): 20 an hour is at most 480 a day.
const DETAILS_HOURLY: u32 = 20;
const LISTS_TTL: u64 = 3600;
const LIKED_TTL: u64 = 600;
const DETAIL_TTL: u64 = 24 * 3600;
const SEARCH_TTL: u64 = 24 * 3600;
const MAX_LISTS: usize = 200;
const MAX_DETAILS: usize = 5000;
const MAX_SEARCHES: usize = 100;
/// At most this many pages of one list are served (50 each: the first 2000).
const MAX_PAGES: usize = 40;
/// How long a search answer waits for the details read that failed after it.
const FOUND_TTL: u64 = 600;
const QUOTA: &str = "quota";
const QUOTA_ALL: &str = "quota-all";
const NOT_FOUND: &str = "not found";

/// The parts of every `videos.list` call. `videos.list` costs the same quota whatever parts it names.
const VIDEO_PARTS: &str = "snippet,contentDetails,status,statistics";

/// The fields mask of every `videos.list` call: titles, the channel's name, the upload date, the first
/// part of the description, the length, the embed and privacy flags, any region rule, and the view and
/// like counts, and the channel's id. Never the tags or the comments.
const VIDEO_FIELDS: &str = "items(id,snippet(title,channelTitle,channelId,publishedAt,description,liveBroadcastContent),contentDetails(duration,regionRestriction),status(embeddable,privacyStatus),statistics(viewCount,likeCount))";

/// The most characters of a description kept.
const DESCRIPTION_MAX: usize = 600;

/// One of the owner's playlists, as the page sees it.
#[derive(Debug, Serialize, Clone, PartialEq)]
pub struct YtPlaylist { id: String, title: String, count: u64, thumb: Option<String> }

/// One video, as the page sees it. `playable` is one of `yes`, `embed`, `private`, `removed`, `region`.
#[derive(Debug, Serialize, Clone, PartialEq)]
pub struct YtVideo { id: String, title: String, channel: String, #[serde(rename = "channelId")] channel_id: Option<String>, seconds: u64, thumb: Option<String>, playable: &'static str, views: Option<u64>, likes: Option<u64>, published: Option<String>, description: Option<String> }

/// What `videos.list` told us about one video an own playlist holds. Each field is absent when Google gave none.
#[derive(Debug, Serialize, Clone, PartialEq)]
pub struct YtDetail { id: String, title: Option<String>, channel: Option<String>, #[serde(rename = "channelId")] channel_id: Option<String>, seconds: Option<u64>, views: Option<u64>, published: Option<String>, live: Option<bool> }

/// A page of answers and the token of the next page, if any.
#[derive(Debug, Serialize, Clone, PartialEq)]
pub struct Page<T> { items: Vec<T>, next: Option<String> }

fn id_chars(s: &str, lengths: std::ops::RangeInclusive<usize>) -> bool {
    lengths.contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
}
pub(crate) fn valid_video_id(s: &str) -> bool { id_chars(s, 11..=11) }
fn valid_playlist_id(s: &str) -> bool { id_chars(s, 2..=64) }
fn valid_page_token(s: &str) -> bool { id_chars(s, 1..=128) }

fn unsafe_char(c: char) -> bool { c.is_control() || matches!(c, '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{206f}') }

/// A Google string with control and bidirectional characters out, trimmed and capped.
fn clean_text(value: Option<&Value>, max: usize) -> Option<String> {
    let s: String = value?.as_str()?.chars().filter(|c| !unsafe_char(*c)).collect();
    let s: String = s.trim().chars().take(max).collect();
    (!s.is_empty()).then_some(s)
}

/// Search words: trimmed, 1 to 100 characters, no control or bidirectional character.
fn check_query(text: &str) -> Option<String> {
    let q = text.trim();
    ((1..=100).contains(&q.chars().count()) && !q.chars().any(unsafe_char)).then(|| q.to_string())
}

/// `PT#H#M#S` only (each part optional, in that order), clamped to seven days. Anything else is `None`.
fn parse_duration(text: &str) -> Option<u64> {
    let mut rest = text.strip_prefix("PT")?;
    let mut total: u64 = 0;
    let mut last = 0;
    while !rest.is_empty() {
        let digits = rest.bytes().take_while(u8::is_ascii_digit).count();
        if digits == 0 || digits > 9 { return None }
        let unit = rest.as_bytes().get(digits).copied()?;
        let rank = match unit { b'H' => 1, b'M' => 2, b'S' => 3, _ => return None };
        if rank <= last { return None }
        last = rank;
        let n: u64 = rest[..digits].parse().ok()?;
        total = total.saturating_add(n.saturating_mul(match rank { 1 => 3600, 2 => 60, _ => 1 }));
        rest = &rest[digits + 1..];
    }
    Some(total.min(MAX_SECONDS))
}

/// A video's picture, built from its checked id: no Google address crosses to the page.
fn video_thumb(id: &str) -> String { format!("https://i.ytimg.com/vi/{id}/mqdefault.jpg") }

/// The shape of a playlist picture that was kept: a video frame, a YouTube Music list's own square art on
/// `i.ytimg.com/s_p/`, or a Google image host's picture.
#[derive(Clone, Copy, Debug, PartialEq)]
enum ThumbKind { Vi, Sp, Gu }

/// The hosts whose pictures the wall's img-src allows besides `i.ytimg.com`.
/// The longest checked art address, the one cap Rust, `checkedArt` and the pins share (`ART_MAX_LEN` in `wall/src/music/youtube.ts`).
const ART_MAX_LEN: usize = 512;
const GOOGLE_IMAGE_HOSTS: [&str; 4] = ["yt3.ggpht.com", "yt4.ggpht.com", "lh3.googleusercontent.com", "yt3.googleusercontent.com"];

fn path_word(s: &str, max: usize) -> bool { (1..=max).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-')) }

/// A playlist's picture is kept only in one of three shapes, each checked part by part (https only, exact host, so no
/// port and no user; the path from `[A-Za-z0-9_-]` words only; query and fragment dropped) and rebuilt from the
/// checked parts: `i.ytimg.com/vi/<video id>/...` (rebuilt as that video's mqdefault), `i.ytimg.com/s_p/<list id>/<file>`,
/// `i.ytimg.com/pl_c/<list id>/<file>` (kept as list art), and a path on a Google image host (one to four words, the last one optionally ending `=<size words>`).
fn thumb_kind(url: &str) -> Option<(ThumbKind, String)> {
    if url.len() > 2048 { return None }
    let rest = url.strip_prefix("https://")?;
    let (host, tail) = rest.split_once('/')?;
    let path = tail.split(['?', '#']).next().unwrap_or("");
    if host == "i.ytimg.com" {
        if let Some(after) = path.strip_prefix("vi/") {
            let id = after.get(..11)?;
            return (valid_video_id(id) && after[11..].starts_with('/')).then(|| (ThumbKind::Vi, video_thumb(id)));
        }
        // `s_p` is a Music list's own art; `pl_c` is the square a playlist's owner or the studio set. Same checks, kept as list art.
        let (dir, after) = if let Some(a) = path.strip_prefix("s_p/") { ("s_p", a) } else { ("pl_c", path.strip_prefix("pl_c/")?) };
        let mut parts = after.split('/');
        let (list, file) = (parts.next()?, parts.next()?);
        if parts.next().is_some() || !valid_playlist_id(list) { return None }
        let (name, ext) = file.rsplit_once('.')?;
        return (path_word(name, 64) && matches!(ext, "jpg" | "jpeg" | "png" | "webp"))
            .then(|| (ThumbKind::Sp, format!("https://i.ytimg.com/{dir}/{list}/{name}.{ext}"))).filter(|(_, u)| u.len() <= ART_MAX_LEN);
    }
    if !GOOGLE_IMAGE_HOSTS.contains(&host) { return None }
    let words: Vec<&str> = path.split('/').collect();
    if words.len() > 4 { return None }
    for (i, w) in words.iter().enumerate() {
        let (head, size) = if i + 1 == words.len() { w.split_once('=').map_or((*w, None), |(h, s)| (h, Some(s))) } else { (*w, None) };
        if !path_word(head, 200) || size.is_some_and(|s| !path_word(s, 40)) { return None }
    }
    let rebuilt = format!("https://{host}/{path}");
    (rebuilt.len() <= ART_MAX_LEN).then_some((ThumbKind::Gu, rebuilt))
}

fn playlist_thumb(url: &str) -> Option<String> { thumb_kind(url).map(|(_, rebuilt)| rebuilt) }

/// The picture of a `playlists.list` row, with its shape; and whether any picture address was there at all. The list's own
/// art (`s_p` or a Google image host) of any size beats a video frame; within one kind the largest size asked for wins.
fn pick_thumb(p: &Value) -> (Option<(ThumbKind, String)>, bool) {
    let urls = thumb_urls(p);
    let kept: Vec<(ThumbKind, String)> = urls.iter().filter_map(|u| thumb_kind(u)).collect();
    let own_art = kept.iter().find(|(k, _)| *k != ThumbKind::Vi).cloned();
    (own_art.or_else(|| kept.into_iter().next()), !urls.is_empty())
}

/// The picture addresses of a `playlists.list` row, largest size first.
fn thumb_urls(p: &Value) -> Vec<&str> {
    ["maxres", "standard", "high", "medium", "default"].iter().filter_map(|size| p.pointer(&format!("/snippet/thumbnails/{size}/url")).and_then(Value::as_str)).collect()
}

/// One `thumb-drop host=<h> seg=<s>` line per distinct shape (at most 5 a call) among rows that had a picture address and
/// kept none. The log function keeps only fixed words, so no id, file name or address can reach the line.
fn log_drops<'a>(rows: impl Iterator<Item = &'a Value>) {
    let mut seen: Vec<(&'static str, String)> = Vec::new();
    for p in rows {
        if pick_thumb(p).0.is_some() { continue }
        let Some(url) = thumb_urls(p).first().copied() else { continue };
        let rest = url.strip_prefix("https://").unwrap_or("");
        let (host, tail) = rest.split_once('/').unwrap_or((rest, ""));
        let host = if host == "i.ytimg.com" { "ytimg" } else { GOOGLE_IMAGE_HOSTS.iter().copied().find(|h| *h == host).unwrap_or("other") };
        let seg = crate::wall2_youtube_log::drop_seg(tail.split(['/', '?', '#']).next().unwrap_or(""));
        if seen.iter().any(|(h, s)| *h == host && *s == seg) || seen.len() >= 5 { continue }
        crate::wall2_youtube_log::write_thumb_drop(host, &seg);
        seen.push((host, seg));
    }
}

/// How long a list's first-video frame (or "no answer") is kept.
const FRAME_TTL: u64 = 24 * 3600;
/// Calls an hour of the first-video fallback (1 unit each), apart from `LIST_INFO_HOURLY`.
const FRAME_HOURLY: u32 = 10;
/// Calls of the fallback in one search or list read, and the time the whole fallback may take.
const FRAME_PER_READ: u32 = 3;
const FRAME_BUDGET: Duration = Duration::from_secs(8);
/// The titles YouTube gives a video that is gone or private; such an item is no picture.
const GONE_TITLES: [&str; 2] = ["Deleted video", "Private video"];

/// What one search or list read may spend on first-video calls: a few calls, a short time, and nothing more after a
/// failure that says Google is slow, busy or out of quota.
struct FrameBudget { calls: u32, until: Instant, stopped: bool }
impl FrameBudget {
    fn new() -> Self { Self::with(FRAME_PER_READ, FRAME_BUDGET) }
    fn with(calls: u32, time: Duration) -> Self { Self { calls, until: Instant::now() + time, stopped: false } }
}

/// A list's first playable video as a frame address, for a row that kept no picture: one `playlistItems` call with
/// three items (the first may be a deleted or private video), cached by list id for a day (a "no answer", a list
/// that is not found or forbidden too) and held to `FRAME_HOURLY` calls an hour and to the read's `FrameBudget`. Any
/// other failure is a `None` that is not cached and ends the read's fallback; the row keeps the placeholder.
fn first_frame(ctx: &Ctx, gen: u64, list: &str, budget: &mut FrameBudget) -> Option<String> {
    if !valid_playlist_id(list) { return None }
    let now = (ctx.now)();
    if let Some(kept) = with_lib(|l| l.frames.get(list, now, FRAME_TTL)) { return kept }
    if budget.stopped || budget.calls == 0 || Instant::now() >= budget.until { return None }
    let day = pacific_day(now);
    let hour = now / 3600;
    let allowed = put_lib(gen, |l| {
        if l.details_spent_day == day { return false }
        if l.frame_hour != hour { l.frame_hour = hour; l.frame_count = 0; }
        if l.frame_count >= FRAME_HOURLY { return false }
        l.frame_count += 1;
        true
    });
    if allowed != Some(true) { budget.stopped = true; return None }
    budget.calls -= 1;
    let sent = std::cell::Cell::new(false);
    match api_get_status(ctx, EP_ITEMS, &[("part", "snippet"), ("playlistId", list), ("maxResults", "3"), ("fields", "items(snippet(title,resourceId/videoId))")], false, &sent) {
        Ok(answer) => {
            let frame = answer.get("items").and_then(Value::as_array).into_iter().flatten().find_map(|item| {
                let title = item.pointer("/snippet/title").and_then(Value::as_str).unwrap_or("");
                if GONE_TITLES.contains(&title) { return None }
                item.pointer("/snippet/resourceId/videoId").and_then(Value::as_str).filter(|id| valid_video_id(id)).map(video_thumb)
            });
            put_lib(gen, |l| l.frames.put(list.to_string(), now, frame.clone()));
            frame
        }
        Err((word, status)) => {
            if word == NOT_FOUND || (word == DOWN && status == 403) {
                put_lib(gen, |l| l.frames.put(list.to_string(), now, None));
            } else {
                budget.stopped = true;
                put_lib(gen, |l| {
                    if word == QUOTA_ALL { l.details_spent_day = day; }
                    else if !sent.get() { l.frame_count = l.frame_count.saturating_sub(1); }
                });
            }
            None
        }
    }
}

/// A row with no kept picture gets its first video's frame.
fn fill_frame(ctx: &Ctx, gen: u64, id: &str, thumb: &mut Option<String>, budget: &mut FrameBudget) {
    if thumb.is_none() { *thumb = first_frame(ctx, gen, id, budget); }
}

/// Shape counts of some picked pictures, as the fixed key words (never an address): kept `vi`, `sp` and `gu`, and `other` for
/// rows that had an address that was dropped.
fn thumb_counts(picked: &[(Option<(ThumbKind, String)>, bool)]) -> [(crate::wall2_youtube_log::Key, u32); 4] {
    use crate::wall2_youtube_log::Key;
    let n = |f: &dyn Fn(&(Option<(ThumbKind, String)>, bool)) -> bool| picked.iter().filter(|p| f(p)).count() as u32;
    [
        (Key::ThumbVi, n(&|p| matches!(p.0, Some((ThumbKind::Vi, _))))),
        (Key::ThumbSp, n(&|p| matches!(p.0, Some((ThumbKind::Sp, _))))),
        (Key::ThumbGu, n(&|p| matches!(p.0, Some((ThumbKind::Gu, _))))),
        (Key::ThumbOther, n(&|p| p.0.is_none() && p.1)),
    ]
}

/// Can this video play outside YouTube? One of the fixed words.
fn playable_of(video: &Value) -> &'static str {
    if video.pointer("/status/privacyStatus").and_then(Value::as_str) == Some("private") { return "private" }
    if video.pointer("/status/embeddable").and_then(Value::as_bool) == Some(false) { return "embed" }
    if let Some(rule) = video.pointer("/contentDetails/regionRestriction") {
        let has = |key: &str| rule.get(key).and_then(Value::as_array).map(|list| list.iter().any(|c| c.as_str() == Some(REGION)));
        if has("blocked") == Some(true) || has("allowed") == Some(false) { return "region" }
    }
    "yes"
}

// ---- the Pacific day (the search budget resets at midnight Pacific) --------------------------

fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

fn year_of_days(days: i64) -> i64 {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    yoe + era * 400 + if m <= 2 { 1 } else { 0 }
}

/// The first Sunday on or after a day (day 0 was a Thursday).
fn sunday_on_or_after(days: i64) -> i64 { days + (7 - (days + 4).rem_euclid(7)) % 7 }

/// The US rule: daylight time from 2:00 on the second Sunday of March (10:00 UTC) to 2:00 on
/// the first Sunday of November (09:00 UTC).
fn pacific_offset_hours(unix: i64) -> i64 {
    let year = year_of_days((unix - 8 * 3600).div_euclid(86_400));
    let start = (sunday_on_or_after(days_from_civil(year, 3, 1)) + 7) * 86_400 + 10 * 3600;
    let end = sunday_on_or_after(days_from_civil(year, 11, 1)) * 86_400 + 9 * 3600;
    if unix >= start && unix < end { -7 } else { -8 }
}

/// The day number (days since 1970-01-01) of a Unix time on a Pacific clock.
fn pacific_day(unix: u64) -> i64 {
    let t = i64::try_from(unix).unwrap_or(i64::MAX / 4);
    (t + pacific_offset_hours(t) * 3600).div_euclid(86_400)
}

fn unix_now() -> u64 { std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0) }

// ---- the cache (memory only, bounded, cleared with the session) -----------------------------

struct Cache<V> { map: std::collections::HashMap<String, (u64, u64, V)>, seq: u64, cap: usize }
impl<V: Clone> Cache<V> {
    fn new(cap: usize) -> Self { Self { map: std::collections::HashMap::new(), seq: 0, cap } }
    fn get(&self, key: &str, now: u64, ttl: u64) -> Option<V> {
        let (at, _, value) = self.map.get(key)?;
        (now.saturating_sub(*at) < ttl && now >= *at).then(|| value.clone())
    }
    fn put(&mut self, key: String, now: u64, value: V) {
        self.seq += 1;
        self.map.insert(key, (now, self.seq, value));
        while self.map.len() > self.cap {
            let Some(oldest) = self.map.iter().min_by_key(|(_, (_, seq, _))| *seq).map(|(k, _)| k.clone()) else { break };
            self.map.remove(&oldest);
        }
    }
    #[cfg(test)]
    fn len(&self) -> usize { self.map.len() }
}

/// What `videos.list` told us about one video.
#[derive(Clone)]
struct Detail { title: Option<String>, channel: Option<String>, channel_id: Option<String>, seconds: u64, playable: &'static str, views: Option<u64>, likes: Option<u64>, published: Option<String>, description: Option<String>, live: Option<bool> }

struct Library {
    playlists: Cache<Page<YtPlaylist>>,
    /// A playlist's pages and the liked pages, by key.
    videos: Cache<Page<YtVideo>>,
    details: Cache<Detail>,
    searches: Cache<Page<YtVideo>>,
    /// The video ids a successful `search.list` answered, by words, until the details read has used them.
    found: Cache<Vec<String>>,
    /// Playlist searches by words (the cover and count read included), and the playlist ids a successful
    /// `search.list` answered until that read has used them.
    playlist_searches: Cache<Vec<YtPlaylist>>,
    found_lists: Cache<Vec<String>>,
    /// Mixed searches (Watch) by key, the ids their `search.list` answered until the follow-up reads used them, and
    /// channels by id (name, picture and counts).
    mixed_searches: Cache<Mixed>,
    found_mixed: Cache<MixedIds>,
    /// A channel's public playlists for its page, an hour (`channels.rs`).
    channel_lists: Cache<channels::ChannelLists>,
    channel_info: Cache<YtChannel>,
    /// Per list: every page token it has handed out (at most `MAX_PAGES - 1`, so at most `MAX_PAGES` pages). A first
    /// page read keeps them, so two readers of one list (the library and the queue) never make each other's token invalid.
    paging: Cache<Vec<String>>,
    /// Music list details (`wall2_youtube_list_info`) by list id, a day.
    list_info: Cache<YtListInfo>,
    /// Music list ids YouTube did not answer for (a personal mix), an hour, so they are not asked again on every add or
    /// refresh and spend the hourly cap.
    list_info_none: Cache<()>,
    list_info_hour: u64,
    list_info_count: u32,
    /// A list's first-video frame address (or none), by list id, a day, and the hour's count of the calls that read it.
    frames: Cache<Option<String>>,
    frame_hour: u64,
    frame_count: u32,
    category: Option<String>,
    search_day: i64,
    search_count: u32,
    details_hour: u64,
    details_count: u32,
    details_spent_day: i64,
}
impl Library {
    fn new() -> Self {
        Self { playlists: Cache::new(MAX_LISTS), videos: Cache::new(MAX_LISTS), details: Cache::new(MAX_DETAILS), searches: Cache::new(MAX_SEARCHES), found: Cache::new(MAX_SEARCHES), playlist_searches: Cache::new(MAX_SEARCHES), found_lists: Cache::new(MAX_SEARCHES), mixed_searches: Cache::new(MAX_SEARCHES), found_mixed: Cache::new(MAX_SEARCHES), channel_lists: Cache::new(MAX_CHANNELS), channel_info: Cache::new(MAX_CHANNELS), paging: Cache::new(MAX_LISTS), list_info: Cache::new(MAX_LISTS), list_info_none: Cache::new(MAX_LISTS), list_info_hour: u64::MAX, list_info_count: 0, frames: Cache::new(MAX_LISTS), frame_hour: u64::MAX, frame_count: 0, category: None, search_day: i64::MIN, search_count: 0, details_hour: u64::MAX, details_count: 0, details_spent_day: i64::MIN }
    }
    /// Searches made on this Pacific day so far.
    fn used(&mut self, now: u64) -> u32 {
        let day = pacific_day(now);
        if day != self.search_day { self.search_day = day; self.search_count = 0; }
        self.search_count
    }
}

static LIB: Mutex<Option<Library>> = Mutex::new(None);
/// Bumped by every clear. A read remembers the generation it started in and writes only while it is still
/// the current one, so a read in flight during a sign-out or a new sign-in never puts its page back.
static GEN: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
fn lib_gen() -> u64 { GEN.load(Ordering::SeqCst) }
fn with_lib<R>(f: impl FnOnce(&mut Library) -> R) -> R { f(lock(&LIB).get_or_insert_with(Library::new)) }
/// Write to the library only if no clear happened since `gen`; `None` when the write was dropped.
fn put_lib<R>(gen: u64, f: impl FnOnce(&mut Library) -> R) -> Option<R> {
    let mut guard = lock(&LIB);
    if GEN.load(Ordering::SeqCst) != gen { return None }
    Some(f(guard.get_or_insert_with(Library::new)))
}
/// Empty every cache and start a new generation. With `keep_count` the day's search count stays: it belongs to
/// the Google client (its quota), not to the account that is signed in, so a new account does not get it back.
fn clear_library(keep_count: bool) {
    let mut guard = lock(&LIB);
    GEN.fetch_add(1, Ordering::SeqCst);
    let kept = if keep_count { guard.as_ref().map(|l| (l.search_day, l.search_count, l.details_hour, l.details_count, l.details_spent_day, (l.list_info_hour, l.list_info_count, l.frame_hour, l.frame_count))) } else { None };
    *guard = kept.map(|(day, count, hour, details, spent_day, (info_hour, info_count, frame_hour, frame_count))| {
        let mut l = Library::new();
        l.search_day = day;
        l.search_count = count;
        l.details_hour = hour;
        l.details_count = details;
        l.details_spent_day = spent_day;
        l.list_info_hour = info_hour;
        l.list_info_count = info_count;
        l.frame_hour = frame_hour;
        l.frame_count = frame_count;
        l
    });
}

/// Searches left today for the status: `Some` only while signed in.
fn searches_left(signed_in: bool, now: u64) -> Option<u32> {
    signed_in.then(|| SEARCH_DAILY.saturating_sub(with_lib(|l| l.used(now))))
}

// ---- one read -------------------------------------------------------------------------------

/// Everything a read needs, so each one runs with fakes.
struct Ctx<'a> { http: &'a dyn Http, creds: &'a dyn Creds, client: &'a Client, now: &'a dyn Fn() -> u64 }

fn api_url(endpoint: &str, params: &[(&str, &str)]) -> String {
    let query: Vec<String> = params.iter().map(|(k, v)| format!("{}={}", urlencoding::encode(k), urlencoding::encode(v))).collect();
    format!("{API}{endpoint}?{}", query.join("&"))
}

/// Only `error.errors[0].reason`, matched against a fixed list, and `error.status`, become a word.
fn read_error(reply: &HttpReply, search: bool) -> &'static str {
    let body: Value = serde_json::from_slice(&reply.body).unwrap_or(Value::Null);
    let reason = body.pointer("/error/errors/0/reason").and_then(Value::as_str).unwrap_or("");
    let status = body.pointer("/error/status").and_then(Value::as_str).unwrap_or("");
    match reply.status {
        400 => INVALID,
        401 => SIGN_AGAIN,
        403 => match reason {
            "quotaExceeded" | "dailyLimitExceeded" => if search { QUOTA } else { QUOTA_ALL },
            "rateLimitExceeded" | "userRateLimitExceeded" => BUSY,
            "accessNotConfigured" | "insufficientPermissions" => SETUP_BROKEN,
            "playlistNotFound" => NOT_FOUND,
            _ => if status == "RESOURCE_EXHAUSTED" { BUSY } else { DOWN },
        },
        404 => NOT_FOUND,
        429 => BUSY,
        _ => DOWN,
    }
}

fn reason_of(word: &str) -> crate::wall2_youtube_log::Reason {
    use crate::wall2_youtube_log::Reason;
    match word { QUOTA => Reason::Quota, QUOTA_ALL => Reason::QuotaAll, NOT_FOUND => Reason::NotFound, INVALID => Reason::Invalid, other => reason_for(other) }
}

/// One GET to a fixed endpoint with the bearer token. A 401 forces one refresh and one retry.
fn api_get(ctx: &Ctx, endpoint: &str, params: &[(&str, &str)], search: bool) -> Result<Value, &'static str> {
    api_get_sent(ctx, endpoint, params, search, &std::cell::Cell::new(false))
}

/// `api_get`, telling the caller whether a request left the machine (`sent` is set just before it does).
fn api_get_sent(ctx: &Ctx, endpoint: &str, params: &[(&str, &str)], search: bool, sent: &std::cell::Cell<bool>) -> Result<Value, &'static str> {
    api_get_status(ctx, endpoint, params, search, sent).map_err(|(word, _)| word)
}

/// `api_get_sent` with the HTTP status of a refusal (0 when nothing came back), for callers that treat a 403 apart.
fn api_get_status(ctx: &Ctx, endpoint: &str, params: &[(&str, &str)], search: bool, sent: &std::cell::Cell<bool>) -> Result<Value, (&'static str, u16)> {
    use crate::wall2_youtube_log::{write, Event, Reason};
    let (ok, failed) = if search { (Event::SearchOk, Event::SearchFailed) } else { (Event::ReadOk, Event::ReadFailed) };
    let url = api_url(endpoint, params);
    let started = Instant::now();
    let mut forced = false;
    loop {
        let token = access_with(ctx.client, forced, ctx.http, ctx.creds).map_err(|w| (w, 0))?;
        sent.set(true);
        let reply = match ctx.http.get(&url, &token, READ_BODY, READ_TIMEOUT) {
            Ok(r) => r,
            Err(()) => { write(failed, Reason::Down, 0, started.elapsed().as_millis()); return Err((DOWN, 0)) }
        };
        if reply.status == 401 && !forced { forced = true; continue }
        let outcome = if (200..300).contains(&reply.status) { serde_json::from_slice::<Value>(&reply.body).map_err(|_| DOWN) } else { Err(read_error(&reply, search)) };
        match &outcome {
            Ok(_) => write(ok, Reason::None, reply.status, started.elapsed().as_millis()),
            Err(word) => write(failed, reason_of(word), reply.status, started.elapsed().as_millis()),
        }
        return outcome.map_err(|word| (word, reply.status));
    }
}

fn next_token(answer: &Value) -> Option<String> {
    answer.get("nextPageToken").and_then(Value::as_str).filter(|t| valid_page_token(t)).map(str::to_string)
}

fn check_token(token: Option<&str>) -> Result<Option<&str>, &'static str> {
    match token { Some(t) if !valid_page_token(t) => Err(INVALID), other => Ok(other) }
}

fn detail_of(video: &Value) -> Option<(String, Detail)> {
    let id = video.get("id")?.as_str().filter(|id| valid_video_id(id))?.to_string();
    let snippet = video.get("snippet");
    let seconds = video.pointer("/contentDetails/duration").and_then(Value::as_str).and_then(parse_duration).unwrap_or(0);
    Some((id, Detail {
        title: clean_text(snippet.and_then(|s| s.get("title")), 200),
        channel: clean_text(snippet.and_then(|s| s.get("channelTitle")), 100),
        // Kept only when it is a channel id (`UC` and 22 more of `[A-Za-z0-9_-]`): the link opens it.
        channel_id: snippet.and_then(|s| s.get("channelId")).and_then(Value::as_str).filter(|v| channels::valid_channel_id(v)).map(str::to_string),
        seconds,
        playable: playable_of(video),
        views: count_of(video.pointer("/statistics/viewCount")),
        likes: count_of(video.pointer("/statistics/likeCount")),
        published: date_of(snippet.and_then(|s| s.get("publishedAt"))),
        description: description_of(snippet.and_then(|s| s.get("description"))),
        live: live_of(snippet.and_then(|s| s.get("liveBroadcastContent"))),
    }))
}

/// A count from `statistics`: Google sends digits in a string (a number is tolerated too). Anything else, or a
/// count of 16 digits or more, is `None` (a hidden like count is simply absent).
fn count_of(value: Option<&Value>) -> Option<u64> {
    match value? {
        Value::String(s) if !s.is_empty() && s.len() <= 15 && s.bytes().all(|b| b.is_ascii_digit()) => s.parse().ok(),
        Value::Number(n) => n.as_u64().filter(|&n| n < 1_000_000_000_000_000),
        _ => None,
    }
}

/// Whether a video is streaming right now, from the snippet's `liveBroadcastContent` (`live`, `upcoming` or `none`): `Some(true)` for `live`, `Some(false)` for the other two, `None` when Google sent nothing else.
fn live_of(value: Option<&Value>) -> Option<bool> {
    match value?.as_str()? { "live" => Some(true), "upcoming" | "none" => Some(false), _ => None }
}

/// The day of an upload as `YYYY-MM-DD` from Google's `publishedAt`, or `None` when it does not start that way.
fn date_of(value: Option<&Value>) -> Option<String> {
    let day = value?.as_str()?.get(..10)?;
    let b = day.as_bytes();
    let digits = [0, 1, 2, 3, 5, 6, 8, 9].iter().all(|&i| b[i].is_ascii_digit());
    let year: u32 = day.get(..4)?.parse().ok()?;
    let month: u32 = day.get(5..7)?.parse().ok()?;
    let d: u32 = day.get(8..10)?.parse().ok()?;
    let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
    let last = match month { 2 => if leap { 29 } else { 28 }, 4 | 6 | 9 | 11 => 30, _ => 31 };
    (digits && b[4] == b'-' && b[7] == b'-' && (1..=12).contains(&month) && (1..=last).contains(&d)).then(|| day.to_string())
}

/// A description on one line (every run of white space is one space), cleaned and capped.
fn description_of(value: Option<&Value>) -> Option<String> {
    // The unsafe characters go first (white space stays), so a stripped one cannot leave a double space behind.
    let kept: String = value?.as_str()?.chars().filter(|c| c.is_whitespace() || !unsafe_char(*c)).collect();
    let flat = kept.split_whitespace().collect::<Vec<_>>().join(" ");
    clean_text(Some(&Value::String(flat)), DESCRIPTION_MAX)
}

fn video_row(id: &str, detail: Option<&Detail>, title: Option<String>, channel: Option<String>, item_private: bool) -> YtVideo {
    let playable = if item_private { "private" } else { detail.map_or("removed", |d| d.playable) };
    YtVideo {
        id: id.to_string(),
        title: detail.and_then(|d| d.title.clone()).or(title).unwrap_or_else(|| "Untitled".to_string()),
        channel: detail.and_then(|d| d.channel.clone()).or(channel).unwrap_or_default(),
        channel_id: detail.and_then(|d| d.channel_id.clone()),
        seconds: detail.map_or(0, |d| d.seconds),
        thumb: Some(video_thumb(id)),
        playable,
        views: detail.and_then(|d| d.views),
        likes: detail.and_then(|d| d.likes),
        published: detail.and_then(|d| d.published.clone()),
        description: detail.and_then(|d| d.description.clone()),
    }
}

/// Details for these ids: from the cache while fresh (unless `fresh`), the rest from one
/// `videos.list` call per 50. Ids Google does not answer for are simply absent. `gen` is the library
/// generation the read started in: a write after a clear is dropped.
fn details_for(ctx: &Ctx, gen: u64, ids: &[String], fresh: bool) -> Result<std::collections::HashMap<String, Detail>, &'static str> {
    let now = (ctx.now)();
    let mut found = std::collections::HashMap::new();
    let mut missing: Vec<&str> = Vec::new();
    with_lib(|l| for id in ids {
        match (!fresh).then(|| l.details.get(id, now, DETAIL_TTL)).flatten() {
            Some(d) => { found.insert(id.clone(), d); }
            None if !missing.contains(&id.as_str()) => missing.push(id.as_str()),
            None => {}
        }
    });
    for chunk in missing.chunks(50) {
        let joined = chunk.join(",");
        let answer = api_get(ctx, EP_VIDEOS, &[("part", VIDEO_PARTS), ("id", &joined), ("fields", VIDEO_FIELDS)], false)?;
        let got: Vec<(String, Detail)> = answer.get("items").and_then(Value::as_array).map(|a| a.iter().filter_map(detail_of).collect()).unwrap_or_default();
        put_lib(gen, |l| for (id, d) in &got { l.details.put(id.clone(), now, d.clone()); });
        for (id, d) in got { if chunk.contains(&id.as_str()) { found.insert(id, d); } }
    }
    Ok(found)
}

fn video_details_with(ctx: &Ctx, ids: &[String]) -> Result<Vec<YtDetail>, &'static str> {
    if ids.is_empty() || ids.len() > 50 || ids.iter().any(|id| !valid_video_id(id)) { return Err(INVALID) }
    let mut ordered = Vec::new();
    for id in ids { if !ordered.contains(id) { ordered.push(id.clone()); } }
    let now = (ctx.now)();
    let gen = lib_gen();
    let mut found = std::collections::HashMap::new();
    let mut missing = Vec::new();
    with_lib(|l| for id in &ordered {
        match l.details.get(id, now, DETAIL_TTL) {
            // A video cached as live is asked again (a broadcast ends); the answer rides the same call, so no extra request.
            Some(detail) if detail.live != Some(true) => { found.insert(id.clone(), detail); }
            Some(_) => missing.push(id.clone()),
            None => missing.push(id.clone()),
        }
    });
    if !missing.is_empty() {
        let day = pacific_day(now);
        let hour = now / 3600;
        match put_lib(gen, |l| {
            if l.details_spent_day == day { return Err(QUOTA_ALL) }
            if l.details_hour != hour { l.details_hour = hour; l.details_count = 0; }
            if l.details_count >= DETAILS_HOURLY { return Err(BUSY) }
            l.details_count += 1;
            Ok(())
        }) {
            Some(Ok(())) => {}
            Some(Err(word)) => return Err(word),
            None => return Err(DOWN),
        }
        let joined = missing.join(",");
        let sent = std::cell::Cell::new(false);
        let answer = match api_get_sent(ctx, EP_VIDEOS, &[("part", VIDEO_PARTS), ("id", &joined), ("fields", VIDEO_FIELDS)], false, &sent) {
            Ok(answer) => answer,
            Err(word) => {
                put_lib(gen, |l| {
                    if word == QUOTA_ALL { l.details_spent_day = day; }
                    else if !sent.get() { l.details_count = l.details_count.saturating_sub(1); }
                });
                return Err(word)
            }
        };
        let got: Vec<(String, Detail)> = answer.get("items").and_then(Value::as_array).map(|items| items.iter().filter_map(detail_of).collect()).unwrap_or_default();
        put_lib(gen, |l| for (id, detail) in &got { l.details.put(id.clone(), now, detail.clone()); });
        for (id, detail) in got { if missing.contains(&id) { found.insert(id, detail); } }
    }
    Ok(ordered.into_iter().filter_map(|id| {
        let detail = found.remove(&id)?;
        if detail.playable == "private" { return None }
        let seconds = (detail.seconds != 0).then_some(detail.seconds);
        if detail.title.is_none() && detail.channel.is_none() && seconds.is_none() { return None }
        Some(YtDetail { id, title: detail.title, channel: detail.channel, channel_id: detail.channel_id, seconds, views: detail.views, published: detail.published, live: detail.live })
    }).collect())
}

/// Calls of `wall2_youtube_list_info` an hour (1 unit each), taken from the list-page share of the day's quota.
const LIST_INFO_HOURLY: u32 = 6;
/// How long an id YouTube did not answer for is left out of the next asks.
const LIST_INFO_NONE_TTL: u64 = 3600;
const LIST_INFO_FIELDS: &str = "items(id,snippet(title,channelTitle,thumbnails(default/url,medium/url,high/url,standard/url,maxres/url)),contentDetails/itemCount)";

/// A Music list's name, channel, cover and count, from one `playlists.list id=...` read.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct YtListInfo { id: String, title: Option<String>, channel: Option<String>, thumb: Option<String>, count: Option<u64> }

/// One row of a `playlists.list id=` answer, and what its picture was (see `pick_thumb`).
fn list_info_row(p: &Value) -> Option<(YtListInfo, (Option<(ThumbKind, String)>, bool))> {
    let id = p.get("id")?.as_str().filter(|id| valid_found_list(id))?.to_string();
    let picked = pick_thumb(p);
    let thumb = picked.0.as_ref().map(|(_, url)| url.clone());
    // A count of 0 or none is `None`: YouTube answers 0 for lists it builds on the fly, and the list is still kept.
    let count = p.pointer("/contentDetails/itemCount").and_then(Value::as_u64).filter(|n| *n > 0);
    Some((YtListInfo { id, title: clean_text(p.pointer("/snippet/title"), 200), channel: clean_text(p.pointer("/snippet/channelTitle"), 100), thumb, count }, picked))
}

/// Names and covers of 1 to 50 saved Music lists: a day's cache by id, then one `playlists.list` for the rest (at most
/// `LIST_INFO_HOURLY` an hour, `busy` past it, none after a `quota-all` until midnight Pacific). Ids YouTube does not answer
/// for are left out, and not asked again for `LIST_INFO_NONE_TTL`. One count line per call (`list-info found none thumb-vi thumb-sp thumb-gu thumb-other`), never an id.
fn list_info_with(ctx: &Ctx, ids: &[String]) -> Result<Vec<YtListInfo>, &'static str> {
    if ids.is_empty() || ids.len() > 50 || ids.iter().any(|id| !valid_found_list(id)) { return Err(INVALID) }
    let mut ordered: Vec<String> = Vec::new();
    for id in ids { if !ordered.contains(id) { ordered.push(id.clone()); } }
    let now = (ctx.now)();
    let gen = lib_gen();
    let mut found: std::collections::HashMap<String, YtListInfo> = std::collections::HashMap::new();
    let mut missing = Vec::new();
    with_lib(|l| for id in &ordered {
        match l.list_info.get(id, now, DETAIL_TTL) {
            Some(info) => { found.insert(id.clone(), info); }
            None if l.list_info_none.get(id, now, LIST_INFO_NONE_TTL).is_some() => {}
            None => missing.push(id.clone()),
        }
    });
    if !missing.is_empty() {
        let day = pacific_day(now);
        let hour = now / 3600;
        match put_lib(gen, |l| {
            if l.details_spent_day == day { return Err(QUOTA_ALL) }
            if l.list_info_hour != hour { l.list_info_hour = hour; l.list_info_count = 0; }
            if l.list_info_count >= LIST_INFO_HOURLY { return Err(BUSY) }
            l.list_info_count += 1;
            Ok(())
        }) {
            Some(Ok(())) => {}
            Some(Err(word)) => return Err(word),
            None => return Err(DOWN),
        }
        let joined = missing.join(",");
        let sent = std::cell::Cell::new(false);
        let answer = match api_get_sent(ctx, EP_PLAYLISTS, &[("part", "snippet,contentDetails"), ("id", &joined), ("maxResults", PAGE_SIZE), ("fields", LIST_INFO_FIELDS)], false, &sent) {
            Ok(answer) => answer,
            Err(word) => {
                put_lib(gen, |l| {
                    if word == QUOTA_ALL { l.details_spent_day = day; }
                    else if !sent.get() { l.list_info_count = l.list_info_count.saturating_sub(1); }
                });
                return Err(word)
            }
        };
        let mut rows: Vec<(YtListInfo, (Option<(ThumbKind, String)>, bool))> = answer.get("items").and_then(Value::as_array).map(|items| items.iter().filter_map(list_info_row).filter(|(r, _)| missing.contains(&r.id)).collect()).unwrap_or_default();
        log_drops(answer.get("items").and_then(Value::as_array).into_iter().flatten());
        let mut budget = FrameBudget::new();
        for (r, _) in rows.iter_mut() { let id = r.id.clone(); fill_frame(ctx, gen, &id, &mut r.thumb, &mut budget); }
        use crate::wall2_youtube_log::{write_counts, CountEvent, Key};
        let [vi, sp, gu, other] = thumb_counts(&rows.iter().map(|(_, p)| p.clone()).collect::<Vec<_>>());
        write_counts(CountEvent::ListInfo, &[(Key::Found, rows.len() as u32), (Key::Missing, missing.len().saturating_sub(rows.len()) as u32), vi, sp, gu, other]);
        put_lib(gen, |l| {
            for (r, _) in &rows { l.list_info.put(r.id.clone(), now, r.clone()); }
            for id in missing.iter().filter(|id| !rows.iter().any(|(r, _)| &r.id == *id)) { l.list_info_none.put(id.clone(), now, ()); }
        });
        for (r, _) in rows { found.insert(r.id.clone(), r); }
    }
    Ok(ordered.into_iter().filter_map(|id| found.remove(&id)).collect())
}

/// The paging rule of the three lists (the playlists, one playlist's videos, the liked videos): a first page
/// (no token) is always allowed; a later page only with a token that list has handed out, and at most
/// `MAX_PAGES` pages of one list in all (so at most `MAX_PAGES - 1` tokens are kept). Anything else is `invalid`, so no
/// native command takes a made-up token. Every token handed out stays allowed until the caches clear: a second reader of
/// the same list (the queue reading a list the library also shows) reading page one again never voids the other's token.
fn page_check(list: &str, token: Option<&str>, now: u64) -> Result<(), &'static str> {
    let Some(token) = token else { return Ok(()) };
    let allowed = with_lib(|l| l.paging.get(list, now, u64::MAX).is_some_and(|kept| kept.iter().any(|t| t == token)));
    if allowed { Ok(()) } else { Err(INVALID) }
}

/// Remember the token a page of `list` handed out, if any, up to `MAX_PAGES - 1` tokens per list.
fn page_served(gen: u64, list: &str, _token: Option<&str>, next: &Option<String>, now: u64) {
    put_lib(gen, |l| {
        let mut kept = l.paging.get(list, now, u64::MAX).unwrap_or_default();
        if let Some(next) = next {
            if !kept.contains(next) && kept.len() + 1 < MAX_PAGES { kept.push(next.clone()); }
        }
        l.paging.put(list.to_string(), now, kept);
    });
}

/// One `playlist-search` count line for a `playlists.list` answer: how many rows, and the picture shapes (words only).
fn log_search_thumbs(answer: &Value) {
    use crate::wall2_youtube_log::{write_counts, CountEvent, Key};
    let rows = answer.get("items").and_then(Value::as_array).map(Vec::as_slice).unwrap_or_default();
    let [vi, sp, gu, other] = thumb_counts(&rows.iter().map(pick_thumb).collect::<Vec<_>>());
    write_counts(CountEvent::PlaylistSearch, &[(Key::Found, rows.len() as u32), vi, sp, gu, other]);
    log_drops(rows.iter());
}

/// The playlists of a `playlists.list` answer, checked and cleaned, in the order given.
fn playlist_rows(answer: &Value) -> Vec<YtPlaylist> {
    answer.get("items").and_then(Value::as_array).map(|list| list.iter().filter_map(|p| {
        let id = p.get("id")?.as_str().filter(|id| valid_playlist_id(id))?.to_string();
        let thumb = pick_thumb(p).0.map(|(_, url)| url);
        Some(YtPlaylist { id, title: clean_text(p.pointer("/snippet/title"), 200).unwrap_or_else(|| "Untitled".to_string()), count: p.pointer("/contentDetails/itemCount").and_then(Value::as_u64).unwrap_or(0), thumb })
    }).collect()).unwrap_or_default()
}

/// The owner's playlists, a page at a time.
fn playlists_with(ctx: &Ctx, page_token: Option<&str>, fresh: bool) -> Result<Page<YtPlaylist>, &'static str> {
    let token = check_token(page_token)?;
    let key = format!("p:{}", token.unwrap_or(""));
    let now = (ctx.now)();
    let gen = lib_gen();
    page_check("p", token, now)?;
    if !fresh { if let Some(page) = with_lib(|l| l.playlists.get(&key, now, LISTS_TTL)) { page_served(gen, "p", token, &page.next, now); return Ok(page) } }
    let mut params = vec![("part", "snippet,contentDetails"), ("mine", "true"), ("maxResults", PAGE_SIZE),
        ("fields", "nextPageToken,items(id,snippet(title,thumbnails(default/url,medium/url,high/url,standard/url,maxres/url)),contentDetails/itemCount)")];
    if let Some(t) = token { params.push(("pageToken", t)); }
    let answer = api_get(ctx, EP_PLAYLISTS, &params, false)?;
    let items = playlist_rows(&answer);
    let page = Page { items, next: next_token(&answer) };
    put_lib(gen, |l| l.playlists.put(key, now, page.clone()));
    page_served(gen, "p", token, &page.next, now);
    Ok(page)
}

/// One page of a playlist's videos, with lengths and what will play outside YouTube.
fn items_with(ctx: &Ctx, playlist_id: &str, page_token: Option<&str>, fresh: bool) -> Result<Page<YtVideo>, &'static str> {
    if !valid_playlist_id(playlist_id) { return Err(INVALID) }
    let token = check_token(page_token)?;
    let key = format!("i:{playlist_id}:{}", token.unwrap_or(""));
    let list = format!("i:{playlist_id}");
    let now = (ctx.now)();
    let gen = lib_gen();
    page_check(&list, token, now)?;
    if !fresh { if let Some(page) = with_lib(|l| l.videos.get(&key, now, LISTS_TTL)) { page_served(gen, &list, token, &page.next, now); return Ok(page) } }
    let mut params = vec![("part", "snippet,status"), ("playlistId", playlist_id), ("maxResults", PAGE_SIZE),
        ("fields", "nextPageToken,items(snippet(title,videoOwnerChannelTitle,resourceId(kind,videoId)),status/privacyStatus)")];
    if let Some(t) = token { params.push(("pageToken", t)); }
    let answer = api_get(ctx, EP_ITEMS, &params, false)?;
    // (id, title, channel, private) of each real video item, in order.
    let entries: Vec<(String, Option<String>, Option<String>, bool)> = answer.get("items").and_then(Value::as_array).map(|list| list.iter().filter_map(|item| {
        if item.pointer("/snippet/resourceId/kind").and_then(Value::as_str) != Some("youtube#video") { return None }
        let id = item.pointer("/snippet/resourceId/videoId")?.as_str().filter(|id| valid_video_id(id))?.to_string();
        let private = item.pointer("/status/privacyStatus").and_then(Value::as_str) == Some("private");
        Some((id, clean_text(item.pointer("/snippet/title"), 200), clean_text(item.pointer("/snippet/videoOwnerChannelTitle"), 100), private))
    }).collect()).unwrap_or_default();
    let ids: Vec<String> = entries.iter().map(|e| e.0.clone()).collect();
    let details = if ids.is_empty() { Default::default() } else { details_for(ctx, gen, &ids, fresh)? };
    let items = entries.into_iter().map(|(id, title, channel, private)| video_row(&id, details.get(&id), title, channel, private)).collect();
    let page = Page { items, next: next_token(&answer) };
    put_lib(gen, |l| l.videos.put(key, now, page.clone()));
    page_served(gen, &list, token, &page.next, now);
    Ok(page)
}

/// One page of the owner's liked videos (`videos.list` with `myRating=like`).
fn liked_with(ctx: &Ctx, page_token: Option<&str>, fresh: bool) -> Result<Page<YtVideo>, &'static str> {
    let token = check_token(page_token)?;
    let key = format!("l:{}", token.unwrap_or(""));
    let now = (ctx.now)();
    let gen = lib_gen();
    page_check("l", token, now)?;
    if !fresh { if let Some(page) = with_lib(|l| l.videos.get(&key, now, LIKED_TTL)) { page_served(gen, "l", token, &page.next, now); return Ok(page) } }
    let fields = format!("nextPageToken,{VIDEO_FIELDS}");
    let mut params = vec![("part", VIDEO_PARTS), ("myRating", "like"), ("maxResults", PAGE_SIZE), ("fields", fields.as_str())];
    if let Some(t) = token { params.push(("pageToken", t)); }
    let answer = api_get(ctx, EP_VIDEOS, &params, false)?;
    let got: Vec<(String, Detail)> = answer.get("items").and_then(Value::as_array).map(|a| a.iter().filter_map(detail_of).collect()).unwrap_or_default();
    put_lib(gen, |l| for (id, d) in &got { l.details.put(id.clone(), now, d.clone()); });
    let items = got.iter().map(|(id, d)| video_row(id, Some(d), None, None, false)).collect();
    let page = Page { items, next: next_token(&answer) };
    put_lib(gen, |l| l.videos.put(key, now, page.clone()));
    page_served(gen, "l", token, &page.next, now);
    Ok(page)
}

/// The id of the Music category: one `videoCategories.list` per run, `10` when it cannot be read.
fn music_category(ctx: &Ctx, gen: u64) -> String {
    if let Some(c) = with_lib(|l| l.category.clone()) { return c }
    let params = [("part", "snippet"), ("regionCode", REGION), ("fields", "items(id,snippet(title,assignable))")];
    let found = api_get(ctx, EP_CATEGORIES, &params, false).ok().and_then(|answer| {
        answer.get("items").and_then(Value::as_array)?.iter().find_map(|c| {
            let id = c.get("id")?.as_str().filter(|id| (1..=3).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_digit()))?;
            let music = c.pointer("/snippet/title").and_then(Value::as_str) == Some("Music") && c.pointer("/snippet/assignable").and_then(Value::as_bool) != Some(false);
            music.then(|| id.to_string())
        })
    });
    match found {
        Some(id) => { put_lib(gen, |l| l.category = Some(id.clone())); id }
        None => "10".to_string(),
    }
}

/// One search in flight: the first caller with these words runs it, the others with the same words wait for its answer.
struct Flight<T> { done: Mutex<Option<Result<T, &'static str>>>, ready: std::sync::Condvar }
type Flights<T> = Mutex<Vec<(String, std::sync::Arc<Flight<T>>)>>;
static FLIGHTS: Flights<Page<YtVideo>> = Mutex::new(Vec::new());
/// Playlist searches have their own flights (and their own cache), so a song search and a playlist search never share.
static PLAYLIST_FLIGHTS: Flights<Vec<YtPlaylist>> = Mutex::new(Vec::new());
/// Held by the caller that runs a search; ends the flight (with `down` if it never finished) when dropped.
struct Lead<T: 'static> { key: String, flight: std::sync::Arc<Flight<T>>, registry: &'static Flights<T> }
impl<T> Lead<T> {
    fn finish(&self, result: Result<T, &'static str>) { *lock(&self.flight.done) = Some(result); }
}
impl<T> Drop for Lead<T> {
    fn drop(&mut self) {
        let mut done = lock(&self.flight.done);
        if done.is_none() { *done = Some(Err(DOWN)); }
        drop(done);
        lock(self.registry).retain(|(k, f)| !(k == &self.key && std::sync::Arc::ptr_eq(f, &self.flight)));
        self.flight.ready.notify_all();
    }
}
enum Joined<T: 'static> { Lead(Lead<T>), Follow(std::sync::Arc<Flight<T>>) }
fn join_flight<T>(registry: &'static Flights<T>, key: &str) -> Joined<T> {
    let mut flights = lock(registry);
    if let Some((_, f)) = flights.iter().find(|(k, _)| k == key) { return Joined::Follow(f.clone()) }
    let flight = std::sync::Arc::new(Flight { done: Mutex::new(None), ready: std::sync::Condvar::new() });
    flights.push((key.to_string(), flight.clone()));
    Joined::Lead(Lead { key: key.to_string(), flight, registry })
}
/// How long a follower waits for the search it shares (three reads of 6 s each, and a little more).
const FLIGHT_WAIT: Duration = Duration::from_secs(25);
fn wait_for<T: Clone>(flight: &Flight<T>) -> Result<T, &'static str> {
    let mut done = lock(&flight.done);
    let until = Instant::now() + FLIGHT_WAIT;
    while done.is_none() {
        let left = until.saturating_duration_since(Instant::now());
        if left.is_zero() { return Err(DOWN) }
        done = flight.ready.wait_timeout(done, left).map(|(g, _)| g).unwrap_or_else(|e| e.into_inner().0);
    }
    done.clone().unwrap_or(Err(DOWN))
}

/// A music search: the same words again are answered from memory and cost nothing, the same words already
/// in flight share one call, and the day's budget is reserved before the call (so two calls starting one under the cap do
/// not both go out) and given back only when no request left the machine.
fn search_with(ctx: &Ctx, text: &str) -> Result<Page<YtVideo>, &'static str> { search_in(ctx, text, true) }

/// The same search with the Music category (`music`, Listen) or across every category (Watch). The two keep their own
/// memory and flights, and both spend from the same day's budget. The Watch key starts with a control character
/// (U+0001): `check_query` refuses control characters, so no words a user can send ever produce a Watch key.
fn search_in(ctx: &Ctx, text: &str, music: bool) -> Result<Page<YtVideo>, &'static str> {
    let query = check_query(text).ok_or(INVALID)?;
    let key = if music { query.to_lowercase() } else { format!("\u{1}any:{}", query.to_lowercase()) };
    let now = (ctx.now)();
    let gen = lib_gen();
    if let Some(page) = with_lib(|l| l.searches.get(&key, now, SEARCH_TTL)) { return Ok(page) }
    // The flight is tied to this sign-in, so a search that spans a sign-out never answers the next session.
    let lead = match join_flight(&FLIGHTS, &format!("{gen}:{key}")) { Joined::Follow(flight) => return wait_for(&flight), Joined::Lead(lead) => lead };
    // The same words may have been answered while this call waited to start.
    let result = match with_lib(|l| l.searches.get(&key, now, SEARCH_TTL)) { Some(page) => Ok(page), None => search_run(ctx, gen, &query, &key, now, music) };
    lead.finish(result.clone());
    result
}

fn search_run(ctx: &Ctx, gen: u64, query: &str, key: &str, now: u64, music: bool) -> Result<Page<YtVideo>, &'static str> {
    // A search that succeeded while its details read failed keeps its answer: a retry reads the details only.
    let kept = with_lib(|l| l.found.get(key, now, FOUND_TTL));
    let ids = match kept {
        Some(ids) => ids,
        None => {
            let day = pacific_day(now);
            match put_lib(gen, |l| if l.used(now) >= SEARCH_DAILY { false } else { l.search_count += 1; true }) {
                Some(true) => {}
                Some(false) => return Err(QUOTA),
                None => return Err(DOWN),
            }
            let category = music.then(|| music_category(ctx, gen));
            let mut params = vec![("part", "snippet"), ("type", "video")];
            if let Some(category) = category.as_deref() { params.push(("videoCategoryId", category)); }
            params.extend([("videoEmbeddable", "true"), ("maxResults", SEARCH_SIZE), ("q", query), ("fields", "items(id/videoId)")]);
            let sent = std::cell::Cell::new(false);
            let answer = match api_get_sent(ctx, EP_SEARCH, &params, true, &sent) {
                Ok(a) => a,
                Err(word) => {
                    if word == QUOTA { put_lib(gen, |l| { l.used(now); l.search_count = SEARCH_DAILY; }); }
                    else if !sent.get() { put_lib(gen, |l| if l.search_day == day && l.search_count > 0 { l.search_count -= 1; }); }
                    return Err(word);
                }
            };
            let ids: Vec<String> = answer.get("items").and_then(Value::as_array).map(|list| list.iter().filter_map(|item| {
                item.pointer("/id/videoId")?.as_str().filter(|id| valid_video_id(id)).map(str::to_string)
            }).collect()).unwrap_or_default();
            put_lib(gen, |l| l.found.put(key.to_string(), now, ids.clone()));
            ids
        }
    };
    let details = if ids.is_empty() { Default::default() } else { details_for(ctx, gen, &ids, false)? };
    let items = ids.iter().filter_map(|id| details.get(id).map(|d| video_row(id, Some(d), None, None, false))).collect();
    let page = Page { items, next: None };
    put_lib(gen, |l| { l.searches.put(key.to_string(), now, page.clone()); });
    Ok(page)
}

/// Playlist search, run only when asked. The same words again are answered from memory and cost nothing, the
/// same words in flight share one call, and the day's budget is reserved before the call and given back only
/// when no request left the machine. Answers the playlists in YouTube's order with their counts and covers.
fn search_playlists_with(ctx: &Ctx, text: &str) -> Result<Vec<YtPlaylist>, &'static str> {
    let query = check_query(text).ok_or(INVALID)?;
    let key = query.to_lowercase();
    let now = (ctx.now)();
    let gen = lib_gen();
    if let Some(list) = with_lib(|l| l.playlist_searches.get(&key, now, SEARCH_TTL)) { return Ok(list) }
    // The flight is tied to this sign-in, so a search that spans a sign-out never answers the next session.
    let lead = match join_flight(&PLAYLIST_FLIGHTS, &format!("{gen}:{key}")) { Joined::Follow(flight) => return wait_for(&flight), Joined::Lead(lead) => lead };
    let result = match with_lib(|l| l.playlist_searches.get(&key, now, SEARCH_TTL)) { Some(list) => Ok(list), None => search_playlists_run(ctx, gen, &query, &key, now) };
    lead.finish(result.clone());
    result
}

fn search_playlists_run(ctx: &Ctx, gen: u64, query: &str, key: &str, now: u64) -> Result<Vec<YtPlaylist>, &'static str> {
    // A search that succeeded while its details read failed keeps its ids: a retry reads the details only.
    let ids = match with_lib(|l| l.found_lists.get(key, now, FOUND_TTL)) {
        Some(ids) => ids,
        None => {
            let day = pacific_day(now);
            match put_lib(gen, |l| if l.used(now) >= SEARCH_DAILY { false } else { l.search_count += 1; true }) {
                Some(true) => {}
                Some(false) => return Err(QUOTA),
                None => return Err(DOWN),
            }
            // No category filter: Google allows one only with a video search.
            let params = [("part", "snippet"), ("type", "playlist"), ("maxResults", PLAYLIST_SEARCH_SIZE), ("q", query), ("fields", "items(id/playlistId)")];
            let sent = std::cell::Cell::new(false);
            let answer = match api_get_sent(ctx, EP_SEARCH, &params, true, &sent) {
                Ok(a) => a,
                Err(word) => {
                    if word == QUOTA { put_lib(gen, |l| { l.used(now); l.search_count = SEARCH_DAILY; }); }
                    else if !sent.get() { put_lib(gen, |l| if l.search_day == day && l.search_count > 0 { l.search_count -= 1; }); }
                    return Err(word);
                }
            };
            let mut ids: Vec<String> = Vec::new();
            for id in answer.get("items").and_then(Value::as_array).into_iter().flatten().filter_map(|item| item.pointer("/id/playlistId")?.as_str().filter(|id| valid_playlist_id(id)).map(str::to_string)) {
                if !ids.contains(&id) { ids.push(id); }
            }
            put_lib(gen, |l| l.found_lists.put(key.to_string(), now, ids.clone()));
            ids
        }
    };
    let list = if ids.is_empty() { Vec::new() } else {
        let joined = ids.join(",");
        let answer = api_get(ctx, EP_PLAYLISTS, &[("part", "snippet,contentDetails"), ("id", &joined),
            ("fields", "items(id,snippet(title,thumbnails(default/url,medium/url,high/url,standard/url,maxres/url)),contentDetails/itemCount)")], false)?;
        log_search_thumbs(&answer);
        let mut rows = playlist_rows(&answer);
        rows.retain(|p| ids.contains(&p.id));
        rows.sort_by_key(|p| ids.iter().position(|id| id == &p.id));
        let mut budget = FrameBudget::new();
        for p in rows.iter_mut() { let id = p.id.clone(); fill_frame(ctx, gen, &id, &mut p.thumb, &mut budget); }
        rows
    };
    put_lib(gen, |l| { l.playlist_searches.put(key.to_string(), now, list.clone()); });
    Ok(list)
}

// ---- the mixed search (Watch: videos, a channel and playlists from one search) ----------------

/// A channel as the Watch results show it. `subscribers` is null when the channel hides its count.
#[derive(Debug, Serialize, Clone, PartialEq)]
pub struct YtChannel { id: String, title: String, pic: Option<String>, subscribers: Option<u64>, videos: Option<u64> }

/// A playlist a search found: its count, its cover and the channel that made it.
#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct YtFoundPlaylist { id: String, title: String, count: u64, thumb: Option<String>, channel: Option<String>, channel_id: Option<String> }

/// The answer of a mixed search: the first channel found (if any), up to four playlists, the videos, and what is
/// left of the day's budget.
#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MixedSearch { channel: Option<YtChannel>, playlists: Vec<YtFoundPlaylist>, videos: Vec<YtVideo>, searches_left: u32 }

/// A finished mixed search as kept in memory. `no_channel` and `no_lists` mark a channel or playlists read that
/// failed: such an answer is shown as it is, and the next search for the same words reads only the missing piece
/// again (from the kept ids, never a second `search.list`).
#[derive(Debug, Clone, PartialEq)]
struct Mixed { channel: Option<YtChannel>, playlists: Vec<YtFoundPlaylist>, videos: Vec<YtVideo>, no_channel: bool, no_lists: bool }

impl Mixed {
    fn partial(&self) -> bool { self.no_channel || self.no_lists }
}

/// The ids a successful mixed `search.list` answered, kept as long as a full answer (SEARCH_TTL), so recovering a
/// partial answer never spends a second search.
#[derive(Debug, Clone, PartialEq)]
struct MixedIds { videos: Vec<String>, channel: Option<String>, playlists: Vec<String> }

static MIXED_FLIGHTS: Flights<Mixed> = Mutex::new(Vec::new());
const MIXED_SEARCH_SIZE: &str = "50";
/// The most found playlists read (one `playlists.list` call); the card shows two of them.
const MIXED_PLAYLISTS: usize = 4;
/// A channel's name, picture and counts, kept a day (shared with the channel page).
const CHANNEL_TTL: u64 = 24 * 3600;
const MAX_CHANNELS: usize = 200;
const CHANNEL_NAME_MAX: usize = 100;

/// A playlist id a found playlist may have: links.ts and wall2_watch accept 13 to 64 characters, so a shorter one
/// (a mix or a system list) could never be played or opened.
fn valid_found_list(s: &str) -> bool { id_chars(s, 13..=64) }

/// The memory for these words: a full answer, for a day. A partial one is not an answer from memory: the run
/// reads its missing piece again.
fn mixed_kept(l: &Library, key: &str, now: u64) -> Option<Mixed> {
    l.mixed_searches.get(key, now, SEARCH_TTL).filter(|m| !m.partial())
}

/// Videos, channels and playlists in one search. The same words again are answered from memory and cost nothing,
/// the same words in flight share one call, and the day's budget is reserved before the call and given back only
/// when no request left the machine. The key starts with U+0002, which no words a user can send contain.
fn search_mixed_with(ctx: &Ctx, text: &str) -> Result<Mixed, &'static str> {
    let query = check_query(text).ok_or(INVALID)?;
    let key = format!("\u{2}mix:{}", query.to_lowercase());
    let now = (ctx.now)();
    let gen = lib_gen();
    if let Some(found) = with_lib(|l| mixed_kept(l, &key, now)) { return Ok(found) }
    // The flight is tied to this sign-in, so a search that spans a sign-out never answers the next session.
    let lead = match join_flight(&MIXED_FLIGHTS, &format!("{gen}:{key}")) { Joined::Follow(flight) => return wait_for(&flight), Joined::Lead(lead) => lead };
    let result = match with_lib(|l| mixed_kept(l, &key, now)) { Some(found) => Ok(found), None => search_mixed_run(ctx, gen, &query, &key, now) };
    lead.finish(result.clone());
    result
}

/// The ids of a mixed `search.list` answer, in YouTube's order: valid, without repeats, the first channel only.
fn mixed_ids(answer: &Value) -> MixedIds {
    let mut ids = MixedIds { videos: Vec::new(), channel: None, playlists: Vec::new() };
    for item in answer.get("items").and_then(Value::as_array).into_iter().flatten() {
        let Some(id) = item.get("id") else { continue };
        match id.get("kind").and_then(Value::as_str) {
            Some("youtube#video") => if let Some(v) = id.get("videoId").and_then(Value::as_str).filter(|v| valid_video_id(v)) {
                if !ids.videos.iter().any(|x| x == v) { ids.videos.push(v.to_string()); }
            },
            Some("youtube#channel") => if ids.channel.is_none() {
                ids.channel = id.get("channelId").and_then(Value::as_str).filter(|c| channels::valid_channel_id(c)).map(str::to_string);
            },
            Some("youtube#playlist") => if let Some(p) = id.get("playlistId").and_then(Value::as_str).filter(|p| valid_found_list(p)) {
                if !ids.playlists.iter().any(|x| x == p) { ids.playlists.push(p.to_string()); }
            },
            _ => {}
        }
    }
    ids
}

/// The channel of a `channels.list` answer, only when it is the one asked for and has a name. A hidden subscriber
/// count is null; a picture is kept only from YouTube's own picture hosts.
fn channel_row(answer: &Value, id: &str) -> Option<YtChannel> {
    let item = answer.get("items").and_then(Value::as_array)?.iter().find(|c| c.get("id").and_then(Value::as_str) == Some(id))?;
    let title = clean_text(item.pointer("/snippet/title"), CHANNEL_NAME_MAX)?;
    let pic = item.pointer("/snippet/thumbnails/default/url").and_then(Value::as_str).and_then(channels::good_pic);
    let hidden = item.pointer("/statistics/hiddenSubscriberCount").and_then(Value::as_bool) == Some(true);
    let subscribers = if hidden { None } else { count_of(item.pointer("/statistics/subscriberCount")) };
    Some(YtChannel { id: id.to_string(), title, pic, subscribers, videos: count_of(item.pointer("/statistics/videoCount")) })
}

/// A channel's name, picture and counts: from memory for a day, else one `channels.list` call (1 unit).
/// `Ok(None)` when YouTube has no such channel.
fn channel_info_read(ctx: &Ctx, gen: u64, id: &str, now: u64) -> Result<Option<YtChannel>, &'static str> {
    if !channels::valid_channel_id(id) { return Err(INVALID) }
    if let Some(c) = with_lib(|l| l.channel_info.get(id, now, CHANNEL_TTL)) { return Ok(Some(c)) }
    let answer = api_get(ctx, "channels", &[("part", "snippet,statistics"), ("id", id),
        ("fields", "items(id,snippet(title,thumbnails/default/url),statistics(subscriberCount,hiddenSubscriberCount,videoCount))")], false)?;
    let row = channel_row(&answer, id);
    if let Some(c) = &row { put_lib(gen, |l| l.channel_info.put(id.to_string(), now, c.clone())); }
    Ok(row)
}

/// The found playlists of a `playlists.list` answer, checked and cleaned. Empty playlists are dropped.
fn found_playlist_rows(answer: &Value) -> Vec<YtFoundPlaylist> {
    answer.get("items").and_then(Value::as_array).map(|list| list.iter().filter_map(|p| {
        let id = p.get("id")?.as_str().filter(|id| valid_found_list(id))?.to_string();
        let count = p.pointer("/contentDetails/itemCount").and_then(Value::as_u64).filter(|&n| n > 0 && n < 1_000_000)?;
        let thumb = pick_thumb(p).0.map(|(_, url)| url);
        let channel_id = p.pointer("/snippet/channelId").and_then(Value::as_str).filter(|c| channels::valid_channel_id(c)).map(str::to_string);
        Some(YtFoundPlaylist { id, title: clean_text(p.pointer("/snippet/title"), 200).unwrap_or_else(|| "Untitled".to_string()), count, thumb, channel: clean_text(p.pointer("/snippet/channelTitle"), CHANNEL_NAME_MAX), channel_id })
    }).collect()).unwrap_or_default()
}

fn search_mixed_run(ctx: &Ctx, gen: u64, query: &str, key: &str, now: u64) -> Result<Mixed, &'static str> {
    // A search that succeeded while a follow-up read failed keeps its ids: a retry reads the rest only.
    let (ids, kept) = match with_lib(|l| l.found_mixed.get(key, now, SEARCH_TTL)) {
        Some(ids) => (ids, true),
        None => {
            let day = pacific_day(now);
            match put_lib(gen, |l| if l.used(now) >= SEARCH_DAILY { false } else { l.search_count += 1; true }) {
                Some(true) => {}
                Some(false) => return Err(QUOTA),
                None => return Err(DOWN),
            }
            // No category and no embeddable filter: Google allows them only with a video search. Videos that play
            // only on YouTube are dropped below, from the details.
            let params = [("part", "snippet"), ("type", "video,channel,playlist"), ("maxResults", MIXED_SEARCH_SIZE), ("q", query),
                ("fields", "items(id(kind,videoId,channelId,playlistId))")];
            let sent = std::cell::Cell::new(false);
            let answer = match api_get_sent(ctx, EP_SEARCH, &params, true, &sent) {
                Ok(a) => a,
                Err(word) => {
                    if word == QUOTA { put_lib(gen, |l| { l.used(now); l.search_count = SEARCH_DAILY; }); }
                    else if !sent.get() { put_lib(gen, |l| if l.search_day == day && l.search_count > 0 { l.search_count -= 1; }); }
                    return Err(word);
                }
            };
            let ids = mixed_ids(&answer);
            put_lib(gen, |l| l.found_mixed.put(key.to_string(), now, ids.clone()));
            (ids, false)
        }
    };
    // A partial answer from earlier (its ids are still kept) keeps what it read; only the missing piece is read.
    let before = if kept { with_lib(|l| l.mixed_searches.get(key, now, SEARCH_TTL)).filter(Mixed::partial) } else { None };
    let videos = match &before {
        Some(b) => b.videos.clone(),
        None => {
            let details = if ids.videos.is_empty() { Default::default() } else { details_for(ctx, gen, &ids.videos, false)? };
            ids.videos.iter().filter_map(|id| details.get(id).filter(|d| d.playable != "embed").map(|d| video_row(id, Some(d), None, None, false))).collect()
        }
    };
    let mut no_channel = false;
    let mut no_lists = false;
    let channel = match (&before, ids.channel.as_deref()) {
        (Some(b), _) if !b.no_channel => b.channel.clone(),
        (_, None) => None,
        (_, Some(id)) => channel_info_read(ctx, gen, id, now).unwrap_or_else(|_| { no_channel = true; None }),
    };
    let wanted: Vec<String> = ids.playlists.iter().take(MIXED_PLAYLISTS).cloned().collect();
    let playlists = if let Some(b) = before.as_ref().filter(|b| !b.no_lists) { b.playlists.clone() } else if wanted.is_empty() { Vec::new() } else {
        let joined = wanted.join(",");
        match api_get(ctx, EP_PLAYLISTS, &[("part", "snippet,contentDetails"), ("id", &joined),
            ("fields", "items(id,snippet(title,channelTitle,channelId,thumbnails(default/url,medium/url,high/url,standard/url,maxres/url)),contentDetails/itemCount)")], false) {
            Ok(answer) => {
                log_search_thumbs(&answer);
                let mut rows = found_playlist_rows(&answer);
                rows.retain(|p| wanted.contains(&p.id));
                rows.sort_by_key(|p| wanted.iter().position(|id| id == &p.id));
                rows.dedup_by(|a, b| a.id == b.id);
                let mut budget = FrameBudget::new();
        for p in rows.iter_mut() { let id = p.id.clone(); fill_frame(ctx, gen, &id, &mut p.thumb, &mut budget); }
                rows
            }
            Err(_) => { no_lists = true; Vec::new() }
        }
    };
    let found = Mixed { channel, playlists, videos, no_channel, no_lists };
    put_lib(gen, |l| l.mixed_searches.put(key.to_string(), now, found.clone()));
    Ok(found)
}

fn mixed_search_answer(ctx: &Ctx, text: &str) -> Result<MixedSearch, &'static str> {
    let found = search_mixed_with(ctx, text)?;
    Ok(MixedSearch { channel: found.channel, playlists: found.playlists, videos: found.videos, searches_left: SEARCH_DAILY.saturating_sub(with_lib(|l| l.used((ctx.now)()))) })
}

// ---- tests ----------------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::VecDeque;
    use std::io::Write;
    use std::net::TcpStream;

    pub(super) static TEST_LOCK: Mutex<()> = Mutex::new(());
    pub(super) fn exclusive() -> MutexGuard<'static, ()> {
        let guard = TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        reset_session();
        live::reset_for_test();
        SIGNING_IN.store(false, Ordering::SeqCst);
        CANCEL_SIGN_IN.store(false, Ordering::SeqCst);
        guard
    }

    // Secret-shaped values are built at run time, never written as literals.
    fn good_id() -> String { format!("{}-{}.apps.googleusercontent.com", "1".repeat(12), "a".repeat(32)) }
    fn good_secret() -> String { format!("GOCSPX-{}", "x".repeat(28)) }
    pub(super) fn client() -> Client { Client { id: good_id(), secret: good_secret() } }
    fn id_with(digits: usize, name: usize) -> String { format!("{}-{}.apps.googleusercontent.com", "7".repeat(digits), "b".repeat(name)) }

    pub(super) struct FakeCreds { refresh: Mutex<Option<String>>, client: Mutex<Option<String>>, client_read_fails: AtomicBool, saves_fail: AtomicBool }
    impl FakeCreds {
        pub(super) fn new(refresh: Option<&str>) -> Self { Self { refresh: Mutex::new(refresh.map(str::to_string)), client: Mutex::new(None), client_read_fails: AtomicBool::new(false), saves_fail: AtomicBool::new(false) } }
        fn refresh_value(&self) -> Option<String> { lock(&self.refresh).clone() }
        fn client_value(&self) -> Option<String> { lock(&self.client).clone() }
    }
    impl Creds for FakeCreds {
        fn load(&self) -> Result<Option<String>, &'static str> { Ok(self.refresh_value()) }
        fn save(&self, value: &str) -> bool { if self.saves_fail.load(Ordering::SeqCst) { return false } *lock(&self.refresh) = Some(value.into()); true }
        fn delete(&self) { *lock(&self.refresh) = None; }
        fn delete_if_equal(&self, expected: &str) { let mut v = lock(&self.refresh); if v.as_deref() == Some(expected) { *v = None; } }
        fn load_client(&self) -> Fetch<String> {
            if self.client_read_fails.load(Ordering::SeqCst) { return Fetch::Failed }
            match self.client_value() { Some(v) => Fetch::Found(v), None => Fetch::Missing }
        }
        fn save_client(&self, blob: &str) -> bool { if self.saves_fail.load(Ordering::SeqCst) { return false } *lock(&self.client) = Some(blob.into()); true }
        fn delete_client(&self) { *lock(&self.client) = None; }
    }

    type Call = (String, Vec<(String, String)>);
    pub(super) struct FakeHttp { replies: Mutex<VecDeque<Result<HttpReply, ()>>>, calls: Mutex<Vec<Call>>, gets: Mutex<VecDeque<Result<HttpReply, ()>>>, get_calls: Mutex<Vec<(String, String)>>, public: Mutex<VecDeque<Result<HttpReply, ()>>>, public_calls: Mutex<Vec<String>> }
    impl FakeHttp {
        fn new(replies: Vec<Result<HttpReply, ()>>) -> Self { Self { replies: Mutex::new(replies.into()), calls: Mutex::new(Vec::new()), gets: Mutex::new(VecDeque::new()), get_calls: Mutex::new(Vec::new()), public: Mutex::new(VecDeque::new()), public_calls: Mutex::new(Vec::new()) } }
        /// Answers for the public reads (`get_public`).
        pub(super) fn public(replies: Vec<Result<HttpReply, ()>>) -> Self { let h = Self::new(vec![]); *lock(&h.public) = replies.into(); h }
        pub(super) fn public_urls(&self) -> Vec<String> { lock(&self.public_calls).clone() }
        /// Answers for the reads (GET); `posts` answer the token calls.
        pub(super) fn reads(gets: Vec<Result<HttpReply, ()>>, posts: Vec<Result<HttpReply, ()>>) -> Self { let h = Self::new(posts); *lock(&h.gets) = gets.into(); h }
        pub(super) fn get_urls(&self) -> Vec<String> { lock(&self.get_calls).iter().map(|c| c.0.clone()).collect() }
        pub(super) fn get_bearers(&self) -> Vec<String> { lock(&self.get_calls).iter().map(|c| c.1.clone()).collect() }
        fn calls(&self) -> Vec<Call> { lock(&self.calls).clone() }
        fn urls(&self) -> Vec<String> { self.calls().into_iter().map(|c| c.0).collect() }
    }
    impl Http for FakeHttp {
        fn post_form(&self, url: &str, form: &[(&str, &str)], _timeout: Duration) -> Result<HttpReply, ()> {
            lock(&self.calls).push((url.to_string(), form.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect()));
            lock(&self.replies).pop_front().unwrap_or(Err(()))
        }
        fn get(&self, url: &str, bearer: &str, _limit: u64, _timeout: Duration) -> Result<HttpReply, ()> {
            lock(&self.get_calls).push((url.to_string(), bearer.to_string()));
            lock(&self.gets).pop_front().unwrap_or(Err(()))
        }
        fn get_public(&self, url: &str, _limit: u64, _timeout: Duration) -> Result<HttpReply, ()> {
            lock(&self.public_calls).push(url.to_string());
            lock(&self.public).pop_front().unwrap_or(Err(()))
        }
    }
    pub(super) fn reply(status: u16, body: &str) -> Result<HttpReply, ()> { Ok(HttpReply { status, body: body.as_bytes().to_vec() }) }
    pub(super) fn tokens(refresh: Option<&str>, scope: Option<&str>) -> Result<HttpReply, ()> {
        let mut v = json!({ "access_token": "access-one", "expires_in": 3599 });
        if let Some(r) = refresh { v["refresh_token"] = json!(r); }
        if let Some(s) = scope { v["scope"] = json!(s); }
        reply(200, &v.to_string())
    }
    fn pkce() -> Pkce { Pkce { verifier: "verifier-value".into(), challenge: "challenge-value".into(), state: "state-value".into() } }

    #[test]
    fn client_patterns_have_exact_edges() {
        let secret = good_secret();
        for (digits, name, ok) in [(5, 32, false), (6, 32, true), (20, 32, true), (21, 32, false), (12, 19, false), (12, 20, true), (12, 64, true), (12, 65, false)] {
            assert_eq!(check_client(&id_with(digits, name), &secret).is_some(), ok, "{digits} {name}");
        }
        for (len, ok) in [(19, false), (20, true), (64, true), (65, false)] { assert_eq!(check_client(&good_id(), &"S".repeat(len)).is_some(), ok, "secret {len}"); }
        let long_id = format!("{}{}", good_id(), "x".repeat(100));
        assert!(check_client(&long_id, &secret).is_none());
        for bad in ["has space ", "quo\"ted", "amp&ersand", "new\nline", "caf\u{e9}", "{\"clientId\":\"x\"}", "https://example.invalid/x"] {
            assert!(check_client(&good_id(), &format!("{}{bad}", "k".repeat(24))).is_none(), "{bad}");
            assert!(check_client(&format!("{bad}{}", good_id()), &secret).is_none(), "{bad}");
        }
        assert!(check_client(&good_id().replace("1111", "11a1"), &secret).is_none());
        assert!(check_client(&good_id().replace("aaaa", "AAAA"), &secret).is_none());
        let trimmed = check_client(&format!("  {}\n", good_id()), &format!("\t{secret} ")).unwrap();
        assert_eq!((trimmed.id, trimmed.secret), (good_id(), secret));
    }

    #[test]
    fn set_client_stores_one_json_blob_and_answers_nothing_else() {
        let _t = exclusive();
        let creds = FakeCreds::new(None);
        *lock(&TOKEN) = Some(Token { access: "old-access".into(), expires: Instant::now() + Duration::from_secs(3600) });
        set_note(Some(SIGN_AGAIN));
        assert_eq!(set_client_with(&creds, &format!(" {} ", good_id()), &good_secret(), false), Ok(()));
        let blob = creds.client_value().unwrap();
        assert_eq!(serde_json::from_str::<Value>(&blob).unwrap(), json!({ "clientId": good_id(), "clientSecret": good_secret() }));
        assert!(lock(&TOKEN).is_none());
        assert_eq!(*lock(&NOTE), None);
        assert_eq!(parse_client_blob(&blob), Some(client()));
        // Bad values change nothing and the word names neither value.
        for (id, secret) in [("not-an-id".to_string(), good_secret()), (good_id(), "short".to_string())] {
            let err = set_client_with(&creds, &id, &secret, false).unwrap_err();
            assert_eq!(err, INVALID);
            assert!(!err.contains(&id) && !err.contains(&secret));
        }
        assert_eq!(creds.client_value().as_deref(), Some(blob.as_str()));
        creds.saves_fail.store(true, Ordering::SeqCst);
        assert_eq!(set_client_with(&creds, &good_id(), &good_secret(), false), Err(FAILED));
    }

    #[test]
    fn the_client_cannot_change_while_signed_in_or_signing_in() {
        let _t = exclusive();
        let creds = FakeCreds::new(Some("stored-refresh"));
        assert_eq!(set_client_with(&creds, &good_id(), &good_secret(), false), Err(SIGN_OUT_FIRST));
        assert_eq!(forget_client_with(&creds, false), Err(SIGN_OUT_FIRST));
        assert_eq!(creds.client_value(), None);
        let creds = FakeCreds::new(None);
        SIGNING_IN.store(true, Ordering::SeqCst);
        assert_eq!(set_client_with(&creds, &good_id(), &good_secret(), false), Err(SIGN_OUT_FIRST));
        assert_eq!(forget_client_with(&creds, false), Err(SIGN_OUT_FIRST));
        SIGNING_IN.store(false, Ordering::SeqCst);
        assert_eq!(set_client_with(&creds, &good_id(), &good_secret(), false), Ok(()));
        assert!(creds.client_value().is_some());
        assert_eq!(forget_client_with(&creds, false), Ok(()));
        assert_eq!(creds.client_value(), None);
    }

    #[test]
    fn a_failed_sign_in_check_refuses_rather_than_guesses() {
        struct Unreadable;
        impl Creds for Unreadable {
            fn load(&self) -> Result<Option<String>, &'static str> { Err(FAILED) }
            fn save(&self, _: &str) -> bool { false }
            fn delete(&self) {}
            fn load_client(&self) -> Fetch<String> { Fetch::Missing }
            fn save_client(&self, _: &str) -> bool { true }
            fn delete_client(&self) {}
        }
        let _t = exclusive();
        assert_eq!(set_client_with(&Unreadable, &good_id(), &good_secret(), false), Err(FAILED));
    }

    fn file_text(extra: &str) -> String { format!(r#"{{"installed":{{"client_id":"{}","client_secret":"{}"{extra}}}}}"#, good_id(), good_secret()) }

    #[test]
    fn the_config_file_has_two_shapes_and_refuses_the_rest() {
        assert_eq!(parse_client_file(file_text("").as_bytes()), Some(client()));
        let own = format!(r#"{{"clientId":"{}","clientSecret":"{}"}}"#, good_id(), good_secret());
        assert_eq!(parse_client_file(own.as_bytes()), Some(client()));
        let nested_own = format!(r#"{{"installed":{{"clientId":"{}","clientSecret":"{}"}}}}"#, good_id(), good_secret());
        assert_eq!(parse_client_file(nested_own.as_bytes()), Some(client()));
        // Unknown fields, endpoints among them, are ignored.
        let hostile = file_text(r#","token_uri":"https://hostile.invalid/token","auth_uri":"https://hostile.invalid/auth","redirect_uris":["http://hostile.invalid"],"extra":[1,2]"#);
        assert_eq!(parse_client_file(hostile.as_bytes()), Some(client()));
        // A web client, a mixed file, wrong types, bad values and junk are refused.
        let web = format!(r#"{{"web":{{"client_id":"{}","client_secret":"{}"}}}}"#, good_id(), good_secret());
        assert_eq!(parse_client_file(web.as_bytes()), None);
        assert_eq!(parse_client_file(file_text("").replace("{\"installed\"", "{\"web\":{},\"installed\"").as_bytes()), None);
        for bad in [r#"{"installed":{"client_id":5,"client_secret":"x"}}"#.to_string(), r#"{"installed":3}"#.to_string(), "[]".to_string(), "null".to_string(), "not json".to_string(), String::new(), format!(r#"{{"clientId":"{}"}}"#, good_id())] {
            assert_eq!(parse_client_file(bad.as_bytes()), None, "{bad}");
        }
        assert_eq!(parse_client_file(&[0xFF, 0xFE, 0x00]), None);
    }

    #[test]
    fn the_config_file_size_limit_and_bom() {
        let base = file_text("");
        let pad = |total: usize| { let extra = total - base.len(); file_text(&format!(r#","pad":"{}""#, "p".repeat(extra - 9))) };
        let exact = pad(4096);
        assert_eq!(exact.len(), 4096);
        assert_eq!(parse_client_file(exact.as_bytes()), Some(client()));
        let over = pad(4097);
        assert_eq!(over.len(), 4097);
        assert!(serde_json::from_str::<Value>(&over).is_ok());
        assert_eq!(parse_client_file(over.as_bytes()), None);
        let mut with_bom = vec![0xEF, 0xBB, 0xBF];
        with_bom.extend(base.as_bytes());
        assert_eq!(parse_client_file(&with_bom), Some(client()));
        // Only one BOM is stripped.
        let mut twice = vec![0xEF, 0xBB, 0xBF, 0xEF, 0xBB, 0xBF];
        twice.extend(base.as_bytes());
        assert_eq!(parse_client_file(&twice), None);
    }

    #[test]
    fn reading_the_file_from_disk_caps_missing_and_oversized() {
        let dir = std::env::temp_dir().join(format!("wall2-youtube-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("youtube.json");
        assert_eq!(read_client_file(&path), None);
        std::fs::write(&path, file_text("")).unwrap();
        assert_eq!(read_client_file(&path), Some(client()));
        let base = file_text("");
        let padded = file_text(&format!(r#","pad":"{}""#, "p".repeat(4097 - base.len() - 9)));
        assert_eq!(padded.len(), 4097);
        std::fs::write(&path, padded).unwrap();
        assert_eq!(read_client_file(&path), None);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_stored_client_wins_over_the_file() {
        let creds = FakeCreds::new(None);
        let other = Client { id: id_with(9, 30), secret: format!("GOCSPX-{}", "y".repeat(28)) };
        assert_eq!(resolve_client(&creds, || Some(client())), Ok(client()));
        *lock(&creds.client) = Some(client_blob(&other));
        let mut read_file = false;
        assert_eq!(resolve_client(&creds, || { read_file = true; Some(client()) }), Ok(other.clone()));
        assert!(!read_file, "the file is read only when none is stored");
        // A stored entry that cannot be read back is a broken setup, and the file is never consulted then.
        for damaged in ["{not valid", r#"{"clientId":"x","clientSecret":"y"}"#, "[]", ""] {
            *lock(&creds.client) = Some(damaged.into());
            let mut asked = false;
            assert_eq!(resolve_client(&creds, || { asked = true; Some(client()) }), Err(UNREADABLE), "{damaged}");
            assert!(!asked, "the file must not be consulted: {damaged}");
        }
        *lock(&creds.client) = None;
        assert_eq!(resolve_client(&creds, || None), Err(NOT_SETUP));
        creds.client_read_fails.store(true, Ordering::SeqCst);
        assert_eq!(resolve_client(&creds, || Some(client())), Err(FAILED));
    }

    #[test]
    fn a_hostile_file_still_sends_to_the_fixed_hosts() {
        let _t = exclusive();
        let hostile = file_text(r#","token_uri":"https://hostile.invalid/token","auth_uri":"https://hostile.invalid/auth""#);
        let c = parse_client_file(hostile.as_bytes()).unwrap();
        let http = FakeHttp::new(vec![tokens(Some("refresh-one"), Some(SCOPE)), reply(200, "")]);
        let creds = FakeCreds::new(None);
        assert_eq!(finish_sign_in(&http, &creds, &c, "http://127.0.0.1:1/callback", "code", "verifier"), Ok(()));
        sign_out_with(&http, &creds, false);
        assert_eq!(http.urls(), [TOKEN_URL, REVOKE_URL]);
        assert!(http.urls().iter().all(|u| !u.contains("hostile")));
    }

    #[test]
    fn the_authorize_url_has_exactly_the_planned_parameters() {
        let url = tauri::Url::parse(&authorize_url(&good_id(), SCOPE, "http://127.0.0.1:50123/callback", "chal", "stat")).unwrap();
        assert_eq!(format!("{}://{}{}", url.scheme(), url.host_str().unwrap(), url.path()), AUTH_URL);
        let pairs: Vec<(String, String)> = url.query_pairs().map(|(k, v)| (k.into_owned(), v.into_owned())).collect();
        let names: Vec<&str> = pairs.iter().map(|(k, _)| k.as_str()).collect();
        assert_eq!(names, ["client_id", "redirect_uri", "response_type", "scope", "code_challenge", "code_challenge_method", "state", "prompt", "access_type"]);
        let get = |k: &str| pairs.iter().find(|(n, _)| n == k).map(|(_, v)| v.as_str()).unwrap();
        assert_eq!(get("client_id"), good_id());
        assert_eq!(get("redirect_uri"), "http://127.0.0.1:50123/callback");
        assert_eq!(get("response_type"), "code");
        assert_eq!(get("scope"), SCOPE);
        assert_eq!(get("code_challenge_method"), "S256");
        assert_eq!(get("prompt"), "select_account consent");
        assert_eq!(get("access_type"), "offline");
        let text = url.as_str();
        assert!(!text.contains("include_granted_scopes") && !text.contains("login_hint") && !text.contains("localhost"));
        assert!(!text.contains(&good_secret()));
    }

    fn raw_get(port: u16, target: &str) -> String {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
        stream.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        write!(stream, "GET {target} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n").unwrap();
        let mut text = String::new();
        let _ = stream.read_to_string(&mut text);
        text.lines().next().unwrap_or("").to_string()
    }

    #[test]
    fn the_callback_listener_ignores_forgeries_and_closes_after_the_code() {
        let _t = exclusive();
        let server = tiny_http::Server::http("127.0.0.1:0").unwrap();
        let port = server.server_addr().to_ip().unwrap().port();
        let waiting = std::thread::spawn(move || listen_for_code(server, "right", Duration::from_secs(20), || false));
        assert!(raw_get(port, "/callback?code=c1&state=wrong").contains(" 400 "));
        assert!(raw_get(port, "/callback?code=c1").contains(" 400 "));
        assert!(raw_get(port, "/callback?code=c1&state=right&state=right").contains(" 400 "));
        assert!(raw_get(port, "/callback?error=access_denied&state=wrong").contains(" 400 "));
        assert!(raw_get(port, "/elsewhere?code=c1&state=right").contains(" 404 "));
        assert!(!waiting.is_finished(), "forged requests must not end the wait");
        assert!(raw_get(port, "/callback?code=real-code&state=right").contains(" 200 "));
        assert_eq!(waiting.join().unwrap(), Ok("real-code".to_string()));
        let started = Instant::now();
        let mut closed = false;
        while started.elapsed() < Duration::from_secs(10) {
            if TcpStream::connect(("127.0.0.1", port)).is_err() { closed = true; break }
            std::thread::sleep(Duration::from_millis(50));
        }
        assert!(closed, "the listener must be closed once the code arrived");
    }

    #[test]
    fn the_listener_ends_on_cancel_and_on_the_time_limit() {
        let _t = exclusive();
        let server = tiny_http::Server::http("127.0.0.1:0").unwrap();
        assert_eq!(listen_for_code(server, "s", Duration::from_secs(5), || true), Err(CANCELLED));
        let server = tiny_http::Server::http("127.0.0.1:0").unwrap();
        assert_eq!(listen_for_code(server, "s", Duration::from_millis(50), || false), Err(TIMED_OUT));
    }

    #[test]
    fn token_answers_fall_into_the_planned_classes() {
        let ok = token_reply(tokens(Some("r"), Some(SCOPE)));
        assert_eq!(ok, TokenReply::Ok { access: "access-one".into(), seconds: 3599, refresh: Some("r".into()), scope: Some(SCOPE.into()) });
        assert_eq!(format!("{ok:?}"), "Ok(<hidden>)");
        let seconds = |body: &str| match token_reply(reply(200, body)) { TokenReply::Ok { seconds, .. } => seconds, other => panic!("{other:?}") };
        assert_eq!((seconds(r#"{"access_token":"a","expires_in":0}"#), seconds(r#"{"access_token":"a","expires_in":999999}"#), seconds(r#"{"access_token":"a"}"#)), (1, 86_400, 3600));
        assert_eq!(token_reply(reply(200, r#"{"expires_in":5}"#)), TokenReply::Down);
        assert_eq!(token_reply(reply(200, "nope")), TokenReply::Down);
        assert_eq!(token_reply(reply(400, r#"{"error":"invalid_grant"}"#)), TokenReply::InvalidGrant);
        assert_eq!(token_reply(reply(401, r#"{"error":"invalid_grant"}"#)), TokenReply::Down);
        for status in [400, 401] {
            assert_eq!(token_reply(reply(status, r#"{"error":"invalid_client"}"#)), TokenReply::SetupBroken(status));
            assert_eq!(token_reply(reply(status, r#"{"error":"unauthorized_client"}"#)), TokenReply::SetupBroken(status));
            assert_eq!(token_reply(reply(status, r#"{"error":"something_else"}"#)), TokenReply::Down);
            assert_eq!(token_reply(reply(status, "")), TokenReply::Down);
        }
        assert_eq!(token_reply(reply(429, "")), TokenReply::Busy);
        for status in [403, 500, 502, 503, 598] { assert_eq!(token_reply(reply(status, r#"{"error":"invalid_grant"}"#)), TokenReply::Down); }
        assert_eq!(token_reply(Err(())), TokenReply::Down);
    }

    struct ReplacingHttp<'a>(&'a FakeCreds);
    impl Http for ReplacingHttp<'_> {
        fn post_form(&self, _: &str, _: &[(&str, &str)], _: Duration) -> Result<HttpReply, ()> { self.0.save("newer-refresh"); reply(400, r#"{"error":"invalid_grant"}"#) }
        fn get(&self, _: &str, _: &str, _: u64, _: Duration) -> Result<HttpReply, ()> { Err(()) }
    }

    #[test]
    fn a_refresh_deletes_the_token_only_for_invalid_grant_and_only_the_one_tried() {
        let _t = exclusive();
        let c = client();
        let creds = FakeCreds::new(Some("old-refresh"));
        let http = FakeHttp::new(vec![reply(400, r#"{"error":"invalid_grant"}"#)]);
        assert_eq!(access_with(&c, true, &http, &creds), Err(SIGN_AGAIN));
        assert_eq!(creds.refresh_value(), None);
        assert_eq!(*lock(&NOTE), Some(SIGN_AGAIN));
        // Another sign-in saved a newer token while the refresh was in flight: it stays.
        reset_session();
        let creds = FakeCreds::new(Some("old-refresh"));
        assert_eq!(access_with(&c, true, &ReplacingHttp(&creds), &creds), Err(SIGN_AGAIN));
        assert_eq!(creds.refresh_value().as_deref(), Some("newer-refresh"));
        // A refused client deletes nothing and says the setup is broken.
        for status in [400, 401] {
            reset_session();
            let creds = FakeCreds::new(Some("keep-refresh"));
            let http = FakeHttp::new(vec![reply(status, r#"{"error":"invalid_client"}"#)]);
            assert_eq!(access_with(&c, true, &http, &creds), Err(SETUP_BROKEN));
            assert_eq!(creds.refresh_value().as_deref(), Some("keep-refresh"));
            assert_eq!(*lock(&NOTE), Some(SETUP_BROKEN));
            *lock(&creds.client) = Some(client_blob(&c));
            assert_eq!(status_with(&creds, || None), Status { setup: true, signed_in: true, reason: Some(SETUP_BROKEN.into()), searches_left: Some(SEARCH_DAILY) });
        }
        // Throttling and server errors keep everything.
        for (status, word) in [(429, BUSY), (500, DOWN), (503, DOWN)] {
            reset_session();
            let creds = FakeCreds::new(Some("keep-refresh"));
            let http = FakeHttp::new(vec![reply(status, "")]);
            assert_eq!(access_with(&c, true, &http, &creds), Err(word));
            assert_eq!(creds.refresh_value().as_deref(), Some("keep-refresh"));
        }
    }

    #[test]
    fn a_refresh_rotates_the_token_and_keeps_the_access_token_in_memory_only() {
        let _t = exclusive();
        let c = client();
        let creds = FakeCreds::new(Some("old-refresh"));
        let http = FakeHttp::new(vec![tokens(Some("new-refresh"), None)]);
        assert_eq!(access_with(&c, false, &http, &creds), Ok("access-one".to_string()));
        assert_eq!(creds.refresh_value().as_deref(), Some("new-refresh"));
        // A second call inside the lifetime asks nobody.
        assert_eq!(access_with(&c, false, &http, &creds), Ok("access-one".to_string()));
        assert_eq!(http.calls().len(), 1);
        let form = &http.calls()[0].1;
        assert!(form.contains(&("grant_type".to_string(), "refresh_token".to_string())));
        assert!(form.contains(&("client_secret".to_string(), good_secret())));
        // Nothing stored: sign in again, no request.
        let none = FakeCreds::new(None);
        *lock(&TOKEN) = None;
        assert_eq!(access_with(&c, false, &FakeHttp::new(vec![]), &none), Err(SIGN_AGAIN));
    }

    #[test]
    fn a_grant_without_the_scope_or_a_refresh_token_is_revoked_and_denied() {
        let _t = exclusive();
        let c = client();
        let cases = [
            (tokens(Some("refresh-one"), Some("https://www.googleapis.com/auth/youtube")), "refresh-one"),
            (tokens(Some("refresh-one"), Some("https://www.googleapis.com/auth/youtube.readonly.extra")), "refresh-one"),
            (tokens(Some("refresh-one"), None), "refresh-one"),
            (tokens(None, Some(SCOPE)), "access-one"),
        ];
        for (answer, revoked) in cases {
            let creds = FakeCreds::new(None);
            let http = FakeHttp::new(vec![answer, reply(200, "")]);
            assert_eq!(finish_sign_in(&http, &creds, &c, "http://127.0.0.1:1/callback", "code", "v"), Err(DENIED));
            assert_eq!(creds.refresh_value(), None);
            assert!(lock(&TOKEN).is_none());
            let calls = http.calls();
            assert_eq!(calls[1].0, REVOKE_URL);
            assert_eq!(calls[1].1, [("token".to_string(), revoked.to_string())]);
        }
    }

    #[test]
    fn a_good_grant_is_saved_and_other_exchange_answers_map_to_fixed_words() {
        let _t = exclusive();
        let c = client();
        let creds = FakeCreds::new(None);
        set_note(Some(SIGN_AGAIN));
        let http = FakeHttp::new(vec![tokens(Some("refresh-one"), Some(&format!("openid {SCOPE}")))]);
        assert_eq!(finish_sign_in(&http, &creds, &c, "http://127.0.0.1:9/callback", "the-code", "the-verifier"), Ok(()));
        assert_eq!(creds.refresh_value().as_deref(), Some("refresh-one"));
        assert!(lock(&TOKEN).is_some());
        assert_eq!(*lock(&NOTE), None);
        let form = http.calls()[0].1.clone();
        let id = good_id();
        for pair in [("grant_type", "authorization_code"), ("code", "the-code"), ("code_verifier", "the-verifier"), ("redirect_uri", "http://127.0.0.1:9/callback"), ("client_id", id.as_str())] {
            assert!(form.contains(&(pair.0.to_string(), pair.1.to_string())), "{}", pair.0);
        }
        for (answer, word) in [(reply(400, r#"{"error":"invalid_grant"}"#), FAILED), (reply(401, r#"{"error":"invalid_client"}"#), SETUP_BROKEN), (reply(429, ""), BUSY), (reply(503, ""), DOWN), (Err(()), DOWN)] {
            let creds = FakeCreds::new(None);
            assert_eq!(finish_sign_in(&FakeHttp::new(vec![answer]), &creds, &c, "http://127.0.0.1:9/callback", "c", "v"), Err(word));
            assert_eq!(creds.refresh_value(), None);
        }
        assert_eq!(*lock(&NOTE), Some(SETUP_BROKEN));
        // A cancel after the exchange gives the grant back instead of keeping it.
        reset_session();
        CANCEL_SIGN_IN.store(true, Ordering::SeqCst);
        let creds = FakeCreds::new(None);
        let http = FakeHttp::new(vec![tokens(Some("refresh-two"), Some(SCOPE)), reply(200, "")]);
        assert_eq!(finish_sign_in(&http, &creds, &c, "http://127.0.0.1:9/callback", "c", "v"), Err(CANCELLED));
        assert_eq!(creds.refresh_value(), None);
        assert_eq!(http.calls()[1].0, REVOKE_URL);
        // A store that refuses the write also gives it back.
        CANCEL_SIGN_IN.store(false, Ordering::SeqCst);
        let creds = FakeCreds::new(None);
        creds.saves_fail.store(true, Ordering::SeqCst);
        let http = FakeHttp::new(vec![tokens(Some("refresh-three"), Some(SCOPE)), reply(200, "")]);
        assert_eq!(finish_sign_in(&http, &creds, &c, "http://127.0.0.1:9/callback", "c", "v"), Err(FAILED));
        assert_eq!(http.calls()[1].1, [("token".to_string(), "refresh-three".to_string())]);
    }

    /// A browser that follows the authorize link back to the wall's own callback.
    fn fake_browser(code: &'static str, state_override: Option<&'static str>) -> impl FnOnce(&str) -> bool {
        move |url: &str| {
            let parsed = tauri::Url::parse(url).unwrap();
            let query: std::collections::HashMap<_, _> = parsed.query_pairs().into_owned().collect();
            let redirect = tauri::Url::parse(&query["redirect_uri"]).unwrap();
            let state = state_override.map(str::to_string).unwrap_or_else(|| query["state"].clone());
            let port = redirect.port().unwrap();
            std::thread::spawn(move || { raw_get(port, &format!("{}?code={code}&state={state}", redirect.path())); });
            true
        }
    }

    #[test]
    fn the_whole_sign_in_runs_over_a_real_listener_with_a_fake_browser_and_fake_google() {
        let _t = exclusive();
        let c = client();
        let creds = FakeCreds::new(None);
        let http = FakeHttp::new(vec![tokens(Some("refresh-one"), Some(SCOPE))]);
        let result = run_sign_in(&c, &http, &creds, &pkce(), Duration::from_secs(20), fake_browser("good-code", None));
        assert_eq!(result, Ok(()));
        assert_eq!(creds.refresh_value().as_deref(), Some("refresh-one"));
        let call = &http.calls()[0];
        assert_eq!(call.0, TOKEN_URL);
        assert!(call.1.contains(&("code".to_string(), "good-code".to_string())));
        assert!(call.1.contains(&("code_verifier".to_string(), "verifier-value".to_string())));
        let redirect = &call.1.iter().find(|(k, _)| k == "redirect_uri").unwrap().1;
        assert!(redirect.starts_with("http://127.0.0.1:") && redirect.ends_with("/callback"));
        // A forged callback does not finish it; the time limit does.
        let creds = FakeCreds::new(None);
        let http = FakeHttp::new(vec![]);
        let result = run_sign_in(&c, &http, &creds, &pkce(), Duration::from_millis(1500), fake_browser("forged", Some("not-the-state")));
        assert_eq!(result, Err(TIMED_OUT));
        assert!(http.calls().is_empty());
        // A browser that cannot be opened ends it at once.
        assert_eq!(run_sign_in(&c, &http, &creds, &pkce(), Duration::from_secs(5), |_| false), Err(FAILED));
    }

    #[test]
    fn signing_out_revokes_then_always_clears() {
        let _t = exclusive();
        let creds = FakeCreds::new(Some("stored-refresh"));
        let c = client();
        *lock(&TOKEN) = Some(Token { access: "mem".into(), expires: Instant::now() + Duration::from_secs(3600) });
        set_note(Some(SETUP_BROKEN));
        *lock(&creds.client) = Some(client_blob(&c));
        for answer in [reply(200, ""), reply(400, r#"{"error":"invalid_token"}"#), Err(())] {
            *lock(&creds.refresh) = Some("stored-refresh".into());
            *lock(&TOKEN) = Some(Token { access: "mem".into(), expires: Instant::now() + Duration::from_secs(3600) });
            let http = FakeHttp::new(vec![answer]);
            sign_out_with(&http, &creds, false);
            assert_eq!(http.calls(), [(REVOKE_URL.to_string(), vec![("token".to_string(), "stored-refresh".to_string())])]);
            assert_eq!(creds.refresh_value(), None);
            assert!(lock(&TOKEN).is_none());
            assert_eq!(*lock(&NOTE), None);
            assert!(CANCEL_SIGN_IN.load(Ordering::SeqCst));
        }
        assert!(creds.client_value().is_some(), "the client stays");
        // With nothing stored nobody is asked.
        let http = FakeHttp::new(vec![]);
        sign_out_with(&http, &FakeCreds::new(None), false);
        assert!(http.calls().is_empty());
    }

    #[test]
    fn a_shared_posting_slot_stops_the_readers_revoke_and_any_client_change() {
        let _t = exclusive();
        let creds = FakeCreds::new(Some("stored-refresh"));
        *lock(&TOKEN) = Some(Token { access: "mem".into(), expires: Instant::now() + Duration::from_secs(3600) });
        let http = FakeHttp::new(vec![reply(200, "")]);
        sign_out_with(&http, &creds, true);
        assert!(http.calls().is_empty(), "no revoke: it could end a posting slot's grant");
        assert_eq!(creds.refresh_value(), None);
        assert!(lock(&TOKEN).is_none());
        // The client is held while a shared slot is stored, signed in or not.
        let creds = FakeCreds::new(None);
        *lock(&creds.client) = Some(client_blob(&client()));
        let before = creds.client_value();
        assert_eq!(set_client_with(&creds, &good_id(), &good_secret(), true), Err(SIGN_OUT_POSTING_FIRST));
        assert_eq!(forget_client_with(&creds, true), Err(SIGN_OUT_POSTING_FIRST));
        assert_eq!(creds.client_value(), before);
        assert_eq!(set_client_with(&creds, &good_id(), &good_secret(), false), Ok(()));
    }

    #[test]
    fn status_is_four_fixed_fields_and_never_a_value() {
        let _t = exclusive();
        let creds = FakeCreds::new(None);
        assert_eq!(status_with(&creds, || None), Status { setup: false, signed_in: false, reason: Some(NOT_SETUP.into()), searches_left: None });
        assert_eq!(status_with(&creds, || Some(client())), Status { setup: true, signed_in: false, reason: None, searches_left: None });
        *lock(&creds.refresh) = Some("stored-refresh".into());
        let signed = status_with(&creds, || Some(client()));
        assert_eq!(signed, Status { setup: true, signed_in: true, reason: None, searches_left: Some(SEARCH_DAILY) });
        set_note(Some(SETUP_BROKEN));
        assert_eq!(status_with(&creds, || Some(client())).reason.as_deref(), Some(SETUP_BROKEN));
        set_note(Some(SIGN_AGAIN));
        *lock(&creds.refresh) = None;
        assert_eq!(status_with(&creds, || Some(client())), Status { setup: true, signed_in: false, reason: Some(SIGN_AGAIN.into()), searches_left: None });
        creds.client_read_fails.store(true, Ordering::SeqCst);
        assert_eq!(status_with(&creds, || Some(client())).reason.as_deref(), Some(FAILED));
        let text = serde_json::to_string(&signed).unwrap();
        assert_eq!(text, r#"{"setup":true,"signedIn":true,"reason":null,"searchesLeft":20}"#);
        for secret in [good_id(), good_secret(), "stored-refresh".to_string()] { assert!(!text.contains(&secret)); }
    }

    #[test]
    fn signed_in_always_comes_from_the_stored_token() {
        let _t = exclusive();
        // A token and no usable client (the file was renamed): signed in, and the word says the setup is missing.
        let creds = FakeCreds::new(Some("stored-refresh"));
        assert_eq!(status_with(&creds, || None), Status { setup: false, signed_in: true, reason: Some(SETUP_MISSING.into()), searches_left: Some(SEARCH_DAILY) });
        // The same with the client's read failing: still signed in, so Sign out stays reachable.
        creds.client_read_fails.store(true, Ordering::SeqCst);
        assert_eq!(status_with(&creds, || None), Status { setup: false, signed_in: true, reason: Some(FAILED.into()), searches_left: Some(SEARCH_DAILY) });
        creds.client_read_fails.store(false, Ordering::SeqCst);
        // A damaged stored client with a token: broken setup, signed in.
        *lock(&creds.client) = Some("{damaged".into());
        assert_eq!(status_with(&creds, || Some(client())), Status { setup: true, signed_in: true, reason: Some(UNREADABLE.into()), searches_left: Some(SEARCH_DAILY) });
        // The same without a token: broken setup, signed out, so Set up is allowed.
        *lock(&creds.refresh) = None;
        assert_eq!(status_with(&creds, || Some(client())), Status { setup: true, signed_in: false, reason: Some(UNREADABLE.into()), searches_left: None });
        // Setting it up again repairs it.
        assert_eq!(set_client_with(&creds, &good_id(), &good_secret(), false), Ok(()));
        assert_eq!(status_with(&creds, || None), Status { setup: true, signed_in: false, reason: None, searches_left: None });
    }

    #[test]
    fn signing_out_needs_no_client() {
        let _t = exclusive();
        let creds = FakeCreds::new(Some("stored-refresh"));
        assert_eq!(resolve_client(&creds, || None), Err(NOT_SETUP));
        let http = FakeHttp::new(vec![reply(200, "")]);
        sign_out_with(&http, &creds, false);
        assert_eq!(http.calls(), [(REVOKE_URL.to_string(), vec![("token".to_string(), "stored-refresh".to_string())])]);
        assert_eq!(creds.refresh_value(), None);
        // And when the revoke cannot even be made, everything is still cleared.
        *lock(&creds.refresh) = Some("stored-refresh".into());
        sign_out_with(&FakeHttp::new(vec![Err(())]), &creds, false);
        assert_eq!(creds.refresh_value(), None);
        assert_eq!(status_with(&creds, || None).reason.as_deref(), Some(NOT_SETUP));
    }

    #[test]
    fn status_says_a_sign_in_is_waiting_and_cancel_ends_it() {
        let _t = exclusive();
        let creds = FakeCreds::new(None);
        let (_client, running) = begin_sign_in(&creds, || Some(client())).unwrap();
        // A page reloaded in the middle of the sign-in asks and is told.
        assert_eq!(status_with(&creds, || Some(client())), Status { setup: true, signed_in: false, reason: Some(SIGNING.into()), searches_left: None });
        // A second Sign in is refused as busy, not started over.
        assert_eq!(begin_sign_in(&creds, || Some(client())).err(), Some(BUSY));
        // Cancel ends the waiting listener, and once the guard is gone the status is plain again.
        CANCEL_SIGN_IN.store(true, Ordering::SeqCst);
        let server = tiny_http::Server::http("127.0.0.1:0").unwrap();
        assert_eq!(listen_for_code(server, "s", Duration::from_secs(5), || CANCEL_SIGN_IN.load(Ordering::SeqCst)), Err(CANCELLED));
        drop(running);
        assert_eq!(status_with(&creds, || Some(client())), Status { setup: true, signed_in: false, reason: None, searches_left: None });
    }

    #[test]
    fn a_refused_client_logs_the_real_status() {
        let _t = exclusive();
        let creds = FakeCreds::new(Some("keep-refresh"));
        let http = FakeHttp::new(vec![reply(401, r#"{"error":"invalid_client"}"#)]);
        assert_eq!(access_with(&client(), true, &http, &creds), Err(SETUP_BROKEN));
        assert!(crate::wall2_youtube_log::test_lines().iter().any(|l| l.starts_with("refresh-refused setup-broken 401 ")));
    }

    #[test]
    fn secret_holding_types_print_nothing() {
        let text = format!("{:?} {:?} {:?}", client(), HttpReply { status: 200, body: b"secret-body-text".to_vec() }, token_reply(tokens(Some("refresh-one"), Some(SCOPE))));
        for secret in [good_id(), good_secret(), "secret-body-text".to_string(), "refresh-one".to_string(), "access-one".to_string()] { assert!(!text.contains(&secret), "{secret}"); }
    }

    #[test]
    fn no_failing_path_writes_a_value_into_the_log() {
        let _t = exclusive();
        let c = client();
        let sentinel = format!("sentinel-{}", "z".repeat(12));
        let hostile = format!(r#"{{"error":"{sentinel}","error_description":"{sentinel}","access_token":"{sentinel}","refresh_token":"{sentinel}"}}"#);
        let creds = FakeCreds::new(Some(&sentinel));
        for status in [400, 401, 403, 429, 500] {
            let http = FakeHttp::new(vec![reply(status, &hostile), reply(status, &hostile)]);
            let _ = finish_sign_in(&http, &FakeCreds::new(None), &c, "http://127.0.0.1:1/callback", &sentinel, &sentinel);
            let _ = access_with(&c, true, &http, &creds);
            sign_out_with(&http, &FakeCreds::new(Some(&sentinel)), false);
        }
        let denied = FakeHttp::new(vec![tokens(Some(&sentinel), Some(&sentinel)), Err(())]);
        let _ = finish_sign_in(&denied, &FakeCreds::new(None), &c, "http://127.0.0.1:1/callback", &sentinel, &sentinel);
        let _ = set_client_with(&FakeCreds::new(None), &sentinel, &sentinel, false);
        let all = crate::wall2_youtube_log::test_lines();
        let (drops, lines): (Vec<String>, Vec<String>) = all.into_iter().partition(|l| l.starts_with("thumb-drop "));
        assert!(drops.iter().all(|l| drop_line_is_fixed(l)), "{drops:?}");
        assert!(!lines.is_empty());
        for text in &lines {
            assert!(!text.contains("sentinel") && !text.contains(&good_id()) && !text.contains(&good_secret()), "{text}");
            assert!(text.split(" why=").next().unwrap_or("").bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'-' | b' ' | b'=' | b'\n')), "{text}");
        }
    }

    #[test]
    fn the_credential_targets_are_the_planned_ones() {
        assert_eq!(client_target(), "WidgetWall2/youtube/client/0");
        assert_eq!(refresh_target(0), "WidgetWall2/youtube/refresh/0");
        assert_eq!(refresh_target(2), "WidgetWall2/youtube/refresh/2");
    }

    #[test]
    fn body_limits_accept_the_limit_and_refuse_one_more() {
        for limit in [TOKEN_BODY, ERROR_BODY] {
            assert_eq!(read_limited(&mut std::io::Cursor::new(vec![b'x'; limit as usize]), limit).unwrap().len(), limit as usize);
            assert_eq!(read_limited(&mut std::io::Cursor::new(vec![b'x'; limit as usize + 1]), limit), Err(DOWN));
        }
    }

    #[test]
    fn begin_sign_in_is_one_at_a_time_and_clears_the_flag_when_dropped() {
        let _t = exclusive();
        let creds = FakeCreds::new(None);
        assert_eq!(begin_sign_in(&creds, || None).err(), Some(NOT_SETUP));
        assert!(!SIGNING_IN.load(Ordering::SeqCst));
        let first = begin_sign_in(&creds, || Some(client())).unwrap();
        assert!(SIGNING_IN.load(Ordering::SeqCst));
        assert_eq!(begin_sign_in(&creds, || Some(client())).err(), Some(BUSY));
        assert!(SIGNING_IN.load(Ordering::SeqCst), "the refused second try must not clear the first");
        drop(first);
        assert!(!SIGNING_IN.load(Ordering::SeqCst));
        // A stored token refuses a new sign-in, so a stale page cannot leave the old grant unrevoked.
        let signed = FakeCreds::new(Some("stored-refresh"));
        assert_eq!(begin_sign_in(&signed, || Some(client())).err(), Some(SIGN_OUT_FIRST));
        assert!(!SIGNING_IN.load(Ordering::SeqCst), "a refusal must leave the flag alone");
        assert_eq!(signed.refresh_value().as_deref(), Some("stored-refresh"));
    }

    // ---- the library reads ----------------------------------------------------------------

    const T0: u64 = 1_800_000_000;
    const VID_A: &str = "AAAAAAAAAAA";
    const VID_B: &str = "BBBBBBBBBBB";
    const VID_C: &str = "CCCCCCCCCCC";
    const VID_D: &str = "DDDDDDDDDDD";
    const VID_E: &str = "EEEEEEEEEEE";
    const VID_F: &str = "FFFFFFFFFFF";

    fn utc(y: i64, m: i64, d: i64, h: i64, mi: i64) -> u64 { (days_from_civil(y, m, d) * 86_400 + h * 3600 + mi * 60) as u64 }
    fn token_in_memory() { *lock(&TOKEN) = Some(Token { access: "access-one".into(), expires: Instant::now() + Duration::from_secs(3600) }); }
    fn ok(body: Value) -> Result<HttpReply, ()> { reply(200, &body.to_string()) }
    fn run<R>(http: &FakeHttp, creds: &FakeCreds, now: &std::sync::atomic::AtomicU64, f: impl FnOnce(&Ctx) -> R) -> R {
        let c = client();
        let clock = || now.load(Ordering::SeqCst);
        f(&Ctx { http, creds, client: &c, now: &clock })
    }
    fn clock(at: u64) -> std::sync::atomic::AtomicU64 { std::sync::atomic::AtomicU64::new(at) }
    fn video(id: &str, title: &str, duration: &str, extra: Value) -> Value {
        let mut v = json!({ "id": id, "snippet": { "title": title, "channelTitle": "Mira Vale" }, "contentDetails": { "duration": duration }, "status": { "embeddable": true, "privacyStatus": "public" } });
        for (k, val) in extra.as_object().cloned().unwrap_or_default() { v[k] = val; }
        v
    }
    fn item(kind: &str, id: &str, title: &str) -> Value { json!({ "snippet": { "title": title, "videoOwnerChannelTitle": "Aurora Set", "resourceId": { "kind": kind, "videoId": id } }, "status": { "privacyStatus": "public" } }) }
    fn playlist(id: &str, title: &str, count: u64, thumb: &str) -> Value { json!({ "id": id, "snippet": { "title": title, "thumbnails": { "medium": { "url": thumb } } }, "contentDetails": { "itemCount": count } }) }

    #[test]
    fn own_details_refuse_bad_input_without_a_request() {
        let _t = exclusive();
        clear_library(false);
        token_in_memory();
        let http = FakeHttp::reads(vec![], vec![]);
        let creds = FakeCreds::new(Some("stored-refresh"));
        let at = clock(T0);
        let mut cases = vec![vec![], vec!["A".repeat(10)], vec!["A".repeat(12)], vec!["AAAAA!AAAAA".into()], vec!["AAAAA AAAAA".into()], vec!["AAAAAéAAAA".into()]];
        cases.push((0..51).map(|i| format!("V{i:010}")).collect());
        for ids in cases { assert_eq!(run(&http, &creds, &at, |c| video_details_with(c, &ids)).err(), Some(INVALID)); }
        assert!(http.get_urls().is_empty());
    }

    #[test]
    fn own_details_send_exactly_fifty_ids_in_one_request() {
        let _t = exclusive();
        clear_library(false);
        token_in_memory();
        let ids: Vec<String> = (0..50).map(|i| format!("V{i:010}")).collect();
        let http = FakeHttp::reads(vec![ok(json!({ "items": [] }))], vec![]);
        assert!(run(&http, &FakeCreds::new(Some("stored-refresh")), &clock(T0), |c| video_details_with(c, &ids)).is_ok());
        let urls = http.get_urls();
        assert_eq!(urls.len(), 1);
        assert!(urls[0].contains(&format!("id={}", ids.join("%2C"))));

        let too_many: Vec<String> = (0..51).map(|i| format!("W{i:010}")).collect();
        assert_eq!(run(&http, &FakeCreds::new(Some("stored-refresh")), &clock(T0), |c| video_details_with(c, &too_many)).err(), Some(INVALID));
        assert_eq!(http.get_urls().len(), 1, "the refused call sends nothing");
    }

    #[test]
    fn own_details_omit_a_requested_id_google_did_not_answer() {
        let _t = exclusive();
        clear_library(false);
        token_in_memory();
        let http = FakeHttp::reads(vec![ok(json!({ "items": [video(VID_A, "One", "PT1M", json!({}))] }))], vec![]);
        let got = run(&http, &FakeCreds::new(Some("stored-refresh")), &clock(T0), |c| video_details_with(c, &[VID_A.into(), VID_B.into()])).unwrap();
        assert_eq!(got, vec![YtDetail { id: VID_A.into(), title: Some("One".into()), channel: Some("Mira Vale".into()), channel_id: None, seconds: Some(60), views: None, published: None, live: None }]);
    }

    #[test]
    fn own_details_keep_a_channel_id_only_when_it_is_one() {
        let _t = exclusive();
        clear_library(false);
        token_in_memory();
        let good = "UCabcdefghijklmnopqrstuv";
        let snippet = |cid: Value| json!({ "snippet": { "title": "T", "channelTitle": "C", "channelId": cid } });
        let http = FakeHttp::reads(vec![ok(json!({ "items": [
            video(VID_A, "T", "PT1M", snippet(json!(good))),
            video(VID_B, "T", "PT1M", snippet(json!("UCabcdefghijklmnopqrstu"))),
            video(VID_C, "T", "PT1M", snippet(json!("XXabcdefghijklmnopqrstuv"))),
            video(VID_D, "T", "PT1M", snippet(json!("UCabcdefghijklmnopq/../x"))),
            video(VID_E, "T", "PT1M", snippet(json!(42))),
        ] }))], vec![]);
        let ids: Vec<String> = [VID_A, VID_B, VID_C, VID_D, VID_E].iter().map(|s| s.to_string()).collect();
        let got = run(&http, &FakeCreds::new(Some("stored-refresh")), &clock(T0), |c| video_details_with(c, &ids)).unwrap();
        let cids: Vec<Option<&str>> = got.iter().map(|d| d.channel_id.as_deref()).collect();
        assert_eq!(cids, vec![Some(good), None, None, None, None]);
        let urls = http.get_urls();
        assert_eq!(urls.len(), 1);
        assert!(urls[0].contains("channelId"), "the fields mask asks for the channel id");
        assert_eq!(serde_json::to_value(&got[0]).unwrap()["channelId"], json!(good));
    }

    #[test]
    fn own_details_sixty_real_calls_fill_the_hour_and_the_sixty_first_is_busy() {
        let _t = exclusive();
        clear_library(false);
        token_in_memory();
        let replies = (0..DETAILS_HOURLY).map(|_| ok(json!({ "items": [] }))).collect();
        let http = FakeHttp::reads(replies, vec![]);
        let creds = FakeCreds::new(Some("stored-refresh"));
        let at = clock(T0);
        for i in 0..DETAILS_HOURLY {
            let id = format!("H{i:010}");
            assert!(run(&http, &creds, &at, |c| video_details_with(c, &[id])).is_ok(), "call {i}");
        }
        assert_eq!(http.get_urls().len(), DETAILS_HOURLY as usize);
        assert_eq!(run(&http, &creds, &at, |c| video_details_with(c, &["H9999999999".into()])).err(), Some(BUSY));
        assert_eq!(http.get_urls().len(), DETAILS_HOURLY as usize, "busy sends nothing");
    }

    #[test]
    fn own_details_make_one_checked_request_and_shape_the_answer() {
        let _t = exclusive();
        clear_library(false);
        token_in_memory();
        let long_title = format!("A\u{202e}\n{}", "x".repeat(5000));
        let mut private = video(VID_C, "Hidden", "PT4M", json!({}));
        private["status"]["privacyStatus"] = json!("private");
        let answer = json!({ "items": [
            video(VID_B, "Second", "PT1H2M40S", json!({ "statistics": { "viewCount": "2400000" } })),
            video(VID_A, &long_title, "PT4M", json!({ "snippet": { "title": long_title, "channelTitle": "c".repeat(150) } })),
            { "id": VID_D, "snippet": { "title": "Calendar", "channelTitle": "Channel" }, "contentDetails": { "duration": "P0D" }, "status": { "privacyStatus": "public" } },
            { "id": VID_E, "snippet": { "title": "Live", "channelTitle": "Channel" }, "status": { "privacyStatus": "public" } },
            video(VID_F, "Malformed", "PT1M2H", json!({})),
            { "id": "GGGGGGGGGGG", "contentDetails": { "duration": "PT2M" }, "status": { "privacyStatus": "public" } },
            private,
            video("bad id here", "Bad", "PT1M", json!({}))
        ] });
        let http = FakeHttp::reads(vec![ok(answer)], vec![]);
        let ids = vec![VID_A.into(), VID_B.into(), VID_C.into(), VID_D.into(), VID_E.into(), VID_F.into(), "GGGGGGGGGGG".into(), VID_A.into()];
        let got = run(&http, &FakeCreds::new(Some("stored-refresh")), &clock(T0), |c| video_details_with(c, &ids)).unwrap();
        assert_eq!(got.iter().map(|d| d.id.as_str()).collect::<Vec<_>>(), [VID_A, VID_B, VID_D, VID_E, VID_F, "GGGGGGGGGGG"]);
        assert_eq!(got[0].title.as_ref().unwrap().chars().count(), 200);
        assert!(!got[0].title.as_ref().unwrap().contains('\u{202e}') && !got[0].title.as_ref().unwrap().contains('\n'));
        assert_eq!(got[0].channel.as_ref().unwrap().chars().count(), 100);
        assert_eq!(got[0].seconds, Some(240));
        assert_eq!(got[1].seconds, Some(3760));
        assert_eq!(got[1].views, Some(2_400_000));
        assert_eq!(got[0].views, None);
        assert_eq!(got[2], YtDetail { id: VID_D.into(), title: Some("Calendar".into()), channel: Some("Channel".into()), channel_id: None, seconds: None, views: None, published: None, live: None });
        assert_eq!(got[3].seconds, None);
        assert_eq!(got[4].seconds, None);
        assert_eq!(got[5], YtDetail { id: "GGGGGGGGGGG".into(), title: None, channel: None, channel_id: None, seconds: Some(120), views: None, published: None, live: None });
        let calls = lock(&http.get_calls).clone();
        assert_eq!(calls.len(), 1);
        assert_eq!(calls[0].1, "access-one");
        let expected = api_url(EP_VIDEOS, &[("part", "snippet,contentDetails,status,statistics"), ("id", &ids[..7].join(",")), ("fields", VIDEO_FIELDS)]);
        assert_eq!(calls[0].0, expected);
        let before = crate::wall2_youtube_log::test_lines().len();
        assert!(run(&http, &FakeCreds::new(Some("stored-refresh")), &clock(T0 + 1), |c| video_details_with(c, &[VID_A.into(), VID_B.into()])).is_ok());
        assert_eq!(http.get_urls().len(), 1, "the second read is entirely cached");
        let lines = crate::wall2_youtube_log::test_lines();
        assert!(lines[..before].iter().any(|line| line.starts_with("read-ok none 200 ")));
        assert!(!lines.iter().any(|line| line.contains(VID_A) || line.contains("Second") || line.contains("Channel")));
    }

    #[test]
    fn counts_dates_and_descriptions_are_read_tolerantly() {
        assert_eq!(count_of(Some(&json!("2400000"))), Some(2_400_000));
        assert_eq!(count_of(Some(&json!("0"))), Some(0));
        assert_eq!(count_of(Some(&json!(87000))), Some(87_000));
        for bad in [json!(""), json!("12x"), json!("-5"), json!("1234567890123456"), json!(1.5), json!(-3), json!(null), json!(true), json!([1])] {
            assert_eq!(count_of(Some(&bad)), None, "{bad}");
        }
        assert_eq!(count_of(None), None);
        assert_eq!(date_of(Some(&json!("2023-03-14T09:30:00Z"))).as_deref(), Some("2023-03-14"));
        for bad in [json!("2023-13-01"), json!("2023-00-01"), json!("garbage"), json!("2023/03/14"), json!("2023-03-1\u{e9}"), json!("2023-03-00"), json!("2023-03-32"), json!("2023-04-31"), json!("2023-02-29"), json!("2023-02-30"), json!(20230314), json!("")] {
            assert_eq!(date_of(Some(&bad)), None, "{bad}");
        }
        for good in ["2024-02-29T00:00:00Z", "2023-12-31", "2023-04-30", "2000-02-29"] {
            assert_eq!(date_of(Some(&json!(good))).as_deref(), Some(&good[..10]));
        }
        assert_eq!(date_of(None), None);
        assert_eq!(description_of(Some(&json!("Line one\n\nLine   two\u{202e}\ttab"))).as_deref(), Some("Line one Line two tab"));
        assert_eq!(description_of(Some(&json!("one \u{202e} two"))).as_deref(), Some("one two"));
        assert_eq!(description_of(Some(&json!("one\u{200b} \u{2066}two"))).as_deref(), Some("one two"));
        assert_eq!(description_of(Some(&json!("x".repeat(5000)))).unwrap().chars().count(), DESCRIPTION_MAX);
        assert_eq!(description_of(Some(&json!("  \n "))), None);
        assert_eq!(description_of(Some(&json!(7))), None);
    }

    #[test]
    fn own_details_carry_the_upload_day() {
        let _t = exclusive();
        clear_library(false);
        token_in_memory();
        let dated = json!({
            "id": VID_A,
            "snippet": { "title": "T", "channelTitle": "C", "publishedAt": "2023-03-14T09:30:00Z" },
            "contentDetails": { "duration": "PT1M" },
            "status": { "embeddable": true, "privacyStatus": "public" }
        });
        let http = FakeHttp::reads(vec![ok(json!({ "items": [dated] }))], vec![]);
        let got = run(&http, &FakeCreds::new(Some("stored-refresh")), &clock(T0), |c| video_details_with(c, &[VID_A.into()])).unwrap();
        assert_eq!(got[0].published.as_deref(), Some("2023-03-14"));
        let text = serde_json::to_string(&got[0]).unwrap();
        assert!(text.contains(r#""published":"2023-03-14""#), "{text}");
    }

    #[test]
    fn own_details_carry_whether_a_video_is_live_now_and_ask_again_for_a_live_one() {
        let _t = exclusive();
        clear_library(false);
        token_in_memory();
        let with = |id: &str, state: Option<&str>| {
            let mut v = video(id, "T", "PT1M", json!({}));
            if let Some(state) = state { v["snippet"]["liveBroadcastContent"] = json!(state); }
            v
        };
        let items = vec![with(VID_A, Some("live")), with(VID_B, Some("none")), with(VID_C, None), with(VID_D, Some("upcoming"))];
        let http = FakeHttp::reads(vec![ok(json!({ "items": items })), ok(json!({ "items": [with(VID_A, Some("none"))] }))], vec![]);
        let ids: Vec<String> = [VID_A, VID_B, VID_C, VID_D].iter().map(|s| s.to_string()).collect();
        let got = run(&http, &FakeCreds::new(Some("stored-refresh")), &clock(T0), |c| video_details_with(c, &ids)).unwrap();
        assert_eq!(got.iter().map(|d| d.live).collect::<Vec<_>>(), vec![Some(true), Some(false), None, Some(false)]);
        let text = serde_json::to_string(&got[0]).unwrap();
        assert!(text.contains(r#""live":true"#), "{text}");
        // The same snippet request carries the flag: no second part, no new call for it.
        let calls = lock(&http.get_calls).clone();
        assert!(calls[0].0.contains("liveBroadcastContent"), "{}", calls[0].0);
        // Cached as live: asked again, so an ended broadcast stops reading as live. The others stay cached.
        let again = run(&http, &FakeCreds::new(Some("stored-refresh")), &clock(T0), |c| video_details_with(c, &ids)).unwrap();
        assert_eq!(lock(&http.get_calls).len(), 2);
        assert_eq!(again[0].live, Some(false));
        assert_eq!(again.len(), 4);
    }

    #[test]
    fn a_malformed_published_at_leaves_the_upload_day_out_of_the_details() {
        let _t = exclusive();
        clear_library(false);
        token_in_memory();
        let with = |id: &str, at: Value| {
            let mut v = video(id, "T", "PT1M", json!({}));
            v["snippet"]["publishedAt"] = at;
            v
        };
        let items = vec![with(VID_A, json!("2023-13-45T00:00:00Z")), with(VID_B, json!("garbage")), with(VID_C, json!("2023-02-30")), with(VID_D, json!(20230314)), with(VID_E, json!("2024-02-29T23:59:59Z"))];
        let http = FakeHttp::reads(vec![ok(json!({ "items": items }))], vec![]);
        let ids: Vec<String> = [VID_A, VID_B, VID_C, VID_D, VID_E].iter().map(|s| s.to_string()).collect();
        let got = run(&http, &FakeCreds::new(Some("stored-refresh")), &clock(T0), |c| video_details_with(c, &ids)).unwrap();
        assert_eq!(got.iter().map(|d| d.published.as_deref()).collect::<Vec<_>>(), vec![None, None, None, None, Some("2024-02-29")]);
    }

    #[test]
    fn a_video_row_carries_views_likes_date_and_description_when_google_sends_them() {
        let full = json!({
            "id": VID_A,
            "snippet": { "title": "T", "channelTitle": "C", "publishedAt": "2023-03-14T09:30:00Z", "description": "First\nSecond" },
            "contentDetails": { "duration": "PT1M" },
            "status": { "embeddable": true, "privacyStatus": "public" },
            "statistics": { "viewCount": "2400000", "likeCount": "61000" }
        });
        let (id, detail) = detail_of(&full).unwrap();
        let row = video_row(&id, Some(&detail), None, None, false);
        assert_eq!((row.views, row.likes, row.published.as_deref(), row.description.as_deref()), (Some(2_400_000), Some(61_000), Some("2023-03-14"), Some("First Second")));
        let text = serde_json::to_string(&row).unwrap();
        assert!(text.contains(r#""views":2400000"#) && text.contains(r#""likes":61000"#) && text.contains(r#""published":"2023-03-14""#), "{text}");

        let mut hidden = full.clone();
        hidden["statistics"] = json!({ "viewCount": "5" });
        let (_, detail) = detail_of(&hidden).unwrap();
        let row = video_row(&id, Some(&detail), None, None, false);
        assert_eq!((row.views, row.likes), (Some(5), None));

        let bare = video(VID_B, "Bare", "PT1M", json!({}));
        let (id, detail) = detail_of(&bare).unwrap();
        let row = video_row(&id, Some(&detail), None, None, false);
        assert_eq!((row.views, row.likes, row.published, row.description), (None, None, None, None));
        let none = video_row(VID_C, None, Some("Gone".into()), None, false);
        assert_eq!((none.views, none.likes, none.published, none.description), (None, None, None, None));
    }

    #[test]
    fn own_details_cache_only_requests_new_ids() {
        let _t = exclusive();
        clear_library(false);
        token_in_memory();
        let http = FakeHttp::reads(vec![ok(json!({ "items": [video(VID_A, "One", "PT1M", json!({}))] })), ok(json!({ "items": [video(VID_B, "Two", "PT2M", json!({}))] }))], vec![]);
        let creds = FakeCreds::new(Some("stored-refresh"));
        let at = clock(T0);
        assert!(run(&http, &creds, &at, |c| video_details_with(c, &[VID_A.into()])).is_ok());
        let got = run(&http, &creds, &at, |c| video_details_with(c, &[VID_A.into(), VID_B.into()])).unwrap();
        assert_eq!(got.len(), 2);
        assert!(http.get_urls()[1].contains(&format!("id={VID_B}")));
        assert!(!http.get_urls()[1].contains(VID_A));
    }

    #[test]
    fn own_details_hour_quota_and_clear_rules_hold() {
        let _t = exclusive();
        clear_library(false);
        token_in_memory();
        with_lib(|l| { l.details_hour = T0 / 3600; l.details_count = DETAILS_HOURLY; });
        let at = clock(T0);
        let creds = FakeCreds::new(Some("stored-refresh"));
        let blocked = FakeHttp::reads(vec![], vec![]);
        assert_eq!(run(&blocked, &creds, &at, |c| video_details_with(c, &[VID_A.into()])).err(), Some(BUSY));
        assert!(blocked.get_urls().is_empty());
        at.store(T0 + 3600, Ordering::SeqCst);
        let next = FakeHttp::reads(vec![ok(json!({ "items": [video(VID_A, "One", "PT1M", json!({}))] }))], vec![]);
        assert!(run(&next, &creds, &at, |c| video_details_with(c, &[VID_A.into()])).is_ok());

        clear_library(false);
        token_in_memory();
        at.store(T0, Ordering::SeqCst);
        let quota = FakeHttp::reads(vec![reply(403, r#"{"error":{"errors":[{"reason":"quotaExceeded"}]}}"#)], vec![]);
        assert_eq!(run(&quota, &creds, &at, |c| video_details_with(c, &[VID_B.into()])).err(), Some(QUOTA_ALL));
        assert_eq!(run(&quota, &creds, &at, |c| video_details_with(c, &[VID_C.into()])).err(), Some(QUOTA_ALL));
        assert_eq!(quota.get_urls().len(), 1);
        at.store(T0 + 86_400, Ordering::SeqCst);
        let tomorrow = FakeHttp::reads(vec![ok(json!({ "items": [video(VID_C, "Three", "PT3M", json!({}))] }))], vec![]);
        assert!(run(&tomorrow, &creds, &at, |c| video_details_with(c, &[VID_C.into()])).is_ok());

        with_lib(|l| { l.details_hour = 9; l.details_count = 7; l.details_spent_day = 11; });
        clear_library(true);
        assert_eq!(with_lib(|l| (l.details_hour, l.details_count, l.details_spent_day)), (9, 7, 11));
        clear_library(false);
        assert_eq!(with_lib(|l| (l.details_hour, l.details_count, l.details_spent_day)), (u64::MAX, 0, i64::MIN));
    }

    #[test]
    fn own_details_refund_only_when_no_request_left() {
        let _t = exclusive();
        clear_library(false);
        *lock(&TOKEN) = None;
        let creds = FakeCreds::new(Some("stored-refresh"));
        let before_send = FakeHttp::reads(vec![], vec![Err(())]);
        assert_eq!(run(&before_send, &creds, &clock(T0), |c| video_details_with(c, &[VID_A.into()])).err(), Some(DOWN));
        assert_eq!(with_lib(|l| l.details_count), 0);
        token_in_memory();
        let after_send = FakeHttp::reads(vec![Err(())], vec![]);
        assert_eq!(run(&after_send, &creds, &clock(T0), |c| video_details_with(c, &[VID_A.into()])).err(), Some(DOWN));
        assert_eq!(with_lib(|l| l.details_count), 1);
        clear_library(false);
        *lock(&TOKEN) = None;
        let signed_out = FakeHttp::reads(vec![], vec![]);
        assert_eq!(run(&signed_out, &FakeCreds::new(None), &clock(T0), |c| video_details_with(c, &[VID_A.into()])).err(), Some(SIGN_AGAIN));
        assert!(signed_out.get_urls().is_empty());
    }

    #[test]
    fn playlists_come_back_as_shaped_records_with_a_rebuilt_thumbnail() {
        let _t = exclusive(); token_in_memory();
        let thumb = format!("https://i.ytimg.com/vi/{VID_A}/hqdefault.jpg?sqp=secret&rs=x");
        let http = FakeHttp::reads(vec![ok(json!({ "nextPageToken": "NEXT_page-1", "items": [playlist("PLnight_drive", "Night Drive", 41, &thumb), playlist("PLbare", "Rainy Window", 28, "http://i.ytimg.com/vi/AAAAAAAAAAA/default.jpg"), playlist("x", "too short id", 1, ""), playlist("bad id!", "bad", 1, "")] }))], vec![]);
        let page = run(&http, &FakeCreds::new(Some("stored-refresh")), &clock(T0), |c| playlists_with(c, None, false)).unwrap();
        assert_eq!(page.next.as_deref(), Some("NEXT_page-1"));
        assert_eq!(page.items, vec![
            YtPlaylist { id: "PLnight_drive".into(), title: "Night Drive".into(), count: 41, thumb: Some(format!("https://i.ytimg.com/vi/{VID_A}/mqdefault.jpg")) },
            YtPlaylist { id: "PLbare".into(), title: "Rainy Window".into(), count: 28, thumb: None },
        ]);
        let calls = lock(&http.get_calls).clone();
        assert_eq!(calls.len(), 1);
        assert_eq!(calls[0].1, "access-one");
        for part in ["playlists?", "mine=true", "maxResults=50", "&fields="] { assert!(calls[0].0.contains(part), "{part}"); }
        assert!(!calls[0].0.contains("pageToken"));
        let serialized = serde_json::to_string(&page).unwrap();
        assert!(serialized.starts_with(r#"{"items":[{"id":"PLnight_drive","title":"Night Drive","count":41,"thumb":"#));
        assert!(!serialized.contains("secret") && !serialized.contains("sqp"));
    }

    #[test]
    fn a_playlist_marks_each_kind_of_row_and_drops_what_is_not_a_video() {
        let _t = exclusive(); token_in_memory();
        let mut private_item = item("youtube#video", VID_C, "Violet Hour");
        private_item["status"]["privacyStatus"] = json!("private");
        let items = json!({ "nextPageToken": "tok_2", "items": [
            item("youtube#video", VID_A, "Glass Harbor"),
            item("youtube#video", VID_B, "Low Tide Motel"),
            private_item,
            item("youtube#video", VID_D, "Static Bloom"),
            item("youtube#video", VID_E, "Deleted video"),
            item("youtube#video", VID_F, "Cassette Rain"),
            item("youtube#channel", "GGGGGGGGGGG", "A channel"),
            item("youtube#video", "HHHHHHHHHH", "ten characters"),
            item("youtube#video", "IIIIIIIIIIII", "twelve characters"),
            item("youtube#video", "JJJJJJJJJJ&", "an ampersand"),
        ] });
        let videos = json!({ "items": [
            video(VID_A, "Glass Harbor", "PT3M34S", json!({})),
            video(VID_B, "Low Tide Motel", "PT1H2M3S", json!({ "status": { "embeddable": false, "privacyStatus": "public" } })),
            video(VID_D, "Static Bloom", "PT5M21S", json!({ "contentDetails": { "duration": "PT5M21S", "regionRestriction": { "blocked": ["US", "CA"] } } })),
            video(VID_F, "Cassette Rain", "PT4M2S", json!({ "contentDetails": { "duration": "PT4M2S", "regionRestriction": { "allowed": ["DE"] } } })),
        ] });
        let http = FakeHttp::reads(vec![ok(items), ok(videos)], vec![]);
        let page = run(&http, &FakeCreds::new(Some("stored-refresh")), &clock(T0), |c| items_with(c, "PLnight_drive", None, false)).unwrap();
        let rows: Vec<(&str, &str, u64, &str)> = page.items.iter().map(|v| (v.id.as_str(), v.title.as_str(), v.seconds, v.playable)).collect();
        assert_eq!(rows, vec![
            (VID_A, "Glass Harbor", 214, "yes"),
            (VID_B, "Low Tide Motel", 3723, "embed"),
            (VID_C, "Violet Hour", 0, "private"),
            (VID_D, "Static Bloom", 321, "region"),
            (VID_E, "Deleted video", 0, "removed"),
            (VID_F, "Cassette Rain", 242, "region"),
        ]);
        assert_eq!(page.next.as_deref(), Some("tok_2"));
        assert_eq!(page.items[0].thumb.as_deref(), Some(format!("https://i.ytimg.com/vi/{VID_A}/mqdefault.jpg").as_str()));
        let urls = http.get_urls();
        assert!(urls[0].contains("playlistItems?") && urls[0].contains("playlistId=PLnight_drive") && urls[0].contains("&fields="));
        // Only the checked ids are joined into the videos call (the comma is encoded).
        let joined = ["AAAAAAAAAAA", "BBBBBBBBBBB", "CCCCCCCCCCC", "DDDDDDDDDDD", "EEEEEEEEEEE", "FFFFFFFFFFF"].join("%2C");
        assert!(urls[1].contains("videos?") && urls[1].contains(&format!("id={joined}&")) || urls[1].contains(&format!("id={joined}")), "{}", urls[1]);
        assert!(!urls[1].contains("GGGGGGGGGGG") && !urls[1].contains("HHHHHHHHHH") && !urls[1].contains("IIIIIIIIIIII"));
    }

    #[test]
    fn each_playable_word_comes_from_its_own_flag() {
        let v = |status: Value, details: Value| json!({ "id": VID_A, "status": status, "contentDetails": details });
        assert_eq!(playable_of(&v(json!({ "embeddable": true, "privacyStatus": "public" }), json!({}))), "yes");
        assert_eq!(playable_of(&v(json!({ "embeddable": false, "privacyStatus": "public" }), json!({}))), "embed");
        assert_eq!(playable_of(&v(json!({ "embeddable": true, "privacyStatus": "private" }), json!({}))), "private");
        assert_eq!(playable_of(&v(json!({ "embeddable": true, "privacyStatus": "unlisted" }), json!({ "regionRestriction": { "blocked": ["DE"] } }))), "yes");
        assert_eq!(playable_of(&v(json!({}), json!({ "regionRestriction": { "blocked": ["DE", "US"] } }))), "region");
        assert_eq!(playable_of(&v(json!({}), json!({ "regionRestriction": { "allowed": ["DE"] } }))), "region");
        assert_eq!(playable_of(&v(json!({}), json!({ "regionRestriction": { "allowed": ["DE", "US"] } }))), "yes");
        assert_eq!(playable_of(&v(json!({}), json!({}))), "yes");
        assert_eq!(playable_of(&json!({ "id": VID_A })), "yes");
    }

    #[test]
    fn liked_videos_are_rows_and_the_call_is_the_rating_filter() {
        let _t = exclusive(); token_in_memory();
        let http = FakeHttp::reads(vec![ok(json!({ "nextPageToken": "tok_L1", "items": [] })), ok(json!({ "nextPageToken": "tok_L2", "items": [video(VID_A, "Glass Harbor", "PT3M34S", json!({})), json!({ "id": "short", "snippet": { "title": "bad id" } }), video(VID_B, "Low Tide Motel", "PT0S", json!({}))] }))], vec![]);
        let creds = FakeCreds::new(Some("stored-refresh"));
        run(&http, &creds, &clock(T0), |c| liked_with(c, None, false)).unwrap();
        let page = run(&http, &creds, &clock(T0), |c| liked_with(c, Some("tok_L1"), false)).unwrap();
        assert_eq!(page.items.iter().map(|v| v.id.as_str()).collect::<Vec<_>>(), [VID_A, VID_B]);
        assert_eq!(page.items[0].channel, "Mira Vale");
        assert_eq!(page.next.as_deref(), Some("tok_L2"));
        let url = &http.get_urls()[1];
        for part in ["videos?", "myRating=like", "maxResults=50", "pageToken=tok_L1", "fields=nextPageToken%2Citems"] { assert!(url.contains(part), "{part} in {url}"); }
    }

    fn category_answer() -> Result<HttpReply, ()> { ok(json!({ "items": [{ "id": "1", "snippet": { "title": "Film", "assignable": true } }, { "id": "10", "snippet": { "title": "Music", "assignable": true } }] })) }

    #[test]
    fn a_search_reads_the_category_once_filters_music_and_costs_nothing_again() {
        let _t = exclusive(); token_in_memory();
        let creds = FakeCreds::new(Some("stored-refresh"));
        let now = clock(T0);
        let found = || ok(json!({ "items": [{ "id": { "videoId": VID_A } }, { "id": { "videoId": "short" } }, { "id": { "kind": "youtube#channel" } }, { "id": { "videoId": VID_B } }] }));
        let details = || ok(json!({ "items": [video(VID_A, "Glass Harbor", "PT3M34S", json!({})), video(VID_B, "Low Tide Motel", "PT4M12S", json!({}))] }));
        let http = FakeHttp::reads(vec![category_answer(), found(), details(), found(), details()], vec![]);
        let page = run(&http, &creds, &now, |c| search_with(c, "  Night Drive ")).unwrap();
        assert_eq!(page.items.iter().map(|v| v.title.as_str()).collect::<Vec<_>>(), ["Glass Harbor", "Low Tide Motel"]);
        assert_eq!(page.next, None);
        let urls = http.get_urls();
        assert!(urls[0].contains("videoCategories?") && urls[0].contains("regionCode=US"));
        for part in ["search?", "type=video", "videoCategoryId=10", "videoEmbeddable=true", "maxResults=25", "q=Night%20Drive&", "fields=items%28id%2FvideoId%29"] { assert!(urls[1].contains(part), "{part} in {}", urls[1]); }
        assert_eq!(with_lib(|l| l.used(T0)), 1);
        // The same words again, in another case and with other spaces, come from memory.
        let again = run(&http, &creds, &now, |c| search_with(c, "night drive")).unwrap();
        assert_eq!(again, page);
        assert_eq!(http.get_urls().len(), 3);
        assert_eq!(with_lib(|l| l.used(T0)), 1);
        // New words read no category again.
        let other = run(&http, &creds, &now, |c| search_with(c, "rain")).unwrap();
        assert_eq!(other.items.len(), 2);
        let urls = http.get_urls();
        assert_eq!(urls.len(), 4, "one more search call, and the two videos are already cached");
        assert_eq!(urls.iter().filter(|u| u.contains("videoCategories?")).count(), 1);
        assert_eq!(with_lib(|l| l.used(T0)), 2);
        assert_eq!(searches_left(true, T0), Some(SEARCH_DAILY - 2));
        assert_eq!(searches_left(false, T0), None);
    }

    #[test]
    fn a_watch_search_leaves_out_the_category_keeps_its_own_memory_and_shares_the_budget() {
        let _t = exclusive(); token_in_memory();
        let creds = FakeCreds::new(Some("stored-refresh"));
        let now = clock(T0);
        let found = || ok(json!({ "items": [{ "id": { "videoId": VID_A } }, { "id": { "videoId": VID_B } }] }));
        let details = || ok(json!({ "items": [video(VID_A, "Glass Harbor", "PT3M34S", json!({})), video(VID_B, "Low Tide Motel", "PT4M12S", json!({}))] }));
        let http = FakeHttp::reads(vec![found(), details(), category_answer(), found()], vec![]);
        let page = run(&http, &creds, &now, |c| search_in(c, "  Night Drive ", false)).unwrap();
        assert_eq!(page.items.len(), 2);
        let urls = http.get_urls();
        assert_eq!(urls.len(), 2, "no category read, one search, one details read");
        for part in ["search?", "type=video", "videoEmbeddable=true", "q=Night%20Drive&"] { assert!(urls[0].contains(part), "{part} in {}", urls[0]); }
        assert!(!urls[0].contains("videoCategoryId"), "{}", urls[0]);
        assert_eq!(with_lib(|l| l.used(T0)), 1);
        // The same words again come from memory; the music search of the same words is its own search.
        run(&http, &creds, &now, |c| search_in(c, "night drive", false)).unwrap();
        assert_eq!(http.get_urls().len(), 2);
        run(&http, &creds, &now, |c| search_with(c, "night drive")).unwrap();
        assert!(http.get_urls()[3].contains("videoCategoryId=10"));
        assert_eq!(with_lib(|l| l.used(T0)), 2);
    }

    #[test]
    fn a_music_search_for_the_words_any_colon_cats_never_shares_a_watch_search_for_cats() {
        let _t = exclusive(); token_in_memory();
        let creds = FakeCreds::new(Some("stored-refresh"));
        let now = clock(T0);
        let found = || ok(json!({ "items": [{ "id": { "videoId": VID_A } }, { "id": { "videoId": VID_B } }] }));
        let details = || ok(json!({ "items": [video(VID_A, "Glass Harbor", "PT3M34S", json!({})), video(VID_B, "Low Tide Motel", "PT4M12S", json!({}))] }));
        let http = FakeHttp::reads(vec![found(), details(), category_answer(), found()], vec![]);
        run(&http, &creds, &now, |c| search_in(c, "cats", false)).unwrap();
        assert!(!http.get_urls()[0].contains("videoCategoryId"));
        // The words a user can type never reach the Watch key, which starts with a control character check_query refuses.
        assert_eq!(check_query("\u{1}any:cats"), None);
        run(&http, &creds, &now, |c| search_with(c, "any:cats")).unwrap();
        let urls = http.get_urls();
        assert_eq!(urls.len(), 4, "the music search made its own category read and search call");
        assert!(urls[3].contains("videoCategoryId=10") && urls[3].contains("q=any%3Acats"), "{}", urls[3]);
        assert_eq!(with_lib(|l| l.used(T0)), 2);
    }

    #[test]
    fn the_music_category_falls_back_to_ten() {
        let _t = exclusive(); token_in_memory();
        let creds = FakeCreds::new(Some("stored-refresh"));
        let http = FakeHttp::reads(vec![reply(500, ""), ok(json!({ "items": [] })), ], vec![]);
        let page = run(&http, &creds, &clock(T0), |c| search_with(c, "anything")).unwrap();
        assert!(page.items.is_empty());
        assert!(http.get_urls()[1].contains("videoCategoryId=10"));
        let odd = FakeHttp::reads(vec![ok(json!({ "items": [{ "id": "12x", "snippet": { "title": "Music" } }, { "id": "22", "snippet": { "title": "Music", "assignable": false } }] })), ok(json!({ "items": [] }))], vec![]);
        with_lib(|l| l.category = None);
        let _ = run(&odd, &creds, &clock(T0), |c| search_with(c, "else"));
        assert!(odd.get_urls()[1].contains("videoCategoryId=10"));
    }

    #[test]
    fn a_401_forces_one_refresh_and_one_retry() {
        let _t = exclusive(); token_in_memory();
        let creds = FakeCreds::new(Some("stored-refresh"));
        let http = FakeHttp::reads(vec![reply(401, r#"{"error":{"code":401}}"#), ok(json!({ "items": [] }))], vec![tokens(None, None)]);
        assert!(run(&http, &creds, &clock(T0), |c| playlists_with(c, None, false)).is_ok());
        assert_eq!(http.get_urls().len(), 2);
        assert_eq!(http.urls(), [TOKEN_URL]);
        // Still 401 after the refresh: sign in again, with no third try.
        with_lib(|l| *l = Library::new());
        let again = FakeHttp::reads(vec![reply(401, ""), reply(401, ""), ok(json!({ "items": [] }))], vec![tokens(None, None), tokens(None, None)]);
        assert_eq!(run(&again, &creds, &clock(T0), |c| playlists_with(c, None, false)).err(), Some(SIGN_AGAIN));
        assert_eq!(again.get_urls().len(), 2);
        assert_eq!(again.urls().len(), 1);
    }

    #[test]
    fn answers_become_fixed_words() {
        let _t = exclusive(); token_in_memory();
        let body = |reason: &str| format!(r#"{{"error":{{"code":403,"message":"free text","errors":[{{"reason":"{reason}","message":"free text"}}],"status":"X"}}}}"#);
        let table: [(u16, String, bool, &str); 16] = [
            (403, body("quotaExceeded"), true, QUOTA),
            (403, body("quotaExceeded"), false, QUOTA_ALL),
            (403, body("rateLimitExceeded"), false, BUSY),
            (403, body("userRateLimitExceeded"), true, BUSY),
            (403, body("accessNotConfigured"), false, SETUP_BROKEN),
            (403, body("forbidden"), false, DOWN),
            (403, "not json".into(), false, DOWN),
            (403, r#"{"error":{"status":"RESOURCE_EXHAUSTED"}}"#.into(), false, BUSY),
            (403, body("playlistNotFound"), false, NOT_FOUND),
            (404, body("playlistNotFound"), false, NOT_FOUND),
            (404, String::new(), false, NOT_FOUND),
            (429, String::new(), false, BUSY),
            (400, body("invalidPageToken"), false, INVALID),
            (500, String::new(), false, DOWN),
            (503, body("backendError"), true, DOWN),
            (598, String::new(), false, DOWN),
        ];
        for (status, text, search, want) in table {
            let r = HttpReply { status, body: text.into_bytes() };
            assert_eq!(read_error(&r, search), want, "{status}");
        }
        // Through a real read: a plain 404 on a playlist.
        let http = FakeHttp::reads(vec![reply(404, &body("playlistNotFound"))], vec![]);
        assert_eq!(run(&http, &FakeCreds::new(Some("r")), &clock(T0), |c| items_with(c, "PLgone", None, false)).err(), Some(NOT_FOUND));
        // A network failure and an answer that is not JSON are both `down`.
        let broken = FakeHttp::reads(vec![Err(()), reply(200, "<html>"), reply(200, "")], vec![]);
        for _ in 0..3 { assert_eq!(run(&broken, &FakeCreds::new(Some("r")), &clock(T0), |c| liked_with(c, None, true)).err(), Some(DOWN)); }
    }

    #[test]
    fn an_oversized_body_is_down_never_a_partial_parse() {
        let _t = exclusive(); token_in_memory();
        let big = vec![b' '; READ_BODY as usize + 1];
        let r = bounded_reply(200, &mut std::io::Cursor::new(big), READ_BODY);
        assert_eq!((r.status, r.body.len()), (598, 0));
        let exact = bounded_reply(200, &mut std::io::Cursor::new(vec![b' '; READ_BODY as usize]), READ_BODY);
        assert_eq!((exact.status, exact.body.len()), (200, READ_BODY as usize));
        let big_error = bounded_reply(403, &mut std::io::Cursor::new(vec![b' '; ERROR_BODY as usize + 1]), READ_BODY);
        assert_eq!(big_error.status, 598);
        assert_eq!(bounded_reply(403, &mut std::io::Cursor::new(vec![b' '; ERROR_BODY as usize]), READ_BODY).status, 403);
        let http = FakeHttp::reads(vec![Ok(r)], vec![]);
        assert_eq!(run(&http, &FakeCreds::new(Some("r")), &clock(T0), |c| playlists_with(c, None, false)).err(), Some(DOWN));
    }

    #[test]
    fn page_input_is_checked_before_any_request() {
        let _t = exclusive(); token_in_memory();
        let http = FakeHttp::reads(vec![], vec![]);
        let creds = FakeCreds::new(Some("r"));
        let long_id = "p".repeat(65);
        let long_token = "t".repeat(129);
        for bad in ["", "a", "bad id", "x&y=1", "x/y", "x?y", "pl%41", long_id.as_str(), "\u{202e}abc"] {
            assert_eq!(run(&http, &creds, &clock(T0), |c| items_with(c, bad, None, false)).err(), Some(INVALID), "{bad:?}");
        }
        for bad in ["", "a&b", "a b", "a=b", "tok\n", long_token.as_str(), "tok.en"] {
            assert_eq!(run(&http, &creds, &clock(T0), |c| playlists_with(c, Some(bad), false)).err(), Some(INVALID), "{bad:?}");
            assert_eq!(run(&http, &creds, &clock(T0), |c| liked_with(c, Some(bad), false)).err(), Some(INVALID), "{bad:?}");
            assert_eq!(run(&http, &creds, &clock(T0), |c| items_with(c, "PLok", Some(bad), false)).err(), Some(INVALID), "{bad:?}");
        }
        assert!(http.get_urls().is_empty());
        let long_ok = "t".repeat(128);
        let good = FakeHttp::reads(vec![ok(json!({ "items": [], "nextPageToken": long_ok })), ok(json!({ "items": [] }))], vec![]);
        assert!(run(&good, &creds, &clock(T0), |c| playlists_with(c, None, false)).is_ok());
        assert!(run(&good, &creds, &clock(T0), |c| playlists_with(c, Some(&long_ok), false)).is_ok());
        assert!(good.get_urls()[1].contains("pageToken="));
    }

    #[test]
    fn thumbnails_are_rebuilt_from_a_checked_id_or_dropped() {
        let want = Some(format!("https://i.ytimg.com/vi/{VID_A}/mqdefault.jpg"));
        for good in [format!("https://i.ytimg.com/vi/{VID_A}/default.jpg"), format!("https://i.ytimg.com/vi/{VID_A}/hqdefault.jpg?x=1"), format!("https://i.ytimg.com/vi/{VID_A}/")] {
            assert_eq!(playlist_thumb(&good), want, "{good}");
        }
        for bad in [
            "javascript:alert(1)".to_string(), "http://i.ytimg.com/vi/AAAAAAAAAAA/default.jpg".to_string(),
            "https://i.ytimg.com:444/vi/AAAAAAAAAAA/default.jpg".to_string(), "https://user@i.ytimg.com/vi/AAAAAAAAAAA/default.jpg".to_string(),
            "https://i.ytimg.com@evil.example/vi/AAAAAAAAAAA/default.jpg".to_string(), "https://evil.example/vi/AAAAAAAAAAA/default.jpg".to_string(),
            "https://i.ytimg.com.evil.example/vi/AAAAAAAAAAA/default.jpg".to_string(), "https://i.ytimg.com/vi/AAAAAAAAAA/default.jpg".to_string(),
            "https://i.ytimg.com/vi/AAAAAAAAAAAA/default.jpg".to_string(), "https://i.ytimg.com/vi/AAAAAAAAAA&/default.jpg".to_string(),
            "https://i.ytimg.com/vi_webp/AAAAAAAAAAA/default.webp".to_string(), "https://i.ytimg.com/".to_string(), String::new(),
            format!("https://i.ytimg.com/vi/{VID_A}/{}", "x".repeat(2100)), "data:image/svg+xml,<svg/>".to_string(),
        ] { assert_eq!(playlist_thumb(&bad), None, "{bad}"); }
        assert_eq!(video_thumb(VID_B), format!("https://i.ytimg.com/vi/{VID_B}/mqdefault.jpg"));
    }

    #[test]
    fn square_art_and_google_image_links_are_rebuilt_from_checked_parts_or_dropped() {
        let sp = |t: &str| Some((ThumbKind::Sp, t.to_string()));
        assert_eq!(thumb_kind("https://i.ytimg.com/s_p/RDCLAK5uy_abc-DEF/sddefault.jpg?sqp=-oaym&rs=AMz"), sp("https://i.ytimg.com/s_p/RDCLAK5uy_abc-DEF/sddefault.jpg"));
        assert_eq!(thumb_kind("https://i.ytimg.com/s_p/OLAK5uy_x/maxres.webp#frag"), sp("https://i.ytimg.com/s_p/OLAK5uy_x/maxres.webp"));
        for (url, want) in [
            ("https://yt3.ggpht.com/ab12_-CD/x=s176-c-k?z=1", "https://yt3.ggpht.com/ab12_-CD/x=s176-c-k"),
            ("https://lh3.googleusercontent.com/Abc123xyz=w544-h544", "https://lh3.googleusercontent.com/Abc123xyz=w544-h544"),
            ("https://yt3.googleusercontent.com/a/b/c/d", "https://yt3.googleusercontent.com/a/b/c/d"),
            ("https://yt4.ggpht.com/ytc/AIdro_k", "https://yt4.ggpht.com/ytc/AIdro_k"),
        ] { assert_eq!(thumb_kind(url), Some((ThumbKind::Gu, want.to_string())), "{url}"); }
        let long = "x".repeat(300);
        for bad in [
            "https://i.ytimg.com/s_p/RDCLAK5uy_abc/../etc.jpg", "https://i.ytimg.com/s_p/RDCLAK5uy_abc/a..jpg", "https://i.ytimg.com/s_p/RDCLAK5uy_abc/a.svg",
            "https://i.ytimg.com/s_p/RDCLAK5uy_abc/a.jpg/extra", "https://i.ytimg.com/s_p/a%2Fb/x.jpg", "https://i.ytimg.com/s_p//x.jpg", "https://i.ytimg.com/s_p/x",
            "https://i.ytimg.com:443/s_p/RDCLAK5uy_abc/a.jpg", "https://user@i.ytimg.com/s_p/RDCLAK5uy_abc/a.jpg", "https://i.ytimg.com@evil.example/s_p/RDCLAK5uy_abc/a.jpg",
            "http://i.ytimg.com/s_p/RDCLAK5uy_abc/a.jpg", "https://evil.i.ytimg.com/s_p/RDCLAK5uy_abc/a.jpg", "https://i.ytimg.com.evil.example/s_p/RDCLAK5uy_abc/a.jpg",
            "https://yt3.ggpht.com/", "https://yt3.ggpht.com/a/../b", "https://yt3.ggpht.com/a%2Fb", "https://yt3.ggpht.com/a/b/c/d/e", "https://yt3.ggpht.com/a=s1=s2",
            "https://yt3.ggpht.com/a b", "https://yt3.ggpht.com:8443/a", "https://yt3.ggpht.com@evil.example/a", "https://yt3.ggpht.com.evil.example/a",
            "https://yt5.ggpht.com/a", "https://lh4.googleusercontent.com/a", "https://googleusercontent.com/a", "https://evil.example/yt3.ggpht.com/a",
            "javascript:alert(1)", "data:image/png;base64,AAAA", "https:/yt3.ggpht.com/a", "https://yt3.ggpht.com\\a", "https://yt3.ggpht.com/a\\b",
        ] { assert_eq!(thumb_kind(bad), None, "{bad}"); }
        assert_eq!(thumb_kind(&format!("https://yt3.ggpht.com/{long}")), None, "a word past 200 characters");
        assert_eq!(thumb_kind(&format!("https://yt3.ggpht.com/a={}", "s".repeat(41))), None, "a size suffix past 40");
        assert_eq!(thumb_kind(&format!("https://i.ytimg.com/s_p/RDCLAK5uy_abc/{}.jpg", "x".repeat(2100))), None, "overlong");
    }

    #[test]
    fn a_lists_own_art_of_any_size_beats_a_video_frame_and_the_art_cap_matches_the_front_end() {
        let row = |t: Value| json!({ "id": "RDCLAK5uy_x", "snippet": { "thumbnails": t } });
        let got = pick_thumb(&row(json!({
            "maxres": { "url": format!("https://i.ytimg.com/vi/{VID_A}/maxresdefault.jpg") },
            "medium": { "url": "https://i.ytimg.com/s_p/RDCLAK5uy_x/mq.jpg?a=b" },
            "default": { "url": "https://yt3.ggpht.com/small=s88" },
        }))).0;
        assert_eq!(got, Some((ThumbKind::Sp, "https://i.ytimg.com/s_p/RDCLAK5uy_x/mq.jpg".to_string())), "art of a smaller size beats a larger frame, and the larger art wins within the kind");
        let frame_only = pick_thumb(&row(json!({ "high": { "url": format!("https://i.ytimg.com/vi/{VID_A}/hqdefault.jpg") }, "default": { "url": "https://evil.example/x.jpg" } }))).0;
        assert_eq!(frame_only, Some((ThumbKind::Vi, video_thumb(VID_A))));
        // One cap for Rust and the front end: the number in `wall/src/music/youtube.ts` is this one.
        let ts = include_str!("../../wall/src/music/youtube.ts");
        let n: usize = ts.split("export const ART_MAX_LEN = ").nth(1).and_then(|r| r.split(';').next()).and_then(|v| v.trim().parse().ok()).expect("ART_MAX_LEN in youtube.ts");
        assert_eq!(n, ART_MAX_LEN);
        let fits = format!("https://yt3.ggpht.com/{}/{}/{}", "a".repeat(200), "a".repeat(200), "a".repeat(ART_MAX_LEN - "https://yt3.ggpht.com/".len() - 402));
        assert_eq!(thumb_kind(&fits).map(|(_, u)| u.len()), Some(ART_MAX_LEN));
        assert_eq!(thumb_kind(&format!("{fits}a")), None, "one character over");
    }

    #[test]
    fn playlist_searches_log_picture_shapes_as_counts_only() {
        let _t = exclusive(); token_in_memory();
        with_lib(|l| *l = Library::new());
        let creds = FakeCreds::new(Some("r"));
        let id = |n: u32| format!("RDCLAK5uy_search{n:02}aaaaaaaaaaaaaaaaaaaaaaaaaaa");
        let item = |n: u32, thumbs: Value| json!({ "id": id(n), "snippet": { "title": format!("List {n}"), "thumbnails": thumbs }, "contentDetails": { "itemCount": 10 } });
        let found = ok(json!({ "items": (1..=4).map(|n| json!({ "id": { "playlistId": id(n) } })).collect::<Vec<_>>() }));
        let details = ok(json!({ "items": [
            item(1, json!({ "medium": { "url": format!("https://i.ytimg.com/vi/{VID_A}/mqdefault.jpg") } })),
            item(2, json!({ "high": { "url": "https://i.ytimg.com/s_p/RDCLAK5uy_x/hq.jpg?a=b" }, "default": { "url": "https://evil.example/x.jpg" } })),
            item(3, json!({ "default": { "url": "https://yt3.ggpht.com/abc=s88" } })),
            item(4, json!({ "default": { "url": "https://evil.example/x.jpg" } })),
        ] }));
        let http = FakeHttp::reads(vec![found, details], vec![]);
        let got = run(&http, &creds, &clock(T0), |c| search_playlists_with(c, "electronic")).unwrap();
        assert_eq!(got.len(), 4);
        assert_eq!(got[1].thumb.as_deref(), Some("https://i.ytimg.com/s_p/RDCLAK5uy_x/hq.jpg"), "the largest size that passes wins");
        assert_eq!(got[2].thumb.as_deref(), Some("https://yt3.ggpht.com/abc=s88"));
        assert_eq!(got[3].thumb, None);
        let line = crate::wall2_youtube_log::test_lines().into_iter().rev().find(|l| l.starts_with("playlist-search")).unwrap();
        assert_eq!(line, "playlist-search found=4 thumb-vi=1 thumb-sp=1 thumb-gu=1 thumb-other=1\n");
        assert!(!line.contains("RDCLAK") && !line.contains("ytimg") && !line.contains("evil"));
    }

    /// A `thumb-drop` line is the two fixed shapes only: a host word and a segment from the allow list or `long`.
    fn drop_line_is_fixed(line: &str) -> bool {
        let hosts = ["ytimg", "yt3.ggpht.com", "yt4.ggpht.com", "lh3.googleusercontent.com", "yt3.googleusercontent.com", "other"];
        let segs = ["vi", "vi_webp", "s_p", "pl_c", "an", "an_webp", "sb", "long"];
        let Some(rest) = line.strip_prefix("thumb-drop host=").and_then(|r| r.strip_suffix('\n')) else { return false };
        let Some((host, seg)) = rest.split_once(" seg=") else { return false };
        hosts.contains(&host) && segs.contains(&seg)
    }

    #[test]
    fn pl_c_art_is_kept_rebuilt_and_wins_over_a_frame() {
        let plc = |t: &str| Some((ThumbKind::Sp, t.to_string()));
        assert_eq!(thumb_kind("https://i.ytimg.com/pl_c/PLabc_-123/studio_square_thumbnail.jpg?sqp=-oaym&rs=AMz#f"), plc("https://i.ytimg.com/pl_c/PLabc_-123/studio_square_thumbnail.jpg"));
        assert_eq!(thumb_kind("https://i.ytimg.com/pl_c/PLabc/a.webp"), plc("https://i.ytimg.com/pl_c/PLabc/a.webp"));
        for bad in [
            "https://i.ytimg.com.evil.example/pl_c/PLabc/a.jpg", "https://evil.example/pl_c/PLabc/a.jpg", "http://i.ytimg.com/pl_c/PLabc/a.jpg",
            "https://i.ytimg.com@evil.example/pl_c/PLabc/a.jpg", "https://i.ytimg.com:8080/pl_c/PLabc/a.jpg",
            "https://i.ytimg.com/pl_c/PLabc/../a.jpg", "https://i.ytimg.com/pl_c/a%2Fb/a.jpg", "https://i.ytimg.com/pl_c/P/a.jpg",
            "https://i.ytimg.com/pl_c/PLabc/a.svg", "https://i.ytimg.com/pl_c/PLabc/a.jpg/x", "https://i.ytimg.com/pl_c/PLabc", "https://i.ytimg.com/pl_c//a.jpg",
            "https://i.ytimg.com/pl_x/PLabc/a.jpg", "https://i.ytimg.com/pl_c/PLabc/a%2e.jpg",
        ] { assert_eq!(thumb_kind(bad), None, "{bad}"); }
        assert_eq!(thumb_kind(&format!("https://i.ytimg.com/pl_c/PLabc/{}.jpg", "x".repeat(2100))), None, "overlong");
        let got = pick_thumb(&json!({ "snippet": { "thumbnails": {
            "high": { "url": format!("https://i.ytimg.com/vi/{VID_A}/hqdefault.jpg") },
            "default": { "url": "https://i.ytimg.com/pl_c/PLabc/studio_square_thumbnail.jpg?x=1" } } } })).0;
        assert_eq!(got, plc("https://i.ytimg.com/pl_c/PLabc/studio_square_thumbnail.jpg"), "list art beats a frame");
    }

    fn fallback_lists(n: u32) -> (Result<HttpReply, ()>, Result<HttpReply, ()>) {
        let id = |n: u32| format!("RDCLAK5uy_search{n:02}aaaaaaaaaaaaaaaaaaaaaaaaaaa");
        let found = ok(json!({ "items": (1..=n).map(|n| json!({ "id": { "playlistId": id(n) } })).collect::<Vec<_>>() }));
        let details = ok(json!({ "items": (1..=n).map(|n| json!({ "id": id(n), "snippet": { "title": format!("List {n}"), "thumbnails": if n == 1 { json!({ "default": { "url": "https://i.ytimg.com/an/abc/x.jpg" } }) } else { json!({ "medium": { "url": format!("https://i.ytimg.com/vi/{VID_A}/mqdefault.jpg") } }) } }, "contentDetails": { "itemCount": 10 } })).collect::<Vec<_>>() }));
        (found, details)
    }

    #[test]
    fn a_row_with_no_kept_picture_gets_its_first_video_once_a_day() {
        let _t = exclusive(); token_in_memory();
        with_lib(|l| *l = Library::new());
        crate::wall2_youtube_log::test_lines();
        let creds = FakeCreds::new(Some("r"));
        let (found, details) = fallback_lists(3);
        let (found2, details2) = fallback_lists(3);
        let items = ok(json!({ "items": [{ "snippet": { "resourceId": { "videoId": VID_B } } }] }));
        let http = FakeHttp::reads(vec![found, details, items, found2, details2], vec![]);
        let at = clock(T0);
        let got = run(&http, &creds, &at, |c| search_playlists_with(c, "electronic")).unwrap();
        assert_eq!(got[0].thumb, Some(video_thumb(VID_B)), "the first video's frame");
        assert_eq!(got[1].thumb, Some(video_thumb(VID_A)));
        let urls = http.get_urls();
        assert_eq!(urls.len(), 3, "search, details and exactly one playlistItems call: rows with a picture make none");
        assert!(urls[2].starts_with("https://www.googleapis.com/youtube/v3/playlistItems?") && urls[2].contains("maxResults=3") && urls[2].contains("fields=items%28snippet%28title%2CresourceId%2FvideoId%29%29"), "{}", urls[2]);
        // A second search a minute later reads the same list: the frame comes from memory.
        at.store(T0 + 60, Ordering::SeqCst);
        let again = run(&http, &creds, &at, |c| search_playlists_with(c, "electronic music")).unwrap();
        assert_eq!(again[0].thumb, Some(video_thumb(VID_B)));
        assert_eq!(http.get_urls().iter().filter(|u| u.contains("/playlistItems?")).count(), 1);
        // The dropped shape is logged as fixed words only.
        let drops: Vec<String> = crate::wall2_youtube_log::test_lines().into_iter().filter(|l| l.starts_with("thumb-drop")).collect();
        assert!(drops.contains(&"thumb-drop host=ytimg seg=an\n".to_string()), "{drops:?}");
        assert!(drops.iter().all(|l| !l.contains("abc") && !l.contains("x.jpg") && !l.contains("http")));
    }

    #[test]
    fn a_no_answer_for_the_first_video_is_cached_and_the_hourly_limit_holds() {
        let _t = exclusive(); token_in_memory();
        with_lib(|l| *l = Library::new());
        let creds = FakeCreds::new(Some("r"));
        let at = clock(T0);
        let gen = lib_gen();
        let empty = |n: u32| format!("RDCLAK5uy_empty{n:02}aaaaaaaaaaaaaaaaaaaaaaaaaaa");
        let http = FakeHttp::reads((0..30).map(|_| ok(json!({ "items": [] }))).collect(), vec![]);
        assert_eq!(run(&http, &creds, &at, |c| first_frame(c, gen, &empty(0), &mut FrameBudget::new())), None);
        assert_eq!(run(&http, &creds, &at, |c| first_frame(c, gen, &empty(0), &mut FrameBudget::new())), None);
        assert_eq!(http.get_urls().len(), 1, "a no-items answer is cached");
        for n in 1..FRAME_HOURLY { assert_eq!(run(&http, &creds, &at, |c| first_frame(c, gen, &empty(n), &mut FrameBudget::new())), None); }
        assert_eq!(http.get_urls().len(), FRAME_HOURLY as usize);
        assert_eq!(run(&http, &creds, &at, |c| first_frame(c, gen, &empty(90), &mut FrameBudget::new())), None);
        assert_eq!(http.get_urls().len(), FRAME_HOURLY as usize, "past the hour's limit no call is made");
        at.store(T0 + 3600, Ordering::SeqCst);
        run(&http, &creds, &at, |c| first_frame(c, gen, &empty(91), &mut FrameBudget::new()));
        assert_eq!(http.get_urls().len(), FRAME_HOURLY as usize + 1, "the next hour opens again");
        assert_eq!(run(&http, &creds, &at, |c| first_frame(c, gen, "bad id!", &mut FrameBudget::new())), None);
        assert_eq!(http.get_urls().len(), FRAME_HOURLY as usize + 1, "an invalid id makes no call");
    }

    #[test]
    fn the_first_video_answer_is_checked_before_it_becomes_a_picture() {
        let _t = exclusive(); token_in_memory();
        with_lib(|l| *l = Library::new());
        let creds = FakeCreds::new(Some("r"));
        let at = clock(T0);
        let gen = lib_gen();
        let http = FakeHttp::reads(vec![ok(json!({ "items": [{ "snippet": { "resourceId": { "videoId": "x/../evil" } } }] }))], vec![]);
        assert_eq!(run(&http, &creds, &at, |c| first_frame(c, gen, "RDCLAK5uy_checkaaaaaaaaaaaaaaaaaaaaaaaaaaaa", &mut FrameBudget::new())), None);
    }

    fn items_answer(rows: &[(&str, &str)]) -> Result<HttpReply, ()> {
        ok(json!({ "items": rows.iter().map(|(title, id)| json!({ "snippet": { "title": title, "resourceId": { "videoId": id } } })).collect::<Vec<_>>() }))
    }

    #[test]
    fn a_search_makes_at_most_three_fallback_calls() {
        let _t = exclusive(); token_in_memory();
        with_lib(|l| *l = Library::new());
        let creds = FakeCreds::new(Some("r"));
        let id = |n: u32| format!("RDCLAK5uy_search{n:02}aaaaaaaaaaaaaaaaaaaaaaaaaaa");
        let found = ok(json!({ "items": (1..=6).map(|n| json!({ "id": { "playlistId": id(n) } })).collect::<Vec<_>>() }));
        let details = ok(json!({ "items": (1..=6).map(|n| json!({ "id": id(n), "snippet": { "title": format!("List {n}") }, "contentDetails": { "itemCount": 10 } })).collect::<Vec<_>>() }));
        let http = FakeHttp::reads(vec![found, details, items_answer(&[("a", VID_A)]), items_answer(&[("b", VID_B)]), items_answer(&[("c", VID_A)]), items_answer(&[("d", VID_B)])], vec![]);
        let got = run(&http, &creds, &clock(T0), |c| search_playlists_with(c, "electronic")).unwrap();
        assert_eq!(http.get_urls().iter().filter(|u| u.contains("/playlistItems?")).count(), 3, "three calls, then the rest keep the placeholder");
        assert_eq!(got.iter().filter(|p| p.thumb.is_some()).count(), 3);
        assert!(got[3..].iter().all(|p| p.thumb.is_none()));
    }

    #[test]
    fn the_fallback_stops_after_a_failure_and_when_its_time_is_spent() {
        let _t = exclusive(); token_in_memory();
        let creds = FakeCreds::new(Some("r"));
        let gen = lib_gen();
        let list = |n: u32| format!("RDCLAK5uy_stop{n:02}aaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
        // A transport failure, a 500, a busy answer and a quota answer each end the read's fallback at one call.
        let quota = reply(403, r#"{"error":{"errors":[{"reason":"quotaExceeded"}]}}"#);
        let failures: Vec<Result<HttpReply, ()>> = vec![Err(()), reply(500, ""), reply(429, ""), quota];
        for (n, failure) in failures.into_iter().enumerate() {
            with_lib(|l| *l = Library::new());
            let http = FakeHttp::reads(vec![failure, items_answer(&[("a", VID_A)]), items_answer(&[("a", VID_A)])], vec![]);
            let mut budget = FrameBudget::new();
            let got: Vec<Option<String>> = (0..3).map(|i| run(&http, &creds, &clock(T0), |c| first_frame(c, gen, &list(n as u32 * 10 + i), &mut budget))).collect();
            assert_eq!(got, vec![None, None, None], "case {n}");
            assert_eq!(http.get_urls().len(), 1, "case {n}: no second call after a failure");
        }
        // A spent time budget makes no call at all.
        with_lib(|l| *l = Library::new());
        let http = FakeHttp::reads(vec![items_answer(&[("a", VID_A)])], vec![]);
        let mut spent = FrameBudget::with(3, Duration::ZERO);
        assert_eq!(run(&http, &creds, &clock(T0), |c| first_frame(c, gen, &list(90), &mut spent)), None);
        assert!(http.get_urls().is_empty());
    }

    #[test]
    fn a_list_that_is_not_found_or_forbidden_is_remembered_like_an_empty_one() {
        let _t = exclusive(); token_in_memory();
        let creds = FakeCreds::new(Some("r"));
        let gen = lib_gen();
        let forbidden = reply(403, r#"{"error":{"errors":[{"reason":"forbidden"}]}}"#);
        for (n, answer) in [reply(404, ""), forbidden].into_iter().enumerate() {
            with_lib(|l| *l = Library::new());
            let list = format!("RDCLAK5uy_gone{n:02}aaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
            let http = FakeHttp::reads(vec![answer, items_answer(&[("a", VID_A)])], vec![]);
            let mut first = FrameBudget::new();
            assert_eq!(run(&http, &creds, &clock(T0), |c| first_frame(c, gen, &list, &mut first)), None);
            assert!(!first.stopped, "case {n}: a list that is gone does not end the fallback for the others");
            assert_eq!(run(&http, &creds, &clock(T0 + 600), |c| first_frame(c, gen, &list, &mut FrameBudget::new())), None);
            assert_eq!(http.get_urls().len(), 1, "case {n}: the second search makes no call");
        }
    }

    #[test]
    fn a_deleted_or_private_first_video_is_skipped() {
        let _t = exclusive(); token_in_memory();
        with_lib(|l| *l = Library::new());
        let creds = FakeCreds::new(Some("r"));
        let gen = lib_gen();
        let http = FakeHttp::reads(vec![items_answer(&[("Deleted video", VID_A), ("Private video", VID_A), ("Glass Harbor", "bad/../id"), ("Night Drive", VID_B)])], vec![]);
        let got = run(&http, &creds, &clock(T0), |c| first_frame(c, gen, "RDCLAK5uy_deletedaaaaaaaaaaaaaaaaaaaaaaaaaaa", &mut FrameBudget::new()));
        assert_eq!(got, Some(video_thumb(VID_B)));
        let urls = http.get_urls();
        assert!(urls[0].contains("maxResults=3") && urls[0].contains("title"), "{}", urls[0]);
    }

    #[test]
    fn a_new_sign_in_keeps_the_fallback_and_list_info_counts() {
        let _t = exclusive(); token_in_memory();
        with_lib(|l| { *l = Library::new(); l.frame_hour = 7; l.frame_count = 9; l.list_info_hour = 7; l.list_info_count = 5; });
        clear_library(true);
        assert_eq!(with_lib(|l| (l.frame_hour, l.frame_count, l.list_info_hour, l.list_info_count)), (7, 9, 7, 5));
        clear_library(false);
        assert_eq!(with_lib(|l| (l.frame_count, l.list_info_count)), (0, 0));
    }

    #[test]
    fn a_mixed_retry_with_a_picture_less_playlist_makes_one_playlist_items_call() {
        let _t = exclusive(); token_in_memory();
        with_lib(|l| *l = Library::new());
        let creds = FakeCreds::new(Some("r"));
        let at = clock(T0);
        let http = FakeHttp::reads(vec![mixed_hits(&[("video", VID_A), ("channel", CH_ONE), ("playlist", PL_ONE)]), ok(json!({ "items": [video(VID_A, "Glass Harbor", "PT1S", json!({}))] })), reply(500, ""), reply(500, "")], vec![]);
        let found = run(&http, &creds, &at, |c| mixed_search_answer(c, "harbor")).unwrap();
        assert!(found.playlists.is_empty());
        at.store(T0 + 60, Ordering::SeqCst);
        let retry = FakeHttp::reads(vec![
            channel_answer(CH_ONE, "Lofi Harbor", Some("5"), PIC),
            ok(json!({ "items": [{ "id": PL_ONE, "snippet": { "title": "Rainy window", "channelTitle": "Lofi Harbor", "channelId": CH_ONE }, "contentDetails": { "itemCount": 84 } }] })),
            items_answer(&[("First", VID_B)]),
        ], vec![]);
        let half = run(&retry, &creds, &at, |c| mixed_search_answer(c, "harbor")).unwrap();
        assert_eq!(half.playlists.iter().map(|p| p.thumb.clone()).collect::<Vec<_>>(), vec![Some(video_thumb(VID_B))]);
        assert_eq!(retry.get_urls().iter().filter(|u| u.contains("/playlistItems?")).count(), 1);
    }

    #[test]
    fn the_drop_line_carries_fixed_words_only() {
        for ok_seg in ["vi", "vi_webp", "s_p", "pl_c", "an", "an_webp", "sb"] { assert_eq!(crate::wall2_youtube_log::drop_seg(ok_seg), ok_seg); }
        for bad in ["", "Abc", "abcdefghijk", "a-b", "a1", "x/y", "abc", "zz_q", "id", "studio"] { assert_eq!(crate::wall2_youtube_log::drop_seg(bad), "long", "{bad}"); }
        crate::wall2_youtube_log::write_thumb_drop("evil.example/secret", "../id");
        let line = crate::wall2_youtube_log::test_lines().into_iter().rev().find(|l| l.starts_with("thumb-drop")).unwrap();
        assert_eq!(line, "thumb-drop host=other seg=long\n");
    }

    #[test]
    fn titles_come_out_clean_and_capped() {
        let dirty = json!("Glass\u{0}\n Harbor\u{202e}\u{200b} \u{2066}live\u{7}");
        assert_eq!(clean_text(Some(&dirty), 200).as_deref(), Some("Glass Harbor live"));
        assert_eq!(clean_text(Some(&json!("x".repeat(300))), 200).map(|s| s.chars().count()), Some(200));
        assert_eq!(clean_text(Some(&json!("y".repeat(150))), 100).map(|s| s.chars().count()), Some(100));
        assert_eq!(clean_text(Some(&json!("  \u{202e} \n ")), 100), None);
        assert_eq!(clean_text(Some(&json!(5)), 100), None);
        assert_eq!(clean_text(None, 100), None);
        // Through a read: control and bidi characters never reach the row.
        let _t = exclusive(); token_in_memory();
        let http = FakeHttp::reads(vec![ok(json!({ "items": [video(VID_A, "Glass\u{202e}Harbor\n", "PT1S", json!({ "snippet": { "title": "Glass\u{202e}Harbor\n", "channelTitle": format!("{}\u{0}", "c".repeat(150)) } }))] }))], vec![]);
        let page = run(&http, &FakeCreds::new(Some("r")), &clock(T0), |c| liked_with(c, None, false)).unwrap();
        assert_eq!(page.items[0].title, "GlassHarbor");
        assert_eq!(page.items[0].channel.chars().count(), 100);
    }

    #[test]
    fn durations_parse_only_the_iso_shape_and_clamp_to_seven_days() {
        for (text, want) in [
            ("PT3M34S", Some(214)), ("PT1H", Some(3600)), ("PT1H2M3S", Some(3723)), ("PT45S", Some(45)), ("PT10M", Some(600)), ("PT0S", Some(0)), ("PT", Some(0)),
            ("PT100H", Some(360_000)), ("PT999999999H", Some(MAX_SECONDS)), 
            ("P1DT1H", None), ("P0D", None), ("PT1M1H", None), ("PT1S1S", None), ("PT1.5S", None), ("PT-1S", None), ("PTS", None), ("PT5", None), ("pt5s", None),
            ("PT1234567890S", None), ("", None), ("3:34", None), ("PT1M ", None),
        ] { assert_eq!(parse_duration(text), want, "{text}"); }
        assert_eq!(parse_duration("PT168H"), Some(MAX_SECONDS));
        assert_eq!(parse_duration("PT169H"), Some(MAX_SECONDS));
        assert_eq!(parse_duration("PT167H59M59S"), Some(MAX_SECONDS - 1));
    }

    #[test]
    fn search_text_is_checked() {
        assert_eq!(check_query("  night drive  ").as_deref(), Some("night drive"));
        assert_eq!(check_query(&"a".repeat(100)).map(|q| q.len()), Some(100));
        for bad in ["", "   ", "\t", "a\nb", "a\u{0}b", "a\u{202e}b", "a\u{200f}b", "a\u{7f}b"] { assert_eq!(check_query(bad), None, "{bad:?}"); }
        assert_eq!(check_query(&"a".repeat(101)), None);
        assert_eq!(check_query(&"é".repeat(100)).map(|q| q.chars().count()), Some(100));
        let _t = exclusive(); token_in_memory();
        let http = FakeHttp::reads(vec![], vec![]);
        let long = "q".repeat(101);
        for bad in ["", "a\nb", "a\u{202e}b", long.as_str()] { assert_eq!(run(&http, &FakeCreds::new(Some("r")), &clock(T0), |c| search_with(c, bad)).err(), Some(INVALID)); }
        assert!(http.get_urls().is_empty());
        assert_eq!(with_lib(|l| l.used(T0)), 0);
    }

    #[test]
    fn the_pacific_day_follows_the_us_daylight_rule() {
        let d = |y, m, day| days_from_civil(y, m, day);
        // Spring 2026: daylight time starts Sunday 8 March at 2:00 (10:00 UTC).
        assert_eq!(pacific_day(utc(2026, 3, 8, 9, 59)), d(2026, 3, 8));
        assert_eq!(pacific_day(utc(2026, 3, 8, 10, 0)), d(2026, 3, 8));
        assert_eq!(pacific_day(utc(2026, 3, 9, 7, 0)), d(2026, 3, 9));
        assert_eq!(pacific_day(utc(2026, 3, 9, 6, 59)), d(2026, 3, 8));
        // Before the change a day still ends at 08:00 UTC.
        assert_eq!(pacific_day(utc(2026, 3, 8, 7, 59)), d(2026, 3, 7));
        assert_eq!(pacific_day(utc(2026, 3, 8, 8, 0)), d(2026, 3, 8));
        // Autumn 2026: daylight time ends Sunday 1 November at 2:00 (09:00 UTC).
        assert_eq!(pacific_day(utc(2026, 11, 1, 6, 59)), d(2026, 10, 31));
        assert_eq!(pacific_day(utc(2026, 11, 1, 7, 0)), d(2026, 11, 1));
        assert_eq!(pacific_day(utc(2026, 11, 2, 7, 59)), d(2026, 11, 1));
        assert_eq!(pacific_day(utc(2026, 11, 2, 8, 0)), d(2026, 11, 2));
        // Other years: second Sunday of March 2027 is the 14th; first Sunday of November 2027 is the 7th.
        assert_eq!(pacific_offset_hours(utc(2027, 3, 14, 9, 59) as i64), -8);
        assert_eq!(pacific_offset_hours(utc(2027, 3, 14, 10, 0) as i64), -7);
        assert_eq!(pacific_offset_hours(utc(2027, 11, 7, 8, 59) as i64), -7);
        assert_eq!(pacific_offset_hours(utc(2027, 11, 7, 9, 0) as i64), -8);
        assert_eq!(pacific_offset_hours(utc(2024, 3, 10, 10, 0) as i64), -7);
        assert_eq!(pacific_offset_hours(utc(2024, 11, 3, 9, 0) as i64), -8);
        assert_eq!(pacific_offset_hours(utc(2025, 3, 9, 10, 0) as i64), -7);
        // New Year.
        assert_eq!(pacific_day(utc(2027, 1, 1, 7, 59)), d(2026, 12, 31));
        assert_eq!(pacific_day(utc(2027, 1, 1, 8, 0)), d(2027, 1, 1));
        assert_eq!(pacific_day(0), d(1969, 12, 31));
        assert_eq!(year_of_days(d(2024, 2, 29)), 2024);
        assert_eq!(year_of_days(d(2000, 1, 1)), 2000);
        assert_eq!(year_of_days(d(1999, 12, 31)), 1999);
        // The search weekday arithmetic: 1 March 2026 is a Sunday.
        assert_eq!(sunday_on_or_after(d(2026, 3, 1)), d(2026, 3, 1));
        assert_eq!(sunday_on_or_after(d(2026, 3, 2)), d(2026, 3, 8));
        assert_eq!(pacific_day(u64::MAX), pacific_day(u64::MAX));
    }

    #[test]
    fn the_search_count_resets_at_pacific_midnight_and_is_filled_by_quota_exceeded() {
        let _t = exclusive(); token_in_memory();
        let evening = utc(2027, 1, 10, 6, 0); // 22:00 Pacific on 9 January
        assert_eq!(with_lib(|l| l.used(evening)), 0);
        with_lib(|l| l.search_count = 6);
        assert_eq!(with_lib(|l| l.used(utc(2027, 1, 10, 7, 59))), 6);
        assert_eq!(searches_left(true, utc(2027, 1, 10, 7, 59)), Some(SEARCH_DAILY - 6));
        assert_eq!(with_lib(|l| l.used(utc(2027, 1, 10, 8, 0))), 0);
        assert_eq!(searches_left(true, utc(2027, 1, 10, 8, 0)), Some(SEARCH_DAILY));
        // Spent: refused with no request, until the next Pacific midnight.
        let creds = FakeCreds::new(Some("r"));
        with_lib(|l| { l.used(evening); l.search_count = SEARCH_DAILY; });
        let http = FakeHttp::reads(vec![], vec![]);
        assert_eq!(run(&http, &creds, &clock(evening), |c| search_with(c, "new words")).err(), Some(QUOTA));
        assert!(http.get_urls().is_empty());
        assert_eq!(searches_left(true, evening), Some(0));
        let morning = clock(utc(2027, 1, 10, 8, 0));
        let next = FakeHttp::reads(vec![category_answer(), ok(json!({ "items": [] }))], vec![]);
        assert!(run(&next, &creds, &morning, |c| search_with(c, "new words")).is_ok());
        assert_eq!(with_lib(|l| l.used(utc(2027, 1, 10, 8, 0))), 1);
        // A 403 quotaExceeded on search fills the count; other reads stay open.
        let spent = FakeHttp::reads(vec![reply(403, r#"{"error":{"errors":[{"reason":"quotaExceeded"}]}}"#)], vec![]);
        assert_eq!(run(&spent, &creds, &morning, |c| search_with(c, "other words")).err(), Some(QUOTA));
        assert_eq!(searches_left(true, utc(2027, 1, 10, 8, 0)), Some(0));
        let open = FakeHttp::reads(vec![ok(json!({ "items": [] }))], vec![]);
        assert!(run(&open, &creds, &morning, |c| playlists_with(c, None, false)).is_ok());
        assert!(crate::wall2_youtube_log::test_lines().iter().any(|l| l.starts_with("search-failed quota 403 ")));
        // A search whose request went out and failed stays counted (Google may have counted it); one that never
        // left the machine (the token could not be refreshed) is given back.
        with_lib(|l| l.search_count = 5);
        let failed = FakeHttp::reads(vec![reply(500, "")], vec![]);
        assert_eq!(run(&failed, &creds, &morning, |c| search_with(c, "fails")).err(), Some(DOWN));
        assert_eq!(with_lib(|l| l.used(utc(2027, 1, 10, 8, 0))), 6);
        *lock(&TOKEN) = None;
        let no_token = FakeHttp::reads(vec![], vec![reply(500, "")]);
        assert_eq!(run(&no_token, &creds, &morning, |c| search_with(c, "never sent")).err(), Some(DOWN));
        assert_eq!(with_lib(|l| l.used(utc(2027, 1, 10, 8, 0))), 6, "the unit is given back");
    }

    #[test]
    fn cache_times_use_the_injected_clock_and_fresh_skips_the_cache() {
        let _t = exclusive(); token_in_memory();
        let creds = FakeCreds::new(Some("r"));
        let empty = || ok(json!({ "items": [] }));
        // Playlists: an hour.
        let http = FakeHttp::reads(vec![empty(), empty(), empty()], vec![]);
        let now = clock(T0);
        run(&http, &creds, &now, |c| playlists_with(c, None, false)).unwrap();
        now.store(T0 + LISTS_TTL - 1, Ordering::SeqCst);
        run(&http, &creds, &now, |c| playlists_with(c, None, false)).unwrap();
        assert_eq!(http.get_urls().len(), 1);
        run(&http, &creds, &now, |c| playlists_with(c, None, true)).unwrap();
        assert_eq!(http.get_urls().len(), 2, "fresh reads again");
        now.store(T0 + LISTS_TTL - 1 + LISTS_TTL, Ordering::SeqCst);
        run(&http, &creds, &now, |c| playlists_with(c, None, false)).unwrap();
        assert_eq!(http.get_urls().len(), 3, "an hour after the fresh read");
        // Another page token is another entry.
        let more = FakeHttp::reads(vec![ok(json!({ "items": [], "nextPageToken": "page_2" })), empty()], vec![]);
        run(&more, &creds, &now, |c| playlists_with(c, None, true)).unwrap();
        run(&more, &creds, &now, |c| playlists_with(c, Some("page_2"), false)).unwrap();
        assert_eq!(more.get_urls().len(), 2);
        // Liked: ten minutes.
        let liked = FakeHttp::reads(vec![empty(), empty()], vec![]);
        let now = clock(T0);
        run(&liked, &creds, &now, |c| liked_with(c, None, false)).unwrap();
        now.store(T0 + LIKED_TTL - 1, Ordering::SeqCst);
        run(&liked, &creds, &now, |c| liked_with(c, None, false)).unwrap();
        assert_eq!(liked.get_urls().len(), 1);
        now.store(T0 + LIKED_TTL, Ordering::SeqCst);
        run(&liked, &creds, &now, |c| liked_with(c, None, false)).unwrap();
        assert_eq!(liked.get_urls().len(), 2);
        // A playlist's pages: an hour; its video details: a day, shared by id; fresh reads details again.
        let page = || ok(json!({ "items": [item("youtube#video", VID_A, "Glass Harbor")] }));
        let details = || ok(json!({ "items": [video(VID_A, "Glass Harbor", "PT3M34S", json!({}))] }));
        let items = FakeHttp::reads(vec![page(), details(), page(), page(), details(), page(), details()], vec![]);
        let now = clock(T0);
        run(&items, &creds, &now, |c| items_with(c, "PLone", None, false)).unwrap();
        assert_eq!(items.get_urls().len(), 2);
        now.store(T0 + LISTS_TTL, Ordering::SeqCst);
        run(&items, &creds, &now, |c| items_with(c, "PLone", None, false)).unwrap();
        assert_eq!(items.get_urls().len(), 3, "the page is read again, its details are still cached");
        now.store(T0 + DETAIL_TTL + 5, Ordering::SeqCst);
        run(&items, &creds, &now, |c| items_with(c, "PLone", None, false)).unwrap();
        assert_eq!(items.get_urls().len(), 5, "a day later the details are read again");
        run(&items, &creds, &now, |c| items_with(c, "PLone", None, true)).unwrap();
        assert_eq!(items.get_urls().len(), 7, "fresh reads the page and its details again");
        // Searches: a day.
        let s = FakeHttp::reads(vec![category_answer(), ok(json!({ "items": [] })), ok(json!({ "items": [] }))], vec![]);
        let now = clock(T0);
        run(&s, &creds, &now, |c| search_with(c, "words")).unwrap();
        now.store(T0 + SEARCH_TTL - 1, Ordering::SeqCst);
        run(&s, &creds, &now, |c| search_with(c, "WORDS")).unwrap();
        assert_eq!(s.get_urls().len(), 2);
        now.store(T0 + SEARCH_TTL, Ordering::SeqCst);
        run(&s, &creds, &now, |c| search_with(c, "words")).unwrap();
        assert_eq!(s.get_urls().len(), 3);
    }

    #[test]
    fn the_caches_are_bounded_and_drop_the_oldest() {
        let mut cache: Cache<u32> = Cache::new(3);
        for n in 0..5u32 { cache.put(format!("k{n}"), 10, n); }
        assert_eq!(cache.len(), 3);
        assert_eq!(cache.get("k0", 10, 100), None);
        assert_eq!(cache.get("k1", 10, 100), None);
        assert_eq!(cache.get("k4", 10, 100), Some(4));
        cache.put("k2".into(), 11, 22);
        cache.put("k5".into(), 11, 5);
        assert_eq!(cache.get("k3", 11, 100), None, "the oldest goes first, a rewrite counts as new");
        assert_eq!(cache.get("k2", 11, 100), Some(22));
        assert_eq!(cache.get("k2", 5, 100), None, "a clock that went back never serves it");
        let l = Library::new();
        assert_eq!((l.playlists.cap, l.videos.cap, l.details.cap, l.searches.cap), (200, 200, 5000, 100));
        assert_eq!((LISTS_TTL, LIKED_TTL, DETAIL_TTL, SEARCH_TTL), (3600, 600, 86_400, 86_400));
    }

    fn fill_the_library(creds: &FakeCreds) {
        let http = FakeHttp::reads(vec![ok(json!({ "items": [playlist("PLone", "One", 1, "")] })), category_answer(), ok(json!({ "items": [{ "id": { "videoId": VID_A } }] })), ok(json!({ "items": [video(VID_A, "Glass Harbor", "PT1S", json!({}))] }))], vec![]);
        run(&http, creds, &clock(T0), |c| playlists_with(c, None, false)).unwrap();
        run(&http, creds, &clock(T0), |c| search_with(c, "glass")).unwrap();
        let (a, b, c) = with_lib(|l| (l.playlists.len(), l.details.len() + l.searches.len(), (l.search_count, l.category.clone())));
        assert_eq!((a, b, c), (1, 2, (1, Some("10".to_string()))));
    }
    fn library_is_empty() -> bool { with_lib(|l| l.playlists.len() + l.videos.len() + l.details.len() + l.searches.len() == 0 && l.search_count == 0 && l.category.is_none()) }

    #[test]
    fn sign_out_a_client_change_and_a_forgotten_client_clear_every_cache_and_the_count() {
        let _t = exclusive(); token_in_memory();
        let creds = FakeCreds::new(Some("stored-refresh"));
        fill_the_library(&creds);
        reset_session();
        assert!(library_is_empty());
        token_in_memory();
        fill_the_library(&creds);
        sign_out_with(&FakeHttp::new(vec![reply(200, "")]), &creds, false);
        assert!(library_is_empty());
        let signed_out = FakeCreds::new(None);
        token_in_memory();
        fill_the_library(&FakeCreds::new(Some("stored-refresh")));
        set_client_with(&signed_out, &good_id(), &good_secret(), false).unwrap();
        assert!(library_is_empty());
        token_in_memory();
        fill_the_library(&FakeCreds::new(Some("stored-refresh")));
        forget_client_with(&signed_out, false).unwrap();
        assert!(library_is_empty());
    }

    #[test]
    fn searches_left_is_none_signed_out_and_a_number_signed_in() {
        let _t = exclusive();
        let signed_out = FakeCreds::new(None);
        assert_eq!(status_with(&signed_out, || Some(client())).searches_left, None);
        assert_eq!(status_with(&signed_out, || None).searches_left, None);
        let signed_in = FakeCreds::new(Some("stored-refresh"));
        assert_eq!(status_with(&signed_in, || Some(client())).searches_left, Some(SEARCH_DAILY));
        with_lib(|l| { l.used(unix_now()); l.search_count = SEARCH_DAILY - 5; });
        assert_eq!(status_with(&signed_in, || Some(client())).searches_left, Some(5));
        assert_eq!(status_with(&signed_in, || None).searches_left, Some(5));
    }

    #[test]
    fn a_failed_read_leaves_the_session_and_the_other_caches_alone() {
        let _t = exclusive(); token_in_memory();
        let creds = FakeCreds::new(Some("stored-refresh"));
        fill_the_library(&creds);
        let http = FakeHttp::reads(vec![reply(500, "")], vec![]);
        assert_eq!(run(&http, &creds, &clock(T0), |c| liked_with(c, None, false)).err(), Some(DOWN));
        assert_eq!(with_lib(|l| l.playlists.len()), 1);
        assert_eq!(creds.refresh_value().as_deref(), Some("stored-refresh"));
    }

    #[test]
    fn reading_never_puts_a_title_a_query_or_a_token_in_the_log() {
        let _t = exclusive();
        let sentinel = "sentinel_qzx";
        let hostile = format!(r#"{{"error":{{"message":"{sentinel}","errors":[{{"reason":"{sentinel}"}}],"status":"{sentinel}"}},"items":[{{"id":"{sentinel}"}}]}}"#);
        let creds = FakeCreds::new(Some(sentinel));
        for status in [400, 401, 403, 404, 429, 500, 598] {
            token_in_memory();
            let http = FakeHttp::reads((0..8).map(|_| reply(status, &hostile)).collect(), vec![]);
            let now = clock(T0);
            let _ = run(&http, &creds, &now, |c| playlists_with(c, Some(sentinel), true));
            let _ = run(&http, &creds, &now, |c| playlists_with(c, None, true));
            let _ = run(&http, &creds, &now, |c| items_with(c, "PLsentinel_qzx", None, true));
            let _ = run(&http, &creds, &now, |c| liked_with(c, None, true));
            let _ = run(&http, &creds, &now, |c| items_with(c, sentinel, Some(sentinel), true));
            let _ = run(&http, &creds, &now, |c| liked_with(c, Some(sentinel), true));
            let _ = run(&http, &creds, &now, |c| search_with(c, &format!("{sentinel} {status}")));
            with_lib(|l| *l = Library::new());
        }
        // A good page that carries sentinel titles, then a failing detail call.
        token_in_memory();
        let titled = FakeHttp::reads(vec![ok(json!({ "items": [item("youtube#video", VID_A, sentinel)] })), reply(403, &hostile)], vec![]);
        let _ = run(&titled, &creds, &clock(T0), |c| items_with(c, "PLsentinel_qzx", None, true));
        let all = crate::wall2_youtube_log::test_lines();
        let (drops, lines): (Vec<String>, Vec<String>) = all.into_iter().partition(|l| l.starts_with("thumb-drop "));
        assert!(drops.iter().all(|l| drop_line_is_fixed(l)), "{drops:?}");
        assert!(lines.iter().any(|l| l.starts_with("read-failed ")) && lines.iter().any(|l| l.starts_with("search-failed ")));
        for text in &lines {
            assert!(!text.contains("sentinel") && !text.contains("qzx"), "{text}");
            assert!(text.split(" why=").next().unwrap_or("").bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'-' | b' ' | b'=' | b'\n')), "{text}");
        }
    }

    #[test]
    fn good_reads_log_an_event_a_status_and_a_time_only() {
        let _t = exclusive(); token_in_memory();
        let creds = FakeCreds::new(Some("r"));
        let http = FakeHttp::reads(vec![ok(json!({ "items": [] })), category_answer(), ok(json!({ "items": [] }))], vec![]);
        run(&http, &creds, &clock(T0), |c| playlists_with(c, None, true)).unwrap();
        run(&http, &creds, &clock(T0), |c| search_with(c, "glass harbor")).unwrap();
        let lines = crate::wall2_youtube_log::test_lines();
        assert!(lines.iter().any(|l| l.starts_with("read-ok none 200 ")));
        assert!(lines.iter().any(|l| l.starts_with("search-ok none 200 ")));
        assert!(lines.iter().all(|l| !l.contains("glass")));
    }

    #[test]
    fn the_content_security_policy_gains_only_the_thumbnail_and_logo_hosts() {
        let conf: Value = serde_json::from_str(include_str!("../tauri.wall2.conf.json")).unwrap();
        let security = &conf["app"]["security"];
        let images = "'self' data: https://*.scdn.co https://*.spotifycdn.com https://i.ytimg.com https://yt3.ggpht.com https://yt4.ggpht.com https://lh3.googleusercontent.com https://yt3.googleusercontent.com";
        let rest = |script: &str, style: &str, connect: &str| json!({
            "default-src": "'none'", "script-src": script, "style-src": style, "img-src": images, "font-src": "'self'", "media-src": "https://wallcap.localhost", "connect-src": connect,
            "frame-src": "https://www.youtube-nocookie.com https://player.twitch.tv", "frame-ancestors": "'none'", "base-uri": "'none'", "form-action": "'none'", "object-src": "'none'",
        });
        assert_eq!(security["csp"], rest("'self'", "'self'", "'self' ipc: http://ipc.localhost https://ipc.localhost"));
        assert_eq!(security["devCsp"], rest("'self' 'unsafe-inline'", "'self' 'unsafe-inline'", "'self' ipc: http://ipc.localhost https://ipc.localhost http://localhost:1421 ws://localhost:1421"));
        for key in ["csp", "devCsp"] { assert_eq!(security[key]["media-src"], "https://wallcap.localhost"); }
        for key in ["csp", "devCsp"] { assert_eq!(security[key]["img-src"].as_str().unwrap().matches("https://i.ytimg.com").count(), 1); }
    }

    // ---- fix round: sign-in generations, paging, concurrent searches ---------------------------

    /// A fake whose reads wait at a gate (until `open`), so two calls can overlap deterministically.
    struct GateHttp { gets: Mutex<VecDeque<Result<HttpReply, ()>>>, started: std::sync::atomic::AtomicUsize, open: Mutex<bool>, ready: std::sync::Condvar, urls: Mutex<Vec<String>> }
    impl GateHttp {
        fn new(gets: Vec<Result<HttpReply, ()>>) -> Self { Self { gets: Mutex::new(gets.into()), started: std::sync::atomic::AtomicUsize::new(0), open: Mutex::new(false), ready: std::sync::Condvar::new(), urls: Mutex::new(Vec::new()) } }
        fn release(&self) { *lock(&self.open) = true; self.ready.notify_all(); }
        fn started(&self) -> usize { self.started.load(Ordering::SeqCst) }
        fn urls(&self) -> Vec<String> { lock(&self.urls).clone() }
    }
    impl Http for GateHttp {
        fn post_form(&self, _: &str, _: &[(&str, &str)], _: Duration) -> Result<HttpReply, ()> { Err(()) }
        fn get(&self, url: &str, _: &str, _: u64, _: Duration) -> Result<HttpReply, ()> {
            lock(&self.urls).push(url.to_string());
            self.started.fetch_add(1, Ordering::SeqCst);
            let mut open = lock(&self.open);
            while !*open { open = self.ready.wait(open).unwrap_or_else(|e| e.into_inner()); }
            drop(open);
            lock(&self.gets).pop_front().unwrap_or(Err(()))
        }
    }
    fn wait_until(what: &str, mut done: impl FnMut() -> bool) {
        let end = Instant::now() + Duration::from_secs(5);
        while !done() { assert!(Instant::now() < end, "timed out waiting for {what}"); std::thread::sleep(Duration::from_millis(5)); }
    }
    fn library_sizes() -> usize { with_lib(|l| l.playlists.len() + l.videos.len() + l.details.len() + l.searches.len() + l.found.len() + l.paging.len()) }

    #[test]
    fn a_new_sign_in_never_gets_the_first_accounts_library() {
        let _t = exclusive(); token_in_memory();
        let creds_a = FakeCreds::new(Some("refresh-of-a"));
        let a_list = || ok(json!({ "items": [playlist("PLaccounta", "Private mix of A", 3, "")] }));
        let http_a = FakeHttp::reads(vec![a_list(), ok(json!({ "items": [video(VID_A, "A liked", "PT1S", json!({}))] })), category_answer(), ok(json!({ "items": [{ "id": { "videoId": VID_B } }] })), ok(json!({ "items": [video(VID_B, "A search", "PT1S", json!({}))] }))], vec![]);
        run(&http_a, &creds_a, &clock(T0), |c| playlists_with(c, None, false)).unwrap();
        run(&http_a, &creds_a, &clock(T0), |c| liked_with(c, None, false)).unwrap();
        run(&http_a, &creds_a, &clock(T0), |c| search_with(c, "a words")).unwrap();
        assert!(library_sizes() > 0);
        assert_eq!(with_lib(|l| l.used(T0)), 1);
        // A's grant is refused: the library goes, the day's search count stays (it belongs to the client's quota).
        let refused = FakeHttp::new(vec![reply(400, r#"{"error":"invalid_grant"}"#)]);
        assert_eq!(access_with(&client(), true, &refused, &creds_a), Err(SIGN_AGAIN));
        assert_eq!(library_sizes(), 0);
        assert_eq!(with_lib(|l| l.used(T0)), 1);
        // B signs in: save_sign_in also clears, and the first read as B goes to Google and shows none of A's.
        let creds_b = FakeCreds::new(None);
        // (Something A's session left behind between the refusal and the new sign-in.)
        let http_stale = FakeHttp::reads(vec![a_list()], vec![]);
        token_in_memory();
        run(&http_stale, &FakeCreds::new(Some("refresh-of-a")), &clock(T0), |c| playlists_with(c, None, false)).unwrap();
        assert!(library_sizes() > 0);
        save_sign_in(&creds_b, "refresh-of-b", "access-of-b".into(), 3600).unwrap();
        assert_eq!(library_sizes(), 0);
        assert_eq!(with_lib(|l| l.used(T0)), 1);
        let http_b = FakeHttp::reads(vec![ok(json!({ "items": [playlist("PLaccountb", "Mix of B", 5, "")] }))], vec![]);
        let page = run(&http_b, &creds_b, &clock(T0 + 5), |c| playlists_with(c, None, false)).unwrap();
        assert_eq!(page.items.iter().map(|p| p.title.as_str()).collect::<Vec<_>>(), ["Mix of B"]);
        assert_eq!(http_b.get_urls().len(), 1, "the read went to Google");
        assert_eq!(lock(&http_b.get_calls)[0].1, "access-of-b");
    }

    #[test]
    fn a_read_held_across_a_clear_writes_nothing_back() {
        let _t = exclusive(); token_in_memory();
        let creds = FakeCreds::new(Some("stored-refresh"));
        let http = GateHttp::new(vec![ok(json!({ "items": [playlist("PLheld", "Held mix", 1, "")], "nextPageToken": "held_token" }))]);
        std::thread::scope(|s| {
            let reader = s.spawn(|| run_dyn(&http, &creds, &clock(T0), |c| playlists_with(c, None, false)));
            wait_until("the read to start", || http.started() == 1);
            clear_library(false);
            http.release();
            let page = reader.join().unwrap().unwrap();
            assert_eq!(page.items.len(), 1, "the reader still gets its answer");
        });
        assert_eq!(library_sizes(), 0, "but nothing of it was written after the clear");
        // A search held across a clear: no answer is cached and no unit stays reserved.
        let gate = GateHttp::new(vec![category_answer(), ok(json!({ "items": [{ "id": { "videoId": VID_A } }] })), ok(json!({ "items": [video(VID_A, "Held clip", "PT1S", json!({}))] }))]);
        std::thread::scope(|s| {
            let reader = s.spawn(|| run_dyn(&gate, &creds, &clock(T0), |c| search_with(c, "held words")));
            wait_until("the search to start", || gate.started() == 1);
            clear_library(false);
            gate.release();
            assert!(reader.join().unwrap().is_ok());
        });
        assert_eq!(library_sizes(), 0);
    }
    fn run_dyn<R>(http: &dyn Http, creds: &FakeCreds, now: &std::sync::atomic::AtomicU64, f: impl FnOnce(&Ctx) -> R) -> R {
        let c = client();
        let clock = || now.load(Ordering::SeqCst);
        f(&Ctx { http, creds, client: &c, now: &clock })
    }

    #[test]
    fn page_41_and_a_token_never_handed_out_are_invalid_natively() {
        let _t = exclusive(); token_in_memory();
        let creds = FakeCreds::new(Some("r"));
        let chain = |n: usize| (0..n).map(|i| ok(json!({ "items": [], "nextPageToken": format!("tok{}", i + 1) }))).collect::<Vec<_>>();
        let lists: [(&str, Box<dyn Fn(&Ctx, Option<&str>, bool) -> Result<usize, &'static str>>); 3] = [
            ("playlists", Box::new(|c, t, f| playlists_with(c, t, f).map(|p| p.items.len()))),
            ("items", Box::new(|c, t, f| items_with(c, "PLpaged", t, f).map(|p| p.items.len()))),
            ("liked", Box::new(|c, t, f| liked_with(c, t, f).map(|p| p.items.len()))),
        ];
        for (name, read) in &lists {
            with_lib(|l| *l = Library::new());
            let http = FakeHttp::reads(chain(41), vec![]);
            let at = clock(T0);
            // A token before any first page was served, and one made up: refused with no request.
            assert_eq!(run(&http, &creds, &at, |c| read(c, Some("tok1"), false)), Err(INVALID), "{name}: before page one");
            run(&http, &creds, &at, |c| read(c, None, false)).unwrap();
            assert_eq!(run(&http, &creds, &at, |c| read(c, Some("zzz"), false)), Err(INVALID), "{name}: never handed out");
            assert_eq!(run(&http, &creds, &at, |c| read(c, Some("tok2"), false)), Err(INVALID), "{name}: skipping a page");
            assert_eq!(http.get_urls().len(), 1);
            // Pages 2 to 40 follow the chain; page 41 is refused.
            for page in 2..=40 { assert!(run(&http, &creds, &at, |c| read(c, Some(&format!("tok{}", page - 1)), false)).is_ok(), "{name}: page {page}"); }
            assert_eq!(http.get_urls().len(), 40);
            assert_eq!(run(&http, &creds, &at, |c| read(c, Some("tok40"), false)), Err(INVALID), "{name}: page 41");
            assert_eq!(http.get_urls().len(), 40, "{name}: page 41 sent nothing");
            // Reading the first page again starts the count again.
            let again = FakeHttp::reads(chain(2), vec![]);
            run(&again, &creds, &at, |c| read(c, None, true)).unwrap();
            assert!(run(&again, &creds, &at, |c| read(c, Some("tok1"), false)).is_ok(), "{name}: after a new first page");
            assert_eq!(run(&again, &creds, &at, |c| read(c, Some("tok40"), false)), Err(INVALID));
        }
    }

    #[test]
    fn two_readers_of_one_list_page_through_it_without_voiding_each_other() {
        let _t = exclusive(); token_in_memory();
        with_lib(|l| *l = Library::new());
        let creds = FakeCreds::new(Some("r"));
        let page = |next: &str| ok(json!({ "items": [], "nextPageToken": next }));
        // Reader A (the library) reads pages 1 and 2; reader B (the queue) reads page 1 again (fresh), then A goes on with tok2.
        let http = FakeHttp::reads(vec![page("tok1"), page("tok2"), page("tok1"), page("tok3"), page("tok2")], vec![]);
        let at = clock(T0);
        run(&http, &creds, &at, |c| items_with(c, "PLshared", None, false)).unwrap();
        run(&http, &creds, &at, |c| items_with(c, "PLshared", Some("tok1"), false)).unwrap();
        run(&http, &creds, &at, |c| items_with(c, "PLshared", None, true)).unwrap();
        assert!(run(&http, &creds, &at, |c| items_with(c, "PLshared", Some("tok2"), true)).is_ok(), "A's token survives B's first page");
        assert!(run(&http, &creds, &at, |c| items_with(c, "PLshared", Some("tok1"), true)).is_ok(), "B's own token works too");
        // A token no page handed out is still refused, and so is a token of another list.
        assert_eq!(run(&http, &creds, &at, |c| items_with(c, "PLshared", Some("tok9"), false)).err(), Some(INVALID));
        assert_eq!(run(&http, &creds, &at, |c| items_with(c, "PLother", Some("tok1"), false)).err(), Some(INVALID));
        assert_eq!(http.get_urls().len(), 5);
        // The kept tokens are capped at MAX_PAGES - 1 per list.
        let kept = with_lib(|l| l.paging.get("i:PLshared", T0, u64::MAX).unwrap().len());
        assert_eq!(kept, 3);
    }

    #[test]
    fn the_kept_tokens_of_a_list_never_pass_the_page_cap() {
        let _t = exclusive();
        with_lib(|l| *l = Library::new());
        let gen = lib_gen();
        for i in 0..100 { page_served(gen, "l", None, &Some(format!("t{i}")), T0); }
        assert_eq!(with_lib(|l| l.paging.get("l", T0, u64::MAX).unwrap().len()), MAX_PAGES - 1);
        assert!(page_check("l", Some("t0"), T0).is_ok());
        assert_eq!(page_check("l", Some(&format!("t{}", MAX_PAGES - 1)), T0), Err(INVALID));
    }

    const MIX_ID: &str = "RDCLAK5uy_kmPRjHDECIcuVwnKsx2Ng7fyNgFKWNJFs";
    const ALBUM_ID: &str = "OLAK5uy_abcdefghijklmnopqrstuvwxyz0123456";
    fn info_item(id: &str, title: &str, count: Option<u64>, thumb: Option<&str>) -> Value {
        let mut v = json!({ "id": id, "snippet": { "title": title, "channelTitle": "Some Channel" }, "contentDetails": {} });
        if let Some(n) = count { v["contentDetails"]["itemCount"] = json!(n); }
        if let Some(u) = thumb { v["snippet"]["thumbnails"] = json!({ "medium": { "url": u } }); }
        v
    }

    #[test]
    fn list_info_shapes_checks_and_caches_by_id() {
        let _t = exclusive(); token_in_memory();
        with_lib(|l| *l = Library::new());
        let creds = FakeCreds::new(Some("r"));
        let answer = ok(json!({ "items": [
            info_item(MIX_ID, "Electronic Euphoria", Some(75), Some(&format!("https://i.ytimg.com/vi/{VID_A}/hqdefault.jpg"))),
            info_item(ALBUM_ID, "Petals\u{202e}Fall", Some(0), Some("https://i.ytimg.com/s_p/OLAK5uy_x/maxresdefault.jpg")),
            info_item("PLnotasked12345", "Not asked", Some(3), None),
        ] }));
        let http = FakeHttp::reads(vec![answer, ok(json!({ "items": [] }))], vec![]);
        let at = clock(T0);
        let ids = vec![MIX_ID.to_string(), ALBUM_ID.to_string(), "RDTMAK5uy_gone0000000".to_string(), MIX_ID.to_string()];
        let got = run(&http, &creds, &at, |c| list_info_with(c, &ids)).unwrap();
        assert_eq!(got.len(), 2, "the unanswered id and the one not asked are left out, the duplicate asked once");
        assert_eq!(got[0], YtListInfo { id: MIX_ID.into(), title: Some("Electronic Euphoria".into()), channel: Some("Some Channel".into()), thumb: Some(video_thumb(VID_A)), count: Some(75) });
        assert_eq!(got[1].count, None, "a zero count is kept as none");
        assert_eq!(got[1].thumb.as_deref(), Some("https://i.ytimg.com/s_p/OLAK5uy_x/maxresdefault.jpg"), "a Music list's own square art passes");
        assert_eq!(got[1].title.as_deref(), Some("PetalsFall"));
        let urls = http.get_urls();
        assert_eq!(urls.len(), 1);
        assert!(urls[0].starts_with("https://www.googleapis.com/youtube/v3/playlists?") && urls[0].contains("part=snippet%2CcontentDetails") && urls[0].contains("fields="));
        assert!(!urls[0].contains("mine="));
        // Asked again within the day: from memory, no request.
        let again = run(&http, &creds, &at, |c| list_info_with(c, &[MIX_ID.to_string()])).unwrap();
        assert_eq!(again.len(), 1);
        assert_eq!(http.get_urls().len(), 1);
        // The log line carries counts only.
        let line = crate::wall2_youtube_log::test_lines().into_iter().rev().find(|l| l.starts_with("list-info")).unwrap();
        assert_eq!(line, "list-info found=2 none=1 thumb-vi=1 thumb-sp=1 thumb-gu=0 thumb-other=0\n");
        assert!(!line.contains(MIX_ID) && !line.contains("Euphoria"));
        // The unanswered id is not asked again within the hour (no request, so no call of the cap), and is after it.
        let gone = "RDTMAK5uy_gone0000000".to_string();
        assert!(run(&http, &creds, &at, |c| list_info_with(c, &[gone.clone(), MIX_ID.to_string()])).unwrap().len() == 1);
        assert_eq!(http.get_urls().len(), 1);
        assert_eq!(with_lib(|l| l.list_info_count), 1);
        at.store(T0 + LIST_INFO_NONE_TTL + 1, Ordering::SeqCst);
        let _ = run(&http, &creds, &at, |c| list_info_with(c, &[gone.clone()]));
        assert_eq!(http.get_urls().len(), 2);
    }

    #[test]
    fn list_info_refuses_bad_ids_and_holds_an_hourly_cap() {
        let _t = exclusive(); token_in_memory();
        with_lib(|l| *l = Library::new());
        let creds = FakeCreds::new(Some("r"));
        let http = FakeHttp::reads((0..10).map(|_| ok(json!({ "items": [] }))).collect(), vec![]);
        let at = clock(T0);
        assert_eq!(run(&http, &creds, &at, |c| list_info_with(c, &[])).err(), Some(INVALID));
        assert_eq!(run(&http, &creds, &at, |c| list_info_with(c, &["PLshort".to_string()])).err(), Some(INVALID));
        assert_eq!(run(&http, &creds, &at, |c| list_info_with(c, &[format!("{MIX_ID}&x=1")])).err(), Some(INVALID));
        assert_eq!(run(&http, &creds, &at, |c| list_info_with(c, &vec![MIX_ID.to_string(); 51])).err(), Some(INVALID));
        assert!(http.get_urls().is_empty());
        // A new unanswered id each call, so the hour's memory of ids with no answer never serves one.
        let fresh = |n: u32| vec![format!("RDCLAK5uy_cap{n:024}")];
        for n in 0..LIST_INFO_HOURLY { assert!(run(&http, &creds, &at, |c| list_info_with(c, &fresh(n))).is_ok()); }
        assert_eq!(run(&http, &creds, &at, |c| list_info_with(c, &fresh(90))).err(), Some(BUSY));
        assert_eq!(http.get_urls().len(), LIST_INFO_HOURLY as usize);
        // The next hour opens again.
        at.store(T0 + 3600, Ordering::SeqCst);
        assert!(run(&http, &creds, &at, |c| list_info_with(c, &fresh(91))).is_ok());
    }

    #[test]
    fn a_cached_page_follows_the_same_paging_rule() {
        let _t = exclusive(); token_in_memory();
        let creds = FakeCreds::new(Some("r"));
        let http = FakeHttp::reads(vec![ok(json!({ "items": [], "nextPageToken": "tok1" })), ok(json!({ "items": [] }))], vec![]);
        let at = clock(T0);
        run(&http, &creds, &at, |c| playlists_with(c, None, false)).unwrap();
        run(&http, &creds, &at, |c| playlists_with(c, Some("tok1"), false)).unwrap();
        // Served from memory the second time, still only in order.
        run(&http, &creds, &at, |c| playlists_with(c, None, false)).unwrap();
        assert_eq!(run(&http, &creds, &at, |c| playlists_with(c, Some("tok9"), false)).err(), Some(INVALID));
        run(&http, &creds, &at, |c| playlists_with(c, Some("tok1"), false)).unwrap();
        assert_eq!(http.get_urls().len(), 2);
    }

    #[test]
    fn the_same_words_in_flight_share_one_search() {
        let _t = exclusive(); token_in_memory();
        let creds = FakeCreds::new(Some("r"));
        let gate = GateHttp::new(vec![category_answer(), ok(json!({ "items": [{ "id": { "videoId": VID_A } }] })), ok(json!({ "items": [video(VID_A, "Glass Harbor", "PT3M34S", json!({}))] }))]);
        let (first, second) = std::thread::scope(|s| {
            let a = s.spawn(|| run_dyn(&gate, &creds, &clock(T0), |c| search_with(c, "Night Drive")));
            wait_until("the first search to start", || gate.started() == 1);
            let b = s.spawn(|| run_dyn(&gate, &creds, &clock(T0), |c| search_with(c, "  night DRIVE ")));
            std::thread::sleep(Duration::from_millis(80));
            gate.release();
            (a.join().unwrap(), b.join().unwrap())
        });
        assert_eq!(first.as_ref().unwrap().items.len(), 1);
        assert_eq!(first, second);
        assert_eq!(gate.urls().iter().filter(|u| u.contains("search?")).count(), 1, "one search.list call");
        assert_eq!(gate.urls().len(), 3);
        assert_eq!(with_lib(|l| l.used(T0)), 1, "one unit spent");
        assert!(lock(&FLIGHTS).is_empty(), "the flight is over");
    }

    #[test]
    fn two_searches_starting_one_under_the_cap_spend_one_unit() {
        let _t = exclusive(); token_in_memory();
        let creds = FakeCreds::new(Some("r"));
        with_lib(|l| { l.used(T0); l.search_count = SEARCH_DAILY - 1; });
        let gate = GateHttp::new(vec![category_answer(), ok(json!({ "items": [{ "id": { "videoId": VID_A } }] })), ok(json!({ "items": [video(VID_A, "Glass Harbor", "PT3M34S", json!({}))] }))]);
        let (one, two) = std::thread::scope(|s| {
            let a = s.spawn(|| run_dyn(&gate, &creds, &clock(T0), |c| search_with(c, "first words")));
            wait_until("the first search to start", || gate.started() == 1);
            // The unit is reserved before the call: the second search is refused without any request.
            let two = run_dyn(&gate, &creds, &clock(T0), |c| search_with(c, "second words"));
            assert_eq!(gate.started(), 1);
            gate.release();
            (a.join().unwrap(), two)
        });
        assert!(one.is_ok());
        assert_eq!(two.err(), Some(QUOTA));
        assert_eq!(gate.urls().iter().filter(|u| u.contains("search?")).count(), 1);
        assert_eq!(with_lib(|l| l.used(T0)), SEARCH_DAILY);
    }

    #[test]
    fn a_failed_details_read_keeps_the_search_answer_and_a_retry_spends_nothing() {
        let _t = exclusive(); token_in_memory();
        let creds = FakeCreds::new(Some("r"));
        let found = ok(json!({ "items": [{ "id": { "videoId": VID_A } }, { "id": { "videoId": VID_B } }] }));
        let http = FakeHttp::reads(vec![category_answer(), found, reply(500, "")], vec![]);
        let at = clock(T0);
        assert_eq!(run(&http, &creds, &at, |c| search_with(c, "keep me")).err(), Some(DOWN));
        assert_eq!(with_lib(|l| l.used(T0)), 1);
        let retry = FakeHttp::reads(vec![ok(json!({ "items": [video(VID_A, "Glass Harbor", "PT3M34S", json!({})), video(VID_B, "Low Tide Motel", "PT4M12S", json!({}))] }))], vec![]);
        let page = run(&retry, &creds, &at, |c| search_with(c, "keep me")).unwrap();
        assert_eq!(page.items.len(), 2);
        let urls = retry.get_urls();
        assert_eq!(urls.len(), 1, "only the details read repeated");
        assert!(urls[0].contains("videos?") && !urls[0].contains("search?"));
        assert_eq!(with_lib(|l| l.used(T0)), 1, "no second search was spent");
        // And it is a finished answer now: the same words again need nothing.
        assert!(run(&retry, &creds, &at, |c| search_with(c, "KEEP me")).is_ok());
        assert_eq!(retry.get_urls().len(), 1);
    }

    fn list_hits(ids: &[&str]) -> Result<HttpReply, ()> { ok(json!({ "items": ids.iter().map(|id| json!({ "id": { "kind": "youtube#playlist", "playlistId": id } })).collect::<Vec<_>>() })) }
    fn list_details(rows: &[(&str, &str, u64)]) -> Result<HttpReply, ()> {
        ok(json!({ "items": rows.iter().map(|(id, title, n)| json!({ "id": id, "snippet": { "title": title, "thumbnails": { "medium": { "url": format!("https://i.ytimg.com/vi/{VID_A}/mqdefault.jpg") } } }, "contentDetails": { "itemCount": n } })).collect::<Vec<_>>() }))
    }

    #[test]
    fn a_playlist_search_is_one_call_then_one_details_read_and_a_repeat_costs_nothing() {
        let _t = exclusive(); token_in_memory();
        let creds = FakeCreds::new(Some("stored-refresh"));
        let now = clock(T0);
        // The details come back in another order than the hits; the answer keeps the search order.
        let http = FakeHttp::reads(vec![list_hits(&["PLnight_drive", "PLrain", "PLnight_drive", "x", "bad id!"]), list_details(&[("PLrain", "Rain", 28), ("PLnight_drive", "Night Drive", 41)])], vec![]);
        let first = run(&http, &creds, &now, |c| playlist_search_answer(c, "  Night Drive ")).unwrap();
        assert_eq!(first.playlists.iter().map(|p| (p.id.as_str(), p.count)).collect::<Vec<_>>(), [("PLnight_drive", 41), ("PLrain", 28)]);
        assert_eq!(first.searches_left, SEARCH_DAILY - 1);
        let urls = http.get_urls();
        assert_eq!(urls.len(), 2, "one search.list and one playlists.list");
        for part in ["search?", "type=playlist", "maxResults=20", "q=Night%20Drive&", "fields=items%28id%2FplaylistId%29"] { assert!(urls[0].contains(part), "{part} in {}", urls[0]); }
        assert!(!urls[0].contains("videoCategoryId") && !urls[0].contains("videoEmbeddable"), "{}", urls[0]);
        for part in ["playlists?", "id=PLnight_drive%2CPLrain", "contentDetails"] { assert!(urls[1].contains(part), "{part} in {}", urls[1]); }
        // The same words again (other case and spaces) come from memory: no call, no unit.
        let again = run(&http, &creds, &now, |c| playlist_search_answer(c, "night drive")).unwrap();
        assert_eq!(again, first);
        assert_eq!(http.get_urls().len(), 2);
        assert_eq!(with_lib(|l| l.used(T0)), 1);
        // New words spend one more unit and make their own two calls.
        let more = FakeHttp::reads(vec![list_hits(&["PLcalm"]), list_details(&[("PLcalm", "Calm", 9)])], vec![]);
        let other = run(&more, &creds, &now, |c| playlist_search_answer(c, "calm")).unwrap();
        assert_eq!((other.playlists.len(), other.searches_left), (1, SEARCH_DAILY - 2));
        assert_eq!(more.get_urls().len(), 2);
        // A song search with the same words is its own search with its own cache.
        assert_eq!(with_lib(|l| l.searches.len()), 0);
    }

    #[test]
    fn a_playlist_search_with_no_hits_reads_no_details() {
        let _t = exclusive(); token_in_memory();
        let creds = FakeCreds::new(Some("r"));
        let http = FakeHttp::reads(vec![list_hits(&[])], vec![]);
        let answer = run(&http, &creds, &clock(T0), |c| playlist_search_answer(c, "zzzz")).unwrap();
        assert!(answer.playlists.is_empty());
        assert_eq!(http.get_urls().len(), 1);
    }

    #[test]
    fn a_playlist_search_reserves_before_sending_refunds_an_unsent_call_and_fills_on_quota() {
        let _t = exclusive(); token_in_memory();
        let at = clock(T0);
        // Nothing left: refused with no request.
        let creds = FakeCreds::new(Some("r"));
        with_lib(|l| { l.used(T0); l.search_count = SEARCH_DAILY; });
        let none = FakeHttp::reads(vec![], vec![]);
        assert_eq!(run(&none, &creds, &at, |c| playlist_search_answer(c, "full")).err(), Some(QUOTA));
        assert!(none.get_urls().is_empty());
        // A call that never left (no stored sign-in, so no token) gives its unit back.
        clear_library(false);
        *lock(&TOKEN) = None;
        let signed_out = FakeCreds::new(None);
        let http = FakeHttp::reads(vec![], vec![]);
        assert!(run(&http, &signed_out, &at, |c| playlist_search_answer(c, "never sent")).is_err());
        assert!(http.get_urls().is_empty());
        assert_eq!(with_lib(|l| l.used(T0)), 0, "refunded");
        // A call that left and failed keeps its unit.
        token_in_memory();
        let down = FakeHttp::reads(vec![reply(500, "")], vec![]);
        assert_eq!(run(&down, &creds, &at, |c| playlist_search_answer(c, "went out")).err(), Some(DOWN));
        assert_eq!(with_lib(|l| l.used(T0)), 1);
        // A quota answer fills the day's count.
        let quota = FakeHttp::reads(vec![reply(403, r#"{"error":{"errors":[{"reason":"quotaExceeded"}]}}"#)], vec![]);
        assert_eq!(run(&quota, &creds, &at, |c| playlist_search_answer(c, "over")).err(), Some(QUOTA));
        assert_eq!(with_lib(|l| l.used(T0)), SEARCH_DAILY);
    }

    #[test]
    fn a_failed_playlist_details_read_keeps_the_hits_and_a_retry_spends_nothing() {
        let _t = exclusive(); token_in_memory();
        let creds = FakeCreds::new(Some("r"));
        let at = clock(T0);
        let http = FakeHttp::reads(vec![list_hits(&["PLnight_drive"]), reply(500, "")], vec![]);
        assert_eq!(run(&http, &creds, &at, |c| playlist_search_answer(c, "keep me")).err(), Some(DOWN));
        assert_eq!(with_lib(|l| l.used(T0)), 1);
        let retry = FakeHttp::reads(vec![list_details(&[("PLnight_drive", "Night Drive", 41)])], vec![]);
        let answer = run(&retry, &creds, &at, |c| playlist_search_answer(c, "keep me")).unwrap();
        assert_eq!(answer.playlists.len(), 1);
        let urls = retry.get_urls();
        assert!(urls.len() == 1 && urls[0].contains("playlists?") && !urls[0].contains("search?"));
        assert_eq!(with_lib(|l| l.used(T0)), 1);
        assert_eq!(answer.searches_left, SEARCH_DAILY - 1);
    }

    #[test]
    fn the_same_playlist_words_in_flight_share_one_search() {
        let _t = exclusive(); token_in_memory();
        let creds = FakeCreds::new(Some("r"));
        let gate = GateHttp::new(vec![list_hits(&["PLnight_drive"]), list_details(&[("PLnight_drive", "Night Drive", 41)])]);
        let (first, second) = std::thread::scope(|s| {
            let a = s.spawn(|| run_dyn(&gate, &creds, &clock(T0), |c| search_playlists_with(c, "Night Drive")));
            wait_until("the first search to start", || gate.started() == 1);
            let b = s.spawn(|| run_dyn(&gate, &creds, &clock(T0), |c| search_playlists_with(c, "  night DRIVE ")));
            std::thread::sleep(Duration::from_millis(80));
            gate.release();
            (a.join().unwrap(), b.join().unwrap())
        });
        assert_eq!(first.as_ref().unwrap().len(), 1);
        assert_eq!(first, second);
        assert_eq!(gate.urls().iter().filter(|u| u.contains("search?")).count(), 1);
        assert_eq!(with_lib(|l| l.used(T0)), 1);
        assert!(lock(&PLAYLIST_FLIGHTS).is_empty(), "the flight is over");
    }

    #[test]
    fn a_playlist_search_after_a_sign_out_never_joins_the_old_flight() {
        let _t = exclusive(); token_in_memory();
        let creds = FakeCreds::new(Some("r"));
        let gate = GateHttp::new(vec![list_hits(&["PLnight_drive"]), list_hits(&["PLnight_drive"]),
            list_details(&[("PLnight_drive", "Night Drive", 41)]), list_details(&[("PLnight_drive", "Night Drive", 41)])]);
        std::thread::scope(|s| {
            let a = s.spawn(|| run_dyn(&gate, &creds, &clock(T0), |c| search_playlists_with(c, "Night Drive")));
            wait_until("the first search to start", || gate.started() == 1);
            clear_library(true);
            let b = s.spawn(|| run_dyn(&gate, &creds, &clock(T0), |c| search_playlists_with(c, "Night Drive")));
            wait_until("the second search to send its own call", || gate.started() == 2);
            gate.release();
            let _ = (a.join().unwrap(), b.join().unwrap());
        });
        assert_eq!(gate.urls().iter().filter(|u| u.contains("search?")).count(), 2);
        assert!(lock(&PLAYLIST_FLIGHTS).is_empty(), "both flights are over");
    }

    #[test]
    fn the_playlist_search_is_its_own_command_and_the_song_search_stays_videos_only() {
        let source = include_str!("wall2_youtube.rs").replace("\r\n", "\n");
        let song = source.split(["fn search", "_run("].concat().as_str()).nth(1).unwrap_or("");
        let song_body = song.split(["/// Playlist", " search, run only"].concat().as_str()).next().unwrap_or("");
        assert!(song_body.contains("\"video\"") && !song_body.contains("\"playlist\""), "{song_body}");
        let run = source.split(["fn search_playlists", "_run("].concat().as_str()).nth(1).unwrap_or("");
        let run_body = run.split("\n}\n").next().unwrap_or("");
        assert!(run_body.contains("\"playlist\"") && !run_body.contains(["video", "CategoryId"].concat().as_str()), "{run_body}");
    }

    const CH_ONE: &str = "UCaaaaaaaaaaaaaaaaaaaaaa";
    const CH_TWO: &str = "UCbbbbbbbbbbbbbbbbbbbbbb";
    const PL_ONE: &str = "PLrainy_window_lofi";
    const PL_TWO: &str = "PLlofi-beats-to-code";
    fn mixed_hits(items: &[(&str, &str)]) -> Result<HttpReply, ()> {
        ok(json!({ "items": items.iter().map(|(kind, id)| match *kind {
            "video" => json!({ "id": { "kind": "youtube#video", "videoId": id } }),
            "channel" => json!({ "id": { "kind": "youtube#channel", "channelId": id } }),
            _ => json!({ "id": { "kind": "youtube#playlist", "playlistId": id } }),
        }).collect::<Vec<_>>() }))
    }
    fn channel_answer(id: &str, title: &str, subscribers: Option<&str>, pic: &str) -> Result<HttpReply, ()> {
        let stats = match subscribers { Some(n) => json!({ "subscriberCount": n, "hiddenSubscriberCount": false, "videoCount": "340" }), None => json!({ "hiddenSubscriberCount": true, "videoCount": "340" }) };
        ok(json!({ "items": [{ "id": id, "snippet": { "title": title, "thumbnails": { "default": { "url": pic } } }, "statistics": stats }] }))
    }
    fn found_lists(rows: &[(&str, &str, u64)]) -> Result<HttpReply, ()> {
        ok(json!({ "items": rows.iter().map(|(id, title, n)| json!({ "id": id, "snippet": { "title": title, "channelTitle": "Lofi Harbor", "channelId": CH_ONE,
            "thumbnails": { "medium": { "url": format!("https://i.ytimg.com/vi/{VID_A}/mqdefault.jpg") } } }, "contentDetails": { "itemCount": n } })).collect::<Vec<_>>() }))
    }
    fn two_videos() -> Result<HttpReply, ()> { ok(json!({ "items": [video(VID_A, "Glass Harbor", "PT5M50S", json!({})), video(VID_B, "Low Tide Motel", "PT6M27S", json!({}))] })) }
    const PIC: &str = "https://yt3.ggpht.com/abc=s88-c-k";

    #[test]
    fn a_mixed_search_is_one_search_then_three_reads_and_a_repeat_costs_nothing() {
        let _t = exclusive(); token_in_memory();
        let creds = FakeCreds::new(Some("r"));
        let now = clock(T0);
        // The first channel wins, short and repeated playlist ids are dropped, an embed-only video is dropped, YouTube's order stays.
        let hits = mixed_hits(&[("video", VID_C), ("channel", CH_ONE), ("playlist", "PLshort"), ("video", VID_A), ("playlist", PL_ONE), ("channel", CH_TWO),
            ("playlist", PL_ONE), ("playlist", PL_TWO), ("video", "bad id"), ("video", VID_B), ("channel", "UCtooshort")]);
        let details = ok(json!({ "items": [video(VID_B, "Low Tide Motel", "PT6M27S", json!({})), video(VID_A, "Glass Harbor", "PT5M50S", json!({})),
            video(VID_C, "Only on YouTube", "PT1M", json!({ "status": { "embeddable": false, "privacyStatus": "public" } }))] }));
        let http = FakeHttp::reads(vec![hits, details, channel_answer(CH_ONE, "Lofi Harbor", Some("1200000"), PIC), found_lists(&[(PL_TWO, "Lofi beats to code to", 52), (PL_ONE, "Rainy window lofi", 84)])], vec![]);
        let first = run(&http, &creds, &now, |c| mixed_search_answer(c, "  Lofi Beats ")).unwrap();
        assert_eq!(first.videos.iter().map(|v| v.id.as_str()).collect::<Vec<_>>(), [VID_A, VID_B]);
        assert_eq!(first.channel, Some(YtChannel { id: CH_ONE.into(), title: "Lofi Harbor".into(), pic: Some(PIC.into()), subscribers: Some(1_200_000), videos: Some(340) }));
        assert_eq!(first.playlists.iter().map(|p| (p.id.as_str(), p.count)).collect::<Vec<_>>(), [(PL_ONE, 84), (PL_TWO, 52)]);
        assert_eq!((first.playlists[0].channel.as_deref(), first.playlists[0].channel_id.as_deref()), (Some("Lofi Harbor"), Some(CH_ONE)));
        assert_eq!(first.searches_left, SEARCH_DAILY - 1);
        let urls = http.get_urls();
        assert_eq!(urls.len(), 4, "one search.list, then videos, channels and playlists");
        for part in ["search?", "type=video%2Cchannel%2Cplaylist", "maxResults=50", "q=Lofi%20Beats&", "fields=items%28id%28kind%2CvideoId%2CchannelId%2CplaylistId%29%29"] { assert!(urls[0].contains(part), "{part} in {}", urls[0]); }
        assert!(!urls[0].contains("videoCategoryId") && !urls[0].contains("videoEmbeddable"), "{}", urls[0]);
        assert!(urls[1].contains("videos?"));
        for part in ["channels?", "part=snippet%2Cstatistics", &format!("id={CH_ONE}")] { assert!(urls[2].contains(part), "{part} in {}", urls[2]); }
        for part in ["playlists?", &format!("id={PL_ONE}%2C{PL_TWO}&"), "contentDetails"] { assert!(urls[3].contains(part), "{part} in {}", urls[3]); }
        // The same words again (other case and spaces) come from memory: no call, no unit.
        let again = run(&http, &creds, &now, |c| mixed_search_answer(c, "lofi beats")).unwrap();
        assert_eq!(again, first);
        assert_eq!(http.get_urls().len(), 4);
        assert_eq!(with_lib(|l| l.used(T0)), 1);
        // It is a Watch search of its own: the video-only search of the same words is not answered from it.
        assert!(with_lib(|l| l.searches.get("\u{1}any:lofi beats", T0, SEARCH_TTL)).is_none());
    }

    #[test]
    fn a_mixed_search_with_no_channel_or_playlist_is_two_requests() {
        let _t = exclusive(); token_in_memory();
        let creds = FakeCreds::new(Some("r"));
        let http = FakeHttp::reads(vec![mixed_hits(&[("video", VID_A), ("video", VID_B), ("playlist", "PLshort")]), two_videos()], vec![]);
        let found = run(&http, &creds, &clock(T0), |c| mixed_search_answer(c, "rain")).unwrap();
        assert_eq!((found.channel.is_none(), found.playlists.len(), found.videos.len()), (true, 0, 2));
        assert_eq!(http.get_urls().len(), 2);
        // Nothing found at all: the search only.
        let none = FakeHttp::reads(vec![mixed_hits(&[])], vec![]);
        let empty = run(&none, &creds, &clock(T0), |c| mixed_search_answer(c, "zzzz")).unwrap();
        assert_eq!((empty.channel, empty.playlists.len(), empty.videos.len()), (None, 0, 0));
        assert_eq!(none.get_urls().len(), 1);
    }

    #[test]
    fn a_mixed_channel_hides_a_hidden_count_drops_a_foreign_picture_and_empty_playlists() {
        let _t = exclusive(); token_in_memory();
        let creds = FakeCreds::new(Some("r"));
        let http = FakeHttp::reads(vec![mixed_hits(&[("channel", CH_TWO), ("playlist", PL_ONE), ("playlist", PL_TWO)]),
            channel_answer(CH_TWO, "Juno\u{202e} Park", None, "https://evil.example/pic.jpg"), found_lists(&[(PL_ONE, "Empty", 0), (PL_TWO, "Full", 3)])], vec![]);
        let found = run(&http, &creds, &clock(T0), |c| mixed_search_answer(c, "juno")).unwrap();
        let channel = found.channel.unwrap();
        assert_eq!((channel.title.as_str(), channel.pic, channel.subscribers, channel.videos), ("Juno Park", None, None, Some(340)));
        assert_eq!(found.playlists.iter().map(|p| p.id.as_str()).collect::<Vec<_>>(), [PL_TWO]);
        assert_eq!(http.get_urls().len(), 3, "no videos: no details read");
    }

    #[test]
    fn a_channel_answer_for_another_id_or_without_a_name_gives_no_channel() {
        let wrong = json!({ "items": [{ "id": CH_TWO, "snippet": { "title": "Other" } }] });
        assert_eq!(channel_row(&wrong, CH_ONE), None);
        let nameless = json!({ "items": [{ "id": CH_ONE, "snippet": { "title": "  " } }] });
        assert_eq!(channel_row(&nameless, CH_ONE), None);
    }

    #[test]
    fn a_mixed_quota_answer_spends_the_day_and_a_failed_send_is_not_refunded() {
        let _t = exclusive(); token_in_memory();
        let creds = FakeCreds::new(Some("r"));
        let at = clock(T0);
        let down = FakeHttp::reads(vec![reply(500, "")], vec![]);
        assert!(run(&down, &creds, &at, |c| mixed_search_answer(c, "one")).is_err());
        assert_eq!(with_lib(|l| l.used(T0)), 1, "the request left the machine: no refund");
        let quota = FakeHttp::reads(vec![reply(403, r#"{"error":{"errors":[{"reason":"quotaExceeded"}]}}"#)], vec![]);
        assert_eq!(run(&quota, &creds, &at, |c| mixed_search_answer(c, "two")).err(), Some(QUOTA));
        assert_eq!(with_lib(|l| l.used(T0)), SEARCH_DAILY);
        let none = FakeHttp::reads(vec![], vec![]);
        assert_eq!(run(&none, &creds, &at, |c| mixed_search_answer(c, "three")).err(), Some(QUOTA));
        assert!(none.get_urls().is_empty(), "no search past the cap");
    }

    #[test]
    fn a_failed_mixed_details_read_keeps_the_search_and_a_retry_spends_nothing() {
        let _t = exclusive(); token_in_memory();
        let creds = FakeCreds::new(Some("r"));
        let at = clock(T0);
        let http = FakeHttp::reads(vec![mixed_hits(&[("video", VID_A), ("video", VID_B)]), reply(500, "")], vec![]);
        assert_eq!(run(&http, &creds, &at, |c| mixed_search_answer(c, "keep me")).err(), Some(DOWN));
        let retry = FakeHttp::reads(vec![two_videos()], vec![]);
        let found = run(&retry, &creds, &at, |c| mixed_search_answer(c, "keep me")).unwrap();
        assert_eq!(found.videos.len(), 2);
        let urls = retry.get_urls();
        assert!(urls.len() == 1 && urls[0].contains("videos?"), "{urls:?}");
        assert_eq!(with_lib(|l| l.used(T0)), 1, "no second search was spent");
    }

    #[test]
    fn a_failed_channel_or_playlist_read_answers_without_it_and_a_retry_reads_only_that_piece() {
        let _t = exclusive(); token_in_memory();
        let creds = FakeCreds::new(Some("r"));
        let at = clock(T0);
        let http = FakeHttp::reads(vec![mixed_hits(&[("video", VID_A), ("channel", CH_ONE), ("playlist", PL_ONE)]), ok(json!({ "items": [video(VID_A, "Glass Harbor", "PT1S", json!({}))] })), reply(500, ""), reply(500, "")], vec![]);
        let found = run(&http, &creds, &at, |c| mixed_search_answer(c, "harbor")).unwrap();
        assert_eq!((found.videos.len(), found.channel.is_none(), found.playlists.is_empty()), (1, true, true));
        // The same words again read the channel and the playlists only: no search, no details read.
        at.store(T0 + 60, Ordering::SeqCst);
        let retry = FakeHttp::reads(vec![channel_answer(CH_ONE, "Lofi Harbor", Some("5"), PIC), reply(500, "")], vec![]);
        let half = run(&retry, &creds, &at, |c| mixed_search_answer(c, "harbor")).unwrap();
        assert_eq!(half.channel.as_ref().map(|c| c.subscribers), Some(Some(5)));
        assert!(half.playlists.is_empty());
        assert_eq!(half.videos, found.videos);
        let urls = retry.get_urls();
        assert!(urls.len() == 2 && urls[0].contains("channels?") && urls[1].contains("playlists?"), "{urls:?}");
        // Long after the partial answer, the kept ids still spare the search: only the playlists are read now.
        at.store(T0 + SEARCH_TTL - 1, Ordering::SeqCst);
        let last = FakeHttp::reads(vec![ok(json!({ "items": [{ "id": PL_ONE, "snippet": { "title": "Rainy window", "channelTitle": "Lofi Harbor", "channelId": CH_ONE, "thumbnails": { "medium": { "url": video_thumb(VID_A) } } }, "contentDetails": { "itemCount": 84 } }] }))], vec![]);
        let full = run(&last, &creds, &at, |c| mixed_search_answer(c, "harbor")).unwrap();
        assert_eq!(full.playlists.iter().map(|p| p.count).collect::<Vec<_>>(), vec![84]);
        assert_eq!(full.channel.map(|c| c.title), Some("Lofi Harbor".to_string()));
        let urls = last.get_urls();
        assert!(urls.len() == 1 && urls[0].contains("playlists?"), "{urls:?}");
        assert_eq!(with_lib(|l| l.used(T0)), 1, "one search for all three answers");
        // The full answer is now kept: the same words send nothing.
        let none = FakeHttp::reads(vec![], vec![]);
        run(&none, &creds, &at, |c| mixed_search_answer(c, "harbor")).unwrap();
        assert!(none.get_urls().is_empty());
    }

    #[test]
    fn a_mixed_search_that_never_left_gives_its_search_back() {
        let _t = exclusive(); token_in_memory();
        let at = clock(T0);
        clear_library(false);
        *lock(&TOKEN) = None;
        let signed_out = FakeCreds::new(None);
        let http = FakeHttp::reads(vec![], vec![]);
        assert!(run(&http, &signed_out, &at, |c| mixed_search_answer(c, "never sent")).is_err());
        assert!(http.get_urls().is_empty());
        assert_eq!(with_lib(|l| l.used(T0)), 0, "refunded");
    }

    #[test]
    fn a_known_channel_is_not_read_again_and_a_bad_id_sends_nothing() {
        let _t = exclusive(); token_in_memory();
        let creds = FakeCreds::new(Some("r"));
        let at = clock(T0);
        let http = FakeHttp::reads(vec![mixed_hits(&[("channel", CH_ONE)]), channel_answer(CH_ONE, "Lofi Harbor", Some("9"), PIC), mixed_hits(&[("channel", CH_ONE)])], vec![]);
        run(&http, &creds, &at, |c| mixed_search_answer(c, "lofi")).unwrap();
        let other = run(&http, &creds, &at, |c| mixed_search_answer(c, "harbor lofi")).unwrap();
        assert_eq!(other.channel.map(|c| c.title), Some("Lofi Harbor".to_string()));
        assert_eq!(http.get_urls().iter().filter(|u| u.contains("channels?")).count(), 1, "the second search found the channel in memory");
        let none = FakeHttp::reads(vec![], vec![]);
        assert_eq!(run(&none, &creds, &at, |c| channel_info_read(c, lib_gen(), "UCbad/../x", T0)).err(), Some(INVALID));
        assert!(none.get_urls().is_empty());
    }

    #[test]
    fn the_same_mixed_words_in_flight_share_one_search() {
        let _t = exclusive(); token_in_memory();
        let creds = FakeCreds::new(Some("r"));
        let gate = GateHttp::new(vec![mixed_hits(&[("video", VID_A)]), ok(json!({ "items": [video(VID_A, "Glass Harbor", "PT1S", json!({}))] }))]);
        let (first, second) = std::thread::scope(|s| {
            let a = s.spawn(|| run_dyn(&gate, &creds, &clock(T0), |c| search_mixed_with(c, "Glass")));
            wait_until("the first search to start", || gate.started() == 1);
            let b = s.spawn(|| run_dyn(&gate, &creds, &clock(T0), |c| search_mixed_with(c, " glass ")));
            std::thread::sleep(Duration::from_millis(80));
            gate.release();
            (a.join().unwrap(), b.join().unwrap())
        });
        assert_eq!(first.as_ref().unwrap().videos.len(), 1);
        assert_eq!(first, second);
        assert_eq!(gate.urls().iter().filter(|u| u.contains("search?")).count(), 1);
        assert_eq!(with_lib(|l| l.used(T0)), 1);
        assert!(lock(&MIXED_FLIGHTS).is_empty(), "the flight is over");
    }

    #[test]
    fn signing_out_clears_every_mixed_cache() {
        let _t = exclusive(); token_in_memory();
        let creds = FakeCreds::new(Some("r"));
        let http = FakeHttp::reads(vec![mixed_hits(&[("video", VID_A), ("channel", CH_ONE)]), ok(json!({ "items": [video(VID_A, "Glass Harbor", "PT1S", json!({}))] })), channel_answer(CH_ONE, "Lofi Harbor", Some("9"), PIC)], vec![]);
        run(&http, &creds, &clock(T0), |c| mixed_search_answer(c, "glass")).unwrap();
        assert_eq!(with_lib(|l| (l.mixed_searches.len(), l.found_mixed.len(), l.channel_info.len())), (1, 1, 1));
        sign_out_with(&FakeHttp::new(vec![reply(200, "")]), &creds, false);
        assert_eq!(with_lib(|l| (l.mixed_searches.len(), l.found_mixed.len(), l.channel_info.len())), (0, 0, 0));
    }

    #[test]
    fn every_command_checks_the_window_first() {
        // The needles are built at run time so this test's own text never matches them.
        let source = include_str!("wall2_youtube.rs");
        let function = ["pub async fn ", "wall2_youtube_"].concat();
        let attribute = ["#[tauri", "::command]"].concat();
        let commands = source.split(function.as_str()).skip(1).map(|rest| rest.split('(').next().unwrap_or("")).collect::<Vec<_>>();
        assert_eq!(commands, ["status", "set_client", "forget_client", "sign_in", "cancel_sign_in", "sign_out", "playlists", "items", "liked", "search", "search_playlists", "search_mixed", "list_info", "videos"]);
        for part in source.split(attribute.as_str()).skip(1) {
            let body: String = part.lines().skip(1).take(3).collect::<Vec<_>>().join("\n");
            assert!(body.contains("require(&window)?"), "{body}");
        }
    }
}

// ---- commands -------------------------------------------------------------------------------

use tauri::{Manager, WebviewWindow};
use tauri_plugin_opener::OpenerExt;

fn require(window: &WebviewWindow) -> Result<(), String> { crate::wall2_meet::require_wall2(window.label()) }

fn file_client(app: &tauri::AppHandle) -> Option<Client> { read_client_file(&app.path().app_config_dir().ok()?.join("youtube.json")) }

/// Whether a request that failed had left the machine: a failed name lookup or connection means it had not.
fn left_machine(t: &ureq::Transport) -> bool {
    use ureq::ErrorKind as K;
    !matches!(t.kind(), K::Dns | K::ConnectionFailed | K::InvalidUrl | K::UnknownScheme | K::InsecureRequestHttpsOnly)
}

struct RealHttp;
impl Http for RealHttp {
    fn post_form(&self, url: &str, form: &[(&str, &str)], timeout: Duration) -> Result<HttpReply, ()> {
        let agent = ureq::AgentBuilder::new().timeout(timeout.max(Duration::from_millis(1))).redirects(0).build();
        let response = match agent.post(url).send_form(form) { Ok(r) | Err(ureq::Error::Status(_, r)) => r, Err(_) => return Err(()) };
        let status = response.status();
        Ok(bounded_reply(status, &mut response.into_reader(), TOKEN_BODY))
    }
    fn get(&self, url: &str, bearer: &str, limit: u64, timeout: Duration) -> Result<HttpReply, ()> {
        let agent = ureq::AgentBuilder::new().timeout(timeout.max(Duration::from_millis(1))).redirects(0).build();
        let response = match agent.get(url).set("Authorization", &format!("Bearer {bearer}")).call() { Ok(r) | Err(ureq::Error::Status(_, r)) => r, Err(_) => return Err(()) };
        let status = response.status();
        Ok(bounded_reply(status, &mut response.into_reader(), limit))
    }
    fn get_public(&self, url: &str, limit: u64, timeout: Duration) -> Result<HttpReply, ()> {
        let agent = ureq::AgentBuilder::new().timeout(timeout.max(Duration::from_millis(1))).redirects(0).build();
        let response = match agent.get(url).call() { Ok(r) | Err(ureq::Error::Status(_, r)) => r, Err(_) => return Err(()) };
        let status = response.status();
        Ok(bounded_reply(status, &mut response.into_reader(), limit))
    }
    fn post_public(&self, url: &str, body: &str, limit: u64, timeout: Duration) -> Result<HttpReply, bool> {
        // A fresh agent: ureq keeps no cookies without its `cookies` feature, which Cargo.toml does not enable.
        let agent = ureq::AgentBuilder::new().timeout(timeout.max(Duration::from_millis(1))).redirects(0).build();
        let mut request = agent.post(url);
        for (name, value) in music_search::HEADERS { request = request.set(name, value); }
        let response = match request.send_string(body) {
            Ok(r) | Err(ureq::Error::Status(_, r)) => r,
            Err(ureq::Error::Transport(t)) => return Err(left_machine(&t)),
        };
        let status = response.status();
        Ok(bounded_reply(status, &mut response.into_reader(), limit))
    }
    fn get_page(&self, url: &str, limit: u64, timeout: Duration) -> Result<HttpReply, bool> {
        // A fresh agent keeps no cookies (see `post_public`).
        let agent = ureq::AgentBuilder::new().timeout(timeout.max(Duration::from_millis(1))).redirects(0).build();
        let response = match agent.get(url).set("User-Agent", music_search::USER_AGENT).call() {
            Ok(r) | Err(ureq::Error::Status(_, r)) => r,
            Err(ureq::Error::Transport(t)) => return Err(left_machine(&t)),
        };
        let status = response.status();
        page_reply(status, &mut response.into_reader(), limit)
    }
    fn post_json(&self, url: &str, bearer: &str, body: &str, limit: u64, timeout: Duration) -> Result<HttpReply, ()> {
        let agent = ureq::AgentBuilder::new().timeout(timeout.max(Duration::from_millis(1))).redirects(0).build();
        let request = agent.post(url).set("Authorization", &format!("Bearer {bearer}")).set("Content-Type", "application/json; charset=utf-8");
        let response = match request.send_string(body) { Ok(r) | Err(ureq::Error::Status(_, r)) => r, Err(_) => return Err(()) };
        let status = response.status();
        Ok(bounded_reply(status, &mut response.into_reader(), limit))
    }
}

/// Finds the client, then runs one read on this thread. Every read command comes through here.
fn read_with_app<R>(app: &tauri::AppHandle, read: impl FnOnce(&Ctx) -> Result<R, &'static str>) -> Result<R, String> {
    let client = resolve_client(&RealCreds, || file_client(app)).map_err(str::to_string)?;
    let now = unix_now;
    read(&Ctx { http: &RealHttp, creds: &RealCreds, client: &client, now: &now }).map_err(str::to_string)
}

#[tauri::command]
pub async fn wall2_youtube_status(window: WebviewWindow) -> Result<Status, String> {
    require(&window)?;
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || status_with(&RealCreds, || file_client(&app))).await.map_err(|_| FAILED.to_string())
}

#[tauri::command]
pub async fn wall2_youtube_set_client(window: WebviewWindow, client_id: String, client_secret: String) -> Result<(), String> {
    require(&window)?;
    tauri::async_runtime::spawn_blocking(move || set_client_with(&RealCreds, &client_id, &client_secret, post_auth::any_shared_real()).map_err(str::to_string)).await.map_err(|_| FAILED.to_string())?
}

#[tauri::command]
pub async fn wall2_youtube_forget_client(window: WebviewWindow) -> Result<(), String> {
    require(&window)?;
    tauri::async_runtime::spawn_blocking(move || forget_client_with(&RealCreds, post_auth::any_shared_real()).map_err(str::to_string)).await.map_err(|_| FAILED.to_string())?
}

#[tauri::command]
pub async fn wall2_youtube_sign_in(window: WebviewWindow) -> Result<(), String> {
    require(&window)?;
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || {
        // The client lookup (Credential Manager, a file) and the guard both happen here, off the async thread.
        let (client, _running) = begin_sign_in(&RealCreds, || file_client(&app)).map_err(str::to_string)?;
        let verifier = crate::wall2_oauth::random_b64(32).ok_or_else(|| FAILED.to_string())?;
        let state = crate::wall2_oauth::random_b64(16).ok_or_else(|| FAILED.to_string())?;
        let challenge = crate::wall2_oauth::challenge_for(&verifier).ok_or_else(|| FAILED.to_string())?;
        let pkce = Pkce { verifier, challenge, state };
        run_sign_in(&client, &RealHttp, &RealCreds, &pkce, SIGN_IN_WAIT, |url| app.opener().open_url(url, None::<&str>).is_ok()).map_err(str::to_string)
    }).await.map_err(|_| FAILED.to_string())?
}

#[tauri::command]
pub async fn wall2_youtube_cancel_sign_in(window: WebviewWindow) -> Result<(), String> {
    require(&window)?;
    CANCEL_SIGN_IN.store(true, Ordering::SeqCst);
    Ok(())
}

#[tauri::command]
pub async fn wall2_youtube_sign_out(window: WebviewWindow) -> Result<(), String> {
    require(&window)?;
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || {
        sign_out_with(&RealHttp, &RealCreds, post_auth::any_shared_real());
        // What the wall played goes with the sign-in (a missing file is fine).
        if let Some(dir) = crate::wall2_youtube_played::dir_of(&app) { let _ = crate::wall2_youtube_played::forget_in(&dir); }
    }).await.map_err(|_| FAILED.to_string())
}

#[tauri::command]
pub async fn wall2_youtube_playlists(window: WebviewWindow, page_token: Option<String>, fresh: Option<bool>) -> Result<Page<YtPlaylist>, String> {
    require(&window)?;
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || read_with_app(&app, |ctx| playlists_with(ctx, page_token.as_deref(), fresh.unwrap_or(false)))).await.map_err(|_| FAILED.to_string())?
}

#[tauri::command]
pub async fn wall2_youtube_items(window: WebviewWindow, playlist_id: String, page_token: Option<String>, fresh: Option<bool>) -> Result<Page<YtVideo>, String> {
    require(&window)?;
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || read_with_app(&app, |ctx| items_with(ctx, &playlist_id, page_token.as_deref(), fresh.unwrap_or(false)))).await.map_err(|_| FAILED.to_string())?
}

#[tauri::command]
pub async fn wall2_youtube_liked(window: WebviewWindow, page_token: Option<String>, fresh: Option<bool>) -> Result<Page<YtVideo>, String> {
    require(&window)?;
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || read_with_app(&app, |ctx| liked_with(ctx, page_token.as_deref(), fresh.unwrap_or(false)))).await.map_err(|_| FAILED.to_string())?
}

#[tauri::command]
pub async fn wall2_youtube_search(window: WebviewWindow, query: String, any_category: Option<bool>) -> Result<Page<YtVideo>, String> {
    require(&window)?;
    let app = window.app_handle().clone();
    let music = !any_category.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || read_with_app(&app, |ctx| search_in(ctx, &query, music))).await.map_err(|_| FAILED.to_string())?
}

/// The answer of a playlist search: the playlists and what is left of the day's budget.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PlaylistSearch { playlists: Vec<YtPlaylist>, searches_left: u32 }

fn playlist_search_answer(ctx: &Ctx, text: &str) -> Result<PlaylistSearch, &'static str> {
    let playlists = search_playlists_with(ctx, text)?;
    Ok(PlaylistSearch { playlists, searches_left: SEARCH_DAILY.saturating_sub(with_lib(|l| l.used((ctx.now)()))) })
}

#[tauri::command]
pub async fn wall2_youtube_search_playlists(window: WebviewWindow, query: String) -> Result<PlaylistSearch, String> {
    require(&window)?;
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || read_with_app(&app, |ctx| playlist_search_answer(ctx, &query))).await.map_err(|_| FAILED.to_string())?
}

#[tauri::command]
pub async fn wall2_youtube_search_mixed(window: WebviewWindow, query: String) -> Result<MixedSearch, String> {
    require(&window)?;
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || read_with_app(&app, |ctx| mixed_search_answer(ctx, &query))).await.map_err(|_| FAILED.to_string())?
}

#[tauri::command]
pub async fn wall2_youtube_list_info(window: WebviewWindow, ids: Vec<String>) -> Result<Vec<YtListInfo>, String> {
    require(&window)?;
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || read_with_app(&app, |ctx| list_info_with(ctx, &ids))).await.map_err(|_| FAILED.to_string())?
}

#[tauri::command]
pub async fn wall2_youtube_videos(window: WebviewWindow, ids: Vec<String>) -> Result<Vec<YtDetail>, String> {
    require(&window)?;
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || read_with_app(&app, |ctx| video_details_with(ctx, &ids))).await.map_err(|_| FAILED.to_string())?
}

pub fn start_log(dir: Option<std::path::PathBuf>) { crate::wall2_youtube_log::start(dir); }
