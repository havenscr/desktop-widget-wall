//! Teams actions: the Running late post.
//!
//! Teams actions run under a second Microsoft app (`teamsClientId` in `meet.json`), apart from the
//! calendar app. The calendar app never gets a write permission. The Teams app's refresh token lives in
//! its own Credential Manager entry (`WidgetWall2/teams/<account id>/<n>`), is stored only after the
//! one-time "Allow Teams actions" sign-in, and is deleted by "Remove Teams actions" and by sign-out.
//! Each permission set gets its own access token from that one refresh token, held in memory.
//!
//! Running late posts one fixed sentence, built here, into the meeting's own Teams chat, as the owner.
//! `ChatMessage.Send` reaches every chat the owner is in, so only this code limits it: the thread id
//! comes from the checked join link (or a checked lookup), the text is never taken from the page, the
//! meeting must be organised or accepted, the post is never retried, and a meeting is posted to at most
//! once a minute. Nothing here logs an address, a link, a thread id, a token or a message: the log gets
//! fixed words and numbers.

use super::auth::{Granted, TokenClient, TokenReply};
use super::service::{Cached, SKEW_SECS};
use super::store::{BlobStore, Fetch, SecretStore};
use super::Account;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// What the Late post asks the token endpoint for. Never a calendar permission.
pub const LATE_SCOPE: &str = "https://graph.microsoft.com/ChatMessage.Send https://graph.microsoft.com/OnlineMeetings.Read";
/// What the Do Not Disturb key will ask for (a later change). It is consented with the rest so one
/// "Allow" covers both.
pub const PRESENCE_SCOPE: &str = "https://graph.microsoft.com/Presence.ReadWrite";
/// What the one-time consent asks for.
pub const TEAMS_SIGN_IN_SCOPE: &str = "offline_access https://graph.microsoft.com/ChatMessage.Send https://graph.microsoft.com/OnlineMeetings.Read https://graph.microsoft.com/Presence.ReadWrite";

const GRAPH: &str = "https://graph.microsoft.com/v1.0";
/// A refused or dead Teams token is remembered this long before the token endpoint is asked again.
const DENIED_SECS: u64 = 30 * 60;
/// One post per meeting in this many seconds.
const REPEAT_SECS: u64 = 60;
const CONNECT: Duration = Duration::from_secs(3);
const TOTAL: Duration = Duration::from_secs(10);
const TOKEN_LIMIT: Duration = Duration::from_secs(8);

/// The minutes the key offers; anything else is refused.
pub const MINUTES: [u32; 3] = [5, 10, 15];

/// The words the page may be answered with besides `sent`.
pub const NOT_TEAMS: &str = "not-teams";
pub const NOT_ACCEPTED: &str = "not-accepted";
pub const NOT_ALLOWED: &str = "not-allowed";
pub const CANT_POST: &str = "cant-post";
/// No chat was found for the meeting (or the lookup could not be trusted), so there is nothing to open either.
pub const CANT_POST_NO_CHAT: &str = "cant-post-no-chat";
/// The Teams sign-in belongs to a different person or tenant than the calendar account.
pub const WRONG_ACCOUNT: &str = "wrong-account";
pub const BUSY: &str = "busy";
pub const FAILED: &str = "failed";

// Section: Credential Manager entry

/// The Teams store: the same chunked Credential Manager blobs as the calendar, under the `teams` service
/// name, so the two tokens never share an entry.
pub struct TeamsBlobs<B: BlobStore>(pub B);

fn teams_target(target: &str) -> String {
    target.replacen("/meet/", "/teams/", 1)
}

impl<B: BlobStore> BlobStore for TeamsBlobs<B> {
    fn read(&self, target: &str) -> Fetch<Vec<u8>> {
        self.0.read(&teams_target(target))
    }
    fn write(&self, target: &str, data: &[u8]) -> bool {
        self.0.write(&teams_target(target), data)
    }
    fn remove(&self, target: &str) {
        self.0.remove(&teams_target(target))
    }
}

// Section: the join link

/// Where a meeting's chat is found.
#[derive(Debug, Clone, PartialEq)]
pub enum JoinRef {
    /// A classic link: the thread id is in the link (already checked).
    Classic(String),
    /// A short link: the meeting id and passcode, both checked.
    Short { digits: String, p: String },
}

/// `^19:meeting_[A-Za-z0-9_-]{1,200}@thread\.v2$`
pub fn is_thread_id(s: &str) -> bool {
    let Some(body) = s.strip_prefix("19:meeting_").and_then(|r| r.strip_suffix("@thread.v2")) else { return false };
    (1..=200).contains(&body.len()) && body.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// The link rebuilt from checked parts. The raw join link never goes into a request.
pub fn canonical_short(digits: &str, p: &str) -> String {
    format!("https://teams.microsoft.com/meet/{digits}?p={p}")
}

/// Read a join link: the host must be exactly `teams.microsoft.com` (the personal Teams host and every
/// other host are refused), on top of the Join allowlist.
pub fn parse_join(raw: &str) -> Option<JoinRef> {
    if !super::graph::join_allowed(raw) {
        return None;
    }
    let url = tauri::Url::parse(raw).ok()?;
    if url.host_str()?.to_ascii_lowercase() != "teams.microsoft.com" {
        return None;
    }
    let mut segments = url.path_segments()?;
    match segments.next()? {
        "l" => {
            if segments.next()? != "meetup-join" {
                return None;
            }
            let decoded = urlencoding::decode(segments.next()?).ok()?.into_owned();
            is_thread_id(&decoded).then_some(JoinRef::Classic(decoded))
        }
        "meet" => {
            let digits = segments.next()?;
            if !matches!(segments.next(), None | Some("")) || segments.next().is_some() {
                return None;
            }
            if !(9..=20).contains(&digits.len()) || !digits.bytes().all(|b| b.is_ascii_digit()) {
                return None;
            }
            let mut ps = url.query_pairs().filter(|(k, _)| k == "p");
            let p = ps.next()?.1.into_owned();
            if ps.next().is_some() || !(1..=32).contains(&p.len()) || !p.bytes().all(|b| b.is_ascii_alphanumeric()) {
                return None;
            }
            Some(JoinRef::Short { digits: digits.to_string(), p })
        }
        _ => None,
    }
}

/// What the key's state is from the read: `ok`, `not-teams` or `not-accepted`. Consent is applied later
/// (`apply_consent`).
pub fn late_flag(join: Option<&str>, late_ok: bool) -> &'static str {
    if join.and_then(parse_join).is_none() {
        NOT_TEAMS
    } else if !late_ok {
        NOT_ACCEPTED
    } else {
        "ok"
    }
}

/// The only text ever posted.
pub fn late_text(minutes: u32) -> Option<String> {
    MINUTES.contains(&minutes).then(|| format!("Running about {minutes} minutes late."))
}

fn by_id_url(digits: &str) -> String {
    let filter = format!("joinMeetingIdSettings/joinMeetingId eq '{}'", digits.replace('\'', "''"));
    format!("{GRAPH}/me/onlineMeetings?$filter={}&$select=chatInfo,joinWebUrl", urlencoding::encode(&filter))
}

fn by_url_url(canonical: &str) -> String {
    let filter = format!("JoinWebUrl eq '{}'", canonical.replace('\'', "''"));
    format!("{GRAPH}/me/onlineMeetings?$filter={}&$select=chatInfo,joinWebUrl", urlencoding::encode(&filter))
}

fn post_url(thread: &str) -> String {
    format!("{GRAPH}/chats/{thread}/messages")
}

/// What a lookup answer says for the short link `digits`/`p`.
#[derive(Debug, PartialEq)]
pub enum Lookup {
    /// An empty result: the only answer that lets the second lookup run.
    Empty,
    Found(String),
    /// More than one meeting, a thread id or join link that does not pass the checks (another host included), or a
    /// meeting that contradicts the link: refused at once, never retried another way.
    Refuse,
}

pub fn read_lookup(body: &Value, digits: &str, p: &str) -> Lookup {
    let Some(rows) = body.get("value").and_then(Value::as_array) else { return Lookup::Refuse };
    let row = match rows.as_slice() {
        [] => return Lookup::Empty,
        [row] => row,
        _ => return Lookup::Refuse,
    };
    let Some(thread) = row.get("chatInfo").and_then(|c| c.get("threadId")).and_then(Value::as_str).filter(|t| is_thread_id(t)) else { return Lookup::Refuse };
    // The answer must name its own join link, and that link must be a checked Teams link for this same meeting.
    let Some(own) = row.get("joinWebUrl").and_then(Value::as_str).and_then(parse_join) else { return Lookup::Refuse };
    match own {
        JoinRef::Short { digits: d, p: q } if d != digits || q != p => Lookup::Refuse,
        JoinRef::Classic(t) if t != thread => Lookup::Refuse,
        _ => Lookup::Found(thread.to_string()),
    }
}

// Section: who is signed in

/// Who a token belongs to, read from its claims.
#[derive(Debug, Clone, PartialEq)]
pub struct Identity {
    pub tid: String,
    pub oid: Option<String>,
    pub upn: Option<String>,
}

/// The tenant, user object id and sign-in name inside a Graph access token. The token came straight from the token
/// endpoint over TLS, so its claims are read, not verified. None when the token is not a readable JWT.
pub fn identity_of_token(access: &str) -> Option<Identity> {
    use base64::Engine;
    let payload = access.split('.').nth(1)?;
    let bytes = base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(payload.trim_end_matches('=')).ok()?;
    let v: Value = serde_json::from_slice(&bytes).ok()?;
    let text = |k: &str| v.get(k).and_then(Value::as_str).filter(|s| !s.is_empty()).map(|s| s.to_ascii_lowercase());
    Some(Identity { tid: text("tid")?, oid: text("oid"), upn: text("upn").or_else(|| text("preferred_username")).or_else(|| text("unique_name")) })
}

/// Same tenant and same user: the object id when both sides have one, else the sign-in name (case-insensitive).
pub fn same_identity(a: &Identity, b: &Identity) -> bool {
    if a.tid != b.tid {
        return false;
    }
    match (&a.oid, &b.oid) {
        (Some(x), Some(y)) => x == y,
        _ => matches!((&a.upn, &b.upn), (Some(x), Some(y)) if x == y),
    }
}

/// The calendar account's own identity, supplied by the caller (it holds the calendar token).
pub type CalendarWho<'a> = &'a dyn Fn() -> Option<Identity>;

/// The Teams token's owner against the calendar account's. None on either side is a failure, never a pass.
fn check_identity(teams_access: &str, who: CalendarWho) -> Result<(), &'static str> {
    let Some(teams) = identity_of_token(teams_access) else { return Err(FAILED) };
    let Some(calendar) = who() else { return Err(FAILED) };
    if same_identity(&teams, &calendar) {
        Ok(())
    } else {
        Err(WRONG_ACCOUNT)
    }
}

// Section: the network, behind a trait so tests fake it

pub struct NetReply {
    /// 0 when the request never got an answer.
    pub status: u16,
    pub body: Option<Value>,
}

pub trait TeamsNet {
    fn get(&self, access: &str, url: &str) -> NetReply;
    fn post_json(&self, access: &str, url: &str, body: &str) -> NetReply;
}

pub struct HttpTeams;

fn teams_agent() -> &'static ureq::Agent {
    static AGENT: std::sync::OnceLock<ureq::Agent> = std::sync::OnceLock::new();
    // No idle connections kept: a post is never replayed on a connection that turns out to be stale.
    AGENT.get_or_init(|| ureq::AgentBuilder::new().timeout_connect(CONNECT).timeout(TOTAL).redirects(0).max_idle_connections(0).build())
}

fn answer(result: Result<ureq::Response, ureq::Error>) -> NetReply {
    match result {
        Ok(resp) => {
            let status = resp.status();
            NetReply { status, body: super::read_body(resp).and_then(|b| serde_json::from_slice(&b).ok()) }
        }
        Err(ureq::Error::Status(status, resp)) => {
            let _ = super::read_capped(resp, 4096);
            NetReply { status, body: None }
        }
        Err(ureq::Error::Transport(_)) => NetReply { status: 0, body: None },
    }
}

