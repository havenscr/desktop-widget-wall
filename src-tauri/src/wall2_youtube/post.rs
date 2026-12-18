//! The post path for Wall 2: one reply to a live chat message, sent as one of the three posting
//! slots. The page names a slot, a message id and the text; Rust finds the chat and the channel
//! from its own live chat memory, holds the post for 5 s, then sends one `liveChatMessages.insert`.
//!
//! What this module never does: take a chat id or an author from the page, post to a chat whose
//! broadcast belongs to another channel than the slot's, call any endpoint but the one constant
//! below (insert only, never delete or update), or put text, ids or names in the log.
//!
//! Fixed words the page can see (`queue` errors and `result`): `signed-out`, `chat-ended`,
//! `chat-off`, `not-allowed`, `too-fast`, `quota`, `too-long`, `gone`, `down`, `failed`, plus
//! `pending`, `posted`, `cancelled`, `expired` and `unknown` for `result` only. `down` means the
//! failure was known to be before the send (nothing posted). `unknown` means the request may have
//! reached Google (timeout, lost reply, 5xx, oversize reply): the message may be in the chat, so
//! the page says "check the chat" and never invites a retry; the units stay spent. `expired` is a
//! ticket Rust no longer remembers; `gone` is only a reply target missing from chat memory at queue
//! time.
//!
//! Text rules: 1 to 200 Unicode code points including the "@name " mention the page prefills.
//! Over 200 is `too-long`. Any control (newline included), bidi or zero width character is
//! `failed`; the page already shows the text, so one word is enough. U+2028 and U+2029 count.
//!
//! Reload handling: `page_loaded` (wired to the builder's `on_page_load` for the wall2 webview)
//! cancels and refunds every Held ticket the moment that webview starts loading a page. The poll
//! check stays as a backstop: a ticket is also cancelled when the page has not polled `result`
//! within `LIVENESS` before the hold ends, so the page should poll `result` at least once a second
//! while a ticket is pending.
//!
//! Budget file: a missing file is a fresh start. A file that exists but cannot be read, is
//! truncated or is over the size cap counts the current Pacific day as fully spent (`quota`),
//! and is rewritten with that count; the next Pacific day starts clean.
//!
//! Everything before the `commands` marker runs over the `PostEnv` and `BudgetStore` seams with
//! fakes.

use super::*;
use live::ReplyLookup;

/// The one endpoint: insert only. `fields` keeps the answer to the one value we compare.
const INSERT_URL: &str = "https://www.googleapis.com/youtube/v3/liveChat/messages?part=snippet&fields=snippet/authorChannelId";
const HOLD: Duration = Duration::from_secs(5);
const LIVENESS: Duration = Duration::from_secs(2);
const RATE: Duration = Duration::from_secs(3);
const POST_UNITS: u32 = 50;
const POST_DAILY_UNITS: u32 = 1_500;
const TEXT_MAX: usize = 200;
const REPLY_BODY: u64 = 16 * 1024;
const POST_TIMEOUT: Duration = Duration::from_secs(8);
const KEEP_TICKETS: usize = 12;
const KEEP_DONE: Duration = Duration::from_secs(120);
const BUDGET_FILE: &str = "onair-post-budget.json";
const BUDGET_MAX: u64 = 256;

const SIGNED_OUT: &str = "signed-out";
const CHAT_ENDED: &str = "chat-ended";
const CHAT_OFF: &str = "chat-off";
const NOT_ALLOWED: &str = "not-allowed";
const TOO_FAST: &str = "too-fast";
const BLOCKED: &str = "blocked";
const MEMBERS_ONLY: &str = "members-only";
const SLOW_MODE: &str = "slow-mode";
const TOO_LONG: &str = "too-long";
const GONE: &str = "gone";
const PENDING: &str = "pending";
const POSTED: &str = "posted";
const CANCELLED_WORD: &str = "cancelled";
const UNKNOWN: &str = "unknown";
const EXPIRED: &str = "expired";

fn log(event: crate::wall2_youtube_log::Event, reason: crate::wall2_youtube_log::Reason, status: u16, ms: u128) { crate::wall2_youtube_log::write(event, reason, status, ms) }

fn reason_for_word(word: &str) -> crate::wall2_youtube_log::Reason {
    use crate::wall2_youtube_log::Reason;
    match word {
        SIGNED_OUT => Reason::SignInAgain,
        CHAT_ENDED => Reason::Ended,
        CHAT_OFF => Reason::Off,
        NOT_ALLOWED => Reason::Denied,
        TOO_FAST | SLOW_MODE => Reason::Busy,
        BLOCKED | MEMBERS_ONLY => Reason::Denied,
        "quota" => Reason::Quota,
        TOO_LONG => Reason::Invalid,
        GONE | EXPIRED => Reason::NotFound,
        UNKNOWN => Reason::Unknown,
        DOWN => Reason::Down,
        CANCELLED_WORD => Reason::Cancelled,
        _ => Reason::Failed,
    }
}

// ---- the text -------------------------------------------------------------------------------

/// Control, bidi and zero width characters: the ones `unsafe_char` names, plus the byte order
/// mark, the Arabic letter mark, the Mongolian vowel separator, the combining grapheme joiner and
/// the line and paragraph separators.
fn bad_char(c: char) -> bool { super::unsafe_char(c) || matches!(c, '\u{feff}' | '\u{061c}' | '\u{180e}' | '\u{034f}' | '\u{2028}' | '\u{2029}') }

fn check_text(text: &str) -> Result<(), &'static str> {
    if text.chars().any(bad_char) { return Err(FAILED) }
    let count = text.chars().count();
    if count == 0 || text.trim().is_empty() { return Err(FAILED) }
    if count > TEXT_MAX { return Err(TOO_LONG) }
    Ok(())
}

// ---- seams ----------------------------------------------------------------------------------

/// What the store held. `Unreadable` is a file that exists but cannot be trusted.
#[derive(Debug, PartialEq)]
enum Loaded { Missing, Good(i64, u32), Unreadable }

/// Where the day's used count lives between runs. Holds a day number and a count, nothing else.
trait BudgetStore: Send + Sync {
    fn load(&self) -> Loaded;
    fn save(&self, day: i64, used: u32) -> bool;
}

struct FileBudget { path: std::path::PathBuf }
static BUDGET_TMP_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
impl BudgetStore for FileBudget {
    fn load(&self) -> Loaded {
        let file = match std::fs::File::open(&self.path) {
            Ok(f) => f,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Loaded::Missing,
            Err(_) => return Loaded::Unreadable,
        };
        let mut bytes = Vec::new();
        if file.take(BUDGET_MAX + 1).read_to_end(&mut bytes).is_err() || bytes.len() as u64 > BUDGET_MAX { return Loaded::Unreadable }
        let parsed = serde_json::from_slice::<Value>(&bytes).ok().and_then(|v| Some((v.get("day")?.as_i64()?, u32::try_from(v.get("used")?.as_u64()?).ok()?)));
        match parsed { Some((day, used)) => Loaded::Good(day, used), None => Loaded::Unreadable }
    }
    fn save(&self, day: i64, used: u32) -> bool {
        let bytes = json!({ "day": day, "used": used }).to_string();
        let Some(parent) = self.path.parent() else { return false };
        if std::fs::create_dir_all(parent).is_err() { return false }
        let n = BUDGET_TMP_SEQ.fetch_add(1, Ordering::SeqCst);
        let temp = parent.join(format!("onair-post-budget-{}-{n}.tmp", std::process::id()));
        let written = std::fs::File::create(&temp).and_then(|mut f| { std::io::Write::write_all(&mut f, bytes.as_bytes())?; f.sync_all() }).is_ok();
        let ok = written && std::fs::rename(&temp, &self.path).is_ok();
        if !ok { let _ = std::fs::remove_file(&temp); }
        ok
    }
}

/// Everything outside this module the post path touches.
trait PostEnv: Send + Sync {
    /// The channel id the slot is signed in as.
    fn channel_id(&self, slot: usize) -> Option<String>;
    /// A fresh access token for the slot (the existing refresh path). `expected` is the channel id
    /// the ticket was validated for: the stored channel is checked against it under the slot's
    /// refresh lock, so a changed slot gives `sign in again` and no token.
    fn access(&self, slot: usize, force: bool, expected: &str) -> Result<String, &'static str>;
    /// Live chat memory: where does this message id belong.
    fn lookup(&self, message_id: &str) -> ReplyLookup;
    /// The same memory with the message list ignored: only the chat id and broadcast channel.
    fn binding(&self) -> ReplyLookup;
    fn http(&self) -> &dyn Http;
    fn store(&self) -> &dyn BudgetStore;
}

#[derive(Clone, Copy)]
struct Moment { at: Instant, unix: u64 }

// ---- the book (tickets, rate window, day budget) --------------------------------------------

