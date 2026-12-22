//! The silent refresh and the calendar read, behind traits so tests can fake the network.

use super::auth::{TokenClient, TokenReply, SCOPE};
use super::colours::{self, Palette, Pick};
use super::graph::{self, merge, merge_capped, shape_events, Details, Clock, Ctx, Diag, Kind, RealClock, BUDGET, MAX_DAY_EVENTS, READ_TIMEOUT, utc_iso, Candidate, GraphClient, GraphReply};
use super::meetlog::{format_line, format_line_detail};
use super::reason::{is_valid_reason, GRAPH_TIMEOUT, STORE_READ, STORE_WRITE};
use super::store::{Fetch, SecretStore};
use super::Account;
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::time::Duration;

/// Refresh an access token that has less than this left.
pub(super) const SKEW_SECS: u64 = 120;
const WINDOW_SECS: u64 = 24 * 3600;

/// Numbers every payload in the order its state was settled, so the web view can drop an
/// answer that arrives after a newer one.
static SEQ: AtomicU64 = AtomicU64::new(0);

/// Which accounts a read goes to the network for. The others are answered from what is held.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Only<'a> {
    All,
    One(&'a str),
    Nobody,
}

impl Only<'_> {
    fn wants(self, id: &str) -> bool {
        match self {
            Only::All => true,
            Only::One(one) => one == id,
            Only::Nobody => false,
        }
    }
}

pub struct Cached {
    pub access: String,
    pub expires_at: u64,
}

/// Everything held in memory: access tokens, and the join links behind opaque keys.
#[derive(Default)]
pub struct Core {
    pub cache: HashMap<String, Cached>,
    /// Each account's last successful meetings, reused while that account is unavailable.
    pub last: HashMap<String, Vec<Candidate>>,
    /// The same for the day read, used only for accounts a read did not ask.
    pub last_day: HashMap<String, Vec<Candidate>>,
    /// Accounts whose last good next-meetings read did not cover its whole window: a list Graph cut, or an answer with no
    /// list in it. Their meetings show as always; only "nothing in the next 24 hours" may not be read from them.
    pub partial: HashSet<String>,
    /// A rotated refresh token that could not be written to the store yet. It is the one to
    /// use (and retry storing) while it is here; the stored one may already be spent.
    pub pending: HashMap<String, String>,
    /// The last state and reason logged for each account; a line is queued only on a change.
    pub states: HashMap<String, (String, Option<String>)>,
    /// Log lines waiting for the caller to hand them to the log writer.
    pub log_lines: Vec<String>,
    /// Bumped by sign-out and by a new sign-in. A read that started under an older number
    /// writes nothing back.
    pub generations: HashMap<String, u64>,
    /// One turn-taker per account, held across the token request only (never the core lock),
    /// so two reads never both spend the same rotating refresh token.
    pub flights: HashMap<String, Arc<Slot>>,
    /// The clock reads run on; the real one when None. Tests set their own.
    pub clock: Option<Arc<dyn Clock + Send + Sync>>,
    /// Mailboxes that refused the optional EntryID expansion, with the next probe time.
    pub expand_refused: HashMap<String, ExpandRefusal>,
    /// Whether each account's sign-in granted the colours permission, from the scope record.
    /// Absent until looked up; dropped on sign-in and sign-out.
    pub has_colours: HashMap<String, bool>,
    /// Each account's master category colours and when to read them again.
    pub palettes: HashMap<String, Palette>,
    /// The saved-contact lookup's own access token (scope Contacts.Read), per account. Memory
    /// only; dropped at sign-out and at a new sign-in. See `contacts.rs`.
    pub contact_cache: HashMap<String, Cached>,
    /// Accounts whose contact token request was refused, to the epoch second it may be asked
    /// again. A refusal never touches the account's calendar state.
    pub contact_denied: HashMap<String, u64>,
    /// One contact lookup at a time per account (its own turn-taker, apart from `flights`).
    pub contact_flights: HashMap<String, Arc<Slot>>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ExpandRefusal {
    signature: String,
    retry_at: u64,
    logged: bool,
}

const EXPAND_PROBE_SECS: u64 = 6 * 60 * 60;

fn account_signature(acct: &Account) -> String {
    format!("{}|{}", acct.client_id, acct.tenant)
}

fn should_expand(core: &mut Core, acct: &Account, now: u64) -> bool {
    let signature = account_signature(acct);
    if core.expand_refused.get(&acct.id).is_some_and(|state| state.signature != signature) {
        core.expand_refused.remove(&acct.id);
    }
    core.expand_refused.get(&acct.id).is_none_or(|state| now >= state.retry_at)
}

fn remember_expand_refusal(core: &mut Core, acct: &Account, now: u64) {
    let signature = account_signature(acct);
    let was_logged = core.expand_refused.get(&acct.id).is_some_and(|state| state.signature == signature && state.logged);
    core.expand_refused.insert(acct.id.clone(), ExpandRefusal { signature, retry_at: now + EXPAND_PROBE_SECS, logged: true });
    if !was_logged && core.log_lines.len() < 64 {
        core.log_lines.push(format!("{} the item id for desktop Outlook is not offered by this mailbox", utc_iso(now)));
    }
}

fn remember_expand_success(core: &mut Core, acct: &Account) {
    core.expand_refused.remove(&acct.id);
}

/// One read at a time per account. A read takes the slot for its whole run (token request,
/// Graph attempts, forced refresh); another read for the same account waits for it, or gives
/// up at its own deadline, so reads never pile up into more work.
#[derive(Default)]
pub struct Slot {
    busy: Mutex<bool>,
    freed: Condvar,
}

pub struct SlotGuard(Arc<Slot>);

impl Drop for SlotGuard {
    fn drop(&mut self) {
        *self.0.busy.lock().unwrap_or_else(|e| e.into_inner()) = false;
        self.0.freed.notify_all();
    }
}

impl Slot {
    /// Take the slot, or None when the read's deadline arrives first. Takes the Arc so the
    /// guard is the holder's one reference.
    pub fn acquire(slot: Arc<Slot>, ctx: &Ctx) -> Option<SlotGuard> {
        {
            let mut busy = slot.busy.lock().unwrap_or_else(|e| e.into_inner());
            loop {
                if !*busy {
                    *busy = true;
                    break;
                }
                let left = ctx.remaining();
                if left.is_zero() {
                    return None;
                }
                // Wake now and then to look at the read's clock again.
                busy = slot.freed.wait_timeout(busy, left.min(Duration::from_millis(20))).unwrap_or_else(|e| e.into_inner()).0;
            }
        }
        Some(SlotGuard(slot))
    }
}

pub(super) fn clock_of(core: &Mutex<Core>) -> Arc<dyn Clock + Send + Sync> {
    lock(core).clock.clone().unwrap_or_else(|| Arc::new(RealClock))
}

fn log_account_key(id: &str, position: usize) -> String {
    if (1..=16).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-') { id.into() } else { format!("account-{}", position.max(1)) }
}

/// Queue a state change or a detailed failure, using the account's explicit position.
fn record_detail_at(core: &mut Core, id: &str, position: usize, state: &str, reason: Option<&str>, now: u64, detail: Option<&Diag>) {
    let reason = reason.filter(|r| is_valid_reason(r)).map(str::to_string);
    let new = (state.to_string(), reason);
    let old = core.states.get(id).map(|(s, _)| s.as_str()).unwrap_or("start").to_string();
    if core.states.get(id) == Some(&new) && detail.is_none() {
        return;
    }
    // The queue is drained after every read; the cap only guards a caller that never drains.
    if core.log_lines.len() < 64 {
        let line = match detail {
            Some(d) => format_line_detail(&utc_iso(now), &log_account_key(id,position), &old, state, new.1.as_deref(), &d.log_fields()),
            None => format_line(&utc_iso(now), &log_account_key(id,position), &old, state, new.1.as_deref()),
        };
        core.log_lines.push(line);
    }
    core.states.insert(id.to_string(), new);
}

/// Join links behind opaque keys. Its own lock, never held across network I/O, so Join
/// answers at once even while a read is waiting on Graph. Lock order, where both are needed:
/// the core lock first, then this one. Nothing takes this one and then the core lock.
#[derive(Default)]
pub struct Links {
    pub generation: u64,
    /// Key to (account id, join URL). The account id lets sign-out drop that account's links.
    pub map: HashMap<String, (String, String)>,
    /// The day view's keys (they start with `d`), swapped separately so a day read never
    /// breaks a Join key from the next-meetings read, and the other way round.
    pub day_map: HashMap<String, (String, String)>,
    /// The day view's Outlook event links, under the same day keys as `day_map`: key to
    /// (account id, web link). Swapped together with `day_map`, never read by `lookup_link`.
    pub web_map: HashMap<String, OpenTarget>,
    /// Whether classic Outlook can currently be used for entries without a web link.
    pub desktop_usable: bool,
    /// The next-meetings read's join keys again, to (account id, iCalUId), for the brief. The
    /// iCalUId never leaves Rust. Swapped with `map` on each next read.
    pub ical_map: HashMap<String, (String, String)>,
    /// The day view's iCalUIds under the same day keys as `day_map`: key to (account id, iCalUId),
    /// for the brief of a meeting picked from today's list. Swapped with `day_map`; never sent to the page.
    pub day_ical_map: HashMap<String, (String, String)>,
    /// The next-meetings read's join keys again, to (account id, dial-in number and conference ID), for Copy join
    /// info. Swapped with `map` on each next read; never logged or sent to the page.
    pub dial_map: HashMap<String, (String, super::invite::Dial)>,
    /// The invite of the call in progress (key, account id, join link, dial-in details), kept across next-meetings reads so the
    /// Chat panel key still works when an overrunning meeting drops out of the calendar window. Set by `hold_invite` while the
    /// key is still live, cleared when the call ends (`hold_invite(None)`) and at sign-out. Never logged or sent to the page.
    pub held_invite: Option<HeldInvite>,
    /// Person keys (`p<read>-<n>`) to (account id, address), swapped on each next read. The
    /// address reaches the page only through `wall2_meet_person_address`; see `people.rs`.
    pub person_map: HashMap<String, (String, String)>,
    /// Person key to (account id, the saved-contact answer), filled by `wall2_meet_person_contact`
    /// and swapped with `person_map`: cleared on each next read and at sign-out.
    pub contact_map: HashMap<String, (String, ContactAnswer)>,
    /// Running late: meeting key to what the post needs (account, join link, organised or accepted). Swapped on each next read.
    pub late_map: HashMap<String, LateTarget>,
    /// A meeting's Teams chat thread id by its identity (account id, join link; see `late_identity`), filled when a Running
    /// late post found it. Kept across reads while the meeting is still in the window, since every read renews the action
    /// key. Never reaches the page.
    pub thread_map: HashMap<(String, String), String>,
    /// Do Not Disturb: meeting key to (account id, the meeting's scheduled end in epoch seconds). Swapped on each next read.
    pub dnd_map: HashMap<String, (String, u64)>,
    /// The next day read's links, under its own keys (they start with `a`). Swapped only by a whole next day read, so it never
    /// breaks a key of the next-meetings read or the day read, and neither of those breaks one of these.
    pub ahead: AheadLinks,
}

/// What stands behind the next day read's keys. Each value starts with the account id, so sign-out can drop that account's.
#[derive(Default)]
pub struct AheadLinks {
    pub join: HashMap<String, (String, String)>,
    pub ical: HashMap<String, (String, String)>,
    pub web: HashMap<String, OpenTarget>,
}

/// What a Running late post needs for one meeting. Stays in Rust; the join link is never logged.
#[derive(Clone, PartialEq)]
pub struct LateTarget {
    pub account_id: String,
    pub join: String,
    pub late_ok: bool,
}

impl std::fmt::Debug for LateTarget {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("LateTarget").field("account_id", &self.account_id).field("late_ok", &self.late_ok).finish()
    }
}

pub fn lookup_late(links: &Mutex<Links>, key: &str) -> Option<LateTarget> {
    links.lock().unwrap_or_else(|e| e.into_inner()).late_map.get(key).cloned()
}

pub fn lookup_dnd(links: &Mutex<Links>, key: &str) -> Option<(String, u64)> {
    links.lock().unwrap_or_else(|e| e.into_inner()).dnd_map.get(key).cloned()
}

/// A meeting's identity for its Teams chat: the account and the join link, the same on every read (the action key is not).
fn late_identity(t: &LateTarget) -> (String, String) {
    (t.account_id.clone(), t.join.clone())
}

/// The thread of the meeting behind a live key: the key resolves to the meeting's identity, then to its thread.
pub fn lookup_thread(links: &Mutex<Links>, key: &str) -> Option<String> {
    let g = links.lock().unwrap_or_else(|e| e.into_inner());
    let target = g.late_map.get(key)?;
    g.thread_map.get(&late_identity(target)).cloned()
}

/// Hold a meeting's thread id under its identity, captured when the post started, so a key renewed while the post ran still
/// stores it. Only while that meeting is still in the window.
pub fn store_thread(links: &Mutex<Links>, target: &LateTarget, thread: String) {
    let mut g = links.lock().unwrap_or_else(|e| e.into_inner());
    let id = late_identity(target);
    if g.late_map.values().any(|t| late_identity(t) == id) {
        g.thread_map.insert(id, thread);
    }
}

/// The invite of the call in progress, see `Links::held_invite`.
#[derive(Clone)]
pub struct HeldInvite {
    pub key: String,
    pub account_id: String,
    pub url: String,
    pub dial: Option<super::invite::Dial>,
}

impl std::fmt::Debug for HeldInvite {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("HeldInvite(<redacted>)")
    }
}

/// What the contact lookup found for one person, kept for the life of one next-meetings read.
/// `entry` is classic Outlook's EntryID as uppercase hex and never leaves Rust.
#[derive(Clone, PartialEq)]
pub struct ContactAnswer {
    pub available: bool,
    pub entry: Option<String>,
}

impl std::fmt::Debug for ContactAnswer {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ContactAnswer").field("available", &self.available).field("entry", &self.entry.as_ref().map(|_| "<redacted>")).finish()
    }
}

#[derive(Clone, PartialEq)]
pub struct OpenTarget {
    pub account_id: String,
    pub web: Option<String>,
    pub entry: Option<String>,
}

impl std::fmt::Debug for OpenTarget {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("OpenTarget")
            .field("account_id", &self.account_id)
            .field("web", &self.web)
            .field("entry", &self.entry.as_ref().map(|_| "<redacted>"))
            .finish()
    }
}

pub fn lookup_link(links: &Mutex<Links>, key: &str) -> Option<String> {
    let guard = links.lock().unwrap_or_else(|e| e.into_inner());
    guard.map.get(key).or_else(|| guard.day_map.get(key)).or_else(|| guard.ahead.join.get(key)).map(|(_, url)| url.clone())
}

/// The join link and dial-in details behind a next-meetings key (Copy join info, Open chat, Open in Teams).
/// None for a key from an older read or a meeting with no join link. Day and next-day keys have no dial-in details.
pub fn lookup_invite(links: &Mutex<Links>, key: &str) -> Option<(String, Option<super::invite::Dial>)> {
    let guard = links.lock().unwrap_or_else(|e| e.into_inner());
    if let Some((_, url)) = guard.map.get(key) {
        return Some((url.clone(), guard.dial_map.get(key).map(|(_, d)| d.clone())));
    }
    if let Some((_, url)) = guard.ahead.join.get(key) {
        return Some((url.clone(), None));
    }
    // The meeting dropped out of the calendar window during a call: the held invite answers for its own key only.
    guard.held_invite.as_ref().filter(|h| h.key == key).map(|h| (h.url.clone(), h.dial.clone()))
}

/// Keep the invite behind `key` for the call in progress (`Some`), or let it go (`None`, at the end of the call). A key that is
/// neither live nor already the held one holds nothing and changes nothing. True when something is held after the call.
pub fn hold_invite(links: &Mutex<Links>, key: Option<&str>) -> bool {
    let mut guard = links.lock().unwrap_or_else(|e| e.into_inner());
    let Some(key) = key else {
        guard.held_invite = None;
        return false;
    };
    if guard.held_invite.as_ref().is_some_and(|h| h.key == key) {
        return true;
    }
    let Some((account_id, url)) = guard.map.get(key).cloned() else { return false };
    let dial = guard.dial_map.get(key).map(|(_, d)| d.clone());
    guard.held_invite = Some(HeldInvite { key: key.to_string(), account_id, url, dial });
    true
}

/// The iCalUId behind a next-meetings or day key (the brief's lookup). None for a key from an
/// older read or a meeting with no iCalUId.
pub fn lookup_ical(links: &Mutex<Links>, key: &str) -> Option<String> {
    let guard = links.lock().unwrap_or_else(|e| e.into_inner());
    guard.ical_map.get(key).or_else(|| guard.day_ical_map.get(key)).or_else(|| guard.ahead.ical.get(key)).map(|(_, ical)| ical.clone())
}

/// The address behind a person key. None for a key from an older read.
pub fn lookup_person(links: &Mutex<Links>, key: &str) -> Option<String> {
    let guard = links.lock().unwrap_or_else(|e| e.into_inner());
    guard.person_map.get(key).map(|(_, address)| address.clone())
}

/// The account and address behind a person key. None for a key from an older read.
pub fn lookup_person_entry(links: &Mutex<Links>, key: &str) -> Option<(String, String)> {
    let guard = links.lock().unwrap_or_else(|e| e.into_inner());
    guard.person_map.get(key).cloned()
}

/// The held contact answer for a person key, if any.
pub fn lookup_contact_answer(links: &Mutex<Links>, key: &str) -> Option<ContactAnswer> {
    let guard = links.lock().unwrap_or_else(|e| e.into_inner());
    guard.contact_map.get(key).map(|(_, answer)| answer.clone())
}

/// Hold a contact answer, only while the person key is still live (a key from an older read
/// must not leave a stray entry in the new read's map). True when it was held; false when the key
/// is gone, so the caller must not report the answer to the page.
pub fn store_contact_answer(links: &Mutex<Links>, key: &str, answer: ContactAnswer) -> bool {
    let mut guard = links.lock().unwrap_or_else(|e| e.into_inner());
    let Some((account, _)) = guard.person_map.get(key) else { return false };
    let account = account.clone();
    guard.contact_map.insert(key.to_string(), (account, answer));
    true
}

/// The Outlook web link behind a day key. Reads only `web_map`, so a join key never opens here.
#[cfg(test)]
pub fn lookup_web_link(links: &Mutex<Links>, key: &str) -> Option<String> {
    let guard = links.lock().unwrap_or_else(|e| e.into_inner());
    guard.web_map.get(key).and_then(|target| target.web.clone())
}

pub fn lookup_open_target(links: &Mutex<Links>, key: &str) -> Option<OpenTarget> {
    let guard = links.lock().unwrap_or_else(|e| e.into_inner());
    guard.web_map.get(key).or_else(|| guard.ahead.web.get(key)).cloned()
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum AccountState {
    Ok,
    SignedOut,
    NeedsSignIn,
    Unavailable,
    /// Not asked yet in this run.
    Checking,
}

impl AccountState {
    fn as_str(self) -> &'static str {
        match self {
            AccountState::Ok => "ok",
            AccountState::SignedOut => "signed-out",
            AccountState::NeedsSignIn => "needs-sign-in",
            AccountState::Unavailable => "unavailable",
            AccountState::Checking => "checking",
        }
    }
}