impl TeamsNet for HttpTeams {
    fn get(&self, access: &str, url: &str) -> NetReply {
        answer(teams_agent().get(url).set("Authorization", &format!("Bearer {access}")).set("Accept", "application/json").call())
    }

    fn post_json(&self, access: &str, url: &str, body: &str) -> NetReply {
        answer(
            teams_agent()
                .post(url)
                .set("Authorization", &format!("Bearer {access}"))
                .set("Accept", "application/json")
                .set("Content-Type", "application/json")
                .send_string(body),
        )
    }
}

// Section: state and tokens

#[derive(Default)]
struct Inner {
    /// Access tokens by account id and permission set (`late` or `presence`). Memory only.
    access: HashMap<(String, &'static str), Cached>,
    /// Accounts whose Teams token request was refused, to the epoch second it may be asked again.
    denied: HashMap<String, u64>,
    /// The last post per resolved chat thread (held in memory only), on the monotonic clock.
    posted: HashMap<String, Instant>,
    /// Per account, bumped by `forget`. Work that started under an older number may not save or post.
    generations: HashMap<String, u64>,
    /// The Do Not Disturb the wall set, one record per account, mirrored in `meet-dnd.json`. Loaded once.
    dnd: HashMap<String, DndRecord>,
    dnd_loaded: bool,
    /// A Do Not Disturb call is running: a second press meanwhile is `busy`.
    dnd_busy: bool,
}

impl Inner {
    fn generation(&self, id: &str) -> u64 {
        self.generations.get(id).copied().unwrap_or(0)
    }
}

#[derive(Default)]
pub struct TeamsState {
    inner: Mutex<Inner>,
    /// One refresh-token request at a time: the refresh token may rotate.
    turn: Mutex<()>,
    /// Every write of the Teams credential (save, delete) happens under this. Taken before `inner`.
    write: Mutex<()>,
    /// Tests move the monotonic clock with this.
    #[cfg(test)]
    skew: Mutex<Duration>,
}

impl TeamsState {
    /// The account's generation now. Read it before starting a refresh or a consent.
    pub fn generation(&self, id: &str) -> u64 {
        lock(&self.inner).generation(id)
    }

    #[cfg(not(test))]
    fn mono(&self) -> Instant {
        Instant::now()
    }

    #[cfg(test)]
    fn mono(&self) -> Instant {
        Instant::now() + *lock(&self.skew)
    }
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Consent {
    /// The account has no Teams app in `meet.json`.
    NoApp,
    NotAllowed,
    /// The Teams token was refused a short while ago; "Allow" asks again.
    Refused,
    Allowed,
}

impl Consent {
    pub fn word(self) -> &'static str {
        match self {
            Consent::NoApp => "none",
            Consent::NotAllowed => "not-allowed",
            Consent::Refused => "refused",
            Consent::Allowed => "allowed",
        }
    }
}

pub fn consent_of(acct: &Account, store: &dyn SecretStore, state: &TeamsState, now: u64) -> Consent {
    if acct.teams_client_id.is_none() {
        return Consent::NoApp;
    }
    match store.fetch(&acct.id) {
        Fetch::Found(_) => {}
        _ => return Consent::NotAllowed,
    }
    if lock(&state.inner).denied.get(&acct.id).is_some_and(|until| *until > now) {
        Consent::Refused
    } else {
        Consent::Allowed
    }
}

/// The key's final state: a Teams meeting that was organised or accepted is `ok` only for an account that has
/// the Teams app and has been allowed; the others say why. Order: not Teams, not a Work account, not accepted, not allowed.
pub fn final_flag(flag: &'static str, consent: Consent) -> &'static str {
    match (flag, consent) {
        (NOT_TEAMS, _) => NOT_TEAMS,
        (_, Consent::NoApp) => "not-work",
        ("ok", Consent::NotAllowed | Consent::Refused) => NOT_ALLOWED,
        (other, _) => other,
    }
}

/// The Do Not Disturb key's word before any presence read: dim for a non-Work account or one not allowed yet, `on-wall`
/// while the wall's own record is in the future, else `off`. Whether it was set elsewhere takes a presence read.
pub fn dnd_flag(consent: Consent, record_until: Option<u64>, now: u64) -> &'static str {
    match consent {
        Consent::NoApp => NOT_WORK,
        Consent::NotAllowed | Consent::Refused => NOT_ALLOWED,
        Consent::Allowed if record_until.is_some_and(|u| u > now) => "on-wall",
        Consent::Allowed => "off",
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum Denied {
    NotAllowed,
    Failed,
}

fn account_app(acct: &Account) -> Option<(&str, &str)> {
    acct.teams_client_id.as_deref().map(|c| (c, acct.teams_tenant.as_str()))
}

/// A fixed word in the log when a rotated refresh token could not be saved. Nothing else is logged here.
fn log_save_failed(now: u64) {
    super::meetlog::write_all(vec![super::meetlog::format_line(&super::graph::utc_iso(now), "teams", "token", "save-failed", None)]);
}

/// An access token for one permission set, from memory or from the refresh token. A refresh that began before a
/// `forget` (an older generation) saves and caches nothing.
fn access_token(acct: &Account, scope_name: &'static str, scope: &str, store: &dyn SecretStore, tokens: &dyn TokenClient, state: &TeamsState, now: u64) -> Result<String, Denied> {
    let (client, tenant) = account_app(acct).ok_or(Denied::NotAllowed)?;
    let started = state.generation(&acct.id);
    let fresh = |s: &TeamsState| {
        let g = lock(&s.inner);
        if g.generation(&acct.id) != started {
            return Some(Err(Denied::NotAllowed));
        }
        if g.denied.get(&acct.id).is_some_and(|until| *until > now) {
            return Some(Err(Denied::NotAllowed));
        }
        g.access.get(&(acct.id.clone(), scope_name)).filter(|c| c.expires_at > now + SKEW_SECS).map(|c| Ok(c.access.clone()))
    };
    if let Some(r) = fresh(state) {
        return r;
    }
    let _turn = lock(&state.turn);
    if let Some(r) = fresh(state) {
        return r;
    }
    let refresh = match store.fetch(&acct.id) {
        Fetch::Found(r) => r,
        Fetch::Missing => return Err(Denied::NotAllowed),
        Fetch::Failed => return Err(Denied::Failed),
    };
    let form = [("client_id", client), ("grant_type", "refresh_token"), ("refresh_token", refresh.as_str()), ("scope", scope)];
    let reply = tokens.post_within(tenant, &form, TOKEN_LIMIT);
    // Everything below changes Teams state, under the write lock and only if `forget` has not run since the start.
    let _write = lock(&state.write);
    if lock(&state.inner).generation(&acct.id) != started {
        return Err(Denied::NotAllowed);
    }
    match reply {
        TokenReply::Ok { access, expires_in, refresh: new, .. } => {
            if let Some(new) = new.filter(|n| *n != refresh) {
                if !store.set(&acct.id, &new) {
                    log_save_failed(now);
                }
            }
            lock(&state.inner).access.insert((acct.id.clone(), scope_name), Cached { access: access.clone(), expires_at: now + expires_in });
            Ok(access)
        }
        // A definitive refusal (consent withdrawn, grant dead, app blocked): remembered, the calendar untouched.
        TokenReply::Rejected(_) | TokenReply::Refused(_) => {
            lock(&state.inner).denied.insert(acct.id.clone(), now + DENIED_SECS);
            Err(Denied::NotAllowed)
        }
        TokenReply::Transient(_) | TokenReply::Failed(_) => Err(Denied::Failed),
    }
}

/// Redeem the one-time consent. The refresh token is stored only when the grant really covers sending chat messages,
/// the token's owner is the calendar account's own user (same tenant, same user), and no `forget` ran since `started`
/// (the account's generation, read before the browser sign-in began).
pub fn complete_allow(acct: &Account, granted: &Granted, store: &dyn SecretStore, tokens: &dyn TokenClient, state: &TeamsState, started: u64, who: CalendarWho) -> Result<(), &'static str> {
    let (client, tenant) = account_app(acct).ok_or("not-configured")?;
    let form = [
        ("client_id", client),
        ("grant_type", "authorization_code"),
        ("code", granted.code.as_str()),
        ("redirect_uri", granted.redirect_uri.as_str()),
        ("code_verifier", granted.verifier.as_str()),
        ("scope", granted.scope),
    ];
    match tokens.post_within(tenant, &form, TOKEN_LIMIT) {
        TokenReply::Ok { access, refresh: Some(refresh), scope, .. } => {
            let covered = scope.as_deref().is_some_and(|s| s.to_ascii_lowercase().contains("chatmessage.send"));
            if !covered {
                return Err("denied");
            }
            // The browser may have signed in as anyone. Nothing is stored for a different person or tenant.
            check_identity(&access, who)?;
            let _write = lock(&state.write);
            let mut g = lock(&state.inner);
            if g.generation(&acct.id) != started {
                return Err(FAILED);
            }
            if !store.set(&acct.id, &refresh) {
                return Err(FAILED);
            }
            g.denied.remove(&acct.id);
            g.access.retain(|(id, _), _| id != &acct.id);
            Ok(())
        }
        TokenReply::Ok { refresh: None, .. } | TokenReply::Failed(_) | TokenReply::Transient(_) => Err(FAILED),
        TokenReply::Rejected(_) | TokenReply::Refused(_) => Err("denied"),
    }
}

/// Delete the Teams token and everything held for it (Remove Teams actions, and sign-out of the account). It wins
/// over a refresh or consent already in flight: the generation moves, so those save nothing.
pub fn forget(id: &str, store: &dyn SecretStore, state: &TeamsState, files: &dyn DndFile) {
    let _write = lock(&state.write);
    {
        let mut g = lock(&state.inner);
        *g.generations.entry(id.to_string()).or_insert(0) += 1;
        g.access.retain(|(a, _), _| a != id);
        g.denied.remove(id);
        // The account's Do Not Disturb record goes with it: a later sign-in never inherits it.
        load_records(&mut g, files);
        if g.dnd.remove(id).is_some() {
            save_records(&g, files);
        }
    }
    store.delete(id);
}

// Section: the post

/// What happened, for the page and the log. `Sent` carries the minutes.
#[derive(Debug, PartialEq)]
pub enum Outcome {
    Sent,
    Word(&'static str, u16),
}

pub struct LateRequest<'a> {
    pub account: &'a Account,
    pub join: &'a str,
    pub late_ok: bool,
    pub minutes: u32,
}

/// Look the meeting's chat thread up: a classic link holds it; a short link asks Graph by meeting id, then once more by
/// the rebuilt link, but only when the first answer was empty. Anything else that is not one trusted meeting is refused
/// on the spot (`cant-post-no-chat`: no chat is known, so there is nothing to open either).
fn find_thread(join: &JoinRef, access: &str, net: &dyn TeamsNet) -> Result<String, Outcome> {
    match join {
        JoinRef::Classic(thread) => Ok(thread.clone()),
        JoinRef::Short { digits, p } => {
            for url in [by_id_url(digits), by_url_url(&canonical_short(digits, p))] {
                let r = net.get(access, &url);
                match r.status {
                    200 => match r.body.as_ref().map_or(Lookup::Refuse, |b| read_lookup(b, digits, p)) {
                        Lookup::Found(t) => return Ok(t),
                        Lookup::Empty => {}
                        Lookup::Refuse => return Err(Outcome::Word(CANT_POST_NO_CHAT, 200)),
                    },
                    404 => {}
                    403 => return Err(Outcome::Word(CANT_POST_NO_CHAT, 403)),
                    s => return Err(Outcome::Word(FAILED, s)),
                }
            }
            Err(Outcome::Word(CANT_POST_NO_CHAT, 404))
        }
    }
}

/// Run one Running late post. `thread_out` gets the thread id once it is known, so "Open chat instead" can use it.
/// Every refusal is decided before the network is touched, and the post itself is sent once and never retried.
/// `who` is the calendar account's own identity: the Teams token must belong to the same user, checked on every post.
pub fn run_late(req: &LateRequest, store: &dyn SecretStore, tokens: &dyn TokenClient, net: &dyn TeamsNet, state: &TeamsState, now: u64, who: CalendarWho, thread_out: &mut Option<String>) -> Outcome {
    let Some(text) = late_text(req.minutes) else { return Outcome::Word(FAILED, 0) };
    let Some(join) = parse_join(req.join) else { return Outcome::Word(NOT_TEAMS, 0) };
    if !req.late_ok {
        return Outcome::Word(NOT_ACCEPTED, 0);
    }
    if !matches!(consent_of(req.account, store, state, now), Consent::Allowed) {
        return Outcome::Word(NOT_ALLOWED, 0);
    }
    let started = state.generation(&req.account.id);
    let access = match access_token(req.account, "late", LATE_SCOPE, store, tokens, state, now) {
        Ok(a) => a,
        Err(Denied::NotAllowed) => return Outcome::Word(NOT_ALLOWED, 0),
        Err(Denied::Failed) => return Outcome::Word(FAILED, 0),
    };
    if let Err(word) = check_identity(&access, who) {
        return Outcome::Word(word, 0);
    }
    let thread = match find_thread(&join, &access, net) {
        Ok(t) => t,
        Err(o) => return o,
    };
    *thread_out = Some(thread.clone());
    // Check and set in one step, right before the post: a second press while the first runs or within a minute is
    // `busy`. The guard is per chat thread, so a short and a classic link to one chat share it, and it uses the
    // monotonic clock read here, not the wall clock. A `forget` since the start refuses the post.
    {
        let mut g = lock(&state.inner);
        if g.generation(&req.account.id) != started {
            return Outcome::Word(NOT_ALLOWED, 0);
        }
        let at = state.mono();
        g.posted.retain(|_, t| at.saturating_duration_since(*t) < Duration::from_secs(REPEAT_SECS));
        if g.posted.contains_key(&thread) {
            return Outcome::Word(BUSY, 0);
        }
        g.posted.insert(thread.clone(), at);
    }
    let body = serde_json::json!({ "body": { "contentType": "text", "content": text } }).to_string();
    let r = net.post_json(&access, &post_url(&thread), &body);
    match r.status {
        200 | 201 => Outcome::Sent,
        403 | 404 => Outcome::Word(CANT_POST, r.status),
        s => Outcome::Word(FAILED, s),
    }
}

/// The log line for an outcome: fixed words and numbers only (`late sent 10`, `late cant-post 403`).
pub fn log_line(outcome: &Outcome, minutes: u32, now: u64) -> String {
    let (word, number) = match outcome {
        Outcome::Sent => ("sent", minutes as u16),
        Outcome::Word(w, s) => (*w, *s),
    };
    super::meetlog::format_line(&super::graph::utc_iso(now), "teams", "late", word, Some(&number.to_string()))
}

/// The address Teams opens a meeting chat at (the documented chat deep link). None for anything that is not a thread id.
pub fn chat_link(thread: &str) -> Option<String> {
    is_thread_id(thread).then(|| format!("https://teams.microsoft.com/l/chat/{thread}/conversations"))
}

// Section: Do Not Disturb

const PRESENCE_URL: &str = "https://graph.microsoft.com/v1.0/me/presence";
const PRESENCE_SET_URL: &str = "https://graph.microsoft.com/v1.0/me/presence/setUserPreferredPresence";
const PRESENCE_CLEAR_URL: &str = "https://graph.microsoft.com/v1.0/me/presence/clearUserPreferredPresence";
/// A Do Not Disturb lasts from now to the meeting's end, but never less than this many minutes ...
pub const DND_MIN_MINUTES: u64 = 5;
/// ... and never more than a day.
pub const DND_MAX_MINUTES: u64 = 1440;
/// The key's word for an account with no Teams app (not a Work account).
pub const NOT_WORK: &str = "not-work";

/// The Do Not Disturb the wall set: the account id, the epoch second it ends, and a one-way hash of the Teams
/// identity (tenant and user) it was set as. No secret, no raw id, no address.
#[derive(Debug, Clone, PartialEq)]
pub struct DndRecord {
    pub account: String,
    pub until: u64,
    pub bind: String,
}

/// Where the records are kept between runs (`meet-dnd.json`), behind a trait so tests fake it.
pub trait DndFile {
    fn load(&self) -> Vec<DndRecord>;
    /// Replaces the whole set; an empty set removes the file.
    fn save(&self, records: &[DndRecord]);
}

/// A one-way hash of the tenant and user a token belongs to (user object id, else the sign-in name).
pub fn identity_bind(who: &Identity) -> String {
    use sha2::{Digest, Sha256};
    let user = who.oid.as_deref().map(|o| format!("oid:{o}")).or_else(|| who.upn.as_deref().map(|u| format!("upn:{u}"))).unwrap_or_default();
    let digest = Sha256::digest(format!("wall-dnd|{}|{}", who.tid, user).as_bytes());
    digest.iter().take(16).map(|b| format!("{b:02x}")).collect()
}

pub fn parse_records(text: &str) -> Vec<DndRecord> {
    let Ok(v) = serde_json::from_str::<Value>(text) else { return Vec::new() };
    let Some(list) = v.get("records").and_then(Value::as_array) else { return Vec::new() };
    list.iter()
        .filter_map(|r| {
            let account = r.get("account")?.as_str()?.to_string();
            let until = r.get("until")?.as_u64()?;
            let bind = r.get("bind")?.as_str()?.to_string();
            let ok = !account.is_empty() && account.len() <= 16 && bind.len() == 32 && bind.bytes().all(|c| c.is_ascii_hexdigit());
            ok.then_some(DndRecord { account, until, bind })
        })
        .collect()
}

pub fn records_json(records: &[DndRecord]) -> String {
    let list: Vec<Value> = records.iter().map(|r| serde_json::json!({ "account": r.account, "until": r.until, "bind": r.bind })).collect();
    serde_json::json!({ "records": list }).to_string()
}

/// Minutes from now to the meeting's end, rounded up, from 5 to 1440.
pub fn dnd_minutes(now: u64, end: u64) -> u64 {
    (end.saturating_sub(now).div_ceil(60)).clamp(DND_MIN_MINUTES, DND_MAX_MINUTES)
}

pub fn dnd_body(minutes: u64) -> String {
    serde_json::json!({ "availability": "DoNotDisturb", "activity": "DoNotDisturb", "expirationDuration": format!("PT{minutes}M") }).to_string()
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum DndMode {
    On,
    Off,
    Read,
}

pub struct DndRequest<'a> {
    pub account: &'a Account,
    /// The meeting's scheduled end, from Rust's own meeting data (epoch seconds).
    pub end: u64,
    pub mode: DndMode,
}

/// What a Do Not Disturb run found or did. `OnWall` carries the end (epoch seconds).
#[derive(Debug, PartialEq)]
pub enum Dnd {
    Off,
    OnWall(u64),
    OnElsewhere,
    /// Off was pressed while Do Not Disturb is on, but the wall did not set it (for this person): nothing was sent.
    SetElsewhere,
    Word(&'static str, u16),
}

/// Loads the file into memory once. Call with `inner` locked.
fn load_records(g: &mut Inner, files: &dyn DndFile) {
    if !g.dnd_loaded {
        g.dnd_loaded = true;
        for r in files.load() {
            // One record per account; the later line wins.
            g.dnd.insert(r.account.clone(), r);
        }
    }
}

fn save_records(g: &Inner, files: &dyn DndFile) {
    let mut all: Vec<DndRecord> = g.dnd.values().cloned().collect();
    all.sort_by(|a, b| a.account.cmp(&b.account));
    files.save(&all);
}

/// The wall's record for this account while it is still in the future, only when it was set as `bind` (the identity
/// signed in now). An expired record, or one set as someone else, is dropped. Written under the write lock.
fn current_record(state: &TeamsState, files: &dyn DndFile, account: &str, bind: Option<&str>, now: u64) -> Option<u64> {
    let _write = lock(&state.write);
    let mut g = lock(&state.inner);
    load_records(&mut g, files);
    let stale = g.dnd.get(account).is_some_and(|r| r.until <= now || bind.is_some_and(|b| r.bind != b));
    if stale {
        g.dnd.remove(account);
        save_records(&g, files);
    }
    g.dnd.get(account).map(|r| r.until)
}

/// The wall's record for an account while it is in the future (for the payload's `on-wall`). The identity is not
/// known here, so this only shows the key; a clear always checks it again.
pub fn current_dnd(state: &TeamsState, files: &dyn DndFile, account: &str, now: u64) -> Option<u64> {
    current_record(state, files, account, None, now)
}

/// Drop the account's record, unless a Remove moved the generation (it already took the record).
fn drop_record(state: &TeamsState, files: &dyn DndFile, account: &str, started: u64) {
    let _write = lock(&state.write);
    let mut g = lock(&state.inner);
    if g.generation(account) != started {
        return;
    }
    load_records(&mut g, files);
    if g.dnd.remove(account).is_some() {
        save_records(&g, files);
    }
}

struct DndBusy<'a>(&'a TeamsState);

impl Drop for DndBusy<'_> {
    fn drop(&mut self) {
        lock(&self.0.inner).dnd_busy = false;
    }
}

fn take_busy(state: &TeamsState) -> Option<DndBusy<'_>> {
    let mut g = lock(&state.inner);
    if g.dnd_busy {
        return None;
    }
    g.dnd_busy = true;
    Some(DndBusy(state))
}

