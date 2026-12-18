//! Posting accounts for Wall 2: three fixed slots (`ae`, `hc`, `personal`), each its own Google
//! sign-in with the write scope, held apart from the read-only sign-in. Nothing here posts; this
//! only signs a slot in, signs it out and reports it.
//!
//! Which client signs a slot in, first match wins: (1) a posting client saved through
//! `wall2_ytpost_set_client` (its own Credential Manager target), (2) a `youtube-post.json` in the
//! app config folder, (3) the read client, loaded the way the read sign in loads it (`super::resolve_client`)
//! and never copied into a posting target. "Not set up" means none of the three exists. Each slot has
//! its own refresh token under its own target, but Google keeps one grant per account and client. A slot
//! made with its own posting client is its own grant: signing it out revokes it. A slot made with the
//! read client (flagged `viaRead`) shares the reader's grant when it is the same Google account: signing
//! it out only clears it here, and while one is stored the reader's sign out also skips the revoke and
//! the read client cannot be changed or forgotten. Neither path reads or deletes the other's target.
//!
//! Every cache is keyed by slot: the access token, the refresh lock and the status note. Before
//! the `commands` marker everything runs over the `Http` and `PostCreds` seams with fakes.

use super::*;

/// The three slots, in the order the page lists them.
pub const SLOTS: [&str; 3] = ["ae", "hc", "personal"];
/// Full manage of the channel: the only scope that allows posting. Only the endpoints the code
/// names are ever called. Two reads take a slot token: `liveBroadcasts.list` (GET), for the
/// slot signed in as the named channel (see `live.rs`), and the channel lookup (`channels.list`,
/// `mine=true`) at sign-in and once per run to backfill a missing handle (`backfill_handles`, here).
/// No other read takes a posting token.
pub(super) const POST_SCOPE: &str = "https://www.googleapis.com/auth/youtube.force-ssl";
/// The one lookup after a sign-in, and the once-per-run backfill: the channel the grant belongs to (1 quota unit).
const CHANNEL_URL: &str = "https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true&fields=items(id,snippet(title,customUrl))";
const DUPLICATE: &str = "duplicate";
const NO_CHANNEL: &str = "no channel";
const TITLE_MAX: usize = 100;
const CLIENT_FILE: &str = "youtube-post.json";

pub(super) fn slot_index(slot: &str) -> Option<usize> { SLOTS.iter().position(|s| *s == slot) }

fn log(event: crate::wall2_youtube_log::Event, reason: crate::wall2_youtube_log::Reason, status: u16, ms: u128) { crate::wall2_youtube_log::write(event, reason, status, ms) }

// ---- the stored blob ------------------------------------------------------------------------

/// What one slot keeps in Credential Manager. No `Debug` output of the refresh token, no `Serialize`.
struct Stored { refresh: String, channel_id: String, title: String, shared: bool, handle: Option<String> }
impl fmt::Debug for Stored { fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result { f.write_str("Stored(<hidden>)") } }

/// Built by `serde_json`, never by string formatting.
fn slot_blob(refresh: &str, channel_id: &str, title: &str) -> String { slot_blob_with(refresh, channel_id, title, false) }

/// `shared` records that the grant came from the read client, so Google may count it as the reader's own grant.
/// A flag only: no client value goes in the blob.
fn slot_blob_with(refresh: &str, channel_id: &str, title: &str, shared: bool) -> String { slot_blob_full(refresh, channel_id, title, shared, None) }

/// `handle` is the channel's `@handle`, optional so a blob written before it existed still parses.
fn slot_blob_full(refresh: &str, channel_id: &str, title: &str, shared: bool, handle: Option<&str>) -> String {
    let mut v = json!({ "refresh": refresh, "channelId": channel_id, "title": title });
    if shared { v["viaRead"] = json!(true); }
    if let Some(h) = handle { v["handle"] = json!(h); }
    v.to_string()
}

/// A channel handle from outside text: `@` (added when YouTube leaves it off) then 3 to 31 of
/// letters, digits, dot, dash or underscore. Anything else is dropped.
pub(super) fn clean_handle(value: Option<&Value>) -> Option<String> {
    let raw = value?.as_str()?.trim();
    let body = raw.strip_prefix('@').unwrap_or(raw);
    let ok = (3..=31).contains(&body.len()) && body.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_'));
    ok.then(|| format!("@{body}"))
}

fn parse_blob(text: &str) -> Option<Stored> {
    let v: Value = serde_json::from_str(text).ok()?;
    let refresh = v.get("refresh")?.as_str().filter(|s| !s.is_empty())?.to_string();
    let channel_id = v.get("channelId")?.as_str().filter(|s| id_chars(s, 1..=64))?.to_string();
    let title = clean_text(v.get("title"), TITLE_MAX)?;
    let shared = v.get("viaRead").and_then(Value::as_bool).unwrap_or(false);
    let handle = clean_handle(v.get("handle"));
    Some(Stored { refresh, channel_id, title, shared, handle })
}

// ---- seams ----------------------------------------------------------------------------------

trait PostCreds: Send + Sync {
    fn load(&self, slot: usize) -> Result<Option<String>, &'static str>;
    fn save(&self, slot: usize, value: &str) -> bool;
    fn delete(&self, slot: usize);
    fn delete_if_equal(&self, slot: usize, expected: &str) { if self.load(slot).ok().flatten().as_deref() == Some(expected) { self.delete(slot); } }
    fn load_client(&self) -> Fetch<String>;
    fn save_client(&self, blob: &str) -> bool;
    fn delete_client(&self);
}

fn slot_target(slot: usize, n: usize) -> String { crate::wall2_oauth::credential_target("youtube-post", SLOTS[slot], n) }
fn client_target() -> String { crate::wall2_oauth::credential_target("youtube-post", "client", 0) }

/// Reads one slot's chunks. Missing first chunk is no grant; a later missing chunk ends the blob.
fn load_chunks(store: &dyn BlobStore, slot: usize) -> Result<Option<String>, &'static str> {
    let mut bytes = Vec::new();
    for n in 0..MAX_CHUNKS {
        match store.read(&slot_target(slot, n)) {
            Fetch::Found(v) => bytes.extend(v),
            Fetch::Missing if n == 0 => return Ok(None),
            Fetch::Missing => break,
            Fetch::Failed => return Err(FAILED),
        }
    }
    String::from_utf8(bytes).map(Some).map_err(|_| FAILED)
}

/// Writes one slot's chunks so a failed write leaves the old grant whole: the old chunks are read
/// first, and when a write fails every chunk already overwritten is put back (or removed if it
/// did not exist). An unreadable old state refuses the save rather than risk losing it.
fn save_chunks(store: &dyn BlobStore, slot: usize, value: &str) -> bool {
    if value.len() > CHUNK * MAX_CHUNKS { return false }
    let mut old: Vec<Option<Vec<u8>>> = Vec::with_capacity(MAX_CHUNKS);
    for n in 0..MAX_CHUNKS {
        match store.read(&slot_target(slot, n)) {
            Fetch::Found(v) => old.push(Some(v)),
            Fetch::Missing => old.push(None),
            Fetch::Failed => return false,
        }
    }
    let parts: Vec<&[u8]> = value.as_bytes().chunks(CHUNK).collect();
    for (n, part) in parts.iter().enumerate() {
        if !store.write(&slot_target(slot, n), part) {
            for (m, was) in old.iter().enumerate().take(n + 1) {
                match was {
                    Some(bytes) => {
                        if !store.write(&slot_target(slot, m), bytes) {
                            crate::wall2_youtube_log::write(crate::wall2_youtube_log::Event::PostRollbackFailed, crate::wall2_youtube_log::Reason::Failed, 0, 0);
                        }
                    }
                    None => store.remove(&slot_target(slot, m)),
                }
            }
            return false;
        }
    }
    for n in parts.len()..MAX_CHUNKS { store.remove(&slot_target(slot, n)) }
    true
}