#[derive(Debug, Serialize)]
pub struct AccountOut {
    pub id: String,
    pub label: String,
    pub state: &'static str,
    /// Why the account is not connected: a fixed-shape code, never free text.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    /// True when this account's sign-in granted the permission to read Outlook category colours.
    pub colours: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MeetingOut {
    pub key: String,
    pub account_id: String,
    pub title: String,
    pub start: String,
    pub end: String,
    pub can_join: bool,
    /// Names and cleaned invite text, from the next read only. Never an address, link or id.
    pub details: Option<Details>,
    /// What the Teams actions can do for this meeting.
    pub teams: TeamsOut,
    /// The series tag of a recurring meeting (`graph::series_tag`), never Graph's id.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub series: Option<String>,
}

/// `late` is `ok`, `not-teams`, `not-work`, `not-accepted` or `not-allowed`; see `teams::final_flag`.
#[derive(Debug, Serialize)]
pub struct TeamsOut {
    pub late: &'static str,
    /// Do Not Disturb: `off`, `on-wall`, `on-elsewhere`, `not-work`, `not-allowed`; see `teams::dnd_flag`.
    pub dnd: &'static str,
    /// When the wall's Do Not Disturb ends (UTC), only with `on-wall`.
    #[serde(rename = "dndUntil", skip_serializing_if = "Option::is_none")]
    pub dnd_until: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct MeetPayload {
    pub accounts: Vec<AccountOut>,
    pub meetings: Vec<MeetingOut>,
    /// True when some meetings come from an earlier read because an account was unavailable.
    pub stale: bool,
    /// True when every account answered for its whole window and no meeting was left out, so no meetings here means none in
    /// the calendars. The next day read may start only after such an answer.
    pub whole: bool,
    /// Settle order: a payload with a higher number is newer.
    pub seq: u64,
}

/// Why a state is not `Ok`: the state and a reason code when there is one.
type Fail = (AccountState, Option<String>);

/// Why `obtain` gave no token: a real failure, or the account changed under the read.
enum Stop {
    Fail(Fail),
    /// Sign-out or a new sign-in happened since the read started: change nothing.
    Stale,
}

/// What one account's read came to.
struct Read {
    state: AccountState,
    meetings: Option<Vec<Candidate>>,
    reason: Option<String>,
    /// The account's generation when the read started. The result is applied only if it is
    /// still the current one.
    generation: u64,
    /// The account changed under the read; nothing from it may be written back.
    discarded: bool,
    /// Why Graph failed, for the log.
    diag: Option<Diag>,
    /// The read was not asked to go to the network for this account.
    skipped: bool,
    /// Graph cut a long list: how far it reached (see `graph::cut_at`).
    cut: Option<String>,
}

pub(super) fn lock(core: &Mutex<Core>) -> MutexGuard<'_, Core> {
    core.lock().unwrap_or_else(|e| e.into_inner())
}

pub(super) fn generation_of(core: &Core, id: &str) -> u64 {
    core.generations.get(id).copied().unwrap_or(0)
}

/// What one short look at the account's state decided.
enum Step {
    Have(String),
    /// The stored refresh token and the scope to refresh with.
    Refresh(String, &'static str),
}

/// The id the scope record is kept under in the credential store. A real account id is
/// lowercase letters and digits only, so this can never be another account's id.
fn scope_record_id(id: &str) -> String {
    format!("{id}.scope")
}

/// The scope recorded at the account's last sign-in; None when there is no record or it
/// cannot be read (the old scope is then used, which is always safe).
fn recorded_scope_of(store: &dyn SecretStore, id: &str) -> Option<String> {
    match store.fetch(&scope_record_id(id)) {
        Fetch::Found(v) => Some(v),
        _ => None,
    }
}

/// Whether the account was granted the colours permission, remembered per run. None when the
/// answer is not known and the record cannot be read right now (it is asked again next time).
fn colours_known(store: &dyn SecretStore, core: &mut Core, id: &str) -> Option<bool> {
    if let Some(known) = core.has_colours.get(id) {
        return Some(*known);
    }
    match store.fetch(&scope_record_id(id)) {
        Fetch::Found(v) => {
            let yes = colours::grants_colours(&v);
            core.has_colours.insert(id.to_string(), yes);
            Some(yes)
        }
        Fetch::Missing => {
            core.has_colours.insert(id.to_string(), false);
            Some(false)
        }
        Fetch::Failed => None,
    }
}

/// `colours_known` for reading the palette: an unknown answer reads nothing this time.
fn account_has_colours(store: &dyn SecretStore, core: &mut Core, id: &str) -> bool {
    colours_known(store, core, id).unwrap_or(false)
}

/// One short critical section: retry a pending rotated token, read the stored token, and use
/// the cache when it is good. `rejected` is an access token Graph just refused; a cached one
/// that differs from it (another read already refreshed) is fine to use. The local credential
/// store is touched here on purpose: its writes and sign-out's delete must be ordered with the
/// generation check. Nothing here waits on the network.
fn check(
    acct: &Account,
    store: &dyn SecretStore,
    core: &mut Core,
    now: u64,
    generation: u64,
    rejected: Option<&str>,
) -> Result<Step, Stop> {
    if generation_of(core, &acct.id) != generation {
        return Err(Stop::Stale);
    }
    if let Some(p) = core.pending.get(&acct.id).cloned() {
        // An earlier rotated token never reached the store: try again before anything else.
        if !store.set(&acct.id, &p) {
            return Err(Stop::Fail((AccountState::Unavailable, Some(STORE_WRITE.to_string()))));
        }
        core.pending.remove(&acct.id);
    }
    let refresh = match store.fetch(&acct.id) {
        Fetch::Found(v) => v,
        Fetch::Missing => {
            core.cache.remove(&acct.id);
            return Err(Stop::Fail((AccountState::SignedOut, None)));
        }
        // The store could not be read: not signed out. Nothing is deleted or overwritten.
        Fetch::Failed => return Err(Stop::Fail((AccountState::Unavailable, Some(STORE_READ.to_string())))),
    };
    if let Some(c) = core.cache.get(&acct.id) {
        if c.expires_at > now + SKEW_SECS && rejected != Some(c.access.as_str()) {
            return Ok(Step::Have(c.access.clone()));
        }
    }
    core.cache.remove(&acct.id);
    let scope = colours::refresh_scope(recorded_scope_of(store, &acct.id).as_deref());
    Ok(Step::Refresh(refresh, scope))
}

/// A fresh access token for the account, from the cache or a refresh. The core lock is held
/// only in short steps; the token request runs with it released, with what remains of the
/// read's deadline as its timeout. The caller holds the account's slot, so no other read
/// spends the same rotating refresh token meanwhile.
fn obtain(
    acct: &Account,
    store: &dyn SecretStore,
    tokens: &dyn TokenClient,
    core: &Mutex<Core>,
    now: u64,
    ctx: &Ctx,
    generation: u64,
    rejected: Option<&str>,
    failure: &mut Option<Diag>,
) -> Result<String, Stop> {
    let (refresh, scope) = match check(acct, store, &mut lock(core), now + ctx.elapsed_ms() / 1000, generation, rejected)? {
        Step::Have(a) => return Ok(a),
        Step::Refresh(r, scope) => (r, scope),
    };
    let left = ctx.remaining();
    if left.is_zero() {
        // No token request starts after the deadline.
        return Err(Stop::Fail((AccountState::Unavailable, Some(GRAPH_TIMEOUT.to_string()))));
    }
    let post = |scope: &str, limit: Duration| {
        let form = [
            ("client_id", acct.client_id.as_str()),
            ("grant_type", "refresh_token"),
            ("refresh_token", refresh.as_str()),
            ("scope", scope),
        ];
        tokens.post_diag(&acct.tenant, &form, limit, ctx)
    };
    let (mut reply, mut net) = post(scope, left.min(READ_TIMEOUT));
    // A colours-scope refresh that is rejected or refused may only mean the permission was
    // withdrawn after sign-in: ask once more for the calendar alone before treating it as a
    // sign-out. A calendar-only refresh is never repeated.
    let mut dropped = false;
    if matches!(reply, TokenReply::Rejected(_) | TokenReply::Refused(_)) && colours::retry_calendar_only(scope) {
        let left = ctx.remaining();
        if !left.is_zero() {
            (reply, net) = post(SCOPE, left.min(READ_TIMEOUT));
            dropped = true;
        }
    }
    *failure = net;
    // Apply the reply in one short step, and only if the account is unchanged. The credential
    // store calls below run under the core lock on purpose: they are local and brief, and
    // doing them here keeps them ordered with sign-out's delete and generation bump.
    let now = now + ctx.elapsed_ms() / 1000;
    let mut core = lock(core);
    if generation_of(&core, &acct.id) != generation {
        return Err(Stop::Stale);
    }
    match reply {
        TokenReply::Ok { access, expires_in, refresh: rotated, scope: granted } => {
            core.cache.insert(acct.id.clone(), Cached { access: access.clone(), expires_at: now + expires_in });
            // The reply says the colours permission is gone (an admin withdrew it), or only the
            // calendar-only retry worked: record the
            // calendar scope so the next refresh stops asking for it. A failed write only means
            // the next reply says it again.
            if scope == colours::SCOPE_COLOURS && (dropped || granted.as_deref().is_some_and(|g| !colours::grants_colours(g))) {
                store.set(&scope_record_id(&acct.id), SCOPE);
                core.has_colours.insert(acct.id.clone(), false);
                core.palettes.remove(&acct.id);
            }
            if let Some(new) = rotated {
                if new != refresh && !store.set(&acct.id, &new) {
                    // The store kept the old value. Hold the new token in memory, retry next
                    // time, and report unavailable instead of connected-then-signed-out.
                    core.pending.insert(acct.id.clone(), new);
                    return Err(Stop::Fail((AccountState::Unavailable, Some(STORE_WRITE.to_string()))));
                }
            }
            Ok(access)
        }
        TokenReply::Rejected(why) => {
            store.delete(&acct.id);
            core.pending.remove(&acct.id);
            Err(Stop::Fail((AccountState::NeedsSignIn, Some(why))))
        }
        // Not a dead grant but nothing a retry fixes: offer Sign in, keep the stored token.
        TokenReply::Refused(why) => Err(Stop::Fail((AccountState::NeedsSignIn, Some(why)))),
        TokenReply::Transient(why) | TokenReply::Failed(why) => Err(Stop::Fail((AccountState::Unavailable, Some(why)))),
    }
}

fn read_account(
    acct: &Account,
    store: &dyn SecretStore,
    tokens: &dyn TokenClient,
    graph: &dyn GraphClient,
    core: &Mutex<Core>,
    now: u64,
) -> Read {
    read_window(acct, store, tokens, graph, core, now, now, now + WINDOW_SECS, Kind::Next)
}

/// One account's events between two instants (epoch seconds). The core lock is never held
/// while waiting on the token endpoint or Graph.
#[allow(clippy::too_many_arguments)]
fn read_window(
    acct: &Account,
    store: &dyn SecretStore,
    tokens: &dyn TokenClient,
    graph: &dyn GraphClient,
    core: &Mutex<Core>,
    now: u64,
    from: u64,
    to: u64,
    kind: Kind,
) -> Read {
    let (start, end) = (utc_iso(from), utc_iso(to));
    let ctx = Ctx::new(kind, clock_of(core), BUDGET);
    let generation = generation_of(&lock(core), &acct.id);
    let done = |state, meetings, reason| Read { state, meetings, reason, generation, discarded: false, diag: None, skipped: false, cut: None };
    let stopped = |stop: Stop| match stop {
        Stop::Fail((state, reason)) => done(state, None, reason),
        Stop::Stale => Read { state: AccountState::Unavailable, meetings: None, reason: None, generation, discarded: true, diag: None, skipped: false, cut: None },
    };
    let slot = lock(core).flights.entry(acct.id.clone()).or_default().clone();
    let Some(_turn) = Slot::acquire(slot, &ctx) else {
        // The deadline came while another read of this account was still running.
        // Losing the turn at the deadline is not a failure of the account: answer from what is
        // held and record nothing, so a healthy account is not marked unavailable.
        return skipped_read(core, &acct.id);
    };
    let mut token_failure: Option<Diag> = None;
    let mut access = match obtain(acct, store, tokens, core, now, &ctx, generation, None, &mut token_failure) {
        Ok(a) => a,
        Err(stop) => {
            let mut r = stopped(stop);
            r.diag = token_failure;
            return r;
        }
    };
    let mut expanded = should_expand(&mut lock(core), acct, now);
    let mut fell_back = !expanded;
    let mut refusal_pending = false;
    let mut refreshed = false;
    let (reply, diag) = loop {
        let (reply, diag) = if expanded {
            graph.calendar_view_diag(&access, &start, &end, &ctx)
        } else {
            graph.calendar_view_without_expand_diag(&access, &start, &end, &ctx)
        };
        if matches!(reply, GraphReply::Unauthorized) && !refreshed {
            access = match obtain(acct, store, tokens, core, now, &ctx, generation, Some(access.as_str()), &mut token_failure) {
                Ok(a) => a,
                Err(stop) => {
                    let mut r = stopped(stop);
                    r.diag = token_failure;
                    return r;
                }
            };
            refreshed = true;
            continue;
        }
        // The wider next read (people, invite text) refused: the same read once more with the plain fields.
        if ctx.wide() && matches!(reply, GraphReply::Failed(_)) && diag.as_ref().is_some_and(|d| d.status == 403) {
            ctx.fall_back_to_plain();
            continue;
        }
        if expanded && !fell_back && diag.as_ref().is_some_and(|d| matches!(d.status, 400 | 501)) {
            refusal_pending = true;
            expanded = false;
            fell_back = true;
            continue;
        }
        if expanded && matches!(reply, GraphReply::Ok(_)) {
            remember_expand_success(&mut lock(core), acct);
        }
        break (reply, diag);
    };
    if refusal_pending && matches!(&reply, GraphReply::Ok(_)) {
        remember_expand_refusal(&mut lock(core), acct, now);
    }
    let mut cut = None;
    let mut read = match reply {
        GraphReply::Ok(body) => {
            cut = graph::cut_at(&body);
            let mut events = shape_events(&body, &acct.id);
            if let Some(palette) = category_palette(acct, store, graph, core, &ctx, &access, now, generation) {
                for event in &mut events {
                    event.category = colours::pick(&event.categories, &palette);
                }
            }
            done(AccountState::Ok, Some(events), None)
        }
        GraphReply::Unauthorized => done(AccountState::Unavailable, None, Some("graph-401".to_string())),
        GraphReply::Transient(why) | GraphReply::Failed(why) => done(AccountState::Unavailable, None, Some(why)),
    };
    read.diag = diag;
    read.cut = cut;
    read
}

/// The account's calendar colour and, when the account was granted the permission, its category
/// colours, read again when due. None only when the account changed under the read. The calendar
/// colour is read for every signed-in account (the calendar permission covers it); the category
/// list only when granted. A failed read keeps what is held and waits `RETRY_SECS` before the
/// next try; it never fails the calendar read, and nothing about the colours is logged.
#[allow(clippy::too_many_arguments)]
fn category_palette(
    acct: &Account,
    store: &dyn SecretStore,
    graph: &dyn GraphClient,
    core: &Mutex<Core>,
    ctx: &Ctx,
    access: &str,
    now: u64,
    generation: u64,
) -> Option<Palette> {
    let now = now + ctx.elapsed_ms() / 1000;
    let (held, granted) = {
        let mut c = lock(core);
        if generation_of(&c, &acct.id) != generation {
            return None;
        }
        let granted = account_has_colours(store, &mut c, &acct.id);
        let held = c.palettes.get(&acct.id).cloned();
        if let Some(p) = &held {
            if now < p.next_try {
                return held;
            }
        }
        (held, granted)
    };
    let mut withdrawn = false;
    let mut parsed = None;
    if granted {
        let (reply, diag) = graph.master_categories(access, ctx);
        // The permission is gone (an admin withdrew it): the category list is cleared, Tools says
        // so and those reads stop until the next sign-in. The calendar colour carries on.
        withdrawn = colours::read_says_withdrawn(matches!(reply, GraphReply::Unauthorized), diag.as_ref().map(|d| d.status));
        if !withdrawn {
            parsed = match reply {
                GraphReply::Ok(body) => colours::parse_master(&body),
                _ => None,
            };
        }
    }
    // The calendar's own colour, on the same cadence. Some(x) is a good read (x may be none for a
    // colour the wall cannot match); None is a failed one, which keeps the colour held.
    let held_calendar = held.as_ref().and_then(|p| p.calendar);
    let calendar = match graph.calendar_colour(access, ctx).0 {
        GraphReply::Ok(body) => Some(colours::calendar_token(&body)),
        _ => None,
    };
    let mut c = lock(core);
    if generation_of(&c, &acct.id) != generation {
        return None;
    }
    if withdrawn {
        // A failed write only means the next refresh reply says it again.
        store.set(&scope_record_id(&acct.id), SCOPE);
        c.has_colours.insert(acct.id.clone(), false);
    }
    let read_ok = if granted && !withdrawn { parsed.is_some() } else { calendar.is_some() };
    let entries = if withdrawn { Vec::new() } else { parsed.or_else(|| held.map(|p| p.entries)).unwrap_or_default() };
    let fresh = Palette {
        entries,
        calendar: calendar.unwrap_or(held_calendar),
        next_try: now + if read_ok { colours::REFRESH_SECS } else { colours::RETRY_SECS },
    };
    c.palettes.insert(acct.id.clone(), fresh.clone());
    Some(fresh)
}

/// A read that made no network call for the account.
fn skipped_read(core: &Mutex<Core>, id: &str) -> Read {
    let generation = generation_of(&lock(core), id);
    Read { state: AccountState::Checking, meetings: None, reason: None, generation, discarded: false, diag: None, skipped: true, cut: None }
}

/// The final step of a read, with the core lock held by the caller: re-check every account's
/// generation, then apply or drop each result. An account that changed under the read
/// contributes nothing from the read; its state is re-read once from the store only (no
/// network): signed-out when no token is stored, otherwise ok with the last good list (if
/// any) and the stale flag. `keep_last` is true for the next read, which keeps a last-good
/// list per account; the day read does not.
fn settle(
    accounts: &[Account],
    reads: Vec<Read>,
    store: &dyn SecretStore,
    core: &mut Core,
    now: u64,
    keep_last: bool,
) -> (Vec<AccountOut>, Vec<Vec<Candidate>>, bool) {
    let mut statuses = Vec::new();
    let mut lists = Vec::new();
    let mut stale = false;
    for (acct, read) in accounts.iter().zip(reads) {
        // A record that cannot be read now keeps the last known answer; with none, the Tools
        // line stays quiet instead of claiming the colours are off.
        let colours_granted = colours_known(store, core, &acct.id).unwrap_or(true);
        let out = |state: AccountState, reason| AccountOut { id: acct.id.clone(), label: acct.label.clone(), state: state.as_str(), reason, colours: colours_granted };
        if read.discarded || generation_of(core, &acct.id) != read.generation {
            // The credential store read here is local and deliberate, like the other store
            // calls under this lock.
            match store.fetch(&acct.id) {
                Fetch::Missing => {
                    statuses.push(out(AccountState::SignedOut, None));
                    lists.push(Vec::new());
                }
                // The store could not be read: not connected, and not signed out either.
                Fetch::Failed => {
                    statuses.push(out(AccountState::Unavailable, Some(STORE_READ.to_string())));
                    lists.push(Vec::new());
                }
                Fetch::Found(_) => {
                    let held = if keep_last { core.last.get(&acct.id).cloned() } else { None };
                    stale |= keep_last;
                    statuses.push(out(AccountState::Ok, None));
                    lists.push(held.unwrap_or_default());
                }
            }
            continue;
        }
        if read.skipped {
            // Answered from what is held: the last state seen and the last good list.
            let (state, reason) = match core.states.get(&acct.id) {
                Some((s, r)) => (
                    match s.as_str() {
                        "ok" => AccountState::Ok,
                        "signed-out" => AccountState::SignedOut,
                        "needs-sign-in" => AccountState::NeedsSignIn,
                        "unavailable" => AccountState::Unavailable,
                        _ => AccountState::Checking,
                    },
                    r.clone(),
                ),
                None => (AccountState::Checking, None),
            };
            let held = if keep_last { core.last.get(&acct.id) } else { core.last_day.get(&acct.id) };
            let list = if state == AccountState::SignedOut { Vec::new() } else { held.cloned().unwrap_or_default() };
            stale |= keep_last && state == AccountState::Unavailable && !list.is_empty();
            statuses.push(AccountOut { id: acct.id.clone(), label: acct.label.clone(), state: state.as_str(), reason, colours: colours_granted });
            lists.push(list);
            continue;
        }
        let Read { state, meetings: fresh, reason, diag, cut, .. } = read;
        if keep_last {
            if fresh.is_some() && cut.is_some() {
                core.partial.insert(acct.id.clone());
            } else if fresh.is_some() {
                core.partial.remove(&acct.id);
            }
        }
        record_detail_at(core, &acct.id, acct.position, state.as_str(), reason.as_deref(), now, diag.as_ref());
        let list = match fresh {
            Some(l) => {
                if keep_last {
                    core.last.insert(acct.id.clone(), l.clone());
                } else {
                    core.last_day.insert(acct.id.clone(), l.clone());
                }
                l
            }
            // Unavailable: keep showing what the last good read held, and say so.
            None if keep_last && state == AccountState::Unavailable => match core.last.get(&acct.id) {
                Some(l) => {
                    stale = true;
                    l.clone()
                }
                None => Vec::new(),
            },
            None => {
                if keep_last {
                    core.last.remove(&acct.id);
                } else {
                    core.last_day.remove(&acct.id);
                }
                Vec::new()
            }
        };
        statuses.push(out(state, reason.filter(|r| is_valid_reason(r))));
        lists.push(list);
    }
    (statuses, lists, stale)
}

/// Read every account, merge, and replace the link map. The payload carries no URL. All the
/// network work comes first, with no lock held. Then one critical section under the core
/// lock re-checks each account's generation and publishes the link map, so an account that
/// signed out meanwhile is neither listed nor joinable.
#[allow(dead_code)]
pub fn read_next(
    accounts: &[Account],
    store: &dyn SecretStore,
    tokens: &dyn TokenClient,
    graph: &dyn GraphClient,
    core: &Mutex<Core>,
    links: &Mutex<Links>,
    now: u64,
) -> MeetPayload {
    read_next_only(accounts, store, tokens, graph, core, links, now, Only::All)
}

/// `read_next` that goes to the network only for the chosen accounts; the rest are
/// answered from the last state and list held (or "checking" when nothing is held yet).
#[allow(clippy::too_many_arguments)]
pub fn read_next_only(
    accounts: &[Account],
    store: &dyn SecretStore,
    tokens: &dyn TokenClient,
    graph: &dyn GraphClient,
    core: &Mutex<Core>,
    links: &Mutex<Links>,
    now: u64,
    only: Only,
) -> MeetPayload {
    let reads: Vec<Read> = accounts
        .iter()
        .map(|acct| if only.wants(&acct.id) { read_account(acct, store, tokens, graph, core, now) } else { skipped_read(core, &acct.id) })
        .collect();
    // Lock order: core, then links.
    let mut c = lock(core);
    let (statuses, lists, stale) = settle(accounts, reads, store, &mut c, now, true);
    let merged = merge(lists);
    let whole = !stale && !statuses.is_empty() && statuses.iter().all(|a| a.state == AccountState::Ok.as_str() && !c.partial.contains(&a.id)) && merged.len() < graph::MAX_MEETINGS;
    let seq = SEQ.fetch_add(1, Ordering::SeqCst) + 1;
    let mut guard = links.lock().unwrap_or_else(|e| e.into_inner());
    guard.generation += 1;
    guard.map.clear();
    guard.ical_map.clear();
    guard.dial_map.clear();
    guard.person_map.clear();
    guard.contact_map.clear();
    guard.late_map.clear();
    guard.dnd_map.clear();
    let generation = guard.generation;
    // One counter over all the meetings' people, so a person key is unique within a read.
    let mut person_n: usize = 0;
    let meetings = merged
        .into_iter()
        .enumerate()
        .map(|(n, cand)| {
            let key = format!("{generation}-{n}");
            let can_join = cand.join.is_some();
            let late = super::teams::late_flag(cand.join.as_deref(), cand.late_ok);
            if let Some(end) = super::graph::parse_utc_iso(&cand.end) {
                guard.dnd_map.insert(key.clone(), (cand.account_id.clone(), end));
            }
            if let Some(url) = cand.join {
                if late != super::teams::NOT_TEAMS {
                    guard.late_map.insert(key.clone(), LateTarget { account_id: cand.account_id.clone(), join: url.clone(), late_ok: cand.late_ok });
                }
                guard.map.insert(key.clone(), (cand.account_id.clone(), url));
            }
            if let Some(dial) = cand.dial {
                guard.dial_map.insert(key.clone(), (cand.account_id.clone(), dial));
            }
            if let Some(ical) = cand.ical {
                guard.ical_map.insert(key.clone(), (cand.account_id.clone(), ical));
            }
            let mut details = cand.details;
            if let Some(d) = details.as_mut() {
                for person in d.people.iter_mut() {
                    if let Some(address) = person.address.take() {
                        let person_key = format!("p{generation}-{person_n}");
                        person_n += 1;
                        guard.person_map.insert(person_key.clone(), (cand.account_id.clone(), address));
                        person.key = Some(person_key);
                    }
                }
            }
            MeetingOut { key, account_id: cand.account_id, title: cand.title, start: cand.start, end: cand.end, can_join, details, teams: TeamsOut { late, dnd: "off", dnd_until: None }, series: cand.series }
        })
        .collect();
    // A thread stays with its meeting while the meeting is still in the window; one that left lets it go.
    let live: HashSet<(String, String)> = guard.late_map.values().map(late_identity).collect();
    guard.thread_map.retain(|id, _| live.contains(id));
    drop(guard);
    drop(c);
    MeetPayload { accounts: statuses, meetings, stale, whole, seq }
}

/// Every account read at once, each on its own thread; the answer is the newest payload,
/// which has seen every account's result. One slow account delays only itself. A thread that
/// panics loses only its own answer; when none is left the answer comes from what is held.
#[allow(clippy::too_many_arguments)]
pub fn read_next_parallel(
    accounts: &[Account],
    store: &(dyn SecretStore + Sync),
    tokens: &(dyn TokenClient + Sync),
    graph: &(dyn GraphClient + Sync),
    core: &Mutex<Core>,
    links: &Mutex<Links>,
    now: u64,
) -> MeetPayload {
    let payloads: Vec<MeetPayload> = std::thread::scope(|sc| {
        let handles: Vec<_> = accounts
            .iter()
            .map(|a| sc.spawn(move || read_next_only(accounts, store, tokens, graph, core, links, now, Only::One(&a.id))))
            .collect();
        handles.into_iter().filter_map(|h| h.join().ok()).collect()
    });
    payloads
        .into_iter()
        .max_by_key(|p| p.seq)
        .unwrap_or_else(|| read_next_only(accounts, store, tokens, graph, core, links, now, Only::Nobody))
}

/// `read_next_parallel` for the day read.
#[allow(clippy::too_many_arguments)]
pub fn read_day_parallel(
    accounts: &[Account],
    store: &(dyn SecretStore + Sync),
    tokens: &(dyn TokenClient + Sync),
    graph: &(dyn GraphClient + Sync),
    core: &Mutex<Core>,
    links: &Mutex<Links>,
    now: u64,
    from: u64,
    to: u64,
) -> DayPayload {
    let payloads: Vec<DayPayload> = std::thread::scope(|sc| {
        let handles: Vec<_> = accounts
            .iter()
            .map(|a| sc.spawn(move || read_day_only(accounts, store, tokens, graph, core, links, now, from, to, Only::One(&a.id))))
            .collect();
        handles.into_iter().filter_map(|h| h.join().ok()).collect()
    });
    payloads
        .into_iter()
        .max_by_key(|p| p.seq)
        .unwrap_or_else(|| read_day_only(accounts, store, tokens, graph, core, links, now, from, to, Only::Nobody))
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DayEventOut {
    pub key: String,
    pub account_id: String,
    pub title: String,
    pub start: String,
    pub end: String,
    pub can_join: bool,
    /// True when an allowed Outlook web link sits behind `key` for opening the event.
    pub can_open: bool,
    pub is_live: bool,
    /// The Outlook category the event takes its colour from, when it has one with a known colour.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub category: Option<CategoryOut>,
    /// The series tag of a recurring meeting (`graph::series_tag`), as on `MeetingOut`, so a meeting picked from the day
    /// list keys its brief settings the same way as from the Next card. Never Graph's id.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub series: Option<String>,
}

/// A category name (cleaned, capped) and one of the 25 fixed tone tokens, `preset0` to `preset24`.
#[derive(Debug, Serialize, PartialEq)]
pub struct CategoryOut {
    pub name: String,
    pub tone: &'static str,
    /// True when the tone is the calendar's own colour and the name is empty.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub calendar: bool,
}

impl From<Pick> for CategoryOut {
    fn from(p: Pick) -> Self {
        CategoryOut { name: p.name, tone: p.tone, calendar: p.calendar }
    }
}

#[derive(Debug, Serialize)]
pub struct DayPayload {
    pub accounts: Vec<AccountOut>,
    pub events: Vec<DayEventOut>,
    pub seq: u64,
}

/// An event counts as a livestream when its subject starts with "Livestream".
pub fn is_live(title: &str) -> bool {
    title.trim_start().to_ascii_lowercase().starts_with("livestream")
}

/// Every account's events from `from` to `to`, past ones included, merged and sorted. Join
/// links stay behind keys, as in `read_next`. An unavailable account adds nothing.
#[allow(clippy::too_many_arguments, dead_code)]
pub fn read_day(
    accounts: &[Account],
    store: &dyn SecretStore,
    tokens: &dyn TokenClient,
    graph: &dyn GraphClient,
    core: &Mutex<Core>,
    links: &Mutex<Links>,
    now: u64,
    from: u64,
    to: u64,
) -> DayPayload {
    read_day_only(accounts, store, tokens, graph, core, links, now, from, to, Only::All)
}

/// `read_day` that goes to the network only for the chosen accounts.
#[allow(clippy::too_many_arguments)]
pub fn read_day_only(
    accounts: &[Account],
    store: &dyn SecretStore,
    tokens: &dyn TokenClient,
    graph: &dyn GraphClient,
    core: &Mutex<Core>,
    links: &Mutex<Links>,
    now: u64,
    from: u64,
    to: u64,
    only: Only,
) -> DayPayload {
    let reads: Vec<Read> = accounts
        .iter()
        .map(|acct| if only.wants(&acct.id) { read_window(acct, store, tokens, graph, core, now, from, to, Kind::Day) } else { skipped_read(core, &acct.id) })
        .collect();
    // Lock order: core, then links.
    let mut c = lock(core);
    let (statuses, lists, _) = settle(accounts, reads, store, &mut c, now, false);
    let merged = merge_capped(lists, MAX_DAY_EVENTS);
    let seq = SEQ.fetch_add(1, Ordering::SeqCst) + 1;
    let mut guard = links.lock().unwrap_or_else(|e| e.into_inner());
    guard.generation += 1;
    guard.day_map.clear();
    guard.day_ical_map.clear();
    guard.web_map.clear();
    let generation = guard.generation;
    let events = merged
        .into_iter()
        .enumerate()
        .map(|(n, cand)| {
            let key = format!("d{generation}-{n}");
            let can_join = cand.join.is_some();
            if let Some(ical) = cand.ical.clone() {
                guard.day_ical_map.insert(key.clone(), (cand.account_id.clone(), ical));
            }
            if let Some(url) = cand.join {
                guard.day_map.insert(key.clone(), (cand.account_id.clone(), url));
            }
            let can_open = cand.web.is_some() || (guard.desktop_usable && cand.entry.is_some());
            if can_open {
                guard.web_map.insert(key.clone(), OpenTarget { account_id: cand.account_id.clone(), web: cand.web, entry: cand.entry });
            }
            let is_live = is_live(&cand.title);
            DayEventOut { key, account_id: cand.account_id, title: cand.title, start: cand.start, end: cand.end, can_join, can_open, is_live, category: cand.category.map(CategoryOut::from), series: cand.series }
        })
        .collect();
    drop(guard);
    drop(c);
    DayPayload { accounts: statuses, events, seq }
}

/// One meeting of the next day that has any: a day event, and how many people it holds when Graph said.
#[derive(Debug, Serialize)]
pub struct AheadEventOut {
    #[serde(flatten)]
    pub event: DayEventOut,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub people: Option<u32>,
}

/// The next day that has meetings. `complete` is true only when every account answered and nothing was cut off before the
/// day's end; then no events means no meetings in the days asked for. When it is false `events` is empty and says nothing.
#[derive(Debug, Serialize)]
pub struct AheadPayload {
    pub complete: bool,
    pub events: Vec<AheadEventOut>,
    pub seq: u64,
}

/// The page's all-day rule (`isAllDay` in `wall/src/ribbon/model.ts`), so both sides leave out the same events: a day or more
/// long, or from one local midnight to a later one. Such an event makes no meeting day and is not listed.
fn is_all_day(c: &Candidate, days: &[(u64, u64)]) -> bool {
    let (Some(start), Some(end)) = (graph::parse_utc_iso(&c.start), graph::parse_utc_iso(&c.end)) else { return false };
    let midnight = |t: u64| days.iter().any(|(from, to)| t == *from || t == *to);
    end.saturating_sub(start) >= 86_400 - 60 || (end > start && midnight(start) && midnight(end))
}

/// The first of `days` (local days, start and end in epoch seconds) that holds a meeting, with that day's meetings in order.
/// None when an account's list was cut before that day's end, so a missing meeting is never read as a free day.
fn first_day(mut merged: Vec<Candidate>, days: &[(u64, u64)], cuts: &[String]) -> Option<Vec<Candidate>> {
    merged.retain(|c| !is_all_day(c, days));
    let start_of = |c: &Candidate| graph::parse_utc_iso(&c.start);
    let found = days.iter().find(|(from, to)| merged.iter().any(|c| start_of(c).is_some_and(|s| s >= *from && s < *to)));
    let Some(&(from, to)) = found else {
        return cuts.is_empty().then(Vec::new);
    };
    if cuts.iter().any(|c| c.as_str() < utc_iso(to).as_str()) {
        return None;
    }
    Some(merged.into_iter().filter(|c| start_of(c).is_some_and(|s| s >= from && s < to)).collect())
}

/// The next day that has meetings, read from the end of the next-meetings window to the end of the last of `days`. The page
/// asks for it only when that window is empty. It keeps its own links and records no account state, so a failure here
/// changes nothing the other reads show: the answer is just not complete.
#[allow(clippy::too_many_arguments)]
pub fn read_ahead_parallel(
    accounts: &[Account],
    store: &(dyn SecretStore + Sync),
    tokens: &(dyn TokenClient + Sync),
    graph: &(dyn GraphClient + Sync),
    core: &Mutex<Core>,
    links: &Mutex<Links>,
    now: u64,
    days: &[(u64, u64)],
) -> AheadPayload {
    let to = days.last().map_or(now + WINDOW_SECS, |d| d.1);
    let reads: Vec<Option<Read>> = std::thread::scope(|sc| {
        let handles: Vec<_> = accounts.iter().map(|a| sc.spawn(move || read_window(a, store, tokens, graph, core, now, now + WINDOW_SECS, to, Kind::Ahead))).collect();
        handles.into_iter().map(|h| h.join().ok()).collect()
    });
    publish_ahead(accounts, reads, core, links, now, days)
}

/// The final step of the next day read: re-check every account's generation, choose the day, swap the links.
fn publish_ahead(accounts: &[Account], reads: Vec<Option<Read>>, core: &Mutex<Core>, links: &Mutex<Links>, now: u64, days: &[(u64, u64)]) -> AheadPayload {
    // Lock order: core, then links.
    let mut c = lock(core);
    let seq = SEQ.fetch_add(1, Ordering::SeqCst) + 1;
    let nothing_known = AheadPayload { complete: false, events: Vec::new(), seq };
    let mut lists = Vec::new();
    let mut cuts = Vec::new();
    for (acct, read) in accounts.iter().zip(reads) {
        let Some(read) = read else { continue };
        if let Some(d) = read.diag.as_ref().filter(|_| read.meetings.is_none() && c.log_lines.len() < 64) {
            // Logged, but the account's held state stays what the next-meetings read said.
            let state = read.state.as_str();
            let line = format_line_detail(&utc_iso(now), &log_account_key(&acct.id, acct.position), state, state, read.reason.as_deref().filter(|r| is_valid_reason(r)), &d.log_fields());
            c.log_lines.push(line);
        }
        if read.discarded || read.skipped || generation_of(&c, &acct.id) != read.generation {
            continue;
        }
        cuts.extend(read.cut);
        lists.extend(read.meetings);
    }
    if accounts.is_empty() || lists.len() != accounts.len() {
        return nothing_known;
    }
    let Some(day) = first_day(merge_capped(lists, usize::MAX), days, &cuts) else {
        return nothing_known;
    };
    let mut guard = links.lock().unwrap_or_else(|e| e.into_inner());
    guard.generation += 1;
    let generation = guard.generation;
    let mut ahead = AheadLinks::default();
    let events = day
        .into_iter()
        .enumerate()
        .map(|(n, cand)| {
            let key = format!("a{generation}-{n}");
            let can_join = cand.join.is_some();
            if let Some(ical) = cand.ical {
                ahead.ical.insert(key.clone(), (cand.account_id.clone(), ical));
            }
            if let Some(url) = cand.join {
                ahead.join.insert(key.clone(), (cand.account_id.clone(), url));
            }
            let can_open = cand.web.is_some() || (guard.desktop_usable && cand.entry.is_some());
            if can_open {
                ahead.web.insert(key.clone(), OpenTarget { account_id: cand.account_id.clone(), web: cand.web, entry: cand.entry });
            }
            let people = cand.details.as_ref().map(|d| d.people.len() as u32 + d.people_more);
            let is_live = is_live(&cand.title);
            let event = DayEventOut { key, account_id: cand.account_id, title: cand.title, start: cand.start, end: cand.end, can_join, can_open, is_live, category: cand.category.map(CategoryOut::from), series: cand.series };
            AheadEventOut { event, people }
        })
        .collect();
    guard.ahead = ahead;
    AheadPayload { complete: true, events, seq }
}

/// A calendar access token for one account, for reading who it belongs to. None when none can be had right now.
pub fn calendar_access(acct: &Account, store: &dyn SecretStore, tokens: &dyn TokenClient, core: &Mutex<Core>, now: u64) -> Option<String> {
    let ctx = Ctx::new(Kind::Next, clock_of(core), BUDGET);
    let generation = generation_of(&lock(core), &acct.id);
    let mut failure = None;
    obtain(acct, store, tokens, core, now, &ctx, generation, None, &mut failure).ok()
}

/// After a sign-in: keep the refresh token, cache the access token.
pub fn complete_sign_in(
    acct: &Account,
    granted: &super::auth::Granted,
    store: &dyn SecretStore,
    tokens: &dyn TokenClient,
    core: &Mutex<Core>,
    now: u64,
) -> Result<(), String> {
    // The code is redeemed without holding the core lock; the lock is taken only to store.
    let form = [
        ("client_id", acct.client_id.as_str()),
        ("grant_type", "authorization_code"),
        ("code", granted.code.as_str()),
        ("redirect_uri", granted.redirect_uri.as_str()),
        ("code_verifier", granted.verifier.as_str()),
        ("scope", granted.scope),
    ];
    let ctx = Ctx::new(Kind::Next, clock_of(core), BUDGET);
    let (mut reply, mut detail) = tokens.post_diag(&acct.tenant, &form, ctx.remaining().min(READ_TIMEOUT), &ctx);
    if matches!(reply, TokenReply::Transient(_)) && detail.is_some() && useful_sign_in_retry(ctx.remaining()) {
        (reply, detail) = tokens.post_diag(&acct.tenant, &form, ctx.remaining().min(READ_TIMEOUT), &ctx);
    }
    match reply {
        TokenReply::Ok { access, expires_in, refresh: Some(refresh), scope: reply_scope } => {
            // Store and bump the generation in one step, so a read that began earlier cannot
            // slip its own tokens in between. The store write under the lock is deliberate
            // (local, brief, keeps this ordered with sign-out).
            let mut guard = lock(core);
            if !store.set(&acct.id, &refresh) {
                drop(guard);
                return Err(sign_in_failed(core, acct, STORE_WRITE, now, None));
            }
            // Remember what this sign-in was granted, so later refreshes ask for no more. When
            // the record cannot be written, delete any older one: no record means the calendar
            // scope, which this token always covers.
            let record = colours::recorded_scope(granted.scope, reply_scope.as_deref());
            let recorded = store.set(&scope_record_id(&acct.id), record);
            if !recorded {
                store.delete(&scope_record_id(&acct.id));
            }
            let core = &mut *guard;
            core.has_colours.insert(acct.id.clone(), recorded && record == colours::SCOPE_COLOURS);
            core.palettes.remove(&acct.id);
            *core.generations.entry(acct.id.clone()).or_insert(0) += 1;
            core.pending.remove(&acct.id);
            core.contact_cache.remove(&acct.id);
            core.contact_denied.remove(&acct.id);
            core.cache.insert(acct.id.clone(), Cached { access, expires_at: now + expires_in });
            record_detail_at(core, &acct.id, acct.position, "signed-in", None, now, None);
            Ok(())
        }
        // A reply without a refresh token is a 2xx that cannot be used.
        TokenReply::Ok { refresh: None, .. } => Err(sign_in_failed(core, acct, "token-200", now, detail.as_ref())),
        TokenReply::Rejected(why) | TokenReply::Refused(why) | TokenReply::Failed(why) => {
            Err(sign_in_failed(core, acct, &why, now, detail.as_ref()))
        }
        TokenReply::Transient(why) => {
            let reason = if why == "token-network" { sign_in_network_reason(detail.as_ref()) } else { why };
            Err(sign_in_failed(core, acct, &reason, now, detail.as_ref()))
        }
    }
}

fn sign_in_network_reason(detail: Option<&Diag>) -> String {
    let phase = detail.and_then(|d| d.probe.map(|p| p.phase)).or_else(|| detail.and_then(|d| d.net));
    match phase {
        Some("dns") => "token-network-dns",
        Some("tls") => "token-network-tls",
        Some("timeout") => "token-network-timeout",
        Some("connect") => "token-network-connect",
        _ => "token-network",
    }.to_string()
}
fn useful_sign_in_retry(left: Duration) -> bool { left >= Duration::from_secs(2) }

/// Log a failed first redemption and return its reason code for the web view.
fn sign_in_failed(core: &Mutex<Core>, acct: &Account, reason: &str, now: u64, detail: Option<&Diag>) -> String {
    let reason = if is_valid_reason(reason) { reason.to_string() } else { "token-400".to_string() };
    let mut core = core.lock().unwrap_or_else(|e| e.into_inner());
    record_detail_at(&mut core, &acct.id, acct.position, "sign-in-failed", Some(&reason), now, detail);
    reason
}

/// Delete the stored token and forget everything held for the account, then bump its
/// generation so a read already waiting on the network cannot put any of it back, and drop
/// the account's published join links so they stop working at once. The core lock is held
/// only for these local steps, never across a network call. The credential store delete runs
/// under it on purpose (local, brief, and it keeps sign-out atomic with the generation bump).
/// Lock order: core, then links.
pub fn sign_out(id: &str, store: &dyn SecretStore, core: &Mutex<Core>, links: &Mutex<Links>) {
    let mut core = lock(core);
    store.delete(id);
    store.delete(&scope_record_id(id));
    core.has_colours.remove(id);
    core.palettes.remove(id);
    *core.generations.entry(id.to_string()).or_insert(0) += 1;
    core.cache.remove(id);
    core.last.remove(id);
    core.last_day.remove(id);
    core.partial.remove(id);
    core.pending.remove(id);
    core.expand_refused.remove(id);
    core.contact_cache.remove(id);
    core.contact_denied.remove(id);
    // Held state says signed out in the same lock hold, so no later read or peek of another
    // account can copy out a stale "ok" for this one.
    core.states.insert(id.to_string(), ("signed-out".to_string(), None));
    let mut l = links.lock().unwrap_or_else(|e| e.into_inner());
    l.map.retain(|_, (account, _)| account != id);
    l.day_map.retain(|_, (account, _)| account != id);
    l.day_ical_map.retain(|_, (account, _)| account != id);
    l.ical_map.retain(|_, (account, _)| account != id);
    l.dial_map.retain(|_, (account, _)| account != id);
    if l.held_invite.as_ref().is_some_and(|h| h.account_id == id) {
        l.held_invite = None;
    }
    l.person_map.retain(|_, (account, _)| account != id);
    l.contact_map.retain(|_, (account, _)| account != id);
    let gone: Vec<String> = l.late_map.iter().filter(|(_, t)| t.account_id == id).map(|(k, _)| k.clone()).collect();
    for key in gone {
        l.late_map.remove(&key);
    }
    l.thread_map.retain(|(account, _), _| account != id);
    l.dnd_map.retain(|_, (account, _)| account != id);
    l.web_map.retain(|_, target| target.account_id != id);
    l.ahead.join.retain(|_, (account, _)| account != id);
    l.ahead.ical.retain(|_, (account, _)| account != id);
    l.ahead.web.retain(|_, target| target.account_id != id);
}

#[cfg(test)]
mod tests {
    use super::super::auth::SIGN_IN_SCOPE;
    use super::*;

    #[test]
    fn account_position_wrappers_are_not_defined() {
        let source = include_str!("service.rs");
        for name in ["record", "record_detail"] {
            for prefix in ["pub fn ", "fn ", "pub(crate) fn "] {
                let declaration = format!("{prefix}{name}(");
                assert!(!source.lines().any(|line| line.trim_start().starts_with(&declaration)), "{name}");
            }
        }
    }

    #[test]
    fn log_account_keys_are_bounded_and_never_email_like() {
        assert_eq!(log_account_key("hc-2",1), "hc-2");
        assert_eq!(log_account_key("first@example.test",1), "account-1");
        assert_eq!(log_account_key("second@example.test",2), "account-2");
        let mut core = Core::default();
        for (position, id) in [(1, "invalid-account-key-one"), (2, "invalid-account-key-two")] {
            record_detail_at(&mut core, id, position, "unavailable", Some("token-network"), NOW, None);
        }
        assert!(core.log_lines[0].contains(" account-1 "));
        assert!(core.log_lines[1].contains(" account-2 "));
        assert!(core.log_lines.iter().all(|line| !line.contains("invalid-account-key")));

    }
    use crate::wall2_meet::store::{Chunked, MemoryBlobs};
    use serde_json::{json, Value};
    use std::cell::{Cell, RefCell};

    struct FakeTokens {
        replies: RefCell<Vec<TokenReply>>,
        calls: Cell<usize>,
        forms: RefCell<Vec<Vec<(String, String)>>>,
    }
    impl FakeTokens {
        fn new(replies: Vec<TokenReply>) -> Self {
            FakeTokens { replies: RefCell::new(replies), calls: Cell::new(0), forms: RefCell::new(vec![]) }
        }
    }
    impl TokenClient for FakeTokens {
        fn post(&self, _tenant: &str, form: &[(&str, &str)]) -> TokenReply {
            self.calls.set(self.calls.get() + 1);
            self.forms.borrow_mut().push(form.iter().map(|(a, b)| (a.to_string(), b.to_string())).collect());
            let mut r = self.replies.borrow_mut();
            if r.is_empty() {
                TokenReply::Transient("token-503".into())
            } else {
                r.remove(0)
            }
        }
    }

    struct FakeGraph {
        replies: RefCell<Vec<GraphReply>>,
        calls: Cell<usize>,
        seen_access: RefCell<Vec<String>>,
        /// The start and end of every calendar read, as asked for.
        seen_window: RefCell<Vec<(String, String)>>,
    }
    impl FakeGraph {
        fn new(replies: Vec<GraphReply>) -> Self {
            FakeGraph { replies: RefCell::new(replies), calls: Cell::new(0), seen_access: RefCell::new(vec![]), seen_window: RefCell::new(vec![]) }
        }
    }
    impl GraphClient for FakeGraph {
        fn calendar_view(&self, access: &str, start: &str, end: &str) -> GraphReply {
            self.calls.set(self.calls.get() + 1);
            self.seen_access.borrow_mut().push(access.to_string());
            self.seen_window.borrow_mut().push((start.to_string(), end.to_string()));
            let mut r = self.replies.borrow_mut();
            if r.is_empty() {
                GraphReply::Transient("graph-503".into())
            } else {
                r.remove(0)
            }
        }
    }

    #[derive(Clone, Copy)]
    enum GraphStep { Ok, Unauthorized, Status(u16) }
    struct ScriptGraph { steps: RefCell<Vec<GraphStep>>, expanded: RefCell<Vec<bool>>, wide: RefCell<Vec<bool>> }
    impl ScriptGraph {
        fn new(steps: Vec<GraphStep>) -> Self { Self { steps: RefCell::new(steps), expanded: RefCell::new(Vec::new()), wide: RefCell::new(Vec::new()) } }
        fn next(&self, expanded: bool, wide: bool) -> (GraphReply, Option<Diag>) {
            self.expanded.borrow_mut().push(expanded);
            self.wide.borrow_mut().push(wide);
            let step = self.steps.borrow_mut().remove(0);
            match step {
                GraphStep::Ok => (GraphReply::Ok(body("Meeting", "script")), None),
                GraphStep::Unauthorized => (GraphReply::Unauthorized, None),
                GraphStep::Status(status) => {
                    let reply = if status >= 500 { GraphReply::Transient(format!("graph-{status}")) } else { GraphReply::Failed(format!("graph-{status}")) };
                    (reply, Some(Diag { kind: Kind::Day, host: "graph", net: None, status, code: None, inner: None, request_id: None, client_request_id: None, attempt: 1, elapsed_ms: 1, probe: None }))
                }
            }
        }
    }
    impl GraphClient for ScriptGraph {
        fn calendar_view(&self, _access: &str, _start: &str, _end: &str) -> GraphReply { self.next(true, false).0 }
        fn calendar_view_diag(&self, _access: &str, _start: &str, _end: &str, ctx: &Ctx) -> (GraphReply, Option<Diag>) { self.next(true, ctx.wide()) }
        fn calendar_view_without_expand_diag(&self, _access: &str, _start: &str, _end: &str, ctx: &Ctx) -> (GraphReply, Option<Diag>) { self.next(false, ctx.wide()) }
    }

    fn acct(id: &str) -> Account {
        Account {
            id: id.into(),
            label: id.to_uppercase(),
            client_id: "00000000-0000-0000-0000-000000000000".into(),
            tenant: "common".into(),
            position: 1,
            teams_client_id: None,
            teams_tenant: "common".into(),
        }
    }

    fn ok_token(access: &str, refresh: Option<&str>) -> TokenReply {
        TokenReply::Ok { access: access.into(), expires_in: 3600, refresh: refresh.map(str::to_string), scope: None }
    }

    fn body(subject: &str, ical: &str) -> Value {
        json!({ "value": [{
            "subject": subject,
            "start": { "dateTime": "2026-11-12T17:00:00.0000000" },
            "end": { "dateTime": "2026-11-12T18:00:00.0000000" },
            "isAllDay": false, "isCancelled": false,
            "responseStatus": { "response": "accepted" },
            "iCalUId": ical,
            "onlineMeeting": { "joinUrl": "https://teams.microsoft.com/l/meetup-join/secret-part" }
        }] })
    }

    const NOW: u64 = 1_794_459_600;

    fn setup() -> (Chunked<MemoryBlobs>, Mutex<Core>) {
        let store = Chunked(MemoryBlobs::default());
        store.set("work", "refresh-1");
        (store, Mutex::new(Core::default()))
    }

    #[test]
    fn signed_out_without_a_stored_token() {
        let store = Chunked(MemoryBlobs::default());
        let core = Mutex::new(Core::default());
        let links = Mutex::new(Links::default());
        let t = FakeTokens::new(vec![]);
        let g = FakeGraph::new(vec![]);
        let p = read_next(&[acct("work")], &store, &t, &g, &core, &links, NOW);
        assert_eq!(p.accounts[0].state, "signed-out");
        assert_eq!(t.calls.get() + g.calls.get(), 0);
    }

    #[test]
    fn graph_retry_state_machine_has_exact_request_limits() {
        let cases = [
            (vec![GraphStep::Status(400), GraphStep::Ok], vec![true, false], 1, "ok"),
            (vec![GraphStep::Status(501), GraphStep::Ok], vec![true, false], 1, "ok"),
            (vec![GraphStep::Unauthorized, GraphStep::Ok], vec![true, true], 2, "ok"),
            (vec![GraphStep::Status(400), GraphStep::Unauthorized, GraphStep::Ok], vec![true, false, false], 2, "ok"),
            (vec![GraphStep::Unauthorized, GraphStep::Status(400), GraphStep::Ok], vec![true, true, false], 2, "ok"),
            (vec![GraphStep::Status(429)], vec![true], 1, "unavailable"),
            (vec![GraphStep::Status(500)], vec![true], 1, "unavailable"),
            (vec![GraphStep::Status(503)], vec![true], 1, "unavailable"),
        ];
        for (steps, modes, token_calls, state) in cases {
            let (store, core) = setup();
            let links = Mutex::new(Links::default());
            let tokens = FakeTokens::new(vec![ok_token("a", None), ok_token("b", None)]);
            let graph = ScriptGraph::new(steps);
            let payload = read_day(&[acct("work")], &store, &tokens, &graph, &core, &links, NOW, NOW, NOW + 3600);
            assert_eq!(*graph.expanded.borrow(), modes);
            assert_eq!(tokens.calls.get(), token_calls);
            assert_eq!(payload.accounts[0].state, state);
        }
    }

    #[test]
    fn a_running_late_thread_follows_its_meeting_across_renewed_keys_and_never_answers_for_another() {
        let (store, core) = setup();
        let links = Mutex::new(Links::default());
        let t = FakeTokens::new(vec![ok_token("a", None)]);
        let read = |v: Value| read_next(&[acct("work")], &store, &t, &FakeGraph::new(vec![GraphReply::Ok(v)]), &core, &links, NOW);
        let key_of = |p: &MeetPayload, title: &str| p.meetings.iter().find(|m| m.title == title).map(|m| m.key.clone()).unwrap();
        let join = |id: &str| json!(format!("https://teams.microsoft.com/l/meetup-join/19%3ameeting_{id}%40thread.v2/0"));
        let mut other = body("Budget", "cal-budget");
        other["value"][0]["onlineMeeting"]["joinUrl"] = join("budgetInvented");
        let mut both = body("Planning", "cal-plan");
        both["value"][0]["onlineMeeting"]["joinUrl"] = join("planInvented");
        both["value"].as_array_mut().unwrap().push(other["value"][0].clone());
        const THREAD: &str = "19:meeting_invented@thread.v2";

        // A post starts on the first key; a read renews the key before the post finds the thread.
        let k1 = key_of(&read(both.clone()), "Planning");
        let target = lookup_late(&links, &k1).expect("a Teams meeting has a late target");
        let k2 = key_of(&read(both.clone()), "Planning");
        assert_ne!(k1, k2);
        store_thread(&links, &target, THREAD.into());
        // The newest key finds the thread; the expired key and the other meeting's key never do.
        assert_eq!(lookup_thread(&links, &k2).as_deref(), Some(THREAD));
        assert_eq!(lookup_thread(&links, &k1), None);
        let budget = key_of(&read(both.clone()), "Budget");
        assert_eq!(lookup_thread(&links, &budget), None);
        // Another read keeps it while the meeting is in the window.
        let k3 = key_of(&read(both), "Planning");
        assert_eq!(lookup_thread(&links, &k3).as_deref(), Some(THREAD));
        // The meeting leaves the window: its thread goes, and a late store for it holds nothing.
        let budget = key_of(&read(other), "Budget");
        assert_eq!(lookup_thread(&links, &budget), None);
        assert!(links.lock().unwrap().thread_map.is_empty());
        store_thread(&links, &target, THREAD.into());
        assert!(links.lock().unwrap().thread_map.is_empty());
    }

    #[test]
    fn the_next_read_and_the_day_read_give_a_recurring_meeting_the_same_series_tag() {
        let mut series = body("Weekly", "cal-weekly");
        series["value"][0]["seriesMasterId"] = json!("AAMk-invented-master");
        let (store, core) = setup();
        let links = Mutex::new(Links::default());
        let t = FakeTokens::new(vec![ok_token("a", None)]);
        let next = read_next(&[acct("work")], &store, &t, &FakeGraph::new(vec![GraphReply::Ok(series.clone())]), &core, &links, NOW);
        let day = read_day(&[acct("work")], &store, &t, &FakeGraph::new(vec![GraphReply::Ok(series)]), &core, &links, NOW, NOW - 3600, NOW + 7200);
        let tag = super::super::graph::series_tag("AAMk-invented-master");
        assert!(tag.is_some());
        assert_eq!(next.meetings[0].series, tag);
        assert_eq!(day.events[0].series, tag);
        for json in [serde_json::to_string(&next).unwrap(), serde_json::to_string(&day).unwrap()] {
            assert!(!json.contains("AAMk"), "the series id reached the payload");
        }
        // A one-off has no tag on either path.
        let t = FakeTokens::new(vec![]);
        let day = read_day(&[acct("work")], &store, &t, &FakeGraph::new(vec![GraphReply::Ok(body("Once", "cal-once"))]), &core, &links, NOW + 10, NOW - 3600, NOW + 7200);
        assert_eq!(day.events[0].series, None);
        assert!(!serde_json::to_string(&day).unwrap().contains("\"series\""));
    }

    #[test]
    fn day_keys_answer_the_brief_lookup_and_are_swapped_and_cleared_with_the_day_map() {
        let (store, core) = setup();
        let links = Mutex::new(Links::default());
        let t = FakeTokens::new(vec![ok_token("a", None)]);
        let g = FakeGraph::new(vec![GraphReply::Ok(body("Planning", "day-cal-1"))]);
        let p = read_day(&[acct("work")], &store, &t, &g, &core, &links, NOW, NOW - 3600, NOW + 7200);
        let key = p.events[0].key.clone();
        assert!(key.starts_with('d'));
        assert_eq!(lookup_ical(&links, &key).as_deref(), Some("day-cal-1"));
        assert!(!serde_json::to_string(&p).unwrap().contains("day-cal-1"), "the iCalUId reached the payload");
        // The next day read refuses the older key.
        let t = FakeTokens::new(vec![]);
        let g = FakeGraph::new(vec![GraphReply::Ok(body("Planning", "day-cal-2"))]);
        let p = read_day(&[acct("work")], &store, &t, &g, &core, &links, NOW + 10, NOW - 3600, NOW + 7200);
        assert!(lookup_ical(&links, &key).is_none());
        assert_eq!(lookup_ical(&links, &p.events[0].key).as_deref(), Some("day-cal-2"));
        // Sign-out drops it at once.
        sign_out("work", &store, &core, &links);
        assert!(lookup_ical(&links, &p.events[0].key).is_none());
    }

    #[test]
    fn expand_refusal_cache_skips_probes_then_expires_and_sign_out_clears_it() {
        let (store, core) = setup();
        let links = Mutex::new(Links::default());
        let tokens = FakeTokens::new(vec![ok_token("a", None), ok_token("b", None)]);
        let first = ScriptGraph::new(vec![GraphStep::Status(400), GraphStep::Ok]);
        read_day(&[acct("work")], &store, &tokens, &first, &core, &links, NOW, NOW, NOW + 3600);
        assert_eq!(core.lock().unwrap().log_lines.iter().filter(|line| line.contains("the item id for desktop Outlook is not offered by this mailbox")).count(), 1);
        let cached = ScriptGraph::new(vec![GraphStep::Ok]);
        read_day(&[acct("work")], &store, &tokens, &cached, &core, &links, NOW + 1, NOW, NOW + 3600);
        assert_eq!(*cached.expanded.borrow(), vec![false]);
        let probe = ScriptGraph::new(vec![GraphStep::Ok]);
        read_day(&[acct("work")], &store, &tokens, &probe, &core, &links, NOW + EXPAND_PROBE_SECS, NOW, NOW + 3600);
        assert_eq!(*probe.expanded.borrow(), vec![true]);
        core.lock().unwrap().expand_refused.insert("work".into(), ExpandRefusal { signature: account_signature(&acct("work")), retry_at: NOW + 9, logged: true });
        let mut changed = acct("work");
        changed.tenant = "organizations".into();
        assert!(should_expand(&mut core.lock().unwrap(), &changed, NOW));
        core.lock().unwrap().expand_refused.insert("work".into(), ExpandRefusal { signature: account_signature(&acct("work")), retry_at: NOW + 9, logged: true });
        sign_out("work", &store, &core, &links);
        assert!(core.lock().unwrap().expand_refused.is_empty());
    }

    #[test]
    fn a_refused_wider_next_read_is_asked_again_with_the_plain_fields() {
        let (store, core) = setup();
        let links = Mutex::new(Links::default());
        let tokens = FakeTokens::new(vec![ok_token("a", None)]);
        let graph = ScriptGraph::new(vec![GraphStep::Status(403), GraphStep::Ok]);
        let p = read_next_only(&[acct("work")], &store, &tokens, &graph, &core, &links, NOW, Only::All);
        assert_eq!(p.accounts[0].state, "ok");
        assert_eq!(p.meetings.len(), 1);
        assert!(p.meetings[0].details.is_none());
        assert_eq!(graph.steps.borrow().len(), 0);
        // The first ask was for the wider fields, the second for the plain ones, both with the expand.
        assert_eq!(*graph.wide.borrow(), vec![true, false]);
        assert_eq!(*graph.expanded.borrow(), vec![true, true]);
    }

    #[test]
    fn a_refused_plain_read_still_fails_the_account() {
        let (store, core) = setup();
        let links = Mutex::new(Links::default());
        let tokens = FakeTokens::new(vec![ok_token("a", None)]);
        let graph = ScriptGraph::new(vec![GraphStep::Status(403), GraphStep::Status(403)]);
        let p = read_next_only(&[acct("work")], &store, &tokens, &graph, &core, &links, NOW, Only::All);
        assert_eq!(p.accounts[0].state, "unavailable");
        // Wide once, plain once, and then it gives up: a refused plain read is not asked again.
        assert_eq!(*graph.wide.borrow(), vec![true, false]);
    }

    #[test]
    fn the_day_read_never_asks_for_the_wider_fields() {
        let (store, core) = setup();
        let links = Mutex::new(Links::default());
        let tokens = FakeTokens::new(vec![ok_token("a", None)]);
        let graph = ScriptGraph::new(vec![GraphStep::Ok]);
        read_day(&[acct("work")], &store, &tokens, &graph, &core, &links, NOW, NOW, NOW + 3600);
        assert_eq!(*graph.wide.borrow(), vec![false]);
    }

    #[test]
    fn failed_plain_retry_does_not_cache_expand_refusal() {
        for plain_status in [400, 500] {
            let (store, core) = setup();
            let links = Mutex::new(Links::default());
            let tokens = FakeTokens::new(vec![ok_token("a", None)]);
            let failed = ScriptGraph::new(vec![GraphStep::Status(400), GraphStep::Status(plain_status)]);
            let payload = read_day(&[acct("work")], &store, &tokens, &failed, &core, &links, NOW, NOW, NOW + 3600);
            assert_eq!(payload.accounts[0].state, "unavailable");
            assert_eq!(*failed.expanded.borrow(), vec![true, false]);
            assert!(core.lock().unwrap().expand_refused.is_empty());
            assert!(!core.lock().unwrap().log_lines.iter().any(|line| line.contains("not offered by this mailbox")));

            let next = ScriptGraph::new(vec![GraphStep::Ok]);
            read_day(&[acct("work")], &store, &tokens, &next, &core, &links, NOW + 1, NOW, NOW + 3600);
            assert_eq!(*next.expanded.borrow(), vec![true]);
        }
    }

    #[test]
    fn refreshed_plain_retry_caches_only_a_success() {
        for (last, recorded) in [(GraphStep::Status(400), false), (GraphStep::Ok, true)] {
            let (store, core) = setup();
            let links = Mutex::new(Links::default());
            let tokens = FakeTokens::new(vec![ok_token("a", None), ok_token("b", None)]);
            let graph = ScriptGraph::new(vec![GraphStep::Status(400), GraphStep::Unauthorized, last]);
            read_day(&[acct("work")], &store, &tokens, &graph, &core, &links, NOW, NOW, NOW + 3600);
            assert_eq!(*graph.expanded.borrow(), vec![true, false, false]);
            assert_eq!(core.lock().unwrap().expand_refused.contains_key("work"), recorded);
        }
    }

    #[test]
    fn expired_cache_refreshes_and_rotated_token_is_stored() {
        let (store, core) = setup();
        let links = Mutex::new(Links::default());
        core.lock().unwrap().cache.insert("work".into(), Cached { access: "old".into(), expires_at: NOW + 60 });
        let t = FakeTokens::new(vec![ok_token("new", Some("refresh-2"))]);
        let g = FakeGraph::new(vec![GraphReply::Ok(body("A", "1"))]);
        let p = read_next(&[acct("work")], &store, &t, &g, &core, &links, NOW);
        assert_eq!(t.calls.get(), 1);
        assert_eq!(g.seen_access.borrow()[0], "new");
        assert_eq!(store.get("work").as_deref(), Some("refresh-2"));
        assert_eq!(p.accounts[0].state, "ok");
        let form = &t.forms.borrow()[0];
        assert!(form.contains(&("grant_type".to_string(), "refresh_token".to_string())));
        assert!(form.contains(&("refresh_token".to_string(), "refresh-1".to_string())));
    }

    #[test]
    fn the_silent_refresh_asks_for_the_calendar_scope_and_the_code_exchange_for_the_sign_in_scope() {
        let scope_of = |t: &FakeTokens| -> String {
            let forms = t.forms.borrow();
            assert_eq!(forms.len(), 1, "exactly one token request");
            forms[0].iter().find(|(k, _)| k == "scope").map(|(_, v)| v.clone()).expect("the form carries a scope")
        };
        // The silent refresh behind a calendar read: the stored token, no cached access token.
        let (store, core) = setup();
        let links = Mutex::new(Links::default());
        let t = FakeTokens::new(vec![ok_token("new", None)]);
        let g = FakeGraph::new(vec![GraphReply::Ok(body("A", "1"))]);
        read_next(&[acct("work")], &store, &t, &g, &core, &links, NOW);
        assert_eq!(t.forms.borrow()[0].iter().find(|(k, _)| k == "grant_type").map(|(_, v)| v.as_str()), Some("refresh_token"));
        assert_eq!(scope_of(&t), SCOPE);
        assert!(!scope_of(&t).contains("Contacts"));
        // The code exchange at sign-in.
        let store = Chunked(MemoryBlobs::default());
        let core = Mutex::new(Core::default());
        let t = FakeTokens::new(vec![ok_token("acc", Some("ref"))]);
        let granted = super::super::auth::Granted { code: "c".into(), verifier: "v".into(), redirect_uri: "http://localhost:1/auth-callback.html".into(), scope: SIGN_IN_SCOPE };
        assert!(complete_sign_in(&acct("work"), &granted, &store, &t, &core, NOW).is_ok());
        assert_eq!(t.forms.borrow()[0].iter().find(|(k, _)| k == "grant_type").map(|(_, v)| v.as_str()), Some("authorization_code"));
        assert_eq!(scope_of(&t), SIGN_IN_SCOPE);
        assert!(scope_of(&t).contains("Contacts.Read") && scope_of(&t).contains("Calendars.Read") && scope_of(&t).contains("MailboxSettings.Read"));
    }

    #[test]
    fn fresh_cache_is_used_without_a_refresh() {
        let (store, core) = setup();
        let links = Mutex::new(Links::default());
        core.lock().unwrap().cache.insert("work".into(), Cached { access: "cached".into(), expires_at: NOW + 600 });
        let t = FakeTokens::new(vec![]);
        let g = FakeGraph::new(vec![GraphReply::Ok(body("A", "1"))]);
        read_next(&[acct("work")], &store, &t, &g, &core, &links, NOW);
        assert_eq!(t.calls.get(), 0);
        assert_eq!(g.seen_access.borrow()[0], "cached");
    }

    #[test]
    fn invalid_grant_deletes_the_token() {
        let (store, core) = setup();
        let links = Mutex::new(Links::default());
        let t = FakeTokens::new(vec![TokenReply::Rejected("token-400-70000".into())]);
        let g = FakeGraph::new(vec![]);
        let p = read_next(&[acct("work")], &store, &t, &g, &core, &links, NOW);
        assert_eq!(p.accounts[0].state, "needs-sign-in");
        assert_eq!(store.get("work"), None);
    }

    #[test]
    fn a_refused_token_request_offers_sign_in_and_keeps_the_token() {
        let (store, core) = setup();
        let links = Mutex::new(Links::default());
        let t = FakeTokens::new(vec![TokenReply::Refused("token-400".into())]);
        let g = FakeGraph::new(vec![]);
        let p = read_next(&[acct("work")], &store, &t, &g, &core, &links, NOW);
        assert_eq!(p.accounts[0].state, "needs-sign-in");
        assert_eq!(store.get("work").as_deref(), Some("refresh-1"));
    }

    #[test]
    fn transient_failure_keeps_the_token() {
        let (store, core) = setup();
        let links = Mutex::new(Links::default());
        let t = FakeTokens::new(vec![TokenReply::Transient("token-503".into())]);
        let g = FakeGraph::new(vec![]);
        let p = read_next(&[acct("work")], &store, &t, &g, &core, &links, NOW);
        assert_eq!(p.accounts[0].state, "unavailable");
        assert_eq!(store.get("work").as_deref(), Some("refresh-1"));
    }

    #[test]
    fn a_401_refreshes_once_and_retries_once() {
        let (store, core) = setup();
        let links = Mutex::new(Links::default());
        let t = FakeTokens::new(vec![ok_token("a1", None), ok_token("a2", None)]);
        let g = FakeGraph::new(vec![GraphReply::Unauthorized, GraphReply::Ok(body("A", "1"))]);
        let p = read_next(&[acct("work")], &store, &t, &g, &core, &links, NOW);
        assert_eq!(t.calls.get(), 2);
        assert_eq!(g.calls.get(), 2);
        assert_eq!(p.accounts[0].state, "ok");
        assert_eq!(g.seen_access.borrow().as_slice(), ["a1", "a2"]);

        let (store, core) = setup();
        let links = Mutex::new(Links::default());
        let t = FakeTokens::new(vec![ok_token("a1", None), ok_token("a2", None), ok_token("a3", None)]);
        let g = FakeGraph::new(vec![GraphReply::Unauthorized, GraphReply::Unauthorized, GraphReply::Ok(body("A", "1"))]);
        let p = read_next(&[acct("work")], &store, &t, &g, &core, &links, NOW);
        assert_eq!(g.calls.get(), 2);
        assert_eq!(t.calls.get(), 2);
        assert_eq!(p.accounts[0].state, "unavailable");
    }

    #[test]
    fn two_accounts_merge_dedupe_and_hide_links() {
        let store = Chunked(MemoryBlobs::default());
        store.set("work", "r1");
        store.set("second", "r2");
        let core = Mutex::new(Core::default());
        let links = Mutex::new(Links::default());
        let t = FakeTokens::new(vec![ok_token("a", None), ok_token("b", None)]);
        let g = FakeGraph::new(vec![GraphReply::Ok(body("Same invite", "dup")), GraphReply::Ok(body("Same invite", "dup"))]);
        let p = read_next(&[acct("work"), acct("second")], &store, &t, &g, &core, &links, NOW);
        assert_eq!(p.meetings.len(), 1);
        assert!(p.meetings[0].can_join);
        assert_eq!(p.meetings[0].key, "1-0");
        assert!(lookup_link(&links, "1-0").unwrap().starts_with("https://teams.microsoft.com/"));
        let text = serde_json::to_string(&p).unwrap();
        for bad in ["joinUrl", "@", "Bearer", "teams.microsoft.com", "secret-part", "refresh", "token"] {
            assert!(!text.contains(bad), "payload leaks {bad}: {text}");
        }
        // A second read replaces the link map under a new generation.
        let t = FakeTokens::new(vec![]);
        let g = FakeGraph::new(vec![GraphReply::Ok(body("X", "1")), GraphReply::Ok(body("Y", "2"))]);
        let p = read_next(&[acct("work"), acct("second")], &store, &t, &g, &core, &links, NOW + 10);
        assert_eq!(p.meetings[0].key, "2-0");
        assert!(lookup_link(&links, "1-0").is_none());
    }

    #[test]
    fn a_held_invite_survives_the_meeting_dropping_out_of_the_next_read_until_the_call_ends_or_sign_out() {
        let (store, core) = setup();
        let links = Mutex::new(Links::default());
        let t = FakeTokens::new(vec![ok_token("a", None)]);
        let g = FakeGraph::new(vec![GraphReply::Ok(body("Overrun", "o1"))]);
        let p = read_next(&[acct("work")], &store, &t, &g, &core, &links, NOW);
        let key = p.meetings[0].key.clone();
        assert!(lookup_invite(&links, &key).is_some());
        assert!(!hold_invite(&links, Some("9-9")), "a key that is not live holds nothing");
        assert!(links.lock().unwrap().held_invite.is_none());
        assert!(hold_invite(&links, Some(&key)));
        // The meeting overruns and the next read no longer lists it: the key map is replaced, the held invite still answers.
        let t = FakeTokens::new(vec![]);
        let g = FakeGraph::new(vec![GraphReply::Ok(body("Next one", "o9"))]);
        let p = read_next(&[acct("work")], &store, &t, &g, &core, &links, NOW + 10);
        assert_eq!(p.meetings[0].title, "Next one");
        assert!(lookup_link(&links, &key).is_none());
        let (url, _) = lookup_invite(&links, &key).expect("held invite answers after the refresh");
        assert!(url.starts_with("https://teams.microsoft.com/"));
        assert!(lookup_invite(&links, "7-0").is_none(), "only its own key");
        assert!(hold_invite(&links, Some(&key)), "asking again keeps it");
        assert!(!hold_invite(&links, Some("9-9")), "a dead key changes nothing");
        assert!(lookup_invite(&links, &key).is_some());
        // The call ends.
        assert!(!hold_invite(&links, None));
        assert!(lookup_invite(&links, &key).is_none());
        // Sign-out drops it too, but only for its own account.
        let t = FakeTokens::new(vec![ok_token("a", None)]);
        let g = FakeGraph::new(vec![GraphReply::Ok(body("Again", "o2"))]);
        let p = read_next(&[acct("work")], &store, &t, &g, &core, &links, NOW + 20);
        let key = p.meetings[0].key.clone();
        assert!(hold_invite(&links, Some(&key)));
        sign_out("second", &store, &core, &links);
        assert!(links.lock().unwrap().held_invite.is_some());
        sign_out("work", &store, &core, &links);
        assert!(links.lock().unwrap().held_invite.is_none());
        assert_eq!(format!("{:?}", HeldInvite { key: "1-0".into(), account_id: "work".into(), url: "u".into(), dial: None }), "HeldInvite(<redacted>)");
    }

    fn body_with_people(ical: &str) -> Value {
        let mut b = body("Planning", ical);
        b["value"][0]["organizer"] = json!({ "emailAddress": { "name": "Priya Calder", "address": "priya@contoso.example" } });
        b["value"][0]["attendees"] = json!([
            { "emailAddress": { "name": "Priya Calder", "address": "priya@contoso.example" }, "status": { "response": "organizer" } },
            { "emailAddress": { "name": "Marcus Veld", "address": "marcus@northwind.example" }, "status": { "response": "accepted" } },
        ]);
        b
    }

    #[test]
    fn person_and_ical_keys_are_minted_per_read_and_cleared_on_the_next() {
        let (store, core) = setup();
        let links = Mutex::new(Links::default());
        let t = FakeTokens::new(vec![ok_token("a", None)]);
        let g = FakeGraph::new(vec![GraphReply::Ok(body_with_people("cal-1"))]);
        let p = read_next(&[acct("work")], &store, &t, &g, &core, &links, NOW);
        let people = &p.meetings[0].details.as_ref().unwrap().people;
        assert_eq!(people.len(), 2);
        assert_eq!(people[0].key.as_deref(), Some("p1-0"));
        assert_eq!(people[1].key.as_deref(), Some("p1-1"));
        // The address moved into the map; the payload carries none of it.
        assert!(people.iter().all(|x| x.address.is_none()));
        assert_eq!(lookup_person(&links, "p1-1").as_deref(), Some("marcus@northwind.example"));
        assert_eq!(lookup_ical(&links, "1-0").as_deref(), Some("cal-1"));
        let text = serde_json::to_string(&p).unwrap();
        for bad in ["contoso.example", "northwind.example", "cal-1", "@"] {
            assert!(!text.contains(bad), "payload leaks {bad}: {text}");
        }
        // The next read refuses every older key.
        let t = FakeTokens::new(vec![]);
        let g = FakeGraph::new(vec![GraphReply::Ok(body_with_people("cal-2"))]);
        let p = read_next(&[acct("work")], &store, &t, &g, &core, &links, NOW + 10);
        assert_eq!(p.meetings[0].details.as_ref().unwrap().people[0].key.as_deref(), Some("p2-0"));
        assert!(lookup_person(&links, "p1-1").is_none());
        assert!(lookup_ical(&links, "1-0").is_none());
        assert_eq!(lookup_ical(&links, "2-0").as_deref(), Some("cal-2"));
        // A held contact answer follows the person keys: kept only for a live key, cleared on the next read.
        assert!(store_contact_answer(&links, "p2-0", ContactAnswer { available: true, entry: Some("AB".repeat(24)) }), "a live key is held");
        assert!(!store_contact_answer(&links, "p1-0", ContactAnswer { available: true, entry: None }), "an old key reports that it was not held");
        assert!(lookup_contact_answer(&links, "p2-0").is_some_and(|a| a.available));
        assert!(lookup_contact_answer(&links, "p1-0").is_none(), "an old key left a stray answer");
        assert!(!format!("{:?}", lookup_contact_answer(&links, "p2-0")).contains("ABAB"));
        let t = FakeTokens::new(vec![]);
        let g = FakeGraph::new(vec![GraphReply::Ok(body_with_people("cal-3"))]);
        read_next(&[acct("work")], &store, &t, &g, &core, &links, NOW + 20);
        assert!(links.lock().unwrap().contact_map.is_empty());
        // A key rotated by a new read while a lookup ran: the answer is not held and the caller is told.
        assert!(!store_contact_answer(&links, "p2-0", ContactAnswer { available: true, entry: None }), "p2-0 belongs to the read before");
        assert!(links.lock().unwrap().contact_map.is_empty());
        assert!(store_contact_answer(&links, "p3-0", ContactAnswer { available: true, entry: None }));
        core.lock().unwrap().contact_cache.insert("work".into(), Cached { access: "c".into(), expires_at: NOW + 9999 });
        // Sign-out drops the account's keys at once.
        sign_out("work", &store, &core, &links);
        assert!(links.lock().unwrap().contact_map.is_empty());
        assert!(core.lock().unwrap().contact_cache.is_empty());
        assert!(lookup_person(&links, "p2-0").is_none());
        assert!(lookup_ical(&links, "2-0").is_none());
    }

    fn event_at(subject: &str, ical: &str, start: &str, end: &str) -> Value {
        json!({
            "subject": subject,
            "start": { "dateTime": start },
            "end": { "dateTime": end },
            "isAllDay": false, "isCancelled": false,
            "responseStatus": { "response": "accepted" },
            "iCalUId": ical,
            "onlineMeeting": { "joinUrl": "https://teams.microsoft.com/l/meetup-join/secret-part" }
        })
    }

    #[test]
    fn day_read_keeps_past_events_flags_livestreams_and_keeps_keys_apart() {
        let (store, core) = setup();
        let links = Mutex::new(Links::default());
        let t = FakeTokens::new(vec![ok_token("a", None)]);
        // NOW is 2026-11-12 05:00 UTC. The first event ended at 02:00 UTC the same day, before NOW.
        let day_body = json!({ "value": [
            event_at("Livestream: Q and A", "l1", "2026-11-12T01:00:00.0000000", "2026-11-12T02:00:00.0000000"),
            event_at("Weekly planning", "p1", "2026-11-12T17:00:00.0000000", "2026-11-12T18:00:00.0000000"),
        ] });
        let g = FakeGraph::new(vec![GraphReply::Ok(day_body), GraphReply::Ok(body("Weekly planning", "p1"))]);
        let accounts = [acct("work")];
        // Local midnight (UTC here) to 36 elapsed hours later.
        let (from, to) = (1_794_441_600, 1_794_441_600 + 36 * 3600);
        let p = read_day(&accounts, &store, &t, &g, &core, &links, NOW, from, to);
        assert_eq!(g.seen_window.borrow().as_slice(), [("2026-11-12T00:00:00Z".to_string(), "2026-11-13T12:00:00Z".to_string())]);
        assert_eq!(p.accounts[0].state, "ok");
        assert_eq!(p.events.len(), 2);
        assert_eq!(p.events[0].title, "Livestream: Q and A");
        assert!(p.events[0].end.as_str() < utc_iso(NOW).as_str(), "the kept event is in the past");
        assert!(p.events[0].is_live);
        assert!(!p.events[1].is_live);
        assert!(p.events[0].can_join);
        assert!(p.events[0].key.starts_with('d'));
        let day_key = p.events[0].key.clone();
        assert!(lookup_link(&links, &day_key).unwrap().starts_with("https://teams.microsoft.com/"));
        let text = serde_json::to_string(&p).unwrap();
        for bad in ["joinUrl", "Bearer", "teams.microsoft.com", "secret-part", "refresh", "token", "attendees", "organizer", "body"] {
            assert!(!text.contains(bad), "payload leaks {bad}: {text}");
        }
        // A next-meetings read does not break the day key, and asks for the usual 24 hours from now.
        let n = read_next(&accounts, &store, &t, &g, &core, &links, NOW + 10);
        assert!(!is_live(&n.meetings[0].title));
        assert!(lookup_link(&links, &day_key).is_some());
        assert_eq!(g.seen_window.borrow()[1], (utc_iso(NOW + 10), utc_iso(NOW + 10 + WINDOW_SECS)));
    }

    const WEB: &str = "https://outlook.office.com/calendar/item/AAMkAGI1-0001";

    fn day_body_with_web() -> Value {
        let mut with_web = event_at("Weekly planning", "p1", "2026-11-12T17:00:00.0000000", "2026-11-12T18:00:00.0000000");
        with_web["webLink"] = json!(WEB);
        with_web["singleValueExtendedProperties"] = json!([{ "id": "Binary 0x0FFF", "value": "AAAAAAAAAAAAAAAAAAAAAAAAAAA=" }]);
        let mut bad_web = event_at("Design review", "r1", "2026-11-12T19:00:00.0000000", "2026-11-12T20:00:00.0000000");
        bad_web["webLink"] = json!("https://evil.example/calendar/item/x");
        let no_web = event_at("Focus time", "f1", "2026-11-12T21:00:00.0000000", "2026-11-12T22:00:00.0000000");
        json!({ "value": [with_web, bad_web, no_web] })
    }

    #[test]
    fn a_day_read_publishes_the_web_link_behind_the_key() {
        let (store, core) = setup();
        let links = Mutex::new(Links::default());
        let t = FakeTokens::new(vec![ok_token("a", None)]);
        let g = FakeGraph::new(vec![GraphReply::Ok(day_body_with_web())]);
        let (from, to) = (1_794_441_600, 1_794_441_600 + 36 * 3600);
        let p = read_day(&[acct("work")], &store, &t, &g, &core, &links, NOW, from, to);
        assert_eq!(p.events.len(), 3);
        assert!(p.events[0].can_open);
        assert!(!p.events[1].can_open, "a link on another host is never published");
        assert!(!p.events[2].can_open);
        assert_eq!(lookup_web_link(&links, &p.events[0].key).as_deref(), Some(WEB));
        assert_eq!(lookup_open_target(&links, &p.events[0].key).unwrap().entry.as_deref(), Some("0000000000000000000000000000000000000000"));
        assert!(lookup_web_link(&links, &p.events[1].key).is_none());
        assert!(lookup_web_link(&links, &p.events[2].key).is_none());
        // The join lookup never hands out a web link.
        assert_ne!(lookup_link(&links, &p.events[0].key).as_deref(), Some(WEB));
        let v = serde_json::to_value(&p).unwrap();
        assert_eq!(v["events"][0]["canOpen"], json!(true));
        assert_eq!(v["events"][2]["canOpen"], json!(false));
        let text = v.to_string();
        for bad in ["outlook", "webLink", "AAMkAGI1", "evil.example", "0000000000000000000000000000000000000000"] {
            assert!(!text.contains(bad), "payload leaks {bad}: {text}");
        }
        // A new day read swaps the web links with the day keys.
        let g = FakeGraph::new(vec![GraphReply::Ok(day_body_with_web())]);
        let old = p.events[0].key.clone();
        let p2 = read_day(&[acct("work")], &store, &t, &g, &core, &links, NOW + 10, from, to);
        assert!(lookup_web_link(&links, &old).is_none());
        assert_eq!(lookup_web_link(&links, &p2.events[0].key).as_deref(), Some(WEB));
    }

    #[test]
    fn entry_only_event_is_openable_only_while_desktop_is_usable() {
        let (store, core) = setup();
        let mut row = event_at("Planning", "p1", "2026-11-12T17:00:00.0000000", "2026-11-12T18:00:00.0000000");
        row["singleValueExtendedProperties"] = json!([{ "id": "Binary 0x0FFF", "value": "AAAAAAAAAAAAAAAAAAAAAAAAAAA=" }]);
        let body = json!({ "value": [row] });
        let tokens = FakeTokens::new(vec![ok_token("a", None)]);
        let graph = FakeGraph::new(vec![GraphReply::Ok(body.clone()), GraphReply::Ok(body)]);
        let links = Mutex::new(Links::default());
        let closed = read_day(&[acct("work")], &store, &tokens, &graph, &core, &links, NOW, NOW, NOW + 3600);
        assert!(!closed.events[0].can_open);
        links.lock().unwrap().desktop_usable = true;
        let open = read_day(&[acct("work")], &store, &tokens, &graph, &core, &links, NOW + 1, NOW, NOW + 3600);
        assert!(open.events[0].can_open);
    }

    #[test]
    fn open_target_debug_redacts_the_entry_id() {
        let text = format!("{:?}", OpenTarget { account_id: "work".into(), web: None, entry: Some("AB".repeat(20)) });
        assert!(!text.contains("ABABAB"));
        assert!(text.contains("<redacted>"));
    }

    #[test]
    fn sign_out_drops_the_web_links() {
        let (store, core) = setup();
        let links = Mutex::new(Links::default());
        let t = FakeTokens::new(vec![ok_token("a", None)]);
        let g = FakeGraph::new(vec![GraphReply::Ok(day_body_with_web())]);
        let (from, to) = (1_794_441_600, 1_794_441_600 + 36 * 3600);
        let p = read_day(&[acct("work")], &store, &t, &g, &core, &links, NOW, from, to);
        let key = p.events[0].key.clone();
        assert!(lookup_web_link(&links, &key).is_some());
        assert!(lookup_open_target(&links, &key).unwrap().entry.is_some());
        sign_out("work", &store, &core, &links);
        assert!(lookup_web_link(&links, &key).is_none());
        assert!(lookup_open_target(&links, &key).is_none());
        assert!(links.lock().unwrap().web_map.is_empty());
    }

    #[test]
    fn a_join_key_is_not_a_web_link_key() {
        let (store, core) = setup();
        let links = Mutex::new(Links::default());
        let t = FakeTokens::new(vec![ok_token("a", None)]);
        let mut next_body = body("Weekly planning", "p1");
        next_body["value"][0]["webLink"] = json!(WEB);
        let g = FakeGraph::new(vec![GraphReply::Ok(next_body), GraphReply::Ok(day_body_with_web())]);
        let n = read_next(&[acct("work")], &store, &t, &g, &core, &links, NOW);
        let join_key = n.meetings[0].key.clone();
        assert!(lookup_link(&links, &join_key).is_some());
        assert!(lookup_web_link(&links, &join_key).is_none());
        assert!(lookup_open_target(&links, &join_key).is_none());
        let (from, to) = (1_794_441_600, 1_794_441_600 + 36 * 3600);
        read_day(&[acct("work")], &store, &t, &g, &core, &links, NOW + 10, from, to);
        assert!(lookup_web_link(&links, &join_key).is_none());
        assert!(lookup_open_target(&links, &join_key).is_none());
    }

    #[test]
    fn an_unavailable_account_in_the_day_read_carries_its_reason_and_is_logged() {
        let (store, core) = setup();
        let links = Mutex::new(Links::default());
        core.lock().unwrap().cache.insert("work".into(), Cached { access: "c".into(), expires_at: NOW + 6000 });
        let t = FakeTokens::new(vec![]);
        let g = FakeGraph::new(vec![GraphReply::Failed("graph-403-ErrorAccessDenied".into())]);
        let (from, to) = (1_794_441_600, 1_794_441_600 + 36 * 3600);
        let p = read_day(&[acct("work")], &store, &t, &g, &core, &links, NOW, from, to);
        assert_eq!(p.accounts[0].state, "unavailable");
        assert_eq!(p.accounts[0].reason.as_deref(), Some("graph-403-ErrorAccessDenied"));
        assert!(p.events.is_empty());
        assert_eq!(core.lock().unwrap().log_lines, vec!["2026-11-12T05:00:00Z work start unavailable graph-403-ErrorAccessDenied\n".to_string()]);
        assert_eq!(store.get("work").as_deref(), Some("refresh-1"));
    }

    #[test]
    fn a_failed_store_read_in_the_day_read_is_store_read_and_deletes_nothing() {
        let store = FlakySecrets { inner: Chunked(MemoryBlobs::default()), fail_set: Cell::new(false), fail_get: Cell::new(false) };
        store.set("work", "refresh-1");
        store.fail_get.set(true);
        let core = Mutex::new(Core::default());
        let links = Mutex::new(Links::default());
        let t = FakeTokens::new(vec![]);
        let g = FakeGraph::new(vec![]);
        let (from, to) = (1_794_441_600, 1_794_441_600 + 36 * 3600);
        let p = read_day(&[acct("work")], &store, &t, &g, &core, &links, NOW, from, to);
        assert_eq!(p.accounts[0].state, "unavailable");
        assert_eq!(p.accounts[0].reason.as_deref(), Some("store-read"));
        assert_eq!(t.calls.get() + g.calls.get(), 0);
        store.fail_get.set(false);
        assert_eq!(store.get("work").as_deref(), Some("refresh-1"));
    }

    #[test]
    fn livestream_subject_rule() {
        assert!(is_live("Livestream with guest"));
        assert!(is_live("  livestream"));
        assert!(!is_live("Weekly livestream prep"));
        assert!(!is_live(""));
    }

    #[test]
    fn a_transient_failure_keeps_that_accounts_meeting_and_join_working() {
        let store = Chunked(MemoryBlobs::default());
        store.set("work", "r1");
        store.set("second", "r2");
        let core = Mutex::new(Core::default());
        let links = Mutex::new(Links::default());
        let t = FakeTokens::new(vec![ok_token("a", None), ok_token("b", None)]);
        let g = FakeGraph::new(vec![GraphReply::Ok(body("Work one", "w1")), GraphReply::Ok(body("Second one", "s1"))]);
        let accounts = [acct("work"), acct("second")];
        let p = read_next(&accounts, &store, &t, &g, &core, &links, NOW);
        assert!(!p.stale);
        assert_eq!(p.meetings.len(), 2);
        // The second account now fails; the first still answers.
        let g = FakeGraph::new(vec![GraphReply::Ok(body("Work one", "w1")), GraphReply::Transient("graph-503".into())]);
        let p = read_next(&accounts, &store, &t, &g, &core, &links, NOW + 10);
        assert!(p.stale);
        assert_eq!(p.accounts[1].state, "unavailable");
        assert_eq!(p.meetings.len(), 2);
        let kept = p.meetings.iter().find(|m| m.account_id == "second").unwrap();
        assert_eq!(kept.title, "Second one");
        assert!(kept.can_join);
        assert!(lookup_link(&links, &kept.key).unwrap().starts_with("https://teams.microsoft.com/"));
        // Signing out drops what was kept.
        sign_out("second", &store, &core, &links);
        let g = FakeGraph::new(vec![GraphReply::Ok(body("Work one", "w1"))]);
        let p = read_next(&accounts, &store, &t, &g, &core, &links, NOW + 20);
        assert_eq!(p.meetings.len(), 1);
        assert!(!p.stale);
    }

    /// A secret store whose writes can be switched off.
    struct FlakySecrets {
        inner: Chunked<MemoryBlobs>,
        fail_set: Cell<bool>,
        fail_get: Cell<bool>,
    }
    impl SecretStore for FlakySecrets {
        fn fetch(&self, id: &str) -> Fetch<String> {
            if self.fail_get.get() {
                return Fetch::Failed;
            }
            self.inner.fetch(id)
        }
        fn set(&self, id: &str, value: &str) -> bool {
            !self.fail_set.get() && self.inner.set(id, value)
        }
        fn delete(&self, id: &str) {
            self.inner.delete(id)
        }
    }

    #[test]
    fn a_rotated_token_that_cannot_be_stored_is_kept_in_memory_and_reported_unavailable() {
        let store = FlakySecrets { inner: Chunked(MemoryBlobs::default()), fail_set: Cell::new(false), fail_get: Cell::new(false) };
        store.set("work", "refresh-1");
        store.fail_set.set(true);
        let core = Mutex::new(Core::default());
        let links = Mutex::new(Links::default());
        let t = FakeTokens::new(vec![ok_token("new", Some("refresh-2"))]);
        let g = FakeGraph::new(vec![GraphReply::Ok(body("A", "1"))]);
        let p = read_next(&[acct("work")], &store, &t, &g, &core, &links, NOW);
        assert_eq!(p.accounts[0].state, "unavailable");
        assert_eq!(store.get("work").as_deref(), Some("refresh-1"));
        assert_eq!(core.lock().unwrap().pending.get("work").map(String::as_str), Some("refresh-2"));
        // Still failing: stays unavailable, token stays pending.
        let p = read_next(&[acct("work")], &store, &t, &g, &core, &links, NOW + 5);
        assert_eq!(p.accounts[0].state, "unavailable");
        // Store works again: the pending token is written and the account reads normally.
        store.fail_set.set(false);
        let p = read_next(&[acct("work")], &store, &t, &g, &core, &links, NOW + 10);
        assert_eq!(p.accounts[0].state, "ok");
        assert_eq!(store.get("work").as_deref(), Some("refresh-2"));
        assert!(core.lock().unwrap().pending.is_empty());
    }

    struct ProbeGraph<'a> {
        links: &'a Mutex<Links>,
        seen: RefCell<Option<Option<String>>>,
    }
    impl GraphClient for ProbeGraph<'_> {
        fn calendar_view(&self, _a: &str, _s: &str, _e: &str) -> GraphReply {
            // What Join does: look a key up. It must not wait for this read.
            *self.seen.borrow_mut() = Some(lookup_link(self.links, "1-0"));
            GraphReply::Ok(body("Next", "n"))
        }
    }