fn read_presence(net: &dyn TeamsNet, access: &str) -> Result<bool, Dnd> {
    let r = net.get(access, PRESENCE_URL);
    match (r.status, r.body.as_ref().and_then(|b| b.get("availability")).and_then(Value::as_str)) {
        (200, Some(a)) => Ok(a == "DoNotDisturb"),
        (s, _) => Err(Dnd::Word(FAILED, s)),
    }
}

/// Run one Do Not Disturb press or read. Only `/me` is ever used; a refusal is `failed`, never a `/users/{id}` retry.
/// Off clears only a Do Not Disturb the wall set as the person signed in now: the record must be in the future, bound
/// to this identity, and presence must still read Do Not Disturb. Every refusal is decided before a write is sent, and
/// a write is sent once and never retried.
pub fn run_dnd(req: &DndRequest, store: &dyn SecretStore, tokens: &dyn TokenClient, net: &dyn TeamsNet, state: &TeamsState, files: &dyn DndFile, now: u64, who: CalendarWho) -> Dnd {
    match consent_of(req.account, store, state, now) {
        Consent::NoApp => return Dnd::Word(NOT_WORK, 0),
        Consent::NotAllowed | Consent::Refused => return Dnd::Word(NOT_ALLOWED, 0),
        Consent::Allowed => {}
    }
    // Busy first, so the record is read after any press ahead of this one has finished.
    let Some(_busy) = take_busy(state) else { return Dnd::Word(BUSY, 0) };
    let started = state.generation(&req.account.id);
    let access = match access_token(req.account, "presence", PRESENCE_SCOPE, store, tokens, state, now) {
        Ok(a) => a,
        Err(Denied::NotAllowed) => return Dnd::Word(NOT_ALLOWED, 0),
        Err(Denied::Failed) => return Dnd::Word(FAILED, 0),
    };
    if let Err(word) = check_identity(&access, who) {
        return Dnd::Word(word, 0);
    }
    let Some(bind) = identity_of_token(&access).map(|i| identity_bind(&i)) else { return Dnd::Word(FAILED, 0) };
    let record = current_record(state, files, &req.account.id, Some(&bind), now);
    let still = || state.generation(&req.account.id) == started;
    match req.mode {
        DndMode::On => {
            if let Some(until) = record {
                return Dnd::OnWall(until);
            }
            if !still() {
                return Dnd::Word(NOT_ALLOWED, 0);
            }
            let minutes = dnd_minutes(now, req.end);
            let until = now + minutes * 60;
            let r = net.post_json(&access, PRESENCE_SET_URL, &dnd_body(minutes));
            match r.status {
                200 | 204 => {
                    // A Remove that ran meanwhile still wins: nothing is recorded for a removed grant.
                    let _write = lock(&state.write);
                    let mut g = lock(&state.inner);
                    if g.generation(&req.account.id) != started {
                        return Dnd::Word(NOT_ALLOWED, 0);
                    }
                    load_records(&mut g, files);
                    g.dnd.insert(req.account.id.clone(), DndRecord { account: req.account.id.clone(), until, bind });
                    save_records(&g, files);
                    Dnd::OnWall(until)
                }
                s => Dnd::Word(FAILED, s),
            }
        }
        DndMode::Read | DndMode::Off => {
            let dnd = match read_presence(net, &access) {
                Ok(d) => d,
                Err(w) => return w,
            };
            match (req.mode, record, dnd) {
                (DndMode::Off, Some(_), true) => {
                    if !still() {
                        return Dnd::Word(NOT_ALLOWED, 0);
                    }
                    let r = net.post_json(&access, PRESENCE_CLEAR_URL, "{}");
                    match r.status {
                        200 | 204 => {
                            drop_record(state, files, &req.account.id, started);
                            Dnd::Off
                        }
                        s => Dnd::Word(FAILED, s),
                    }
                }
                // Not on Do Not Disturb at all: already off, whatever the wall remembers.
                (DndMode::Off, _, false) => {
                    drop_record(state, files, &req.account.id, started);
                    Dnd::Off
                }
                // On Do Not Disturb, but not the wall's (no valid record for this person): leave it.
                (DndMode::Off, None, true) => Dnd::SetElsewhere,
                (_, Some(until), true) => Dnd::OnWall(until),
                (_, Some(_), false) => {
                    drop_record(state, files, &req.account.id, started);
                    Dnd::Off
                }
                (_, None, true) => Dnd::OnElsewhere,
                (_, None, false) => Dnd::Off,
            }
        }
    }
}

