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
//! `pending`, `posted` and `cancelled` for `result` only.
//!
//! Text rules: 1 to 200 Unicode code points including the "@name " mention the page prefills.
//! Over 200 is `too-long`. Any control (newline included), bidi or zero width character is
//! `failed`; the page already shows the text, so one word is enough.
//!
//! Reload choice: the app has no page load or reload hook, so a ticket is cancelled (and its
//! units refunded) when the page has not polled `result` within `LIVENESS` before the hold ends.
//! The page must poll `result` at least once a second while a ticket is pending. A page that
//! died within the last `LIVENESS` of the hold can still post; a page that died earlier cannot.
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
const TOO_LONG: &str = "too-long";
const GONE: &str = "gone";
const PENDING: &str = "pending";
const POSTED: &str = "posted";
const CANCELLED_WORD: &str = "cancelled";

fn log(event: crate::wall2_youtube_log::Event, reason: crate::wall2_youtube_log::Reason, status: u16, ms: u128) { crate::wall2_youtube_log::write(event, reason, status, ms) }

fn reason_for_word(word: &str) -> crate::wall2_youtube_log::Reason {
    use crate::wall2_youtube_log::Reason;
    match word {
        SIGNED_OUT => Reason::SignInAgain,
        CHAT_ENDED => Reason::Ended,
        CHAT_OFF => Reason::Off,
        NOT_ALLOWED => Reason::Denied,
        TOO_FAST => Reason::Busy,
        "quota" => Reason::Quota,
        TOO_LONG => Reason::Invalid,
        GONE => Reason::NotFound,
        DOWN => Reason::Down,
        CANCELLED_WORD => Reason::Cancelled,
        _ => Reason::Failed,
    }
}

// ---- the text -------------------------------------------------------------------------------

/// Control, bidi and zero width characters: the ones `unsafe_char` names, plus the byte order
/// mark, the Arabic letter mark, the Mongolian vowel separator and the combining grapheme joiner.
fn bad_char(c: char) -> bool { super::unsafe_char(c) || matches!(c, '\u{feff}' | '\u{061c}' | '\u{180e}' | '\u{034f}') }

fn check_text(text: &str) -> Result<(), &'static str> {
    if text.chars().any(bad_char) { return Err(FAILED) }
    let count = text.chars().count();
    if count == 0 || text.trim().is_empty() { return Err(FAILED) }
    if count > TEXT_MAX { return Err(TOO_LONG) }
    Ok(())
}

// ---- seams ----------------------------------------------------------------------------------

/// Where the day's used count lives between runs. Holds a day number and a count, nothing else.
trait BudgetStore: Send + Sync {
    fn load(&self) -> Option<(i64, u32)>;
    fn save(&self, day: i64, used: u32) -> bool;
}

struct FileBudget { path: std::path::PathBuf }
static BUDGET_TMP_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
impl BudgetStore for FileBudget {
    fn load(&self) -> Option<(i64, u32)> {
        let mut bytes = Vec::new();
        std::fs::File::open(&self.path).ok()?.take(BUDGET_MAX + 1).read_to_end(&mut bytes).ok()?;
        if bytes.len() as u64 > BUDGET_MAX { return None }
        let v: Value = serde_json::from_slice(&bytes).ok()?;
        Some((v.get("day")?.as_i64()?, u32::try_from(v.get("used")?.as_u64()?).ok()?))
    }
    fn save(&self, day: i64, used: u32) -> bool {
        let bytes = json!({ "day": day, "used": used }).to_string();
        let Some(parent) = self.path.parent() else { return false };
        if std::fs::create_dir_all(parent).is_err() { return false }
        let n = BUDGET_TMP_SEQ.fetch_add(1, Ordering::SeqCst);
        let temp = parent.join(format!("onair-post-budget-{}-{n}.tmp", std::process::id()));
        if std::fs::write(&temp, bytes).is_err() { return false }
        let ok = std::fs::rename(&temp, &self.path).is_ok();
        if !ok { let _ = std::fs::remove_file(&temp); }
        ok
    }
}