    #[test]
    fn join_resolves_while_a_read_is_in_progress() {
        let (store, core) = setup();
        let links = Mutex::new(Links::default());
        let t = FakeTokens::new(vec![ok_token("a", None)]);
        let g = FakeGraph::new(vec![GraphReply::Ok(body("First", "f"))]);
        read_next(&[acct("work")], &store, &t, &g, &core, &links, NOW);
        let probe = ProbeGraph { links: &links, seen: RefCell::new(None) };
        read_next(&[acct("work")], &store, &t, &probe, &core, &links, NOW + 10);
        let seen = probe.seen.borrow().clone().expect("graph was called");
        assert!(seen.unwrap().starts_with("https://teams.microsoft.com/"));
    }

    #[test]
    fn sign_in_stores_the_refresh_token_and_caches_access() {
        let store = Chunked(MemoryBlobs::default());
        let core = Mutex::new(Core::default());
        let links = Mutex::new(Links::default());
        let t = FakeTokens::new(vec![ok_token("acc", Some("ref"))]);
        let granted = super::super::auth::Granted { code: "c".into(), verifier: "v".into(), redirect_uri: "http://localhost:1/auth-callback.html".into(), scope: SCOPE };
        assert!(complete_sign_in(&acct("work"), &granted, &store, &t, &core, NOW).is_ok());
        assert_eq!(store.get("work").as_deref(), Some("ref"));
        assert_eq!(core.lock().unwrap().cache.get("work").unwrap().access, "acc");
        let t = FakeTokens::new(vec![ok_token("acc", None)]);
        assert_eq!(complete_sign_in(&acct("work"), &granted, &store, &t, &core, NOW), Err("token-200".to_string()));
        sign_out("work", &store, &core, &links);
        assert_eq!(store.get("work"), None);
        assert!(core.lock().unwrap().cache.is_empty());
    }