#[derive(Clone, Copy, PartialEq, Debug)]
enum St { Held, Sending, Posted, Failed(&'static str) }

struct Ticket {
    id: String, slot: usize, channel_id: String, chat_id: String, reply_to: String, text: String,
    due: Instant, last_poll: Instant, reserved_at: Instant, prev_last: Option<Instant>,
    /// The Pacific day whose budget paid for this ticket.
    day: i64,
    st: St, done_at: Option<Instant>,
    /// Google's reason token and the HTTP status of a refused insert; nothing else of the reply.
    why: Option<(String, u16)>,
}

struct Book { loaded: bool, day: i64, used: u32, last: [Option<Instant>; 3], tickets: Vec<Ticket> }
impl Book {
    const fn new() -> Self { Self { loaded: false, day: i64::MIN, used: 0, last: [None; 3], tickets: Vec::new() } }
    /// Brings the day's count in from the store once, then rolls the day over.
    fn day(&mut self, store: &dyn BudgetStore, unix: u64) {
        if !self.loaded {
            self.loaded = true;
            let today = pacific_day(unix);
            match store.load() {
                Loaded::Good(day, used) => { self.day = day; self.used = used; }
                Loaded::Missing => {}
                Loaded::Unreadable => {
                    // Fail closed: today is fully spent until the next Pacific day. Rewrite the file so
                    // a restart reads a good one.
                    self.day = today; self.used = POST_DAILY_UNITS;
                    let _ = store.save(today, POST_DAILY_UNITS);
                }
            }
        }
        let today = pacific_day(unix);
        if self.day != today { self.day = today; self.used = 0; }
    }
    fn pending(&self, slot: usize) -> bool { self.tickets.iter().any(|t| t.slot == slot && matches!(t.st, St::Held | St::Sending)) }
    fn refund(&mut self, id: &str, store: &dyn BudgetStore) {
        let Some(t) = self.tickets.iter().find(|t| t.id == id) else { return };
        let (slot, reserved, prev, day) = (t.slot, t.reserved_at, t.prev_last, t.day);
        // A ticket reserved on an earlier day paid from that day's budget: nothing to give back now.
        if day == self.day {
            self.used = self.used.saturating_sub(POST_UNITS);
            let _ = store.save(self.day, self.used);
        }
        if self.last[slot] == Some(reserved) { self.last[slot] = prev; }
    }
    fn ticket(&mut self, id: &str) -> Option<&mut Ticket> { self.tickets.iter_mut().find(|t| t.id == id) }
    fn finish(&mut self, id: &str, st: St, at: Instant) {
        if let Some(t) = self.ticket(id) { t.st = st; t.done_at = Some(at); }
    }
    fn prune(&mut self, now: Instant) {
        self.tickets.retain(|t| t.done_at.is_none_or(|d| now.saturating_duration_since(d) < KEEP_DONE));
        while self.tickets.len() >= KEEP_TICKETS {
            let Some(i) = self.tickets.iter().position(|t| t.done_at.is_some()) else { break };
            self.tickets.remove(i);
        }
    }
}

static BOOK: Mutex<Book> = Mutex::new(Book::new());

// ---- queue ----------------------------------------------------------------------------------

/// Checks everything the page said, reserves the units and the slot's window, and returns a ticket.
/// `reply_to` of `None` is a new message in the live chat: the chat comes from the held binding
/// (no message needs to exist), and every other check below is the reply path's own.
fn queue_with(env: &dyn PostEnv, slot: &str, reply_to: Option<&str>, text: &str, now: Moment, id: String) -> Result<String, &'static str> {
    use crate::wall2_youtube_log::{Event, Reason};
    let fail = |word: &'static str| { log(Event::PostFailed, reason_for_word(word), 0, 0); Err(word) };
    let Some(slot) = super::post_auth::slot_index(slot) else { return fail(FAILED) };
    if reply_to.is_some_and(|m| !live::valid_message_id(m)) { return fail(FAILED) }
    if let Err(word) = check_text(text) { return fail(word) }
    let Some(channel_id) = env.channel_id(slot) else { return fail(SIGNED_OUT) };
    let found = match reply_to { Some(m) => env.lookup(m), None => env.binding() };
    let chat_id = match found {
        ReplyLookup::Ended => return fail(CHAT_ENDED),
        ReplyLookup::Off => return fail(CHAT_OFF),
        ReplyLookup::Gone => return fail(GONE),
        // Any signed in slot may post into the held chat; whether that channel may chat there is YouTube's call.
        ReplyLookup::Found { chat_id, .. } => chat_id,
    };
    let mut book = lock(&BOOK);
    book.day(env.store(), now.unix);
    if book.pending(slot) { drop(book); return fail(TOO_FAST) }
    if book.last[slot].is_some_and(|l| now.at.saturating_duration_since(l) < RATE) { drop(book); return fail(TOO_FAST) }
    if book.used.saturating_add(POST_UNITS) > POST_DAILY_UNITS { drop(book); return fail("quota") }
    let next = book.used + POST_UNITS;
    if !env.store().save(book.day, next) {
        drop(book);
        log(Event::PostBudgetFailed, Reason::Failed, 0, 0);
        return Err(FAILED);
    }
    book.used = next;
    book.prune(now.at);
    let prev_last = book.last[slot];
    let day = book.day;
    book.last[slot] = Some(now.at);
    book.tickets.push(Ticket {
        id: id.clone(), slot, channel_id, chat_id, reply_to: reply_to.unwrap_or_default().to_string(), text: text.to_string(),
        due: now.at + HOLD, last_poll: now.at, reserved_at: now.at, prev_last, day, st: St::Held, done_at: None, why: None,
    });
    drop(book);
    log(Event::PostQueued, Reason::None, 0, 0);
    Ok(id)
}

/// Cancels a ticket still in its hold, refunding it. `true` when it was cancelled; `false` when
/// the ticket is unknown, already sending or already finished.
fn cancel_with(env: &dyn PostEnv, id: &str, now: Instant) -> bool {
    let mut book = lock(&BOOK);
    let held = book.ticket(id).is_some_and(|t| t.st == St::Held);
    if !held { return false }
    book.refund(id, env.store());
    book.finish(id, St::Failed(CANCELLED_WORD), now);
    drop(book);
    log(crate::wall2_youtube_log::Event::PostCancelled, crate::wall2_youtube_log::Reason::Cancelled, 0, 0);
    true
}

/// `pending`, `posted` or a fixed error word. A poll also tells Rust the page is still there.
fn result_with(id: &str, now: Instant) -> &'static str {
    let mut book = lock(&BOOK);
    let Some(t) = book.ticket(id) else { return EXPIRED };
    t.last_poll = now;
    match t.st {
        St::Held | St::Sending => PENDING,
        St::Posted => POSTED,
        St::Failed(word) => word,
    }
}

/// Google's reason and the status for a ticket that Google refused; `None` for any other outcome.
fn why_with(id: &str) -> Option<(String, u16)> {
    let mut book = lock(&BOOK);
    book.ticket(id).and_then(|t| t.why.clone())
}

// ---- send -----------------------------------------------------------------------------------

#[derive(Debug, PartialEq)]
enum Step { NotYet, Done }

/// Google's reason token from an error reply: kept only when it is 1 to 40 ASCII letters, else `other`;
/// empty when the reply carried none.
fn google_reason(reply: &HttpReply) -> String {
    let body: Value = serde_json::from_slice(&reply.body).unwrap_or(Value::Null);
    match body.pointer("/error/errors/0/reason").and_then(Value::as_str) {
        None => String::new(),
        Some(r) => crate::wall2_youtube_log::why_token(r),
    }
}

/// What Google's refusal means, as one fixed word.
fn insert_error(reply: &HttpReply) -> &'static str {
    let reason = google_reason(reply);
    match reason.as_str() {
        "userBanned" | "authorBanned" | "liveChatBlocked" | "blocked" => return BLOCKED,
        "membersOnly" | "subscribersOnly" | "liveChatMembersOnly" | "liveChatSubscribersOnly" => return MEMBERS_ONLY,
        "slowMode" | "liveChatSlowMode" => return SLOW_MODE,
        "liveChatEnded" | "liveChatNotFound" => return CHAT_ENDED,
        "liveChatDisabled" => return CHAT_OFF,
        "quotaExceeded" | "dailyLimitExceeded" => return "quota",
        "rateLimitExceeded" | "userRateLimitExceeded" => return TOO_FAST,
        "insufficientPermissions" | "authError" => return SIGNED_OUT,
        "forbidden" | "liveChatForbidden" => return NOT_ALLOWED,
        "messageTextTooLong" => return TOO_LONG,
        _ => {}
    }
    match reply.status {
        401 => SIGNED_OUT,
        403 => NOT_ALLOWED,
        404 => CHAT_ENDED,
        429 => TOO_FAST,
        400 => FAILED,
        // Google may have acted on the request before it failed.
        s if s >= 500 => UNKNOWN,
        _ => FAILED,
    }
}