/// Everything outside this module the post path touches.
trait PostEnv: Send + Sync {
    /// The channel id the slot is signed in as.
    fn channel_id(&self, slot: usize) -> Option<String>;
    /// A fresh access token for the slot (the existing refresh path).
    fn access(&self, slot: usize, force: bool) -> Result<String, &'static str>;
    /// Live chat memory: where does this message id belong.
    fn lookup(&self, message_id: &str) -> ReplyLookup;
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
    st: St, done_at: Option<Instant>,
}

struct Book { loaded: bool, day: i64, used: u32, last: [Option<Instant>; 3], tickets: Vec<Ticket> }
impl Book {
    const fn new() -> Self { Self { loaded: false, day: i64::MIN, used: 0, last: [None; 3], tickets: Vec::new() } }
    /// Brings the day's count in from the store once, then rolls the day over.
    fn day(&mut self, store: &dyn BudgetStore, unix: u64) {
        if !self.loaded {
            self.loaded = true;
            if let Some((day, used)) = store.load() { self.day = day; self.used = used; }
        }
        let today = pacific_day(unix);
        if self.day != today { self.day = today; self.used = 0; }
    }
    fn pending(&self, slot: usize) -> bool { self.tickets.iter().any(|t| t.slot == slot && matches!(t.st, St::Held | St::Sending)) }
    fn refund(&mut self, id: &str, store: &dyn BudgetStore) {
        let Some(t) = self.tickets.iter().find(|t| t.id == id) else { return };
        let (slot, reserved, prev) = (t.slot, t.reserved_at, t.prev_last);
        self.used = self.used.saturating_sub(POST_UNITS);
        if self.last[slot] == Some(reserved) { self.last[slot] = prev; }
        let _ = store.save(self.day, self.used);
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
fn queue_with(env: &dyn PostEnv, slot: &str, reply_to: &str, text: &str, now: Moment, id: String) -> Result<String, &'static str> {
    use crate::wall2_youtube_log::{Event, Reason};
    let fail = |word: &'static str| { log(Event::PostFailed, reason_for_word(word), 0, 0); Err(word) };
    let Some(slot) = super::post_auth::slot_index(slot) else { return fail(FAILED) };
    if !live::valid_message_id(reply_to) { return fail(FAILED) }
    if let Err(word) = check_text(text) { return fail(word) }
    let Some(channel_id) = env.channel_id(slot) else { return fail(SIGNED_OUT) };
    let chat_id = match env.lookup(reply_to) {
        ReplyLookup::Ended => return fail(CHAT_ENDED),
        ReplyLookup::Off => return fail(CHAT_OFF),
        ReplyLookup::Gone => return fail(GONE),
        ReplyLookup::Found { chat_id, channel_id: Some(owner) } if owner == channel_id => chat_id,
        ReplyLookup::Found { .. } => return fail(NOT_ALLOWED),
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
    book.last[slot] = Some(now.at);
    book.tickets.push(Ticket {
        id: id.clone(), slot, channel_id, chat_id, reply_to: reply_to.to_string(), text: text.to_string(),
        due: now.at + HOLD, last_poll: now.at, reserved_at: now.at, prev_last, st: St::Held, done_at: None,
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
    let Some(t) = book.ticket(id) else { return GONE };
    t.last_poll = now;
    match t.st {
        St::Held | St::Sending => PENDING,
        St::Posted => POSTED,
        St::Failed(word) => word,
    }
}

// ---- send -----------------------------------------------------------------------------------

#[derive(Debug, PartialEq)]
enum Step { NotYet, Done }

/// What Google's refusal means, as one fixed word.
fn insert_error(reply: &HttpReply) -> &'static str {
    let body: Value = serde_json::from_slice(&reply.body).unwrap_or(Value::Null);
    let reason = body.pointer("/error/errors/0/reason").and_then(Value::as_str).unwrap_or("");
    match reason {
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
        s if s >= 500 => DOWN,
        _ => FAILED,
    }
}

fn token_error(word: &'static str) -> &'static str {
    match word { DOWN | BUSY => DOWN, FAILED => FAILED, _ => SIGNED_OUT }
}

fn insert_body(chat_id: &str, text: &str) -> String {
    json!({ "snippet": { "liveChatId": chat_id, "type": "textMessageEvent", "textMessageDetails": { "messageText": text } } }).to_string()
}

/// Called once the hold may be over. Before the due time it does nothing. At the due time it
/// checks the page is still polling, checks slot, channel and chat again, then sends once.
fn send_due(env: &dyn PostEnv, id: &str, now: Moment) -> Step {
    use crate::wall2_youtube_log::{Event, Reason};
    let (slot, channel_id, chat_id, text) = {
        let mut book = lock(&BOOK);
        let Some(t) = book.ticket(id) else { return Step::Done };
        if t.st != St::Held { return Step::Done }
        if now.at < t.due { return Step::NotYet }
        let (slot, channel_id, chat_id, reply_to, text) = (t.slot, t.channel_id.clone(), t.chat_id.clone(), t.reply_to.clone(), t.text.clone());
        let page_alive = now.at.saturating_duration_since(t.last_poll) <= LIVENESS;
        let refuse: Option<&'static str> = if !page_alive {
            Some(CANCELLED_WORD)
        } else if env.channel_id(slot).as_deref() != Some(channel_id.as_str()) {
            Some(SIGNED_OUT)
        } else {
            match env.lookup(&reply_to) {
                ReplyLookup::Found { chat_id: now_chat, channel_id: Some(owner) } if now_chat == chat_id && owner == channel_id => None,
                ReplyLookup::Found { channel_id: Some(owner), .. } if owner == channel_id => Some(CHAT_ENDED),
                ReplyLookup::Found { .. } => Some(NOT_ALLOWED),
                ReplyLookup::Gone => Some(GONE),
                ReplyLookup::Off => Some(CHAT_OFF),
                ReplyLookup::Ended => Some(CHAT_ENDED),
            }
        };
        if let Some(word) = refuse {
            book.refund(id, env.store());
            book.finish(id, St::Failed(word), now.at);
            drop(book);
            let event = if word == CANCELLED_WORD { Event::PostCancelled } else { Event::PostFailed };
            log(event, reason_for_word(word), 0, 0);
            return Step::Done;
        }
        if let Some(t) = book.ticket(id) { t.st = St::Sending; }
        book.last[slot] = Some(now.at);
        (slot, channel_id, chat_id, text)
    };
        let started = Instant::now();
    let body = insert_body(&chat_id, &text);
    let outcome = send_insert(env, slot, &body);
    let ms = started.elapsed().as_millis();
    let mut book = lock(&BOOK);
    match outcome {
        Sent::Before(word) => {
            // The request never went out: the units come back.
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
            drop(book);
            let reason = if word == "quota" { Reason::QuotaAll } else { reason_for_word(word) };
            log(Event::PostFailed, reason, reply.status, ms);
        }
        Sent::Lost => {
            // The request may have reached Google, so the units stay spent.
            book.finish(id, St::Failed(DOWN), now.at);
            drop(book);
            log(Event::PostFailed, Reason::Down, 0, ms);
        }
    }
    Step::Done
}

enum Sent { Before(&'static str), Reply(HttpReply), Lost }

fn send_insert(env: &dyn PostEnv, slot: usize, body: &str) -> Sent {
    let mut access = match env.access(slot, false) { Ok(a) => a, Err(w) => return Sent::Before(token_error(w)) };
    let mut retried = false;
    loop {
        match env.http().post_json(INSERT_URL, &access, body, REPLY_BODY, POST_TIMEOUT) {
            Err(()) => return Sent::Lost,
            Ok(reply) if reply.status == 401 && !retried => {
                retried = true;
                access = match env.access(slot, true) { Ok(a) => a, Err(w) => return Sent::Before(token_error(w)) };
            }
            Ok(reply) => return Sent::Reply(reply),
        }
    }
}

// ---- commands -------------------------------------------------------------------------------

use tauri::{Manager, WebviewWindow};

struct RealEnv { app: tauri::AppHandle, store: FileBudget }
impl PostEnv for RealEnv {
    fn channel_id(&self, slot: usize) -> Option<String> { super::post_auth::real_channel_id(slot) }
    fn access(&self, slot: usize, force: bool) -> Result<String, &'static str> { super::post_auth::real_access(&self.app, slot, force) }
    fn lookup(&self, message_id: &str) -> ReplyLookup { live::reply_lookup(message_id) }
    fn http(&self) -> &dyn Http { &RealHttp }
    fn store(&self) -> &dyn BudgetStore { &self.store }
}

fn real_env(app: &tauri::AppHandle) -> Result<RealEnv, String> {
    let path = app.path().app_config_dir().map_err(|_| FAILED.to_string())?.join(BUDGET_FILE);
    Ok(RealEnv { app: app.clone(), store: FileBudget { path } })
}

fn moment() -> Moment { Moment { at: Instant::now(), unix: unix_now() } }

#[tauri::command]
pub async fn wall2_ytpost_queue(window: WebviewWindow, slot: String, reply_to: String, text: String) -> Result<String, String> {
    require(&window)?;
    let env = real_env(window.app_handle())?;
    let spare = real_env(window.app_handle())?;
    tauri::async_runtime::spawn_blocking(move || {
        let id = crate::wall2_oauth::random_b64(12).ok_or_else(|| FAILED.to_string())?;
        let ticket = queue_with(&env, &slot, &reply_to, &text, moment(), id).map_err(str::to_string)?;
        let runner = ticket.clone();
        let spawned = std::thread::Builder::new().name("wall2-ytpost".into()).spawn(move || {
            while send_due(&env, &runner, moment()) == Step::NotYet { std::thread::sleep(Duration::from_millis(100)); }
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

    struct MemBudget { v: Mutex<Option<(i64, u32)>>, fail: AtomicBool }
    impl MemBudget { fn new() -> Self { Self { v: Mutex::new(None), fail: AtomicBool::new(false) } } }
    impl BudgetStore for MemBudget {
        fn load(&self) -> Option<(i64, u32)> { *lock(&self.v) }
        fn save(&self, day: i64, used: u32) -> bool { if self.fail.load(Ordering::SeqCst) { return false } *lock(&self.v) = Some((day, used)); true }
    }

    struct Env {
        channels: Mutex<[Option<String>; 3]>,
        lookup: Mutex<ReplyLookup>,
        replies: Mutex<VecDeque<Result<HttpReply, ()>>>,
        posts: Mutex<Vec<(String, String)>>,
        access_calls: Mutex<Vec<bool>>,
        access_err: Mutex<Option<&'static str>>,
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
        fn access(&self, _slot: usize, force: bool) -> Result<String, &'static str> {
            lock(&self.access_calls).push(force);
            match *lock(&self.access_err) { Some(w) => Err(w), None => Ok("fake-access".into()) }
        }
        fn lookup(&self, _m: &str) -> ReplyLookup { match &*lock(&self.lookup) {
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
    fn q(env: &Env, slot: &str, m: Moment, id: &str) -> Result<String, &'static str> { queue_with(env, slot, MSG, SAY, m, id.into()) }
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
        assert_eq!(env.store.load().unwrap().1, 0);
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
        assert!(file.load().is_none());
        assert!(file.save(20_000, 350));
        assert_eq!(FileBudget { path: dir.join(BUDGET_FILE) }.load(), Some((20_000, 350)));
        let text = std::fs::read_to_string(dir.join(BUDGET_FILE)).unwrap();
        assert_eq!(serde_json::from_str::<Value>(&text).unwrap().as_object().unwrap().len(), 2);
        std::fs::write(dir.join(BUDGET_FILE), "garbage").unwrap();
        assert!(file.load().is_none());
        let _ = std::fs::remove_dir_all(&dir);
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
        assert_eq!(q(&env, "hc", at(t0, 0.0), "t1"), Err("not-allowed"), "broadcast belongs to slot ae");
        assert_eq!(q(&env, "personal", at(t0, 0.0), "t1"), Err("signed-out"));
        *lock(&env.lookup) = ReplyLookup::Found { chat_id: CHAT.into(), channel_id: None };
        assert_eq!(q(&env, "ae", at(t0, 0.0), "t1"), Err("not-allowed"));
        for (l, word) in [(ReplyLookup::Gone, "gone"), (ReplyLookup::Ended, "chat-ended"), (ReplyLookup::Off, "chat-off")] {
            *lock(&env.lookup) = l;
            assert_eq!(q(&env, "ae", at(t0, 0.0), "t1"), Err(word));
        }
        assert_eq!(q(&env, "other", at(t0, 0.0), "t1"), Err("failed"));
        assert_eq!(queue_with(&env, "ae", "bad id!", SAY, at(t0, 0.0), "t".into()), Err("failed"));
        assert_eq!(lock(&BOOK).used, 0);
        assert!(lock(&BOOK).tickets.is_empty());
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
        // the broadcast's owner changes
        *lock(&BOOK) = Book::new(); let env = Env::new(); q(&env, "ae", at(t0, 0.0), "t3").unwrap();
        *lock(&env.lookup) = found(CHAN_B);
        result_with("t3", t0 + Duration::from_secs(4));
        send_due(&env, "t3", at(t0, 5.0));
        assert_eq!((env.sent(), state("t3")), (0, St::Failed("not-allowed")));
        // the message ages out
        *lock(&BOOK) = Book::new(); let env = Env::new(); q(&env, "ae", at(t0, 0.0), "t4").unwrap();
        *lock(&env.lookup) = ReplyLookup::Gone;
        result_with("t4", t0 + Duration::from_secs(4));
        send_due(&env, "t4", at(t0, 5.0));
        assert_eq!((env.sent(), state("t4")), (0, St::Failed("gone")));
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
            (reply(403, "{}"), "not-allowed"),
            (err_reply(403, "rateLimitExceeded"), "too-fast"),
            (reply(429, "{}"), "too-fast"),
            (err_reply(403, "quotaExceeded"), "quota"),
            (err_reply(400, "messageTextTooLong"), "too-long"),
            (err_reply(403, "insufficientPermissions"), "signed-out"),
            (reply(401, "{}"), "signed-out"),
            (reply(503, "{}"), "down"),
            (reply(598, ""), "down"),
            (Err(()), "down"),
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
        assert_eq!(env.store.load().unwrap().1, 1_500);
        *lock(&BOOK) = Book::new(); let env = Env::new();
        q(&env, "ae", at(t0, 0.0), "t2").unwrap();
        result_with("t2", t0 + Duration::from_secs(4));
        send_due(&env, "t2", at(t0, 5.0));
        assert_eq!((result_with("t2", t0), lock(&BOOK).used), ("down", 50));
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
        for bad in ["a\nb", "a\u{0}b", "a\u{202e}b", "a\u{200b}b", "a\u{2066}b", "a\u{feff}b", "a\u{061c}b", "a\tb"] {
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
        let _ = queue_with(&env, "ae", MSG, "bad\nline", at(t0, 20.0), "x".into());
        let lines = crate::wall2_youtube_log::test_lines();
        assert!(lines.len() > before);
        for line in &lines[before..] {
            for s in [SAY, "Someone", "hello", CHAN_A, CHAN_B, CHAT, MSG, "ticket-secret-id", "fake-access"] { assert!(!line.contains(s), "{line}"); }
            assert!(line.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'-' | b' ' | b'\n')), "{line}");
        }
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
        assert_eq!(commands, ["queue", "cancel", "result"]);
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