    #[test]
    fn sign_in_retries_one_diagnosed_transport_failure() {
        struct RetryTokens { calls: Cell<u8> }
        impl TokenClient for RetryTokens {
            fn post(&self, _tenant: &str, _form: &[(&str, &str)]) -> TokenReply { unreachable!() }
            fn post_diag(&self, _tenant: &str, _form: &[(&str, &str)], _limit: Duration, ctx: &Ctx) -> (TokenReply, Option<Diag>) {
                let call = self.calls.get();
                self.calls.set(call + 1);
                if call == 0 {
                    (TokenReply::Transient("token-network".into()), Some(Diag { kind: ctx.kind, host: "login", net: Some("connect"), status: 0, code: None, inner: None, request_id: None, client_request_id: None, attempt: 1, elapsed_ms: 1, probe: None }))
                } else {
                    (ok_token("access", Some("refresh")), None)
                }
            }
        }
        let store = Chunked(MemoryBlobs::default());
        let core = Mutex::new(Core::default());
        let tokens = RetryTokens { calls: Cell::new(0) };
        let granted = super::super::auth::Granted { code: "c".into(), verifier: "v".into(), redirect_uri: "http://localhost:1/auth-callback.html".into(), scope: SCOPE };
        assert!(complete_sign_in(&acct("work"), &granted, &store, &tokens, &core, NOW).is_ok());
        assert_eq!(tokens.calls.get(), 2);
    }