fn token_error(word: &'static str) -> &'static str {
    match word { DOWN | BUSY => DOWN, FAILED => FAILED, _ => SIGNED_OUT }
}

fn insert_body(chat_id: &str, text: &str) -> String {
    json!({ "snippet": { "liveChatId": chat_id, "type": "textMessageEvent", "textMessageDetails": { "messageText": text } } }).to_string()
}

/// `None` when the slot is still signed in as `channel_id` and the live chat is still `chat_id`
/// (whoever owns it); otherwise the word to refuse with. Used at send time and again around
/// every token fetch and insert attempt.
fn binding_word(current_channel: Option<&str>, binding: ReplyLookup, channel_id: &str, chat_id: &str) -> Option<&'static str> {
    if current_channel != Some(channel_id) { return Some(SIGNED_OUT) }
    match binding {
        ReplyLookup::Found { chat_id: now_chat, .. } if now_chat == chat_id => None,
        ReplyLookup::Found { .. } => Some(CHAT_ENDED),
        ReplyLookup::Gone | ReplyLookup::Ended => Some(CHAT_ENDED),
        ReplyLookup::Off => Some(CHAT_OFF),
    }
}

/// Called once the hold may be over. Before the due time it does nothing. At the due time it
/// reads slot, channel and chat binding (never while holding the book), then under the book checks
/// the ticket is still Held, the page is still polling and the binding is unchanged, then sends once.
fn send_due(env: &dyn PostEnv, id: &str, now: Moment) -> Step {
    use crate::wall2_youtube_log::{Event, Reason};
    let (slot, channel_id, chat_id, text) = {
        let mut book = lock(&BOOK);
        let Some(t) = book.ticket(id) else { return Step::Done };
        if t.st != St::Held { return Step::Done }
        if now.at < t.due { return Step::NotYet }
        (t.slot, t.channel_id.clone(), t.chat_id.clone(), t.text.clone())
    };
    // Credentials and chat memory are read first, so no live or credential lock is taken under BOOK.
    let current_channel = env.channel_id(slot);
    let binding = env.binding();
    let (slot, channel_id, chat_id, text) = {
        let mut book = lock(&BOOK);
        let Some(t) = book.ticket(id) else { return Step::Done };
        if t.st != St::Held { return Step::Done }
        let page_alive = now.at.saturating_duration_since(t.last_poll) <= LIVENESS;
        let refuse: Option<&'static str> = if !page_alive {
            Some(CANCELLED_WORD)
        } else {
            binding_word(current_channel.as_deref(), binding, &channel_id, &chat_id)
        };
        if let Some(word) = refuse {
            book.refund(id, env.store());
            book.finish(id, St::Failed(word), now.at);
            drop(book);
            let event = if word == CANCELLED_WORD { Event::PostCancelled } else { Event::PostFailed };
            log(event, reason_for_word(word), 0, 0);
            return Step::Done;
        }
        if let Some(t) = book.ticket(id) { t.st = St::Sending; t.reserved_at = now.at; }
        book.last[slot] = Some(now.at);
        (slot, channel_id, chat_id, text)
    };
    let started = Instant::now();
    let body = insert_body(&chat_id, &text);
    let outcome = send_insert(env, slot, &channel_id, &chat_id, &body);
    let ms = started.elapsed().as_millis();
    let mut book = lock(&BOOK);
    match outcome {
        Sent::Before(word) => {
            // The request never went out: the units and the slot's rate window come back.
            book.refund(id, env.store());
            book.finish(id, St::Failed(word), now.at);
            drop(book);
            log(Event::PostFailed, reason_for_word(word), 0, ms);
        }
        Sent::Reply(reply) if (200..300).contains(&reply.status) => {
            book.finish(id, St::Posted, now.at);
            drop(book);
            log(Event::PostSent, Reason::None, reply.status, ms);
            let author = serde_json::from_slice::<Value>(&reply.body).ok()
                .and_then(|v| v.pointer("/snippet/authorChannelId").and_then(Value::as_str).map(str::to_string));
            if author.as_deref() != Some(channel_id.as_str()) { log(Event::PostMismatch, Reason::Mismatch, reply.status, ms); }
        }
        Sent::Reply(reply) => {
            let word = insert_error(&reply);
            if word == "quota" {
                // Google says today's project quota is gone: stop posting for the day.
                book.used = POST_DAILY_UNITS;
                let _ = env.store().save(book.day, book.used);
            }
            book.finish(id, St::Failed(word), now.at);
            let token = { let g = google_reason(&reply); if g.is_empty() { "other".to_string() } else { g } };
            if let Some(t) = book.ticket(id) { t.why = Some((token.clone(), reply.status)); }
            drop(book);
            let reason = if word == "quota" { Reason::QuotaAll } else { reason_for_word(word) };
            crate::wall2_youtube_log::write_why(Event::PostFailed, reason, reply.status, ms, &token);
        }
        Sent::Lost => {
            // The request may have reached Google, so the units stay spent and the word is `unknown`.
            book.finish(id, St::Failed(UNKNOWN), now.at);
            drop(book);
            log(Event::PostFailed, Reason::Unknown, 0, ms);
        }
    }
    Step::Done
}