/// The log line for a Do Not Disturb run: fixed words and a status number only (`dnd on-wall 200`).
pub fn dnd_log_line(out: &Dnd, now: u64) -> String {
    let (word, number) = match out {
        Dnd::Off => ("off", 0),
        Dnd::OnWall(_) => ("on-wall", 0),
        Dnd::OnElsewhere => ("on-elsewhere", 0),
        Dnd::SetElsewhere => ("set-elsewhere", 0),
        Dnd::Word(w, s) => (*w, *s),
    };
    super::meetlog::format_line(&super::graph::utc_iso(now), "teams", "dnd", word, Some(&number.to_string()))
}

#[cfg(test)]
mod tests {
    use super::super::store::{Chunked, MemoryBlobs};
    use super::*;
    use std::cell::RefCell;

    const GUID: &str = "00000000-0000-0000-0000-000000000000";
    const TEAMS_GUID: &str = "11111111-1111-1111-1111-111111111111";
    const THREAD: &str = "19:meeting_ZmFrZXRocmVhZGlk@thread.v2";
    const CLASSIC: &str = "https://teams.microsoft.com/l/meetup-join/19%3ameeting_ZmFrZXRocmVhZGlk%40thread.v2/0?context=%7b%22Tid%22%3a%22x%22%7d";
    const SHORT: &str = "https://teams.microsoft.com/meet/123456789012?p=AbC123xyz";

    fn acct() -> Account {
        Account { id: "work".into(), label: "Work".into(), client_id: GUID.into(), tenant: "common".into(), position: 1, teams_client_id: Some(TEAMS_GUID.into()), teams_tenant: "organizations".into() }
    }

    fn secrets() -> Chunked<TeamsBlobs<MemoryBlobs>> {
        Chunked(TeamsBlobs(MemoryBlobs::default()))
    }

    struct Tokens {
        reply: RefCell<Vec<TokenReply>>,
        asked: RefCell<Vec<String>>,
        /// Runs while a token request is in flight (a Remove landing mid-refresh).
        during: RefCell<Option<Box<dyn Fn()>>>,
    }

    impl Tokens {
        fn new(mut replies: Vec<TokenReply>) -> Self {
            replies.reverse();
            Tokens { reply: RefCell::new(replies), asked: RefCell::new(Vec::new()), during: RefCell::new(None) }
        }
    }

    // The tests are single threaded.
    unsafe impl Sync for Tokens {}

    impl TokenClient for Tokens {
        fn post(&self, tenant: &str, form: &[(&str, &str)]) -> TokenReply {
            let scope = form.iter().find(|(k, _)| *k == "scope").map(|(_, v)| *v).unwrap_or("");
            let client = form.iter().find(|(k, _)| *k == "client_id").map(|(_, v)| *v).unwrap_or("");
            self.asked.borrow_mut().push(format!("{tenant} {client} {scope}"));
            if let Some(f) = self.during.borrow().as_ref() {
                f();
            }
            self.reply.borrow_mut().pop().unwrap_or(TokenReply::Failed("token-500".into()))
        }
    }

    fn jwt(tid: &str, oid: &str, upn: &str) -> String {
        use base64::Engine;
        let enc = |v: serde_json::Value| base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(v.to_string());
        format!("{}.{}.sig", enc(serde_json::json!({ "alg": "none" })), enc(serde_json::json!({ "tid": tid, "oid": oid, "upn": upn })))
    }

    /// The signed-in user of both the Teams token and the calendar token in most tests.
    fn me() -> String {
        jwt("tenant-1", "oid-1", "Avery@Example.test")
    }

    fn who_me() -> Option<Identity> {
        identity_of_token(&me())
    }

    fn ok_token() -> TokenReply {
        TokenReply::Ok { access: me(), expires_in: 3600, refresh: None, scope: None }
    }

    #[derive(Default)]
    struct Net {
        gets: RefCell<Vec<String>>,
        posts: RefCell<Vec<(String, String)>>,
        get_replies: RefCell<Vec<(u16, Option<Value>)>>,
        post_status: u16,
    }

    unsafe impl Sync for Net {}

    impl TeamsNet for Net {
        fn get(&self, _access: &str, url: &str) -> NetReply {
            self.gets.borrow_mut().push(url.to_string());
            let (status, body) = self.get_replies.borrow_mut().pop().unwrap_or((404, None));
            NetReply { status, body }
        }
        fn post_json(&self, _access: &str, url: &str, body: &str) -> NetReply {
            self.posts.borrow_mut().push((url.to_string(), body.to_string()));
            NetReply { status: self.post_status, body: None }
        }
    }

    fn allowed_store() -> Chunked<TeamsBlobs<MemoryBlobs>> {
        let s = secrets();
        assert!(s.set("work", "REFRESH"));
        s
    }

    fn request<'a>(a: &'a Account, join: &'a str, ok: bool, minutes: u32) -> LateRequest<'a> {
        LateRequest { account: a, join, late_ok: ok, minutes }
    }

    fn run(req: &LateRequest, store: &dyn SecretStore, tokens: &Tokens, net: &Net, state: &TeamsState, now: u64) -> Outcome {
        run_late(req, store, tokens, net, state, now, &who_me, &mut None)
    }

    fn advance(state: &TeamsState, secs: u64) {
        *lock(&state.skew) += Duration::from_secs(secs);
    }

    // -- the link

    #[test]
    fn classic_and_short_links_parse() {
        assert_eq!(parse_join(CLASSIC), Some(JoinRef::Classic(THREAD.to_string())));
        assert_eq!(parse_join(SHORT), Some(JoinRef::Short { digits: "123456789012".into(), p: "AbC123xyz".into() }));
        assert_eq!(parse_join("https://Teams.Microsoft.com/meet/123456789?p=a"), Some(JoinRef::Short { digits: "123456789".into(), p: "a".into() }));
    }

    #[test]
    fn other_hosts_and_shapes_are_refused() {
        for bad in [
            "https://teams.live.com/meet/123456789012?p=abc",
            "https://evil.example/meet/123456789012?p=abc",
            "https://teams.microsoft.com/meet/12345678?p=abc",
            "https://teams.microsoft.com/meet/123456789012345678901?p=abc",
            "https://teams.microsoft.com/meet/12345678901a?p=abc",
            "https://teams.microsoft.com/meet/123456789012",
            "https://teams.microsoft.com/meet/123456789012?p=",
            "https://teams.microsoft.com/meet/123456789012?p=a&p=b",
            "https://teams.microsoft.com/meet/123456789012?p=a-b",
            "https://teams.microsoft.com/l/meetup-join/19%3ameeting_x%40thread.skype/0",
            "https://teams.microsoft.com/l/meetup-join/19%3achat_x%40thread.v2/0",
            "https://teams.microsoft.com/l/meetup-join/19%3ameeting_%40thread.v2/0",
            "https://teams.microsoft.com/l/other/19%3ameeting_x%40thread.v2/0",
        ] {
            assert_eq!(parse_join(bad), None, "{bad}");
        }
        let long = format!("https://teams.microsoft.com/meet/123456789012?p={}", "a".repeat(33));
        assert_eq!(parse_join(&long), None);
    }

    #[test]
    fn a_quote_in_the_passcode_is_refused_encoded_or_not() {
        assert_eq!(parse_join("https://teams.microsoft.com/meet/123456789012?p=a'b"), None);
        assert_eq!(parse_join("https://teams.microsoft.com/meet/123456789012?p=a%27b"), None);
        assert_eq!(parse_join("https://teams.microsoft.com/meet/123456789012?p=a%2527b"), None);
    }

    #[test]
    fn the_filter_is_built_from_checked_parts_with_quotes_doubled() {
        let by_url = by_url_url(&canonical_short("123456789012", "AbC123xyz"));
        assert!(by_url.starts_with("https://graph.microsoft.com/v1.0/me/onlineMeetings?$filter=JoinWebUrl%20eq%20%27"));
        assert!(by_url.contains("https%3A%2F%2Fteams.microsoft.com%2Fmeet%2F123456789012%3Fp%3DAbC123xyz%27"));
        assert!(!by_url.contains(CLASSIC));
        // A quote that ever reached the builder is doubled.
        let doubled = by_url_url("https://x/a'b");
        assert!(doubled.contains("a%27%27b"));
        let by_id = by_id_url("123456789012");
        assert!(by_id.contains("joinMeetingIdSettings%2FjoinMeetingId%20eq%20%27123456789012%27"));
        assert!(by_id_url("1'2").contains("1%27%272"));
    }

    #[test]
    fn the_text_is_fixed_and_only_5_10_15() {
        assert_eq!(late_text(10).as_deref(), Some("Running about 10 minutes late."));
        assert_eq!(late_text(5).as_deref(), Some("Running about 5 minutes late."));
        assert_eq!(late_text(15).as_deref(), Some("Running about 15 minutes late."));
        for n in [0, 1, 4, 6, 20, 60, 100, u32::MAX] {
            assert_eq!(late_text(n), None, "{n}");
        }
    }

    #[test]
    fn the_flag_follows_the_link_and_the_reply() {
        assert_eq!(late_flag(Some(CLASSIC), true), "ok");
        assert_eq!(late_flag(Some(SHORT), true), "ok");
        assert_eq!(late_flag(Some(CLASSIC), false), NOT_ACCEPTED);
        assert_eq!(late_flag(None, true), NOT_TEAMS);
        assert_eq!(late_flag(Some("https://teams.live.com/meet/123456789012?p=abc"), true), NOT_TEAMS);
        assert_eq!(final_flag("ok", Consent::Allowed), "ok");
        assert_eq!(final_flag("ok", Consent::NotAllowed), NOT_ALLOWED);
        assert_eq!(final_flag("ok", Consent::Refused), NOT_ALLOWED);
        assert_eq!(final_flag("ok", Consent::NoApp), "not-work");
        assert_eq!(final_flag(NOT_ACCEPTED, Consent::Allowed), NOT_ACCEPTED);
        assert_eq!(final_flag(NOT_TEAMS, Consent::NoApp), NOT_TEAMS);
    }