    #[test]
    fn sign_in_retry_requires_two_useful_seconds_left() {
        assert!(!useful_sign_in_retry(Duration::from_millis(1999)));
        assert!(useful_sign_in_retry(Duration::from_secs(2)));
    }

    #[test]
    fn sign_in_never_retries_a_server_answer() {
        struct Answers { status: u16, calls: Cell<u8> }
        impl TokenClient for Answers {
            fn post(&self,_:&str,_:&[(&str,&str)])->TokenReply{unreachable!()}
            fn post_diag(&self,_:&str,_:&[(&str,&str)],_:Duration,ctx:&Ctx)->(TokenReply,Option<Diag>){self.calls.set(self.calls.get()+1);let reply=match self.status{400=>TokenReply::Refused("token-400".into()),429=>TokenReply::Failed("token-429".into()),_=>TokenReply::Failed("token-500".into())};(reply,Some(Diag{kind:ctx.kind,host:"login",net:None,status:self.status,code:None,inner:None,request_id:None,client_request_id:None,attempt:1,elapsed_ms:1,probe:None}))}
        }
        let granted=super::super::auth::Granted{code:"c".into(),verifier:"v".into(),redirect_uri:"http://localhost:1/auth-callback.html".into(),scope:SCOPE};
        for status in [400,429,500] {
            let tokens=Answers{status,calls:Cell::new(0)}; let core=Mutex::new(Core::default()); let store=Chunked(MemoryBlobs::default());
            assert!(complete_sign_in(&acct("work"),&granted,&store,&tokens,&core,NOW).is_err()); assert_eq!(tokens.calls.get(),1);
        }
    }

    #[test]
    fn failed_sign_in_logs_phase_family_and_family_results() {
        struct Down;
        impl TokenClient for Down {
            fn post(&self,_:&str,_:&[(&str,&str)])->TokenReply{unreachable!()}
            fn post_diag(&self,_:&str,_:&[(&str,&str)],_:Duration,ctx:&Ctx)->(TokenReply,Option<Diag>){(TokenReply::Transient("token-network".into()),Some(Diag{kind:ctx.kind,host:"login",net:Some("connect"),status:0,code:None,inner:None,request_id:None,client_request_id:None,attempt:1,elapsed_ms:9,probe:Some(super::super::netprobe::NetProbe{phase:"connect",af:"ipv4",resolved:2,dns_ms:Some(1),v4:super::super::netprobe::Probe::Fail(4),v6:super::super::netprobe::Probe::Fail(5),probe_ms:9})}))}
        }
        let core=Mutex::new(Core::default()); let store=Chunked(MemoryBlobs::default()); let granted=super::super::auth::Granted{code:"c".into(),verifier:"v".into(),redirect_uri:"http://localhost:1/auth-callback.html".into(),scope:SCOPE};
        assert_eq!(complete_sign_in(&acct("hc"),&granted,&store,&Down,&core,NOW),Err("token-network-connect".into()));
        let line=&core.lock().unwrap().log_lines[0];
        for field in ["net=connect","af=ipv4","v4=fail4","v6=fail5"] { assert!(line.contains(field),"{line}"); }
    }

    /// A calendar with two events (one in a category) and a scripted master category list.
    struct ColourGraph {
        master: RefCell<Vec<GraphReply>>,
        master_calls: Cell<usize>,
        calendar: RefCell<Vec<GraphReply>>,
        calendar_calls: Cell<usize>,
        master_status: Cell<u16>,
    }
    impl ColourGraph {
        fn new(master: Vec<GraphReply>) -> Self {
            ColourGraph { master: RefCell::new(master), master_calls: Cell::new(0), calendar: RefCell::new(Vec::new()), calendar_calls: Cell::new(0), master_status: Cell::new(0) }
        }
        /// Scripted answers for the calendar colour read; once spent, the read fails.
        fn with_calendar(self, replies: Vec<GraphReply>) -> Self {
            *self.calendar.borrow_mut() = replies;
            self
        }
        /// Every category list answer carries this HTTP status in its diagnostics.
        fn with_master_status(self, status: u16) -> Self {
            self.master_status.set(status);
            self
        }
    }
    impl GraphClient for ColourGraph {
        fn calendar_view(&self, _access: &str, _start: &str, _end: &str) -> GraphReply {
            let row = |hour: u32, categories: Value| {
                json!({
                    "subject": "Event", "isAllDay": false, "isCancelled": false,
                    "start": { "dateTime": format!("2026-11-12T{hour:02}:00:00.0000000") },
                    "end": { "dateTime": format!("2026-11-12T{hour:02}:30:00.0000000") },
                    "categories": categories
                })
            };
            GraphReply::Ok(json!({ "value": [row(17, json!(["Blue team"])), row(19, json!([]))] }))
        }
        fn calendar_colour(&self, _access: &str, _ctx: &Ctx) -> (GraphReply, Option<Diag>) {
            self.calendar_calls.set(self.calendar_calls.get() + 1);
            let mut c = self.calendar.borrow_mut();
            (if c.is_empty() { GraphReply::Transient("graph-503".into()) } else { c.remove(0) }, None)
        }
        fn master_categories(&self, _access: &str, _ctx: &Ctx) -> (GraphReply, Option<Diag>) {
            self.master_calls.set(self.master_calls.get() + 1);
            let mut m = self.master.borrow_mut();
            let reply = if m.is_empty() { GraphReply::Transient("graph-503".into()) } else { m.remove(0) };
            let status = self.master_status.get();
            let diag = (status != 0).then(|| Diag { kind: Kind::Day, host: "graph", net: None, status, code: None, inner: None, request_id: None, client_request_id: None, attempt: 1, elapsed_ms: 1, probe: None });
            (reply, diag)
        }
    }

    fn master_ok() -> GraphReply {
        GraphReply::Ok(json!({ "value": [{ "displayName": "Blue team", "color": "preset7" }, { "displayName": "Plain", "color": "none" }] }))
    }

    fn form_scope(tokens: &FakeTokens, call: usize) -> String {
        tokens.forms.borrow()[call].iter().find(|(k, _)| k == "scope").map(|(_, v)| v.clone()).unwrap()
    }

    #[test]
    fn an_account_signed_in_before_the_colours_keeps_refreshing_with_the_old_scope() {
        let (store, core) = setup();
        let links = Mutex::new(Links::default());
        let tokens = FakeTokens::new(vec![ok_token("a1", Some("refresh-2"))]);
        let graph = ColourGraph::new(vec![master_ok()]);
        let p = read_day(&[acct("work")], &store, &tokens, &graph, &core, &links, NOW, NOW, NOW + 3600);
        assert_eq!(form_scope(&tokens, 0), SCOPE);
        assert!(!form_scope(&tokens, 0).contains("MailboxSettings"));
        assert_eq!(p.accounts[0].state, "ok");
        assert!(!p.accounts[0].colours);
        // No permission: the master list is never asked for and events stay uncoloured.
        assert_eq!(graph.master_calls.get(), 0);
        assert!(p.events.iter().all(|e| e.category.is_none()));
    }

    #[test]
    fn a_sign_in_with_the_colours_permission_is_remembered_and_refreshes_with_it() {
        let store = Chunked(MemoryBlobs::default());
        let core = Mutex::new(Core::default());
        let links = Mutex::new(Links::default());
        let granted = super::super::auth::Granted { code: "c".into(), verifier: "v".into(), redirect_uri: "http://localhost:1/auth-callback.html".into(), scope: SIGN_IN_SCOPE };
        let tokens = FakeTokens::new(vec![ok_token("a0", Some("refresh-1")), ok_token("a1", Some("refresh-2"))]);
        assert!(complete_sign_in(&acct("work"), &granted, &store, &tokens, &core, NOW).is_ok());
        assert_eq!(form_scope(&tokens, 0), SIGN_IN_SCOPE);
        assert_eq!(store.get(&scope_record_id("work")).as_deref(), Some(colours::SCOPE_COLOURS));
        // Drop the cached access token so the next read refreshes.
        core.lock().unwrap().cache.clear();
        let graph = ColourGraph::new(vec![master_ok()]);
        let p = read_day(&[acct("work")], &store, &tokens, &graph, &core, &links, NOW, NOW, NOW + 3600);
        assert_eq!(form_scope(&tokens, 1), colours::SCOPE_COLOURS);
        assert!(p.accounts[0].colours);
        assert_eq!(p.events[0].category, Some(CategoryOut { name: "Blue team".into(), tone: "preset7", calendar: false }));
        assert_eq!(p.events[1].category, None);
    }

    #[test]
    fn a_reply_that_leaves_out_the_permission_is_recorded_as_calendar_only() {
        let store = Chunked(MemoryBlobs::default());
        let core = Mutex::new(Core::default());
        let granted = super::super::auth::Granted { code: "c".into(), verifier: "v".into(), redirect_uri: "http://localhost:1/auth-callback.html".into(), scope: SIGN_IN_SCOPE };
        let reply = TokenReply::Ok { access: "a".into(), expires_in: 3600, refresh: Some("r".into()), scope: Some("Calendars.Read".into()) };
        let tokens = FakeTokens::new(vec![reply]);
        assert!(complete_sign_in(&acct("work"), &granted, &store, &tokens, &core, NOW).is_ok());
        assert_eq!(store.get(&scope_record_id("work")).as_deref(), Some(SCOPE));
        assert!(!account_has_colours(&store, &mut core.lock().unwrap(), "work"));
    }