struct RealPostCreds;
impl PostCreds for RealPostCreds {
    fn load(&self, slot: usize) -> Result<Option<String>, &'static str> { load_chunks(&CredBlobs, slot) }
    fn save(&self, slot: usize, value: &str) -> bool { save_chunks(&CredBlobs, slot, value) }
    fn delete(&self, slot: usize) { for n in 0..MAX_CHUNKS { CredBlobs.remove(&slot_target(slot, n)) } }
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

// ---- per slot state -------------------------------------------------------------------------

struct SlotState { token: Option<Token>, note: Option<&'static str> }
const EMPTY: Mutex<SlotState> = Mutex::new(SlotState { token: None, note: None });
/// The access token and the status note of each slot. A slot only ever reads its own entry.
static STATE: [Mutex<SlotState>; 3] = [EMPTY; 3];
const UNLOCKED: Mutex<()> = Mutex::new(());
/// One refresh lock per slot.
static REFRESH_LOCKS: [Mutex<()>; 3] = [UNLOCKED; 3];
static POST_CLIENT: Mutex<()> = Mutex::new(());
/// The slot whose browser sign-in is running, if any (one at a time).
static SIGNING_SLOT: Mutex<Option<usize>> = Mutex::new(None);
static CANCEL: AtomicBool = AtomicBool::new(false);

fn set_note(slot: usize, word: Option<&'static str>) { lock(&STATE[slot]).note = word; }
/// A changed client voids a "setup broken" note: it described the old one.
fn clear_setup_broken() { for slot in 0..SLOTS.len() { let mut s = lock(&STATE[slot]); if s.note == Some(SETUP_BROKEN) { s.note = None; } } }
fn clear_slot(slot: usize) { let mut s = lock(&STATE[slot]); s.token = None; s.note = None; }

// ---- the client -----------------------------------------------------------------------------

/// Which client supplied a sign in. `Read` means the grant is the read sign in's client's grant.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Source { Posting, Read }

type Chosen = Result<(Client, Source), &'static str>;

/// What stands in when no posting client is saved: the posting file, else the read client. The source
/// comes out of this one lookup; the read side's own word comes out when it cannot supply one.
fn fallback_client(own_file: impl FnOnce() -> Option<Client>, read: impl FnOnce() -> Result<Client, &'static str>) -> Chosen {
    match own_file() { Some(c) => Ok((c, Source::Posting)), None => read().map(|c| (c, Source::Read)) }
}

/// The read client, found exactly as the read sign in finds it. Read only: nothing is written.
fn read_client(app: &tauri::AppHandle) -> Result<Client, &'static str> { super::resolve_client(&RealCreds, || super::file_client(app)) }

/// The stand-in the real commands hand to `resolve_client`.
fn standin_client(app: &tauri::AppHandle) -> Chosen { fallback_client(|| file_client(app), || read_client(app)) }

fn resolve_client(creds: &dyn PostCreds, standin: impl FnOnce() -> Chosen) -> Chosen {
    match creds.load_client() {
        Fetch::Found(blob) => return parse_client_blob(&blob).map(|c| (c, Source::Posting)).ok_or(UNREADABLE),
        Fetch::Missing => {}
        Fetch::Failed => return Err(FAILED),
    }
    standin()
}

/// The client that refreshes one slot, picked from the slot's own flag: a shared slot keeps the read
/// client (its grant is that client's), whatever posting client exists now; any other slot uses the usual order.
fn client_for_slot(creds: &dyn PostCreds, slot: usize, standin: impl FnOnce() -> Chosen, read: impl FnOnce() -> Result<Client, &'static str>) -> Result<Client, &'static str> {
    let shared = matches!(creds.load(slot), Ok(Some(raw)) if parse_blob(&raw).map_or(false, |s| s.shared));
    if shared { return read() }
    resolve_client(creds, standin).map(|(c, _)| c)
}

/// True when any stored slot is flagged as made with the read client. A slot that cannot be read counts as
/// flagged: it cannot be proven otherwise, and the safe answer is to keep the reader's client and grant.
fn any_shared(creds: &dyn PostCreds) -> bool {
    (0..SLOTS.len()).any(|slot| match creds.load(slot) {
        Ok(None) => false,
        Ok(Some(raw)) => parse_blob(&raw).map_or(true, |s| s.shared),
        Err(_) => true,
    })
}

/// `any_shared` over the real store, for the read sign in's own commands.
pub(super) fn any_shared_real() -> bool { any_shared(&RealPostCreds) }

/// The client may change only while every slot is signed out and no poster sign-in runs.
fn changeable(creds: &dyn PostCreds) -> Result<(), &'static str> {
    if lock(&SIGNING_SLOT).is_some() { return Err(SIGN_OUT_FIRST) }
    for slot in 0..SLOTS.len() {
        match creds.load(slot) { Ok(None) => {} Ok(Some(_)) => return Err(SIGN_OUT_FIRST), Err(_) => return Err(FAILED) }
    }
    Ok(())
}

fn set_client_with(creds: &dyn PostCreds, id: &str, secret: &str) -> Result<(), &'static str> {
    use crate::wall2_youtube_log::{Event, Reason};
    let client = check_client(id, secret).ok_or(INVALID)?;
    let _guard = lock(&POST_CLIENT);
    changeable(creds)?;
    if !creds.save_client(&client_blob(&client)) { return Err(FAILED) }
    clear_setup_broken();
    log(Event::PostClientSaved, Reason::None, 0, 0);
    Ok(())
}

fn forget_client_with(creds: &dyn PostCreds) -> Result<(), &'static str> {
    use crate::wall2_youtube_log::{Event, Reason};
    let _guard = lock(&POST_CLIENT);
    changeable(creds)?;
    creds.delete_client();
    clear_setup_broken();
    log(Event::PostClientForgotten, Reason::None, 0, 0);
    Ok(())
}

// ---- status ---------------------------------------------------------------------------------

/// One slot as the page sees it: the slot word, whether a sign-in is stored, the channel title
/// the channel handle and one fixed word. Never a token, a channel id or a client value; there is no field for them.
#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Account { slot: &'static str, signed_in: bool, channel_title: Option<String>, channel_handle: Option<String>, reason: Option<String>, shared: bool }

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Accounts { setup: bool, reason: Option<String>, accounts: Vec<Account> }

fn accounts_with(creds: &dyn PostCreds, file: impl FnOnce() -> Chosen) -> Accounts {
    let signing = *lock(&SIGNING_SLOT);
    let accounts = (0..SLOTS.len()).map(|slot| {
        let stored = creds.load(slot);
        let signed_in = matches!(stored, Ok(Some(_)));
        let parsed = stored.as_ref().ok().and_then(|s| s.as_deref()).and_then(parse_blob);
        let shared = parsed.as_ref().map_or(false, |s| s.shared);
        let handle = parsed.as_ref().and_then(|s| s.handle.clone());
        let title = parsed.map(|s| s.title);
        let reason = if stored.is_err() { Some(FAILED) } else if signing == Some(slot) { Some(SIGNING) } else { lock(&STATE[slot]).note };
        Account { slot: SLOTS[slot], signed_in, channel_title: title, channel_handle: handle, reason: reason.map(str::to_string), shared }
    }).collect();
    let (setup, reason) = match resolve_client(creds, file) {
        Ok(_) => (true, None),
        Err(NOT_SETUP) => (false, Some(NOT_SETUP)),
        Err(UNREADABLE) => (true, Some(UNREADABLE)),
        Err(word) => (false, Some(word)),
    };
    Accounts { setup, reason: reason.map(str::to_string), accounts }
}

// ---- tokens ---------------------------------------------------------------------------------

/// A fresh access token for one slot (the later posting step will call this): the one in memory
/// while over 60 s remain, otherwise one refresh under that slot's lock. Only `invalid_grant`
/// deletes the slot's stored grant, and only if it is still the one that was tried.
/// With `expected` (the post path), the stored channel id must still be that one, checked under the
/// slot's lock, for the cached token and for a forced refresh alike: a sign-out and sign-in in
/// between gives `sign in again` and no token.
fn access_slot(slot: usize, client: &Client, force: bool, expected: Option<&str>, http: &dyn Http, creds: &dyn PostCreds) -> Result<String, &'static str> {
    use crate::wall2_youtube_log::{Event, Reason};
    let fresh = |slot: usize| lock(&STATE[slot]).token.as_ref().filter(|t| t.expires > Instant::now() + Duration::from_secs(60)).map(|t| t.access.clone());
    if expected.is_none() && !force { if let Some(a) = fresh(slot) { return Ok(a) } }
    let _guard = lock(&REFRESH_LOCKS[slot]);
    if expected.is_none() && !force { if let Some(a) = fresh(slot) { return Ok(a) } }
    let raw = creds.load(slot).map_err(|_| SIGN_AGAIN)?.ok_or(SIGN_AGAIN)?;
    let Some(stored) = parse_blob(&raw) else {
        log(Event::PostRefreshRefused, Reason::Invalid, 0, 0);
        return Err(SIGN_AGAIN);
    };
    if let Some(want) = expected {
        if stored.channel_id != want { return Err(SIGN_AGAIN) }
        if !force { if let Some(a) = fresh(slot) { return Ok(a) } }
    }
    let started = Instant::now();
    match refresh(http, client, &stored.refresh) {
        TokenReply::Ok { access, seconds, refresh: replacement, .. } => {
            if let Some(v) = replacement { if !creds.save(slot, &slot_blob_full(&v, &stored.channel_id, &stored.title, stored.shared, stored.handle.as_deref())) { return Err(FAILED) } }
            {
                let mut s = lock(&STATE[slot]);
                s.token = Some(Token { access: access.clone(), expires: Instant::now() + Duration::from_secs(seconds) });
                s.note = None;
            }
            log(Event::PostRefreshOk, Reason::None, 200, started.elapsed().as_millis());
            Ok(access)
        }
        TokenReply::InvalidGrant => {
            creds.delete_if_equal(slot, &raw);
            let mut s = lock(&STATE[slot]);
            s.token = None;
            s.note = Some(SIGN_AGAIN);
            drop(s);
            log(Event::PostRefreshRefused, Reason::SignInAgain, 400, started.elapsed().as_millis());
            Err(SIGN_AGAIN)
        }
        TokenReply::SetupBroken(status) => {
            set_note(slot, Some(SETUP_BROKEN));
            log(Event::PostRefreshRefused, Reason::SetupBroken, status, started.elapsed().as_millis());
            Err(SETUP_BROKEN)
        }
        TokenReply::Busy => { log(Event::PostRefreshFailed, Reason::Busy, 429, started.elapsed().as_millis()); Err(BUSY) }
        TokenReply::Down => { log(Event::PostRefreshFailed, Reason::Down, 0, started.elapsed().as_millis()); Err(DOWN) }
    }
}

// ---- sign-in --------------------------------------------------------------------------------

/// The channel a fresh grant belongs to: its id, title and handle (when valid), or a fixed word.
fn lookup_channel(http: &dyn Http, access: &str) -> Result<(String, String, Option<String>), &'static str> {
    let reply = http.get(CHANNEL_URL, access, READ_BODY, READ_TIMEOUT).map_err(|_| DOWN)?;
    if !(200..300).contains(&reply.status) { return Err(DOWN) }
    let v: Value = serde_json::from_slice(&reply.body).map_err(|_| DOWN)?;
    let Some(first) = v.get("items").and_then(Value::as_array).and_then(|a| a.first()) else { return Err(NO_CHANNEL) };
    let id = first.get("id").and_then(Value::as_str).filter(|s| id_chars(s, 1..=64)).ok_or(DOWN)?;
    let title = clean_text(first.pointer("/snippet/title"), TITLE_MAX).ok_or(DOWN)?;
    Ok((id.to_string(), title, clean_handle(first.pointer("/snippet/customUrl"))))
}

/// Does another slot already hold this channel? Unreadable counts as yes: it cannot be proven apart.
fn held_elsewhere(creds: &dyn PostCreds, slot: usize, channel_id: &str) -> bool {
    (0..SLOTS.len()).filter(|n| *n != slot).any(|n| match creds.load(n) {
        Ok(None) => false,
        Ok(Some(raw)) => parse_blob(&raw).map_or(true, |s| s.channel_id == channel_id),
        Err(_) => true,
    })
}

fn finish_sign_in(slot: usize, http: &dyn Http, creds: &dyn PostCreds, client: &Client, shared: bool, redirect: &str, code: &str, verifier: &str) -> Result<(), &'static str> {
    match exchange(http, client, redirect, code, verifier) {
        TokenReply::Ok { access, seconds, refresh: Some(refresh_value), scope: Some(scope) } if scope.split_whitespace().any(|s| s == POST_SCOPE) => {
            let (channel_id, title, handle) = match lookup_channel(http, &access) {
                Ok(found) => found,
                Err(word) => return Err(word), // discarded locally: Google revokes per grant, so a revoke could end another slot's grant
            };
            // The same channel in two slots: drop this grant WITHOUT revoking. Revoking would end the
            // other slot's grant too, since Google keeps one grant per account and client.
            if held_elsewhere(creds, slot, &channel_id) {
                crate::wall2_youtube_log::write(crate::wall2_youtube_log::Event::PostSignInFailed, crate::wall2_youtube_log::Reason::Duplicate, 0, 0);
                return Err(DUPLICATE);
            }
            let _guard = lock(&REFRESH_LOCKS[slot]);
            if CANCEL.load(Ordering::SeqCst) { return Err(CANCELLED) }
            if !creds.save(slot, &slot_blob_full(&refresh_value, &channel_id, &title, shared, handle.as_deref())) { return Err(FAILED) }
            // A cancel that landed during the save: take back what was stored (begin_sign_in only starts on an
            // empty slot, so there is no earlier grant to restore). Never revoked: another slot may share the grant.
            if CANCEL.load(Ordering::SeqCst) { creds.delete(slot); return Err(CANCELLED) }
            let mut s = lock(&STATE[slot]);
            s.token = Some(Token { access, expires: Instant::now() + Duration::from_secs(seconds) });
            s.note = None;
            Ok(())
        }
        // A grant without the write scope, or without a refresh token, is not kept. It is not
        // revoked: Google keeps one grant per account and client, so that could end another slot's.
        TokenReply::Ok { .. } => Err(DENIED),
        TokenReply::InvalidGrant => Err(FAILED),
        TokenReply::SetupBroken(_) => { set_note(slot, Some(SETUP_BROKEN)); Err(SETUP_BROKEN) }
        TokenReply::Busy => Err(BUSY),
        TokenReply::Down => Err(DOWN),
    }
}

fn run_sign_in(slot: usize, client: &Client, shared: bool, http: &dyn Http, creds: &dyn PostCreds, pkce: &Pkce, wait: Duration, open: impl FnOnce(&str) -> bool) -> Result<(), &'static str> {
    use crate::wall2_youtube_log::{Event, Reason};
    let started = Instant::now();
    log(Event::PostSignInStart, Reason::None, 0, 0);
    let result: Result<(), &'static str> = (|| -> Result<(), &'static str> {
        let server = tiny_http::Server::http("127.0.0.1:0").map_err(|_| FAILED)?;
        let port = server.server_addr().to_ip().map(|a| a.port()).ok_or(FAILED)?;
        let redirect = format!("http://127.0.0.1:{port}{CALLBACK}");
        if !open(&authorize_url(&client.id, POST_SCOPE, &redirect, &pkce.challenge, &pkce.state)) { return Err(FAILED) }
        let code = listen_for_code(server, &pkce.state, wait, || CANCEL.load(Ordering::SeqCst))?;
        if CANCEL.load(Ordering::SeqCst) { return Err(CANCELLED) }
        finish_sign_in(slot, http, creds, client, shared, &redirect, &code, &pkce.verifier)
    })();
    match result {
        Ok(()) => log(Event::PostSignInOk, Reason::None, 200, started.elapsed().as_millis()),
        Err(DUPLICATE) => {} // already logged with its own reason
        Err(word) => log(Event::PostSignInFailed, reason_for(word), 0, started.elapsed().as_millis()),
    }
    result
}

