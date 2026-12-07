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
use std::time::Duration;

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

/// The thread id from a lookup answer for the short link `digits`/`p`: exactly one meeting, a thread id that passes the
/// check, and, when the answer names its own join link, one that is the same meeting. `None` is "nothing found"; a
/// meeting that contradicts the link is refused the same way.
pub fn thread_from_lookup(body: &Value, digits: &str, p: &str) -> Option<String> {
    let rows = body.get("value")?.as_array()?;
    let [row] = rows.as_slice() else { return None };
    let thread = row.get("chatInfo")?.get("threadId")?.as_str()?;
    if !is_thread_id(thread) {
        return None;
    }
    if let Some(own) = row.get("joinWebUrl").and_then(Value::as_str) {
        match parse_join(own) {
            Some(JoinRef::Short { digits: d, p: q }) if d != digits || q != p => return None,
            Some(JoinRef::Classic(t)) if t != thread => return None,
            _ => {}
        }
    }
    Some(thread.to_string())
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
    /// The last post per meeting (its join link, held in memory only) in epoch seconds.
    posted: HashMap<String, u64>,
}

#[derive(Default)]
pub struct TeamsState {
    inner: Mutex<Inner>,
    /// One refresh-token request at a time: the refresh token may rotate.
    turn: Mutex<()>,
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

#[derive(Debug, Clone, Copy, PartialEq)]
enum Denied {
    NotAllowed,
    Failed,
}

fn account_app(acct: &Account) -> Option<(&str, &str)> {
    acct.teams_client_id.as_deref().map(|c| (c, acct.teams_tenant.as_str()))
}

/// An access token for one permission set, from memory or from the refresh token.
fn access_token(acct: &Account, scope_name: &'static str, scope: &str, store: &dyn SecretStore, tokens: &dyn TokenClient, state: &TeamsState, now: u64) -> Result<String, Denied> {
    let (client, tenant) = account_app(acct).ok_or(Denied::NotAllowed)?;
    let fresh = |s: &TeamsState| {
        let g = lock(&s.inner);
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
    match tokens.post_within(tenant, &form, TOKEN_LIMIT) {
        TokenReply::Ok { access, expires_in, refresh: new, .. } => {
            if let Some(new) = new.filter(|n| *n != refresh) {
                let _ = store.set(&acct.id, &new);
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

/// Redeem the one-time consent: the refresh token is stored only when the grant really covers sending chat messages.
pub fn complete_allow(acct: &Account, granted: &Granted, store: &dyn SecretStore, tokens: &dyn TokenClient, state: &TeamsState) -> Result<(), &'static str> {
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
        TokenReply::Ok { refresh: Some(refresh), scope, .. } => {
            let covered = scope.as_deref().is_some_and(|s| s.to_ascii_lowercase().contains("chatmessage.send"));
            if !covered {
                return Err("denied");
            }
            if !store.set(&acct.id, &refresh) {
                return Err(FAILED);
            }
            let mut g = lock(&state.inner);
            g.denied.remove(&acct.id);
            g.access.retain(|(id, _), _| id != &acct.id);
            Ok(())
        }
        TokenReply::Ok { refresh: None, .. } | TokenReply::Failed(_) | TokenReply::Transient(_) => Err(FAILED),
        TokenReply::Rejected(_) | TokenReply::Refused(_) => Err("denied"),
    }
}

/// Delete the Teams token and everything held for it (Remove Teams actions, and sign-out of the account).
pub fn forget(id: &str, store: &dyn SecretStore, state: &TeamsState) {
    store.delete(id);
    let mut g = lock(&state.inner);
    g.access.retain(|(a, _), _| a != id);
    g.denied.remove(id);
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
/// the rebuilt link.
fn find_thread(join: &JoinRef, access: &str, net: &dyn TeamsNet) -> Result<String, Outcome> {
    match join {
        JoinRef::Classic(thread) => Ok(thread.clone()),
        JoinRef::Short { digits, p } => {
            let mut last = 404;
            for url in [by_id_url(digits), by_url_url(&canonical_short(digits, p))] {
                let r = net.get(access, &url);
                match r.status {
                    200 => {
                        if let Some(t) = r.body.as_ref().and_then(|b| thread_from_lookup(b, digits, p)) {
                            return Ok(t);
                        }
                        last = 404;
                    }
                    401 | 403 | 404 => last = r.status,
                    s => return Err(Outcome::Word(FAILED, s)),
                }
            }
            Err(Outcome::Word(CANT_POST, last))
        }
    }
}

/// Run one Running late post. `thread_out` gets the thread id once it is known, so "Open chat instead" can use it.
/// Every refusal is decided before the network is touched, and the post itself is sent once and never retried.
pub fn run_late(req: &LateRequest, store: &dyn SecretStore, tokens: &dyn TokenClient, net: &dyn TeamsNet, state: &TeamsState, now: u64, thread_out: &mut Option<String>) -> Outcome {
    let Some(text) = late_text(req.minutes) else { return Outcome::Word(FAILED, 0) };
    let Some(join) = parse_join(req.join) else { return Outcome::Word(NOT_TEAMS, 0) };
    if !req.late_ok {
        return Outcome::Word(NOT_ACCEPTED, 0);
    }
    if !matches!(consent_of(req.account, store, state, now), Consent::Allowed) {
        return Outcome::Word(NOT_ALLOWED, 0);
    }
    let access = match access_token(req.account, "late", LATE_SCOPE, store, tokens, state, now) {
        Ok(a) => a,
        Err(Denied::NotAllowed) => return Outcome::Word(NOT_ALLOWED, 0),
        Err(Denied::Failed) => return Outcome::Word(FAILED, 0),
    };
    let thread = match find_thread(&join, &access, net) {
        Ok(t) => t,
        Err(o) => return o,
    };
    *thread_out = Some(thread.clone());
    // Check and set in one step, right before the post: a second press while the first runs or within a minute is `busy`.
    {
        let mut g = lock(&state.inner);
        g.posted.retain(|_, at| now < *at + REPEAT_SECS);
        if g.posted.contains_key(req.join) {
            return Outcome::Word(BUSY, 0);
        }
        g.posted.insert(req.join.to_string(), now);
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
    }

    impl Tokens {
        fn new(mut replies: Vec<TokenReply>) -> Self {
            replies.reverse();
            Tokens { reply: RefCell::new(replies), asked: RefCell::new(Vec::new()) }
        }
    }

    // The tests are single threaded.
    unsafe impl Sync for Tokens {}

    impl TokenClient for Tokens {
        fn post(&self, tenant: &str, form: &[(&str, &str)]) -> TokenReply {
            let scope = form.iter().find(|(k, _)| *k == "scope").map(|(_, v)| *v).unwrap_or("");
            let client = form.iter().find(|(k, _)| *k == "client_id").map(|(_, v)| *v).unwrap_or("");
            self.asked.borrow_mut().push(format!("{tenant} {client} {scope}"));
            self.reply.borrow_mut().pop().unwrap_or(TokenReply::Failed("token-500".into()))
        }
    }

    fn ok_token() -> TokenReply {
        TokenReply::Ok { access: "ACCESS".into(), expires_in: 3600, refresh: None, scope: None }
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
        run_late(req, store, tokens, net, state, now, &mut None)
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

    #[test]
    fn a_lookup_must_name_one_meeting_that_matches_the_link() {
        let row = |thread: &str, url: Option<&str>| {
            let mut v = serde_json::json!({ "chatInfo": { "threadId": thread } });
            if let Some(u) = url {
                v["joinWebUrl"] = Value::String(u.to_string());
            }
            v
        };
        let one = |r: Value| serde_json::json!({ "value": [r] });
        assert_eq!(thread_from_lookup(&one(row(THREAD, Some(SHORT))), "123456789012", "AbC123xyz").as_deref(), Some(THREAD));
        assert_eq!(thread_from_lookup(&one(row(THREAD, None)), "123456789012", "AbC123xyz").as_deref(), Some(THREAD));
        // A different meeting, a different passcode, a classic link for another thread: refused.
        assert_eq!(thread_from_lookup(&one(row(THREAD, Some("https://teams.microsoft.com/meet/999999999999?p=AbC123xyz"))), "123456789012", "AbC123xyz"), None);
        assert_eq!(thread_from_lookup(&one(row(THREAD, Some("https://teams.microsoft.com/meet/123456789012?p=other"))), "123456789012", "AbC123xyz"), None);
        assert_eq!(thread_from_lookup(&one(row(THREAD, Some("https://teams.microsoft.com/l/meetup-join/19%3ameeting_b3RoZXI%40thread.v2/0"))), "123456789012", "AbC123xyz"), None);
        assert_eq!(thread_from_lookup(&one(row("19:chat_x@thread.v2", None)), "123456789012", "AbC123xyz"), None);
        assert_eq!(thread_from_lookup(&serde_json::json!({ "value": [] }), "123456789012", "AbC123xyz"), None);
        assert_eq!(thread_from_lookup(&serde_json::json!({ "value": [row(THREAD, None), row(THREAD, None)] }), "123456789012", "AbC123xyz"), None);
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
        let out = run_late(&request(&a, CLASSIC, true, 10), &store, &tokens, &net, &state, 1000, &mut thread);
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
        let found = serde_json::json!({ "value": [{ "chatInfo": { "threadId": THREAD } }] });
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
        assert_eq!(out, Outcome::Word(CANT_POST, 404));
        assert!(net.posts.borrow().is_empty());
        // A failed lookup does not use up the minute: the next press may try again.
        let net2 = Net { post_status: 201, get_replies: RefCell::new(vec![(200, Some(serde_json::json!({ "value": [{ "chatInfo": { "threadId": THREAD } }] })))]), ..Default::default() };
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
        assert_eq!(run(&request(&a, CLASSIC, true, 15), &store, &tokens, &net, &state, 1059), Outcome::Word(BUSY, 0));
        assert_eq!(net.posts.borrow().len(), 1);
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
        let store = secrets();
        let partial = Tokens::new(vec![TokenReply::Ok { access: "a".into(), expires_in: 1, refresh: Some("R".into()), scope: Some("OnlineMeetings.Read Presence.ReadWrite".into()) }]);
        assert_eq!(complete_allow(&a, &granted, &store, &partial, &state), Err("denied"));
        assert_eq!(store.get("work"), None);
        let full = Tokens::new(vec![TokenReply::Ok { access: "a".into(), expires_in: 1, refresh: Some("R".into()), scope: Some("ChatMessage.Send OnlineMeetings.Read Presence.ReadWrite".into()) }]);
        assert_eq!(complete_allow(&a, &granted, &store, &full, &state), Ok(()));
        assert_eq!(store.get("work").as_deref(), Some("R"));
        assert!(full.asked.borrow()[0].contains(TEAMS_GUID));
        forget("work", &store, &state);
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