    #[test]
    fn an_event_with_no_category_takes_the_calendar_colour_and_a_failed_read_keeps_it_and_the_events() {
        let (store, core) = setup();
        store.set(&scope_record_id("work"), colours::SCOPE_COLOURS);
        let links = Mutex::new(Links::default());
        let tokens = FakeTokens::new(vec![ok_token("a1", Some("refresh-2"))]);
        let teal = GraphReply::Ok(json!({ "color": "lightTeal", "hexColor": "" }));
        let graph = ColourGraph::new(vec![master_ok()]).with_calendar(vec![teal]);
        let read = |at: u64| read_day(&[acct("work")], &store, &tokens, &graph, &core, &links, at, at, at + 3600);
        let p = read(NOW);
        assert_eq!(graph.calendar_calls.get(), 1);
        // The categorised event keeps its category; the plain one takes the calendar colour.
        assert_eq!(p.events[0].category, Some(CategoryOut { name: "Blue team".into(), tone: "preset7", calendar: false }));
        assert_eq!(p.events[1].category, Some(CategoryOut { name: String::new(), tone: "preset5", calendar: true }));
        read(NOW + 10);
        assert_eq!(graph.calendar_calls.get(), 1);
        // Due again: the calendar read fails (and so does the list), the events still read and both colours stay.
        let p = read(NOW + colours::REFRESH_SECS + 5);
        assert_eq!(graph.calendar_calls.get(), 2);
        assert_eq!(p.accounts[0].state, "ok");
        assert_eq!(p.events.len(), 2);
        assert_eq!(p.events[0].category.as_ref().map(|c| c.tone), Some("preset7"));
        assert_eq!(p.events[1].category.as_ref().map(|c| c.tone), Some("preset5"));
    }

    #[test]
    fn a_calendar_only_account_gets_the_calendar_colour_and_never_asks_for_categories() {
        let (store, core) = setup();
        let links = Mutex::new(Links::default());
        let tokens = FakeTokens::new(vec![ok_token("a1", Some("refresh-2"))]);
        let teal = GraphReply::Ok(json!({ "color": "lightTeal", "hexColor": "" }));
        let graph = ColourGraph::new(vec![master_ok()]).with_calendar(vec![teal]);
        let p = read_day(&[acct("work")], &store, &tokens, &graph, &core, &links, NOW, NOW, NOW + 3600);
        assert!(!p.accounts[0].colours);
        assert_eq!(graph.master_calls.get(), 0);
        assert_eq!(graph.calendar_calls.get(), 1);
        assert_eq!(p.events[1].category, Some(CategoryOut { name: String::new(), tone: "preset5", calendar: true }));
    }

    #[test]
    fn a_403_on_the_category_list_still_keeps_the_calendar_colour() {
        let (store, core) = setup();
        store.set(&scope_record_id("work"), colours::SCOPE_COLOURS);
        let links = Mutex::new(Links::default());
        let tokens = FakeTokens::new(vec![ok_token("a1", Some("refresh-2"))]);
        let teal = GraphReply::Ok(json!({ "color": "lightTeal", "hexColor": "" }));
        let graph = ColourGraph::new(vec![GraphReply::Failed("graph-403".into())]).with_master_status(403).with_calendar(vec![teal]);
        let p = read_day(&[acct("work")], &store, &tokens, &graph, &core, &links, NOW, NOW, NOW + 3600);
        assert_eq!(graph.master_calls.get(), 1);
        assert_eq!(p.accounts[0].state, "ok");
        assert!(!p.accounts[0].colours);
        assert_eq!(p.events[0].category, Some(CategoryOut { name: String::new(), tone: "preset5", calendar: true }));
        assert_eq!(p.events[1].category, Some(CategoryOut { name: String::new(), tone: "preset5", calendar: true }));
    }

    #[test]
    fn a_failed_colour_read_keeps_the_last_list_and_waits_before_trying_again() {
        let (store, core) = setup();
        store.set(&scope_record_id("work"), colours::SCOPE_COLOURS);
        let links = Mutex::new(Links::default());
        let tokens = FakeTokens::new(vec![ok_token("a1", Some("refresh-2"))]);
        let graph = ColourGraph::new(vec![master_ok()]);
        let read = |at: u64| read_day(&[acct("work")], &store, &tokens, &graph, &core, &links, at, at, at + 3600);
        let p = read(NOW);
        assert_eq!(graph.master_calls.get(), 1);
        assert_eq!(p.events[0].category.as_ref().map(|c| c.tone), Some("preset7"));
        read(NOW + 10);
        assert_eq!(graph.master_calls.get(), 1);
        // Due again: the read fails, the calendar still reads fine, the colours stay.
        let p = read(NOW + colours::REFRESH_SECS + 5);
        assert_eq!(graph.master_calls.get(), 2);
        assert_eq!(p.accounts[0].state, "ok");
        assert_eq!(p.events[0].category.as_ref().map(|c| c.tone), Some("preset7"));
        read(NOW + colours::REFRESH_SECS + 10);
        assert_eq!(graph.master_calls.get(), 2);
        let p = read(NOW + colours::REFRESH_SECS + 5 + colours::RETRY_SECS + 1);
        assert_eq!(graph.master_calls.get(), 3);
        assert_eq!(p.events[0].category.as_ref().map(|c| c.tone), Some("preset7"));
    }

    #[test]
    fn a_refused_colours_refresh_falls_back_to_calendar_only_and_keeps_the_account() {
        for dead in [TokenReply::Rejected("token-invalid_grant".into()), TokenReply::Refused("token-consent_required".into())] {
            let (store, core) = setup();
            store.set(&scope_record_id("work"), colours::SCOPE_COLOURS);
            let links = Mutex::new(Links::default());
            let tokens = FakeTokens::new(vec![dead, ok_token("a1", Some("refresh-2"))]);
            let graph = ColourGraph::new(vec![master_ok()]);
            let p = read_day(&[acct("work")], &store, &tokens, &graph, &core, &links, NOW, NOW, NOW + 3600);
            assert_eq!(tokens.calls.get(), 2);
            assert_eq!(form_scope(&tokens, 0), colours::SCOPE_COLOURS);
            assert_eq!(form_scope(&tokens, 1), SCOPE);
            assert_eq!(p.accounts[0].state, "ok");
            assert!(!p.accounts[0].colours);
            assert_eq!(store.get(&scope_record_id("work")).as_deref(), Some(SCOPE));
            assert!(store.get("work").is_some());
            assert_eq!(graph.master_calls.get(), 0);
        }
    }

    #[test]
    fn a_calendar_refresh_that_is_rejected_still_signs_out_after_one_attempt() {
        let (store, core) = setup();
        let links = Mutex::new(Links::default());
        let tokens = FakeTokens::new(vec![TokenReply::Rejected("token-invalid_grant".into())]);
        let graph = ColourGraph::new(vec![]);
        let p = read_day(&[acct("work")], &store, &tokens, &graph, &core, &links, NOW, NOW, NOW + 3600);
        assert_eq!(tokens.calls.get(), 1);
        assert_eq!(p.accounts[0].state, "needs-sign-in");
    }

    #[test]
    fn a_401_on_the_category_read_clears_the_colours_and_stops_the_reads() {
        let (store, core) = setup();
        store.set(&scope_record_id("work"), colours::SCOPE_COLOURS);
        let links = Mutex::new(Links::default());
        let tokens = FakeTokens::new(vec![ok_token("a1", Some("refresh-2"))]);
        let graph = ColourGraph::new(vec![master_ok(), GraphReply::Unauthorized]);
        let read = |at: u64| read_day(&[acct("work")], &store, &tokens, &graph, &core, &links, at, at, at + 3600);
        assert!(read(NOW).accounts[0].colours);
        let p = read(NOW + colours::REFRESH_SECS + 5);
        assert_eq!(graph.master_calls.get(), 2);
        assert!(!p.accounts[0].colours);
        assert!(p.events.iter().all(|e| e.category.is_none()));
        assert_eq!(store.get(&scope_record_id("work")).as_deref(), Some(SCOPE));
        assert!(core.lock().unwrap().palettes.values().all(|p| p.entries.is_empty()));
        read(NOW + 2 * colours::REFRESH_SECS);
        assert_eq!(graph.master_calls.get(), 2);
    }

    #[test]
    fn an_unreadable_permission_record_keeps_the_last_answer_or_stays_quiet() {
        let (store, core) = setup();
        let mut c = core.lock().unwrap();
        c.has_colours.insert("work".into(), true);
        assert_eq!(colours_known(&store, &mut c, "work"), Some(true));
        drop(c);
        let flaky = FlakySecrets { inner: Chunked(MemoryBlobs::default()), fail_set: Cell::new(false), fail_get: Cell::new(true) };
        let mut c = Core::default();
        assert_eq!(colours_known(&flaky, &mut c, "other"), None);
        assert!(!account_has_colours(&flaky, &mut c, "other"));
    }

    #[test]
    fn signing_out_forgets_the_permission_record() {
        let (store, core) = setup();
        let links = Mutex::new(Links::default());
        store.set(&scope_record_id("work"), colours::SCOPE_COLOURS);
        assert!(account_has_colours(&store, &mut core.lock().unwrap(), "work"));
        sign_out("work", &store, &core, &links);
        assert_eq!(store.get(&scope_record_id("work")), None);
        assert!(!account_has_colours(&store, &mut core.lock().unwrap(), "work"));
        assert!(core.lock().unwrap().palettes.is_empty());
    }

    fn reasons(p: &MeetPayload) -> Vec<Option<&str>> {
        p.accounts.iter().map(|a| a.reason.as_deref()).collect()
    }

    #[test]
    fn graph_failures_carry_their_reason_into_the_payload() {
        for (reply, want) in [
            (GraphReply::Failed("graph-403-ErrorAccessDenied".into()), "graph-403-ErrorAccessDenied"),
            (GraphReply::Transient("graph-429".into()), "graph-429"),
            (GraphReply::Transient("graph-network".into()), "graph-network"),
            (GraphReply::Failed("graph-body".into()), "graph-body"),
        ] {
            let (store, core) = setup();
            let links = Mutex::new(Links::default());
            core.lock().unwrap().cache.insert("work".into(), Cached { access: "c".into(), expires_at: NOW + 600 });
            let t = FakeTokens::new(vec![]);
            let g = FakeGraph::new(vec![reply]);
            let p = read_next(&[acct("work")], &store, &t, &g, &core, &links, NOW);
            assert_eq!(p.accounts[0].state, "unavailable");
            assert_eq!(reasons(&p), vec![Some(want)]);
            let text = serde_json::to_string(&p).unwrap();
            assert!(text.contains(&format!("\"reason\":\"{want}\"")), "{text}");
        }
    }

    #[test]
    fn a_second_401_reports_graph_401() {
        let (store, core) = setup();
        let links = Mutex::new(Links::default());
        let t = FakeTokens::new(vec![ok_token("a1", None), ok_token("a2", None)]);
        let g = FakeGraph::new(vec![GraphReply::Unauthorized, GraphReply::Unauthorized]);
        let p = read_next(&[acct("work")], &store, &t, &g, &core, &links, NOW);
        assert_eq!(reasons(&p), vec![Some("graph-401")]);
    }

    #[test]
    fn token_failures_carry_their_reason() {
        let (store, core) = setup();
        let links = Mutex::new(Links::default());
        let t = FakeTokens::new(vec![TokenReply::Transient("token-network".into())]);
        let g = FakeGraph::new(vec![]);
        let p = read_next(&[acct("work")], &store, &t, &g, &core, &links, NOW);
        assert_eq!(p.accounts[0].state, "unavailable");
        assert_eq!(reasons(&p), vec![Some("token-network")]);
    }

    #[test]
    fn a_healthy_account_has_no_reason_and_the_payload_has_no_reason_key() {
        let (store, core) = setup();
        let links = Mutex::new(Links::default());
        let t = FakeTokens::new(vec![ok_token("a", None)]);
        let g = FakeGraph::new(vec![GraphReply::Ok(body("A", "1"))]);
        let p = read_next(&[acct("work")], &store, &t, &g, &core, &links, NOW);
        assert_eq!(reasons(&p), vec![None]);
        assert!(!serde_json::to_string(&p).unwrap().contains("reason"));
    }

    #[test]
    fn an_unwritable_store_reports_store_write() {
        let store = FlakySecrets { inner: Chunked(MemoryBlobs::default()), fail_set: Cell::new(false), fail_get: Cell::new(false) };
        store.set("work", "refresh-1");
        store.fail_set.set(true);
        let core = Mutex::new(Core::default());
        let links = Mutex::new(Links::default());
        let t = FakeTokens::new(vec![ok_token("new", Some("refresh-2"))]);
        let g = FakeGraph::new(vec![]);
        let p = read_next(&[acct("work")], &store, &t, &g, &core, &links, NOW);
        assert_eq!(reasons(&p), vec![Some("store-write")]);
    }

    #[test]
    fn a_failed_store_read_is_unavailable_with_store_read_and_keeps_the_token() {
        let store = FlakySecrets { inner: Chunked(MemoryBlobs::default()), fail_set: Cell::new(false), fail_get: Cell::new(false) };
        store.set("work", "refresh-1");
        store.fail_get.set(true);
        let core = Mutex::new(Core::default());
        core.lock().unwrap().cache.insert("work".into(), Cached { access: "c".into(), expires_at: NOW + 6000 });
        let links = Mutex::new(Links::default());
        let t = FakeTokens::new(vec![]);
        let g = FakeGraph::new(vec![]);
        let p = read_next(&[acct("work")], &store, &t, &g, &core, &links, NOW);
        assert_eq!(p.accounts[0].state, "unavailable");
        assert_eq!(reasons(&p), vec![Some("store-read")]);
        assert_eq!(t.calls.get() + g.calls.get(), 0);
        // Nothing was deleted: once reads work again the account reads normally.
        store.fail_get.set(false);
        assert_eq!(store.get("work").as_deref(), Some("refresh-1"));
        let g = FakeGraph::new(vec![GraphReply::Ok(body("A", "1"))]);
        let p = read_next(&[acct("work")], &store, &t, &g, &core, &links, NOW + 5);
        assert_eq!(p.accounts[0].state, "ok");
    }

    #[test]
    fn a_missing_store_entry_is_signed_out_with_no_reason() {
        let store = Chunked(MemoryBlobs::default());
        let core = Mutex::new(Core::default());
        let links = Mutex::new(Links::default());
        let t = FakeTokens::new(vec![]);
        let g = FakeGraph::new(vec![]);
        let p = read_next(&[acct("work")], &store, &t, &g, &core, &links, NOW);
        assert_eq!(p.accounts[0].state, "signed-out");
        assert_eq!(reasons(&p), vec![None]);
    }

    #[test]
    fn a_log_line_is_queued_only_on_a_change() {
        let (store, core) = setup();
        let links = Mutex::new(Links::default());
        core.lock().unwrap().cache.insert("work".into(), Cached { access: "c".into(), expires_at: NOW + 6000 });
        let t = FakeTokens::new(vec![]);
        let g = FakeGraph::new(vec![
            GraphReply::Ok(body("A", "1")),
            GraphReply::Ok(body("A", "1")),
            GraphReply::Failed("graph-403-ErrorAccessDenied".into()),
            GraphReply::Failed("graph-403-ErrorAccessDenied".into()),
            GraphReply::Ok(body("A", "1")),
        ]);
        for n in 0..5 {
            read_next(&[acct("work")], &store, &t, &g, &core, &links, NOW + n);
        }
        assert_eq!(
            core.lock().unwrap().log_lines,
            vec![
                "2026-11-12T05:00:00Z work start ok none\n".to_string(),
                "2026-11-12T05:00:02Z work ok unavailable graph-403-ErrorAccessDenied\n".to_string(),
                "2026-11-12T05:00:04Z work unavailable ok none\n".to_string(),
            ]
        );
    }

    #[test]
    fn a_failed_redemption_reports_and_logs_its_reason() {
        let store = Chunked(MemoryBlobs::default());
        let core = Mutex::new(Core::default());
        let granted = super::super::auth::Granted { code: "c".into(), verifier: "v".into(), redirect_uri: "http://localhost:1/auth-callback.html".into(), scope: SCOPE };
        let t = FakeTokens::new(vec![TokenReply::Refused("token-400-65001".into())]);
        assert_eq!(complete_sign_in(&acct("work"), &granted, &store, &t, &core, NOW), Err("token-400-65001".to_string()));
        let t = FakeTokens::new(vec![TokenReply::Transient("token-network".into())]);
        assert_eq!(complete_sign_in(&acct("work"), &granted, &store, &t, &core, NOW), Err("token-network".to_string()));
        let flaky = FlakySecrets { inner: Chunked(MemoryBlobs::default()), fail_set: Cell::new(true), fail_get: Cell::new(false) };
        let t = FakeTokens::new(vec![ok_token("acc", Some("ref"))]);
        assert_eq!(complete_sign_in(&acct("work"), &granted, &flaky, &t, &core, NOW), Err("store-write".to_string()));
        let lines = core.lock().unwrap().log_lines.clone();
        assert_eq!(lines[0], "2026-11-12T05:00:00Z work start sign-in-failed token-400-65001\n");
        assert_eq!(lines[1], "2026-11-12T05:00:00Z work sign-in-failed sign-in-failed token-network\n");
        assert_eq!(lines[2], "2026-11-12T05:00:00Z work sign-in-failed sign-in-failed store-write\n");
    }

    #[test]
    fn a_hostile_reason_never_reaches_the_payload_or_the_log() {
        let (store, core) = setup();
        let links = Mutex::new(Links::default());
        core.lock().unwrap().cache.insert("work".into(), Cached { access: "c".into(), expires_at: NOW + 600 });
        let t = FakeTokens::new(vec![]);
        let g = FakeGraph::new(vec![GraphReply::Failed("graph-403-https://example.test/?a=b@c".into())]);
        let p = read_next(&[acct("work")], &store, &t, &g, &core, &links, NOW);
        assert_eq!(reasons(&p), vec![None]);
        assert!(core.lock().unwrap().log_lines[0].ends_with(" none\n"));
    }

    // Section: blocking fakes. Each lets a test hold a read inside the network call.

    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::{Condvar, Mutex as StdMutex};
    use std::time::Duration;

    /// A door a fake network call waits at until the test opens it.
    #[derive(Default)]
    struct Gate {
        state: StdMutex<(bool, bool)>,
        cv: Condvar,
    }
    impl Gate {
        /// Called by the fake: say a call arrived, then wait for the door to open.
        fn pass(&self) {
            let mut st = self.state.lock().unwrap();
            st.0 = true;
            self.cv.notify_all();
            let (st, timeout) = self.cv.wait_timeout_while(st, Duration::from_secs(20), |s| !s.1).unwrap();
            drop(st);
            assert!(!timeout.timed_out(), "gate never opened");
        }
        /// Called by the test: wait until a call is inside the fake.
        fn wait_entered(&self) {
            let st = self.state.lock().unwrap();
            let (st, timeout) = self.cv.wait_timeout_while(st, Duration::from_secs(20), |s| !s.0).unwrap();
            drop(st);
            assert!(!timeout.timed_out(), "no call arrived");
        }
        fn open(&self) {
            self.state.lock().unwrap().1 = true;
            self.cv.notify_all();
        }
    }