/// Clears the running sign-in however it ends.
struct SignInGuard;
impl Drop for SignInGuard { fn drop(&mut self) { *lock(&SIGNING_SLOT) = None; } }

/// Reads the client and marks this slot's sign-in as running in one step, so the client cannot change in between.
fn begin_sign_in(creds: &dyn PostCreds, slot: usize, file: impl FnOnce() -> Chosen) -> Result<(Client, Source, SignInGuard), &'static str> {
    let _guard = lock(&POST_CLIENT);
    let (client, source) = resolve_client(creds, file)?;
    // A stale page must not overwrite a stored grant and leave it unrevoked.
    match creds.load(slot) { Ok(None) => {} Ok(Some(_)) => return Err(SIGN_OUT_FIRST), Err(_) => return Err(FAILED) }
    let mut running = lock(&SIGNING_SLOT);
    if running.is_some() { return Err(BUSY) }
    *running = Some(slot);
    CANCEL.store(false, Ordering::SeqCst);
    Ok((client, source, SignInGuard))
}

/// Revoke this slot's grant, then always clear this slot: its stored grant, its access token, its note.
/// Other slots and the reader are never touched. A refused or failed revoke changes nothing about the clearing.
fn sign_out_with(slot: usize, http: &dyn Http, creds: &dyn PostCreds) {
    if *lock(&SIGNING_SLOT) == Some(slot) { CANCEL.store(true, Ordering::SeqCst); }
    let _guard = lock(&REFRESH_LOCKS[slot]);
    use crate::wall2_youtube_log::{Event, Reason};
    let mut corrupt = false;
    if let Ok(Some(raw)) = creds.load(slot) {
        // A grant made with the read client is not revoked: Google keeps one grant per account and client, so it could end the reader's.
        match parse_blob(&raw) { Some(stored) => { if !stored.shared { revoke(http, &stored.refresh); } }, None => corrupt = true }
    }
    creds.delete(slot);
    clear_slot(slot);
    // A blob that could not be read is deleted unrevoked; say so with a fixed word, never its content.
    log(Event::PostSignOut, if corrupt { Reason::Invalid } else { Reason::None }, 0, 0);
}

// ---- for the post path ----------------------------------------------------------------------

/// The channel id a slot is signed in as, or `None` when signed out or unreadable.
fn channel_of(creds: &dyn PostCreds, slot: usize) -> Option<String> {
    creds.load(slot).ok().flatten().as_deref().and_then(parse_blob).map(|s| s.channel_id)
}

/// The slot's signed-in channel id, from the real store.
pub(super) fn real_channel_id(slot: usize) -> Option<String> { channel_of(&RealPostCreds, slot) }

/// Handles of the signed-in show slots (`ae` and `hc`, the On Air chips), in slot order, from the real store (for the logo read).
pub(super) fn real_handles() -> Vec<String> {
    (0..2).filter_map(|n| RealPostCreds.load(n).ok().flatten().as_deref().and_then(parse_blob).and_then(|s| s.handle)).collect()
}

/// Where one slot's handle backfill stands this run. `done`: a definitive 2xx lookup was read (with or
/// without a handle). Otherwise a failure counts a try and the next one waits `BACKFILL_WAIT`.
#[derive(Clone, Copy)]
struct Backfill { done: bool, tries: u8, next: Option<Instant> }
const BACKFILL_FRESH: Backfill = Backfill { done: false, tries: 0, next: None };
static BACKFILL: Mutex<[Backfill; 3]> = Mutex::new([BACKFILL_FRESH; 3]);
/// One backfill pass at a time.
static BACKFILL_RUNNING: AtomicBool = AtomicBool::new(false);
/// Clears the running flag when dropped, so a pass that panics does not stop every later one.
struct RunGuard;
impl Drop for RunGuard { fn drop(&mut self) { BACKFILL_RUNNING.store(false, Ordering::SeqCst); } }
/// Runs `pass` unless another is running. False when it did not run.
fn run_backfill_pass(pass: impl FnOnce()) -> bool {
    if BACKFILL_RUNNING.swap(true, Ordering::SeqCst) { return false }
    let _guard = RunGuard;
    pass();
    true
}
const BACKFILL_WAIT: Duration = Duration::from_secs(300);
const BACKFILL_TRIES: u8 = 3;

fn backfill_due(slot: usize, now: Instant) -> bool {
    let b = lock(&BACKFILL)[slot];
    !b.done && b.tries < BACKFILL_TRIES && b.next.map_or(true, |t| now >= t)
}

/// Is any signed-in slot without a handle due a lookup? Cheap, so the accounts command can ask on every read.
fn backfill_needed(creds: &dyn PostCreds, now: Instant) -> bool {
    (0..SLOTS.len()).any(|slot| matches!(creds.load(slot), Ok(Some(raw)) if parse_blob(&raw).map_or(false, |s| s.handle.is_none()) && backfill_due(slot, now)))
}

/// A slot signed in before handles were kept has none. Read its channel with its own token and
/// store the handle only if the slot still holds the same channel (a sign-out, a different sign-in
/// or a refresh in between wins: the stored blob is read again under the slot's lock and only the
/// handle is added to it). Only a definitive 2xx lookup ends the tries; a failure (offline, busy,
/// no client) retries no sooner than five minutes later, at most three times a run.
/// A channel with no `customUrl`, or one `clean_handle` rejects, stays signed in but gets no handle,
/// so no On Air chip.
fn backfill_handles(client_for: &dyn Fn(usize) -> Result<Client, &'static str>, http: &dyn Http, creds: &dyn PostCreds, now: Instant) {
    for slot in 0..SLOTS.len() {
        let Ok(Some(raw)) = creds.load(slot) else { continue };
        let Some(stored) = parse_blob(&raw) else { continue };
        if stored.handle.is_some() || !backfill_due(slot, now) { continue }
        let failed = || { let mut b = lock(&BACKFILL); b[slot].tries += 1; b[slot].next = Some(now + BACKFILL_WAIT); };
        let Ok(client) = client_for(slot) else { failed(); continue };
        let Ok(access) = access_slot(slot, &client, false, None, http, creds) else { failed(); continue };
        let found = match lookup_channel(http, &access) {
            Ok((id, _, handle)) => Some((id, handle)),
            Err(NO_CHANNEL) => None,
            Err(_) => { failed(); continue }
        };
        let done = || lock(&BACKFILL)[slot].done = true;
        let Some((id, Some(handle))) = found else { done(); continue };
        let _guard = lock(&REFRESH_LOCKS[slot]);
        let current = match creds.load(slot) { Ok(Some(raw)) => parse_blob(&raw), _ => None };
        let Some(current) = current.filter(|c| c.channel_id == id && c.handle.is_none()) else { done(); continue };
        // Done only once the handle is stored; a failed save is a failed try.
        if creds.save(slot, &slot_blob_full(&current.refresh, &current.channel_id, &current.title, current.shared, Some(&handle))) { done() } else { failed() }
    }
}

/// A fresh access token for the slot through the one refresh path above (never a second one).
pub(super) fn real_access(app: &tauri::AppHandle, slot: usize, force: bool, expected: &str) -> Result<String, &'static str> {
    let client = client_for_slot(&RealPostCreds, slot, || standin_client(app), || read_client(app))?;
    access_slot(slot, &client, force, Some(expected), &RealHttp, &RealPostCreds)
}

// ---- commands -------------------------------------------------------------------------------

use tauri::{Manager, WebviewWindow};
use tauri_plugin_opener::OpenerExt;

fn file_client(app: &tauri::AppHandle) -> Option<Client> { read_client_file(&app.path().app_config_dir().ok()?.join(CLIENT_FILE)) }

fn slot_of(slot: &str) -> Result<usize, String> { slot_index(slot).ok_or_else(|| INVALID.to_string()) }

#[tauri::command]
pub async fn wall2_ytpost_accounts(window: WebviewWindow) -> Result<Accounts, String> {
    require(&window)?;
    let app = window.app_handle().clone();
    // The status comes from stored data at once. A missing handle is read in the background; the page asks again.
    if backfill_needed(&RealPostCreds, Instant::now()) {
        let bg = app.clone();
        tauri::async_runtime::spawn_blocking(move || {
            run_backfill_pass(|| backfill_handles(&|slot| client_for_slot(&RealPostCreds, slot, || standin_client(&bg), || read_client(&bg)), &RealHttp, &RealPostCreds, Instant::now()));
        });
    }
    tauri::async_runtime::spawn_blocking(move || accounts_with(&RealPostCreds, || standin_client(&app))).await.map_err(|_| FAILED.to_string())
}

#[tauri::command]
pub async fn wall2_ytpost_set_client(window: WebviewWindow, client_id: String, client_secret: String) -> Result<(), String> {
    require(&window)?;
    tauri::async_runtime::spawn_blocking(move || set_client_with(&RealPostCreds, &client_id, &client_secret).map_err(str::to_string)).await.map_err(|_| FAILED.to_string())?
}

#[tauri::command]
pub async fn wall2_ytpost_forget_client(window: WebviewWindow) -> Result<(), String> {
    require(&window)?;
    tauri::async_runtime::spawn_blocking(move || forget_client_with(&RealPostCreds).map_err(str::to_string)).await.map_err(|_| FAILED.to_string())?
}

#[tauri::command]
pub async fn wall2_ytpost_sign_in(window: WebviewWindow, slot: String) -> Result<(), String> {
    require(&window)?;
    let slot = slot_of(&slot)?;
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let (client, source, _running) = begin_sign_in(&RealPostCreds, slot, || standin_client(&app)).map_err(str::to_string)?;
        let verifier = crate::wall2_oauth::random_b64(32).ok_or_else(|| FAILED.to_string())?;
        let state = crate::wall2_oauth::random_b64(16).ok_or_else(|| FAILED.to_string())?;
        let challenge = crate::wall2_oauth::challenge_for(&verifier).ok_or_else(|| FAILED.to_string())?;
        let pkce = Pkce { verifier, challenge, state };
        // Shared when the one client lookup above handed back the read client: Google keeps one grant per account and client.
        let shared = source == Source::Read;
        run_sign_in(slot, &client, shared, &RealHttp, &RealPostCreds, &pkce, SIGN_IN_WAIT, |url| app.opener().open_url(url, None::<&str>).is_ok()).map_err(str::to_string)
    }).await.map_err(|_| FAILED.to_string())?
}

#[tauri::command]
pub async fn wall2_ytpost_cancel_sign_in(window: WebviewWindow) -> Result<(), String> {
    require(&window)?;
    CANCEL.store(true, Ordering::SeqCst);
    Ok(())
}