    // -- lookups

    fn row(thread: &str, url: Option<&str>) -> Value {
        let mut v = serde_json::json!({ "chatInfo": { "threadId": thread } });
        if let Some(u) = url {
            v["joinWebUrl"] = Value::String(u.to_string());
        }
        v
    }

    fn rows(r: Vec<Value>) -> Value {
        serde_json::json!({ "value": r })
    }

    #[test]
    fn a_lookup_must_name_one_meeting_that_matches_the_link() {
        let found = |r: Value| read_lookup(&rows(vec![r]), "123456789012", "AbC123xyz");
        assert_eq!(found(row(THREAD, Some(SHORT))), Lookup::Found(THREAD.to_string()));
        assert_eq!(found(row(THREAD, Some(CLASSIC))), Lookup::Found(THREAD.to_string()));
        // Another meeting, another passcode, a classic link for another thread, no link, an unparseable link, another host: refused.
        assert_eq!(found(row(THREAD, Some("https://teams.microsoft.com/meet/999999999999?p=AbC123xyz"))), Lookup::Refuse);
        assert_eq!(found(row(THREAD, Some("https://teams.microsoft.com/meet/123456789012?p=other"))), Lookup::Refuse);
        assert_eq!(found(row(THREAD, Some("https://teams.microsoft.com/l/meetup-join/19%3ameeting_b3RoZXI%40thread.v2/0"))), Lookup::Refuse);
        assert_eq!(found(row(THREAD, None)), Lookup::Refuse);
        assert_eq!(found(row(THREAD, Some("not a link"))), Lookup::Refuse);
        assert_eq!(found(row(THREAD, Some("https://teams.live.com/meet/123456789012?p=AbC123xyz"))), Lookup::Refuse);
        assert_eq!(found(row("19:chat_x@thread.v2", Some(SHORT))), Lookup::Refuse);
        assert_eq!(read_lookup(&rows(vec![]), "123456789012", "AbC123xyz"), Lookup::Empty);
        assert_eq!(read_lookup(&rows(vec![row(THREAD, Some(SHORT)), row(THREAD, Some(SHORT))]), "123456789012", "AbC123xyz"), Lookup::Refuse);
        assert_eq!(read_lookup(&serde_json::json!({ "error": 1 }), "123456789012", "AbC123xyz"), Lookup::Refuse);
    }

    // -- the post