    struct SyncTokens<'a> {
        replies: StdMutex<Vec<TokenReply>>,
        calls: AtomicUsize,
        gate: Option<&'a Gate>,
    }
    impl TokenClient for SyncTokens<'_> {
        fn post(&self, _tenant: &str, _form: &[(&str, &str)]) -> TokenReply {
            self.calls.fetch_add(1, Ordering::SeqCst);
            if let Some(g) = self.gate {
                g.pass();
            }
            let mut r = self.replies.lock().unwrap();
            if r.is_empty() {
                TokenReply::Transient("token-503".into())
            } else {
                r.remove(0)
            }
        }
    }

    struct SyncGraph<'a> {
        replies: StdMutex<Vec<GraphReply>>,
        calls: AtomicUsize,
        seen_access: StdMutex<Vec<String>>,
        gate: Option<&'a Gate>,
    }
    impl<'a> SyncGraph<'a> {
        fn new(replies: Vec<GraphReply>, gate: Option<&'a Gate>) -> Self {
            SyncGraph { replies: StdMutex::new(replies), calls: AtomicUsize::new(0), seen_access: StdMutex::new(vec![]), gate }
        }
    }
    impl GraphClient for SyncGraph<'_> {
        fn calendar_view(&self, access: &str, _start: &str, _end: &str) -> GraphReply {
            self.calls.fetch_add(1, Ordering::SeqCst);
            self.seen_access.lock().unwrap().push(access.to_string());
            if let Some(g) = self.gate {
                g.pass();
            }
            let mut r = self.replies.lock().unwrap();
            if r.is_empty() {
                GraphReply::Transient("graph-503".into())
            } else {
                r.remove(0)
            }
        }
    }

    fn no_tokens() -> SyncTokens<'static> {
        SyncTokens { replies: StdMutex::new(vec![]), calls: AtomicUsize::new(0), gate: None }
    }

    #[test]
    fn sign_out_and_join_complete_while_a_read_is_blocked_in_graph() {
        let (store, core) = setup();
        let links = Mutex::new(Links::default());
        core.lock().unwrap().cache.insert("work".into(), Cached { access: "c".into(), expires_at: NOW + 6000 });
        // A first read puts a join key in the map and a last-good list in the core.
        let first = SyncGraph::new(vec![GraphReply::Ok(body("First", "f"))], None);
        read_next(&[acct("work")], &store, &no_tokens(), &first, &core, &links, NOW);
        let gate = Gate::default();
        let blocked = SyncGraph::new(vec![GraphReply::Ok(body("Second", "s"))], Some(&gate));
        let payload = std::thread::scope(|sc| {
            let h = sc.spawn(|| read_next(&[acct("work")], &store, &no_tokens(), &blocked, &core, &links, NOW + 10));
            gate.wait_entered();
            // The read is inside Graph. Both of these must finish with the gate still shut.
            assert!(lookup_link(&links, "1-0").unwrap().starts_with("https://teams.microsoft.com/"));
            sign_out("work", &store, &core, &links);
            gate.open();
            h.join().unwrap()
        });
        assert_eq!(store.get("work"), None);
        assert_eq!(payload.accounts[0].state, "signed-out");
        assert!(payload.meetings.is_empty());
        let c = core.lock().unwrap();
        assert!(c.cache.is_empty(), "a late read restored the access token");
        assert!(c.last.is_empty(), "a late read restored the last-good list");
        assert!(c.pending.is_empty());
        // Only the first read logged; the discarded one logged nothing.
        assert_eq!(c.log_lines.len(), 1);
    }

    #[test]
    fn sign_in_completes_while_a_read_is_blocked_and_the_late_read_changes_nothing() {
        let (store, core) = setup();
        let links = Mutex::new(Links::default());
        core.lock().unwrap().cache.insert("work".into(), Cached { access: "old".into(), expires_at: NOW + 6000 });
        let gate = Gate::default();
        let blocked = SyncGraph::new(vec![GraphReply::Ok(body("Stale", "s"))], Some(&gate));
        let granted = super::super::auth::Granted { code: "c".into(), verifier: "v".into(), redirect_uri: "http://localhost:1/auth-callback.html".into(), scope: SCOPE };
        let payload = std::thread::scope(|sc| {
            let h = sc.spawn(|| read_next(&[acct("work")], &store, &no_tokens(), &blocked, &core, &links, NOW));
            gate.wait_entered();
            sign_out("work", &store, &core, &links);
            let t = FakeTokens::new(vec![ok_token("acc-new", Some("ref-new"))]);
            assert!(complete_sign_in(&acct("work"), &granted, &store, &t, &core, NOW + 1).is_ok());
            gate.open();
            h.join().unwrap()
        });
        assert!(payload.meetings.is_empty());
        assert_eq!(store.get("work").as_deref(), Some("ref-new"));
        let c = core.lock().unwrap();
        assert_eq!(c.cache.get("work").unwrap().access, "acc-new");
        assert!(c.last.is_empty(), "the read that began before the sign-in wrote its list");
        // The only line is the sign-in's own; the stale read recorded no state.
        assert_eq!(c.log_lines.len(), 1);
        assert!(c.log_lines[0].contains(" signed-in "));
    }

    #[test]
    fn sign_out_completes_while_a_read_is_blocked_in_the_token_request() {
        let (store, core) = setup();
        let links = Mutex::new(Links::default());
        let gate = Gate::default();
        let t = SyncTokens { replies: StdMutex::new(vec![ok_token("new", Some("refresh-2"))]), calls: AtomicUsize::new(0), gate: Some(&gate) };
        let g = SyncGraph::new(vec![GraphReply::Ok(body("A", "1"))], None);
        std::thread::scope(|sc| {
            let h = sc.spawn(|| read_next(&[acct("work")], &store, &t, &g, &core, &links, NOW));
            gate.wait_entered();
            sign_out("work", &store, &core, &links);
            gate.open();
            h.join().unwrap();
        });
        // The rotated token and the access token of a signed-out account are not kept.
        assert_eq!(store.get("work"), None);
        let c = core.lock().unwrap();
        assert!(c.cache.is_empty() && c.pending.is_empty() && c.last.is_empty());
        assert_eq!(g.calls.load(Ordering::SeqCst), 0);
    }

    /// Wait until `n` holders have a handle on the account's turn lock (the core's own, the
    /// read inside the token request, and a read queued behind it).
    fn wait_for_turn_holders(core: &Mutex<Core>, id: &str, n: usize) {
        let until = std::time::Instant::now() + Duration::from_secs(20);
        loop {
            let held = core.lock().unwrap().flights.get(id).map(Arc::strong_count).unwrap_or(0);
            if held >= n {
                return;
            }
            assert!(std::time::Instant::now() < until, "second read never reached the turn lock");
            std::thread::sleep(Duration::from_millis(2));
        }
    }

    #[test]
    fn two_concurrent_reads_cause_one_refresh() {
        let (store, core) = setup();
        let links = Mutex::new(Links::default());
        let gate = Gate::default();
        let t = SyncTokens { replies: StdMutex::new(vec![ok_token("new", Some("refresh-2"))]), calls: AtomicUsize::new(0), gate: Some(&gate) };
        let g = SyncGraph::new(vec![GraphReply::Ok(body("A", "1")), GraphReply::Ok(body("A", "1"))], None);
        let (p1, p2) = std::thread::scope(|sc| {
            let h1 = sc.spawn(|| read_next(&[acct("work")], &store, &t, &g, &core, &links, NOW));
            gate.wait_entered();
            let h2 = sc.spawn(|| read_next(&[acct("work")], &store, &t, &g, &core, &links, NOW));
            // Rendezvous: the second read has passed its own look (no cache) and holds the
            // turn lock handle, queued behind the first, which is inside the token request.
            wait_for_turn_holders(&core, "work", 3);
            gate.open();
            (h1.join().unwrap(), h2.join().unwrap())
        });
        assert_eq!(t.calls.load(Ordering::SeqCst), 1, "the rotating refresh token was spent twice");
        assert_eq!(p1.accounts[0].state, "ok");
        assert_eq!(p2.accounts[0].state, "ok");
        assert_eq!(g.calls.load(Ordering::SeqCst), 2);
        assert_eq!(*g.seen_access.lock().unwrap(), vec!["new".to_string(), "new".to_string()]);
        assert_eq!(store.get("work").as_deref(), Some("refresh-2"));
    }

    /// Answers 401 to every call with the stale token, but only once two such calls are in
    /// flight at the same time; any other token gets a calendar.
    struct StaleThenFresh {
        stale_calls: AtomicUsize,
        fresh_calls: AtomicUsize,
    }
    impl GraphClient for StaleThenFresh {
        fn calendar_view(&self, access: &str, _s: &str, _e: &str) -> GraphReply {
            if access == "stale" {
                self.stale_calls.fetch_add(1, Ordering::SeqCst);
                GraphReply::Unauthorized
            } else {
                self.fresh_calls.fetch_add(1, Ordering::SeqCst);
                GraphReply::Ok(body("A", "1"))
            }
        }
    }

    #[test]
    fn two_concurrent_reads_after_a_401_cause_one_forced_refresh() {
        let (store, core) = setup();
        let links = Mutex::new(Links::default());
        core.lock().unwrap().cache.insert("work".into(), Cached { access: "stale".into(), expires_at: NOW + 6000 });
        let t = SyncTokens { replies: StdMutex::new(vec![ok_token("fresh", None)]), calls: AtomicUsize::new(0), gate: None };
        let g = StaleThenFresh { stale_calls: AtomicUsize::new(0), fresh_calls: AtomicUsize::new(0) };
        let (p1, p2) = std::thread::scope(|sc| {
            let h1 = sc.spawn(|| read_next(&[acct("work")], &store, &t, &g, &core, &links, NOW));
            let h2 = sc.spawn(|| read_next(&[acct("work")], &store, &t, &g, &core, &links, NOW));
            (h1.join().unwrap(), h2.join().unwrap())
        });
        assert_eq!(p1.accounts[0].state, "ok");
        assert_eq!(p2.accounts[0].state, "ok");
        // The account's reads take turns, so only the first one meets the stale token; the
        // second finds the refreshed one in the cache.
        assert_eq!(g.stale_calls.load(Ordering::SeqCst), 1);
        assert_eq!(t.calls.load(Ordering::SeqCst), 1, "the forced refresh ran twice");
        assert_eq!(g.fresh_calls.load(Ordering::SeqCst), 2);
    }

    #[test]
    fn a_day_read_that_finishes_after_sign_out_changes_nothing() {
        let (store, core) = setup();
        let links = Mutex::new(Links::default());
        core.lock().unwrap().cache.insert("work".into(), Cached { access: "c".into(), expires_at: NOW + 6000 });
        let gate = Gate::default();
        let g = SyncGraph::new(vec![GraphReply::Ok(body("Late", "l"))], Some(&gate));
        let (from, to) = (NOW - 3600, NOW + 3600);
        let payload = std::thread::scope(|sc| {
            let h = sc.spawn(|| read_day(&[acct("work")], &store, &no_tokens(), &g, &core, &links, NOW, from, to));
            gate.wait_entered();
            sign_out("work", &store, &core, &links);
            gate.open();
            h.join().unwrap()
        });
        assert_eq!(payload.accounts[0].state, "signed-out");
        assert!(payload.events.is_empty());
        assert!(lookup_link(&links, "d1-0").is_none());
        let c = core.lock().unwrap();
        assert!(c.cache.is_empty() && c.log_lines.is_empty());
    }

    /// A secret store that can be shared across threads, with writes that can be switched off.
    struct SyncFlaky {
        inner: Chunked<MemoryBlobs>,
        fail_set: std::sync::atomic::AtomicBool,
    }
    impl SecretStore for SyncFlaky {
        fn fetch(&self, id: &str) -> Fetch<String> {
            self.inner.fetch(id)
        }
        fn set(&self, id: &str, value: &str) -> bool {
            !self.fail_set.load(Ordering::SeqCst) && self.inner.set(id, value)
        }
        fn delete(&self, id: &str) {
            self.inner.delete(id)
        }
    }

    fn sync_flaky(fail_set: bool) -> SyncFlaky {
        let s = SyncFlaky { inner: Chunked(MemoryBlobs::default()), fail_set: std::sync::atomic::AtomicBool::new(false) };
        s.set("work", "refresh-1");
        s.fail_set.store(fail_set, Ordering::SeqCst);
        s
    }

    /// Both accounts have a valid cached token and a first read has published their links.
    fn two_accounts_with_links() -> (Chunked<MemoryBlobs>, Mutex<Core>, Mutex<Links>, MeetPayload) {
        let store = Chunked(MemoryBlobs::default());
        store.set("work", "r1");
        store.set("second", "r2");
        let core = Mutex::new(Core::default());
        {
            let mut c = core.lock().unwrap();
            c.cache.insert("work".into(), Cached { access: "ca".into(), expires_at: NOW + 6000 });
            c.cache.insert("second".into(), Cached { access: "cb".into(), expires_at: NOW + 6000 });
        }
        let links = Mutex::new(Links::default());
        let g = ByAccess { gate: None, bodies: vec![("ca".into(), body("Work one", "w1")), ("cb".into(), body("Second one", "s1"))] };
        let p = read_next(&[acct("work"), acct("second")], &store, &no_tokens(), &g, &core, &links, NOW);
        assert_eq!(p.meetings.len(), 2);
        (store, core, links, p)
    }

    /// Calendar by access token; the call for one token can be held at a gate.
    struct ByAccess<'a> {
        gate: Option<(&'a str, &'a Gate)>,
        bodies: Vec<(String, Value)>,
    }
    impl GraphClient for ByAccess<'_> {
        fn calendar_view(&self, access: &str, _s: &str, _e: &str) -> GraphReply {
            if let Some((who, gate)) = self.gate {
                if who == access {
                    gate.pass();
                }
            }
            match self.bodies.iter().find(|(a, _)| a == access) {
                Some((_, b)) => GraphReply::Ok(b.clone()),
                None => GraphReply::Failed("graph-400".into()),
            }
        }
    }

    #[test]
    fn a_read_blocked_on_a_second_account_cannot_publish_a_signed_out_accounts_meetings() {
        let (store, core, links, first) = two_accounts_with_links();
        let old_work = first.meetings.iter().find(|m| m.account_id == "work").unwrap().key.clone();
        let old_second = first.meetings.iter().find(|m| m.account_id == "second").unwrap().key.clone();
        let gate = Gate::default();
        // The work account's read finishes at once; the second account's is held in Graph.
        let g = ByAccess { gate: Some(("cb", &gate)), bodies: vec![("ca".into(), body("Work one", "w1")), ("cb".into(), body("Second one", "s1"))] };
        let payload = std::thread::scope(|sc| {
            let h = sc.spawn(|| read_next(&[acct("work"), acct("second")], &store, &no_tokens(), &g, &core, &links, NOW + 10));
            gate.wait_entered();
            sign_out("work", &store, &core, &links);
            // Links already published stop working at once, before the held read returns.
            assert!(lookup_link(&links, &old_work).is_none());
            gate.open();
            h.join().unwrap()
        });
        assert!(payload.meetings.iter().all(|m| m.account_id != "work"), "a signed-out account was listed");
        assert_eq!(payload.meetings.len(), 1);
        assert_eq!(payload.accounts[0].state, "signed-out");
        assert_eq!(payload.accounts[1].state, "ok");
        // Neither the old key nor any key of the new map reaches the signed-out account.
        assert!(lookup_link(&links, &old_work).is_none());
        let guard = links.lock().unwrap();
        assert!(guard.map.values().all(|(account, _)| account != "work"));
        assert_eq!(guard.map.len(), 1);
        drop(guard);
        assert!(lookup_link(&links, &payload.meetings[0].key).is_some());
        assert!(lookup_link(&links, &old_second).is_none(), "the old map is replaced by the new read");
    }

    #[test]
    fn a_day_read_blocked_on_a_second_account_cannot_publish_a_signed_out_accounts_events() {
        let (store, core, links, _) = two_accounts_with_links();
        let (from, to) = (NOW - 3600, NOW + 7200);
        let bodies = vec![("ca".to_string(), body("Work one", "w1")), ("cb".to_string(), body("Second one", "s1"))];
        let first = read_day(&[acct("work"), acct("second")], &store, &no_tokens(), &ByAccess { gate: None, bodies: bodies.clone() }, &core, &links, NOW, from, to);
        let old_work = first.events.iter().find(|e| e.account_id == "work").unwrap().key.clone();
        assert!(lookup_link(&links, &old_work).is_some());
        let gate = Gate::default();
        let g = ByAccess { gate: Some(("cb", &gate)), bodies };
        let payload = std::thread::scope(|sc| {
            let h = sc.spawn(|| read_day(&[acct("work"), acct("second")], &store, &no_tokens(), &g, &core, &links, NOW + 10, from, to));
            gate.wait_entered();
            sign_out("work", &store, &core, &links);
            assert!(lookup_link(&links, &old_work).is_none());
            gate.open();
            h.join().unwrap()
        });
        assert!(payload.events.iter().all(|e| e.account_id != "work"));
        assert_eq!(payload.events.len(), 1);
        assert_eq!(payload.accounts[0].state, "signed-out");
        let guard = links.lock().unwrap();
        assert!(guard.day_map.values().all(|(account, _)| account != "work"));
        drop(guard);
        assert!(lookup_link(&links, &old_work).is_none());
        assert!(lookup_link(&links, &payload.events[0].key).is_some());
    }

    #[test]
    fn a_discarded_read_after_a_new_sign_in_reports_ok_stale_with_the_last_good_list() {
        let (store, core) = setup();
        let links = Mutex::new(Links::default());
        core.lock().unwrap().cache.insert("work".into(), Cached { access: "c".into(), expires_at: NOW + 6000 });
        // A good read leaves a last-good list.
        let first = SyncGraph::new(vec![GraphReply::Ok(body("Kept", "k"))], None);
        read_next(&[acct("work")], &store, &no_tokens(), &first, &core, &links, NOW);
        let gate = Gate::default();
        let blocked = SyncGraph::new(vec![GraphReply::Ok(body("Late", "l"))], Some(&gate));
        let granted = super::super::auth::Granted { code: "c".into(), verifier: "v".into(), redirect_uri: "http://localhost:1/auth-callback.html".into(), scope: SCOPE };
        let payload = std::thread::scope(|sc| {
            let h = sc.spawn(|| read_next(&[acct("work")], &store, &no_tokens(), &blocked, &core, &links, NOW + 10));
            gate.wait_entered();
            // A new sign-in (no sign-out) changes the generation but leaves the last list.
            let t = FakeTokens::new(vec![ok_token("acc-new", Some("ref-new"))]);
            assert!(complete_sign_in(&acct("work"), &granted, &store, &t, &core, NOW + 11).is_ok());
            gate.open();
            h.join().unwrap()
        });
        assert_eq!(payload.accounts[0].state, "ok", "a discarded read must not flash unavailable");
        assert!(payload.stale);
        assert_eq!(payload.meetings.len(), 1);
        assert_eq!(payload.meetings[0].title, "Kept");
    }

    #[test]
    fn a_stale_read_never_rewrites_the_store_with_a_rotated_token() {
        let (store, core) = setup();
        let links = Mutex::new(Links::default());
        let gate = Gate::default();
        let t = SyncTokens { replies: StdMutex::new(vec![ok_token("new", Some("refresh-2"))]), calls: AtomicUsize::new(0), gate: Some(&gate) };
        let g = SyncGraph::new(vec![], None);
        std::thread::scope(|sc| {
            let h = sc.spawn(|| read_next(&[acct("work")], &store, &t, &g, &core, &links, NOW));
            gate.wait_entered();
            sign_out("work", &store, &core, &links);
            gate.open();
            h.join().unwrap();
        });
        // The signed-out account's token stays deleted; the reply's rotated token is dropped.
        assert_eq!(store.get("work"), None);
        let c = core.lock().unwrap();
        assert!(c.pending.is_empty() && c.cache.is_empty());
    }

    #[test]
    fn a_failed_store_write_racing_sign_out_leaves_no_pending_token() {
        let store = sync_flaky(false);
        let core = Mutex::new(Core::default());
        let links = Mutex::new(Links::default());
        let gate = Gate::default();
        let t = SyncTokens { replies: StdMutex::new(vec![ok_token("new", Some("refresh-2"))]), calls: AtomicUsize::new(0), gate: Some(&gate) };
        let g = SyncGraph::new(vec![], None);
        std::thread::scope(|sc| {
            let h = sc.spawn(|| read_next(&[acct("work")], &store, &t, &g, &core, &links, NOW));
            gate.wait_entered();
            // Writes start failing, and the account signs out, while the request is out.
            store.fail_set.store(true, Ordering::SeqCst);
            sign_out("work", &store, &core, &links);
            gate.open();
            h.join().unwrap();
        });
        assert_eq!(store.inner.get("work"), None);
        let c = core.lock().unwrap();
        assert!(c.pending.is_empty(), "a stale read parked a rotated token");
        assert!(c.cache.is_empty());
    }

    #[test]
    fn a_reader_queued_on_the_turn_lock_when_sign_out_happens_neither_refreshes_nor_writes() {
        let (store, core) = setup();
        let links = Mutex::new(Links::default());
        let gate = Gate::default();
        let t = SyncTokens { replies: StdMutex::new(vec![ok_token("new", Some("refresh-2")), ok_token("newer", Some("refresh-3"))]), calls: AtomicUsize::new(0), gate: Some(&gate) };
        let g = SyncGraph::new(vec![], None);
        let (p1, p2) = std::thread::scope(|sc| {
            let h1 = sc.spawn(|| read_next(&[acct("work")], &store, &t, &g, &core, &links, NOW));
            gate.wait_entered();
            let h2 = sc.spawn(|| read_next(&[acct("work")], &store, &t, &g, &core, &links, NOW));
            wait_for_turn_holders(&core, "work", 3);
            sign_out("work", &store, &core, &links);
            gate.open();
            (h1.join().unwrap(), h2.join().unwrap())
        });
        assert_eq!(t.calls.load(Ordering::SeqCst), 1, "the queued reader spent a refresh token after sign-out");
        assert_eq!(store.get("work"), None);
        assert_eq!(g.calls.load(Ordering::SeqCst), 0);
        assert_eq!(p1.accounts[0].state, "signed-out");
        assert_eq!(p2.accounts[0].state, "signed-out");
        let c = core.lock().unwrap();
        assert!(c.cache.is_empty() && c.pending.is_empty() && c.last.is_empty());
    }

    // Section: bounded reads, one account at a time, and the log details

    struct PerAccessGraph<'a> {
        gate: &'a Gate,
        slow_access: &'a str,
    }
    impl GraphClient for PerAccessGraph<'_> {
        fn calendar_view(&self, access: &str, _s: &str, _e: &str) -> GraphReply {
            if access == self.slow_access {
                self.gate.pass();
            }
            GraphReply::Ok(body("Fast meeting", access))
        }
    }

    #[test]
    fn a_blocked_account_does_not_hold_up_the_other_ones_meetings() {
        let store = Chunked(MemoryBlobs::default());
        store.set("slow", "r1");
        store.set("fast", "r2");
        let core = Mutex::new(Core::default());
        let links = Mutex::new(Links::default());
        core.lock().unwrap().cache.insert("slow".into(), Cached { access: "s".into(), expires_at: NOW + 6000 });
        core.lock().unwrap().cache.insert("fast".into(), Cached { access: "f".into(), expires_at: NOW + 6000 });
        let accounts = [acct("slow"), acct("fast")];
        let gate = Gate::default();
        let graph = PerAccessGraph { gate: &gate, slow_access: "s" };
        std::thread::scope(|sc| {
            let slow = sc.spawn(|| read_next_only(&accounts, &store, &no_tokens(), &graph, &core, &links, NOW, Only::One("slow")));
            gate.wait_entered();
            // The slow account is stuck in Graph. The fast one answers anyway.
            let p = read_next_only(&accounts, &store, &no_tokens(), &graph, &core, &links, NOW, Only::One("fast"));
            assert_eq!(p.meetings.len(), 1);
            assert_eq!(p.meetings[0].account_id, "fast");
            assert_eq!(p.accounts[0].state, "checking");
            assert_eq!(p.accounts[1].state, "ok");
            gate.open();
            let late = slow.join().unwrap();
            assert!(late.seq > p.seq);
            assert_eq!(late.accounts[0].state, "ok");
            // The later answer still carries the fast account's meeting.
            assert_eq!(late.meetings.len(), 2);
        });
    }

    #[test]
    fn peek_goes_nowhere_and_reports_checking_then_the_held_state() {
        let (store, core) = setup();
        let links = Mutex::new(Links::default());
        let g = FakeGraph::new(vec![]);
        let t = FakeTokens::new(vec![]);
        let first = read_next_only(&[acct("work")], &store, &t, &g, &core, &links, NOW, Only::Nobody);
        assert_eq!(first.accounts[0].state, "checking");
        assert_eq!(g.calls.get(), 0);
        assert_eq!(t.calls.get(), 0);
        core.lock().unwrap().cache.insert("work".into(), Cached { access: "c".into(), expires_at: NOW + 6000 });
        let g = FakeGraph::new(vec![GraphReply::Ok(body("Kept", "k"))]);
        read_next(&[acct("work")], &store, &t, &g, &core, &links, NOW);
        let peek = read_next_only(&[acct("work")], &store, &t, &g, &core, &links, NOW + 5, Only::Nobody);
        assert_eq!(peek.accounts[0].state, "ok");
        assert_eq!(peek.meetings.len(), 1);
        assert_eq!(g.calls.get(), 1);
    }

    struct DiagGraph;
    impl GraphClient for DiagGraph {
        fn calendar_view(&self, _a: &str, _s: &str, _e: &str) -> GraphReply {
            GraphReply::Transient("graph-503-UnknownError".into())
        }
        fn calendar_view_diag(&self, a: &str, s: &str, e: &str, ctx: &Ctx) -> (GraphReply, Option<Diag>) {
            let diag = Diag {
                kind: ctx.kind,
                host: "graph",
                net: None,
                status: 503,
                code: Some("UnknownError".into()),
                inner: None,
                request_id: Some("11111111-2222-3333-4444-555555555555".into()),
                client_request_id: Some("aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee".into()),
                attempt: 3,
                elapsed_ms: 4210,
                probe: None,
            };
            (self.calendar_view(a, s, e), Some(diag))
        }
    }

    #[test]
    fn a_graph_failure_logs_the_details_on_every_failure_and_only_the_listed_fields() {
        let (store, core) = setup();
        let links = Mutex::new(Links::default());
        core.lock().unwrap().cache.insert("work".into(), Cached { access: "c".into(), expires_at: NOW + 6000 });
        let t = FakeTokens::new(vec![]);
        read_next(&[acct("work")], &store, &t, &DiagGraph, &core, &links, NOW);
        read_day(&[acct("work")], &store, &t, &DiagGraph, &core, &links, NOW + 1, NOW, NOW + 3600);
        let lines = std::mem::take(&mut core.lock().unwrap().log_lines);
        assert_eq!(lines.len(), 2, "{lines:?}");
        let first = lines[0].trim_end();
        assert!(first.starts_with("2026-11-12T"));
        let fields: Vec<&str> = first.split(' ').collect();
        let keys: Vec<&str> = fields[5..].iter().map(|f| f.split('=').next().unwrap()).collect();
        assert_eq!(keys, ["req", "host", "status", "net", "af", "code", "inner", "request-id", "client-request-id", "attempt", "ms", "phase", "resolved", "dns-ms", "v4", "v6"]);
        assert_eq!(&fields[1..5], ["work", "start", "unavailable", "graph-503-UnknownError"]);
        assert!(first.contains("req=next host=graph status=503 net=none af=unknown code=UnknownError inner=none"));
        assert!(first.contains("attempt=3 ms=4210"));
        // The new fields hold only listed words and digit patterns.
        let tail = fields[fields.len() - 5..].join(" ");
        assert!(super::super::netprobe::fields_are_well_formed(&tail), "{tail}");
        assert!(["unknown", "v4", "v6", "both"].contains(&fields.iter().find_map(|f| f.strip_prefix("af=")).unwrap()));
        assert!(lines[1].contains("req=day"));
        assert!(lines.iter().all(|l| l.len() <= 400 && l.matches('\n').count() == 1));
    }

    #[test]
    fn a_day_read_for_one_account_answers_the_other_from_its_held_events() {
        let store = Chunked(MemoryBlobs::default());
        store.set("work", "r1");
        store.set("second", "r2");
        let core = Mutex::new(Core::default());
        let links = Mutex::new(Links::default());
        let t = FakeTokens::new(vec![ok_token("a", None), ok_token("b", None)]);
        let g = FakeGraph::new(vec![GraphReply::Ok(body("One", "1")), GraphReply::Ok(body("Two", "2"))]);
        let both = [acct("work"), acct("second")];
        read_day(&both, &store, &t, &g, &core, &links, NOW, NOW, NOW + 3600);
        let g = FakeGraph::new(vec![GraphReply::Ok(body("One again", "1"))]);
        let p = read_day_only(&both, &store, &t, &g, &core, &links, NOW + 5, NOW, NOW + 3600, Only::One("work"));
        assert_eq!(g.calls.get(), 1);
        assert_eq!(p.events.len(), 2);
    }

    // Section: one deadline, one read at a time, sign-out against held state, parallel helpers

    struct TestClock {
        ms: std::sync::atomic::AtomicU64,
    }
    impl Clock for TestClock {
        fn now_ms(&self) -> u64 {
            self.ms.load(Ordering::SeqCst)
        }
        fn epoch_secs(&self) -> u64 {
            NOW
        }
        fn sleep(&self, d: Duration) {
            self.ms.fetch_add(d.as_millis() as u64, Ordering::SeqCst);
        }
    }

    #[test]
    fn a_read_queued_behind_a_blocked_token_request_gives_up_at_its_deadline_and_makes_no_late_token_call() {
        let (store, core) = setup();
        let links = Mutex::new(Links::default());
        let clock = Arc::new(TestClock { ms: 0.into() });
        core.lock().unwrap().clock = Some(clock.clone() as Arc<dyn Clock + Send + Sync>);
        let gate = Gate::default();
        let t = SyncTokens { replies: StdMutex::new(vec![ok_token("new", Some("refresh-2")), ok_token("later", Some("refresh-3"))]), calls: AtomicUsize::new(0), gate: Some(&gate) };
        let g = SyncGraph::new(vec![], None);
        std::thread::scope(|sc| {
            let first = sc.spawn(|| read_next(&[acct("work")], &store, &t, &g, &core, &links, NOW));
            gate.wait_entered();
            let second = sc.spawn(|| read_day(&[acct("work")], &store, &t, &g, &core, &links, NOW, NOW, NOW + 3600));
            wait_for_turn_holders(&core, "work", 3);
            // Still inside the budget: the second read is waiting, not answering.
            assert!(!second.is_finished());
            clock.sleep(Duration::from_secs(13));
            let p = second.join().unwrap();
            // Losing the turn is not a failure: nothing held yet, so "checking", and no reason.
            assert_eq!(p.accounts[0].state, "checking");
            assert_eq!(p.accounts[0].reason, None);
            assert_eq!(t.calls.load(Ordering::SeqCst), 1, "a late token request was made");
            gate.open();
            let late = first.join().unwrap();
            // The first read's deadline passed while its token request ran, so it came to no list.
            assert!(late.meetings.is_empty());
        });
        assert_eq!(t.calls.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn a_read_that_arrives_at_its_deadline_starts_no_token_request() {
        let (store, core) = setup();
        let links = Mutex::new(Links::default());
        let t = FakeTokens::new(vec![ok_token("a", None)]);
        let g = FakeGraph::new(vec![]);
        // A clock that jumps past every deadline as soon as it is asked twice.
        struct Jumpy(std::sync::atomic::AtomicU64);
        impl Clock for Jumpy {
            fn now_ms(&self) -> u64 {
                self.0.fetch_add(7_000, Ordering::SeqCst)
            }
            fn epoch_secs(&self) -> u64 {
                NOW
            }
            fn sleep(&self, _d: Duration) {}
        }
        core.lock().unwrap().clock = Some(Arc::new(Jumpy(0.into())) as Arc<dyn Clock + Send + Sync>);
        let p = read_next(&[acct("work")], &store, &t, &g, &core, &links, NOW);
        assert_eq!(p.accounts[0].reason.as_deref(), Some("graph-timeout"));
        assert_eq!(t.calls.get(), 0);
        assert_eq!(g.calls.get(), 0);
    }

    fn two_accounts_ready() -> (Chunked<MemoryBlobs>, Mutex<Core>, Mutex<Links>, [Account; 2]) {
        let store = Chunked(MemoryBlobs::default());
        store.set("fast", "r1");
        store.set("slow", "r2");
        let core = Mutex::new(Core::default());
        core.lock().unwrap().cache.insert("fast".into(), Cached { access: "f".into(), expires_at: NOW + 6000 });
        core.lock().unwrap().cache.insert("slow".into(), Cached { access: "s".into(), expires_at: NOW + 6000 });
        (store, core, Mutex::new(Links::default()), [acct("fast"), acct("slow")])
    }

    #[test]
    fn sign_out_during_another_accounts_blocked_read_keeps_the_next_answer_signed_out() {
        let (store, core, links, accounts) = two_accounts_ready();
        let gate = Gate::default();
        let graph = PerAccessGraph { gate: &gate, slow_access: "s" };
        let first = read_next_only(&accounts, &store, &no_tokens(), &graph, &core, &links, NOW, Only::One("fast"));
        assert_eq!(first.accounts[0].state, "ok");
        std::thread::scope(|sc| {
            let slow = sc.spawn(|| read_next_only(&accounts, &store, &no_tokens(), &graph, &core, &links, NOW, Only::One("slow")));
            gate.wait_entered();
            sign_out("fast", &store, &core, &links);
            gate.open();
            let p = slow.join().unwrap();
            assert_eq!(p.accounts[0].state, "signed-out");
            assert!(p.meetings.iter().all(|m| m.account_id == "slow"), "{:?}", p.meetings);
            assert!(links.lock().unwrap().map.values().all(|(a, _)| a == "slow"));
            let peek = read_next_only(&accounts, &store, &no_tokens(), &graph, &core, &links, NOW + 1, Only::Nobody);
            assert_eq!(peek.accounts[0].state, "signed-out");
            assert!(peek.meetings.iter().all(|m| m.account_id == "slow"));
            assert!(peek.seq > p.seq);
        });
    }

    #[test]
    fn sign_out_during_another_accounts_blocked_read_keeps_the_day_answer_signed_out() {
        let (store, core, links, accounts) = two_accounts_ready();
        let gate = Gate::default();
        let graph = PerAccessGraph { gate: &gate, slow_access: "s" };
        let first = read_day_only(&accounts, &store, &no_tokens(), &graph, &core, &links, NOW, NOW, NOW + 3600, Only::One("fast"));
        assert_eq!(first.accounts[0].state, "ok");
        std::thread::scope(|sc| {
            let slow = sc.spawn(|| read_day_only(&accounts, &store, &no_tokens(), &graph, &core, &links, NOW, NOW, NOW + 3600, Only::One("slow")));
            gate.wait_entered();
            sign_out("fast", &store, &core, &links);
            gate.open();
            let p = slow.join().unwrap();
            assert_eq!(p.accounts[0].state, "signed-out");
            assert!(p.events.iter().all(|e| e.account_id == "slow"), "{:?}", p.events);
            assert!(links.lock().unwrap().day_map.values().all(|(a, _)| a == "slow"));
            let peek = read_day_only(&accounts, &store, &no_tokens(), &graph, &core, &links, NOW + 1, NOW, NOW + 3600, Only::Nobody);
            assert_eq!(peek.accounts[0].state, "signed-out");
            assert!(peek.events.iter().all(|e| e.account_id == "slow"));
        });
    }

    struct PanicGraph {
        on: &'static str,
        all: bool,
    }
    impl GraphClient for PanicGraph {
        fn calendar_view(&self, access: &str, _s: &str, _e: &str) -> GraphReply {
            if self.all || access == self.on {
                panic!("fake graph panic");
            }
            GraphReply::Ok(body("Survivor", access))
        }
    }

    #[test]
    fn parallel_next_waits_for_the_blocked_account_and_returns_the_newest_answer_with_both() {
        let (store, core, links, accounts) = two_accounts_ready();
        let gate = Gate::default();
        let graph = PerAccessGraph { gate: &gate, slow_access: "s" };
        std::thread::scope(|sc| {
            let all = sc.spawn(|| read_next_parallel(&accounts, &store, &no_tokens(), &graph, &core, &links, NOW));
            gate.wait_entered();
            gate.open();
            let p = all.join().unwrap();
            assert_eq!(p.meetings.len(), 2);
            assert!(p.accounts.iter().all(|a| a.state == "ok"));
            let peek = read_next_only(&accounts, &store, &no_tokens(), &graph, &core, &links, NOW, Only::Nobody);
            // The answer returned was the newest one made by the parallel read.
            assert!(peek.seq > p.seq);
        });
    }

    #[test]
    fn parallel_day_returns_both_accounts_events() {
        let (store, core, links, accounts) = two_accounts_ready();
        let gate = Gate::default();
        let graph = PerAccessGraph { gate: &gate, slow_access: "s" };
        std::thread::scope(|sc| {
            let all = sc.spawn(|| read_day_parallel(&accounts, &store, &no_tokens(), &graph, &core, &links, NOW, NOW, NOW + 3600));
            gate.wait_entered();
            gate.open();
            let p = all.join().unwrap();
            assert_eq!(p.events.len(), 2);
            assert!(p.accounts.iter().all(|a| a.state == "ok"));
        });
    }

    #[test]
    fn a_panicking_account_thread_loses_only_its_own_answer_and_frees_its_slot() {
        let (store, core, links, accounts) = two_accounts_ready();
        let graph = PanicGraph { on: "s", all: false };
        let p = read_next_parallel(&accounts, &store, &no_tokens(), &graph, &core, &links, NOW);
        assert_eq!(p.accounts[0].state, "ok");
        assert_eq!(p.meetings.len(), 1);
        assert_eq!(p.meetings[0].account_id, "fast");
        // The panicked read released its slot: the account reads again at once.
        let again = read_next_only(&accounts, &store, &no_tokens(), &PanicGraph { on: "none", all: false }, &core, &links, NOW + 1, Only::One("slow"));
        assert_eq!(again.accounts[1].state, "ok");
    }

    #[test]
    fn when_every_thread_panics_the_answer_comes_from_what_is_held() {
        let (store, core, links, accounts) = two_accounts_ready();
        let graph = PanicGraph { on: "", all: true };
        let day = read_day_parallel(&accounts, &store, &no_tokens(), &graph, &core, &links, NOW, NOW, NOW + 3600);
        assert!(day.events.is_empty());
        let p = read_next_parallel(&accounts, &store, &no_tokens(), &graph, &core, &links, NOW);
        assert!(p.meetings.is_empty());
        assert_eq!(p.accounts.len(), 2);
        assert!(p.accounts.iter().all(|a| a.state == "checking"));
    }

    struct NetTokens;
    impl TokenClient for NetTokens {
        fn post(&self, _t: &str, _f: &[(&str, &str)]) -> TokenReply {
            TokenReply::Transient("token-network".into())
        }
        fn post_diag(&self, t: &str, f: &[(&str, &str)], _l: Duration, ctx: &Ctx) -> (TokenReply, Option<Diag>) {
            let diag = Diag {
                kind: ctx.kind,
                host: "login",
                net: Some("connect"),
                status: 0,
                code: None,
                inner: None,
                request_id: None,
                client_request_id: None,
                attempt: 1,
                elapsed_ms: 2001,
                probe: None,
            };
            (self.post(t, f), Some(diag))
        }
    }

    #[test]
    fn a_token_network_failure_logs_the_host_and_the_class_and_shows_the_same_reason() {
        let (store, core) = setup();
        let links = Mutex::new(Links::default());
        let g = FakeGraph::new(vec![]);
        let p = read_next(&[acct("work")], &store, &NetTokens, &g, &core, &links, NOW);
        assert_eq!(p.accounts[0].reason.as_deref(), Some("token-network"));
        assert_eq!(g.calls.get(), 0);
        let lines = std::mem::take(&mut core.lock().unwrap().log_lines);
        assert_eq!(lines.len(), 1);
        assert!(lines[0].contains("unavailable token-network req=next host=login status=network net=connect af=unknown"), "{}", lines[0]);
    }

    #[test]
    fn a_read_that_loses_its_turn_at_the_deadline_leaves_the_good_state_alone() {
        let (store, core, links, accounts) = two_accounts_ready();
        let clock = Arc::new(TestClock { ms: 0.into() });
        core.lock().unwrap().clock = Some(clock.clone() as Arc<dyn Clock + Send + Sync>);
        let gate = Gate::default();
        let graph = PerAccessGraph { gate: &gate, slow_access: "s" };
        std::thread::scope(|sc| {
            let first = sc.spawn(|| read_next_only(&accounts, &store, &no_tokens(), &graph, &core, &links, NOW, Only::One("slow")));
            gate.wait_entered();
            let second = sc.spawn(|| read_next_only(&accounts, &store, &no_tokens(), &graph, &core, &links, NOW, Only::One("slow")));
            wait_for_turn_holders(&core, "slow", 3);
            // Read 1 is still in Graph; read 2 gives up at its 12 s deadline.
            clock.sleep(Duration::from_secs(12) + Duration::from_millis(500));
            let lost = second.join().unwrap();
            assert_ne!(lost.accounts[1].reason.as_deref(), Some("graph-timeout"));
            gate.open();
            let done = first.join().unwrap();
            assert_eq!(done.accounts[1].state, "ok");
        });
        let peek = read_next_only(&accounts, &store, &no_tokens(), &graph, &core, &links, NOW + 1, Only::Nobody);
        assert_eq!(peek.accounts[1].state, "ok");
        assert_eq!(peek.accounts[1].reason, None);
        assert!(peek.meetings.iter().any(|m| m.account_id == "slow"));
        let lines = core.lock().unwrap().log_lines.join("");
        assert!(!lines.contains("graph-timeout"), "{lines}");
    }

    struct GetFlaky {
        inner: Chunked<MemoryBlobs>,
        fail_get: std::sync::atomic::AtomicBool,
    }
    impl SecretStore for GetFlaky {
        fn fetch(&self, id: &str) -> Fetch<String> {
            if self.fail_get.load(Ordering::SeqCst) {
                return Fetch::Failed;
            }
            self.inner.fetch(id)
        }
        fn set(&self, id: &str, value: &str) -> bool {
            self.inner.set(id, value)
        }
        fn delete(&self, id: &str) {
            self.inner.delete(id)
        }
    }

    #[test]
    fn a_discarded_account_whose_store_cannot_be_read_is_unavailable_with_store_read() {
        let (inner, core, links, accounts) = two_accounts_ready();
        let store = GetFlaky { inner, fail_get: false.into() };
        let gate = Gate::default();
        let graph = PerAccessGraph { gate: &gate, slow_access: "s" };
        read_next_only(&accounts, &store, &no_tokens(), &graph, &core, &links, NOW, Only::One("fast"));
        std::thread::scope(|sc| {
            let slow = sc.spawn(|| read_next_only(&accounts, &store, &no_tokens(), &graph, &core, &links, NOW, Only::One("slow")));
            gate.wait_entered();
            // The fast account changes under the read (a new sign-in), and the store cannot be read.
            *core.lock().unwrap().generations.entry("fast".into()).or_insert(0) += 1;
            store.fail_get.store(true, Ordering::SeqCst);
            gate.open();
            let p = slow.join().unwrap();
            assert_eq!(p.accounts[0].state, "unavailable");
            assert_eq!(p.accounts[0].reason.as_deref(), Some("store-read"));
            assert!(p.meetings.iter().all(|m| m.account_id != "fast"));
        });
    }

    // Section: the next day that has meetings

    /// UTC days from 2026-11-12 to 2026-11-19: today and the seven after it.
    fn utc_days() -> Vec<(u64, u64)> {
        (0..8).map(|n| (1_794_441_600 + n * 86_400, 1_794_441_600 + (n + 1) * 86_400)).collect()
    }

    fn on(subject: &str, start: &str, end: &str) -> Value {
        event_at(subject, subject, &format!("2026-11-{start}:00.0000000"), &format!("2026-11-{end}:00.0000000"))
    }

    /// Records every window asked for, and answers each account from its own body.
    struct AheadGraph {
        windows: StdMutex<Vec<(String, String)>>,
        inner: ByAccess<'static>,
    }
    impl GraphClient for AheadGraph {
        fn calendar_view(&self, access: &str, s: &str, e: &str) -> GraphReply {
            self.windows.lock().unwrap().push((s.to_string(), e.to_string()));
            self.inner.calendar_view(access, s, e)
        }
    }
    fn ahead_graph(a: Option<Value>, b: Option<Value>) -> AheadGraph {
        let bodies = [("ca", a), ("cb", b)].into_iter().filter_map(|(k, v)| v.map(|v| (k.to_string(), v))).collect();
        AheadGraph { windows: StdMutex::new(vec![]), inner: ByAccess { gate: None, bodies } }
    }
    fn rows(list: Vec<Value>) -> Option<Value> {
        Some(json!({ "value": list }))
    }
    fn titles(p: &AheadPayload) -> Vec<&str> {
        p.events.iter().map(|e| e.event.title.as_str()).collect()
    }

    #[test]
    fn the_next_day_read_starts_where_the_24_hours_end_and_keeps_only_the_first_day_with_meetings() {
        let (store, core, links, _) = two_accounts_with_links();
        let mut all_day = on("Holiday", "13T00:00", "14T00:00");
        all_day["isAllDay"] = json!(true);
        let mut cancelled = on("Off", "13T10:00", "13T11:00");
        cancelled["isCancelled"] = json!(true);
        let mut declined = on("No", "13T12:00", "13T13:00");
        declined["responseStatus"] = json!({ "response": "declined" });
        let mut counted = on("Early", "16T09:00", "16T09:30");
        counted["organizer"] = json!({ "emailAddress": { "name": "Sam Example", "address": "sam@example.com" } });
        counted["attendees"] = json!([{ "emailAddress": { "name": "Ana Example", "address": "ana@example.com" } }, { "emailAddress": { "name": "Lee Example", "address": "lee@example.com" } }]);
        let g = ahead_graph(rows(vec![all_day, cancelled, declined, on("Late", "16T23:30", "17T00:30"), on("Next week", "17T09:00", "17T10:00")]), rows(vec![counted]));
        let p = read_ahead_parallel(&[acct("work"), acct("second")], &store, &no_tokens(), &g, &core, &links, NOW, &utc_days());
        assert_eq!(WINDOW_SECS, 24 * 3600, "the next-meetings window stays 24 hours");
        let window = (utc_iso(NOW + WINDOW_SECS), "2026-11-20T00:00:00Z".to_string());
        assert_eq!(*g.windows.lock().unwrap(), [window.clone(), window]);
        assert!(p.complete);
        // All-day, cancelled and declined events do not make Friday a meeting day; Monday comes from both accounts, in order.
        assert_eq!(titles(&p), ["Early", "Late"]);
        assert_eq!((p.events[0].people, p.events[1].people), (Some(3), None));
        let text = serde_json::to_string(&p).unwrap();
        for bad in ["joinUrl", "teams.microsoft.com", "secret-part", "token", "attendees", "example.com", "Ana", "Sam", "ical"] {
            assert!(!text.contains(bad), "payload leaks {bad}: {text}");
        }
    }

    #[test]
    fn no_meetings_in_the_days_ahead_is_a_whole_answer_only_when_every_account_answered() {
        let (store, core, links, _) = two_accounts_with_links();
        let accounts = [acct("work"), acct("second")];
        let read = |g: &AheadGraph| read_ahead_parallel(&accounts, &store, &no_tokens(), g, &core, &links, NOW, &utc_days());
        let empty = read(&ahead_graph(rows(vec![]), rows(vec![])));
        assert!(empty.complete && empty.events.is_empty());
        for g in [ahead_graph(rows(vec![]), None), ahead_graph(rows(vec![on("Known", "16T09:00", "16T10:00")]), None), ahead_graph(None, None)] {
            let p = read(&g);
            assert!(!p.complete && p.events.is_empty(), "a failed account is never read as a free one");
        }
        let none = read_ahead_parallel(&[], &store, &no_tokens(), &ahead_graph(None, None), &core, &links, NOW, &utc_days());
        assert!(!none.complete);
    }

    #[test]
    fn a_failed_next_day_read_leaves_the_other_reads_and_its_own_links_alone() {
        let (store, core, links, first) = two_accounts_with_links();
        let accounts = [acct("work"), acct("second")];
        let day = read_day(&accounts, &store, &no_tokens(), &ahead_graph(rows(vec![on("Day", "12T09:00", "12T10:00")]), rows(vec![])), &core, &links, NOW, NOW, NOW + 3600);
        let good = read_ahead_parallel(&accounts, &store, &no_tokens(), &ahead_graph(rows(vec![on("Ahead", "16T09:00", "16T10:00")]), rows(vec![])), &core, &links, NOW, &utc_days());
        let keys = [first.meetings[0].key.clone(), day.events[0].key.clone(), good.events[0].event.key.clone()];
        assert!(keys[2].starts_with('a'));
        let live = || keys.iter().all(|k| lookup_link(&links, k).is_some() && lookup_ical(&links, k).is_some());
        assert!(live(), "the next day read keeps the next-meetings and the day keys");
        // Copy join info works for a meeting of the next day, with no dial-in; a key that is not live has no invite.
        let (url, dial) = lookup_invite(&links, &keys[2]).expect("the next day's invite");
        assert!(url.starts_with("https://teams.microsoft.com/") && dial.is_none());
        assert!(lookup_invite(&links, "a99-0").is_none());
        let bad = read_ahead_parallel(&accounts, &store, &no_tokens(), &ahead_graph(rows(vec![]), None), &core, &links, NOW, &utc_days());
        assert!(!bad.complete && live());
        // The held states and lists are the next-meetings read's: a peek still says ok, with its meetings.
        let peek = read_next_only(&accounts, &store, &no_tokens(), &ahead_graph(None, None), &core, &links, NOW, Only::Nobody);
        assert!(peek.accounts.iter().all(|a| a.state == "ok"));
        assert_eq!(peek.meetings.len(), 2);
        // The other reads renew only their own keys.
        read_day(&accounts, &store, &no_tokens(), &ahead_graph(rows(vec![]), rows(vec![])), &core, &links, NOW, NOW, NOW + 3600);
        assert!(lookup_link(&links, &keys[2]).is_some() && lookup_ical(&links, &keys[2]).is_some());
        assert!(lookup_link(&links, &keys[1]).is_none());
        // Signing out drops that account's keys here too.
        sign_out("work", &store, &core, &links);
        assert!(lookup_link(&links, &keys[2]).is_none() && lookup_ical(&links, &keys[2]).is_none());
    }

    #[test]
    fn an_account_that_signs_out_under_the_next_day_read_adds_nothing() {
        let (store, core, links, _) = two_accounts_with_links();
        let accounts = [acct("work"), acct("second")];
        let days = utc_days();
        let g = ahead_graph(rows(vec![on("Gone", "16T09:00", "16T10:00")]), rows(vec![]));
        let reads = accounts.iter().map(|a| Some(read_window(a, &store, &no_tokens(), &g, &core, NOW, NOW + WINDOW_SECS, days[7].1, Kind::Ahead))).collect();
        sign_out("work", &store, &core, &links);
        let p = publish_ahead(&accounts, reads, &core, &links, NOW, &days);
        assert!(!p.complete && p.events.is_empty());
        assert!(links.lock().unwrap().ahead.join.is_empty());
    }

    #[test]
    fn a_list_graph_cut_short_counts_only_when_it_covers_the_chosen_day() {
        let (store, core, links, _) = two_accounts_with_links();
        let accounts = [acct("work"), acct("second")];
        let read = |a: Vec<Value>, b: Vec<Value>| {
            let cut = Some(json!({ "value": a, "@odata.nextLink": "https://graph.microsoft.com/v1.0/next" }));
            read_ahead_parallel(&accounts, &store, &no_tokens(), &ahead_graph(cut, rows(b)), &core, &links, NOW, &utc_days())
        };
        // Cut on a later day: Friday is whole.
        assert_eq!(titles(&read(vec![on("Fri", "13T09:00", "13T10:00"), on("Mon", "16T09:00", "16T10:00")], vec![])), ["Fri"]);
        // Cut inside the chosen day, or before the other account's day: not a whole answer.
        assert!(!read(vec![on("Fri", "13T09:00", "13T10:00")], vec![]).complete);
        let mut all_day = on("Holiday", "13T00:00", "14T00:00");
        all_day["isAllDay"] = json!(true);
        assert!(!read(vec![all_day.clone()], vec![on("Mon", "16T09:00", "16T10:00")]).complete);
        assert!(!read(vec![all_day], vec![]).complete);
    }

    #[test]
    fn a_timed_event_of_a_day_or_more_makes_no_meeting_day_and_is_not_listed() {
        let (store, core, links, _) = two_accounts_with_links();
        let accounts = [acct("work"), acct("second")];
        let read = |a: Vec<Value>| read_ahead_parallel(&accounts, &store, &no_tokens(), &ahead_graph(rows(a), rows(vec![])), &core, &links, NOW, &utc_days());
        // A lone 25 hour event on Friday, then a real meeting on Tuesday: Tuesday is the day.
        let p = read(vec![on("Long", "13T09:00", "14T10:00"), on("Real", "17T09:00", "17T10:00")]);
        assert!(p.complete);
        assert_eq!(titles(&p), ["Real"]);
        // The same with a midnight to midnight event, and beside a real meeting of the same day.
        assert_eq!(titles(&read(vec![on("Off", "13T00:00", "14T00:00"), on("Real", "17T09:00", "17T10:00"), on("Off too", "17T00:00", "18T00:00")])), ["Real"]);
        // Alone it is a whole answer with no meetings.
        let alone = read(vec![on("Long", "13T09:00", "14T10:00")]);
        assert!(alone.complete && alone.events.is_empty());
        // Just under a day is a meeting.
        assert_eq!(titles(&read(vec![on("Shift", "13T09:00", "14T08:58")])), ["Shift"]);
    }

    #[test]
    fn an_answer_with_no_list_is_not_an_empty_calendar() {
        let (store, core, links, _) = two_accounts_with_links();
        let accounts = [acct("work"), acct("second")];
        for odd in [json!({}), json!({ "value": null }), json!({ "error": "later" })] {
            for other in [rows(vec![]), rows(vec![on("Known", "16T09:00", "16T10:00")])] {
                let p = read_ahead_parallel(&accounts, &store, &no_tokens(), &ahead_graph(Some(odd.clone()), other), &core, &links, NOW, &utc_days());
                assert!(!p.complete && p.events.is_empty(), "{odd}");
            }
        }
    }

    #[test]
    fn the_next_meetings_read_says_when_an_empty_answer_did_not_cover_the_calendars() {
        let (store, core, links, first) = two_accounts_with_links();
        assert!(first.whole);
        let accounts = [acct("work"), acct("second")];
        let read = |a: Option<Value>, only: Only| read_next_only(&accounts, &store, &no_tokens(), &ahead_graph(a, rows(vec![])), &core, &links, NOW, only);
        let filtered = |n: usize| (0..n).map(|_| { let mut e = on("Off", "12T18:00", "12T19:00"); e["isCancelled"] = json!(true); e }).collect::<Vec<_>>();
        // Fifty rows that are all left out: a later meeting may be on the next page, so nothing is claimed.
        for body in [json!({ "value": filtered(50) }), json!({ "value": filtered(3), "@odata.nextLink": "https://graph.microsoft.com/v1.0/next" }), json!({}), json!({ "value": null })] {
            let p = read(Some(body.clone()), Only::All);
            assert!(p.meetings.is_empty() && !p.stale && p.accounts.iter().all(|a| a.state == "ok"), "the page shows what it did before");
            assert!(!p.whole);
            // A read of the other account, or none, does not make the first one whole.
            assert!(!read(None, Only::One("second")).whole);
            assert!(!read(None, Only::Nobody).whole);
        }
        assert!(read(rows(filtered(3)), Only::All).whole);
        assert!(!read(None, Only::All).whole, "a failed account");
        assert!(read(rows(vec![]), Only::All).whole);
        sign_out("work", &store, &core, &links);
        assert!(!read(rows(vec![]), Only::Nobody).whole, "a signed out account");
        assert!(!read_next_only(&[], &store, &no_tokens(), &ahead_graph(None, None), &core, &links, NOW, Only::All).whole);
    }

    #[test]
    fn the_chosen_day_is_a_local_day_on_both_sides_of_a_clock_change() {
        // US east, 2026-11-01: that Sunday runs from 04:00 UTC to 05:00 UTC the next day, 25 hours.
        let sunday = (1_793_505_600, 1_793_505_600 + 25 * 3600);
        let monday = (sunday.1, sunday.1 + 86_400);
        let cand = |title: &str, at: u64| graph::shape_events(&json!({ "value": [event_at(title, title, &utc_iso(at), &utc_iso(at + 1800))] }), "work").remove(0);
        let day = |list: Vec<Candidate>| first_day(list, &[sunday, monday], &[]).unwrap().into_iter().map(|c| c.title).collect::<Vec<_>>();
        // 23:30 local on Sunday is still Sunday, though 24 hours after midnight have passed.
        assert_eq!(day(vec![cand("Sunday night", sunday.1 - 1800), cand("Monday", sunday.1)]), ["Sunday night"]);
        assert_eq!(day(vec![cand("Monday", sunday.1), cand("Monday later", monday.1 - 1800)]), ["Monday", "Monday later"]);
    }
}