#[tauri::command]
pub async fn wall2_ytpost_sign_out(window: WebviewWindow, slot: String) -> Result<(), String> {
    require(&window)?;
    let slot = slot_of(&slot)?;
    tauri::async_runtime::spawn_blocking(move || sign_out_with(slot, &RealHttp, &RealPostCreds)).await.map_err(|_| FAILED.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::wall2_youtube::tests::{client, exclusive, reply, tokens};
    use std::collections::VecDeque;
    use std::io::Write;
    use std::net::TcpStream;

    // Obviously fake values, built at run time.
    const REFRESH_A: &str = "fake-refresh-for-slot-a";
    const REFRESH_B: &str = "fake-refresh-for-slot-b";
    const CHANNEL_A: &str = "UCfakechannelaaaaaaaaaaaa";
    const CHANNEL_B: &str = "UCfakechannelbbbbbbbbbbbb";

    fn reset() { for slot in 0..3 { clear_slot(slot); }  *lock(&BACKFILL) = [BACKFILL_FRESH; 3]; *lock(&SIGNING_SLOT) = None; CANCEL.store(false, Ordering::SeqCst); }
    fn guarded() -> MutexGuard<'static, ()> { let g = exclusive(); reset(); g }

    struct FakePostCreds { slots: Mutex<[Option<String>; 3]>, client: Mutex<Option<String>>, saves_fail: AtomicBool }
    impl FakePostCreds {
        fn new() -> Self { Self { slots: Mutex::new([None, None, None]), client: Mutex::new(None), saves_fail: AtomicBool::new(false) } }
        fn with(slot: usize, refresh: &str, channel: &str, title: &str) -> Self { let c = Self::new(); lock(&c.slots)[slot] = Some(slot_blob(refresh, channel, title)); c }
        fn put(&self, slot: usize, refresh: &str, channel: &str, title: &str) { lock(&self.slots)[slot] = Some(slot_blob(refresh, channel, title)); }
        fn value(&self, slot: usize) -> Option<String> { lock(&self.slots)[slot].clone() }
        fn lock_put_shared(&self, slot: usize) { lock(&self.slots)[slot] = Some(slot_blob_with(REFRESH_B, CHANNEL_B, "Fake Channel B", true)); }
    }
    impl PostCreds for FakePostCreds {
        fn load(&self, slot: usize) -> Result<Option<String>, &'static str> { Ok(self.value(slot)) }
        fn save(&self, slot: usize, value: &str) -> bool { if self.saves_fail.load(Ordering::SeqCst) { return false } lock(&self.slots)[slot] = Some(value.into()); true }
        fn delete(&self, slot: usize) { lock(&self.slots)[slot] = None; }
        fn delete_if_equal(&self, slot: usize, expected: &str) { let mut v = lock(&self.slots); if v[slot].as_deref() == Some(expected) { v[slot] = None; } }
        fn load_client(&self) -> Fetch<String> { match lock(&self.client).clone() { Some(v) => Fetch::Found(v), None => Fetch::Missing } }
        fn save_client(&self, blob: &str) -> bool { if self.saves_fail.load(Ordering::SeqCst) { return false } *lock(&self.client) = Some(blob.into()); true }
        fn delete_client(&self) { *lock(&self.client) = None; }
    }

    struct FakeHttp { posts: Mutex<VecDeque<Result<HttpReply, ()>>>, gets: Mutex<VecDeque<Result<HttpReply, ()>>>, post_log: Mutex<Vec<(String, Vec<(String, String)>)>>, get_log: Mutex<Vec<(String, String)>> }
    impl FakeHttp {
        fn new(posts: Vec<Result<HttpReply, ()>>, gets: Vec<Result<HttpReply, ()>>) -> Self { Self { posts: Mutex::new(posts.into()), gets: Mutex::new(gets.into()), post_log: Mutex::new(vec![]), get_log: Mutex::new(vec![]) } }
        fn post_urls(&self) -> Vec<String> { lock(&self.post_log).iter().map(|c| c.0.clone()).collect() }
        fn revoked(&self) -> Vec<String> { lock(&self.post_log).iter().filter(|c| c.0 == REVOKE_URL).map(|c| c.1[0].1.clone()).collect() }
    }
    impl Http for FakeHttp {
        fn post_form(&self, url: &str, form: &[(&str, &str)], _t: Duration) -> Result<HttpReply, ()> {
            lock(&self.post_log).push((url.to_string(), form.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect()));
            lock(&self.posts).pop_front().unwrap_or(Err(()))
        }
        fn get(&self, url: &str, bearer: &str, _l: u64, _t: Duration) -> Result<HttpReply, ()> {
            lock(&self.get_log).push((url.to_string(), bearer.to_string()));
            lock(&self.gets).pop_front().unwrap_or(Err(()))
        }
    }

    fn channel_reply(id: &str, title: &str) -> Result<HttpReply, ()> { reply(200, &json!({ "items": [{ "id": id, "snippet": { "title": title } }] }).to_string()) }
    fn tokens_named(access: &str, refresh: Option<&str>) -> Result<HttpReply, ()> {
        let mut v = json!({ "access_token": access, "expires_in": 3599 });
        if let Some(r) = refresh { v["refresh_token"] = json!(r); }
        reply(200, &v.to_string())
    }
    fn finish(slot: usize, http: &FakeHttp, creds: &FakePostCreds) -> Result<(), &'static str> { finish_sign_in(slot, http, creds, &client(), false, "http://127.0.0.1:1/callback", "code-value", "verifier-value") }
    fn token_of(slot: usize) -> Option<String> { lock(&STATE[slot]).token.as_ref().map(|t| t.access.clone()) }
    fn note_of(slot: usize) -> Option<&'static str> { lock(&STATE[slot]).note }

    #[test]
    fn the_slots_are_three_fixed_words() {
        assert_eq!(SLOTS, ["ae", "hc", "personal"]);
        assert_eq!((slot_index("ae"), slot_index("hc"), slot_index("personal")), (Some(0), Some(1), Some(2)));
        for bad in ["", "AE", "ae ", "other", "../ae", "0", "ae\n"] { assert_eq!(slot_index(bad), None, "{bad}"); }
        assert!(slot_of("nope").is_err());
        assert_eq!(slot_target(1, 2), "WidgetWall2/youtube-post/hc/2");
        assert_eq!(client_target(), "WidgetWall2/youtube-post/client/0");
        assert_ne!(client_target(), super::super::client_target());
        for slot in 0..3 { assert_ne!(slot_target(slot, 0), super::super::refresh_target(0)); }
    }

    #[test]
    fn the_blob_is_built_by_json_and_round_trips_hostile_text() {
        let hostile = "Quote\" Brace} \\ Name";
        let blob = slot_blob(REFRESH_A, CHANNEL_A, hostile);
        assert_eq!(serde_json::from_str::<Value>(&blob).unwrap(), json!({ "refresh": REFRESH_A, "channelId": CHANNEL_A, "title": hostile }));
        let back = parse_blob(&blob).unwrap();
        assert_eq!((back.refresh.as_str(), back.channel_id.as_str(), back.title.as_str()), (REFRESH_A, CHANNEL_A, hostile));
        assert!(!format!("{back:?}").contains(REFRESH_A));
        for bad in ["", "{}", "[]", "{\"refresh\":\"\",\"channelId\":\"UCx\",\"title\":\"t\"}", "{\"refresh\":\"r\",\"channelId\":\"bad id\",\"title\":\"t\"}", "{\"refresh\":\"r\",\"channelId\":\"UCx\"}"] { assert!(parse_blob(bad).is_none(), "{bad}"); }
    }

    #[test]
    fn the_accounts_the_page_gets_never_hold_a_token() {
        let _t = guarded();
        let creds = FakePostCreds::with(0, REFRESH_A, CHANNEL_A, "Fake Channel A");
        creds.put(2, REFRESH_B, CHANNEL_B, "Fake Channel B");
        lock(&creds.client).replace(client_blob(&client()));
        lock(&STATE[0]).token = Some(Token { access: "fake-access-token-a".into(), expires: Instant::now() + Duration::from_secs(3600) });
        let text = serde_json::to_string(&accounts_with(&creds, || Err(NOT_SETUP))).unwrap();
        for secret in [REFRESH_A, REFRESH_B, "fake-access-token-a", CHANNEL_A, CHANNEL_B, &client().id, &client().secret] { assert!(!text.contains(secret), "{text}"); }
        assert!(!text.contains("refresh") && !text.contains("access") && !text.contains("channelId") && !text.contains("clientSecret"), "{text}");
        let v: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(v["setup"], json!(true));
        assert_eq!(v["accounts"][0], json!({ "slot": "ae", "signedIn": true, "channelTitle": "Fake Channel A", "channelHandle": null, "reason": null, "shared": false }));
        assert_eq!(v["accounts"][1], json!({ "slot": "hc", "signedIn": false, "channelTitle": null, "channelHandle": null, "reason": null, "shared": false }));
        assert_eq!(v["accounts"][2]["channelTitle"], json!("Fake Channel B"));
    }

    #[test]
    fn accounts_report_the_client_setup_and_each_slots_own_word() {
        let _t = guarded();
        let creds = FakePostCreds::new();
        let a = accounts_with(&creds, || Err(NOT_SETUP));
        assert_eq!((a.setup, a.reason.as_deref()), (false, Some(NOT_SETUP)));
        assert!(accounts_with(&creds, || Ok((client(), Source::Posting))).setup);
        *lock(&creds.client) = Some("not json".into());
        assert_eq!(accounts_with(&creds, || Ok((client(), Source::Posting))).reason.as_deref(), Some(UNREADABLE));
        set_note(1, Some(SIGN_AGAIN));
        *lock(&SIGNING_SLOT) = Some(2);
        let a = accounts_with(&creds, || Ok((client(), Source::Posting)));
        assert_eq!((a.accounts[0].reason.as_deref(), a.accounts[1].reason.as_deref(), a.accounts[2].reason.as_deref()), (None, Some(SIGN_AGAIN), Some(SIGNING)));
    }

    #[test]
    fn a_good_sign_in_stores_one_slot_and_caches_only_that_slots_token() {
        let _t = guarded();
        let creds = FakePostCreds::new();
        let http = FakeHttp::new(vec![tokens(Some(REFRESH_A), Some(&format!("openid {POST_SCOPE}")))], vec![channel_reply(CHANNEL_A, "Fake Channel A")]);
        assert_eq!(finish(1, &http, &creds), Ok(()));
        let stored = parse_blob(&creds.value(1).unwrap()).unwrap();
        assert_eq!((stored.refresh.as_str(), stored.channel_id.as_str(), stored.title.as_str()), (REFRESH_A, CHANNEL_A, "Fake Channel A"));
        assert!(creds.value(0).is_none() && creds.value(2).is_none());
        assert_eq!(token_of(1).as_deref(), Some("access-one"));
        assert!(token_of(0).is_none() && token_of(2).is_none());
        assert_eq!(http.post_urls(), [TOKEN_URL]);
        assert_eq!(lock(&http.get_log).clone(), vec![(CHANNEL_URL.to_string(), "access-one".to_string())]);
    }

    #[test]
    fn a_grant_without_the_write_scope_or_a_refresh_token_is_dropped_without_a_revoke() {
        let _t = guarded();
        for (refresh, scope) in [(Some(REFRESH_A), Some("https://www.googleapis.com/auth/youtube.readonly")), (Some(REFRESH_A), None), (None, Some(POST_SCOPE))] {
            let creds = FakePostCreds::new();
            let http = FakeHttp::new(vec![tokens(refresh, scope)], vec![]);
            assert_eq!(finish(0, &http, &creds), Err(DENIED));
            assert_eq!(http.post_urls(), [TOKEN_URL], "no revoke: it could end another slot's grant");
            assert!(creds.value(0).is_none() && token_of(0).is_none());
            assert!(http.get_log.lock().unwrap().is_empty(), "no lookup for a refused grant");
        }
        // A scope that only contains the write scope as a substring does not count.
        let creds = FakePostCreds::new();
        let http = FakeHttp::new(vec![tokens(Some(REFRESH_A), Some(&format!("{POST_SCOPE}.extra")))], vec![]);
        assert_eq!(finish(0, &http, &creds), Err(DENIED));
        assert_eq!(http.post_urls(), [TOKEN_URL]);
    }

    #[test]
    fn a_channel_another_slot_holds_is_discarded_without_revoking() {
        let _t = guarded();
        let creds = FakePostCreds::with(0, REFRESH_A, CHANNEL_A, "Fake Channel A");
        let http = FakeHttp::new(vec![tokens(Some(REFRESH_B), Some(POST_SCOPE))], vec![channel_reply(CHANNEL_A, "Fake Channel A")]);
        assert_eq!(finish(2, &http, &creds), Err(DUPLICATE));
        assert_eq!(http.post_urls(), [TOKEN_URL], "no revoke call");
        assert!(creds.value(2).is_none() && token_of(2).is_none());
        assert_eq!(parse_blob(&creds.value(0).unwrap()).unwrap().refresh, REFRESH_A, "the holder is untouched");
        // Its own slot is not a duplicate of itself, and another channel is fine.
        let http = FakeHttp::new(vec![tokens(Some(REFRESH_B), Some(POST_SCOPE))], vec![channel_reply(CHANNEL_B, "Fake Channel B")]);
        assert_eq!(finish(2, &http, &creds), Ok(()));
        // An unreadable other slot cannot be proven different: discard without revoking.
        let creds = FakePostCreds::new();
        *lock(&creds.slots) = [Some("garbage".into()), None, None];
        let http = FakeHttp::new(vec![tokens(Some(REFRESH_B), Some(POST_SCOPE))], vec![channel_reply(CHANNEL_B, "Fake Channel B")]);
        assert_eq!(finish(1, &http, &creds), Err(DUPLICATE));
        assert_eq!(http.post_urls(), [TOKEN_URL]);
    }

    #[test]
    fn a_failed_lookup_save_or_cancel_is_dropped_locally_and_never_revoked() {
        let _t = guarded();
        let bad_lookups = [Err(()), reply(500, "{}"), reply(200, "not json"), reply(200, "{\"items\":[{\"id\":\"bad id\",\"snippet\":{\"title\":\"t\"}}]}"), reply(200, "{\"items\":[{\"id\":\"UCx\",\"snippet\":{}}]}")];
        for lookup in bad_lookups {
            let creds = FakePostCreds::new();
            let http = FakeHttp::new(vec![tokens(Some(REFRESH_A), Some(POST_SCOPE))], vec![lookup]);
            assert_eq!(finish(0, &http, &creds), Err(DOWN));
            assert!(http.revoked().is_empty(), "a revoke could end another slot's grant");
            assert!(creds.value(0).is_none());
        }
        let creds = FakePostCreds::new();
        let http = FakeHttp::new(vec![tokens(Some(REFRESH_A), Some(POST_SCOPE))], vec![reply(200, "{\"items\":[]}")]);
        assert_eq!(finish(0, &http, &creds), Err(NO_CHANNEL));
        assert!(http.revoked().is_empty());
        let creds = FakePostCreds::new();
        creds.saves_fail.store(true, Ordering::SeqCst);
        let http = FakeHttp::new(vec![tokens(Some(REFRESH_A), Some(POST_SCOPE))], vec![channel_reply(CHANNEL_A, "Fake Channel A")]);
        assert_eq!(finish(0, &http, &creds), Err(FAILED));
        assert!(http.revoked().is_empty());
        assert!(token_of(0).is_none());
        let creds = FakePostCreds::new();
        CANCEL.store(true, Ordering::SeqCst);
        let http = FakeHttp::new(vec![tokens(Some(REFRESH_A), Some(POST_SCOPE))], vec![channel_reply(CHANNEL_A, "Fake Channel A")]);
        assert_eq!(finish(0, &http, &creds), Err(CANCELLED));
        assert!(http.revoked().is_empty());
        assert!(creds.value(0).is_none() && token_of(0).is_none());
    }

    #[test]
    fn exchange_failures_map_to_words_and_keep_nothing() {
        let _t = guarded();
        let cases: [(Result<HttpReply, ()>, &str); 5] = [
            (reply(400, "{\"error\":\"invalid_grant\"}"), FAILED), (reply(401, "{\"error\":\"invalid_client\"}"), SETUP_BROKEN),
            (reply(429, "{}"), BUSY), (reply(503, "{}"), DOWN), (Err(()), DOWN),
        ];
        for (answer, word) in cases {
            reset();
            let creds = FakePostCreds::new();
            let http = FakeHttp::new(vec![answer], vec![]);
            assert_eq!(finish(0, &http, &creds), Err(word));
            assert!(creds.value(0).is_none() && token_of(0).is_none());
            assert_eq!(note_of(0), if word == SETUP_BROKEN { Some(SETUP_BROKEN) } else { None });
            assert_eq!(note_of(1), None, "another slot's note is never touched");
        }
    }

    #[test]
    fn each_slot_refreshes_with_its_own_grant_and_never_serves_another_slots_token() {
        let _t = guarded();
        let creds = FakePostCreds::with(0, REFRESH_A, CHANNEL_A, "Fake Channel A");
        creds.put(1, REFRESH_B, CHANNEL_B, "Fake Channel B");
        let http = FakeHttp::new(vec![tokens_named("access-for-a", None), tokens_named("access-for-b", None)], vec![]);
        assert_eq!(access_slot(0, &client(), false, None, &http, &creds).as_deref(), Ok("access-for-a"));
        assert_eq!(access_slot(1, &client(), false, None, &http, &creds).as_deref(), Ok("access-for-b"), "slot 1 refreshes itself, it does not take slot 0's cache");
        let sent: Vec<String> = lock(&http.post_log).iter().map(|c| c.1.iter().find(|(k, _)| k == "refresh_token").unwrap().1.clone()).collect();
        assert_eq!(sent, [REFRESH_A, REFRESH_B]);
        assert_eq!(access_slot(0, &client(), false, None, &http, &creds).as_deref(), Ok("access-for-a"));
        assert_eq!(access_slot(1, &client(), false, None, &http, &creds).as_deref(), Ok("access-for-b"));
        assert_eq!(http.post_urls().len(), 2, "cached");
        assert!(access_slot(2, &client(), false, None, &http, &creds) == Err(SIGN_AGAIN), "an empty slot never borrows");
        assert_eq!(token_of(2), None);
    }

    #[test]
    fn a_dead_grant_clears_only_its_own_slot() {
        let _t = guarded();
        let creds = FakePostCreds::with(0, REFRESH_A, CHANNEL_A, "Fake Channel A");
        creds.put(1, REFRESH_B, CHANNEL_B, "Fake Channel B");
        lock(&STATE[0]).token = Some(Token { access: "access-for-a".into(), expires: Instant::now() + Duration::from_secs(3600) });
        let http = FakeHttp::new(vec![reply(400, "{\"error\":\"invalid_grant\"}")], vec![]);
        assert_eq!(access_slot(1, &client(), false, None, &http, &creds), Err(SIGN_AGAIN));
        assert!(creds.value(1).is_none() && creds.value(0).is_some());
        assert_eq!((note_of(1), note_of(0)), (Some(SIGN_AGAIN), None));
        assert_eq!(token_of(0).as_deref(), Some("access-for-a"));
        // A refused client deletes nothing; a busy or down answer only reports.
        for (answer, word) in [(reply(401, "{\"error\":\"invalid_client\"}"), SETUP_BROKEN), (reply(429, "{}"), BUSY), (reply(500, "{}"), DOWN)] {
            let http = FakeHttp::new(vec![answer], vec![]);
            assert_eq!(access_slot(0, &client(), true, None, &http, &creds), Err(word));
            assert!(creds.value(0).is_some());
        }
        // A grant replaced by a newer sign-in during the refresh is not deleted.
        struct Swap<'a>(&'a FakePostCreds);
        impl Http for Swap<'_> {
            fn post_form(&self, _u: &str, _f: &[(&str, &str)], _t: Duration) -> Result<HttpReply, ()> { self.0.put(0, "fake-newer-refresh", CHANNEL_A, "Fake Channel A"); reply(400, "{\"error\":\"invalid_grant\"}") }
            fn get(&self, _u: &str, _b: &str, _l: u64, _t: Duration) -> Result<HttpReply, ()> { Err(()) }
        }
        assert_eq!(access_slot(0, &client(), true, None, &Swap(&creds), &creds), Err(SIGN_AGAIN));
        assert!(creds.value(0).is_some());
    }

    #[test]
    fn an_expected_channel_is_checked_under_the_lock_for_cache_and_forced_refresh() {
        let _t = guarded();
        let creds = FakePostCreds::with(0, REFRESH_A, CHANNEL_A, "Fake Channel A");
        let http = FakeHttp::new(vec![tokens_named("access-for-a", None), tokens_named("access-again", None)], vec![]);
        assert_eq!(access_slot(0, &client(), false, Some(CHANNEL_A), &http, &creds).as_deref(), Ok("access-for-a"));
        // the slot now holds another channel, while a token for the old one is still cached
        creds.put(0, REFRESH_B, CHANNEL_B, "Fake Channel B");
        assert_eq!(access_slot(0, &client(), false, Some(CHANNEL_A), &http, &creds), Err(SIGN_AGAIN), "cached token is not served");
        assert_eq!(access_slot(0, &client(), true, Some(CHANNEL_A), &http, &creds), Err(SIGN_AGAIN), "forced refresh does not run");
        assert_eq!(lock(&http.post_log).len(), 1, "no refresh went out for the wrong channel");
        assert_eq!(access_slot(0, &client(), true, Some(CHANNEL_B), &http, &creds).as_deref(), Ok("access-again"));
    }

    fn channel_reply_with(id: &str, title: &str, handle: &str) -> Result<HttpReply, ()> { reply(200, &json!({ "items": [{ "id": id, "snippet": { "title": title, "customUrl": handle } }] }).to_string()) }

    #[test]
    fn a_handle_is_validated_and_the_blob_round_trips_with_and_without_it() {
        let h = |v: &str| clean_handle(Some(&json!(v)));
        assert_eq!(h("@SampleStudio").as_deref(), Some("@SampleStudio"));
        assert_eq!(h("SampleStudio").as_deref(), Some("@SampleStudio"), "the @ is added");
        assert_eq!(h("@a.b-c_9").as_deref(), Some("@a.b-c_9"));
        for bad in ["", "@", "@ab", "@has space", "@bad/slash", "@semi;colon", &format!("@{}", "a".repeat(32)), "https://x.example/@abc"] { assert!(h(bad).is_none(), "{bad}"); }
        assert!(h(&format!("@{}", "a".repeat(31))).is_some());
        assert!(clean_handle(None).is_none() && clean_handle(Some(&json!(7))).is_none());
        let with = slot_blob_full(REFRESH_A, CHANNEL_A, "Fake", false, Some("@SampleStudio"));
        assert_eq!(parse_blob(&with).unwrap().handle.as_deref(), Some("@SampleStudio"));
        assert!(parse_blob(&slot_blob(REFRESH_A, CHANNEL_A, "Fake")).unwrap().handle.is_none(), "an older blob parses");
        let hostile = with.replace("@SampleStudio", "@bad handle");
        assert!(parse_blob(&hostile).unwrap().handle.is_none(), "a bad stored handle is dropped, the blob still parses");
    }

    #[test]
    fn a_sign_in_stores_the_handle_and_a_refresh_keeps_it() {
        let _t = guarded();
        let creds = FakePostCreds::new();
        let http = FakeHttp::new(vec![tokens(Some(REFRESH_A), Some(&format!("openid {POST_SCOPE}")))], vec![channel_reply_with(CHANNEL_A, "Fake Channel A", "SampleStudio")]);
        assert_eq!(finish(0, &http, &creds), Ok(()));
        assert_eq!(parse_blob(&creds.value(0).unwrap()).unwrap().handle.as_deref(), Some("@SampleStudio"));
        assert!(CHANNEL_URL.contains("customUrl"));
        let http = FakeHttp::new(vec![tokens_named("access-new", Some("fake-replacement"))], vec![]);
        assert!(access_slot(0, &client(), true, None, &http, &creds).is_ok());
        let s = parse_blob(&creds.value(0).unwrap()).unwrap();
        assert_eq!((s.refresh.as_str(), s.handle.as_deref()), ("fake-replacement", Some("@SampleStudio")));
        let v: Value = serde_json::to_value(accounts_with(&creds, || Err(NOT_SETUP))).unwrap();
        assert_eq!(v["accounts"][0]["channelHandle"], json!("@SampleStudio"));
    }

    /// Runs a closure on the first channel lookup, standing in for something that lands while the lookup is out.
    struct Hook<'a>(FakeHttp, Mutex<Option<Box<dyn FnOnce() + Send + 'a>>>);
    impl Http for Hook<'_> {
        fn post_form(&self, u: &str, f: &[(&str, &str)], t: Duration) -> Result<HttpReply, ()> { self.0.post_form(u, f, t) }
        fn get(&self, u: &str, b: &str, l: u64, t: Duration) -> Result<HttpReply, ()> {
            if let Some(f) = lock(&self.1).take() { f() }
            self.0.get(u, b, l, t)
        }
    }

    #[test]
    fn a_missing_handle_is_backfilled_with_the_slots_own_token_and_retried_only_after_a_failure_and_a_wait() {
        let _t = guarded();
        let creds = FakePostCreds::with(0, REFRESH_A, CHANNEL_A, "Fake Channel A");
        creds.put(1, REFRESH_B, CHANNEL_B, "Fake Channel B");
        let ok_client = |_: usize| Ok(client());
        let t0 = Instant::now();
        assert!(backfill_needed(&creds, t0));
        // Slot 0 answers with a handle; slot 1's lookup fails (a failure, not an answer).
        let http = FakeHttp::new(vec![tokens_named("tok-a", None), tokens_named("tok-b", None)], vec![channel_reply_with(CHANNEL_A, "Fake Channel A", "@SampleStudio"), Err(())]);
        backfill_handles(&ok_client, &http, &creds, t0);
        assert_eq!(parse_blob(&creds.value(0).unwrap()).unwrap().handle.as_deref(), Some("@SampleStudio"));
        assert!(parse_blob(&creds.value(1).unwrap()).unwrap().handle.is_none());
        assert_eq!(lock(&http.get_log).iter().map(|c| c.1.clone()).collect::<Vec<_>>(), ["tok-a", "tok-b"]);
        // Inside the five minutes nobody is asked again, and nothing is due.
        assert!(!backfill_needed(&creds, t0 + Duration::from_secs(60)));
        backfill_handles(&ok_client, &http, &creds, t0 + Duration::from_secs(60));
        assert_eq!(lock(&http.get_log).len(), 2);
        // After the wait the failed slot is tried again; a 2xx answer without a handle ends it for the run.
        let later = t0 + BACKFILL_WAIT + Duration::from_secs(1);
        assert!(backfill_needed(&creds, later));
        let http = FakeHttp::new(vec![tokens_named("tok-b2", None)], vec![reply(200, &json!({ "items": [{ "id": CHANNEL_B, "snippet": { "title": "Fake Channel B" } }] }).to_string())]);
        backfill_handles(&ok_client, &http, &creds, later);
        assert!(parse_blob(&creds.value(1).unwrap()).unwrap().handle.is_none());
        assert!(!backfill_needed(&creds, later + BACKFILL_WAIT * 4));
        // A client that cannot be found is a failure that waits, not a lost slot.
        *lock(&BACKFILL) = [BACKFILL_FRESH; 3];
        creds.put(2, REFRESH_A, CHANNEL_A, "Fake Channel C");
        let none = FakeHttp::new(vec![], vec![]);
        backfill_handles(&|_| Err(NOT_SETUP), &none, &creds, t0);
        assert!(!backfill_due(2, t0) && backfill_due(2, t0 + BACKFILL_WAIT));
        // Three failures end the tries for the run.
        for n in 1..=3u32 { backfill_handles(&|_| Err(NOT_SETUP), &none, &creds, t0 + BACKFILL_WAIT * n); }
        assert!(!backfill_due(2, t0 + BACKFILL_WAIT * 10));
    }

    #[test]
    fn a_panicking_pass_does_not_stop_the_next_one_and_a_failed_save_is_a_failed_try() {
        let _t = guarded();
        let t0 = Instant::now();
        let creds = FakePostCreds::with(0, REFRESH_A, CHANNEL_A, "Fake Channel A");
        let http = Hook(FakeHttp::new(vec![tokens_named("t", None)], vec![]), Mutex::new(Some(Box::new(|| panic!("lookup panicked")))));
        let ran = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| run_backfill_pass(|| backfill_handles(&|_| Ok(client()), &http, &creds, t0))));
        assert!(ran.is_err());
        assert!(run_backfill_pass(|| {}), "the flag was cleared by the guard");
        // A save that fails leaves the slot due after the wait, not done.
        *lock(&BACKFILL) = [BACKFILL_FRESH; 3];
        let http = FakeHttp::new(vec![tokens_named("t", None)], vec![channel_reply_with(CHANNEL_A, "Fake Channel A", "@SampleStudio")]);
        creds.saves_fail.store(true, Ordering::SeqCst);
        backfill_handles(&|_| Ok(client()), &http, &creds, t0);
        assert!(parse_blob(&creds.value(0).unwrap()).unwrap().handle.is_none());
        assert!(!backfill_due(0, t0) && backfill_due(0, t0 + BACKFILL_WAIT));
    }

    #[test]
    fn a_backfill_never_resurrects_or_overwrites_a_slot_that_changed_during_the_lookup() {
        let _t = guarded();
        let ok_client = |_: usize| Ok(client());
        let t0 = Instant::now();
        let answer = || vec![channel_reply_with(CHANNEL_A, "Fake Channel A", "@SampleStudio")];
        // Signed out during the lookup: nothing comes back.
        let creds = FakePostCreds::with(0, REFRESH_A, CHANNEL_A, "Fake Channel A");
        let http = Hook(FakeHttp::new(vec![tokens_named("t", None)], answer()), Mutex::new(Some(Box::new(|| creds.delete(0)))));
        backfill_handles(&ok_client, &http, &creds, t0);
        assert!(creds.value(0).is_none());
        // Signed in again as another channel during the lookup: that sign-in is untouched.
        *lock(&BACKFILL) = [BACKFILL_FRESH; 3];
        let creds = FakePostCreds::with(0, REFRESH_A, CHANNEL_A, "Fake Channel A");
        let http = Hook(FakeHttp::new(vec![tokens_named("t", None)], answer()), Mutex::new(Some(Box::new(|| creds.put(0, "fake-new-refresh", CHANNEL_B, "Fake Channel B")))));
        backfill_handles(&ok_client, &http, &creds, t0);
        let s = parse_blob(&creds.value(0).unwrap()).unwrap();
        assert_eq!((s.refresh.as_str(), s.channel_id.as_str(), s.handle), ("fake-new-refresh", CHANNEL_B, None));
        // A refresh landing in between: the handle is added to the newer blob, which keeps its new refresh token.
        *lock(&BACKFILL) = [BACKFILL_FRESH; 3];
        let creds = FakePostCreds::with(0, REFRESH_A, CHANNEL_A, "Fake Channel A");
        let http = Hook(FakeHttp::new(vec![tokens_named("t", None)], answer()), Mutex::new(Some(Box::new(|| creds.put(0, "fake-refreshed", CHANNEL_A, "Fake Channel A")))));
        backfill_handles(&ok_client, &http, &creds, t0);
        let s = parse_blob(&creds.value(0).unwrap()).unwrap();
        assert_eq!((s.refresh.as_str(), s.handle.as_deref()), ("fake-refreshed", Some("@SampleStudio")));
    }

    #[test]
    fn a_replacement_refresh_token_keeps_the_channel_and_title() {
        let _t = guarded();
        let creds = FakePostCreds::with(0, REFRESH_A, CHANNEL_A, "Fake Channel A");
        let http = FakeHttp::new(vec![tokens_named("access-for-a", Some("fake-replacement"))], vec![]);
        assert!(access_slot(0, &client(), true, None, &http, &creds).is_ok());
        let s = parse_blob(&creds.value(0).unwrap()).unwrap();
        assert_eq!((s.refresh.as_str(), s.channel_id.as_str(), s.title.as_str()), ("fake-replacement", CHANNEL_A, "Fake Channel A"));
        creds.saves_fail.store(true, Ordering::SeqCst);
        let http = FakeHttp::new(vec![tokens_named("x", Some("fake-other"))], vec![]);
        assert_eq!(access_slot(0, &client(), true, None, &http, &creds), Err(FAILED));
    }

    #[test]
    fn sign_out_revokes_and_clears_one_slot_only() {
        let _t = guarded();
        let creds = FakePostCreds::with(0, REFRESH_A, CHANNEL_A, "Fake Channel A");
        creds.put(1, REFRESH_B, CHANNEL_B, "Fake Channel B");
        for slot in 0..2 { lock(&STATE[slot]).token = Some(Token { access: format!("access-{slot}"), expires: Instant::now() + Duration::from_secs(3600) }); }
        set_note(0, Some(SIGN_AGAIN));
        let http = FakeHttp::new(vec![reply(200, "{}")], vec![]);
        sign_out_with(0, &http, &creds);
        assert_eq!(http.revoked(), [REFRESH_A]);
        assert!(creds.value(0).is_none() && token_of(0).is_none() && note_of(0).is_none());
        assert!(creds.value(1).is_some() && token_of(1).as_deref() == Some("access-1"));
        // A failed revoke still clears locally and logs the fixed word.
        let http = FakeHttp::new(vec![Err(())], vec![]);
        sign_out_with(1, &http, &creds);
        assert!(creds.value(1).is_none() && token_of(1).is_none());
        assert!(crate::wall2_youtube_log::test_lines().iter().any(|l| l.starts_with("revoke-failed ")));
        // Signing out an empty slot makes no network call.
        let http = FakeHttp::new(vec![], vec![]);
        sign_out_with(2, &http, &creds);
        assert!(http.post_urls().is_empty());
    }

    #[test]
    fn signing_out_the_slot_that_is_signing_in_cancels_it_and_another_slot_does_not() {
        let _t = guarded();
        let creds = FakePostCreds::new();
        *lock(&SIGNING_SLOT) = Some(1);
        sign_out_with(0, &FakeHttp::new(vec![], vec![]), &creds);
        assert!(!CANCEL.load(Ordering::SeqCst));
        sign_out_with(1, &FakeHttp::new(vec![], vec![]), &creds);
        assert!(CANCEL.load(Ordering::SeqCst));
    }

    #[test]
    fn the_client_changes_only_while_every_slot_is_out_and_nothing_signs_in() {
        let _t = guarded();
        let creds = FakePostCreds::new();
        let (id, secret) = (client().id, client().secret);
        assert_eq!(set_client_with(&creds, "bad", &secret), Err(INVALID));
        assert_eq!(set_client_with(&creds, &id, &secret), Ok(()));
        assert_eq!(serde_json::from_str::<Value>(&creds.load_client_value()).unwrap(), json!({ "clientId": id, "clientSecret": secret }));
        for slot in 0..3 {
            let held = FakePostCreds::new();
            held.put(slot, REFRESH_A, CHANNEL_A, "Fake Channel A");
            assert_eq!(set_client_with(&held, &id, &secret), Err(SIGN_OUT_FIRST), "slot {slot}");
            assert_eq!(forget_client_with(&held), Err(SIGN_OUT_FIRST), "slot {slot}");
        }
        *lock(&SIGNING_SLOT) = Some(0);
        assert_eq!(set_client_with(&creds, &id, &secret), Err(SIGN_OUT_FIRST));
        assert_eq!(forget_client_with(&creds), Err(SIGN_OUT_FIRST));
        *lock(&SIGNING_SLOT) = None;
        creds.saves_fail.store(true, Ordering::SeqCst);
        assert_eq!(set_client_with(&creds, &id, &secret), Err(FAILED));
        creds.saves_fail.store(false, Ordering::SeqCst);
        assert_eq!(forget_client_with(&creds), Ok(()));
        assert!(matches!(creds.load_client(), Fetch::Missing));
    }
    impl FakePostCreds { fn load_client_value(&self) -> String { lock(&self.client).clone().unwrap() } }

    #[test]
    fn begin_sign_in_counts_slots_and_a_running_sign_in() {
        let _t = guarded();
        let creds = FakePostCreds::new();
        assert_eq!(begin_sign_in(&creds, 0, || Err(NOT_SETUP)).err(), Some(NOT_SETUP));
        let (c, _source, running) = begin_sign_in(&creds, 0, || Ok((client(), Source::Posting))).unwrap();
        assert_eq!(c, client());
        assert_eq!(*lock(&SIGNING_SLOT), Some(0));
        assert_eq!(begin_sign_in(&creds, 1, || Ok((client(), Source::Posting))).err(), Some(BUSY));
        assert_eq!(begin_sign_in(&creds, 0, || Ok((client(), Source::Posting))).err(), Some(BUSY));
        drop(running);
        assert_eq!(*lock(&SIGNING_SLOT), None);
        creds.put(2, REFRESH_A, CHANNEL_A, "Fake Channel A");
        assert_eq!(begin_sign_in(&creds, 2, || Ok((client(), Source::Posting))).err(), Some(SIGN_OUT_FIRST), "a stored grant is never overwritten");
        assert!(begin_sign_in(&creds, 1, || Ok((client(), Source::Posting))).is_ok(), "another empty slot may sign in");
        // The reader's sign-in flag is independent.
        assert!(!SIGNING_IN.load(Ordering::SeqCst));
    }

    fn other_client() -> Client { Client { id: format!("{}-{}.apps.googleusercontent.com", "9".repeat(12), "c".repeat(32)), secret: format!("fakeposting-{}", "y".repeat(24)) } }

    #[test]
    fn with_no_posting_client_the_slots_use_the_read_client() {
        let _t = guarded();
        let creds = FakePostCreds::new();
        let readers = || Ok(client());
        assert_eq!(resolve_client(&creds, || fallback_client(|| None, readers)), Ok((client(), Source::Read)));
        let a = accounts_with(&creds, || fallback_client(|| None, readers));
        assert_eq!((a.setup, a.reason), (true, None));
        let (got, source, _running) = begin_sign_in(&creds, 0, || fallback_client(|| None, readers)).unwrap();
        assert_eq!((got, source), (client(), Source::Read), "the source comes from the one lookup");
        // The read client is only borrowed: nothing lands in the posting target.
        assert!(matches!(creds.load_client(), Fetch::Missing));
    }

    #[test]
    fn a_saved_posting_client_wins_over_the_read_client() {
        let _t = guarded();
        let creds = FakePostCreds::new();
        lock(&creds.client).replace(client_blob(&other_client()));
        let mut asked = false;
        let got = resolve_client(&creds, || { asked = true; fallback_client(|| None, || Ok(client())) });
        assert_eq!(got, Ok((other_client(), Source::Posting)));
        assert!(!asked, "the read client is not even consulted");
        // The posting file beats the read client too, when no client is saved.
        let empty = FakePostCreds::new();
        assert_eq!(resolve_client(&empty, || fallback_client(|| Some(other_client()), || Ok(client()))), Ok((other_client(), Source::Posting)));
    }

    #[test]
    fn with_neither_client_the_posting_setup_is_not_set_up() {
        let _t = guarded();
        let creds = FakePostCreds::new();
        assert_eq!(resolve_client(&creds, || fallback_client(|| None, || Err(NOT_SETUP))).err(), Some(NOT_SETUP));
        let a = accounts_with(&creds, || fallback_client(|| None, || Err(NOT_SETUP)));
        assert_eq!((a.setup, a.reason.as_deref()), (false, Some(NOT_SETUP)));
        assert_eq!(begin_sign_in(&creds, 0, || fallback_client(|| None, || Err(NOT_SETUP))).err(), Some(NOT_SETUP));
        // A client saved for posting is a different store from the reader's, and setting it leaves the reader's alone.
        let readers = crate::wall2_youtube::tests::FakeCreds::new(None);
        assert!(readers.save_client("reader-client-marker"));
        assert_eq!(set_client_with(&creds, &client().id, &client().secret), Ok(()));
        assert!(matches!(readers.load_client(), Fetch::Found(ref v) if v == "reader-client-marker"), "the reader's client is untouched");
    }

    #[test]
    fn signing_a_slot_out_never_touches_the_reader_and_the_reader_out_never_touches_a_slot() {
        let _t = guarded();
        let readers = crate::wall2_youtube::tests::FakeCreds::new(Some("fake-reader-refresh"));
        let creds = FakePostCreds::with(0, REFRESH_A, CHANNEL_A, "Fake Channel A");
        creds.put(1, REFRESH_B, CHANNEL_B, "Fake Channel B");
        // Slot out: only that slot's refresh token is revoked; the reader's grant is still stored.
        let http = FakeHttp::new(vec![reply(200, "{}")], vec![]);
        sign_out_with(0, &http, &creds);
        assert_eq!(http.revoked(), [REFRESH_A]);
        assert!(creds.value(0).is_none() && creds.value(1).is_some());
        assert!(matches!(readers.load(), Ok(Some(ref v)) if v == "fake-reader-refresh"));
        // Reader out: only the reader's token is revoked; both remaining slots are untouched, tokens included.
        lock(&STATE[1]).token = Some(Token { access: "access-1".into(), expires: Instant::now() + Duration::from_secs(3600) });
        let http = FakeHttp::new(vec![reply(200, "{}")], vec![]);
        crate::wall2_youtube::sign_out_with(&http, &readers, false);
        assert_eq!(http.revoked(), ["fake-reader-refresh"]);
        assert!(matches!(readers.load(), Ok(None)));
        assert_eq!(parse_blob(&creds.value(1).unwrap()).unwrap().refresh, REFRESH_B);
        assert_eq!(token_of(1).as_deref(), Some("access-1"));
    }

    #[test]
    fn a_read_client_slot_signs_out_without_a_revoke_and_leaves_the_readers_grant() {
        let _t = guarded();
        let readers = crate::wall2_youtube::tests::FakeCreds::new(Some("fake-reader-refresh"));
        let creds = FakePostCreds::new();
        let http = FakeHttp::new(vec![tokens(Some(REFRESH_A), Some(POST_SCOPE))], vec![channel_reply(CHANNEL_A, "Fake Channel A")]);
        assert_eq!(finish_sign_in(0, &http, &creds, &client(), true, "http://127.0.0.1:1/callback", "c", "v"), Ok(()));
        let raw = creds.value(0).unwrap();
        assert!(parse_blob(&raw).unwrap().shared);
        assert!(!raw.contains(&client().id) && !raw.contains(&client().secret), "no client value in the slot's blob");
        assert!(accounts_with(&creds, || Ok((client(), Source::Posting))).accounts[0].shared);
        let http = FakeHttp::new(vec![], vec![]);
        sign_out_with(0, &http, &creds);
        assert!(http.post_urls().is_empty(), "no revoke request");
        assert!(creds.value(0).is_none() && token_of(0).is_none());
        assert!(matches!(readers.load(), Ok(Some(ref v)) if v == "fake-reader-refresh"), "the reader's credential is left");
    }

    #[test]
    fn any_shared_reads_the_stored_flags_and_drives_the_readers_sign_out() {
        let _t = guarded();
        let creds = FakePostCreds::new();
        assert!(!any_shared(&creds));
        creds.put(0, REFRESH_A, CHANNEL_A, "Fake Channel A");
        assert!(!any_shared(&creds), "a posting client slot does not hold the reader's client");
        creds.lock_put_shared(2);
        assert!(any_shared(&creds));
        // The reader's sign out, decided from the store: no revoke while a shared slot is stored.
        let readers = crate::wall2_youtube::tests::FakeCreds::new(Some("fake-reader-refresh"));
        let http = FakeHttp::new(vec![], vec![]);
        crate::wall2_youtube::sign_out_with(&http, &readers, any_shared(&creds));
        assert!(http.post_urls().is_empty());
        assert!(creds.value(2).is_some(), "the slot is untouched");
        // With only a posting client slot it revokes as before.
        creds.delete(2);
        let readers = crate::wall2_youtube::tests::FakeCreds::new(Some("fake-reader-refresh"));
        let http = FakeHttp::new(vec![reply(200, "{}")], vec![]);
        crate::wall2_youtube::sign_out_with(&http, &readers, any_shared(&creds));
        assert_eq!(http.revoked(), ["fake-reader-refresh"]);
        // A slot that cannot be parsed counts as shared.
        lock(&creds.slots)[1] = Some("not json".into());
        assert!(any_shared(&creds));
    }

    #[test]
    fn a_shared_slot_keeps_the_read_client_when_a_posting_client_appears_later() {
        let _t = guarded();
        let creds = FakePostCreds::new();
        creds.lock_put_shared(2);
        creds.put(0, REFRESH_A, CHANNEL_A, "Fake Channel A");
        lock(&creds.client).replace(client_blob(&other_client()));
        let standin = || Ok((other_client(), Source::Posting));
        assert_eq!(client_for_slot(&creds, 2, standin, || Ok(client())), Ok(client()), "shared slot: read client");
        assert_eq!(client_for_slot(&creds, 0, standin, || Ok(client())), Ok(other_client()), "posting slot: posting client");
        assert_eq!(client_for_slot(&creds, 2, standin, || Err(UNREADABLE)), Err(UNREADABLE), "the read side's own word");
    }

    #[test]
    fn the_flag_comes_from_the_source_of_the_one_client_lookup() {
        let _t = guarded();
        let creds = FakePostCreds::new();
        let same = || Some(client());
        let via_file = begin_sign_in(&creds, 0, || fallback_client(same, || Ok(client()))).unwrap();
        assert_eq!(via_file.1, Source::Posting, "a posting file wins even with an identical read client");
        drop(via_file);
        let via_read = begin_sign_in(&creds, 0, || fallback_client(|| None, || Ok(client()))).unwrap();
        assert_eq!(via_read.1, Source::Read);
        drop(via_read);
        // A read client that cannot be read refuses the sign in with the read side's reason.
        assert_eq!(begin_sign_in(&creds, 0, || fallback_client(|| None, || Err(UNREADABLE))).err(), Some(UNREADABLE));
        let a = accounts_with(&creds, || fallback_client(|| None, || Err(UNREADABLE)));
        assert_eq!((a.setup, a.reason.as_deref()), (true, Some(UNREADABLE)));
    }

    #[test]
    fn a_posting_client_slot_still_revokes_and_a_refresh_keeps_the_flag() {
        let _t = guarded();
        let creds = FakePostCreds::new();
        let http = FakeHttp::new(vec![tokens(Some(REFRESH_A), Some(POST_SCOPE))], vec![channel_reply(CHANNEL_A, "Fake Channel A")]);
        assert_eq!(finish_sign_in(1, &http, &creds, &client(), false, "http://127.0.0.1:1/callback", "c", "v"), Ok(()));
        assert!(!parse_blob(&creds.value(1).unwrap()).unwrap().shared);
        assert!(!accounts_with(&creds, || Ok((client(), Source::Posting))).accounts[1].shared);
        let http = FakeHttp::new(vec![reply(200, "{}")], vec![]);
        sign_out_with(1, &http, &creds);
        assert_eq!(http.revoked(), [REFRESH_A]);
        // A refresh that rotates the token keeps a shared slot shared.
        creds.lock_put_shared(2);
        let http = FakeHttp::new(vec![tokens_named("x", Some("fake-rotated"))], vec![]);
        assert!(access_slot(2, &client(), true, None, &http, &creds).is_ok());
        let kept = parse_blob(&creds.value(2).unwrap()).unwrap();
        assert!(kept.shared && kept.refresh == "fake-rotated");
    }

    /// A creds fake whose save raises the cancel flag, as a cancel landing during the save would.
    struct CancelOnSave(FakePostCreds);
    impl PostCreds for CancelOnSave {
        fn load(&self, slot: usize) -> Result<Option<String>, &'static str> { self.0.load(slot) }
        fn save(&self, slot: usize, value: &str) -> bool { let ok = self.0.save(slot, value); CANCEL.store(true, Ordering::SeqCst); ok }
        fn delete(&self, slot: usize) { self.0.delete(slot) }
        fn load_client(&self) -> Fetch<String> { self.0.load_client() }
        fn save_client(&self, blob: &str) -> bool { self.0.save_client(blob) }
        fn delete_client(&self) { self.0.delete_client() }
    }

    #[test]
    fn a_cancel_during_the_save_removes_what_was_stored() {
        let _t = guarded();
        let creds = CancelOnSave(FakePostCreds::new());
        let http = FakeHttp::new(vec![tokens(Some(REFRESH_A), Some(POST_SCOPE))], vec![channel_reply(CHANNEL_A, "Fake Channel A")]);
        let result = finish_sign_in(0, &http, &creds, &client(), false, "http://127.0.0.1:1/callback", "code-value", "verifier-value");
        assert_eq!(result, Err(CANCELLED));
        assert!(creds.0.value(0).is_none() && token_of(0).is_none());
        assert!(http.revoked().is_empty(), "never revoked: another slot may share the grant");
    }

    /// Chunked blob store in memory; the Nth write (counting from 0) can be made to fail.
    struct MemBlobs { map: Mutex<std::collections::HashMap<String, Vec<u8>>>, writes: Mutex<usize>, fail_write: Mutex<Option<usize>>, fail_writes: Mutex<Vec<usize>>, read_fails: Mutex<bool> }
    impl MemBlobs {
        fn new() -> Self { Self { map: Mutex::new(Default::default()), writes: Mutex::new(0), fail_write: Mutex::new(None), fail_writes: Mutex::new(vec![]), read_fails: Mutex::new(false) } }
    }
    impl BlobStore for MemBlobs {
        fn read(&self, target: &str) -> Fetch<Vec<u8>> { if *lock(&self.read_fails) { return Fetch::Failed } lock(&self.map).get(target).cloned().map_or(Fetch::Missing, Fetch::Found) }
        fn write(&self, target: &str, data: &[u8]) -> bool {
            let mut n = lock(&self.writes);
            let this = *n;
            *n += 1;
            if *lock(&self.fail_write) == Some(this) || lock(&self.fail_writes).contains(&this) { return false }
            lock(&self.map).insert(target.to_string(), data.to_vec());
            true
        }
        fn remove(&self, target: &str) { lock(&self.map).remove(target); }
    }

    #[test]
    fn a_save_that_fails_on_a_later_chunk_leaves_the_old_grant_whole() {
        let old = "o".repeat(CHUNK * 2 + 10);
        let new = "n".repeat(CHUNK * 3 + 5);
        for fail_at in 0..4 {
            let store = MemBlobs::new();
            assert!(save_chunks(&store, 1, &old));
            *lock(&store.writes) = 0;
            *lock(&store.fail_write) = Some(fail_at);
            assert!(!save_chunks(&store, 1, &new), "fail at {fail_at}");
            assert_eq!(load_chunks(&store, 1), Ok(Some(old.clone())), "old grant survives a failure on chunk {fail_at}");
        }
        // A new value shorter than none at all: a failed first save leaves no stray chunks.
        let store = MemBlobs::new();
        *lock(&store.fail_write) = Some(1);
        assert!(!save_chunks(&store, 0, &new));
        assert_eq!(load_chunks(&store, 0), Ok(None));
        assert!(lock(&store.map).is_empty());
        // The good path replaces the value and drops the leftover tail chunks.
        let store = MemBlobs::new();
        assert!(save_chunks(&store, 2, &new));
        assert!(save_chunks(&store, 2, "short"));
        assert_eq!(load_chunks(&store, 2), Ok(Some("short".to_string())));
        assert_eq!(lock(&store.map).len(), 1);
    }

    #[test]
    fn a_failed_rollback_write_is_logged_and_an_unreadable_old_state_refuses_the_save() {
        let _t = guarded();
        let old = "o".repeat(CHUNK + 10);
        let new = "n".repeat(CHUNK * 2 + 5);
        let store = MemBlobs::new();
        assert!(save_chunks(&store, 0, &old));
        *lock(&store.writes) = 0;
        // Write 0 and 1 succeed, write 2 fails, then the rollback write of chunk 0 (write 3) fails too.
        *lock(&store.fail_writes) = vec![2, 3];
        let before = crate::wall2_youtube_log::test_lines().len();
        assert!(!save_chunks(&store, 0, &new));
        let lines = crate::wall2_youtube_log::test_lines();
        assert!(lines.iter().skip(before).any(|l| l.starts_with("post-rollback-failed failed ")), "{lines:?}");
        // An unreadable old state refuses the save and writes nothing.
        let store = MemBlobs::new();
        *lock(&store.read_fails) = true;
        assert!(!save_chunks(&store, 1, &new));
        assert_eq!(*lock(&store.writes), 0);
    }

    #[test]
    fn a_changed_client_clears_a_stale_setup_broken_note_and_only_that_note() {
        let _t = guarded();
        let creds = FakePostCreds::new();
        let (id, secret) = (client().id, client().secret);
        set_note(0, Some(SETUP_BROKEN));
        set_note(1, Some(SETUP_BROKEN));
        set_note(2, Some(SIGN_AGAIN));
        assert_eq!(set_client_with(&creds, &id, &secret), Ok(()));
        assert_eq!((note_of(0), note_of(1), note_of(2)), (None, None, Some(SIGN_AGAIN)));
        set_note(0, Some(SETUP_BROKEN));
        assert_eq!(forget_client_with(&creds), Ok(()));
        assert_eq!(note_of(0), None);
        // A refused change keeps the note: nothing changed.
        set_note(0, Some(SETUP_BROKEN));
        creds.saves_fail.store(true, Ordering::SeqCst);
        assert_eq!(set_client_with(&creds, &id, &secret), Err(FAILED));
        assert_eq!(note_of(0), Some(SETUP_BROKEN));
    }

    #[test]
    fn a_corrupt_blob_is_logged_with_a_fixed_word_when_deleted_or_refused() {
        let _t = guarded();
        let creds = FakePostCreds::new();
        *lock(&creds.slots) = [Some("garbage-secret-looking-text".into()), None, None];
        let _ = crate::wall2_youtube_log::test_lines();
        let before = crate::wall2_youtube_log::test_lines().len();
        assert_eq!(access_slot(0, &client(), true, None, &FakeHttp::new(vec![], vec![]), &creds), Err(SIGN_AGAIN));
        sign_out_with(0, &FakeHttp::new(vec![], vec![]), &creds);
        assert!(creds.value(0).is_none());
        let lines = crate::wall2_youtube_log::test_lines();
        let new: Vec<&String> = lines.iter().skip(before).collect();
        assert!(new.iter().any(|l| l.starts_with("post-refresh-refused invalid ")), "{new:?}");
        assert!(new.iter().any(|l| l.starts_with("post-sign-out invalid ")), "{new:?}");
        assert!(new.iter().all(|l| !l.contains("garbage")));
    }

    #[test]
    fn the_authorize_url_asks_for_the_write_scope_and_the_account_picker() {
        let url = tauri::Url::parse(&authorize_url(&client().id, POST_SCOPE, "http://127.0.0.1:50123/callback", "chal", "stat")).unwrap();
        let get = |k: &str| url.query_pairs().find(|(n, _)| n == k).map(|(_, v)| v.into_owned()).unwrap();
        assert_eq!(get("scope"), POST_SCOPE);
        assert_eq!(get("prompt"), "select_account consent");
        assert_eq!(get("access_type"), "offline");
        assert!(!url.as_str().contains(&client().secret));
        assert_ne!(POST_SCOPE, SCOPE);
    }

    fn raw_get(port: u16, target: &str) {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
        stream.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        write!(stream, "GET {target} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n").unwrap();
        let mut text = String::new();
        let _ = stream.read_to_string(&mut text);
    }
    fn pkce() -> Pkce { Pkce { verifier: "verifier-value".into(), challenge: "challenge-value".into(), state: "state-value".into() } }
    fn redirect_of(url: &str) -> u16 {
        let u = tauri::Url::parse(url).unwrap();
        let r = u.query_pairs().find(|(k, _)| k == "redirect_uri").unwrap().1.into_owned();
        tauri::Url::parse(&r).unwrap().port().unwrap()
    }

    #[test]
    fn the_whole_browser_sign_in_runs_end_to_end_over_a_loopback_callback() {
        let _t = guarded();
        let creds = FakePostCreds::new();
        let http = FakeHttp::new(vec![tokens(Some(REFRESH_A), Some(POST_SCOPE))], vec![channel_reply(CHANNEL_A, "Fake Channel A")]);
        let result = run_sign_in(2, &client(), false, &http, &creds, &pkce(), Duration::from_secs(20), |url| {
            assert!(url.contains("youtube.force-ssl") || url.contains("youtube.force%2Dssl") || url.contains("force-ssl") || url.contains("force%2Dssl"), "{url}");
            let port = redirect_of(url);
            std::thread::spawn(move || raw_get(port, "/callback?code=fake-code&state=state-value"));
            true
        });
        assert_eq!(result, Ok(()));
        assert!(creds.value(2).is_some() && creds.value(0).is_none());
        // The browser failing to open, a cancel and a timeout end with a word and keep nothing.
        let creds = FakePostCreds::new();
        let http = FakeHttp::new(vec![], vec![]);
        assert_eq!(run_sign_in(0, &client(), false, &http, &creds, &pkce(), Duration::from_secs(5), |_| false), Err(FAILED));
        CANCEL.store(true, Ordering::SeqCst);
        assert_eq!(run_sign_in(0, &client(), false, &http, &creds, &pkce(), Duration::from_secs(5), |_| true), Err(CANCELLED));
        CANCEL.store(false, Ordering::SeqCst);
        assert_eq!(run_sign_in(0, &client(), false, &http, &creds, &pkce(), Duration::from_millis(50), |_| true), Err(TIMED_OUT));
        assert!(creds.value(0).is_none() && http.post_urls().is_empty());
    }

    #[test]
    fn log_lines_hold_fixed_words_only() {
        let _t = guarded();
        let creds = FakePostCreds::with(0, REFRESH_A, CHANNEL_A, "Fake Channel A");
        let http = FakeHttp::new(vec![tokens(Some(REFRESH_B), Some(POST_SCOPE))], vec![channel_reply(CHANNEL_A, "Fake Channel A")]);
        let _ = finish(1, &http, &creds);
        sign_out_with(0, &FakeHttp::new(vec![Err(())], vec![]), &creds);
        let lines = crate::wall2_youtube_log::test_lines();
        assert!(lines.iter().any(|l| l.starts_with("post-sign-out ")), "{lines:?}");
        for line in lines {
            for secret in [REFRESH_A, REFRESH_B, CHANNEL_A, "Fake Channel", "access-one"] { assert!(!line.contains(secret), "{line}"); }
        }
    }

    #[test]
    fn every_command_checks_the_window_first_and_the_endpoints_are_constants() {
        let source = include_str!("post_auth.rs");
        let production = source.split("#[cfg(test)]").next().unwrap();
        let function = ["pub async fn ", "wall2_ytpost_"].concat();
        let attribute = ["#[tauri", "::command]"].concat();
        let commands = production.split(function.as_str()).skip(1).map(|rest| rest.split('(').next().unwrap_or("")).collect::<Vec<_>>();
        assert_eq!(commands, ["accounts", "set_client", "forget_client", "sign_in", "cancel_sign_in", "sign_out"]);
        assert_eq!(production.split(attribute.as_str()).skip(1).count(), commands.len());
        for part in production.split(attribute.as_str()).skip(1) {
            let body: String = part.lines().skip(1).take(3).collect::<Vec<_>>().join("\n");
            assert!(body.contains("require(&window)?"), "{body}");
        }
        // Every address the module uses is a constant: no URL is built from a parameter.
        assert_eq!(production.matches("https://").count(), 2, "the scope and the one channel lookup");
        assert!(!production.contains("format!(\"https"));
    }
}