enum Sent { Before(&'static str), Reply(HttpReply), Lost }

fn send_insert(env: &dyn PostEnv, slot: usize, channel_id: &str, chat_id: &str, body: &str) -> Sent {
    // The binding is re-read after every token fetch (which can block on a refresh) and right
    // before every insert attempt, so a changed channel or chat never receives the post.
    let recheck = || binding_word(env.channel_id(slot).as_deref(), env.binding(), channel_id, chat_id);
    let mut access = match env.access(slot, false, channel_id) { Ok(a) => a, Err(w) => return Sent::Before(token_error(w)) };
    let mut retried = false;
    loop {
        if let Some(word) = recheck() { return Sent::Before(word) }
        match env.http().post_json(INSERT_URL, &access, body, REPLY_BODY, POST_TIMEOUT) {
            Err(()) => return Sent::Lost,
            Ok(reply) if reply.status == 401 && !retried => {
                retried = true;
                access = match env.access(slot, true, channel_id) { Ok(a) => a, Err(w) => return Sent::Before(token_error(w)) };
            }
            Ok(reply) => return Sent::Reply(reply),
        }
    }
}

/// Finishes a ticket the runner left open (a panic): `failed` with a refund if it never reached
/// Sending, `unknown` without one if it did.
fn abandon(env: &dyn PostEnv, id: &str, now: Instant) {
    use crate::wall2_youtube_log::{Event, Reason};
    let mut book = lock(&BOOK);
    match book.ticket(id).map(|t| t.st) {
        Some(St::Held) => {
            book.refund(id, env.store());
            book.finish(id, St::Failed(FAILED), now);
            drop(book);
            log(Event::PostFailed, Reason::Failed, 0, 0);
        }
        Some(St::Sending) => {
            book.finish(id, St::Failed(UNKNOWN), now);
            drop(book);
            log(Event::PostFailed, Reason::Unknown, 0, 0);
        }
        _ => {}
    }
}

/// Runs when the runner thread exits for any reason; a ticket still open then is closed by `abandon`.
struct RunGuard<'a> { env: &'a dyn PostEnv, id: &'a str }
impl Drop for RunGuard<'_> { fn drop(&mut self) { abandon(self.env, self.id, Instant::now()); } }

fn run_ticket(env: &dyn PostEnv, id: &str, clock: impl Fn() -> Moment, nap: impl Fn()) {
    let _guard = RunGuard { env, id };
    while send_due(env, id, clock()) == Step::NotYet { nap(); }
}

/// Cancels and refunds every ticket still in its hold. Returns how many.
fn cancel_all_held(env: &dyn PostEnv, now: Instant) -> usize {
    let mut book = lock(&BOOK);
    let ids: Vec<String> = book.tickets.iter().filter(|t| t.st == St::Held).map(|t| t.id.clone()).collect();
    for id in &ids {
        book.refund(id, env.store());
        book.finish(id, St::Failed(CANCELLED_WORD), now);
    }
    drop(book);
    for _ in &ids { log(crate::wall2_youtube_log::Event::PostCancelled, crate::wall2_youtube_log::Reason::Cancelled, 0, 0); }
    ids.len()
}

// ---- commands -------------------------------------------------------------------------------

use tauri::{Manager, WebviewWindow};

struct RealEnv { app: tauri::AppHandle, store: FileBudget }
impl PostEnv for RealEnv {
    fn channel_id(&self, slot: usize) -> Option<String> { super::post_auth::real_channel_id(slot) }
    fn access(&self, slot: usize, force: bool, expected: &str) -> Result<String, &'static str> { super::post_auth::real_access(&self.app, slot, force, expected) }
    fn lookup(&self, message_id: &str) -> ReplyLookup { live::reply_lookup(message_id) }
    fn binding(&self) -> ReplyLookup { live::chat_binding() }
    fn http(&self) -> &dyn Http { &RealHttp }
    fn store(&self) -> &dyn BudgetStore { &self.store }
}

fn real_env(app: &tauri::AppHandle) -> Result<RealEnv, String> {
    let path = app.path().app_config_dir().map_err(|_| FAILED.to_string())?.join(BUDGET_FILE);
    Ok(RealEnv { app: app.clone(), store: FileBudget { path } })
}

fn moment() -> Moment { Moment { at: Instant::now(), unix: unix_now() } }

/// Called when the wall2 webview starts loading a page (a reload or a navigation): the page that
/// would have polled is gone, so every Held ticket is cancelled and refunded.
pub fn page_loaded(app: &tauri::AppHandle) {
    if let Ok(env) = real_env(app) { cancel_all_held(&env, Instant::now()); }
}

#[tauri::command]
pub async fn wall2_ytpost_queue(window: WebviewWindow, slot: String, reply_to: Option<String>, text: String) -> Result<String, String> {
    require(&window)?;
    let env = real_env(window.app_handle())?;
    let spare = real_env(window.app_handle())?;
    tauri::async_runtime::spawn_blocking(move || {
        let id = crate::wall2_oauth::random_b64(12).ok_or_else(|| FAILED.to_string())?;
        let ticket = queue_with(&env, &slot, reply_to.as_deref(), &text, moment(), id).map_err(str::to_string)?;
        let runner = ticket.clone();
        let spawned = std::thread::Builder::new().name("wall2-ytpost".into()).spawn(move || {
            run_ticket(&env, &runner, moment, || std::thread::sleep(Duration::from_millis(100)));
        });
        if spawned.is_err() {
            // No thread, no send: cancel and give the units back.
            cancel_with(&spare, &ticket, Instant::now());
            return Err(FAILED.to_string());
        }
        Ok(ticket)
    }).await.map_err(|_| FAILED.to_string())?
}

#[tauri::command]
pub async fn wall2_ytpost_cancel(window: WebviewWindow, ticket: String) -> Result<bool, String> {
    require(&window)?;
    let env = real_env(window.app_handle())?;
    tauri::async_runtime::spawn_blocking(move || cancel_with(&env, &ticket, Instant::now())).await.map_err(|_| FAILED.to_string())
}

#[tauri::command]
pub async fn wall2_ytpost_result(window: WebviewWindow, ticket: String) -> Result<String, String> {
    require(&window)?;
    Ok(result_with(&ticket, Instant::now()).to_string())
}

/// Google's reason token and status for a refused ticket, or null. Fixed shape, no text.
#[tauri::command]
pub async fn wall2_ytpost_why(window: WebviewWindow, ticket: String) -> Result<Option<Value>, String> {
    require(&window)?;
    Ok(why_with(&ticket).map(|(reason, status)| json!({ "reason": reason, "status": status })))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::wall2_youtube::tests::{exclusive, reply};
    use std::collections::VecDeque;

    // Obviously fake values.
    const CHAN_A: &str = "UCfakechannelaaaaaaaaaaaa";
    const CHAN_B: &str = "UCfakechannelbbbbbbbbbbbb";
    const CHAT: &str = "fake-chat-one";
    const MSG: &str = "fake-message-one";
    const SAY: &str = "@Someone hello there";

    struct MemBudget { v: Mutex<Option<(i64, u32)>>, fail: AtomicBool, corrupt: AtomicBool }
    impl MemBudget { fn new() -> Self { Self { v: Mutex::new(None), fail: AtomicBool::new(false), corrupt: AtomicBool::new(false) } } }
    impl BudgetStore for MemBudget {
        fn load(&self) -> Loaded {
            if self.corrupt.load(Ordering::SeqCst) { return Loaded::Unreadable }
            match *lock(&self.v) { Some((d, u)) => Loaded::Good(d, u), None => Loaded::Missing }
        }
        fn save(&self, day: i64, used: u32) -> bool {
            if self.fail.load(Ordering::SeqCst) { return false }
            *lock(&self.v) = Some((day, used)); self.corrupt.store(false, Ordering::SeqCst); true
        }
    }
    fn good(env: &Env) -> (i64, u32) { *lock(&env.store.v).as_ref().unwrap() }

    struct Env {
        channels: Mutex<[Option<String>; 3]>,
        lookup: Mutex<ReplyLookup>,
        replies: Mutex<VecDeque<Result<HttpReply, ()>>>,
        posts: Mutex<Vec<(String, String)>>,
        access_calls: Mutex<Vec<bool>>,
        access_err: Mutex<Option<&'static str>>,
        /// Before access call number `.0`, the slot's stored channel becomes `.1` (a sign-out and sign-in).
        swap: Mutex<Option<(usize, String)>>,
        /// Before access call number `.0`, the live binding becomes `.1`.
        rebind: Mutex<Option<(usize, ReplyLookup)>>,
        panic_access: AtomicBool,
        msg_present: AtomicBool,
        store: MemBudget,
    }
    impl Env {
        fn new() -> Self {
            Self {
                channels: Mutex::new([Some(CHAN_A.into()), Some(CHAN_B.into()), None]),
                lookup: Mutex::new(found(CHAN_A)),
                replies: Mutex::new(VecDeque::new()),
                posts: Mutex::new(vec![]),
                access_calls: Mutex::new(vec![]),
                access_err: Mutex::new(None),
                swap: Mutex::new(None),
                rebind: Mutex::new(None),
                panic_access: AtomicBool::new(false),
                msg_present: AtomicBool::new(true),
                store: MemBudget::new(),
            }
        }
        fn answer(&self, r: Result<HttpReply, ()>) { lock(&self.replies).push_back(r); }
        fn sent(&self) -> usize { lock(&self.posts).len() }
    }
    fn found(channel: &str) -> ReplyLookup { ReplyLookup::Found { chat_id: CHAT.into(), channel_id: Some(channel.into()) } }
    impl Http for Env {
        fn post_form(&self, _: &str, _: &[(&str, &str)], _: Duration) -> Result<HttpReply, ()> { Err(()) }
        fn get(&self, _: &str, _: &str, _: u64, _: Duration) -> Result<HttpReply, ()> { Err(()) }
        fn post_json(&self, url: &str, _bearer: &str, body: &str, _l: u64, _t: Duration) -> Result<HttpReply, ()> {
            lock(&self.posts).push((url.to_string(), body.to_string()));
            lock(&self.replies).pop_front().unwrap_or(Err(()))
        }
    }
    impl PostEnv for Env {
        fn channel_id(&self, slot: usize) -> Option<String> { lock(&self.channels)[slot].clone() }
        fn access(&self, slot: usize, force: bool, expected: &str) -> Result<String, &'static str> {
            let n = { let mut c = lock(&self.access_calls); c.push(force); c.len() - 1 };
            let swap = lock(&self.swap).clone();
            if let Some((i, channel)) = swap { if i == n { lock(&self.channels)[slot] = Some(channel); } }
            { let mut r = lock(&self.rebind); if r.as_ref().is_some_and(|(i, _)| *i == n) { let (_, l) = r.take().unwrap(); *lock(&self.lookup) = l; } }
            if self.panic_access.load(Ordering::SeqCst) { panic!("fake token failure"); }
            if lock(&self.channels)[slot].as_deref() != Some(expected) { return Err(SIGNED_OUT) }
            let err = *lock(&self.access_err);
            match err { Some(w) => Err(w), None => Ok("fake-access".into()) }
        }
        fn lookup(&self, _m: &str) -> ReplyLookup {
            if !self.msg_present.load(Ordering::SeqCst) && matches!(&*lock(&self.lookup), ReplyLookup::Found { .. }) { return ReplyLookup::Gone }
            self.binding()
        }
        fn binding(&self) -> ReplyLookup { match &*lock(&self.lookup) {
            ReplyLookup::Ended => ReplyLookup::Ended, ReplyLookup::Off => ReplyLookup::Off, ReplyLookup::Gone => ReplyLookup::Gone,
            ReplyLookup::Found { chat_id, channel_id } => ReplyLookup::Found { chat_id: chat_id.clone(), channel_id: channel_id.clone() },
        } }
        fn http(&self) -> &dyn Http { self }
        fn store(&self) -> &dyn BudgetStore { &self.store }
    }

    const UNIX: u64 = 1_800_000_000;
    fn guarded() -> MutexGuard<'static, ()> { let g = exclusive(); *lock(&BOOK) = Book::new(); g }
    fn at(base: Instant, secs: f64) -> Moment { Moment { at: base + Duration::from_secs_f64(secs), unix: UNIX } }
    fn ok_reply(author: &str) -> Result<HttpReply, ()> { reply(200, &json!({ "snippet": { "authorChannelId": author } }).to_string()) }
    fn err_reply(status: u16, reason: &str) -> Result<HttpReply, ()> { reply(status, &json!({ "error": { "errors": [{ "reason": reason }] } }).to_string()) }
    fn q(env: &Env, slot: &str, m: Moment, id: &str) -> Result<String, &'static str> { queue_with(env, slot, Some(MSG), SAY, m, id.into()) }
    fn state(id: &str) -> St { lock(&BOOK).ticket(id).unwrap().st }

    #[test]
    fn hold_then_send_once() {
        let _g = guarded(); let env = Env::new(); let t0 = Instant::now();
        env.answer(ok_reply(CHAN_A));
        q(&env, "ae", at(t0, 0.0), "t1").unwrap();
        assert_eq!(result_with("t1", t0), "pending");
        assert_eq!(send_due(&env, "t1", at(t0, 4.9)), Step::NotYet);
        assert_eq!(env.sent(), 0);
        result_with("t1", t0 + Duration::from_secs(4));
        assert_eq!(send_due(&env, "t1", at(t0, 5.0)), Step::Done);
        assert_eq!(env.sent(), 1);
        assert_eq!(result_with("t1", t0 + Duration::from_secs(5)), "posted");
        let (url, body) = lock(&env.posts)[0].clone();
        assert_eq!(url, INSERT_URL);
        let v: Value = serde_json::from_str(&body).unwrap();
        assert_eq!(v["snippet"]["liveChatId"], CHAT);
        assert_eq!(v["snippet"]["type"], "textMessageEvent");
        assert_eq!(v["snippet"]["textMessageDetails"]["messageText"], SAY);
        assert_eq!(send_due(&env, "t1", at(t0, 6.0)), Step::Done);
        assert_eq!(env.sent(), 1, "a finished ticket never sends again");
        assert_eq!(lock(&BOOK).used, 50);
    }

    #[test]
    fn cancel_in_hold_sends_nothing_and_refunds() {
        let _g = guarded(); let env = Env::new(); let t0 = Instant::now();
        q(&env, "ae", at(t0, 0.0), "t1").unwrap();
        assert_eq!(lock(&BOOK).used, 50);
        assert!(cancel_with(&env, "t1", t0 + Duration::from_secs(1)));
        assert_eq!(lock(&BOOK).used, 0);
        assert_eq!(good(&env).1, 0);
        assert_eq!(send_due(&env, "t1", at(t0, 6.0)), Step::Done);
        assert_eq!(env.sent(), 0);
        assert_eq!(result_with("t1", t0), "cancelled");
        // the rate window came back too
        q(&env, "ae", at(t0, 1.1), "t2").unwrap();
        assert!(!cancel_with(&env, "nope", t0));
    }

    #[test]
    fn one_pending_per_slot_and_three_second_rate() {
        let _g = guarded(); let env = Env::new(); let t0 = Instant::now();
        env.answer(ok_reply(CHAN_A));
        lock(&env.channels)[1] = Some(CHAN_A.into());
        q(&env, "ae", at(t0, 0.0), "t1").unwrap();
        assert_eq!(q(&env, "ae", at(t0, 1.0), "t2"), Err("too-fast"));
        q(&env, "hc", at(t0, 1.0), "h1").unwrap();
        result_with("t1", t0 + Duration::from_secs(4));
        send_due(&env, "t1", at(t0, 5.0));
        assert_eq!(q(&env, "ae", at(t0, 7.9), "t2"), Err("too-fast"), "3 s from the send");
        q(&env, "ae", at(t0, 8.0), "t2").unwrap();
        assert_eq!(lock(&BOOK).used, 150);
    }

    #[test]
    fn daily_cap_and_persistence_across_a_fresh_load() {
        let _g = guarded(); let env = Env::new(); let t0 = Instant::now();
        for i in 0..30 {
            let id = format!("t{i}");
            q(&env, "ae", at(t0, f64::from(i) * 10.0), &id).unwrap();
            lock(&BOOK).finish(&id, St::Posted, t0);
        }
        assert_eq!(lock(&BOOK).used, 1_500);
        assert_eq!(q(&env, "ae", at(t0, 400.0), "x"), Err("quota"));
        // a restart: fresh book, same store
        *lock(&BOOK) = Book::new();
        assert_eq!(q(&env, "ae", at(t0, 400.0), "y"), Err("quota"));
        // next Pacific day resets
        let next = Moment { at: t0 + Duration::from_secs(400), unix: UNIX + 86_400 };
        q(&env, "ae", next, "z").unwrap();
        assert_eq!(lock(&BOOK).used, 50);
    }

    #[test]
    fn budget_file_survives_a_fresh_state_load() {
        let dir = std::env::temp_dir().join(format!("wall2-post-budget-{}", std::process::id()));
        let file = FileBudget { path: dir.join(BUDGET_FILE) };
        assert_eq!(file.load(), Loaded::Missing);
        assert!(file.save(20_000, 350));
        assert_eq!(FileBudget { path: dir.join(BUDGET_FILE) }.load(), Loaded::Good(20_000, 350));
        let text = std::fs::read_to_string(dir.join(BUDGET_FILE)).unwrap();
        assert_eq!(serde_json::from_str::<Value>(&text).unwrap().as_object().unwrap().len(), 2);
        std::fs::write(dir.join(BUDGET_FILE), "garbage").unwrap();
        assert_eq!(file.load(), Loaded::Unreadable);
        std::fs::write(dir.join(BUDGET_FILE), "{\"day\":20000,\"us").unwrap();
        assert_eq!(file.load(), Loaded::Unreadable, "truncated");
        std::fs::write(dir.join(BUDGET_FILE), format!("{{\"day\":1,\"used\":1,\"pad\":\"{}\"}}", "x".repeat(300))).unwrap();
        assert_eq!(file.load(), Loaded::Unreadable, "oversized");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_failed_budget_write_leaves_no_temp_file() {
        let dir = std::env::temp_dir().join(format!("wall2-post-budget-tmp-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        // The target path is a non-empty directory, so the rename fails after the temp file is written.
        std::fs::create_dir_all(dir.join(BUDGET_FILE).join("inner")).unwrap();
        let file = FileBudget { path: dir.join(BUDGET_FILE) };
        assert!(!file.save(1, 1));
        let left: Vec<_> = std::fs::read_dir(&dir).unwrap().filter_map(Result::ok).filter(|e| e.file_name().to_string_lossy().ends_with(".tmp")).collect();
        assert!(left.is_empty(), "{left:?}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_unreadable_budget_file_counts_today_as_spent_until_the_next_day() {
        let _g = guarded(); let env = Env::new(); let t0 = Instant::now();
        env.store.corrupt.store(true, Ordering::SeqCst);
        assert_eq!(q(&env, "ae", at(t0, 0.0), "t1"), Err("quota"), "fails closed, not as zero");
        assert_eq!(good(&env).1, 1_500, "the file is rewritten as a good one");
        *lock(&BOOK) = Book::new(); // a restart reads the rewritten file
        assert_eq!(q(&env, "ae", at(t0, 1.0), "t2"), Err("quota"));
        let next = Moment { at: t0 + Duration::from_secs(2), unix: UNIX + 86_400 };
        q(&env, "ae", next, "t3").unwrap();
        assert_eq!(good(&env).1, 50);
        // a missing file is a fresh start
        *lock(&BOOK) = Book::new(); let env = Env::new();
        q(&env, "ae", at(t0, 0.0), "t4").unwrap();
    }

    #[test]
    fn a_refund_after_midnight_never_takes_from_the_new_day() {
        let _g = guarded(); let env = Env::new(); let t0 = Instant::now();
        lock(&env.channels)[1] = Some(CHAN_A.into());
        q(&env, "ae", at(t0, 0.0), "t1").unwrap();
        let next = Moment { at: t0 + Duration::from_secs(1), unix: UNIX + 86_400 };
        queue_with(&env, "hc", Some(MSG), SAY, next, "t2".into()).unwrap();
        assert_eq!(lock(&BOOK).used, 50);
        assert!(cancel_with(&env, "t1", t0 + Duration::from_secs(2)));
        assert_eq!((lock(&BOOK).used, good(&env).1), (50, 50), "the new day's unit is not t1's to give back");
        assert!(cancel_with(&env, "t2", t0 + Duration::from_secs(2)));
        assert_eq!(lock(&BOOK).used, 0);
    }

    #[test]
    fn a_failed_budget_save_refuses_the_queue() {
        let _g = guarded(); let env = Env::new(); let t0 = Instant::now();
        env.store.fail.store(true, Ordering::SeqCst);
        assert_eq!(q(&env, "ae", at(t0, 0.0), "t1"), Err("failed"));
        assert_eq!(lock(&BOOK).used, 0);
    }

    #[test]
    fn foreign_channel_unsigned_slot_and_lookups_refused() {
        let _g = guarded(); let env = Env::new(); let t0 = Instant::now();
        assert_eq!(q(&env, "personal", at(t0, 0.0), "t1"), Err("signed-out"));
        for (l, word) in [(ReplyLookup::Gone, "gone"), (ReplyLookup::Ended, "chat-ended"), (ReplyLookup::Off, "chat-off")] {
            *lock(&env.lookup) = l;
            assert_eq!(q(&env, "ae", at(t0, 0.0), "t1"), Err(word));
        }
        assert_eq!(q(&env, "other", at(t0, 0.0), "t1"), Err("failed"));
        *lock(&env.lookup) = ReplyLookup::Found { chat_id: CHAT.into(), channel_id: None };
        assert!(compose(&env, "ae", at(t0, 0.0), "t1").is_ok(), "an unnamed owner no longer blocks a post");
        *lock(&BOOK) = Book::new();
        *lock(&env.lookup) = found(CHAN_A);
        assert_eq!(queue_with(&env, "ae", Some(""), SAY, at(t0, 0.0), "t1".into()), Err("failed"), "an empty target is a bad id");
        assert!(compose(&env, "ae", at(t0, 0.0), "t1").is_ok(), "no target at all is a new message");
        *lock(&BOOK) = Book::new();
        assert_eq!(queue_with(&env, "ae", Some("bad id!"), SAY, at(t0, 0.0), "t".into()), Err("failed"));
        assert_eq!(lock(&BOOK).used, 0);
        assert!(lock(&BOOK).tickets.is_empty());
    }

    fn compose(env: &Env, slot: &str, m: Moment, id: &str) -> Result<String, &'static str> { queue_with(env, slot, None, SAY, m, id.into()) }

    #[test]
    fn a_new_message_needs_a_live_chat_and_no_target_message() {
        let _g = guarded(); let env = Env::new(); let t0 = Instant::now();
        for (l, word) in [(ReplyLookup::Ended, "chat-ended"), (ReplyLookup::Off, "chat-off")] {
            *lock(&env.lookup) = l;
            assert_eq!(compose(&env, "ae", at(t0, 0.0), "t1"), Err(word));
        }
        { let book = lock(&BOOK); assert_eq!((book.used, book.tickets.len()), (0, 0)); }
        // the held chat id is used, with no message in memory at all
        *lock(&env.lookup) = found(CHAN_A);
        env.msg_present.store(false, Ordering::SeqCst);
        env.answer(ok_reply(CHAN_A));
        assert_eq!(q(&env, "ae", at(t0, 0.0), "r"), Err("gone"), "a reply to a missing message is still refused");
        compose(&env, "ae", at(t0, 0.0), "t1").unwrap();
        result_with("t1", t0 + Duration::from_secs(4));
        send_due(&env, "t1", at(t0, 5.0));
        assert_eq!(result_with("t1", t0 + Duration::from_secs(5)), "posted");
        let v: Value = serde_json::from_str(&lock(&env.posts)[0].1).unwrap();
        assert_eq!(v["snippet"]["liveChatId"], CHAT);
        // the reply path's own guards apply: signed out slot
        assert_eq!(compose(&env, "personal", at(t0, 9.0), "t2"), Err("signed-out"));
    }

    #[test]
    fn a_new_message_shares_the_cap_the_hold_and_the_cancel_with_replies() {
        let _g = guarded(); let env = Env::new(); let t0 = Instant::now();
        // hold and cancel
        compose(&env, "ae", at(t0, 0.0), "t1").unwrap();
        assert_eq!(send_due(&env, "t1", at(t0, 4.9)), Step::NotYet);
        assert!(cancel_with(&env, "t1", t0 + Duration::from_secs(1)));
        assert_eq!((lock(&BOOK).used, env.sent()), (0, 0));
        // the one pending slot and the daily cap are shared with replies
        compose(&env, "ae", at(t0, 5.0), "t2").unwrap();
        assert_eq!(q(&env, "ae", at(t0, 5.5), "t3"), Err("too-fast"));
        lock(&BOOK).finish("t2", St::Posted, t0);
        for i in 0..29 {
            let id = format!("c{i}");
            if i % 2 == 0 { compose(&env, "ae", at(t0, 20.0 + f64::from(i) * 10.0), &id).unwrap(); }
            else { q(&env, "ae", at(t0, 20.0 + f64::from(i) * 10.0), &id).unwrap(); }
            lock(&BOOK).finish(&id, St::Posted, t0);
        }
        assert_eq!(lock(&BOOK).used, 1_500);
        assert_eq!(compose(&env, "ae", at(t0, 500.0), "x"), Err("quota"));
        assert_eq!(q(&env, "ae", at(t0, 500.0), "y"), Err("quota"));
    }

    #[test]
    fn send_rechecks_slot_channel_and_chat_binding() {
        let _g = guarded(); let t0 = Instant::now();
        // chat id rebinds during the hold
        let env = Env::new(); q(&env, "ae", at(t0, 0.0), "t1").unwrap();
        *lock(&env.lookup) = ReplyLookup::Found { chat_id: "fake-chat-two".into(), channel_id: Some(CHAN_A.into()) };
        result_with("t1", t0 + Duration::from_secs(4));
        send_due(&env, "t1", at(t0, 5.0));
        assert_eq!((env.sent(), state("t1"), lock(&BOOK).used), (0, St::Failed("chat-ended"), 0));
        // the slot signs in as another channel
        *lock(&BOOK) = Book::new(); let env = Env::new(); q(&env, "ae", at(t0, 0.0), "t2").unwrap();
        lock(&env.channels)[0] = Some(CHAN_B.into());
        result_with("t2", t0 + Duration::from_secs(4));
        send_due(&env, "t2", at(t0, 5.0));
        assert_eq!((env.sent(), state("t2")), (0, St::Failed("signed-out")));
        // the broadcast's owner changes: the chat is the same, so the post still goes
        *lock(&BOOK) = Book::new(); let env = Env::new(); q(&env, "ae", at(t0, 0.0), "t3").unwrap();
        *lock(&env.lookup) = found(CHAN_B);
        env.answer(ok_reply(CHAN_A));
        result_with("t3", t0 + Duration::from_secs(4));
        send_due(&env, "t3", at(t0, 5.0));
        assert_eq!((env.sent(), state("t3")), (1, St::Posted));
        // the chat ends
        *lock(&BOOK) = Book::new(); let env = Env::new(); q(&env, "ae", at(t0, 0.0), "t4").unwrap();
        *lock(&env.lookup) = ReplyLookup::Ended;
        result_with("t4", t0 + Duration::from_secs(4));
        send_due(&env, "t4", at(t0, 5.0));
        assert_eq!((env.sent(), state("t4")), (0, St::Failed("chat-ended")));
    }

    #[test]
    fn a_message_rolling_out_of_memory_during_the_hold_still_sends() {
        let _g = guarded(); let env = Env::new(); let t0 = Instant::now();
        env.answer(ok_reply(CHAN_A));
        q(&env, "ae", at(t0, 0.0), "t1").unwrap();
        env.msg_present.store(false, Ordering::SeqCst);
        result_with("t1", t0 + Duration::from_secs(4));
        send_due(&env, "t1", at(t0, 5.0));
        assert_eq!((env.sent(), state("t1")), (1, St::Posted));
        assert_eq!(q(&env, "hc", at(t0, 9.0), "t2"), Err("gone"), "queue time still needs the message");
    }

    #[test]
    fn a_slot_changed_at_token_time_posts_nothing_for_the_first_token_and_the_forced_refresh() {
        let _g = guarded(); let t0 = Instant::now();
        // sign-out and sign-in lands after validation, before the first token
        let env = Env::new();
        q(&env, "ae", at(t0, 0.0), "t1").unwrap();
        *lock(&env.swap) = Some((0, CHAN_B.into()));
        result_with("t1", t0 + Duration::from_secs(4));
        send_due(&env, "t1", at(t0, 5.0));
        assert_eq!((env.sent(), state("t1"), lock(&BOOK).used), (0, St::Failed("signed-out"), 0));
        // the same, during the forced refresh after a 401
        *lock(&BOOK) = Book::new(); let env = Env::new();
        env.answer(reply(401, "{}")); env.answer(ok_reply(CHAN_A));
        q(&env, "ae", at(t0, 0.0), "t2").unwrap();
        *lock(&env.swap) = Some((1, CHAN_B.into()));
        result_with("t2", t0 + Duration::from_secs(4));
        send_due(&env, "t2", at(t0, 5.0));
        assert_eq!((env.sent(), state("t2")), (1, St::Failed("signed-out")), "only the 401 request went out");
    }

    #[test]
    fn a_binding_changed_while_the_token_is_fetched_posts_nothing() {
        let _g = guarded(); let t0 = Instant::now();
        let moved = || ReplyLookup::Found { chat_id: "fake-chat-two".into(), channel_id: Some(CHAN_A.into()) };
        let foreign = || ReplyLookup::Off;
        // (reply or new message, change lands before access call n, new binding, 401 first, word)
        let cases: [(bool, usize, ReplyLookup, bool, &str); 8] = [
            (true, 0, moved(), false, "chat-ended"), (false, 0, moved(), false, "chat-ended"),
            (true, 0, foreign(), false, "chat-off"), (false, 0, foreign(), false, "chat-off"),
            (true, 1, moved(), true, "chat-ended"), (false, 1, moved(), true, "chat-ended"),
            (true, 1, foreign(), true, "chat-off"), (false, 1, ReplyLookup::Ended, true, "chat-ended"),
        ];
        for (i, (reply_to, call, binding, first_401, word)) in cases.into_iter().enumerate() {
            *lock(&BOOK) = Book::new(); let env = Env::new();
            if first_401 { env.answer(reply(401, "{}")); }
            env.answer(ok_reply(CHAN_A));
            let id = format!("b{i}");
            if reply_to { q(&env, "ae", at(t0, 0.0), &id).unwrap(); } else { compose(&env, "ae", at(t0, 0.0), &id).unwrap(); }
            *lock(&env.rebind) = Some((call, binding));
            result_with(&id, t0 + Duration::from_secs(4));
            send_due(&env, &id, at(t0, 5.0));
            assert_eq!(state(&id), St::Failed(word), "case {i}");
            assert_eq!(env.sent(), usize::from(first_401), "case {i}: only the 401 request may have gone out");
            assert_eq!(lock(&BOOK).used, 0, "case {i}: units refunded");
        }
    }

    #[test]
    fn a_new_message_is_refused_when_the_broadcast_ends_or_chat_goes_off_during_the_hold() {
        let _g = guarded(); let t0 = Instant::now();
        for (i, (l, word)) in [(ReplyLookup::Ended, "chat-ended"), (ReplyLookup::Off, "chat-off")].into_iter().enumerate() {
            *lock(&BOOK) = Book::new(); let env = Env::new();
            let id = format!("n{i}");
            compose(&env, "ae", at(t0, 0.0), &id).unwrap();
            *lock(&env.lookup) = l;
            result_with(&id, t0 + Duration::from_secs(4));
            send_due(&env, &id, at(t0, 5.0));
            assert_eq!((env.sent(), state(&id), lock(&BOOK).used), (0, St::Failed(word), 0));
        }
        *lock(&BOOK) = Book::new(); let env = Env::new();
        compose(&env, "ae", at(t0, 0.0), "n2").unwrap();
        lock(&env.channels)[0] = Some(CHAN_B.into());
        result_with("n2", t0 + Duration::from_secs(4));
        send_due(&env, "n2", at(t0, 5.0));
        assert_eq!((env.sent(), state("n2")), (0, St::Failed("signed-out")));
    }

    #[test]
    fn a_pre_send_failure_gives_the_rate_window_back() {
        let _g = guarded(); let env = Env::new(); let t0 = Instant::now();
        *lock(&env.access_err) = Some("down");
        q(&env, "ae", at(t0, 0.0), "t1").unwrap();
        result_with("t1", t0 + Duration::from_secs(4));
        send_due(&env, "t1", at(t0, 5.0));
        assert_eq!(result_with("t1", t0), "down");
        *lock(&env.access_err) = None;
        q(&env, "ae", at(t0, 5.5), "t2").expect("no too-fast after a send that never left");
    }

    #[test]
    fn a_runner_panic_closes_the_ticket() {
        let _g = guarded(); let env = Env::new(); let t0 = Instant::now();
        // panic after the ticket reached Sending: unknown, units stay
        env.panic_access.store(true, Ordering::SeqCst);
        q(&env, "ae", at(t0, 0.0), "t1").unwrap();
        result_with("t1", t0 + Duration::from_secs(4));
        let crashed = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| run_ticket(&env, "t1", || at(t0, 5.0), || {})));
        assert!(crashed.is_err());
        assert_eq!((state("t1"), lock(&BOOK).used), (St::Failed("unknown"), 50));
        assert!(!lock(&BOOK).pending(0), "the slot is free again");
        // a guard dropped on a ticket still Held: failed, refunded
        *lock(&BOOK) = Book::new(); let env = Env::new();
        q(&env, "ae", at(t0, 0.0), "t2").unwrap();
        drop(RunGuard { env: &env, id: "t2" });
        assert_eq!((state("t2"), lock(&BOOK).used), (St::Failed("failed"), 0));
        // a normal run leaves its result alone
        env.answer(ok_reply(CHAN_A));
        q(&env, "ae", at(t0, 5.0), "t3").unwrap();
        result_with("t3", t0 + Duration::from_secs(9));
        run_ticket(&env, "t3", || at(t0, 10.0), || {});
        assert_eq!(state("t3"), St::Posted);
    }

    #[test]
    fn a_page_load_cancels_held_tickets_only() {
        let _g = guarded(); let env = Env::new(); let t0 = Instant::now();
        lock(&env.channels)[1] = Some(CHAN_A.into());
        q(&env, "ae", at(t0, 0.0), "t1").unwrap();
        q(&env, "hc", at(t0, 0.0), "t2").unwrap();
        lock(&BOOK).ticket("t2").unwrap().st = St::Sending;
        assert_eq!(cancel_all_held(&env, t0), 1);
        assert_eq!((state("t1"), state("t2"), lock(&BOOK).used), (St::Failed("cancelled"), St::Sending, 50));
        assert_eq!(cancel_all_held(&env, t0), 0);
        q(&env, "ae", at(t0, 1.1), "t3").expect("the slot is free and its rate window is back");
    }

    #[test]
    fn the_poll_backstop_has_an_exact_boundary() {
        let _g = guarded(); let t0 = Instant::now();
        let env = Env::new(); env.answer(ok_reply(CHAN_A));
        q(&env, "ae", at(t0, 0.0), "t1").unwrap();
        result_with("t1", t0 + Duration::from_millis(5_000) - LIVENESS);
        send_due(&env, "t1", at(t0, 5.0));
        assert_eq!(state("t1"), St::Posted, "polled exactly LIVENESS before the end of the hold");
        *lock(&BOOK) = Book::new(); let env = Env::new();
        q(&env, "ae", at(t0, 0.0), "t2").unwrap();
        result_with("t2", t0 + Duration::from_millis(5_000) - LIVENESS - Duration::from_millis(1));
        send_due(&env, "t2", at(t0, 5.0));
        assert_eq!(state("t2"), St::Failed("cancelled"));
    }

    #[test]
    fn an_unknown_ticket_is_expired_not_gone() {
        let _g = guarded();
        assert_eq!(result_with("never-queued", Instant::now()), "expired");
    }

    #[test]
    fn a_page_that_stopped_polling_cancels_the_ticket() {
        let _g = guarded(); let env = Env::new(); let t0 = Instant::now();
        q(&env, "ae", at(t0, 0.0), "t1").unwrap();
        result_with("t1", t0 + Duration::from_secs(1));
        send_due(&env, "t1", at(t0, 5.0));
        assert_eq!((env.sent(), state("t1"), lock(&BOOK).used), (0, St::Failed("cancelled"), 0));
    }

    #[test]
    fn every_error_word_maps() {
        let _g = guarded(); let t0 = Instant::now();
        let cases: Vec<(Result<HttpReply, ()>, &str)> = vec![
            (err_reply(403, "liveChatEnded"), "chat-ended"),
            (err_reply(404, "liveChatNotFound"), "chat-ended"),
            (err_reply(403, "liveChatDisabled"), "chat-off"),
            (err_reply(403, "forbidden"), "not-allowed"),
            (err_reply(403, "userBanned"), "blocked"),
            (err_reply(403, "authorBanned"), "blocked"),
            (err_reply(403, "membersOnly"), "members-only"),
            (err_reply(403, "subscribersOnly"), "members-only"),
            (err_reply(403, "slowMode"), "slow-mode"),
            (err_reply(403, "somethingNew"), "not-allowed"),
            (reply(403, "{}"), "not-allowed"),
            (err_reply(403, "rateLimitExceeded"), "too-fast"),
            (reply(429, "{}"), "too-fast"),
            (err_reply(403, "quotaExceeded"), "quota"),
            (err_reply(400, "messageTextTooLong"), "too-long"),
            (err_reply(403, "insufficientPermissions"), "signed-out"),
            (reply(401, "{}"), "signed-out"),
            (reply(503, "{}"), "unknown"),
            (reply(598, ""), "unknown"),
            (Err(()), "unknown"),
            (reply(400, "{}"), "failed"),
        ];
        for (i, (answer, word)) in cases.into_iter().enumerate() {
            *lock(&BOOK) = Book::new();
            let env = Env::new(); let id = format!("e{i}");
            env.answer(answer);
            if word == "signed-out" { env.answer(reply(401, "{}")); }
            q(&env, "ae", at(t0, 0.0), &id).unwrap();
            result_with(&id, t0 + Duration::from_secs(4));
            send_due(&env, &id, at(t0, 5.0));
            assert_eq!(result_with(&id, t0 + Duration::from_secs(5)), word, "case {i}");
        }
        // token failures before any request
        for (w, want) in [("sign in again", "signed-out"), ("setup broken", "signed-out"), ("down", "down"), ("busy", "down"), ("failed", "failed")] {
            *lock(&BOOK) = Book::new();
            let env = Env::new(); *lock(&env.access_err) = Some(w);
            q(&env, "ae", at(t0, 0.0), "tk").unwrap();
            result_with("tk", t0 + Duration::from_secs(4));
            send_due(&env, "tk", at(t0, 5.0));
            assert_eq!((result_with("tk", t0), env.sent(), lock(&BOOK).used), (want, 0, 0), "{w}");
        }
    }

    #[test]
    fn a_non_owner_slot_posts_into_the_stream_chat_and_a_refusal_keeps_googles_reason() {
        let _g = guarded(); let env = Env::new(); let t0 = Instant::now();
        // slot hc is signed in as CHAN_B; the broadcast belongs to CHAN_A
        env.answer(ok_reply(CHAN_B));
        assert!(q(&env, "hc", at(t0, 0.0), "t1").is_ok(), "no wall side owner check");
        result_with("t1", t0 + Duration::from_secs(4));
        send_due(&env, "t1", at(t0, 5.0));
        assert_eq!((env.sent(), state("t1")), (1, St::Posted));
        assert_eq!(why_with("t1"), None);
        // the same slot as a new message, refused by Google
        *lock(&BOOK) = Book::new(); let env = Env::new();
        env.answer(err_reply(403, "forbidden"));
        lock(&env.channels)[2] = Some("UCfakechannelcccccccccccc".into());
        compose(&env, "personal", at(t0, 0.0), "t2").unwrap();
        result_with("t2", t0 + Duration::from_secs(4));
        send_due(&env, "t2", at(t0, 5.0));
        assert_eq!(why_with("t2"), Some(("forbidden".to_string(), 403)));
        assert!(crate::wall2_youtube_log::test_lines().iter().any(|l| l.starts_with("post-failed denied 403 ") && l.ends_with(" why=forbidden\n") && l.split(' ').count() == 5));
    }

    #[test]
    fn the_log_line_names_only_allow_listed_reasons_while_the_page_keeps_the_letters() {
        let _g = guarded(); let t0 = Instant::now();
        let cases = [("secretWord", "other"), ("someChannelName", "other"), ("liveChatDisabled", "liveChatDisabled"), ("userBanned", "userBanned"), ("slowMode", "slowMode"), ("forbidden", "forbidden")];
        for (i, (raw, logged)) in cases.into_iter().enumerate() {
            *lock(&BOOK) = Book::new(); let env = Env::new(); let id = format!("L{i}");
            let before = crate::wall2_youtube_log::test_lines().len();
            env.answer(err_reply(403, raw));
            q(&env, "ae", at(t0, 0.0), &id).unwrap();
            result_with(&id, t0 + Duration::from_secs(4));
            send_due(&env, &id, at(t0, 5.0));
            // the page may still see the letters only token
            assert_eq!(why_with(&id), Some((raw.to_string(), 403)), "{raw:?}");
            let lines = crate::wall2_youtube_log::test_lines();
            let line = lines[before..].iter().find(|l| l.starts_with("post-failed ")).expect("a post-failed line");
            assert!(line.ends_with(&format!(" why={logged}\n")), "{raw:?} {line:?}");
            assert!(!line.contains(raw) || raw == logged, "{line:?}");
        }
    }

    #[test]
    fn the_reason_token_is_kept_only_when_it_is_letters_and_short() {
        let _g = guarded(); let t0 = Instant::now();
        let cases = [("forbidden", "forbidden"), ("with space", "other"), ("a1", "other"), ("", "other")];
        for (i, (raw, want)) in cases.into_iter().enumerate() {
            *lock(&BOOK) = Book::new(); let env = Env::new(); let id = format!("w{i}");
            env.answer(err_reply(403, raw));
            q(&env, "ae", at(t0, 0.0), &id).unwrap();
            result_with(&id, t0 + Duration::from_secs(4));
            send_due(&env, &id, at(t0, 5.0));
            assert_eq!(why_with(&id), Some((want.to_string(), 403)), "{raw:?}");
        }
        // no reason in the reply at all
        *lock(&BOOK) = Book::new(); let env = Env::new();
        env.answer(reply(403, "not json"));
        q(&env, "ae", at(t0, 0.0), "w9").unwrap();
        result_with("w9", t0 + Duration::from_secs(4));
        send_due(&env, "w9", at(t0, 5.0));
        assert_eq!(why_with("w9"), Some(("other".to_string(), 403)));
    }

    #[test]
    fn a_401_refreshes_once_then_retries() {
        let _g = guarded(); let env = Env::new(); let t0 = Instant::now();
        env.answer(reply(401, "{}")); env.answer(ok_reply(CHAN_A));
        q(&env, "ae", at(t0, 0.0), "t1").unwrap();
        result_with("t1", t0 + Duration::from_secs(4));
        send_due(&env, "t1", at(t0, 5.0));
        assert_eq!(result_with("t1", t0), "posted");
        assert_eq!(*lock(&env.access_calls), vec![false, true]);
        assert_eq!(env.sent(), 2);
    }

    #[test]
    fn project_quota_reply_spends_the_day_and_network_loss_keeps_units() {
        let _g = guarded(); let env = Env::new(); let t0 = Instant::now();
        env.answer(err_reply(403, "quotaExceeded"));
        q(&env, "ae", at(t0, 0.0), "t1").unwrap();
        result_with("t1", t0 + Duration::from_secs(4));
        send_due(&env, "t1", at(t0, 5.0));
        assert_eq!(lock(&BOOK).used, 1_500);
        assert_eq!(good(&env).1, 1_500);
        *lock(&BOOK) = Book::new(); let env = Env::new();
        q(&env, "ae", at(t0, 0.0), "t2").unwrap();
        result_with("t2", t0 + Duration::from_secs(4));
        send_due(&env, "t2", at(t0, 5.0));
        assert_eq!((result_with("t2", t0), lock(&BOOK).used), ("unknown", 50));
    }

    #[test]
    fn author_mismatch_is_logged_with_a_fixed_word() {
        let _g = guarded(); let env = Env::new(); let t0 = Instant::now();
        env.answer(ok_reply(CHAN_B));
        q(&env, "ae", at(t0, 0.0), "t1").unwrap();
        result_with("t1", t0 + Duration::from_secs(4));
        let before = crate::wall2_youtube_log::test_lines().len();
        send_due(&env, "t1", at(t0, 5.0));
        assert_eq!(result_with("t1", t0), "posted");
        let lines = crate::wall2_youtube_log::test_lines();
        assert!(lines[before..].iter().any(|l| l.starts_with("post-mismatch mismatch 200 ")), "{lines:?}");
    }

    #[test]
    fn text_rules() {
        assert_eq!(check_text(&"a".repeat(200)), Ok(()));
        assert_eq!(check_text(&"a".repeat(201)), Err("too-long"));
        assert_eq!(check_text(&"\u{1f600}".repeat(200)), Ok(()), "code points, not bytes");
        assert_eq!(check_text(""), Err("failed"));
        assert_eq!(check_text("   "), Err("failed"));
        for bad in ["a\nb", "a\u{0}b", "a\u{202e}b", "a\u{200b}b", "a\u{2066}b", "a\u{feff}b", "a\u{061c}b", "a\tb", "a\u{2028}b", "a\u{2029}b"] {
            assert_eq!(check_text(bad), Err("failed"), "{bad:?}");
        }
    }

    #[test]
    fn log_lines_carry_no_text_ids_or_names() {
        let _g = guarded(); let t0 = Instant::now();
        let before = crate::wall2_youtube_log::test_lines().len();
        let env = Env::new(); env.answer(err_reply(403, "forbidden"));
        q(&env, "ae", at(t0, 0.0), "ticket-secret-id").unwrap();
        result_with("ticket-secret-id", t0 + Duration::from_secs(4));
        send_due(&env, "ticket-secret-id", at(t0, 5.0));
        let _ = queue_with(&env, "ae", Some(MSG), "bad\nline", at(t0, 20.0), "x".into());
        let lines = crate::wall2_youtube_log::test_lines();
        assert!(lines.len() > before);
        for line in &lines[before..] {
            for s in [SAY, "Someone", "hello", CHAN_A, CHAN_B, CHAT, MSG, "ticket-secret-id", "fake-access"] { assert!(!line.contains(s), "{line}"); }
            assert!(line.split(" why=").next().unwrap_or("").bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'-' | b' ' | b'\n')), "{line}");
        }
    }

    #[test]
    fn the_real_token_path_always_checks_the_expected_channel() {
        // The fakes enforce the channel check themselves; this pins that the real wiring passes it on.
        let source = include_str!("post_auth.rs");
        let production = source.split("#[cfg(test)]").next().unwrap();
        let real = production.split("fn real_access(").nth(1).expect("real_access exists");
        let body = real.split("\n}").next().unwrap();
        assert!(body.contains("Some(expected)"), "{body}");
        assert!(!body.contains("None"), "{body}");
        let calls = production.matches("access_slot(").count();
        assert_eq!(calls, 3, "access_slot is defined once and called only from real_access and the one handle backfill");
    }

    #[test]
    fn non_wall2_windows_are_refused_and_every_command_checks_first() {
        assert!(crate::wall2_meet::require_wall2("main").is_err());
        assert!(crate::wall2_meet::require_wall2("anything").is_err());
        assert!(crate::wall2_meet::require_wall2(crate::WALL2_LABEL).is_ok());
        let source = include_str!("post.rs");
        let production = source.split("#[cfg(test)]").next().unwrap();
        let function = ["pub async fn ", "wall2_ytpost_"].concat();
        let attribute = ["#[tauri", "::command]"].concat();
        let commands = production.split(function.as_str()).skip(1).map(|r| r.split('(').next().unwrap_or("")).collect::<Vec<_>>();
        assert_eq!(commands, ["queue", "cancel", "result", "why"]);
        // a new message is the same command with no target, so it takes the same gate
        assert!(production.contains("reply_to: Option<String>"));
        for part in production.split(attribute.as_str()).skip(1) {
            let body: String = part.lines().skip(1).take(2).collect::<Vec<_>>().join("\n");
            assert!(body.contains("require(&window)?"), "{body}");
        }
        // One endpoint, a constant, insert only.
        assert_eq!(production.matches("https://").count(), 1);
        assert!(!production.contains("format!(\"https"));
        assert!(!production.contains(".delete(") && !production.contains(".put("));
    }
}