    #[test]
    fn a_classic_link_posts_to_its_own_thread_with_the_exact_body_and_no_lookup() {
        let a = acct();
        let store = allowed_store();
        let tokens = Tokens::new(vec![ok_token()]);
        let net = Net { post_status: 201, ..Default::default() };
        let state = TeamsState::default();
        let mut thread = None;
        let out = run_late(&request(&a, CLASSIC, true, 10), &store, &tokens, &net, &state, 1000, &who_me, &mut thread);
        assert_eq!(out, Outcome::Sent);
        assert!(net.gets.borrow().is_empty());
        let posts = net.posts.borrow();
        assert_eq!(posts.len(), 1);
        assert_eq!(posts[0].0, format!("https://graph.microsoft.com/v1.0/chats/{THREAD}/messages"));
        assert_eq!(posts[0].1, r#"{"body":{"contentType":"text","content":"Running about 10 minutes late."}}"#);
        assert_eq!(thread.as_deref(), Some(THREAD));
        // The token request used the Teams app and the late permissions only.
        let asked = tokens.asked.borrow();
        assert_eq!(asked.len(), 1);
        assert_eq!(asked[0], format!("organizations {TEAMS_GUID} {LATE_SCOPE}"));
    }

    #[test]
    fn a_short_link_is_looked_up_by_id_then_once_by_rebuilt_link() {
        let a = acct();
        let store = allowed_store();
        let tokens = Tokens::new(vec![ok_token()]);
        let found = rows(vec![row(THREAD, Some(SHORT))]);
        // Replies are popped from the end: the first call finds nothing, the second finds the meeting.
        let net = Net { post_status: 201, get_replies: RefCell::new(vec![(200, Some(found)), (200, Some(serde_json::json!({ "value": [] })))]), ..Default::default() };
        let state = TeamsState::default();
        assert_eq!(run(&request(&a, SHORT, true, 5), &store, &tokens, &net, &state, 1000), Outcome::Sent);
        let gets = net.gets.borrow();
        assert_eq!(gets.len(), 2);
        assert!(gets[0].contains("joinMeetingId"));
        assert!(gets[1].contains("JoinWebUrl"));
        assert!(gets.iter().all(|g| !g.contains("AbC123xyz%27%27") && !g.contains("context")));
        assert_eq!(net.posts.borrow()[0].0, format!("https://graph.microsoft.com/v1.0/chats/{THREAD}/messages"));
    }

    #[test]
    fn a_lookup_that_finds_nothing_or_a_different_meeting_cannot_post() {
        let a = acct();
        let store = allowed_store();
        let state = TeamsState::default();
        let other = serde_json::json!({ "value": [{ "chatInfo": { "threadId": THREAD }, "joinWebUrl": "https://teams.microsoft.com/meet/999999999999?p=AbC123xyz" }] });
        let net = Net { post_status: 201, get_replies: RefCell::new(vec![(200, Some(other.clone())), (200, Some(other))]), ..Default::default() };
        let out = run(&request(&a, SHORT, true, 5), &store, &Tokens::new(vec![ok_token()]), &net, &state, 1000);
        assert_eq!(out, Outcome::Word(CANT_POST_NO_CHAT, 200));
        assert_eq!(net.gets.borrow().len(), 1, "a contradicting answer never falls back to the second lookup");
        assert!(net.posts.borrow().is_empty());
        // A failed lookup does not use up the minute: the next press may try again.
        let net2 = Net { post_status: 201, get_replies: RefCell::new(vec![(200, Some(rows(vec![row(THREAD, Some(SHORT))])))]), ..Default::default() };
        assert_eq!(run(&request(&a, SHORT, true, 5), &store, &Tokens::new(vec![]), &net2, &state, 1001), Outcome::Sent);
    }

    #[test]
    fn only_organised_or_accepted_meetings_post() {
        let a = acct();
        let store = allowed_store();
        let tokens = Tokens::new(vec![]);
        let net = Net { post_status: 201, ..Default::default() };
        let state = TeamsState::default();
        assert_eq!(run(&request(&a, CLASSIC, false, 10), &store, &tokens, &net, &state, 1), Outcome::Word(NOT_ACCEPTED, 0));
        assert_eq!(run(&request(&a, "https://zoom.example/j/1", true, 10), &store, &tokens, &net, &state, 1), Outcome::Word(NOT_TEAMS, 0));
        assert!(tokens.asked.borrow().is_empty());
        assert!(net.posts.borrow().is_empty());
    }

    #[test]
    fn only_5_10_15_are_posted() {
        let a = acct();
        let store = allowed_store();
        let tokens = Tokens::new(vec![]);
        let net = Net { post_status: 201, ..Default::default() };
        for n in [0, 3, 20, 90] {
            assert_eq!(run(&request(&a, CLASSIC, true, n), &store, &tokens, &net, &TeamsState::default(), 1), Outcome::Word(FAILED, 0));
        }
        assert!(net.posts.borrow().is_empty());
    }

    #[test]
    fn no_consent_means_no_token_request_and_no_post() {
        let a = acct();
        let store = secrets();
        let tokens = Tokens::new(vec![]);
        let net = Net { post_status: 201, ..Default::default() };
        assert_eq!(run(&request(&a, CLASSIC, true, 10), &store, &tokens, &net, &TeamsState::default(), 1), Outcome::Word(NOT_ALLOWED, 0));
        let mut calendar_only = acct();
        calendar_only.teams_client_id = None;
        assert_eq!(run(&request(&calendar_only, CLASSIC, true, 10), &allowed_store(), &tokens, &net, &TeamsState::default(), 1), Outcome::Word(NOT_ALLOWED, 0));
        assert!(tokens.asked.borrow().is_empty());
        assert!(net.posts.borrow().is_empty());
    }

    #[test]
    fn a_second_press_within_a_minute_is_busy_and_after_a_minute_posts_again() {
        let a = acct();
        let store = allowed_store();
        let tokens = Tokens::new(vec![ok_token()]);
        let net = Net { post_status: 201, ..Default::default() };
        let state = TeamsState::default();
        assert_eq!(run(&request(&a, CLASSIC, true, 10), &store, &tokens, &net, &state, 1000), Outcome::Sent);
        advance(&state, 59);
        assert_eq!(run(&request(&a, CLASSIC, true, 15), &store, &tokens, &net, &state, 1059), Outcome::Word(BUSY, 0));
        assert_eq!(net.posts.borrow().len(), 1);
        advance(&state, 1);
        assert_eq!(run(&request(&a, CLASSIC, true, 15), &store, &tokens, &net, &state, 1060), Outcome::Sent);
        assert_eq!(net.posts.borrow().len(), 2);
    }

    #[test]
    fn a_failed_post_is_never_retried_and_a_403_is_cant_post() {
        let a = acct();
        let store = allowed_store();
        let state = TeamsState::default();
        for (status, expected) in [(403, Outcome::Word(CANT_POST, 403)), (404, Outcome::Word(CANT_POST, 404)), (500, Outcome::Word(FAILED, 500)), (0, Outcome::Word(FAILED, 0)), (429, Outcome::Word(FAILED, 429))] {
            let net = Net { post_status: status, ..Default::default() };
            let join = format!("https://teams.microsoft.com/l/meetup-join/19%3ameeting_x{status}%40thread.v2/0");
            assert_eq!(run(&request(&a, &join, true, 10), &store, &Tokens::new(vec![ok_token()]), &net, &state, 1000), expected);
            assert_eq!(net.posts.borrow().len(), 1, "{status}");
            // Trying again inside the minute does nothing.
            assert_eq!(run(&request(&a, &join, true, 10), &store, &Tokens::new(vec![ok_token()]), &net, &state, 1010), Outcome::Word(BUSY, 0));
            assert_eq!(net.posts.borrow().len(), 1);
        }
    }

    // -- consent and tokens

    #[test]
    fn a_refusal_is_remembered_for_thirty_minutes_and_touches_no_calendar_entry() {
        let a = acct();
        let teams = allowed_store();
        let calendar = Chunked(MemoryBlobs::default());
        assert!(calendar.set("work", "CALENDAR-REFRESH"));
        let tokens = Tokens::new(vec![TokenReply::Refused("token-400".into())]);
        let net = Net { post_status: 201, ..Default::default() };
        let state = TeamsState::default();
        assert_eq!(run(&request(&a, CLASSIC, true, 10), &teams, &tokens, &net, &state, 1000), Outcome::Word(NOT_ALLOWED, 0));
        assert_eq!(consent_of(&a, &teams, &state, 1001), Consent::Refused);
        // No second token request while the refusal stands.
        assert_eq!(run(&request(&a, CLASSIC, true, 10), &teams, &tokens, &net, &state, 1000 + DENIED_SECS - 1), Outcome::Word(NOT_ALLOWED, 0));
        assert_eq!(tokens.asked.borrow().len(), 1);
        assert_eq!(consent_of(&a, &teams, &state, 1000 + DENIED_SECS), Consent::Allowed);
        // The calendar entry was never read or changed.
        assert_eq!(calendar.get("work").as_deref(), Some("CALENDAR-REFRESH"));
        assert!(net.posts.borrow().is_empty());
    }

    #[test]
    fn an_access_token_is_cached_per_permission_set_and_a_rotated_refresh_token_is_stored() {
        let a = acct();
        let store = allowed_store();
        let state = TeamsState::default();
        let tokens = Tokens::new(vec![
            TokenReply::Ok { access: "A1".into(), expires_in: 3600, refresh: Some("ROTATED".into()), scope: None },
            TokenReply::Ok { access: "A2".into(), expires_in: 3600, refresh: None, scope: None },
        ]);
        assert_eq!(access_token(&a, "late", LATE_SCOPE, &store, &tokens, &state, 1000).as_deref(), Ok("A1"));
        assert_eq!(store.get("work").as_deref(), Some("ROTATED"));
        assert_eq!(access_token(&a, "late", LATE_SCOPE, &store, &tokens, &state, 1500).as_deref(), Ok("A1"));
        assert_eq!(tokens.asked.borrow().len(), 1);
        assert_eq!(access_token(&a, "presence", PRESENCE_SCOPE, &store, &tokens, &state, 1500).as_deref(), Ok("A2"));
        assert!(tokens.asked.borrow()[1].ends_with(PRESENCE_SCOPE));
    }

    #[test]
    fn allow_stores_the_token_only_when_chat_send_was_granted() {
        let a = acct();
        let granted = Granted { code: "c".into(), verifier: "v".into(), redirect_uri: "http://localhost:1/auth-callback.html".into(), scope: TEAMS_SIGN_IN_SCOPE };
        let state = TeamsState::default();
        let started = state.generation("work");
        let store = secrets();
        let partial = Tokens::new(vec![TokenReply::Ok { access: me(), expires_in: 1, refresh: Some("R".into()), scope: Some("OnlineMeetings.Read Presence.ReadWrite".into()) }]);
        assert_eq!(complete_allow(&a, &granted, &store, &partial, &state, started, &who_me), Err("denied"));
        assert_eq!(store.get("work"), None);
        let full = Tokens::new(vec![TokenReply::Ok { access: me(), expires_in: 1, refresh: Some("R".into()), scope: Some("ChatMessage.Send OnlineMeetings.Read Presence.ReadWrite".into()) }]);
        assert_eq!(complete_allow(&a, &granted, &store, &full, &state, started, &who_me), Ok(()));
        assert_eq!(store.get("work").as_deref(), Some("R"));
        assert!(full.asked.borrow()[0].contains(TEAMS_GUID));
        forget("work", &store, &state, &NoDnd);
        assert_eq!(store.get("work"), None);
        assert_eq!(consent_of(&a, &store, &state, 1), Consent::NotAllowed);
    }

    #[test]
    fn the_teams_entry_is_its_own_and_no_calendar_scope_asks_for_a_write() {
        let blobs = TeamsBlobs(MemoryBlobs::default());
        assert!(blobs.write(&super::super::store::target("work", 0), b"x"));
        assert_eq!(teams_target("WidgetWall2/meet/work/0"), "WidgetWall2/teams/work/0");
        assert!(matches!(blobs.0.read("WidgetWall2/teams/work/0"), Fetch::Found(_)));
        assert!(matches!(blobs.0.read("WidgetWall2/meet/work/0"), Fetch::Missing));
        // No calendar scope constant holds a write scope; the Teams scopes name no calendar.
        for s in [super::super::auth::SCOPE, super::super::auth::SIGN_IN_SCOPE, super::super::auth::SIGN_IN_SCOPE_NO_COLOURS, super::super::auth::CONTACTS_SCOPE] {
            assert!(!s.contains("ReadWrite") && !s.contains("Send") && !s.contains("Presence"), "{s}");
        }
        for s in [LATE_SCOPE, PRESENCE_SCOPE, TEAMS_SIGN_IN_SCOPE] {
            assert!(!s.contains("Calendar") && !s.contains("Contacts") && !s.contains("Mail"), "{s}");
        }
        assert!(!LATE_SCOPE.contains("Presence"));
    }

    // -- identity, forget races, fail-closed lookups

    fn granted() -> Granted {
        Granted { code: "c".into(), verifier: "v".into(), redirect_uri: "http://localhost:1/auth-callback.html".into(), scope: TEAMS_SIGN_IN_SCOPE }
    }

    fn consent_reply(access: String) -> TokenReply {
        TokenReply::Ok { access, expires_in: 1, refresh: Some("R".into()), scope: Some("ChatMessage.Send".into()) }
    }

    #[test]
    fn consent_as_a_different_account_stores_nothing() {
        let a = acct();
        let state = TeamsState::default();
        let store = secrets();
        let other_user = || identity_of_token(&jwt("tenant-1", "oid-2", "someone@example.test"));
        let other_tenant = || identity_of_token(&jwt("tenant-2", "oid-1", "avery@example.test"));
        let unreadable = || None;
        let wrong: [(&dyn Fn() -> Option<Identity>, &str); 3] = [(&other_user, WRONG_ACCOUNT), (&other_tenant, WRONG_ACCOUNT), (&unreadable, FAILED)];
        for (who, word) in wrong {
            let tokens = Tokens::new(vec![consent_reply(me())]);
            assert_eq!(complete_allow(&a, &granted(), &store, &tokens, &state, 0, who), Err(word));
            assert_eq!(store.get("work"), None);
            assert_eq!(consent_of(&a, &store, &state, 1), Consent::NotAllowed);
        }
        // The Teams token itself unreadable: no match is assumed.
        let tokens = Tokens::new(vec![consent_reply("opaque-token".into())]);
        assert_eq!(complete_allow(&a, &granted(), &store, &tokens, &state, 0, &who_me), Err(FAILED));
        assert_eq!(store.get("work"), None);
        // Same user: the sign-in name is the fallback when a side has no object id, case-insensitive.
        let no_oid = |upn: &str| Identity { tid: "tenant-1".into(), oid: None, upn: Some(upn.into()) };
        assert!(same_identity(&no_oid("avery@example.test"), &identity_of_token(&me()).unwrap()));
        assert!(!same_identity(&no_oid("other@example.test"), &identity_of_token(&me()).unwrap()));
    }

    #[test]
    fn a_post_is_refused_when_the_stored_token_belongs_to_someone_else_now() {
        let a = acct();
        let store = allowed_store();
        let net = Net { post_status: 201, ..Default::default() };
        let state = TeamsState::default();
        let tokens = Tokens::new(vec![TokenReply::Ok { access: jwt("tenant-1", "oid-9", "x@example.test"), expires_in: 3600, refresh: None, scope: None }]);
        assert_eq!(run(&request(&a, CLASSIC, true, 10), &store, &tokens, &net, &state, 1000), Outcome::Word(WRONG_ACCOUNT, 0));
        assert!(net.posts.borrow().is_empty());
        // No calendar identity available: nothing is posted either.
        let tokens = Tokens::new(vec![]);
        let no_calendar = || None;
        assert_eq!(run_late(&request(&a, CLASSIC, true, 10), &store, &tokens, &net, &state, 1001, &no_calendar, &mut None), Outcome::Word(FAILED, 0));
        assert!(net.posts.borrow().is_empty());
    }

    #[test]
    fn a_remove_during_a_refresh_saves_nothing_and_posts_nothing() {
        let a = acct();
        let store = std::sync::Arc::new(allowed_store());
        let state = std::sync::Arc::new(TeamsState::default());
        let tokens = Tokens::new(vec![TokenReply::Ok { access: me(), expires_in: 3600, refresh: Some("ROTATED".into()), scope: None }]);
        let (s2, st2) = (store.clone(), state.clone());
        *tokens.during.borrow_mut() = Some(Box::new(move || forget("work", &*s2, &st2, &NoDnd)));
        let net = Net { post_status: 201, ..Default::default() };
        let out = run(&request(&a, CLASSIC, true, 10), &*store, &tokens, &net, &state, 1000);
        assert_eq!(out, Outcome::Word(NOT_ALLOWED, 0));
        assert!(net.posts.borrow().is_empty());
        assert_eq!(store.get("work"), None, "the rotated token was not saved over the removal");
        assert!(lock(&state.inner).access.is_empty());
        assert_eq!(consent_of(&a, &*store, &state, 1001), Consent::NotAllowed);
    }

    #[test]
    fn a_remove_between_the_token_and_the_post_stops_the_post() {
        let a = acct();
        let store = std::sync::Arc::new(allowed_store());
        let state = std::sync::Arc::new(TeamsState::default());
        let tokens = Tokens::new(vec![ok_token()]);
        let net = Net { post_status: 201, get_replies: RefCell::new(vec![(200, Some(rows(vec![row(THREAD, Some(SHORT))])))]), ..Default::default() };
        // The lookup is the last step before the post; a Remove lands then.
        struct RemoveDuringLookup<'a>(&'a Net, std::sync::Arc<Chunked<TeamsBlobs<MemoryBlobs>>>, std::sync::Arc<TeamsState>);
        impl TeamsNet for RemoveDuringLookup<'_> {
            fn get(&self, access: &str, url: &str) -> NetReply {
                forget("work", &*self.1, &self.2, &NoDnd);
                self.0.get(access, url)
            }
            fn post_json(&self, access: &str, url: &str, body: &str) -> NetReply {
                self.0.post_json(access, url, body)
            }
        }
        let wrapped = RemoveDuringLookup(&net, store.clone(), state.clone());
        let out = run_late(&request(&a, SHORT, true, 10), &*store, &tokens, &wrapped, &state, 1000, &who_me, &mut None);
        assert_eq!(out, Outcome::Word(NOT_ALLOWED, 0));
        assert!(net.posts.borrow().is_empty());
    }

    #[test]
    fn a_remove_during_consent_stores_nothing() {
        let a = acct();
        let store = std::sync::Arc::new(secrets());
        let state = std::sync::Arc::new(TeamsState::default());
        let started = state.generation("work");
        let tokens = Tokens::new(vec![consent_reply(me())]);
        let (s2, st2) = (store.clone(), state.clone());
        *tokens.during.borrow_mut() = Some(Box::new(move || forget("work", &*s2, &st2, &NoDnd)));
        assert_eq!(complete_allow(&a, &granted(), &*store, &tokens, &state, started, &who_me), Err(FAILED));
        assert_eq!(store.get("work"), None);
    }

    #[test]
    fn a_lookup_that_is_not_one_trusted_meeting_never_falls_back() {
        let a = acct();
        let store = allowed_store();
        let two = rows(vec![row(THREAD, Some(SHORT)), row(THREAD, Some(SHORT))]);
        let cases = [
            rows(vec![row(THREAD, Some("not a link"))]),
            rows(vec![row(THREAD, Some("https://evil.example/meet/123456789012?p=AbC123xyz"))]),
            rows(vec![row(THREAD, Some("https://teams.live.com/meet/123456789012?p=AbC123xyz"))]),
            two,
            rows(vec![row(THREAD, Some("https://teams.microsoft.com/meet/999999999999?p=AbC123xyz"))]),
            rows(vec![row(THREAD, None)]),
        ];
        for (i, body) in cases.into_iter().enumerate() {
            let good = rows(vec![row(THREAD, Some(SHORT))]);
            // The second reply would be accepted if the code ever asked again.
            let net = Net { post_status: 201, get_replies: RefCell::new(vec![(200, Some(good)), (200, Some(body))]), ..Default::default() };
            let state = TeamsState::default();
            let out = run(&request(&a, SHORT, true, 5), &store, &Tokens::new(vec![ok_token()]), &net, &state, 1000);
            assert_eq!(out, Outcome::Word(CANT_POST_NO_CHAT, 200), "case {i}");
            assert_eq!(net.gets.borrow().len(), 1, "case {i}");
            assert!(net.posts.borrow().is_empty(), "case {i}");
        }
    }

    #[test]
    fn only_an_empty_first_lookup_falls_through_and_a_401_is_failed() {
        let a = acct();
        let store = allowed_store();
        let state = TeamsState::default();
        let net = Net { post_status: 201, get_replies: RefCell::new(vec![(401, None)]), ..Default::default() };
        assert_eq!(run(&request(&a, SHORT, true, 5), &store, &Tokens::new(vec![ok_token()]), &net, &state, 1000), Outcome::Word(FAILED, 401));
        assert_eq!(net.gets.borrow().len(), 1);
        // Nothing found twice: no chat to post to or open.
        let net = Net { post_status: 201, get_replies: RefCell::new(vec![(200, Some(rows(vec![]))), (200, Some(rows(vec![])))]), ..Default::default() };
        assert_eq!(run(&request(&a, SHORT, true, 5), &store, &Tokens::new(vec![]), &net, &state, 1001), Outcome::Word(CANT_POST_NO_CHAT, 404));
        assert_eq!(net.gets.borrow().len(), 2);
        assert!(net.posts.borrow().is_empty());
    }

    #[test]
    fn a_short_and_a_classic_link_to_one_chat_share_the_repeat_guard_on_the_monotonic_clock() {
        let a = acct();
        let store = allowed_store();
        let state = TeamsState::default();
        let net = Net { post_status: 201, get_replies: RefCell::new(vec![(200, Some(rows(vec![row(THREAD, Some(SHORT))])))]), ..Default::default() };
        assert_eq!(run(&request(&a, CLASSIC, true, 10), &store, &Tokens::new(vec![ok_token()]), &net, &state, 1000), Outcome::Sent);
        // The wall clock jumping back or forward changes nothing: only the monotonic clock counts.
        assert_eq!(run(&request(&a, SHORT, true, 10), &store, &Tokens::new(vec![]), &net, &state, 10), Outcome::Word(BUSY, 0));
        assert_eq!(net.posts.borrow().len(), 1);
        advance(&state, REPEAT_SECS);
        *net.get_replies.borrow_mut() = vec![(200, Some(rows(vec![row(THREAD, Some(SHORT))])))];
        assert_eq!(run(&request(&a, SHORT, true, 10), &store, &Tokens::new(vec![]), &net, &state, 5), Outcome::Sent);
        assert_eq!(net.posts.borrow().len(), 2);
    }

    // -- Do Not Disturb

    #[derive(Default)]
    struct Files {
        rec: RefCell<Vec<DndRecord>>,
        saves: RefCell<u32>,
    }

    impl DndFile for Files {
        fn load(&self) -> Vec<DndRecord> {
            self.rec.borrow().clone()
        }
        fn save(&self, records: &[DndRecord]) {
            *self.saves.borrow_mut() += 1;
            *self.rec.borrow_mut() = records.to_vec();
        }
    }

    /// A record file that holds nothing, for the tests that are not about Do Not Disturb.
    struct NoDnd;

    impl DndFile for NoDnd {
        fn load(&self) -> Vec<DndRecord> {
            Vec::new()
        }
        fn save(&self, _records: &[DndRecord]) {}
    }

    fn bind_of(token: &str) -> String {
        identity_bind(&identity_of_token(token).unwrap())
    }

    fn presence(availability: &str) -> RefCell<Vec<(u16, Option<Value>)>> {
        RefCell::new(vec![(200, Some(serde_json::json!({ "availability": availability })))])
    }

    fn dnd_run(mode: DndMode, store: &dyn SecretStore, tokens: &Tokens, net: &Net, state: &TeamsState, files: &Files, now: u64, end: u64) -> Dnd {
        let a = acct();
        run_dnd(&DndRequest { account: &a, end, mode }, store, tokens, net, state, files, now, &who_me)
    }

    fn own_record(until: u64) -> Files {
        Files { rec: RefCell::new(vec![DndRecord { account: "work".into(), until, bind: bind_of(&me()) }]), saves: RefCell::new(0) }
    }

    #[test]
    fn the_expiry_runs_to_the_meeting_end_clamped_from_5_to_1440_minutes() {
        assert_eq!(dnd_minutes(1000, 1000 + 30 * 60), 30);
        assert_eq!(dnd_minutes(1000, 1000 + 30 * 60 + 1), 31);
        assert_eq!(dnd_minutes(1000, 1000), 5);
        assert_eq!(dnd_minutes(1000, 900), 5);
        assert_eq!(dnd_minutes(1000, 1000 + 2 * 60), 5);
        assert_eq!(dnd_minutes(1000, 1000 + 5000 * 60), 1440);
        assert_eq!(dnd_minutes(1000, 1000 + 1440 * 60), 1440);
        assert!(dnd_body(30).contains("\"expirationDuration\":\"PT30M\""));
    }

    #[test]
    fn on_posts_do_not_disturb_to_me_only_and_records_the_end() {
        let store = allowed_store();
        let net = Net { post_status: 200, ..Default::default() };
        let files = Files::default();
        let out = dnd_run(DndMode::On, &store, &Tokens::new(vec![ok_token()]), &net, &TeamsState::default(), &files, 1000, 1000 + 1800);
        assert_eq!(out, Dnd::OnWall(2800));
        let posts = net.posts.borrow();
        assert_eq!(posts.len(), 1);
        assert_eq!(posts[0].0, "https://graph.microsoft.com/v1.0/me/presence/setUserPreferredPresence");
        assert!(posts[0].1.contains("\"availability\":\"DoNotDisturb\"") && posts[0].1.contains("\"activity\":\"DoNotDisturb\"") && posts[0].1.contains("PT30M"));
        assert_eq!(*files.rec.borrow(), vec![DndRecord { account: "work".into(), until: 2800, bind: bind_of(&me()) }]);
        let json = records_json(&files.rec.borrow());
        for bad in ["@", "oid-1", "tenant-1", "example"] {
            assert!(!json.to_lowercase().contains(bad), "{bad} in {json}");
        }
        assert_eq!(parse_records(&json), *files.rec.borrow());
        assert!(parse_records("{\"account\":\"work\",\"until\":9}").is_empty(), "an unbound record is not read");
    }

    #[test]
    fn a_refused_me_never_falls_back_to_a_user_id() {
        let store = allowed_store();
        let net = Net { post_status: 403, ..Default::default() };
        let files = Files::default();
        let out = dnd_run(DndMode::On, &store, &Tokens::new(vec![ok_token()]), &net, &TeamsState::default(), &files, 1000, 2000);
        assert_eq!(out, Dnd::Word(FAILED, 403));
        assert_eq!(net.posts.borrow().len(), 1, "sent once, never retried");
        assert!(net.posts.borrow().iter().all(|(u, _)| u.contains("/me/")));
        assert!(files.rec.borrow().is_empty());
        let net = Net { get_replies: RefCell::new(vec![(403, None)]), post_status: 200, ..Default::default() };
        let out = dnd_run(DndMode::Read, &store, &Tokens::new(vec![ok_token()]), &net, &TeamsState::default(), &files, 1000, 2000);
        assert_eq!(out, Dnd::Word(FAILED, 403));
        assert_eq!(net.gets.borrow().as_slice(), ["https://graph.microsoft.com/v1.0/me/presence"]);
    }

    #[test]
    fn off_clears_only_while_the_record_is_valid_and_presence_still_reads_do_not_disturb() {
        let store = allowed_store();
        let net = Net { post_status: 200, get_replies: presence("DoNotDisturb"), ..Default::default() };
        let files = own_record(5000);
        let out = dnd_run(DndMode::Off, &store, &Tokens::new(vec![ok_token()]), &net, &TeamsState::default(), &files, 1000, 6000);
        assert_eq!(out, Dnd::Off);
        let posts = net.posts.borrow();
        assert_eq!(posts.len(), 1);
        assert!(posts[0].0.ends_with("/me/presence/clearUserPreferredPresence"));
        assert!(files.rec.borrow().is_empty(), "the record is dropped");
    }

    #[test]
    fn off_sends_nothing_when_the_record_expired_or_presence_differs_or_there_is_no_record() {
        let store = allowed_store();
        // Record expired.
        let net = Net { post_status: 200, get_replies: presence("DoNotDisturb"), ..Default::default() };
        let files = own_record(900);
        assert_eq!(dnd_run(DndMode::Off, &store, &Tokens::new(vec![ok_token()]), &net, &TeamsState::default(), &files, 1000, 6000), Dnd::SetElsewhere);
        assert!(net.posts.borrow().is_empty());
        assert!(files.rec.borrow().is_empty());
        // Record valid, presence now Available: already off, the stale record is dropped.
        let net = Net { post_status: 200, get_replies: presence("Available"), ..Default::default() };
        let files = own_record(5000);
        assert_eq!(dnd_run(DndMode::Off, &store, &Tokens::new(vec![ok_token()]), &net, &TeamsState::default(), &files, 1000, 6000), Dnd::Off);
        assert!(net.posts.borrow().is_empty());
        assert!(files.rec.borrow().is_empty(), "a record presence no longer matches is dropped");
        // No record and presence is not Do Not Disturb: off, not set-elsewhere.
        let net = Net { post_status: 200, get_replies: presence("Busy"), ..Default::default() };
        assert_eq!(dnd_run(DndMode::Off, &store, &Tokens::new(vec![ok_token()]), &net, &TeamsState::default(), &Files::default(), 1000, 6000), Dnd::Off);
        assert!(net.posts.borrow().is_empty());
        // Presence is Do Not Disturb but the wall holds no record.
        let net = Net { post_status: 200, get_replies: presence("DoNotDisturb"), ..Default::default() };
        let files = Files::default();
        assert_eq!(dnd_run(DndMode::Off, &store, &Tokens::new(vec![ok_token()]), &net, &TeamsState::default(), &files, 1000, 6000), Dnd::SetElsewhere);
        assert!(net.posts.borrow().is_empty());
        // A record of another account is not this account's to clear.
        let net = Net { post_status: 200, get_replies: presence("DoNotDisturb"), ..Default::default() };
        let files = Files { rec: RefCell::new(vec![DndRecord { account: "other".into(), until: 5000, bind: bind_of(&me()) }]), saves: RefCell::new(0) };
        assert_eq!(dnd_run(DndMode::Off, &store, &Tokens::new(vec![ok_token()]), &net, &TeamsState::default(), &files, 1000, 6000), Dnd::SetElsewhere);
        assert!(net.posts.borrow().is_empty());
    }

    fn other_person() -> TokenReply {
        TokenReply::Ok { access: jwt("tenant-1", "oid-2", "b@else.test"), expires_in: 3600, refresh: None, scope: None }
    }

    fn who_other() -> Option<Identity> {
        identity_of_token(&jwt("tenant-1", "oid-2", "b@else.test"))
    }

    #[test]
    fn a_new_person_under_the_same_account_never_inherits_the_record() {
        let a = acct();
        let files = Files::default();
        // A sets Do Not Disturb, then signs out (Remove): the record is gone, in memory and in the file.
        let state = TeamsState::default();
        let store = allowed_store();
        let net = Net { post_status: 200, ..Default::default() };
        assert_eq!(dnd_run(DndMode::On, &store, &Tokens::new(vec![ok_token()]), &net, &state, &files, 1000, 2000), Dnd::OnWall(2020));
        assert_eq!(files.rec.borrow().len(), 1);
        forget("work", &store, &state, &files);
        assert!(files.rec.borrow().is_empty());
        assert_eq!(current_dnd(&state, &files, "work", 1001), None);
        // B signs in under the same account id and has set Do Not Disturb by hand: Off sends nothing.
        let store = allowed_store();
        let net = Net { post_status: 200, get_replies: presence("DoNotDisturb"), ..Default::default() };
        let who = who_other;
        let out = run_dnd(&DndRequest { account: &a, end: 2000, mode: DndMode::Off }, &store, &Tokens::new(vec![other_person()]), &net, &state, &files, 1002, &who);
        assert_eq!(out, Dnd::SetElsewhere);
        assert!(net.posts.borrow().is_empty());
    }

    #[test]
    fn a_record_set_by_someone_else_never_clears_even_after_a_restart() {
        let a = acct();
        // The file still holds A's record (no sign-out ran); a fresh process loads it for B.
        let files = own_record(5000);
        let state = TeamsState::default();
        let net = Net { post_status: 200, get_replies: presence("DoNotDisturb"), ..Default::default() };
        let who = who_other;
        let out = run_dnd(&DndRequest { account: &a, end: 6000, mode: DndMode::Off }, &allowed_store(), &Tokens::new(vec![other_person()]), &net, &state, &files, 1000, &who);
        assert_eq!(out, Dnd::SetElsewhere);
        assert!(net.posts.borrow().is_empty(), "nothing cleared");
        assert!(files.rec.borrow().is_empty(), "the record of another person is dropped");
        // The same on a read: it is on elsewhere, not on-wall.
        let files = own_record(5000);
        let net = Net { post_status: 200, get_replies: presence("DoNotDisturb"), ..Default::default() };
        let out = run_dnd(&DndRequest { account: &a, end: 6000, mode: DndMode::Read }, &allowed_store(), &Tokens::new(vec![other_person()]), &net, &TeamsState::default(), &files, 1000, &who);
        assert_eq!(out, Dnd::OnElsewhere);
        // The owner of the record, after a restart, still clears it.
        let files = own_record(5000);
        let net = Net { post_status: 200, get_replies: presence("DoNotDisturb"), ..Default::default() };
        assert_eq!(dnd_run(DndMode::Off, &allowed_store(), &Tokens::new(vec![ok_token()]), &net, &TeamsState::default(), &files, 1000, 6000), Dnd::Off);
        assert_eq!(net.posts.borrow().len(), 1);
    }

    #[test]
    fn a_second_account_does_not_overwrite_the_first_ones_record() {
        let first = acct();
        let mut second = acct();
        second.id = "work2".into();
        let store = allowed_store();
        assert!(store.set("work2", "REFRESH2"));
        let state = TeamsState::default();
        let files = Files::default();
        let net = Net { post_status: 200, ..Default::default() };
        let tokens = Tokens::new(vec![ok_token(), other_person()]);
        let who_first = who_me;
        let who_second = who_other;
        let a = run_dnd(&DndRequest { account: &first, end: 2800, mode: DndMode::On }, &store, &tokens, &net, &state, &files, 1000, &who_first);
        let b = run_dnd(&DndRequest { account: &second, end: 4600, mode: DndMode::On }, &store, &tokens, &net, &state, &files, 1000, &who_second);
        assert_eq!((a, b), (Dnd::OnWall(2800), Dnd::OnWall(4600)));
        let records = files.rec.borrow().clone();
        assert_eq!(records.len(), 2);
        assert_eq!(current_dnd(&state, &files, "work", 1001), Some(2800));
        assert_eq!(current_dnd(&state, &files, "work2", 1001), Some(4600));
        // Removing one leaves the other.
        forget("work", &store, &state, &files);
        assert_eq!(current_dnd(&state, &files, "work", 1001), None);
        assert_eq!(current_dnd(&state, &files, "work2", 1001), Some(4600));
        assert_eq!(files.rec.borrow().len(), 1);
    }

    #[test]
    fn a_remove_after_the_set_post_answers_not_allowed_and_records_nothing() {
        let store = std::sync::Arc::new(allowed_store());
        let state = std::sync::Arc::new(TeamsState::default());
        struct RemoveAfter<'a>(&'a Net, std::sync::Arc<Chunked<TeamsBlobs<MemoryBlobs>>>, std::sync::Arc<TeamsState>);
        impl TeamsNet for RemoveAfter<'_> {
            fn get(&self, access: &str, url: &str) -> NetReply {
                self.0.get(access, url)
            }
            fn post_json(&self, access: &str, url: &str, body: &str) -> NetReply {
                let r = self.0.post_json(access, url, body);
                forget("work", &*self.1, &self.2, &NoDnd);
                r
            }
        }
        let net = Net { post_status: 200, ..Default::default() };
        let files = Files::default();
        let wrapped = RemoveAfter(&net, store.clone(), state.clone());
        let a = acct();
        let out = run_dnd(&DndRequest { account: &a, end: 2000, mode: DndMode::On }, &*store, &Tokens::new(vec![ok_token()]), &wrapped, &state, &files, 1000, &who_me);
        assert_eq!(out, Dnd::Word(NOT_ALLOWED, 0));
        assert!(files.rec.borrow().is_empty());
    }

    #[test]
    fn busy_is_taken_before_the_record_is_read() {
        // Two quick presses: the second sees busy and sends nothing; after the first finishes it reads the new record.
        let store = allowed_store();
        let state = TeamsState::default();
        let files = Files::default();
        let net = Net { post_status: 200, ..Default::default() };
        let hold = take_busy(&state).unwrap();
        let tokens = Tokens::new(vec![ok_token(), ok_token()]);
        assert_eq!(dnd_run(DndMode::On, &store, &tokens, &net, &state, &files, 1000, 2000), Dnd::Word(BUSY, 0));
        drop(hold);
        assert_eq!(dnd_run(DndMode::On, &store, &tokens, &net, &state, &files, 1000, 2000), Dnd::OnWall(2020));
        assert_eq!(dnd_run(DndMode::On, &store, &tokens, &net, &state, &files, 1001, 2000), Dnd::OnWall(2020));
        assert_eq!(net.posts.borrow().len(), 1, "one set post only");
    }

    #[test]
    fn a_read_tells_the_wall_set_from_the_elsewhere_set() {
        let store = allowed_store();
        let read = |files: &Files, a: &str| {
            let net = Net { get_replies: presence(a), ..Default::default() };
            let out = dnd_run(DndMode::Read, &store, &Tokens::new(vec![ok_token()]), &net, &TeamsState::default(), files, 1000, 6000);
            assert!(net.posts.borrow().is_empty());
            out
        };
        assert_eq!(read(&own_record(5000), "DoNotDisturb"), Dnd::OnWall(5000));
        assert_eq!(read(&Files::default(), "DoNotDisturb"), Dnd::OnElsewhere);
        assert_eq!(read(&Files::default(), "Busy"), Dnd::Off);
        assert_eq!(read(&own_record(5000), "Available"), Dnd::Off);
    }

    #[test]
    fn a_different_signed_in_person_is_refused_and_sends_nothing() {
        let store = allowed_store();
        let other = TokenReply::Ok { access: jwt("tenant-1", "oid-2", "someone@else.test"), expires_in: 3600, refresh: None, scope: None };
        let net = Net { post_status: 200, ..Default::default() };
        let files = Files::default();
        let out = dnd_run(DndMode::On, &store, &Tokens::new(vec![other]), &net, &TeamsState::default(), &files, 1000, 2000);
        assert_eq!(out, Dnd::Word(WRONG_ACCOUNT, 0));
        assert!(net.posts.borrow().is_empty() && net.gets.borrow().is_empty());
        assert!(files.rec.borrow().is_empty());
    }

    #[test]
    fn no_consent_or_no_work_app_sends_nothing() {
        let net = Net { post_status: 200, ..Default::default() };
        let tokens = Tokens::new(vec![ok_token()]);
        let out = dnd_run(DndMode::On, &secrets(), &tokens, &net, &TeamsState::default(), &Files::default(), 1000, 2000);
        assert_eq!(out, Dnd::Word(NOT_ALLOWED, 0));
        assert!(tokens.asked.borrow().is_empty() && net.posts.borrow().is_empty());
        let mut a = acct();
        a.teams_client_id = None;
        let out = run_dnd(&DndRequest { account: &a, end: 2000, mode: DndMode::On }, &allowed_store(), &tokens, &net, &TeamsState::default(), &Files::default(), 1000, &who_me);
        assert_eq!(out, Dnd::Word(NOT_WORK, 0));
    }

    #[test]
    fn a_remove_during_a_call_sends_nothing_and_records_nothing() {
        let store = std::sync::Arc::new(allowed_store());
        let state = std::sync::Arc::new(TeamsState::default());
        let tokens = Tokens::new(vec![TokenReply::Ok { access: me(), expires_in: 3600, refresh: Some("ROTATED".into()), scope: None }]);
        let (s2, st2) = (store.clone(), state.clone());
        *tokens.during.borrow_mut() = Some(Box::new(move || forget("work", &*s2, &st2, &NoDnd)));
        let net = Net { post_status: 200, ..Default::default() };
        let files = Files::default();
        let out = dnd_run(DndMode::On, &*store, &tokens, &net, &state, &files, 1000, 2000);
        assert_eq!(out, Dnd::Word(NOT_ALLOWED, 0));
        assert!(net.posts.borrow().is_empty());
        assert!(files.rec.borrow().is_empty());
        // A Remove that lands between the token and the write also stops the write.
        let store = std::sync::Arc::new(allowed_store());
        let state = std::sync::Arc::new(TeamsState::default());
        let tokens = Tokens::new(vec![ok_token()]);
        struct RemoveFirst<'a>(&'a Net, std::sync::Arc<Chunked<TeamsBlobs<MemoryBlobs>>>, std::sync::Arc<TeamsState>);
        impl TeamsNet for RemoveFirst<'_> {
            fn get(&self, access: &str, url: &str) -> NetReply {
                forget("work", &*self.1, &self.2, &NoDnd);
                self.0.get(access, url)
            }
            fn post_json(&self, access: &str, url: &str, body: &str) -> NetReply {
                self.0.post_json(access, url, body)
            }
        }
        let net = Net { post_status: 200, get_replies: presence("DoNotDisturb"), ..Default::default() };
        let files = own_record(5000);
        let wrapped = RemoveFirst(&net, store.clone(), state.clone());
        let a = acct();
        let out = run_dnd(&DndRequest { account: &a, end: 6000, mode: DndMode::Off }, &*store, &tokens, &wrapped, &state, &files, 1000, &who_me);
        assert_eq!(out, Dnd::Word(NOT_ALLOWED, 0));
        assert!(net.posts.borrow().is_empty());
    }

    #[test]
    fn a_second_call_while_one_runs_is_busy() {
        let state = TeamsState::default();
        let _first = take_busy(&state).unwrap();
        let out = dnd_run(DndMode::On, &allowed_store(), &Tokens::new(vec![ok_token()]), &Net::default(), &state, &Files::default(), 1000, 2000);
        assert_eq!(out, Dnd::Word(BUSY, 0));
    }

    #[test]
    fn the_dnd_flag_follows_consent_and_the_record() {
        assert_eq!(dnd_flag(Consent::NoApp, None, 10), "not-work");
        assert_eq!(dnd_flag(Consent::NotAllowed, Some(99), 10), "not-allowed");
        assert_eq!(dnd_flag(Consent::Refused, None, 10), "not-allowed");
        assert_eq!(dnd_flag(Consent::Allowed, None, 10), "off");
        assert_eq!(dnd_flag(Consent::Allowed, Some(99), 10), "on-wall");
        assert_eq!(dnd_flag(Consent::Allowed, Some(10), 10), "off");
    }

    #[test]
    fn the_dnd_log_holds_only_fixed_words() {
        for out in [Dnd::Off, Dnd::OnWall(123), Dnd::OnElsewhere, Dnd::SetElsewhere, Dnd::Word(FAILED, 403)] {
            let line = dnd_log_line(&out, 1000);
            assert!(line.contains(" teams dnd "), "{line}");
            for bad in ["19:", "@", "Bearer", "token", "ACCESS", "REFRESH", "work", "123", "oid", "Avery"] {
                assert!(!line.contains(bad), "{bad} in {line}");
            }
        }
    }

    // -- what leaks

    #[test]
    fn the_log_and_the_page_words_hold_no_link_thread_or_token() {
        let a = acct();
        let store = allowed_store();
        let net = Net { post_status: 403, ..Default::default() };
        let state = TeamsState::default();
        let out = run(&request(&a, CLASSIC, true, 10), &store, &Tokens::new(vec![ok_token()]), &net, &state, 1000);
        let line = log_line(&out, 10, 1000);
        assert!(line.trim_end().ends_with("teams late cant-post 403"), "{line}");
        let sent = log_line(&Outcome::Sent, 10, 1000);
        assert!(sent.trim_end().ends_with("teams late sent 10"), "{sent}");
        for text in [&line, &sent] {
            for bad in ["19:", "thread", "joinUrl", "teams.microsoft.com", "@", "Bearer", "token", "p=", "ACCESS", "REFRESH"] {
                assert!(!text.contains(bad), "{bad} in {text}");
            }
        }
        assert_eq!(chat_link(THREAD).as_deref(), Some("https://teams.microsoft.com/l/chat/19:meeting_ZmFrZXRocmVhZGlk@thread.v2/conversations"));
        assert_eq!(chat_link("19:meeting_x@thread.skype"), None);
    }
}
