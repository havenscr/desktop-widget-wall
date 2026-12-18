//! Bounded, read-only YouTube live state and chat.

use super::{access_with, api_url, clean_text, id_chars, lock, pacific_day, read_error, reason_of, Ctx, HttpReply, BUSY, DOWN, FAILED, NOT_FOUND, QUOTA_ALL, READ_BODY, READ_TIMEOUT, SIGN_AGAIN};
use serde::Serialize;
use serde_json::Value;
use std::collections::VecDeque;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Instant;
use tauri::Manager;

// Mirrors the study's videos.list read each 60 seconds.
const STATUS_FLOOR: u64 = 60;
// Mirrors the brief's 15 second Check again floor.
const STATUS_FRESH_FLOOR: u64 = 15;
// Mirrors half the parent's ten minute liked-list lifetime.
const FIND_FLOOR: u64 = 300;
// The upcoming broadcast list is read at most this often (seconds), and on the first find of a sign in.
const UPCOMING_FLOOR: u64 = 900;
// Mirrors the study's ten second chat floor.
const CHAT_FLOOR: u64 = 10;
// Mirrors a whole day of reads while On Air shows: one details read a minute and one candidate
// read each five minutes is 1,728 units, plus room for Check again. On the owner path (broadcast
// list) a day is details 1,440 + active 288 + upcoming 96 + the reader check 1 = 1,825, plus Check
// again 40 inside the cap = 1,865. These are charged to the status day even when a slot token
// belongs to the posting client's own project: conservative on purpose.
//
// Budget plan. Google's default is 10,000 units a day per project, and every local cap draws on it
// (units a day, worst case): status 2,000 (this constant; Check again is inside it), chat 3,000
// (CHAT_DAILY_UNITS), posting 1,500 (POST_DAILY_UNITS in post.rs), music and playlist search
// 20 searches at 100 units each = 2,000 (SEARCH_DAILY), own playlist details 20 an hour = 480
// (DETAILS_HOURLY). Total 8,980, leaving about 1,000 of the 10,000 for list pages, which
// are cached and not capped. A Watch mixed search is one of the 20 plus up to three one-unit reads
// (videos, channel, playlists), at most 60 a day from that 1,000. The Watch channel page's two reads (a
// channel's name and counts, its playlists; channels.rs) share 12 an hour, at most 288 a day from it, so
// about 650 are left for list pages. Raise one cap only by lowering another.
const STATUS_DAILY_UNITS: u32 = 2_000;
// Fixed words a status read adds to the shared ones, so the card never says "no network" for a reply
// that did arrive: YouTube answered with a server error, an unreadable body or an unknown status;
// or YouTube answered 403 for a reason that is not quota, busy or setup.
const ANSWERED: &str = "answered-error";
const REFUSED: &str = "refused";
const MALFORMED: &str = "malformed";
// Check again may spend this many of the status units a day, past the 60 second floor.
const FRESH_DAILY_UNITS: u32 = 40;
// One videos.list names at most 50 ids.
const MAX_DETAIL_IDS: usize = 50;
// Units of the status day that only the scheduled minute reads may use, so Check again never starves them.
const STATUS_RESERVE: u32 = 200;
// Mirrors a show that starts up to an hour after its scheduled time still reading as scheduled.
const LATE_GRACE: u64 = 60 * 60;
// For this long past a scheduled start (seconds), every status read (each minute) also looks for the
// live broadcast. A find costs find_cost (3 or 4 units) where a plain minute read costs 1, so a show
// that starts late spends about 30 to 40 more units; the status day's headroom (about 175) covers four
// or five late shows a day before the card says the reads are used up.
const LATE_FIND: u64 = 15 * 60;
// Lowered from the study's 4,000 so the day's caps stay under the budget plan above.
const CHAT_DAILY_UNITS: u32 = 3_000;
// Mirrors the study's last 30 YouTube messages.
const CHAT_KEEP: usize = 30;
// Mirrors three missed status reads.
const STATUS_STALE: u64 = 180;
// Mirrors six missed chat reads.
const CHAT_STALE: u64 = 60;
// Mirrors memory retained only for one show.
const CHAT_FORGET: u64 = 2 * 60 * 60;
// Mirrors the brief's 1 KB channel file cap.
const CHANNEL_MAX: u64 = 1_024;
static CHANNEL_TMP_SEQ: AtomicU64 = AtomicU64::new(0);
static STATE_WRITE: Mutex<()> = Mutex::new(());

#[derive(Clone, Copy, PartialEq)]
enum ReadKind { Channel, Find, Details, Chat, Logo }

#[derive(Clone, PartialEq)]
enum ChannelRef { Handle(String), Id(String) }

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Channel { channel_id: String, title: String }

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChannelState { set: bool, title: Option<String> }

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveStatus {
    state: &'static str,
    started_at: Option<u64>,
    scheduled_at: Option<u64>,
    viewers: Option<u32>,
    chat: bool,
    read_at: Option<u64>,
    stale: bool,
    word: Option<&'static str>,
    status_left: u32,
    chat_left: u32,
    /// True when today's Check again reads are used up; minute reads go on.
    fresh_used_up: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatMessage { id: String, name: String, text: String, at: u64, super_chat: Option<String>, avatar: Option<String> }

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveChat {
    state: &'static str,
    messages: Vec<ChatMessage>,
    read_at: Option<u64>,
    stale: bool,
    stopped_at: Option<u64>,
    word: Option<&'static str>,
}

struct Live {
    channel: Option<Channel>,
    candidates: Vec<String>,
    candidates_at: Option<u64>,
    find_attempt: Option<u64>,
    details_attempt: Option<u64>,
    chat_attempt: Option<u64>,
    find_inflight: Option<u64>,
    details_inflight: Option<u64>,
    chat_inflight: Option<u64>,
    status: LiveStatus,
    status_day: i64,
    status_used: u32,
    fresh_used: u32,
    /// Scheduled start (ms) a successful candidate read has already covered, so the start trigger fires once.
    start_found: Option<u64>,
    /// Ids of known scheduled or live videos, read again until a details read shows them over.
    kept: Vec<String>,
    quota_all_day: Option<i64>,
    busy_until: u64,
    chat_id: Option<String>,
    /// The channel that owns the live broadcast `chat_id` belongs to (video `snippet.channelId`).
    chat_channel_id: Option<String>,
    last_live_at: Option<u64>,
    refresh_candidates: bool,
    /// The read sign in's own channel id (compared in Rust, never logged or returned): `None` until
    /// checked, then `Some(None)` when it has no channel. One read a sign in; `clear` drops it.
    reader_channel: Option<Option<String>>,
    /// A posting slot that failed a broadcast read is not tried again until this time (unix seconds).
    owner_off_until: u64,
    /// The read sign in's broadcast read, when refused, is not tried again until this time (unix seconds).
    reader_off_until: u64,
    /// When the upcoming broadcast read was last attempted (any outcome); `None` means read it on the next find.
    upcoming_at: Option<u64>,
    last_active_log: Option<[u32; 1]>,
    last_upcoming_log: Option<[u32; 1]>,
    /// Last values written to the log, so an unchanged read adds no line.
    last_uploads_log: Option<[u32; 3]>,
    last_details_log: Option<[u32; 6]>,
    last_owner_log: Option<[u32; 2]>,
    chat: LiveChat,
    chat_day: i64,
    chat_used: u32,
    page_token: Option<String>,
    poll_secs: u64,
}

impl Live {
    fn new() -> Self {
        Self {
            channel: None, candidates: Vec::new(), candidates_at: None,
            find_attempt: None, details_attempt: None, chat_attempt: None,
            find_inflight: None, details_inflight: None, chat_inflight: None,
            status: LiveStatus {
                state: "not-set-up", started_at: None, scheduled_at: None,
                viewers: None, chat: false, read_at: None, stale: false,
                word: None, status_left: STATUS_DAILY_UNITS, chat_left: CHAT_DAILY_UNITS, fresh_used_up: false,
            },
            status_day: i64::MIN, status_used: 0, fresh_used: 0, start_found: None, kept: Vec::new(),
            quota_all_day: None, busy_until: 0,
            chat_id: None, chat_channel_id: None, last_live_at: None, refresh_candidates: false,
            reader_channel: None, owner_off_until: 0, reader_off_until: 0, upcoming_at: None, last_active_log: None, last_upcoming_log: None, last_uploads_log: None, last_details_log: None, last_owner_log: None,
            chat: LiveChat { state: "off", messages: Vec::new(), read_at: None, stale: false, stopped_at: None, word: None },
            chat_day: i64::MIN, chat_used: 0, page_token: None, poll_secs: CHAT_FLOOR,
        }
    }
    fn days(&mut self, now: u64) {
        let day = pacific_day(now);
        if self.status_day != day { self.status_day = day; self.status_used = 0; self.fresh_used = 0; self.quota_all_day = None; }
        if self.chat_day != day { self.chat_day = day; self.chat_used = 0; self.chat.stopped_at = None; if self.chat.state == "quota" { self.chat.state = "off"; } }
    }
    fn status_answer(&self, now: u64) -> LiveStatus {
        let mut out = self.status.clone();
        out.stale = out.read_at.map_or(self.channel.is_some() && out.state != "signed-out", |at| now.saturating_sub(at) >= STATUS_STALE);
        out.status_left = STATUS_DAILY_UNITS.saturating_sub(self.status_used);
        out.chat_left = CHAT_DAILY_UNITS.saturating_sub(self.chat_used);
        out.fresh_used_up = self.fresh_used.saturating_add(self.find_cost(now)) > FRESH_DAILY_UNITS;
        out
    }
    /// The most one find and its details read can spend: the reader check when it is still due,
    /// the active read, the upcoming read when due (or the uploads read a refusal falls back to),
    /// and the details read.
    fn find_cost(&self, now: u64) -> u32 {
        let reader_check = u32::from(self.reader_channel.is_none());
        let upcoming = self.upcoming_at.is_none_or(|at| now.saturating_sub(at) >= UPCOMING_FLOOR);
        reader_check + 1 + if upcoming { 2 } else { 1 } + 1
    }
    fn chat_answer(&self, now: u64) -> LiveChat {
        let mut out = self.chat.clone();
        out.stale = out.read_at.is_some_and(|at| now.saturating_sub(at) >= CHAT_STALE);
        out
    }
    fn drop_chat(&mut self, ended: bool, now: u64) {
        self.chat_id = None; self.chat_channel_id = None; self.page_token = None; self.poll_secs = CHAT_FLOOR;
        self.status.chat = false;
        if ended { self.chat.state = "ended"; self.refresh_candidates = true; }
        if ended || self.last_live_at.is_some_and(|at| now.saturating_sub(at) >= CHAT_FORGET) { self.chat.messages.clear(); }
    }
}

static LIVE: Mutex<Option<Live>> = Mutex::new(None);
static GEN: AtomicU64 = AtomicU64::new(0);

fn with_live<R>(f: impl FnOnce(&mut Live) -> R) -> R { f(lock(&LIVE).get_or_insert_with(Live::new)) }
fn put_live<R>(generation: u64, f: impl FnOnce(&mut Live) -> R) -> Option<R> {
    let mut state = lock(&LIVE);
    if GEN.load(Ordering::SeqCst) != generation { return None }
    Some(f(state.get_or_insert_with(Live::new)))
}

/// Clears account and show memory. Quota counts and Google stop gates belong to the client and
/// survive every clear, including sign-out and client changes.
pub(super) fn clear(_keep_counts: bool) {
    let _write = lock(&STATE_WRITE);
    clear_locked();
}

fn clear_locked() {
    let mut state = lock(&LIVE);
    GEN.fetch_add(1, Ordering::SeqCst);
    let kept = state.as_ref().map(|v| (
        v.status_day, v.status_used, v.chat_day, v.chat_used,
        v.quota_all_day, v.busy_until, v.fresh_used,
    ));
    *state = kept.map(|(sd, su, cd, cu, quota, busy, fu)| {
        let mut v = Live::new();
        v.status_day = sd; v.status_used = su; v.fresh_used = fu;
        v.chat_day = cd; v.chat_used = cu;
        v.quota_all_day = quota; v.busy_until = busy;
        v
    });
}

#[cfg(test)]
pub(super) fn reset_for_test() {
    let _write = lock(&STATE_WRITE);
    GEN.fetch_add(1, Ordering::SeqCst);
    *lock(&LIVE) = None;
}

struct Lease { generation: u64, find: bool, details: bool, chat: bool }
impl Drop for Lease {
    fn drop(&mut self) {
        let mut state = lock(&LIVE);
        let Some(v) = state.as_mut() else { return };
        if self.find && v.find_inflight == Some(self.generation) { v.find_inflight = None; }
        if self.details && v.details_inflight == Some(self.generation) { v.details_inflight = None; }
        if self.chat && v.chat_inflight == Some(self.generation) { v.chat_inflight = None; }
    }
}

fn safe_chars(s: &str) -> bool { !s.chars().any(super::unsafe_char) }
fn valid_handle(s: &str) -> bool { (3..=30).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-')) }
fn valid_channel_id(s: &str) -> bool { s.starts_with("UC") && id_chars(s, 24..=24) }

fn parse_channel(text: &str) -> Option<ChannelRef> {
    let text = text.trim();
    if !safe_chars(text) { return None }
    if let Some(handle) = text.strip_prefix('@') { return valid_handle(handle).then(|| ChannelRef::Handle(handle.to_string())) }
    if valid_channel_id(text) { return Some(ChannelRef::Id(text.to_string())) }
    let rest = ["https://www.youtube.com/", "https://youtube.com/", "www.youtube.com/", "youtube.com/"]
        .iter().find_map(|prefix| text.strip_prefix(prefix))?;
    let rest = rest.strip_suffix('/').unwrap_or(rest);
    if let Some(handle) = rest.strip_prefix('@') { return valid_handle(handle).then(|| ChannelRef::Handle(handle.to_string())) }
    rest.strip_prefix("channel/").filter(|id| valid_channel_id(id)).map(|id| ChannelRef::Id(id.to_string()))
}

fn read_channel(path: &Path) -> Option<Channel> {
    let mut bytes = Vec::new();
    std::fs::File::open(path).ok()?.take(CHANNEL_MAX + 1).read_to_end(&mut bytes).ok()?;
    if bytes.len() as u64 > CHANNEL_MAX { return None }
    let value: Value = serde_json::from_slice(&bytes).ok()?;
    let channel_id = value.get("channelId")?.as_str()?;
    if !valid_channel_id(channel_id) { return None }
    let title = clean_text(value.get("title"), 100)?;
    Some(Channel { channel_id: channel_id.to_string(), title })
}

fn write_channel(path: &Path, channel: &Channel) -> Result<(), &'static str> {
    let bytes = serde_json::to_vec(channel).map_err(|_| FAILED)?;
    if bytes.len() as u64 > CHANNEL_MAX { return Err(FAILED) }
    let parent = path.parent().ok_or(FAILED)?;
    std::fs::create_dir_all(parent).map_err(|_| FAILED)?;
    let sequence = CHANNEL_TMP_SEQ.fetch_add(1, Ordering::SeqCst);
    let temp = parent.join(format!("onair-channel-{}-{sequence}.tmp", std::process::id()));
    if std::fs::write(&temp, bytes).is_err() { return Err(FAILED) }
    let result = std::fs::rename(&temp, path).map_err(|_| FAILED);
    if result.is_err() { let _ = std::fs::remove_file(&temp); }
    result
}

fn finish_channel_write(generation: u64, path: &Path, channel: &Channel) -> Result<(), &'static str> {
    let _write = lock(&STATE_WRITE);
    if GEN.load(Ordering::SeqCst) != generation { return Err(FAILED) }
    write_channel(path, channel)?;
    clear_locked();
    Ok(())
}

fn channel_state(channel: Option<Channel>) -> ChannelState { ChannelState { set: channel.is_some(), title: channel.map(|v| v.title) } }

fn gate_word(now: u64) -> Option<&'static str> {
    with_live(|v| {
        v.days(now);
        if v.quota_all_day == Some(v.status_day) { Some(QUOTA_ALL) }
        else if now < v.busy_until { Some(BUSY) }
        else { None }
    })
}

fn record_gate(now: u64, word: &'static str) {
    with_live(|v| {
        v.days(now);
        if word == QUOTA_ALL { v.quota_all_day = Some(v.status_day); }
        if word == BUSY { v.busy_until = v.busy_until.max(now + 60); }
    });
}

fn begin_attempt(generation: u64, kind: ReadKind, now: u64) -> Result<(), &'static str> {
    let mut state = lock(&LIVE);
    if GEN.load(Ordering::SeqCst) != generation { return Err(FAILED) }
    let v = state.get_or_insert_with(Live::new);
    v.days(now);
    if v.quota_all_day == Some(v.status_day) { return Err(QUOTA_ALL) }
    if now < v.busy_until { return Err(BUSY) }
    let (used, limit, cost) = if kind == ReadKind::Chat {
        (&mut v.chat_used, CHAT_DAILY_UNITS, 5)
    } else {
        (&mut v.status_used, STATUS_DAILY_UNITS, 1)
    };
    if used.saturating_add(cost) > limit { return Err("quota") }
    *used += cost;
    match kind {
        ReadKind::Find => v.find_attempt = Some(now),
        ReadKind::Details => v.details_attempt = Some(now),
        ReadKind::Chat => v.chat_attempt = Some(now),
        ReadKind::Channel | ReadKind::Logo => {}
    }
    Ok(())
}

fn refund_transport(kind: ReadKind) {
    with_live(|v| {
        if kind == ReadKind::Chat { v.chat_used = v.chat_used.saturating_sub(5); }
        else { v.status_used = v.status_used.saturating_sub(1); }
    });
}

fn live_get(
    ctx: &Ctx, endpoint: &str, params: &[(&str, &str)], kind: ReadKind,
    generation: u64, now: u64,
) -> Result<Value, &'static str> {
    live_get_from(ctx, &NoOwner, &Source::Reader, endpoint, params, kind, generation, now)
}

#[allow(clippy::too_many_arguments)]
fn live_get_from(
    ctx: &Ctx, owner: &dyn OwnerAccess, source: &Source, endpoint: &str, params: &[(&str, &str)], kind: ReadKind,
    generation: u64, now: u64,
) -> Result<Value, &'static str> {
    use crate::wall2_youtube_log::{write, Event, Reason};
    // The one place a posting token is taken, and only for the broadcast list.
    if matches!(source, Source::Slot(..)) && endpoint != BROADCASTS { return Err(FAILED) }
    let chat = kind == ReadKind::Chat;
    let (ok, failed) = if chat {
        (Event::ChatOk, Event::ChatFailed)
    } else {
        (Event::LiveOk, Event::LiveFailed)
    };
    let url = api_url(endpoint, params);
    let started = Instant::now();
    let mut forced = false;
    loop {
        let token = match source {
            Source::Reader => access_with(ctx.client, forced, ctx.http, ctx.creds)?,
            Source::Slot(slot, expected) => owner.slot_token(*slot, forced, expected)?,
        };
        begin_attempt(generation, kind, now)?;
        let reply = match ctx.http.get(&url, &token, READ_BODY, READ_TIMEOUT) {
            Ok(v) => v,
            Err(()) => {
                refund_transport(kind);
                write(failed, Reason::Down, 0, started.elapsed().as_millis());
                return Err(DOWN)
            }
        };
        if reply.status == 401 && !forced { forced = true; continue }
        let ended = chat && chat_ended(&reply);
        let result = if ended { Err("ended") }
            else if (200..300).contains(&reply.status) {
                serde_json::from_slice(&reply.body).map_err(|_| MALFORMED)
            } else { Err(read_error(&reply, false)) };
        match result {
            Ok(value) => { write(ok, Reason::None, reply.status, started.elapsed().as_millis()); return Ok(value) }
            Err("ended") => { write(failed, Reason::Ended, reply.status, started.elapsed().as_millis()); return Err("ended") }
            Err(word) => {
                // A logo read is cosmetic: its quota or busy reply must not stop status and chat.
                if kind != ReadKind::Logo { record_gate(now, word); }
                write(failed, reason_of(if word == MALFORMED { DOWN } else { word }), reply.status, started.elapsed().as_millis());
                return Err(word_for(kind, reply.status, word))
            }
        }
    }
}

/// A status read (candidates or details) tells a transport failure (`down`) from an answer that
/// arrived and was bad (`answered-error`) or refused (`refused`). Other reads keep the shared words.
fn word_for(kind: ReadKind, status: u16, word: &'static str) -> &'static str {
    let status_read = matches!(kind, ReadKind::Find | ReadKind::Details);
    match word {
        MALFORMED => if status_read { ANSWERED } else { DOWN },
        DOWN if status_read => if status == 403 { REFUSED } else { ANSWERED },
        super::INVALID if status_read => ANSWERED,
        NOT_FOUND if kind == ReadKind::Details => ANSWERED,
        other => other,
    }
}

fn chat_ended(reply: &HttpReply) -> bool {
    if reply.status == 404 { return true }
    if reply.status != 403 { return false }
    let body: Value = serde_json::from_slice(&reply.body).unwrap_or(Value::Null);
    matches!(body.pointer("/error/errors/0/reason").and_then(Value::as_str), Some("liveChatEnded" | "liveChatNotFound" | "liveChatDisabled"))
}

fn resolve_channel(
    ctx: &Ctx, value: ChannelRef, generation: u64, now: u64,
) -> Result<Channel, &'static str> {
    let (key, text) = match &value { ChannelRef::Handle(v) => ("forHandle", v.as_str()), ChannelRef::Id(v) => ("id", v.as_str()) };
    let params = [("part", "id,snippet"), ("fields", "items(id,snippet/title)"), (key, text)];
    let answer = live_get(ctx, "channels", &params, ReadKind::Channel, generation, now)?;
    let item = answer.get("items").and_then(Value::as_array).and_then(|v| v.first()).ok_or(NOT_FOUND)?;
    let id = item.get("id").and_then(Value::as_str).filter(|v| valid_channel_id(v)).ok_or(FAILED)?;
    let title = clean_text(item.pointer("/snippet/title"), 100).ok_or(FAILED)?;
    Ok(Channel { channel_id: id.to_string(), title })
}

fn set_channel_with(ctx: &Ctx, value: ChannelRef, now: u64) -> Result<(Channel, u64), &'static str> {
    if ctx.creds.load().ok().flatten().is_none() { return Err(SIGN_AGAIN) }
    if let Some(word) = gate_word(now) { return Err(word) }
    let generation = GEN.load(Ordering::SeqCst);
    resolve_channel(ctx, value, generation, now).map(|channel| (channel, generation))
}

fn set_channel_word(word: &str) -> &'static str {
    match word {
        SIGN_AGAIN => "signed-out",
        NOT_FOUND => "not found",
        QUOTA_ALL | "quota" => QUOTA_ALL,
        BUSY => BUSY,
        DOWN => DOWN,
        super::SETUP_BROKEN => super::SETUP_BROKEN,
        _ => FAILED,
    }
}

fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y }; let era = y.div_euclid(400); let yoe = y - era * 400;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
    era * 146_097 + (yoe * 365 + yoe / 4 - yoe / 100 + doy) - 719_468
}
fn leap(y: i64) -> bool { y % 4 == 0 && (y % 100 != 0 || y % 400 == 0) }
fn rfc3339(text: &str) -> Option<u64> {
    if !text.is_ascii() || text.len() < 20 { return None }
    if &text[4..5] != "-" || &text[7..8] != "-" || &text[10..11] != "T"
        || &text[13..14] != ":" || &text[16..17] != ":"
    { return None }
    let n = |a, b| {
        let field = text.get(a..b)?;
        field.bytes().all(|v| v.is_ascii_digit())
            .then(|| field.parse::<i64>().ok())?
    };
    let (y, m, d, h, min, sec) = (n(0,4)?, n(5,7)?, n(8,10)?, n(11,13)?, n(14,16)?, n(17,19)?);
    let md = [31, if leap(y) {29} else {28}, 31,30,31,30,31,31,30,31,30,31];
    if !(1970..=9999).contains(&y) || !(1..=12).contains(&m) || !(1..=md[(m-1) as usize]).contains(&d) || h > 23 || min > 59 || sec > 59 { return None }
    let mut suffix = &text[19..];
    if let Some(fraction) = suffix.strip_prefix('.') {
        let digits = fraction.bytes().take_while(u8::is_ascii_digit).count();
        if digits == 0 { return None }
        suffix = &fraction[digits..];
    }
    let offset = if suffix == "Z" { 0 }
        else if suffix.len() == 6 && matches!(suffix.as_bytes()[0], b'+' | b'-')
            && &suffix[3..4] == ":"
        {
            let offset_number = |field: &str| {
                (field.len() == 2 && field.bytes().all(|v| v.is_ascii_digit()))
                    .then(|| field.parse::<i64>().ok())?
            };
            let hours = offset_number(&suffix[1..3])?;
            let minutes = offset_number(&suffix[4..6])?;
            if hours > 23 || minutes > 59 { return None }
            let value = hours * 3_600 + minutes * 60;
            if suffix.as_bytes()[0] == b'+' { value } else { -value }
        } else { return None };
    let local = days_from_civil(y,m,d) * 86_400 + h * 3_600 + min * 60 + sec;
    u64::try_from(local - offset).ok()
}

/// What the find step may use from the posting slots: the stored channel id, and a token for the
/// one `liveBroadcasts.list` read (`live_get_from` refuses a slot token on any other endpoint).
pub(super) trait OwnerAccess {
    fn slot_channel(&self, slot: usize) -> Option<String>;
    fn slot_token(&self, slot: usize, force: bool, expected: &str) -> Result<String, &'static str>;
}

/// The real slots, read from the credential store beside the commands.
struct RealOwner(tauri::AppHandle);
impl OwnerAccess for RealOwner {
    fn slot_channel(&self, slot: usize) -> Option<String> { super::post_auth::real_channel_id(slot) }
    fn slot_token(&self, slot: usize, force: bool, expected: &str) -> Result<String, &'static str> {
        super::post_auth::real_access(&self.0, slot, force, expected)
    }
}

/// No slots: used by every read that never takes a posting token.
struct NoOwner;
impl OwnerAccess for NoOwner {
    fn slot_channel(&self, _slot: usize) -> Option<String> { None }
    fn slot_token(&self, _slot: usize, _force: bool, _expected: &str) -> Result<String, &'static str> { Err(FAILED) }
}

/// Which sign in a read uses. `Slot` (a posting slot signed in as the named channel, with that
/// channel id) exists for `liveBroadcasts.list` alone.
enum Source { Reader, Slot(usize, String) }
const BROADCASTS: &str = "liveBroadcasts";

/// Whose view of the channel a find could use. The one place a later token source is added.
#[derive(Clone, Copy, PartialEq)]
enum Owner { Slot(usize), Reader, Nobody }

/// Picks the token source in order: the first slot signed in as the named channel, else the read
/// sign in when it is that channel, else nobody. The read sign in is asked once per sign in
/// (`channels?mine`, 1 unit of the status day). Returns the choice and the `live-owner` numbers
/// (reader: 1 is the channel, 0 is not, 2 not checked; slot: 1 when a slot matches).
fn pick_owner(ctx: &Ctx, owner: &dyn OwnerAccess, channel: &Channel, generation: u64, now: u64) -> (Owner, [u32; 2]) {
    let held = with_live(|v| now < v.owner_off_until);
    for slot in 0..super::post_auth::SLOTS.len() {
        if held { break }
        if owner.slot_channel(slot).as_deref() == Some(channel.channel_id.as_str()) {
            return (Owner::Slot(slot), [2, 1])
        }
    }
    let cached = with_live(|v| v.reader_channel.clone());
    let reader = match cached {
        Some(v) => v,
        None => {
            let params = [("part", "id"), ("mine", "true"), ("fields", "items/id")];
            match live_get(ctx, "channels", &params, ReadKind::Channel, generation, now) {
                Ok(answer) => {
                    let id = answer.pointer("/items/0/id").and_then(Value::as_str)
                        .filter(|v| valid_channel_id(v)).map(str::to_string);
                    let _ = put_live(generation, |v| v.reader_channel = Some(id.clone()));
                    id
                }
                Err(_) => return (Owner::Nobody, [2, 0]),
            }
        }
    };
    if reader.as_deref() != Some(channel.channel_id.as_str()) { return (Owner::Nobody, [0, 0]) }
    // A refused reader path is held off like a slot, so finds do not repeat the failed read.
    if with_live(|v| now < v.reader_off_until) { (Owner::Nobody, [1, 0]) } else { (Owner::Reader, [1, 0]) }
}

/// The channel's own live and upcoming broadcasts, read with the chosen token. `Ok(None)` means no
/// owner path (or it was refused): the caller reads the uploads list instead. A posting slot that is
/// refused or needs a new sign in is held off for an hour.
fn broadcast_ids(
    ctx: &Ctx, owner: &dyn OwnerAccess, picked: Owner, channel: &Channel, generation: u64, now: u64,
) -> Result<Option<Vec<String>>, &'static str> {
    use crate::wall2_youtube_log::{write_counts, CountEvent, Key};
    let source = match picked {
        Owner::Slot(slot) => Source::Slot(slot, channel.channel_id.clone()),
        Owner::Reader => Source::Reader,
        Owner::Nobody => return Ok(None),
    };
    let read = |status: &str| {
        let params = [("part", "id"), ("broadcastStatus", status), ("broadcastType", "all"), ("maxResults", "50"), ("fields", "items/id")];
        live_get_from(ctx, owner, &source, BROADCASTS, &params, ReadKind::Find, generation, now)
    };
    let pull = |answer: &Value| -> Vec<String> {
        answer.get("items").and_then(Value::as_array).into_iter().flatten()
            .filter_map(|v| v.get("id").and_then(Value::as_str)).filter(|v| id_chars(v, 11..=11))
            .map(str::to_string).collect()
    };
    let refused = || {
        let _ = put_live(generation, |v| {
            if matches!(source, Source::Slot(..)) { v.owner_off_until = now + 60 * 60; } else { v.reader_off_until = now + 60 * 60; }
        });
    };
    let fallback = |w: &'static str| matches!(w, SIGN_AGAIN | super::SETUP_BROKEN | REFUSED);
    let active = match read("active") {
        Ok(v) => pull(&v),
        Err(w) if fallback(w) => { refused(); return Ok(None) }
        Err(w) => return Err(w),
    };
    if put_live(generation, |v| log_changed(&mut v.last_active_log, [active.len() as u32])).unwrap_or(false) {
        write_counts(CountEvent::LiveFindActive, &[(Key::Found, active.len() as u32)]);
    }
    let mut ids = active;
    if with_live(|v| v.upcoming_at.is_none_or(|at| now.saturating_sub(at) >= UPCOMING_FLOOR)) {
        let result = read("upcoming");
        // Any outcome spends the 15 minutes, so a failed upcoming read is not retried every find.
        let _ = put_live(generation, |v| v.upcoming_at = Some(now));
        match result {
            Ok(v) => {
                let upcoming = pull(&v);
                if put_live(generation, |v| log_changed(&mut v.last_upcoming_log, [upcoming.len() as u32])).unwrap_or(false) {
                    write_counts(CountEvent::LiveFindUpcoming, &[(Key::Found, upcoming.len() as u32)]);
                }
                for id in upcoming { if !ids.contains(&id) { ids.push(id); } }
            }
            // A refusal holds the path off, but the active ids found in this find are still used.
            Err(w) if fallback(w) => { refused(); return Ok(if ids.is_empty() { None } else { Some(ids) }) }
            // Any other failure keeps the active ids and goes on to the details read.
            Err(w) => { if ids.is_empty() { return Err(w) } }
        }
    }
    Ok(Some(ids))
}

fn log_changed<const N: usize>(last: &mut Option<[u32; N]>, now: [u32; N]) -> bool {
    if *last == Some(now) { return false }
    *last = Some(now);
    true
}

fn status_error(generation: u64, now: u64, word: &'static str) -> LiveStatus {
    let _ = put_live(generation, |v| v.status.word = Some(word));
    with_live(|v| v.status_answer(now))
}

fn acquire_status(
    channel: &Channel, now: u64, fresh: bool, shown: bool,
) -> Option<(Lease, bool, Vec<String>, u64)> {
    with_live(|v| {
        v.days(now);
        v.channel = Some(channel.clone());
        if v.last_live_at.is_some_and(|at| now.saturating_sub(at) >= CHAT_FORGET) {
            v.drop_chat(false, now);
        }
        if !shown { return None }
        // A stop set by any read (chat included) holds status reads too: say why, so the card
        // never reads "no broadcast" while nothing is being asked.
        if v.quota_all_day == Some(v.status_day) { v.status.word = Some(QUOTA_ALL); return None }
        if now < v.busy_until { v.status.word = Some(BUSY); return None }
        let last_status_attempt = v.find_attempt.into_iter().chain(v.details_attempt).max();
        let since = last_status_attempt.map(|at| now.saturating_sub(at));
        if since.is_some_and(|s| s < STATUS_FRESH_FLOOR) { return None }
        // A read inside the minute floor is a Check again read; it draws on its own small cap.
        let early = since.is_some_and(|s| s < STATUS_FLOOR);
        if early && !fresh { return None }
        // A scheduled show whose start time has passed gets a candidate read on every status read for
        // LATE_FIND seconds after that time, so a broadcast that went live (even under a new video) is
        // found within a minute rather than at the next five minute find. After that window it keeps one
        // read after the start until a successful read puts the trigger down.
        let scheduled = v.status.state == "scheduled";
        let due = scheduled
            && v.status.scheduled_at.is_some_and(|ms| {
                let now_ms = now.saturating_mul(1000);
                now_ms >= ms && (v.start_found != Some(ms) || now_ms - ms <= LATE_FIND * 1000)
            });
        // Check again on the none or scheduled card forces a find: a show that just went live is found by the button.
        let planned = v.refresh_candidates || due
            || v.find_attempt.is_none_or(|at| now.saturating_sub(at) >= FIND_FLOOR);
        let forced = !planned && fresh && (v.status.state == "none" || scheduled);
        let find = planned || forced;
        if v.details_inflight.is_some() || (find && v.find_inflight.is_some()) {
            return None
        }
        let needed = if find { v.find_cost(now) } else { 1 };
        if v.status_used.saturating_add(needed) > STATUS_DAILY_UNITS {
            v.status.word = Some("quota");
            return None
        }
        // A find that only Check again asked for draws on Check again's cap too, even past the minute floor,
        // so pressing it on a late card every minute never eats the units kept for minute reads.
        if early || forced {
            // Check again stays inside its own cap and never eats the units kept for minute reads.
            if v.fresh_used.saturating_add(needed) > FRESH_DAILY_UNITS
                || v.status_used.saturating_add(needed) > STATUS_DAILY_UNITS - STATUS_RESERVE {
                return None
            }
            v.fresh_used += needed;
        }
        let generation = GEN.load(Ordering::SeqCst);
        v.details_inflight = Some(generation);
        if find { v.find_inflight = Some(generation); }
        let lease = Lease { generation, find, details: true, chat: false };
        Some((lease, find, v.candidates.clone(), generation))
    })
}

fn put_none(generation: u64, now: u64) {
    let _ = put_live(generation, |v| {
        if v.status.state == "live" { v.drop_chat(true, now); }
        v.status = LiveStatus {
            state: "none", started_at: None, scheduled_at: None, viewers: None,
            chat: false, read_at: Some(now), stale: false, word: None,
            status_left: 0, chat_left: 0, fresh_used_up: false,
        };
    });
}

fn status_with(ctx: &Ctx, owner: &dyn OwnerAccess, channel: Option<Channel>, now: u64, fresh: bool, shown: bool) -> LiveStatus {
    let Some(channel) = channel else {
        return with_live(|v| {
            v.days(now); v.channel = None; v.status.state = "not-set-up";
            v.status.word = None; v.status.stale = false; v.status_answer(now)
        })
    };
    if ctx.creds.load().ok().flatten().is_none() {
        return with_live(|v| {
            v.status.state = "signed-out"; v.status.word = None; v.status_answer(now)
        })
    }
    let Some((_lease, find, mut ids, generation)) = acquire_status(&channel, now, fresh, shown)
        else { return with_live(|v| v.status_answer(now)) };
    if find {
        let (picked, owner_log) = pick_owner(ctx, owner, &channel, generation, now);
        if put_live(generation, |v| log_changed(&mut v.last_owner_log, owner_log)).unwrap_or(false) {
            use crate::wall2_youtube_log::{write_counts, CountEvent, Key};
            write_counts(CountEvent::LiveOwner, &[(Key::Reader, owner_log[0]), (Key::Slot, owner_log[1])]);
        }
        let from_owner = match broadcast_ids(ctx, owner, picked, &channel, generation, now) {
            Ok(v) => v,
            Err(w) => return status_error(generation, now, w),
        };
        let mut uploads_line: Option<[u32; 2]> = None;
        if let Some(found) = from_owner {
            ids = found;
        } else {
            // No owner token (or it was refused): the uploads list, newest 15.
            let uploads = format!("UU{}", &channel.channel_id[2..]);
            let params = [
                ("part", "contentDetails"), ("playlistId", uploads.as_str()),
                ("maxResults", "15"), ("fields", "items/contentDetails/videoId"),
            ];
            let answer = match live_get(ctx, "playlistItems", &params, ReadKind::Find, generation, now) {
                Ok(v) => v,
                Err(NOT_FOUND) => Value::Object(serde_json::Map::new()),
                Err(w) => return status_error(generation, now, w),
            };
            let items = answer.get("items").and_then(Value::as_array).map_or(0, Vec::len);
            ids = answer.get("items").and_then(Value::as_array).into_iter().flatten()
                .filter_map(|v| v.pointer("/contentDetails/videoId").and_then(Value::as_str))
                .filter(|v| id_chars(v, 11..=11)).take(15).map(str::to_string).collect();
            uploads_line = Some([items as u32, ids.len() as u32]);
        }
        ids.truncate(MAX_DETAIL_IDS);
        let valid = ids.len();
        // A known scheduled or live video stays a candidate after it leaves the newest uploads.
        let _ = put_live(generation, |v| {
            for id in v.kept.clone() {
                if ids.len() >= MAX_DETAIL_IDS { break }
                if !ids.contains(&id) { ids.push(id); }
            }
            if let Some([items, ok_ids]) = uploads_line {
                let line = [items, ok_ids, (ids.len() - valid) as u32];
                if log_changed(&mut v.last_uploads_log, line) {
                    use crate::wall2_youtube_log::{write_counts, CountEvent, Key};
                    write_counts(CountEvent::LiveFindUploads, &[(Key::Items, line[0]), (Key::Ids, line[1]), (Key::Kept, line[2])]);
                }
            }
            v.candidates = ids.clone(); v.candidates_at = Some(now);
            v.refresh_candidates = false;
            if let Some(ms) = v.status.scheduled_at { if now.saturating_mul(1000) >= ms { v.start_found = Some(ms); } }
        });
    }
    if ids.is_empty() {
        put_none(generation, now);
        return with_live(|v| v.status_answer(now))
    }
    let joined = ids.join(",");
    let fields = "items(id,snippet(liveBroadcastContent,channelId),liveStreamingDetails(\
        actualStartTime,actualEndTime,scheduledStartTime,concurrentViewers,activeLiveChatId))";
    let params = [("part", "snippet,liveStreamingDetails"), ("id", joined.as_str()), ("fields", fields)];
    let answer = match live_get(ctx, "videos", &params, ReadKind::Details, generation, now) {
        Ok(v) => v,
        Err(w) => return status_error(generation, now, w),
    };
    let mut live = None; let mut scheduled: Option<u64> = None;
    let mut kept: Vec<(u64, String)> = Vec::new();
    // An item from another channel never counts as live or scheduled and is never kept, so a wrong
    // token or a stray id cannot show another channel's show.
    let own = |item: &Value| item.pointer("/snippet/channelId").and_then(Value::as_str) == Some(channel.channel_id.as_str());
    let back = answer.get("items").and_then(Value::as_array).map_or(0, Vec::len);
    let (mut n_live, mut n_upcoming, mut n_other, mut n_foreign) = (0u32, 0u32, 0u32, 0u32);
    for item in answer.get("items").and_then(Value::as_array).into_iter().flatten() {
        if !own(item) { n_foreign += 1; continue }
        match item.pointer("/snippet/liveBroadcastContent").and_then(Value::as_str) {
            Some("live") if item.pointer("/liveStreamingDetails/actualEndTime").is_none() => n_live += 1,
            Some("upcoming") => n_upcoming += 1,
            _ => n_other += 1,
        }
    }
    let details_log = [ids.len() as u32, back as u32, n_live, n_upcoming, n_other, n_foreign];
    if put_live(generation, |v| log_changed(&mut v.last_details_log, details_log)).unwrap_or(false) {
        use crate::wall2_youtube_log::{write_counts, CountEvent, Key};
        write_counts(CountEvent::LiveDetails, &[
            (Key::Asked, details_log[0]), (Key::Back, details_log[1]), (Key::Live, details_log[2]),
            (Key::Upcoming, details_log[3]), (Key::Other, details_log[4]), (Key::Foreign, details_log[5]),
        ]);
    }
    for item in answer.get("items").and_then(Value::as_array).into_iter().flatten() {
        if !own(item) { continue }
        let Some(id) = item.get("id").and_then(Value::as_str).filter(|v| id_chars(v, 11..=11)) else { continue };
        let kind = item.pointer("/snippet/liveBroadcastContent").and_then(Value::as_str);
        // Live shows sort first (0); upcoming ones by their scheduled start.
        let order = match kind {
            Some("live") => item.pointer("/liveStreamingDetails/actualEndTime").is_none().then_some(0),
            Some("upcoming") => item.pointer("/liveStreamingDetails/scheduledStartTime")
                .and_then(Value::as_str).and_then(rfc3339)
                .filter(|at| at.saturating_add(LATE_GRACE) >= now && *at <= now + 7 * 86_400),
            _ => None,
        };
        if let Some(order) = order {
            if ids.iter().any(|c| c == id) && !kept.iter().any(|(_, c)| c == id) { kept.push((order, id.to_string())); }
        }
    }
    // Only the soonest scheduled ids stay, up to the details limit.
    kept.sort_by_key(|(order, _)| *order);
    let kept: Vec<String> = kept.into_iter().take(MAX_DETAIL_IDS).map(|(_, id)| id).collect();
    let _ = put_live(generation, |v| v.kept = kept);
    for item in answer.get("items").and_then(Value::as_array).into_iter().flatten() {
        if !own(item) { continue }
        let kind = item.pointer("/snippet/liveBroadcastContent").and_then(Value::as_str);
        if kind == Some("live") && item.pointer("/liveStreamingDetails/actualEndTime").is_none() {
            if let Some(at) = item.pointer("/liveStreamingDetails/actualStartTime").and_then(Value::as_str).and_then(rfc3339) { live = Some((item, at)); break }
        }
        if kind == Some("upcoming") {
            if let Some(at) = item.pointer("/liveStreamingDetails/scheduledStartTime")
                .and_then(Value::as_str).and_then(rfc3339)
                .filter(|at| at.saturating_add(LATE_GRACE) >= now && *at <= now + 7 * 86_400)
            {
                scheduled = Some(scheduled.map_or(at, |old| old.min(at)));
            }
        }
    }
    put_live(generation, |v| {
        let was_live = v.status.state == "live";
        v.status = if let Some((item, at)) = live {
            let viewers = item.pointer("/liveStreamingDetails/concurrentViewers")
                .and_then(Value::as_str).and_then(|s| s.parse::<u32>().ok())
                .filter(|n| *n <= 10_000_000);
            let next_chat = item.pointer("/liveStreamingDetails/activeLiveChatId")
                .and_then(Value::as_str).filter(|s| id_chars(s, 1..=128))
                .map(str::to_string);
            v.chat_channel_id = item.pointer("/snippet/channelId")
                .and_then(Value::as_str).filter(|s| valid_channel_id(s)).map(str::to_string);
            if v.chat_id != next_chat {
                v.page_token = None;
                v.chat.messages.clear();
                v.chat.read_at = None;
            }
            v.chat_id = next_chat;
            v.last_live_at = Some(now);
            v.chat.state = if v.chat_id.is_some() { "ok" } else { "off" };
            LiveStatus {
                state: "live", started_at: Some(at * 1000), scheduled_at: None,
                viewers, chat: v.chat_id.is_some(), read_at: Some(now), stale: false,
                word: None, status_left: 0, chat_left: 0, fresh_used_up: false,
            }
        } else if let Some(at) = scheduled {
            if was_live { v.drop_chat(true, now); }
            LiveStatus {
                state: "scheduled", started_at: None, scheduled_at: Some(at * 1000),
                viewers: None, chat: false, read_at: Some(now), stale: false,
                word: None, status_left: 0, chat_left: 0, fresh_used_up: false,
            }
        } else {
            if was_live { v.drop_chat(true, now); }
            LiveStatus {
                state: "none", started_at: None, scheduled_at: None, viewers: None,
                chat: false, read_at: Some(now), stale: false, word: None,
                status_left: 0, chat_left: 0, fresh_used_up: false,
            }
        };
    });
    with_live(|v| v.status_answer(now))
}

pub(super) fn valid_message_id(id: &str) -> bool {
    (1..=200).contains(&id.len())
        && id.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.'))
}

/// What the post path may learn about a reply target, read from this memory only.
#[derive(Debug, PartialEq)]
pub(super) enum ReplyLookup {
    /// No live chat is open and the last one ended.
    Ended,
    /// No live chat is open.
    Off,
    /// A chat is open but the message is no longer in memory.
    Gone,
    /// The chat id and the broadcast's channel id (absent when Google did not say).
    Found { chat_id: String, channel_id: Option<String> },
}

/// The chat a message id belongs to, by this memory's own record. The page never names a chat.
pub(super) fn reply_lookup(message_id: &str) -> ReplyLookup { lookup_in_memory(Some(message_id)) }

/// The same answer with the message list ignored: only the chat id and the broadcast's channel.
/// Never `Gone`.
pub(super) fn chat_binding() -> ReplyLookup { lookup_in_memory(None) }

fn lookup_in_memory(message_id: Option<&str>) -> ReplyLookup {
    with_live(|v| {
        let Some(chat_id) = v.chat_id.clone() else {
            return if v.chat.state == "ended" { ReplyLookup::Ended } else { ReplyLookup::Off }
        };
        if v.status.state != "live" { return ReplyLookup::Ended }
        if let Some(id) = message_id { if !v.chat.messages.iter().any(|m| m.id == id) { return ReplyLookup::Gone } }
        ReplyLookup::Found { chat_id, channel_id: v.chat_channel_id.clone() }
    })
}

fn acquire_chat(now: u64, shown: bool) -> Option<(Lease, String, Option<String>, u64)> {
    with_live(|v| {
        v.days(now);
        if v.last_live_at.is_some_and(|at| now.saturating_sub(at) >= CHAT_FORGET) { v.drop_chat(false, now); }
        if v.status.state != "live"
            || v.status.read_at.is_none_or(|at| now.saturating_sub(at) > 120)
            || v.chat_id.is_none()
        {
            if v.chat.state != "ended" { v.chat.state = "off"; }
            return None
        }
        if !shown || v.quota_all_day == Some(v.chat_day) || now < v.busy_until {
            return None
        }
        if v.chat_attempt.is_some_and(|at| now.saturating_sub(at) < v.poll_secs.max(CHAT_FLOOR)) {
            return None
        }
        if v.chat_inflight.is_some() { return None }
        if v.chat_used + 5 > CHAT_DAILY_UNITS { v.chat.state = "quota"; v.chat.stopped_at.get_or_insert(now); return None }
        let generation = GEN.load(Ordering::SeqCst);
        v.chat_inflight = Some(generation);
        let lease = Lease { generation, find: false, details: false, chat: true };
        Some((lease, v.chat_id.clone().unwrap(), v.page_token.clone(), generation))
    })
}

/// A commenter's picture: https only, on a known Google image host, no credentials or port, asked for at 80 px.
const AVATAR_HOSTS: [&str; 4] = ["yt3.ggpht.com", "yt4.ggpht.com", "lh3.googleusercontent.com", "yt3.googleusercontent.com"];

fn clean_avatar(value: Option<&Value>) -> Option<String> {
    let url = value?.as_str()?;
    if url.len() > 300 || !url.is_ascii() || url.chars().any(|c| c.is_ascii_control() || c == ' ' || c == '\\') { return None }
    let rest = url.strip_prefix("https://")?;
    let (host, tail) = rest.split_once('/')?;
    if !AVATAR_HOSTS.contains(&host) || tail.contains('@') { return None }
    let url = match url.rsplit_once("=s") {
        Some((head, size)) if !url.contains(['?', '#']) && !size.is_empty() && size.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') => format!("{head}=s80-c-k-c0x00ffffff-no-rj"),
        _ => url.to_string(),
    };
    Some(url)
}

/// The logo command reads only the handles of the signed-in posting slots (`post_auth::real_handles`), never a handle the web view names.
/// A found logo is kept for a day, a failed read for ten minutes, so the picker costs at most one read per handle per day.
const LOGO_KEEP: u64 = 24 * 60 * 60;
const LOGO_RETRY: u64 = 10 * 60;
/// (handle, logo or none, expires at Unix seconds). Memory only; a logo is a public picture, not a secret.
static LOGOS: Mutex<Vec<(String, Option<String>, u64)>> = Mutex::new(Vec::new());

/// A channel logo for the web view: https, a known Google image host, asked for at 80 px; anything else is dropped.
fn clean_logo(answer: &Value) -> Option<String> {
    let url = answer.pointer("/items/0/snippet/thumbnails/default/url")?;
    clean_avatar(Some(url))
}

/// Held across the cache check and the read, so calls for the same handle that overlap share one read.
static LOGO_FLIGHT: Mutex<()> = Mutex::new(());

fn logo_with(ctx: &Ctx, handle: &str, now: u64) -> Option<String> {
    let _flight = lock(&LOGO_FLIGHT);
    if let Some((_, logo, expires)) = lock(&LOGOS).iter().find(|e| e.0 == handle) {
        if now < *expires { return logo.clone() }
    }
    // No sign-in or a closed gate is not a failed read: nothing is kept, so logos show soon after sign-in.
    if ctx.creds.load().ok().flatten().is_none() { return None }
    if gate_word(now).is_some() { return None }
    let generation = GEN.load(Ordering::SeqCst);
    let params = [("part", "snippet"), ("fields", "items(snippet/thumbnails/default/url)"), ("forHandle", handle)];
    let read = live_get(ctx, "channels", &params, ReadKind::Logo, generation, now).ok().and_then(|a| clean_logo(&a));
    let expires = now + if read.is_some() { LOGO_KEEP } else { LOGO_RETRY };
    let mut cache = lock(&LOGOS);
    cache.retain(|e| e.0 != handle);
    cache.push((handle.to_string(), read.clone(), expires));
    read
}

fn logos_with(ctx: &Ctx, handles: &[String], now: u64) -> std::collections::BTreeMap<String, Option<String>> {
    handles.iter().filter_map(|h| h.strip_prefix('@')).map(|h| (format!("@{h}"), logo_with(ctx, h, now))).collect()
}

#[tauri::command]
pub async fn wall2_ytlive_logos(window: tauri::WebviewWindow) -> Result<std::collections::BTreeMap<String, Option<String>>, String> {
    super::require(&window)?; let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || {
        super::read_with_app(&app, |ctx| Ok(logos_with(ctx, &super::post_auth::real_handles(), (ctx.now)())))
    }).await.map_err(|_| FAILED.to_string())?
}

fn chat_with(ctx: &Ctx, now: u64, shown: bool) -> LiveChat {
    let Some((_lease, chat_id, token, generation)) = acquire_chat(now, shown)
        else { return with_live(|v| v.chat_answer(now)) };
    let fields = "nextPageToken,pollingIntervalMillis,offlineAt,items(id,snippet(\
        type,publishedAt,displayMessage,superChatDetails(amountDisplayString,userComment),\
        messageDeletedDetails/deletedMessageId),authorDetails(displayName,profileImageUrl))";
    let mut params = vec![
        ("liveChatId", chat_id.as_str()), ("part", "snippet,authorDetails"),
        ("maxResults", "200"), ("fields", fields),
    ];
    if let Some(ref page) = token { params.push(("pageToken", page)); }
    let answer = match live_get(ctx, "liveChat/messages", &params, ReadKind::Chat, generation, now) {
        Ok(v) => v,
        Err("ended") => { let _ = put_live(generation, |v| v.drop_chat(true, now)); return with_live(|v| v.chat_answer(now)) }
        Err(word) => {
            let _ = put_live(generation, |v| {
                if word == super::INVALID && token.is_some() { v.page_token = None; }
                if word == QUOTA_ALL || word == "quota" {
                    v.chat.state = "quota";
                    v.chat.stopped_at.get_or_insert(now);
                }
                v.chat.word = Some(word);
            });
            return with_live(|v| v.chat_answer(now))
        }
    };
    put_live(generation, |v| {
        if answer.get("offlineAt").is_some() { v.drop_chat(true, now); return }
        let mut messages: VecDeque<ChatMessage> = v.chat.messages.drain(..).collect();
        for item in answer.get("items").and_then(Value::as_array).into_iter().flatten() {
            let kind = item.pointer("/snippet/type").and_then(Value::as_str);
            if kind == Some("messageDeletedEvent") {
                if let Some(id) = item.pointer("/snippet/messageDeletedDetails/deletedMessageId")
                    .and_then(Value::as_str).filter(|s| valid_message_id(s))
                {
                    messages.retain(|m| m.id != id);
                }
                continue
            }
            if !matches!(kind, Some("textMessageEvent" | "superChatEvent")) { continue }
            let Some(id) = item.get("id").and_then(Value::as_str).filter(|s| valid_message_id(s)) else { continue };
            let Some(name) = clean_text(item.pointer("/authorDetails/displayName"), 40) else { continue };
            let Some(at) = item.pointer("/snippet/publishedAt").and_then(Value::as_str).and_then(rfc3339) else { continue };
            let text = if kind == Some("superChatEvent") {
                clean_text(item.pointer("/snippet/superChatDetails/userComment"), 200).unwrap_or_default()
            } else {
                let Some(text) = clean_text(item.pointer("/snippet/displayMessage"), 200) else { continue };
                text
            };
            let avatar = clean_avatar(item.pointer("/authorDetails/profileImageUrl"));
            let super_chat = (kind == Some("superChatEvent"))
                .then(|| clean_text(item.pointer("/snippet/superChatDetails/amountDisplayString"), 16))
                .flatten();
            messages.retain(|m| m.id != id); messages.push_back(ChatMessage { id: id.to_string(), name, text, at: at * 1000, super_chat, avatar });
            while messages.len() > CHAT_KEEP { messages.pop_front(); }
        }
        v.chat.messages = messages.into(); v.chat.state = "ok"; v.chat.read_at = Some(now); v.chat.stale = false; v.chat.word = None;
        v.page_token = answer.get("nextPageToken").and_then(Value::as_str).filter(|s| id_chars(s, 1..=128)).map(str::to_string);
        v.poll_secs = answer.get("pollingIntervalMillis").and_then(Value::as_u64).map(|ms| ms.div_ceil(1000).clamp(CHAT_FLOOR, 60)).unwrap_or(CHAT_FLOOR);
    });
    with_live(|v| v.chat_answer(now))
}

fn path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    use tauri::Manager;
    app.path().app_config_dir().map(|p| p.join("onair-channel.json")).map_err(|_| FAILED.to_string())
}

#[tauri::command]
pub async fn wall2_ytlive_channel(window: tauri::WebviewWindow) -> Result<ChannelState, String> {
    super::require(&window)?; let file = path(window.app_handle())?;
    tauri::async_runtime::spawn_blocking(move || channel_state(read_channel(&file))).await.map_err(|_| FAILED.to_string())
}

#[tauri::command]
pub async fn wall2_ytlive_set_channel(window: tauri::WebviewWindow, text: String) -> Result<ChannelState, String> {
    super::require(&window)?; let value = parse_channel(&text).ok_or_else(|| "invalid".to_string())?; let app = window.app_handle().clone(); let file = path(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let (channel, generation) = super::read_with_app(&app, |ctx| {
            set_channel_with(ctx, value, (ctx.now)())
        }).map_err(|word| set_channel_word(&word).to_string())?;
        finish_channel_write(generation, &file, &channel).map_err(str::to_string)?;
        Ok(channel_state(Some(channel)))
    }).await.map_err(|_| FAILED.to_string())?
}

#[tauri::command]
pub async fn wall2_ytlive_forget_channel(window: tauri::WebviewWindow) -> Result<(), String> {
    super::require(&window)?; let file = path(window.app_handle())?;
    tauri::async_runtime::spawn_blocking(move || {
        let _write = lock(&STATE_WRITE);
        if file.exists() { std::fs::remove_file(file).map_err(|_| FAILED.to_string())?; }
        clear_locked();
        Ok(())
    }).await.map_err(|_| FAILED.to_string())?
}

#[tauri::command]
pub async fn wall2_ytlive_status(window: tauri::WebviewWindow, fresh: Option<bool>) -> Result<LiveStatus, String> {
    super::require(&window)?; let app = window.app_handle().clone(); let file = path(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let channel = read_channel(&file);
        if channel.is_none() {
            let now = super::unix_now();
            return Ok(with_live(|v| { v.days(now); v.channel = None; v.status.state = "not-set-up"; v.status.word = None; v.status.stale = false; v.status_answer(now) }));
        }
        super::read_with_app(&app, |ctx| Ok(status_with(ctx, &RealOwner(app.clone()), channel, (ctx.now)(), fresh.unwrap_or(false), crate::webview_shown())))
    }).await.map_err(|_| FAILED.to_string())?
}

#[tauri::command]
pub async fn wall2_ytlive_chat(window: tauri::WebviewWindow) -> Result<LiveChat, String> {
    super::require(&window)?; let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let now = super::unix_now();
        let off = with_live(|v| v.status.state != "live" || v.chat_id.is_none());
        if off {
            return Ok(with_live(|v| {
                if v.chat.state != "ended" { v.chat.state = "off"; }
                v.chat_answer(now)
            }))
        }
        super::read_with_app(&app, |ctx| Ok(chat_with(ctx, (ctx.now)(), crate::webview_shown())))
    }).await.map_err(|_| FAILED.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::wall2_youtube::tests::{client, exclusive, reply, FakeCreds, FakeHttp};
    use serde_json::json;
    use std::sync::atomic::AtomicU64;
    use std::sync::{mpsc, Arc, Condvar};

    const T0: u64 = 1_704_067_200;
    const TEST_WAIT: std::time::Duration = std::time::Duration::from_secs(5);

    fn channel_id() -> String { format!("UC{}", "a".repeat(22)) }
    fn video_id(n: u8) -> String { format!("video{:06}", n) }
    fn chat_id() -> String { "chat-room".to_string() }
    fn ok(value: Value) -> Result<HttpReply, ()> { reply(200, &value.to_string()) }
    fn prime_token() {
        *super::super::lock(&super::super::TOKEN) = Some(super::super::Token {
            access: "access-one".into(),
            expires: std::time::Instant::now() + std::time::Duration::from_secs(3_600),
        });
    }
    fn run<R>(http: &FakeHttp, creds: &FakeCreds, now: &AtomicU64, f: impl FnOnce(&Ctx) -> R) -> R {
        let clock = || now.load(Ordering::SeqCst);
        f(&Ctx { http, creds, client: &client(), now: &clock })
    }
    fn other_channel() -> String { format!("UC{}", "b".repeat(22)) }
    struct NoSlots;
    impl OwnerAccess for NoSlots {
        fn slot_channel(&self, _slot: usize) -> Option<String> { None }
        fn slot_token(&self, _slot: usize, _force: bool, _expected: &str) -> Result<String, &'static str> { Err(FAILED) }
    }
    /// Slot channels by index and the answer a token request gets; counts the token requests.
    struct FakeOwner { channels: Vec<Option<String>>, token: Result<&'static str, &'static str>, asked: AtomicU64, forced: Mutex<Vec<bool>> }
    impl FakeOwner {
        fn new(channels: Vec<Option<String>>) -> Self { Self { channels, token: Ok("slot-token"), asked: AtomicU64::new(0), forced: Mutex::new(Vec::new()) } }
        fn matching() -> Self { Self::new(vec![Some(channel_id())]) }
    }
    impl OwnerAccess for FakeOwner {
        fn slot_channel(&self, slot: usize) -> Option<String> { self.channels.get(slot).cloned().flatten() }
        fn slot_token(&self, _slot: usize, force: bool, expected: &str) -> Result<String, &'static str> {
            assert_eq!(expected, channel_id());
            lock(&self.forced).push(force);
            self.asked.fetch_add(1, Ordering::SeqCst);
            self.token.map(str::to_string)
        }
    }
    /// Older tests run with no matching slot and a read sign in that is another channel (already
    /// checked), so their URLs stay the uploads read and the details read.
    fn status_with(ctx: &Ctx, channel: Option<Channel>, now: u64, fresh: bool, shown: bool) -> LiveStatus {
        with_live(|v| if v.reader_channel.is_none() { v.reader_channel = Some(Some(other_channel())); });
        super::status_with(ctx, &NoSlots, channel, now, fresh, shown)
    }
    fn saved_channel() -> Channel {
        Channel { channel_id: channel_id(), title: "Example Channel".into() }
    }
    fn candidates(ids: &[String]) -> Value {
        json!({ "items": ids.iter().map(|id| json!({ "contentDetails": { "videoId": id } })).collect::<Vec<_>>() })
    }
    fn videos(items: Vec<Value>) -> Value { json!({ "items": items }) }
    fn live_video(id: &str, viewers: &str, chat: Option<&str>) -> Value {
        let mut details = json!({
            "actualStartTime": "2024-01-01T00:00:00Z",
            "concurrentViewers": viewers,
        });
        if let Some(value) = chat { details["activeLiveChatId"] = json!(value); }
        json!({
            "id": id,
            "snippet": { "liveBroadcastContent": "live", "channelId": channel_id() },
            "liveStreamingDetails": details,
        })
    }
    fn upcoming_video(id: &str, time: &str) -> Value {
        json!({
            "id": id,
            "snippet": { "liveBroadcastContent": "upcoming", "channelId": channel_id() },
            "liveStreamingDetails": { "scheduledStartTime": time },
        })
    }
    fn set_live_memory(now: u64) {
        with_live(|v| {
            v.channel = Some(saved_channel());
            v.status.state = "live";
            v.status.read_at = Some(now);
            v.chat_id = Some(chat_id());
            v.last_live_at = Some(now);
            v.chat.state = "ok";
        });
    }
    fn spawn_result<T: Send + 'static>(
        work: impl FnOnce() -> T + Send + 'static,
    ) -> mpsc::Receiver<T> {
        let (sender, receiver) = mpsc::sync_channel(1);
        std::thread::spawn(move || {
            let result = work();
            sender.send(result).expect("test result receiver was dropped");
        });
        receiver
    }
    fn receive_result<T>(receiver: mpsc::Receiver<T>, label: &str) -> T {
        receiver.recv_timeout(TEST_WAIT).unwrap_or_else(|error| {
            panic!("{label} did not finish within five seconds: {error}")
        })
    }

    struct HoldingHttp {
        answer: Mutex<Option<Result<HttpReply, ()>>>,
        entered: (Mutex<bool>, Condvar),
        released: (Mutex<bool>, Condvar),
        calls: AtomicU64,
    }
    impl HoldingHttp {
        fn new(answer: Result<HttpReply, ()>) -> Self {
            Self {
                answer: Mutex::new(Some(answer)),
                entered: (Mutex::new(false), Condvar::new()),
                released: (Mutex::new(false), Condvar::new()),
                calls: AtomicU64::new(0),
            }
        }
        fn wait_entered(&self) {
            let (flag, cv) = &self.entered;
            let mut entered = lock(flag);
            let deadline = Instant::now() + TEST_WAIT;
            while !*entered {
                let remaining = deadline.saturating_duration_since(Instant::now());
                if remaining.is_zero() {
                    drop(entered);
                    self.release();
                    panic!("fake HTTP was not entered within five seconds");
                }
                let (next, timeout) = cv
                    .wait_timeout(entered, remaining)
                    .unwrap_or_else(|error| error.into_inner());
                entered = next;
                if timeout.timed_out() && !*entered {
                    drop(entered);
                    self.release();
                    panic!("fake HTTP was not entered within five seconds");
                }
            }
        }
        fn release(&self) {
            let (flag, cv) = &self.released;
            *lock(flag) = true;
            cv.notify_all();
        }
    }
    impl super::super::Http for HoldingHttp {
        fn post_form(
            &self, _url: &str, _form: &[(&str, &str)], _timeout: std::time::Duration,
        ) -> Result<HttpReply, ()> { Err(()) }
        fn get(
            &self, _url: &str, _bearer: &str, _limit: u64, _timeout: std::time::Duration,
        ) -> Result<HttpReply, ()> {
            self.calls.fetch_add(1, Ordering::SeqCst);
            let (entered, entered_cv) = &self.entered;
            *lock(entered) = true;
            entered_cv.notify_all();
            let (released, released_cv) = &self.released;
            let mut ready = lock(released);
            let deadline = Instant::now() + TEST_WAIT;
            while !*ready {
                let remaining = deadline.saturating_duration_since(Instant::now());
                assert!(
                    !remaining.is_zero(),
                    "fake HTTP was not released within five seconds"
                );
                let (next, timeout) = released_cv
                    .wait_timeout(ready, remaining)
                    .unwrap_or_else(|error| error.into_inner());
                ready = next;
                assert!(
                    !timeout.timed_out() || *ready,
                    "fake HTTP was not released within five seconds"
                );
            }
            lock(&self.answer).take().unwrap_or(Err(()))
        }
    }

    #[test]
    fn channel_parser_accepts_every_named_shape_and_refuses_every_other_shape() {
        let _guard = exclusive();
        let id = format!("UC{}", "a".repeat(22));
        let accepted = [
            "@example-channel".to_string(),
            id.clone(),
            "https://www.youtube.com/@example-channel".into(),
            "https://youtube.com/@example-channel/".into(),
            "youtube.com/@example-channel".into(),
            "www.youtube.com/@example-channel/".into(),
            format!("https://www.youtube.com/channel/{id}"),
            format!("https://youtube.com/channel/{id}/"),
            format!("youtube.com/channel/{id}"),
            format!("www.youtube.com/channel/{id}/"),
        ];
        for text in accepted { assert!(parse_channel(&text).is_some(), "{text}"); }
        let refused = [
            "", "@ab", "@abcdefghijklmnopqrstuvwxyzabcde", "youtube.com/@good?x=1",
            "youtube.com/@good#x", "http://other.example/@good", "youtube.com/watch?v=abcdefghijk",
            "youtube.com/c/name", "@bad name", "@bad\u{7}", "@bad\u{202e}",
        ];
        for text in refused { assert!(parse_channel(text).is_none(), "{text}"); }
        assert!(parse_channel(&format!("UC{}", "a".repeat(21))).is_none());
        assert!(parse_channel(&format!("UC{}", "a".repeat(23))).is_none());
    }

    #[test]
    fn set_channel_uses_one_checked_get_and_saves_only_two_keys() {
        let _guard = exclusive();
        prime_token();
        let answer = json!({ "items": [{ "id": channel_id(), "snippet": { "title": "Example Channel" } }] });
        let http = FakeHttp::reads(vec![ok(answer)], vec![]);
        let creds = FakeCreds::new(Some("refresh"));
        let now = AtomicU64::new(T0);
        let (channel, _) = run(&http, &creds, &now, |ctx| {
            set_channel_with(ctx, ChannelRef::Handle("example-channel".into()), T0).unwrap()
        });
        assert_eq!(channel.title, "Example Channel");
        let urls = http.get_urls();
        assert_eq!(urls.len(), 1);
        assert!(urls[0].contains("channels?part=id%2Csnippet"));
        assert!(urls[0].contains("fields=items%28id%2Csnippet%2Ftitle%29"));
        assert!(urls[0].contains("forHandle=example-channel"));
        let dir = std::env::temp_dir().join(format!("wall-ytlive-{}", std::process::id()));
        let path = dir.join("onair-channel.json");
        let _ = std::fs::remove_dir_all(&dir);
        write_channel(&path, &channel).unwrap();
        let value: Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        assert_eq!(value.as_object().unwrap().len(), 2);
        assert_eq!(value["channelId"], channel_id());
        assert_eq!(value["title"], "Example Channel");
        assert_eq!(read_channel(&path).unwrap().title, "Example Channel");
        std::fs::write(&path, vec![b'x'; 1_025]).unwrap();
        assert!(read_channel(&path).is_none());
        std::fs::write(&path, br#"{"channelId":"bad","title":"Example"}"#).unwrap();
        assert!(read_channel(&path).is_none());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn set_channel_refuses_missing_and_bad_answers_without_saving() {
        let _guard = exclusive();
        prime_token();
        let http = FakeHttp::reads(vec![ok(json!({ "items": [] }))], vec![]);
        let creds = FakeCreds::new(Some("refresh"));
        let now = AtomicU64::new(T0);
        let missing = run(&http, &creds, &now, |ctx| {
            set_channel_with(ctx, ChannelRef::Id(channel_id()), T0)
        });
        assert_eq!(missing.err(), Some(NOT_FOUND));
        prime_token();
        let bad = FakeHttp::reads(vec![ok(json!({
            "items": [{ "id": format!("UC{}", "a".repeat(23)), "snippet": { "title": "Example" } }]
        }))], vec![]);
        let invalid = run(&bad, &creds, &now, |ctx| {
            set_channel_with(ctx, ChannelRef::Id(channel_id()), T0)
        });
        assert_eq!(invalid.err(), Some(FAILED));
    }

    #[test]
    fn status_sends_nothing_when_unconfigured_signed_out_hidden_or_inside_floor() {
        let _guard = exclusive();
        prime_token();
        let empty = FakeHttp::reads(vec![], vec![]);
        let signed = FakeCreds::new(Some("refresh"));
        let out = FakeCreds::new(None);
        let now = AtomicU64::new(T0);
        let none = run(&empty, &signed, &now, |ctx| status_with(ctx, None, T0, false, true));
        assert_eq!(none.state, "not-set-up");
        let signed_out = run(&empty, &out, &now, |ctx| {
            status_with(ctx, Some(saved_channel()), T0, false, true)
        });
        assert_eq!(signed_out.state, "signed-out");
        let hidden = run(&empty, &signed, &now, |ctx| {
            status_with(ctx, Some(saved_channel()), T0, false, false)
        });
        assert_eq!(hidden.read_at, None);
        with_live(|v| {
            v.status.read_at = Some(T0);
            v.details_attempt = Some(T0);
        });
        let floored = run(&empty, &signed, &now, |ctx| {
            status_with(ctx, Some(saved_channel()), T0 + 59, false, true)
        });
        assert_eq!(floored.read_at, Some(T0));
        assert!(empty.get_urls().is_empty());
    }

    #[test]
    fn status_finds_candidates_on_first_and_301_second_reads_but_not_at_61() {
        let _guard = exclusive();
        prime_token();
        let ids = vec![video_id(1)];
        let http = FakeHttp::reads(vec![
            ok(candidates(&ids)), ok(videos(vec![])), ok(videos(vec![])),
            ok(candidates(&ids)), ok(videos(vec![])),
        ], vec![]);
        let creds = FakeCreds::new(Some("refresh"));
        let now = AtomicU64::new(T0);
        run(&http, &creds, &now, |ctx| status_with(ctx, Some(saved_channel()), T0, false, true));
        run(&http, &creds, &now, |ctx| status_with(ctx, Some(saved_channel()), T0 + 61, false, true));
        run(&http, &creds, &now, |ctx| status_with(ctx, Some(saved_channel()), T0 + 301, false, true));
        let urls = http.get_urls();
        assert_eq!(urls.len(), 5);
        assert!(urls[0].contains("playlistItems?"));
        assert!(urls[1].contains("videos?"));
        assert!(urls[2].contains("videos?"));
        assert!(urls[3].contains("playlistItems?"));
        assert!(urls[4].contains("videos?"));
        assert!(urls[0].contains("maxResults=15"));
        assert!(urls[1].contains("liveStreamingDetails"));
    }

    #[test]
    fn fresh_status_uses_15_second_floor() {
        let _guard = exclusive();
        prime_token();
        with_live(|v| {
            v.channel = Some(saved_channel());
            v.status.state = "none";
            v.status.read_at = Some(T0);
            v.candidates_at = Some(T0);
            v.details_attempt = Some(T0);
        });
        let http = FakeHttp::reads(vec![ok(videos(vec![]))], vec![]);
        let creds = FakeCreds::new(Some("refresh"));
        let now = AtomicU64::new(T0);
        run(&http, &creds, &now, |ctx| {
            status_with(ctx, Some(saved_channel()), T0 + 14, true, true)
        });
        assert!(http.get_urls().is_empty());
        run(&http, &creds, &now, |ctx| {
            status_with(ctx, Some(saved_channel()), T0 + 15, true, true)
        });
        assert_eq!(http.get_urls().len(), 1);
    }

    #[test]
    fn status_selects_live_scheduled_and_none_and_checks_fields() {
        let _guard = exclusive();
        let id = video_id(1);
        let cases = [
            (live_video(&id, "37", Some("private-chat-id")), "live", Some(37), true),
            (live_video(&id, "abc", None), "live", None, false),
            (live_video(&id, "99999999999", None), "live", None, false),
            (upcoming_video(&id, "2024-01-08T00:00:00Z"), "scheduled", None, false),
            (upcoming_video(&id, "2024-01-08T00:00:01Z"), "none", None, false),
            (upcoming_video(&id, "2023-12-31T23:00:00Z"), "scheduled", None, false),
            (upcoming_video(&id, "2023-12-31T22:59:59Z"), "none", None, false),
            (upcoming_video(&id, "bad-time"), "none", None, false),
        ];
        for (item, state, viewers, has_chat) in cases {
            clear(false); prime_token();
            let ids = vec![id.clone()];
            let http = FakeHttp::reads(vec![ok(candidates(&ids)), ok(videos(vec![item]))], vec![]);
            let creds = FakeCreds::new(Some("refresh"));
            let now = AtomicU64::new(T0);
            let answer = run(&http, &creds, &now, |ctx| {
                status_with(ctx, Some(saved_channel()), T0, false, true)
            });
            assert_eq!(answer.state, state);
            assert_eq!(answer.viewers, viewers);
            assert_eq!(answer.chat, has_chat);
            assert!(!serde_json::to_string(&answer).unwrap().contains("private-chat-id"));
        }
    }

    #[test]
    fn live_status_keeps_the_broadcast_channel_beside_the_chat_id_for_the_reply_path() {
        let _guard = exclusive();
        let id = video_id(1);
        let mut item = live_video(&id, "5", Some("private-chat-id"));
        item["snippet"]["channelId"] = json!(channel_id());
        clear(false); prime_token();
        let http = FakeHttp::reads(vec![ok(candidates(&[id.clone()])), ok(videos(vec![item]))], vec![]);
        let creds = FakeCreds::new(Some("refresh"));
        let now = AtomicU64::new(T0);
        run(&http, &creds, &now, |ctx| status_with(ctx, Some(saved_channel()), T0, false, true));
        assert_eq!(with_live(|v| v.chat_channel_id.clone()), Some(channel_id()));
        assert_eq!(reply_lookup("nothing-here"), ReplyLookup::Gone);
        with_live(|v| v.chat.messages.push(ChatMessage { id: "m1".into(), name: "n".into(), text: "t".into(), at: 0, super_chat: None, avatar: None }));
        assert_eq!(reply_lookup("m1"), ReplyLookup::Found { chat_id: "private-chat-id".into(), channel_id: Some(channel_id()) });
        with_live(|v| v.drop_chat(true, T0));
        assert!(with_live(|v| v.chat_channel_id.is_none()));
        assert_eq!(reply_lookup("m1"), ReplyLookup::Ended);
    }

    #[test]
    fn chat_binding_is_ended_when_not_live_and_off_without_a_chat_id() {
        let _guard = exclusive();
        clear(false);
        with_live(|v| { v.chat_id = Some("chat-x".into()); v.chat_channel_id = Some(channel_id()); v.status.state = "none"; });
        assert_eq!(chat_binding(), ReplyLookup::Ended, "a chat id with a status that is not live");
        with_live(|v| v.status.state = "live");
        assert_eq!(chat_binding(), ReplyLookup::Found { chat_id: "chat-x".into(), channel_id: Some(channel_id()) });
        with_live(|v| { v.chat_id = None; v.chat.state = "off"; });
        assert_eq!(chat_binding(), ReplyLookup::Off, "no chat id");
        with_live(|v| v.chat.state = "ended");
        assert_eq!(chat_binding(), ReplyLookup::Ended, "no chat id after the chat ended");
    }

    #[test]
    fn status_budget_quota_all_day_and_stale_edges_are_fixed() {
        let _guard = exclusive();
        prime_token();
        with_live(|v| { v.days(T0); v.status_used = STATUS_DAILY_UNITS - 1; });
        let empty = FakeHttp::reads(vec![], vec![]);
        let creds = FakeCreds::new(Some("refresh"));
        let now = AtomicU64::new(T0);
        let quota = run(&empty, &creds, &now, |ctx| {
            status_with(ctx, Some(saved_channel()), T0, false, true)
        });
        assert_eq!(quota.word, Some("quota"));
        assert!(empty.get_urls().is_empty());
        with_live(|v| { v.status.read_at = Some(T0); v.status.word = None; });
        assert!(!with_live(|v| v.status_answer(T0 + 179)).stale);
        assert!(with_live(|v| v.status_answer(T0 + 180)).stale);
        with_live(|v| { v.quota_all_day = Some(pacific_day(T0)); v.status_day = pacific_day(T0); });
        let blocked = run(&empty, &creds, &now, |ctx| {
            status_with(ctx, Some(saved_channel()), T0 + 301, false, true)
        });
        assert_eq!(blocked.read_at, Some(T0));
        with_live(|v| v.days(T0 + 86_400));
        assert_eq!(with_live(|v| v.quota_all_day), None);
    }

    #[test]
    fn quota_all_response_blocks_reads_until_pacific_day_changes() {
        let _guard = exclusive();
        prime_token();
        with_live(|v| {
            v.channel = Some(saved_channel());
            v.candidates = vec![video_id(1)];
            v.candidates_at = Some(T0);
        });
        let error = r#"{"error":{"errors":[{"reason":"quotaExceeded"}]}}"#;
        let ids = vec![video_id(1)];
        let http = FakeHttp::reads(vec![
            reply(403, error), ok(candidates(&ids)), ok(videos(vec![])),
        ], vec![]);
        let creds = FakeCreds::new(Some("refresh"));
        let now = AtomicU64::new(T0);
        let first = run(&http, &creds, &now, |ctx| {
            status_with(ctx, Some(saved_channel()), T0, false, true)
        });
        assert_eq!(first.word, Some(QUOTA_ALL));
        run(&http, &creds, &now, |ctx| {
            status_with(ctx, Some(saved_channel()), T0 + 301, false, true)
        });
        assert_eq!(http.get_urls().len(), 1);
        let tomorrow = run(&http, &creds, &now, |ctx| {
            status_with(ctx, Some(saved_channel()), T0 + 86_400, false, true)
        });
        assert_eq!(tomorrow.word, None);
        assert_eq!(http.get_urls().len(), 3);
        let spring = rfc3339("2024-03-10T09:59:59Z").unwrap();
        let after_spring = rfc3339("2024-03-10T10:00:01Z").unwrap();
        assert_eq!(pacific_day(spring), pacific_day(after_spring));
        let fall = rfc3339("2024-11-03T08:59:59Z").unwrap();
        let after_fall = rfc3339("2024-11-03T09:00:01Z").unwrap();
        assert_eq!(pacific_day(fall), pacific_day(after_fall));
    }

    #[test]
    fn scheduled_show_past_its_start_refreshes_candidates_and_is_live_on_the_next_read() {
        let _guard = exclusive();
        prime_token();
        let first = vec![video_id(1)];
        let second = vec![video_id(2), video_id(1)];
        let http = FakeHttp::reads(vec![
            ok(candidates(&first)), ok(videos(vec![upcoming_video(&video_id(1), "2024-01-01T00:02:00Z")])),
            ok(videos(vec![upcoming_video(&video_id(1), "2024-01-01T00:02:00Z")])),
            ok(candidates(&second)), ok(videos(vec![live_video(&video_id(2), "12", Some("chat-two"))])),
        ], vec![]);
        let creds = FakeCreds::new(Some("refresh"));
        let now = AtomicU64::new(T0);
        let at = |t: u64| run(&http, &creds, &now, |ctx| status_with(ctx, Some(saved_channel()), t, false, true));
        assert_eq!(at(T0).state, "scheduled");
        assert_eq!(at(T0 + 61).state, "scheduled");
        let live = at(T0 + 122);
        assert_eq!(live.state, "live");
        assert_eq!(live.word, None);
        let urls = http.get_urls();
        assert_eq!(urls.len(), 5);
        assert!(urls[2].contains("videos?"));
        assert!(urls[3].contains("playlistItems?"));
        assert!(urls[4].contains(&video_id(2)));
    }

    #[test]
    fn the_start_refresh_repeats_each_read_for_fifteen_minutes_past_the_start_then_stops() {
        let _guard = exclusive();
        prime_token();
        let one = vec![video_id(1)];
        let upcoming = || ok(videos(vec![upcoming_video(&video_id(1), "2024-01-01T00:02:00Z")]));
        let http = FakeHttp::reads(vec![
            ok(candidates(&one)), upcoming(), upcoming(),
            ok(candidates(&one)), upcoming(),
            ok(candidates(&one)), upcoming(),
            ok(candidates(&one)), upcoming(),
            upcoming(),
        ], vec![]);
        let creds = FakeCreds::new(Some("refresh"));
        let now = AtomicU64::new(T0);
        let at = |t: u64| run(&http, &creds, &now, |ctx| status_with(ctx, Some(saved_channel()), t, false, true));
        let finds = || http.get_urls().iter().filter(|u| u.contains("playlistItems?")).count();
        for t in [0, 61] { assert_eq!(at(T0 + t).state, "scheduled"); }
        assert_eq!(finds(), 1, "no extra candidate read before the start");
        for t in [122, 183] { assert_eq!(at(T0 + t).state, "scheduled"); }
        assert_eq!(finds(), 3, "a candidate read on each status read past the start");
        // Past the 15 minute window the five minute find still runs, and then the start refresh stops.
        assert_eq!(at(T0 + 120 + LATE_FIND + 1).state, "scheduled");
        assert_eq!(finds(), 4);
        assert_eq!(at(T0 + 120 + LATE_FIND + 62).state, "scheduled");
        assert_eq!(finds(), 4, "no candidate read once the window is over");
        assert!(http.get_urls().last().unwrap().contains("videos?"));
    }

    #[test]
    fn check_again_on_a_scheduled_card_looks_for_a_live_broadcast() {
        let _guard = exclusive();
        prime_token();
        let http = FakeHttp::reads(vec![
            ok(candidates(&[video_id(1)])), ok(videos(vec![upcoming_video(&video_id(1), "2024-01-01T00:30:00Z")])),
            ok(candidates(&[video_id(2), video_id(1)])), ok(videos(vec![live_video(&video_id(2), "4", Some("chat-two"))])),
        ], vec![]);
        let creds = FakeCreds::new(Some("refresh"));
        let now = AtomicU64::new(T0);
        assert_eq!(run(&http, &creds, &now, |ctx| status_with(ctx, Some(saved_channel()), T0, false, true)).state, "scheduled");
        // Past the minute floor too: a find only Check again asked for draws on Check again's cap.
        let live = run(&http, &creds, &now, |ctx| status_with(ctx, Some(saved_channel()), T0 + 70, true, true));
        assert_eq!(live.state, "live");
        assert_eq!(http.get_urls().iter().filter(|u| u.contains("playlistItems?")).count(), 2);
        assert!(with_live(|v| v.fresh_used) > 0, "the forced find is charged to the Check again cap");
    }

    #[test]
    fn a_failed_start_refresh_keeps_the_trigger_for_the_next_allowed_read() {
        let _guard = exclusive();
        prime_token();
        let one = vec![video_id(1)];
        let upcoming = || ok(videos(vec![upcoming_video(&video_id(1), "2024-01-01T00:02:00Z")]));
        let http = FakeHttp::reads(vec![
            ok(candidates(&one)), upcoming(), upcoming(),
            reply(500, ""),
            ok(candidates(&[video_id(2)])), ok(videos(vec![live_video(&video_id(2), "3", Some("chat-two"))])),
        ], vec![]);
        let creds = FakeCreds::new(Some("refresh"));
        let now = AtomicU64::new(T0);
        let at = |t: u64| run(&http, &creds, &now, |ctx| status_with(ctx, Some(saved_channel()), t, false, true));
        at(T0); at(T0 + 61);
        let failed = at(T0 + 122);
        assert_eq!(failed.word, Some(ANSWERED));
        assert_eq!(failed.state, "scheduled", "the last good state stays");
        let live = at(T0 + 183);
        assert_eq!(live.state, "live", "the refresh ran again on the next allowed read");
        assert_eq!(http.get_urls().iter().filter(|u| u.contains("playlistItems?")).count(), 3);
    }

    #[test]
    fn a_known_scheduled_id_is_checked_after_it_leaves_the_newest_five_and_is_dropped_once_over() {
        let _guard = exclusive();
        prime_token();
        let v1 = video_id(1);
        let top = |n: &[u8]| ok(candidates(&n.iter().map(|i| video_id(*i)).collect::<Vec<_>>()));
        let upcoming = || ok(videos(vec![upcoming_video(&v1, "2024-01-01T00:50:00Z")]));
        let over = || ok(videos(vec![json!({ "id": v1, "snippet": { "liveBroadcastContent": "none" } })]));
        let http = FakeHttp::reads(vec![
            top(&[1, 2]), upcoming(),
            top(&[2, 3, 4, 5, 6]), upcoming(),
            top(&[2, 3, 4, 5, 6]), over(),
            top(&[2, 3, 4, 5, 6]), ok(videos(vec![])),
        ], vec![]);
        let creds = FakeCreds::new(Some("refresh"));
        let now = AtomicU64::new(T0);
        let at = |t: u64| run(&http, &creds, &now, |ctx| status_with(ctx, Some(saved_channel()), t, false, true));
        assert_eq!(at(T0).state, "scheduled");
        assert_eq!(at(T0 + 301).state, "scheduled", "still checked, though not in the newest five");
        assert!(http.get_urls()[3].contains(&v1));
        assert_eq!(at(T0 + 602).state, "none", "the details read shows it over");
        assert!(http.get_urls()[5].contains(&v1));
        at(T0 + 903);
        assert!(!http.get_urls()[7].contains(&v1), "an over video is no longer kept");
    }

    #[test]
    fn a_known_live_id_is_kept_and_the_detail_ids_stay_within_fifty() {
        let _guard = exclusive();
        prime_token();
        let v1 = video_id(1);
        let http = FakeHttp::reads(vec![
            ok(candidates(&[v1.clone()])), ok(videos(vec![live_video(&v1, "5", Some("chat-one"))])),
            ok(candidates(&[video_id(2)])), ok(videos(vec![live_video(&v1, "6", Some("chat-one"))])),
        ], vec![]);
        let creds = FakeCreds::new(Some("refresh"));
        let now = AtomicU64::new(T0);
        let at = |t: u64| run(&http, &creds, &now, |ctx| status_with(ctx, Some(saved_channel()), t, false, true));
        assert_eq!(at(T0).state, "live");
        with_live(|v| v.kept.extend((10..80u32).map(|n| format!("kept{:07}", n))));
        assert_eq!(at(T0 + 301).state, "live");
        let url = http.get_urls()[3].clone();
        assert!(url.contains(&v1));
        let ids = url.split("&id=").nth(1).and_then(|r| r.split('&').next()).unwrap().split("%2C").count();
        assert!(ids <= MAX_DETAIL_IDS, "{ids} ids");
    }

    #[test]
    fn check_again_has_its_own_cap_and_a_reserve_keeps_minute_reads_going() {
        let _guard = exclusive();
        prime_token();
        let creds = FakeCreds::new(Some("refresh"));
        let now = AtomicU64::new(T0);
        let empty = || ok(videos(vec![]));
        let found = || ok(candidates(&[video_id(1)]));
        let http = FakeHttp::reads(vec![found(), empty(), found(), empty(), empty(), empty(), empty(), empty()], vec![]);
        let read = |t: u64, fresh: bool| run(&http, &creds, &now, |ctx| status_with(ctx, Some(saved_channel()), t, fresh, true));
        let reads = || http.get_urls().len();
        read(T0, false);
        assert_eq!(reads(), 2);
        // A forced find can spend 4 here (active, upcoming, uploads fallback, details): 3 left refuses it.
        with_live(|v| v.fresh_used = FRESH_DAILY_UNITS - 3);
        let refused = read(T0 + 16, true);
        assert_eq!(reads(), 2, "the press is refused when the fresh units cannot cover a whole find");
        assert!(refused.fresh_used_up);
        with_live(|v| v.fresh_used = FRESH_DAILY_UNITS - 4);
        read(T0 + 20, true);
        assert_eq!(reads(), 4, "the last fresh find is spent: a forced find and its details read");
        assert_eq!(with_live(|v| v.fresh_used), FRESH_DAILY_UNITS, "the cap is reached, never crossed");
        let spent = read(T0 + 40, true);
        assert_eq!(reads(), 4, "past the cap Check again reads nothing");
        assert!(spent.fresh_used_up);
        read(T0 + 81, false);
        assert_eq!(reads(), 5, "minute reads go on");
        // The reserve: fresh reads stop while the units kept for minute reads would be touched.
        with_live(|v| { v.fresh_used = 0; v.status_used = STATUS_DAILY_UNITS - STATUS_RESERVE; });
        read(T0 + 100, true);
        assert_eq!(reads(), 5, "the reserve is not for Check again");
        read(T0 + 142, false);
        assert_eq!(reads(), 6, "a minute read still uses it");
    }

    #[test]
    fn a_failed_read_keeps_the_last_state_and_says_why() {
        let _guard = exclusive();
        let creds = FakeCreds::new(Some("refresh"));
        let now = AtomicU64::new(T0);
        for (answer, word) in [
            (Err(()), DOWN),
            (reply(403, r#"{"error":{"errors":[{"reason":"insufficientPermissions"}]}}"#), super::super::SETUP_BROKEN),
            (reply(403, r#"{"error":{"errors":[{"reason":"forbidden"}]}}"#), REFUSED),
            (reply(503, ""), ANSWERED),
        ] {
            reset_for_test(); prime_token();
            let http = FakeHttp::reads(vec![ok(candidates(&[video_id(1)])), ok(videos(vec![])), answer], vec![]);
            let first = run(&http, &creds, &now, |ctx| status_with(ctx, Some(saved_channel()), T0, false, true));
            assert_eq!((first.state, first.word), ("none", None));
            let failed = run(&http, &creds, &now, |ctx| status_with(ctx, Some(saved_channel()), T0 + 61, false, true));
            assert_eq!(failed.state, "none");
            assert_eq!(failed.word, Some(word));
            assert_eq!(failed.read_at, Some(T0));
        }
    }

    #[test]
    fn a_stop_set_by_chat_puts_its_reason_on_the_status() {
        let _guard = exclusive();
        let creds = FakeCreds::new(Some("refresh"));
        let now = AtomicU64::new(T0);
        for (status, body, expected) in [
            (403, r#"{"error":{"errors":[{"reason":"quotaExceeded"}]}}"#, QUOTA_ALL),
            (429, "{}", BUSY),
        ] {
            reset_for_test(); prime_token(); set_live_memory(T0);
            let chat_http = FakeHttp::reads(vec![reply(status, body)], vec![]);
            assert_eq!(run(&chat_http, &creds, &now, |ctx| chat_with(ctx, T0, true)).word, Some(expected));
            with_live(|v| { v.status.state = "none"; v.status.word = None; });
            let status_http = FakeHttp::reads(vec![], vec![]);
            let answer = run(&status_http, &creds, &now, |ctx| status_with(ctx, Some(saved_channel()), T0 + 1, false, true));
            assert!(status_http.get_urls().is_empty());
            assert_eq!(answer.word, Some(expected));
        }
    }

    #[test]
    fn a_whole_pacific_day_of_minute_reads_fits_the_status_budget() {
        let _guard = exclusive();
        prime_token();
        let midnight = rfc3339("2024-01-02T08:00:00Z").unwrap();
        let ids = vec![video_id(1)];
        let mut answers = Vec::new();
        for i in 0..1_440u64 {
            if i % 5 == 0 { answers.push(ok(candidates(&ids))); }
            answers.push(ok(videos(vec![])));
        }
        let http = FakeHttp::reads(answers, vec![]);
        let creds = FakeCreds::new(Some("refresh"));
        let now = AtomicU64::new(midnight);
        let mut last = None;
        for i in 0..1_440u64 {
            let t = midnight + i * 60;
            last = Some(run(&http, &creds, &now, |ctx| status_with(ctx, Some(saved_channel()), t, false, true)));
        }
        let last = last.unwrap();
        assert_eq!(pacific_day(midnight), pacific_day(midnight + 1_439 * 60));
        assert_eq!(http.get_urls().len(), 1_728);
        assert_eq!(last.word, None);
        assert_eq!(last.read_at, Some(midnight + 1_439 * 60));
    }

    #[test]
    fn chat_floor_poll_hint_and_page_token_are_enforced() {
        let _guard = exclusive();
        prime_token(); set_live_memory(T0);
        let first = ok(json!({ "nextPageToken": "next-page", "pollingIntervalMillis": 15_000, "items": [] }));
        let second = ok(json!({ "items": [] }));
        let http = FakeHttp::reads(vec![first, second], vec![]);
        let creds = FakeCreds::new(Some("refresh"));
        let now = AtomicU64::new(T0);
        run(&http, &creds, &now, |ctx| chat_with(ctx, T0, true));
        run(&http, &creds, &now, |ctx| chat_with(ctx, T0 + 9, true));
        run(&http, &creds, &now, |ctx| chat_with(ctx, T0 + 14, true));
        run(&http, &creds, &now, |ctx| chat_with(ctx, T0 + 15, true));
        let urls = http.get_urls();
        assert_eq!(urls.len(), 2);
        assert!(!urls[0].contains("pageToken"));
        assert!(urls[1].contains("pageToken=next-page"));

        clear(false); prime_token(); set_live_memory(T0);
        let bad = FakeHttp::reads(vec![
            ok(json!({ "nextPageToken": "bad token", "items": [] })),
            ok(json!({ "items": [] })),
        ], vec![]);
        run(&bad, &creds, &now, |ctx| chat_with(ctx, T0, true));
        run(&bad, &creds, &now, |ctx| chat_with(ctx, T0 + 10, true));
        assert_eq!(bad.get_urls().len(), 2);
        assert!(!bad.get_urls()[1].contains("pageToken"));
    }


    fn sample_handles() -> Vec<String> { vec!["@SampleStudio".to_string(), "@SampleAdvisory".to_string()] }

    #[test]
    fn logo_url_allow_list_and_one_read_per_handle_per_day() {
        let _guard = exclusive();
        prime_token();
        lock(&LOGOS).clear();
        let good = |u: &str| clean_logo(&json!({ "items": [{ "snippet": { "thumbnails": { "default": { "url": u } } } }] }));
        assert_eq!(good("https://yt3.ggpht.com/abc/photo=s88-c-k-c0x00ffffff-no-rj").as_deref(), Some("https://yt3.ggpht.com/abc/photo=s80-c-k-c0x00ffffff-no-rj"));
        assert!(good("https://yt3.googleusercontent.com/x").is_some());
        for bad in ["http://yt3.ggpht.com/a", "https://evil.example/a", "https://yt3.ggpht.com.evil.example/a", "https://yt3.ggpht.com@evil.example/a", "javascript:alert(1)", "data:image/png;base64,AAAA"] {
            assert!(good(bad).is_none(), "{bad}");
        }
        assert!(clean_logo(&json!({ "items": [] })).is_none());
        assert!(clean_logo(&json!({ "items": [{ "snippet": {} }] })).is_none());
        let one = || ok(json!({ "items": [{ "snippet": { "thumbnails": { "default": { "url": "https://yt3.ggpht.com/abc/p=s88-c" } } } }] }));
        let http = FakeHttp::reads(vec![one(), one()], vec![]);
        let creds = FakeCreds::new(Some("refresh"));
        let now = AtomicU64::new(T0);
        let (first, again) = run(&http, &creds, &now, |ctx| (logos_with(ctx, &sample_handles(), T0), logos_with(ctx, &sample_handles(), T0 + 3_600)));
        assert_eq!(first.len(), 2);
        assert!(first["@SampleStudio"].as_deref().unwrap().starts_with("https://yt3.ggpht.com/"));
        assert_eq!(first, again);
        let urls = http.get_urls();
        assert_eq!(urls.len(), 2);
        assert!(urls[0].contains("forHandle=SampleStudio") && urls[1].contains("forHandle=SampleAdvisory"));
        assert!(urls[0].contains("part=snippet"));
        lock(&LOGOS).clear();
    }

    #[test]
    fn logo_overlapping_calls_share_one_read_and_gaps_are_not_kept() {
        let _guard = exclusive();
        prime_token();
        lock(&LOGOS).clear();
        let one = || ok(json!({ "items": [{ "snippet": { "thumbnails": { "default": { "url": "https://yt3.ggpht.com/abc/p=s88-c" } } } }] }));
        let http = FakeHttp::reads(vec![one(), one()], vec![]);
        let creds = FakeCreds::new(Some("refresh"));
        let now = AtomicU64::new(T0);
        let results: Vec<_> = std::thread::scope(|s| {
            let hs: Vec<_> = (0..4).map(|_| s.spawn(|| run(&http, &creds, &now, |ctx| logos_with(ctx, &sample_handles(), T0)))).collect();
            hs.into_iter().map(|h| h.join().unwrap()).collect()
        });
        assert_eq!(http.get_urls().len(), 2);
        assert!(results.iter().all(|r| r == &results[0] && r["@SampleStudio"].is_some()));
        // No sign-in: nothing is cached, so a later call with credentials reads.
        lock(&LOGOS).clear();
        let signed_out = FakeCreds::new(None);
        let none = run(&http, &signed_out, &now, |ctx| logos_with(ctx, &sample_handles(), T0));
        assert!(none.values().all(|v| v.is_none()));
        assert!(lock(&LOGOS).is_empty());
        // A busy reply on a logo read does not close the gate for status and chat.
        let busy = FakeHttp::reads(vec![reply(403, r#"{"error":{"errors":[{"reason":"rateLimitExceeded"}],"status":"RESOURCE_EXHAUSTED"}}"#)], vec![]);
        run(&busy, &creds, &now, |ctx| logos_with(ctx, &sample_handles(), T0));
        assert!(gate_word(T0).is_none());
        lock(&LOGOS).clear();
    }

    #[test]
    fn avatar_host_allow_list() {
        let ok = |u: &str| clean_avatar(Some(&json!(u)));
        assert_eq!(ok("https://yt4.ggpht.com/abc/photo=s88-c-k-c0x00ffffff-no-rj").as_deref(), Some("https://yt4.ggpht.com/abc/photo=s80-c-k-c0x00ffffff-no-rj"));
        assert!(ok("https://yt3.ggpht.com/abc").is_some());
        assert!(ok("https://lh3.googleusercontent.com/a/x=s96-c").is_some());
        assert!(ok("https://yt3.googleusercontent.com/x").is_some());
        for bad in ["http://yt3.ggpht.com/a", "https://evil.example/a", "https://yt3.ggpht.com.evil.example/a", "https://yt3.ggpht.com@evil.example/a",
            "https://evil.example/yt3.ggpht.com/a", "https://yt3.ggpht.com:8443/a", "https://yt3.ggpht.com", "data:image/png;base64,AAAA", "", "https://yt3.ggpht.com/a b",
            "https://YT3.ggpht.com/a", "https://yt3.ggpht.com./a"] {
            assert!(ok(bad).is_none(), "{bad}");
        }
        assert_eq!(ok("https://yt3.ggpht.com/abc/photo=sAB-c").as_deref(), Some("https://yt3.ggpht.com/abc/photo=s80-c-k-c0x00ffffff-no-rj"));
        assert_eq!(ok("https://yt3.ggpht.com/abc/photo=s88?x=1").as_deref(), Some("https://yt3.ggpht.com/abc/photo=s88?x=1"));
        assert_eq!(ok("https://yt3.ggpht.com/abc/photo=s88#f").as_deref(), Some("https://yt3.ggpht.com/abc/photo=s88#f"));
        assert!(clean_avatar(None).is_none());
        assert!(clean_avatar(Some(&json!(5))).is_none());
    }

    #[test]
    fn chat_keeps_supported_messages_replaces_deletes_and_caps_at_30() {
        let _guard = exclusive();
        prime_token(); set_live_memory(T0);
        let mut items = Vec::new();
        for n in 0..31 {
            items.push(json!({
                "id": format!("message-{n}"),
                "snippet": { "type": "textMessageEvent", "publishedAt": "2024-01-01T00:00:00Z", "displayMessage": format!("Text {n}") },
                "authorDetails": { "displayName": "Viewer One" },
            }));
        }
        let changes = vec![json!({
            "id": "message-30",
            "snippet": { "type": "superChatEvent", "publishedAt": "2024-01-01T00:00:00Z", "superChatDetails": { "amountDisplayString": "$5", "userComment": "Replacement" } },
            "authorDetails": { "displayName": "Viewer Two" },
        }),
        json!({ "id": "delete", "snippet": { "type": "messageDeletedEvent", "messageDeletedDetails": { "deletedMessageId": "message-1" } } }),
        json!({ "id": "skip-one", "snippet": { "type": "unknown", "publishedAt": "2024-01-01T00:00:00Z", "displayMessage": "Ignored" }, "authorDetails": { "displayName": "Viewer" } }),
        json!({ "id": "skip-two", "snippet": { "type": "textMessageEvent", "publishedAt": "2024-01-01T00:00:00Z", "displayMessage": "Ignored" }, "authorDetails": {} }),
        ];
        let http = FakeHttp::reads(vec![
            ok(json!({ "items": items })), ok(json!({ "items": changes })),
        ], vec![]);
        let creds = FakeCreds::new(Some("refresh"));
        let now = AtomicU64::new(T0);
        let capped = run(&http, &creds, &now, |ctx| chat_with(ctx, T0, true));
        assert_eq!(capped.messages.len(), 30);
        assert_eq!(capped.messages.first().unwrap().id, "message-1");
        let answer = run(&http, &creds, &now, |ctx| chat_with(ctx, T0 + 10, true));
        assert_eq!(answer.messages.len(), 29);
        assert_eq!(answer.messages.last().unwrap().text, "Replacement");
        assert_eq!(answer.messages.last().unwrap().super_chat.as_deref(), Some("$5"));
        assert_eq!(answer.messages.iter().filter(|m| m.id == "message-30").count(), 1);
        assert!(!answer.messages.iter().any(|m| m.id == "message-1"));
    }

    #[test]
    fn chat_ended_quota_stale_and_hidden_cases_send_only_when_allowed() {
        let _guard = exclusive();
        let creds = FakeCreds::new(Some("refresh"));
        let now = AtomicU64::new(T0);
        let empty = FakeHttp::reads(vec![], vec![]);
        let off = run(&empty, &creds, &now, |ctx| chat_with(ctx, T0, true));
        assert_eq!(off.state, "off");
        assert!(empty.get_urls().is_empty());

        prime_token(); set_live_memory(T0);
        let ended = FakeHttp::reads(vec![reply(403, r#"{"error":{"errors":[{"reason":"liveChatEnded"}]}}"#)], vec![]);
        let answer = run(&ended, &creds, &now, |ctx| chat_with(ctx, T0, true));
        assert_eq!(answer.state, "ended");
        assert!(with_live(|v| v.chat_id.is_none()));

        clear(false); prime_token(); set_live_memory(T0);
        let offline = FakeHttp::reads(vec![ok(json!({
            "offlineAt": "2024-01-01T00:00:00Z", "items": [],
        }))], vec![]);
        assert_eq!(run(&offline, &creds, &now, |ctx| chat_with(ctx, T0, true)).state, "ended");

        clear(false); prime_token(); set_live_memory(T0);
        let missing = FakeHttp::reads(vec![reply(404, r#"{"error":{}}"#)], vec![]);
        assert_eq!(run(&missing, &creds, &now, |ctx| chat_with(ctx, T0, true)).state, "ended");

        clear(false); prime_token(); set_live_memory(T0);
        with_live(|v| { v.days(T0); v.chat_used = 3_996; });
        let quota = run(&empty, &creds, &now, |ctx| chat_with(ctx, T0, true));
        assert_eq!(quota.state, "quota");
        assert_eq!(quota.stopped_at, Some(T0));
        let again = run(&empty, &creds, &now, |ctx| chat_with(ctx, T0 + 20, true));
        assert_eq!(again.stopped_at, Some(T0));
        with_live(|v| { v.chat.read_at = Some(T0); v.chat.state = "ok"; });
        assert!(!with_live(|v| v.chat_answer(T0 + 59)).stale);
        assert!(with_live(|v| v.chat_answer(T0 + 60)).stale);
        let hidden = run(&empty, &creds, &now, |ctx| chat_with(ctx, T0 + 70, false));
        assert!(hidden.stale);
        assert!(empty.get_urls().is_empty());
    }

    #[test]
    fn clear_drops_memory_rejects_inflight_write_and_can_keep_counts() {
        let _guard = exclusive();
        set_live_memory(T0);
        with_live(|v| { v.days(T0); v.status_used = 17; v.chat_used = 25; v.page_token = Some("page".into()); });
        let old = GEN.load(Ordering::SeqCst);
        clear(true);
        assert!(put_live(old, |v| v.status.state = "live").is_none());
        with_live(|v| {
            assert!(v.channel.is_none());
            assert!(v.chat_id.is_none());
            assert!(v.page_token.is_none());
            assert!(v.chat.messages.is_empty());
            assert_eq!(v.status_used, 17);
            assert_eq!(v.chat_used, 25);
        });
        clear(false);
        with_live(|v| { assert_eq!(v.status_used, 17); assert_eq!(v.chat_used, 25); });
    }

    #[test]
    fn sign_out_clear_keeps_channel_file_but_drops_all_live_memory() {
        let _guard = exclusive();
        let dir = std::env::temp_dir().join(format!("wall-ytlive-clear-{}", std::process::id()));
        let path = dir.join("onair-channel.json");
        let _ = std::fs::remove_dir_all(&dir);
        write_channel(&path, &saved_channel()).unwrap();
        set_live_memory(T0);
        with_live(|v| v.chat.messages.push(ChatMessage {
            id: "message-one".into(), name: "Viewer One".into(), text: "Hello".into(),
            at: T0 * 1_000, super_chat: None, avatar: None,
        }));
        clear(false);
        assert!(read_channel(&path).is_some());
        with_live(|v| {
            assert!(v.chat_id.is_none());
            assert!(v.chat.messages.is_empty());
            assert!(v.status.read_at.is_none());
        });
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn failed_status_and_chat_attempts_hold_their_floors() {
        let _guard = exclusive();
        prime_token();
        let status_http = FakeHttp::reads(vec![reply(500, "")], vec![]);
        let creds = FakeCreds::new(Some("refresh"));
        let now = AtomicU64::new(T0);
        let first = run(&status_http, &creds, &now, |ctx| {
            status_with(ctx, Some(saved_channel()), T0, false, true)
        });
        assert_eq!(first.word, Some(ANSWERED));
        run(&status_http, &creds, &now, |ctx| {
            status_with(ctx, Some(saved_channel()), T0 + 1, false, true)
        });
        assert_eq!(status_http.get_urls().len(), 1);

        reset_for_test();
        prime_token();
        with_live(|v| {
            v.candidates = vec![video_id(1)];
            v.find_attempt = Some(T0 - STATUS_FLOOR);
        });
        let details_http = FakeHttp::reads(vec![reply(500, "")], vec![]);
        run(&details_http, &creds, &now, |ctx| {
            status_with(ctx, Some(saved_channel()), T0 + 61, false, true)
        });
        run(&details_http, &creds, &now, |ctx| {
            status_with(ctx, Some(saved_channel()), T0 + 62, false, true)
        });
        assert_eq!(details_http.get_urls().len(), 1);
        with_live(|v| assert_eq!(v.details_attempt, Some(T0 + 61)));

        reset_for_test(); prime_token(); set_live_memory(T0);
        let chat_http = FakeHttp::reads(vec![reply(500, "")], vec![]);
        let chat_first = run(&chat_http, &creds, &now, |ctx| chat_with(ctx, T0, true));
        assert_eq!(chat_first.word, Some(DOWN));
        run(&chat_http, &creds, &now, |ctx| chat_with(ctx, T0 + 1, true));
        assert_eq!(chat_http.get_urls().len(), 1);
    }

    #[test]
    fn racing_status_and_chat_calls_each_send_once() {
        let _guard = exclusive();
        prime_token();
        with_live(|v| {
            v.candidates = vec![video_id(1)];
            v.find_attempt = Some(T0 - STATUS_FLOOR);
        });
        let status_http = Arc::new(HoldingHttp::new(ok(videos(vec![]))));
        let status_creds = Arc::new(FakeCreds::new(Some("refresh")));
        let first_http = status_http.clone();
        let first_creds = status_creds.clone();
        let status_result = spawn_result(move || {
            let client = client(); let clock = || T0;
            let ctx = Ctx { http: first_http.as_ref(), creds: first_creds.as_ref(), client: &client, now: &clock };
            status_with(&ctx, Some(saved_channel()), T0, false, true)
        });
        status_http.wait_entered();
        let status_client = client();
        let clock = || T0 + STATUS_FLOOR;
        let ctx = Ctx {
            http: status_http.as_ref(),
            creds: status_creds.as_ref(),
            client: &status_client,
            now: &clock,
        };
        let second = status_with(
            &ctx,
            Some(saved_channel()),
            T0 + STATUS_FLOOR,
            false,
            true,
        );
        assert_eq!(second.read_at, None);
        assert_eq!(status_http.calls.load(Ordering::SeqCst), 1);
        status_http.release();
        assert_eq!(receive_result(status_result, "racing status read").state, "none");

        reset_for_test(); prime_token(); set_live_memory(T0);
        let chat_http = Arc::new(HoldingHttp::new(ok(json!({ "items": [] }))));
        let chat_creds = Arc::new(FakeCreds::new(Some("refresh")));
        let first_http = chat_http.clone();
        let first_creds = chat_creds.clone();
        let chat_result = spawn_result(move || {
            let client = client(); let clock = || T0;
            let ctx = Ctx { http: first_http.as_ref(), creds: first_creds.as_ref(), client: &client, now: &clock };
            chat_with(&ctx, T0, true)
        });
        chat_http.wait_entered();
        let client = client(); let clock = || T0 + CHAT_FLOOR;
        let ctx = Ctx { http: chat_http.as_ref(), creds: chat_creds.as_ref(), client: &client, now: &clock };
        assert_eq!(chat_with(&ctx, T0 + CHAT_FLOOR, true).read_at, None);
        assert_eq!(chat_http.calls.load(Ordering::SeqCst), 1);
        chat_http.release();
        assert_eq!(receive_result(chat_result, "racing chat read").state, "ok");
    }

    #[test]
    fn busy_and_quota_all_from_chat_stop_status_and_survive_clear() {
        let _guard = exclusive();
        let creds = FakeCreds::new(Some("refresh"));
        let now = AtomicU64::new(T0);
        for (status, body, expected) in [
            (429, "{}", BUSY),
            (403, r#"{"error":{"errors":[{"reason":"rateLimitExceeded"}]}}"#, BUSY),
            (403, r#"{"error":{"errors":[{"reason":"quotaExceeded"}]}}"#, QUOTA_ALL),
        ] {
            reset_for_test(); prime_token(); set_live_memory(T0);
            let chat_http = FakeHttp::reads(vec![reply(status, body)], vec![]);
            let answer = run(&chat_http, &creds, &now, |ctx| chat_with(ctx, T0, true));
            assert_eq!(answer.word, Some(expected));
            clear(false);
            let status_http = FakeHttp::reads(vec![], vec![]);
            run(&status_http, &creds, &now, |ctx| {
                status_with(ctx, Some(saved_channel()), T0 + 1, false, true)
            });
            assert!(status_http.get_urls().is_empty());
            with_live(|v| {
                if expected == BUSY { assert!(v.busy_until >= T0 + 60); }
                else { assert_eq!(v.quota_all_day, Some(pacific_day(T0))); }
            });
        }
    }

    #[test]
    fn begin_attempt_refuses_a_crossing_budget_before_get() {
        let _guard = exclusive();
        prime_token();
        with_live(|v| {
            v.days(T0);
            v.status_used = STATUS_DAILY_UNITS;
        });
        let http = FakeHttp::reads(vec![], vec![]);
        let creds = FakeCreds::new(Some("refresh"));
        let now = AtomicU64::new(T0);
        let generation = GEN.load(Ordering::SeqCst);
        let result = run(&http, &creds, &now, |ctx| {
            live_get(
                ctx,
                "playlistItems",
                &[],
                ReadKind::Find,
                generation,
                T0,
            )
        });
        assert_eq!(result.err(), Some("quota"));
        assert!(http.get_urls().is_empty());
        with_live(|v| assert_eq!(v.find_attempt, None));
    }

    #[test]
    fn budgets_count_get_attempts_but_not_refresh_or_transport_failures() {
        let _guard = exclusive();
        let creds = FakeCreds::new(Some("refresh"));
        let now = AtomicU64::new(T0);

        let refresh_fail = FakeHttp::reads(vec![], vec![Err(())]);
        run(&refresh_fail, &creds, &now, |ctx| {
            status_with(ctx, Some(saved_channel()), T0, false, true)
        });
        with_live(|v| { assert_eq!(v.status_used, 0); assert_eq!(v.find_attempt, None); });

        reset_for_test(); prime_token();
        let transport = FakeHttp::reads(vec![Err(())], vec![]);
        run(&transport, &creds, &now, |ctx| {
            status_with(ctx, Some(saved_channel()), T0, false, true)
        });
        with_live(|v| { assert_eq!(v.status_used, 0); assert_eq!(v.find_attempt, Some(T0)); });

        reset_for_test(); prime_token();
        let unauthorized = FakeHttp::reads(vec![
            reply(401, "{}"), ok(json!({ "items": [] })),
        ], vec![super::super::tests::tokens(None, None)]);
        let answer = run(&unauthorized, &creds, &now, |ctx| {
            status_with(ctx, Some(saved_channel()), T0, false, true)
        });
        assert_eq!(answer.state, "none");
        assert_eq!(unauthorized.get_urls().len(), 2);
        with_live(|v| assert_eq!(v.status_used, 2));

        reset_for_test();
        prime_token();
        set_live_memory(T0);
        let chat_unauthorized = FakeHttp::reads(
            vec![reply(401, "{}"), ok(json!({ "items": [] }))],
            vec![super::super::tests::tokens(None, None)],
        );
        run(&chat_unauthorized, &creds, &now, |ctx| {
            chat_with(ctx, T0, true)
        });
        assert_eq!(chat_unauthorized.get_urls().len(), 2);
        with_live(|v| assert_eq!(v.chat_used, 10));
    }

    #[test]
    fn generation_clear_drops_held_success_and_error_results_but_keeps_channel_file() {
        let _guard = exclusive();
        let dir = std::env::temp_dir().join(format!("wall-ytlive-generation-{}", std::process::id()));
        let path = dir.join("onair-channel.json");
        let _ = std::fs::remove_dir_all(&dir);
        write_channel(&path, &saved_channel()).unwrap();
        for (answer, expect_busy) in [
            (ok(json!({ "items": [] })), false),
            (reply(429, ""), true),
        ] {
            reset_for_test(); prime_token();
            let http = Arc::new(HoldingHttp::new(answer));
            let creds = Arc::new(FakeCreds::new(Some("refresh")));
            let first_http = http.clone(); let first_creds = creds.clone();
            let worker = spawn_result(move || {
                let client = client(); let clock = || T0;
                let ctx = Ctx { http: first_http.as_ref(), creds: first_creds.as_ref(), client: &client, now: &clock };
                status_with(&ctx, Some(saved_channel()), T0, false, true)
            });
            http.wait_entered();
            clear(true);
            with_live(|v| { v.status.state = "signed-out"; v.status.word = None; });
            http.release();
            let _ = receive_result(worker, "held status read across clear");
            with_live(|v| {
                assert_eq!(v.status.state, "signed-out");
                assert_eq!(v.status.word, None);
                assert_eq!(v.status.read_at, None);
                assert_eq!(v.busy_until >= T0 + 60, expect_busy);
            });
            assert!(read_channel(&path).is_some());
        }

        reset_for_test();
        prime_token();
        write_channel(&path, &Channel {
            channel_id: channel_id(),
            title: "Original Channel".into(),
        }).unwrap();
        let http = Arc::new(HoldingHttp::new(ok(json!({ "items": [{
            "id": format!("UC{}", "b".repeat(22)),
            "snippet": { "title": "Replacement Channel" }
        }] }))));
        let creds = Arc::new(FakeCreds::new(Some("refresh")));
        let first_http = http.clone();
        let first_creds = creds.clone();
        let worker_path = path.clone();
        let worker = spawn_result(move || {
            let client = client();
            let clock = || T0;
            let ctx = Ctx {
                http: first_http.as_ref(),
                creds: first_creds.as_ref(),
                client: &client,
                now: &clock,
            };
            let (channel, generation) = set_channel_with(
                &ctx,
                ChannelRef::Id(channel_id()),
                T0,
            )?;
            finish_channel_write(generation, &worker_path, &channel)
        });
        http.wait_entered();
        clear(true);
        http.release();
        assert_eq!(
            receive_result(worker, "held channel write across clear"),
            Err(FAILED)
        );
        assert_eq!(read_channel(&path).unwrap().title, "Original Channel");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn parser_accepts_fraction_offsets_and_refuses_multibyte_or_signed_fields() {
        let _guard = exclusive();
        assert_eq!(rfc3339("2024-01-01T00:00:00.123Z"), Some(T0));
        assert_eq!(rfc3339("2024-01-01T02:30:00+02:30"), Some(T0));
        assert_eq!(rfc3339("2023-12-31T16:00:00-08:00"), Some(T0));
        for bad in [
            "2024-01-01T00:00:00.éZ", "-024-01-01T00:00:00Z",
            "2024--1-01T00:00:00Z", "2024-01-01T-1:00:00Z",
            "2024-01-01T00:00:00.Z", "2024-01-01T00:00:00+24:00",
            "2024-01-01T00:00:00+-1:00", "2024-01-01T00:00:00++1:00",
            "2024-01-01T00:00:00+01:-1", "2024-01-01T00:00:00+00:60",
        ] { assert_eq!(rfc3339(bad), None, "{bad}"); }
    }

    #[test]
    fn message_ids_allow_dots_only_in_memory_and_empty_text_is_skipped() {
        let _guard = exclusive();
        assert!(valid_message_id("message.part_1-2"));
        assert!(valid_message_id(&"a".repeat(200)));
        assert!(!valid_message_id(&"a".repeat(201)));
        assert!(!valid_message_id("message/part"));
        assert!(!id_chars("message.part", 1..=128));
        prime_token(); set_live_memory(T0);
        let http = FakeHttp::reads(vec![ok(json!({ "items": [
            { "id": "message.part", "snippet": { "type": "textMessageEvent", "publishedAt": "2024-01-01T00:00:00.100Z", "displayMessage": "Hello" }, "authorDetails": { "displayName": "Viewer One" } },
            { "id": "empty.part", "snippet": { "type": "textMessageEvent", "publishedAt": "2024-01-01T00:00:00+00:00", "displayMessage": "" }, "authorDetails": { "displayName": "Viewer Two" } }
        ] }))], vec![]);
        let creds = FakeCreds::new(Some("refresh")); let now = AtomicU64::new(T0);
        let answer = run(&http, &creds, &now, |ctx| chat_with(ctx, T0, true));
        assert_eq!(answer.messages.len(), 1);
        assert_eq!(answer.messages[0].id, "message.part");
    }

    #[test]
    fn chat_bad_page_token_is_dropped_and_nonended_403_stays_an_error() {
        let _guard = exclusive();
        prime_token(); set_live_memory(T0);
        with_live(|v| v.page_token = Some("page-one".into()));
        let http = FakeHttp::reads(vec![
            reply(400, "{}"), ok(json!({ "items": [] })),
        ], vec![]);
        let creds = FakeCreds::new(Some("refresh")); let now = AtomicU64::new(T0);
        let first = run(&http, &creds, &now, |ctx| chat_with(ctx, T0, true));
        assert_eq!(first.word, Some(super::super::INVALID));
        assert_eq!(with_live(|v| v.page_token.clone()), None);
        run(&http, &creds, &now, |ctx| chat_with(ctx, T0 + 10, true));
        assert!(!http.get_urls()[1].contains("pageToken"));

        reset_for_test(); prime_token(); set_live_memory(T0);
        let denied = FakeHttp::reads(vec![reply(403, r#"{"error":{"errors":[{"reason":"forbidden"}]}}"#)], vec![]);
        let answer = run(&denied, &creds, &now, |ctx| chat_with(ctx, T0, true));
        assert_eq!(answer.state, "ok");
        assert_eq!(answer.word, Some(DOWN));

        reset_for_test(); prime_token(); set_live_memory(T0);
        let disabled = FakeHttp::reads(vec![reply(403, r#"{"error":{"errors":[{"reason":"liveChatDisabled"}]}}"#)], vec![]);
        let answer = run(&disabled, &creds, &now, |ctx| chat_with(ctx, T0, true));
        assert_eq!(answer.state, "ended");
        assert!(!with_live(|v| v.status.chat));
    }

    #[test]
    fn empty_missing_and_long_candidate_lists_are_bounded_without_empty_video_read() {
        let _guard = exclusive();
        let creds = FakeCreds::new(Some("refresh")); let now = AtomicU64::new(T0);
        for first in [ok(json!({ "items": [] })), reply(404, "{}") ] {
            reset_for_test(); prime_token();
            let http = FakeHttp::reads(vec![first], vec![]);
            let answer = run(&http, &creds, &now, |ctx| {
                status_with(ctx, Some(saved_channel()), T0, false, true)
            });
            assert_eq!(answer.state, "none");
            assert_eq!(answer.word, None);
            assert_eq!(http.get_urls().len(), 1);
            assert!(!http.get_urls()[0].contains("videos?"));
        }

        reset_for_test(); prime_token();
        let ids: Vec<String> = (0..17).map(video_id).collect();
        let http = FakeHttp::reads(vec![ok(candidates(&ids)), ok(videos(vec![]))], vec![]);
        run(&http, &creds, &now, |ctx| {
            status_with(ctx, Some(saved_channel()), T0, false, true)
        });
        let videos_url = &http.get_urls()[1];
        for id in ids.iter().take(15) { assert!(videos_url.contains(id)); }
        for id in ids.iter().skip(15) { assert!(!videos_url.contains(id)); }
    }

    #[test]
    fn ended_persists_new_chat_clears_old_data_and_two_hour_forget_runs_in_status() {
        let _guard = exclusive();
        prime_token(); set_live_memory(T0);
        let creds = FakeCreds::new(Some("refresh")); let now = AtomicU64::new(T0);
        let ended_http = FakeHttp::reads(vec![reply(404, "{}")], vec![]);
        assert_eq!(run(&ended_http, &creds, &now, |ctx| chat_with(ctx, T0, true)).state, "ended");
        let no_more = FakeHttp::reads(vec![], vec![]);
        assert_eq!(run(&no_more, &creds, &now, |ctx| chat_with(ctx, T0 + 20, true)).state, "ended");
        assert!(no_more.get_urls().is_empty());
        assert!(!with_live(|v| v.status.chat));
        let none_http = FakeHttp::reads(vec![ok(json!({ "items": [] }))], vec![]);
        let none = run(&none_http, &creds, &now, |ctx| {
            status_with(
                ctx,
                Some(saved_channel()),
                T0 + STATUS_FLOOR,
                false,
                true,
            )
        });
        assert_eq!(none.state, "none");
        assert_eq!(with_live(|v| v.chat.state), "ended");
        assert_eq!(none_http.get_urls().len(), 1);

        reset_for_test(); prime_token(); set_live_memory(T0 - 61);
        with_live(|v| {
            v.candidates = vec![video_id(1)]; v.find_attempt = Some(T0 - 61);
            v.page_token = Some("old-page".into());
            v.chat.messages.push(ChatMessage { id: "old.message".into(), name: "Viewer".into(), text: "Old".into(), at: T0, super_chat: None, avatar: None });
        });
        let details = FakeHttp::reads(vec![ok(videos(vec![live_video(&video_id(1), "1", Some("new-chat"))]))], vec![]);
        let answer = run(&details, &creds, &now, |ctx| {
            status_with(ctx, Some(saved_channel()), T0, false, true)
        });
        assert!(answer.chat);
        with_live(|v| { assert!(v.page_token.is_none()); assert!(v.chat.messages.is_empty()); });

        reset_for_test(); prime_token(); set_live_memory(T0);
        with_live(|v| v.chat.messages.push(ChatMessage { id: "old.message".into(), name: "Viewer".into(), text: "Old".into(), at: T0, super_chat: None, avatar: None }));
        let hidden = FakeHttp::reads(vec![], vec![]);
        run(&hidden, &creds, &now, |ctx| {
            status_with(ctx, Some(saved_channel()), T0 + CHAT_FORGET, false, false)
        });
        with_live(|v| { assert!(v.chat_id.is_none()); assert!(v.chat.messages.is_empty()); assert!(!v.status.chat); });
    }

    #[test]
    fn chat_default_floor_hint_cap_viewer_bound_and_field_caps_hold() {
        let _guard = exclusive();
        let creds = FakeCreds::new(Some("refresh")); let now = AtomicU64::new(T0);
        prime_token(); set_live_memory(T0);
        let default_http = FakeHttp::reads(vec![ok(json!({ "items": [] })), ok(json!({ "items": [] }))], vec![]);
        run(&default_http, &creds, &now, |ctx| chat_with(ctx, T0, true));
        run(&default_http, &creds, &now, |ctx| chat_with(ctx, T0 + 9, true));
        run(&default_http, &creds, &now, |ctx| chat_with(ctx, T0 + 10, true));
        assert_eq!(default_http.get_urls().len(), 2);

        reset_for_test(); prime_token(); set_live_memory(T0);
        let capped_http = FakeHttp::reads(vec![
            ok(json!({ "pollingIntervalMillis": 120_000, "items": [] })), ok(json!({ "items": [] })),
        ], vec![]);
        run(&capped_http, &creds, &now, |ctx| chat_with(ctx, T0, true));
        run(&capped_http, &creds, &now, |ctx| chat_with(ctx, T0 + 59, true));
        run(&capped_http, &creds, &now, |ctx| chat_with(ctx, T0 + 60, true));
        assert_eq!(capped_http.get_urls().len(), 2);

        reset_for_test(); prime_token();
        let ids = vec![video_id(1)];
        let status_http = FakeHttp::reads(vec![
            ok(candidates(&ids)), ok(videos(vec![live_video(&ids[0], "10000000", None)])),
        ], vec![]);
        let status = run(&status_http, &creds, &now, |ctx| {
            status_with(ctx, Some(saved_channel()), T0, false, true)
        });
        assert_eq!(status.viewers, Some(10_000_000));

        reset_for_test();
        prime_token();
        let over_http = FakeHttp::reads(vec![
            ok(candidates(&ids)),
            ok(videos(vec![live_video(&ids[0], "10000001", None)])),
        ], vec![]);
        let over = run(&over_http, &creds, &now, |ctx| {
            status_with(ctx, Some(saved_channel()), T0, false, true)
        });
        assert_eq!(over.viewers, None);

        reset_for_test(); prime_token(); set_live_memory(T0);
        let fields_http = FakeHttp::reads(vec![ok(json!({ "items": [{
            "id": "field.message",
            "snippet": {
                "type": "superChatEvent",
                "publishedAt": "2024-01-01T00:00:00Z",
                "superChatDetails": {
                    "amountDisplayString": "12345678901234567890",
                    "userComment": "x".repeat(250)
                }
            },
            "authorDetails": { "displayName": "n".repeat(50) }
        }] }))], vec![]);
        let chat = run(&fields_http, &creds, &now, |ctx| chat_with(ctx, T0, true));
        assert_eq!(chat.messages[0].name.chars().count(), 40);
        assert_eq!(chat.messages[0].text.chars().count(), 200);
        assert_eq!(chat.messages[0].super_chat.as_ref().unwrap().chars().count(), 16);
    }

    #[test]
    fn only_a_transport_failure_is_down_and_a_bad_answer_is_answered_error() {
        let _guard = exclusive();
        let creds = FakeCreds::new(Some("refresh")); let now = AtomicU64::new(T0);
        for (answer, word) in [(reply(200, "not-json"), ANSWERED), (reply(598, ""), ANSWERED), (Err(()), DOWN), (reply(500, ""), ANSWERED), (reply(400, ""), ANSWERED)] {
            reset_for_test(); prime_token();
            let http = FakeHttp::reads(vec![answer], vec![]);
            let result = run(&http, &creds, &now, |ctx| {
                status_with(ctx, Some(saved_channel()), T0, false, true)
            });
            assert_eq!(result.word, Some(word));
        }
    }

    #[test]
    fn exact_masks_and_bearer_are_used_for_status_and_chat() {
        let _guard = exclusive();
        prime_token();
        let ids = vec![video_id(1)];
        let status_http = FakeHttp::reads(vec![ok(candidates(&ids)), ok(videos(vec![]))], vec![]);
        let creds = FakeCreds::new(Some("refresh")); let now = AtomicU64::new(T0);
        run(&status_http, &creds, &now, |ctx| {
            status_with(ctx, Some(saved_channel()), T0, false, true)
        });
        let uploads = format!("UU{}", &channel_id()[2..]);
        let expected_find = api_url("playlistItems", &[
            ("part", "contentDetails"), ("playlistId", uploads.as_str()),
            ("maxResults", "15"), ("fields", "items/contentDetails/videoId"),
        ]);
        let expected_details = api_url("videos", &[
            ("part", "snippet,liveStreamingDetails"), ("id", ids[0].as_str()),
            (
                "fields",
                "items(id,snippet(liveBroadcastContent,channelId),liveStreamingDetails(actualStartTime,actualEndTime,scheduledStartTime,concurrentViewers,activeLiveChatId))",
            ),
        ]);
        assert_eq!(status_http.get_urls(), vec![expected_find, expected_details]);
        assert_eq!(status_http.get_bearers(), vec!["access-one", "access-one"]);

        reset_for_test(); prime_token(); set_live_memory(T0);
        let chat_http = FakeHttp::reads(vec![ok(json!({ "items": [] }))], vec![]);
        run(&chat_http, &creds, &now, |ctx| chat_with(ctx, T0, true));
        let expected_chat = api_url("liveChat/messages", &[
            ("liveChatId", "chat-room"), ("part", "snippet,authorDetails"),
            ("maxResults", "200"),
            (
                "fields",
                concat!(
                    "nextPageToken,pollingIntervalMillis,offlineAt,items(id,snippet(",
                    "type,publishedAt,displayMessage,superChatDetails(amountDisplayString,",
                    "userComment),messageDeletedDetails/deletedMessageId),",
                    "authorDetails(displayName,profileImageUrl))"
                ),
            ),
        ]);
        assert_eq!(chat_http.get_urls(), vec![expected_chat]);
        assert_eq!(chat_http.get_bearers(), vec!["access-one"]);
    }

    #[test]
    fn pacific_day_handles_utc_and_local_midnight_crossings() {
        let _guard = exclusive();
        let same_utc_before = rfc3339("2024-01-01T07:59:00Z").unwrap();
        let same_utc_after = rfc3339("2024-01-01T08:01:00Z").unwrap();
        assert_ne!(pacific_day(same_utc_before), pacific_day(same_utc_after));
        let prior_utc = rfc3339("2024-01-01T23:59:00Z").unwrap();
        let next_utc = rfc3339("2024-01-02T00:01:00Z").unwrap();
        assert_eq!(pacific_day(prior_utc), pacific_day(next_utc));

        reset_for_test();
        with_live(|v| {
            v.days(same_utc_before);
            v.status_used = 7;
            v.chat_used = 10;
            v.days(same_utc_after);
            assert_eq!(v.status_used, 0);
            assert_eq!(v.chat_used, 0);

            v.status_used = 8;
            v.chat_used = 15;
            v.days(prior_utc);
            v.days(next_utc);
            assert_eq!(v.status_used, 8);
            assert_eq!(v.chat_used, 15);
        });
    }

    #[test]
    fn channel_write_replaces_atomically_and_zero_items_leave_no_file() {
        let _guard = exclusive();
        let dir = std::env::temp_dir().join(format!("wall-ytlive-replace-{}", std::process::id()));
        let path = dir.join("onair-channel.json");
        let _ = std::fs::remove_dir_all(&dir);
        let first = Channel { channel_id: channel_id(), title: "First Channel".into() };
        let second = Channel { channel_id: format!("UC{}", "b".repeat(22)), title: "Second Channel".into() };
        let first_gen = GEN.load(Ordering::SeqCst);
        finish_channel_write(first_gen, &path, &first).unwrap();
        let second_gen = GEN.load(Ordering::SeqCst);
        finish_channel_write(second_gen, &path, &second).unwrap();
        assert_eq!(read_channel(&path).unwrap().title, "Second Channel");
        assert!(!std::fs::read_dir(&dir).unwrap().any(|entry| entry.unwrap().path().extension().and_then(|v| v.to_str()) == Some("tmp")));

        std::fs::remove_file(&path).unwrap();
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 0);
        prime_token();
        let http = FakeHttp::reads(vec![ok(json!({ "items": [] }))], vec![]);
        let creds = FakeCreds::new(Some("refresh")); let now = AtomicU64::new(T0);
        assert_eq!(run(&http, &creds, &now, |ctx| set_channel_with(ctx, ChannelRef::Id(channel_id()), T0)).err(), Some(NOT_FOUND));
        assert!(!path.exists());
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 0);

        reset_for_test();
        prime_token();
        let title_http = FakeHttp::reads(vec![ok(json!({ "items": [{
            "id": channel_id(),
            "snippet": { "title": "t".repeat(120) }
        }] }))], vec![]);
        let (channel, generation) = run(&title_http, &creds, &now, |ctx| {
            set_channel_with(ctx, ChannelRef::Id(channel_id()), T0)
        }).unwrap();
        assert_eq!(channel.title.chars().count(), 100);
        finish_channel_write(generation, &path, &channel).unwrap();
        assert!(path.is_file());
        assert_eq!(read_channel(&path).unwrap().title.chars().count(), 100);

        std::fs::remove_file(&path).unwrap();
        std::fs::create_dir(&path).unwrap();
        assert_eq!(write_channel(&path, &first), Err(FAILED));
        assert!(!std::fs::read_dir(&dir).unwrap().any(|entry| {
            entry.unwrap().path().extension().and_then(|v| v.to_str()) == Some("tmp")
        }));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn session_clears_use_live_hook_and_preserve_client_wide_accounting() {
        let _guard = exclusive();
        let seed = || with_live(|v| {
            v.days(T0); v.status_used = 11; v.chat_used = 15;
            v.quota_all_day = Some(v.status_day); v.busy_until = T0 + 60;
            v.channel = Some(saved_channel()); v.status.read_at = Some(T0);
        });
        let check = || with_live(|v| {
            assert!(v.channel.is_none()); assert!(v.status.read_at.is_none());
            assert_eq!(v.status_used, 11); assert_eq!(v.chat_used, 15);
            assert_eq!(v.quota_all_day, Some(pacific_day(T0))); assert_eq!(v.busy_until, T0 + 60);
        });

        seed(); super::super::reset_session(); check();
        reset_for_test(); seed();
        let creds = FakeCreds::new(Some("dead-refresh"));
        let invalid = FakeHttp::reads(vec![], vec![reply(400, r#"{"error":"invalid_grant"}"#)]);
        assert_eq!(super::super::access_with(&client(), false, &invalid, &creds).err(), Some(SIGN_AGAIN));
        check();
        reset_for_test(); seed();
        let creds = FakeCreds::new(None);
        super::super::save_sign_in(&creds, "new-refresh", "access-two".into(), 3_600).unwrap();
        check();
    }

    #[test]
    fn set_channel_words_are_exactly_the_public_contract() {
        let _guard = exclusive();
        assert_eq!(set_channel_word(SIGN_AGAIN), "signed-out");
        assert_eq!(set_channel_word(NOT_FOUND), "not found");
        assert_eq!(set_channel_word("quota"), QUOTA_ALL);
        assert_eq!(set_channel_word(QUOTA_ALL), QUOTA_ALL);
        assert_eq!(set_channel_word(BUSY), BUSY);
        assert_eq!(set_channel_word(DOWN), DOWN);
        assert_eq!(set_channel_word(super::super::SETUP_BROKEN), super::super::SETUP_BROKEN);
        assert_eq!(set_channel_word(super::super::NOT_SETUP), FAILED);
        assert_eq!(set_channel_word(super::super::UNREADABLE), FAILED);
    }

    #[test]
    fn utc_parser_has_strict_edges() {
        let _guard = exclusive();
        assert_eq!(rfc3339("1970-01-01T00:00:00Z"), Some(0));
        assert_eq!(rfc3339("2024-02-29T12:34:56Z"), Some(1_709_210_096));
        for bad in [
            "2023-02-29T00:00:00Z", "2024-01-01T24:00:00Z",
            "2024-1-01T00:00:00Z",
        ] { assert_eq!(rfc3339(bad), None); }
        assert_eq!(rfc3339("2024-01-01T00:00:00+00:00"), Some(T0));
    }

    #[test]
    fn logs_never_contain_chat_names_text_ids_or_tokens() {
        let _guard = exclusive();
        let before = crate::wall2_youtube_log::test_lines().len();
        prime_token(); set_live_memory(T0);
        let http = FakeHttp::reads(vec![ok(json!({
            "nextPageToken": "private-page-token",
            "items": [{
                "id": "private-message-id",
                "snippet": { "type": "textMessageEvent", "publishedAt": "2024-01-01T00:00:00Z", "displayMessage": "Private message text" },
                "authorDetails": { "displayName": "Private Viewer" },
            }],
        }))], vec![]);
        let creds = FakeCreds::new(Some("refresh"));
        let now = AtomicU64::new(T0);
        run(&http, &creds, &now, |ctx| chat_with(ctx, T0, true));
        let lines = crate::wall2_youtube_log::test_lines();
        let added = lines[before..].join("");
        assert!(added.contains("chat-ok none 200"));
        for private in ["Private", "message", "private-message-id", "private-page-token"] {
            assert!(!added.contains(private), "{private}");
        }
    }

    fn me_is(id: &str) -> Result<HttpReply, ()> { ok(json!({ "items": [{ "id": id }] })) }
    fn seed_reader() { with_live(|v| v.reader_channel = Some(Some(other_channel()))); }
    fn read_with(http: &FakeHttp, owner: &dyn OwnerAccess, t: u64, fresh: bool) -> LiveStatus {
        let creds = FakeCreds::new(Some("refresh"));
        let now = AtomicU64::new(t);
        run(http, &creds, &now, |ctx| super::status_with(ctx, owner, Some(saved_channel()), t, fresh, true))
    }
    fn lines_since(before: usize) -> String { crate::wall2_youtube_log::test_lines()[before..].join("") }

    #[test]
    fn no_owner_token_uses_uploads_with_fifteen_and_checks_the_reader_once() {
        let _guard = exclusive();
        reset_for_test(); prime_token();
        let before = crate::wall2_youtube_log::test_lines().len();
        let ids = vec![video_id(1)];
        let http = FakeHttp::reads(vec![
            me_is(&other_channel()), ok(candidates(&ids)), ok(videos(vec![])),
            ok(candidates(&ids)), ok(videos(vec![])),
        ], vec![]);
        read_with(&http, &NoSlots, T0, false);
        let urls = http.get_urls();
        assert_eq!(urls.len(), 3);
        assert_eq!(urls[0], api_url("channels", &[("part", "id"), ("mine", "true"), ("fields", "items/id")]));
        assert!(urls[1].contains("playlistItems?") && urls[1].contains("maxResults=15"));
        assert!(urls[2].contains("videos?"));
        // The next find (past the five minute floor) does not repeat the channels read.
        read_with(&http, &NoSlots, T0 + 301, false);
        let urls = http.get_urls();
        assert_eq!(urls.len(), 5);
        assert!(urls[3].contains("playlistItems?") && urls[4].contains("videos?"));
        let added = lines_since(before);
        assert!(added.contains("live-owner reader=0 slot=0\n"), "{added}");
        assert_eq!(added.matches("live-owner").count(), 1);
    }

    #[test]
    fn reader_that_is_the_channel_and_a_matching_slot_are_named_in_the_log() {
        let _guard = exclusive();
        reset_for_test(); prime_token();
        let before = crate::wall2_youtube_log::test_lines().len();
        let http = FakeHttp::reads(vec![me_is(&channel_id()), ok(broadcast_items(&[])), ok(broadcast_items(&[]))], vec![]);
        read_with(&http, &NoSlots, T0, false);
        assert!(lines_since(before).contains("live-owner reader=1 slot=0\n"));
        // A matching slot needs no channels read at all.
        reset_for_test(); prime_token();
        let before = crate::wall2_youtube_log::test_lines().len();
        let http = FakeHttp::reads(vec![ok(broadcast_items(&[])), ok(broadcast_items(&[]))], vec![]);
        read_with(&http, &FakeOwner::new(vec![None, Some(other_channel()), Some(channel_id())]), T0, false);
        assert_eq!(http.get_urls().len(), 2);
        assert!(http.get_urls()[0].contains("liveBroadcasts?"));
        assert!(lines_since(before).contains("live-owner reader=2 slot=1\n"));
    }

    #[test]
    fn a_failed_reader_check_still_finds_through_uploads_and_is_asked_again() {
        let _guard = exclusive();
        reset_for_test(); prime_token();
        let before = crate::wall2_youtube_log::test_lines().len();
        let ids = vec![video_id(1)];
        let http = FakeHttp::reads(vec![
            reply(500, "{}"), ok(candidates(&ids)), ok(videos(vec![])),
            me_is(&channel_id()), ok(candidates(&ids)), ok(videos(vec![])),
        ], vec![]);
        read_with(&http, &NoSlots, T0, false);
        assert_eq!(http.get_urls().len(), 3);
        read_with(&http, &NoSlots, T0 + 301, false);
        assert!(http.get_urls()[3].contains("channels?"));
        let added = lines_since(before);
        assert!(added.contains("live-owner reader=2 slot=0\n") && added.contains("live-owner reader=1 slot=0\n"), "{added}");
    }

    #[test]
    fn check_again_in_none_forces_a_find_inside_the_five_minute_floor() {
        let _guard = exclusive();
        reset_for_test(); prime_token();
        let ids = vec![video_id(1)];
        let http = FakeHttp::reads(vec![
            ok(candidates(&ids)), ok(videos(vec![])),
            ok(candidates(&ids)), ok(videos(vec![])),
            ok(videos(vec![])),
        ], vec![]);
        let creds = FakeCreds::new(Some("refresh")); let now = AtomicU64::new(T0);
        let read = |t: u64, fresh: bool| run(&http, &creds, &now, |ctx| status_with(ctx, Some(saved_channel()), t, fresh, true));
        assert_eq!(read(T0, false).state, "none");
        read(T0 + 20, true);
        let urls = http.get_urls();
        assert_eq!(urls.len(), 4);
        assert!(urls[2].contains("playlistItems?") && urls[3].contains("videos?"));
        assert_eq!(with_live(|v| v.fresh_used), 4, "draws what a find can spend (4 here) of the 40");
        // A plain minute read inside the floor does not find.
        read(T0 + 81, false);
        assert_eq!(http.get_urls().len(), 5);
        assert!(http.get_urls()[4].contains("videos?"));
        // Check again on a scheduled card finds too: check_again_on_a_scheduled_card_looks_for_a_live_broadcast.
    }

    #[test]
    fn details_item_from_another_channel_is_never_live_or_kept() {
        let _guard = exclusive();
        reset_for_test(); prime_token();
        seed_reader();
        let before = crate::wall2_youtube_log::test_lines().len();
        let ids = vec![video_id(1), video_id(2)];
        let mut stranger = live_video(&ids[0], "50", Some("chat-room"));
        stranger["snippet"]["channelId"] = json!(other_channel());
        let mut unsigned = upcoming_video(&ids[1], "2024-01-01T05:00:00Z");
        unsigned["snippet"].as_object_mut().unwrap().remove("channelId");
        let http = FakeHttp::reads(vec![ok(candidates(&ids)), ok(videos(vec![stranger, unsigned]))], vec![]);
        let answer = read_with(&http, &NoSlots, T0, false);
        assert_eq!(answer.state, "none");
        assert!(!answer.chat);
        assert!(with_live(|v| v.kept.is_empty() && v.chat_id.is_none()));
        assert!(lines_since(before).contains("live-details asked=2 back=2 live=0 upcoming=0 other=0 foreign=2\n"));
        // The same item on the named channel is live and kept.
        reset_for_test(); prime_token();
        seed_reader();
        let http = FakeHttp::reads(vec![ok(candidates(&ids[..1])), ok(videos(vec![live_video(&ids[0], "50", Some("chat-room"))]))], vec![]);
        let answer = read_with(&http, &NoSlots, T0, false);
        assert_eq!(answer.state, "live");
        assert_eq!(with_live(|v| v.kept.clone()), vec![ids[0].clone()]);
    }

    #[test]
    fn count_lines_appear_once_per_change_and_hold_no_ids_titles_or_tokens() {
        let _guard = exclusive();
        reset_for_test(); prime_token();
        seed_reader();
        let before = crate::wall2_youtube_log::test_lines().len();
        let ids = vec![video_id(1)];
        let live = || ok(videos(vec![live_video(&ids[0], "7", Some("chat-room"))]));
        let http = FakeHttp::reads(vec![ok(candidates(&ids)), live(), live()], vec![]);
        read_with(&http, &NoSlots, T0, false);
        read_with(&http, &NoSlots, T0 + 61, false);
        assert_eq!(http.get_urls().len(), 3);
        let added = lines_since(before);
        assert!(added.contains("live-find-uploads items=1 ids=1 kept=0\n"), "{added}");
        assert!(added.contains("live-details asked=1 back=1 live=1 upcoming=0 other=0 foreign=0\n"), "{added}");
        assert_eq!(added.matches("live-details").count(), 1, "an unchanged read adds no line");
        assert_eq!(added.matches("live-find-uploads").count(), 1);
        for private in [ids[0].as_str(), channel_id().as_str(), "access-one", "chat-room", "Example Channel"] {
            assert!(!added.contains(private), "{private}");
        }
        assert!(added.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'-' | b' ' | b'=' | b'\n')));
    }

    fn broadcasts_url(status: &str) -> String {
        api_url("liveBroadcasts", &[("part", "id"), ("broadcastStatus", status), ("broadcastType", "all"), ("maxResults", "50"), ("fields", "items/id")])
    }
    fn broadcast_items(ids: &[String]) -> Value { json!({ "items": ids.iter().map(|id| json!({ "id": id })).collect::<Vec<_>>() }) }

    #[test]
    fn owner_slot_finds_an_active_broadcast_missing_from_uploads() {
        let _guard = exclusive();
        reset_for_test(); prime_token();
        let before = crate::wall2_youtube_log::test_lines().len();
        let id = video_id(1);
        let http = FakeHttp::reads(vec![
            ok(broadcast_items(&[id.clone()])), ok(broadcast_items(&[])),
            ok(videos(vec![live_video(&id, "9", Some("chat-room"))])),
        ], vec![]);
        let owner = FakeOwner::matching();
        let answer = read_with(&http, &owner, T0, false);
        assert_eq!(answer.state, "live");
        assert!(answer.chat);
        let urls = http.get_urls();
        assert_eq!(urls.len(), 3, "{urls:?}");
        assert_eq!(urls[0], broadcasts_url("active"));
        assert_eq!(urls[1], broadcasts_url("upcoming"));
        assert!(urls[2].contains("videos?"));
        assert_eq!(http.get_bearers(), vec!["slot-token", "slot-token", "access-one"]);
        assert!(urls.iter().all(|u| !u.contains("playlistItems") && !u.contains("channels?")));
        let added = lines_since(before);
        assert!(added.contains("live-owner reader=2 slot=1\n") && added.contains("live-find-active found=1\n") && added.contains("live-find-upcoming found=0\n"), "{added}");
        assert!(!added.contains("live-find-uploads"));
    }

    #[test]
    fn reader_that_is_the_channel_reads_broadcasts_with_the_reader_token() {
        let _guard = exclusive();
        reset_for_test(); prime_token();
        let id = video_id(1);
        let http = FakeHttp::reads(vec![
            me_is(&channel_id()), ok(broadcast_items(&[])), ok(broadcast_items(&[id.clone()])),
            ok(videos(vec![upcoming_video(&id, "2024-01-01T05:00:00Z")])),
        ], vec![]);
        let owner = FakeOwner::new(vec![None, Some(other_channel())]);
        let answer = read_with(&http, &owner, T0, false);
        assert_eq!(answer.state, "scheduled");
        let urls = http.get_urls();
        assert!(urls[0].contains("channels?"));
        assert_eq!(urls[1], broadcasts_url("active"));
        assert_eq!(urls[2], broadcasts_url("upcoming"));
        assert_eq!(http.get_bearers(), vec!["access-one"; 4]);
        assert_eq!(owner.asked.load(Ordering::SeqCst), 0, "no slot token is asked for");
    }

    #[test]
    fn slot_refusal_falls_back_to_uploads_and_holds_owner_off_for_an_hour() {
        let _guard = exclusive();
        reset_for_test(); prime_token(); seed_reader();
        let id = video_id(1);
        let refused = || reply(403, r#"{"error":{"errors":[{"reason":"liveStreamingNotEnabled"}]}}"#);
        let http = FakeHttp::reads(vec![
            refused(), ok(candidates(&[id.clone()])), ok(videos(vec![])),
            ok(candidates(&[id.clone()])), ok(videos(vec![])),
            ok(broadcast_items(&[])), ok(broadcast_items(&[id.clone()])), ok(videos(vec![])),
        ], vec![]);
        let owner = FakeOwner::matching();
        read_with(&http, &owner, T0, false);
        let urls = http.get_urls();
        assert_eq!(urls.len(), 3);
        assert_eq!(urls[0], broadcasts_url("active"));
        assert!(urls[1].contains("playlistItems?") && urls[1].contains("maxResults=15"));
        // Held off: the next find goes straight to the uploads list and asks for no slot token.
        read_with(&http, &owner, T0 + 301, false);
        assert!(http.get_urls()[3].contains("playlistItems?"));
        assert_eq!(owner.asked.load(Ordering::SeqCst), 1);
        // After the hour the slot is tried again.
        read_with(&http, &owner, T0 + 3_700, false);
        assert_eq!(http.get_urls()[5], broadcasts_url("active"));
        assert_eq!(owner.asked.load(Ordering::SeqCst), 3, "the active and upcoming reads");
        // A slot that needs a new sign in is held off the same way, with no broadcast read at all.
        reset_for_test(); prime_token(); seed_reader();
        let http = FakeHttp::reads(vec![ok(candidates(&[id.clone()])), ok(videos(vec![]))], vec![]);
        let mut owner = FakeOwner::matching();
        owner.token = Err(SIGN_AGAIN);
        read_with(&http, &owner, T0, false);
        assert!(http.get_urls()[0].contains("playlistItems?"));
        assert!(with_live(|v| v.owner_off_until == T0 + 3_600));
    }

    #[test]
    fn a_quota_stop_on_the_broadcast_read_is_not_an_owner_refusal() {
        let _guard = exclusive();
        reset_for_test(); prime_token(); seed_reader();
        let http = FakeHttp::reads(vec![reply(403, r#"{"error":{"errors":[{"reason":"quotaExceeded"}]}}"#)], vec![]);
        let answer = read_with(&http, &FakeOwner::matching(), T0, false);
        assert_eq!(answer.word, Some(QUOTA_ALL));
        assert_eq!(http.get_urls().len(), 1);
        assert!(with_live(|v| v.owner_off_until == 0));
    }

    #[test]
    fn upcoming_read_runs_at_most_every_fifteen_minutes() {
        let _guard = exclusive();
        reset_for_test(); prime_token();
        let id = video_id(1);
        let mut answers = Vec::new();
        for upcoming in [true, false, false, true] {
            answers.push(ok(broadcast_items(&[id.clone()])));
            if upcoming { answers.push(ok(broadcast_items(&[]))); }
            answers.push(ok(videos(vec![])));
        }
        let http = FakeHttp::reads(answers, vec![]);
        let owner = FakeOwner::matching();
        for step in 0..4u64 { read_with(&http, &owner, T0 + step * 300, false); }
        let urls = http.get_urls();
        let kinds: Vec<&str> = urls.iter().map(|u| if *u == broadcasts_url("active") { "a" } else if *u == broadcasts_url("upcoming") { "u" } else { "v" }).collect();
        assert_eq!(kinds, vec!["a", "u", "v", "a", "v", "a", "v", "a", "u", "v"]);
    }

    #[test]
    fn a_slot_token_is_taken_in_one_place_and_only_for_the_broadcast_list() {
        // A Windows checkout has CRLF line ends; match on LF text.
        let source = include_str!("live.rs").replace("\r\n", "\n");
        let code = &source[..source.find("#[cfg(test)]\nmod tests {").unwrap()];
        // The trait and its two impls name the call; one call site takes it; one constructor of a slot source.
        assert_eq!(code.matches("owner.slot_token(").count(), 1);
        assert_eq!(code.matches("Source::Slot(slot, channel.channel_id.clone())").count(), 1);
        assert_eq!(code.matches("super::post_auth::real_access(").count(), 1);
        // The guard that refuses a slot token on any other endpoint is ahead of that call.
        let guard = code.find("matches!(source, Source::Slot(..)) && endpoint != BROADCASTS").unwrap();
        assert!(guard < code.find("owner.slot_token(").unwrap());
        assert_eq!(code.matches("live_get_from(").count(), 3, "the definition, the wrapper and the broadcast read");
        // No other read file asks post_auth for a slot token for reading.
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
        for entry in std::fs::read_dir(&dir).unwrap().chain(std::fs::read_dir(dir.join("wall2_youtube")).unwrap()) {
            let path = entry.unwrap().path();
            if path.extension().and_then(|e| e.to_str()) != Some("rs") { continue }
            let name = path.file_name().unwrap().to_string_lossy().to_string();
            if matches!(name.as_str(), "live.rs" | "post_auth.rs" | "post.rs") { continue }
            let text = std::fs::read_to_string(&path).unwrap();
            assert!(!text.contains("real_access("), "{name} takes a slot token");
        }
        // And a slot source on another endpoint is refused before any request.
        let _guard = exclusive();
        reset_for_test(); prime_token();
        let http = FakeHttp::reads(vec![ok(json!({}))], vec![]);
        let owner = FakeOwner::matching();
        let creds = FakeCreds::new(Some("refresh")); let now = AtomicU64::new(T0);
        let out = run(&http, &creds, &now, |ctx| live_get_from(ctx, &owner, &Source::Slot(0, channel_id()), "videos", &[], ReadKind::Details, GEN.load(Ordering::SeqCst), T0));
        assert_eq!(out.err(), Some(FAILED));
        assert!(http.get_urls().is_empty());
        assert_eq!(owner.asked.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn a_whole_pacific_day_on_the_owner_path_fits_the_status_budget() {
        let _guard = exclusive();
        reset_for_test(); prime_token();
        let midnight = rfc3339("2024-01-02T08:00:00Z").unwrap();
        let id = video_id(1);
        let mut answers = Vec::new();
        for i in 0..1_440u64 {
            if i % 5 == 0 {
                answers.push(ok(broadcast_items(&[id.clone()])));
                if i % 15 == 0 { answers.push(ok(broadcast_items(&[]))); }
            }
            answers.push(ok(videos(vec![])));
        }
        let http = FakeHttp::reads(answers, vec![]);
        let owner = FakeOwner::matching();
        let mut last = None;
        for i in 0..1_440u64 { last = Some(read_with(&http, &owner, midnight + i * 60, false)); }
        // Details 1,440, active 288, upcoming 96: 1,824, plus the reader check (1) when no slot matches.
        assert_eq!(http.get_urls().len(), 1_824);
        assert_eq!(last.unwrap().word, None);
        let used = with_live(|v| v.status_used);
        assert_eq!(used, 1_824);
        assert!(used + 1 + FRESH_DAILY_UNITS <= STATUS_DAILY_UNITS);
    }

    fn kinds_of(http: &FakeHttp) -> Vec<&'static str> {
        http.get_urls().iter().map(|u| if *u == broadcasts_url("active") { "a" } else if *u == broadcasts_url("upcoming") { "u" } else if u.contains("videos?") { "v" } else if u.contains("playlistItems?") { "p" } else { "?" }).collect()
    }

    #[test]
    fn a_failed_upcoming_read_keeps_the_active_broadcast_and_does_not_fall_back() {
        let _guard = exclusive();
        reset_for_test(); prime_token(); seed_reader();
        let id = video_id(1);
        let http = FakeHttp::reads(vec![
            ok(broadcast_items(&[id.clone()])), reply(500, ""),
            ok(videos(vec![live_video(&id, "9", Some("chat-room"))])),
        ], vec![]);
        let answer = read_with(&http, &FakeOwner::matching(), T0, false);
        assert_eq!(answer.state, "live");
        assert_eq!(kinds_of(&http), vec!["a", "u", "v"]);
        assert!(with_live(|v| v.owner_off_until == 0 && v.reader_off_until == 0), "not a refusal: nothing is held off");
        // A refusal on upcoming holds the slot off, yet the active ids of the same find are used.
        reset_for_test(); prime_token(); seed_reader();
        let refused = reply(403, r#"{"error":{"errors":[{"reason":"liveStreamingNotEnabled"}]}}"#);
        let http = FakeHttp::reads(vec![
            ok(broadcast_items(&[id.clone()])), refused,
            ok(videos(vec![live_video(&id, "9", Some("chat-room"))])),
        ], vec![]);
        let answer = read_with(&http, &FakeOwner::matching(), T0, false);
        assert_eq!(answer.state, "live");
        assert_eq!(kinds_of(&http), vec!["a", "u", "v"]);
        assert!(with_live(|v| v.owner_off_until == T0 + 3_600));
    }

    #[test]
    fn a_failed_upcoming_read_also_waits_the_full_fifteen_minutes() {
        let _guard = exclusive();
        reset_for_test(); prime_token(); seed_reader();
        let id = video_id(1);
        let mut answers = Vec::new();
        for step in 0..4u64 {
            answers.push(ok(broadcast_items(&[id.clone()])));
            if step == 0 { answers.push(reply(500, "")); }
            if step == 3 { answers.push(ok(broadcast_items(&[]))); }
            answers.push(ok(videos(vec![])));
        }
        answers.push(ok(broadcast_items(&[id.clone()]))); answers.push(ok(videos(vec![])));
        let http = FakeHttp::reads(answers, vec![]);
        let owner = FakeOwner::matching();
        for step in 0..4u64 { read_with(&http, &owner, T0 + step * 300, false); }
        assert_eq!(kinds_of(&http), vec!["a", "u", "v", "a", "v", "a", "v", "a", "u", "v"]);
        // Check again forces the active read but keeps the same upcoming spacing.
        read_with(&http, &owner, T0 + 1_000, true);
        assert_eq!(&kinds_of(&http)[10..], &["a", "v"]);
    }

    #[test]
    fn check_again_cost_counts_the_reader_check_and_upcoming_when_due() {
        let _guard = exclusive();
        reset_for_test();
        with_live(|v| { v.reader_channel = Some(None); v.upcoming_at = Some(T0); });
        assert_eq!(with_live(|v| v.find_cost(T0 + 20)), 3, "active, uploads fallback, details");
        assert_eq!(with_live(|v| v.find_cost(T0 + 900)), 4, "upcoming due adds one");
        with_live(|v| v.reader_channel = None);
        assert_eq!(with_live(|v| v.find_cost(T0 + 900)), 5, "the reader check adds one");
    }

    #[test]
    fn a_refused_reader_is_held_off_for_an_hour_and_a_day_stays_under_the_cap() {
        let _guard = exclusive();
        reset_for_test(); prime_token();
        let midnight = rfc3339("2024-01-02T08:00:00Z").unwrap();
        with_live(|v| v.reader_channel = Some(Some(channel_id())));
        let id = video_id(1);
        let refused = || reply(403, r#"{"error":{"errors":[{"reason":"liveStreamingNotEnabled"}]}}"#);
        let mut answers = Vec::new();
        for i in 0..1_440u64 {
            if i % 5 == 0 {
                if i % 60 == 0 { answers.push(refused()); }
                // Past the hour the reader is tried again (and refused again); otherwise uploads only.
                answers.push(ok(candidates(&[id.clone()])));
            }
            answers.push(ok(videos(vec![])));
        }
        let http = FakeHttp::reads(answers, vec![]);
        let mut last = None;
        for i in 0..1_440u64 { last = Some(read_with(&http, &NoSlots, midnight + i * 60, false)); }
        let kinds = kinds_of(&http);
        let broadcast_reads = kinds.iter().filter(|k| **k == "a").count();
        assert_eq!(broadcast_reads, 24, "one refused read an hour, not one every find");
        assert_eq!(last.unwrap().word, None);
        let used = with_live(|v| v.status_used);
        assert!(used < STATUS_DAILY_UNITS, "{used}");
        assert_eq!(used as usize, http.get_urls().len());
    }

    #[test]
    fn more_than_five_upcoming_keeps_the_soonest_even_when_it_is_sixth_on_the_page() {
        let _guard = exclusive();
        reset_for_test(); prime_token(); seed_reader();
        let ids: Vec<String> = (1..=7).map(video_id).collect();
        // Page order is not time order: the sixth is the soonest.
        let times = ["2024-01-01T09:00:00Z", "2024-01-01T08:00:00Z", "2024-01-01T07:00:00Z", "2024-01-01T06:00:00Z", "2024-01-01T05:30:00Z", "2024-01-01T02:00:00Z", "2024-01-01T10:00:00Z"];
        let items: Vec<Value> = ids.iter().zip(times).map(|(id, t)| upcoming_video(id, t)).collect();
        let http = FakeHttp::reads(vec![
            ok(broadcast_items(&[])), ok(broadcast_items(&ids)), ok(videos(items)),
        ], vec![]);
        let answer = read_with(&http, &FakeOwner::matching(), T0, false);
        assert_eq!(answer.state, "scheduled");
        assert_eq!(answer.scheduled_at, Some(rfc3339("2024-01-01T02:00:00Z").unwrap() * 1000));
        assert!(http.get_urls()[0].contains("maxResults=50") && http.get_urls()[1].contains("maxResults=50"));
        let kept = with_live(|v| v.kept.clone());
        assert_eq!(kept.len(), 7);
        assert_eq!(kept[0], ids[5], "the soonest is first");
        assert_eq!(kept[6], ids[6], "the latest is last");
        // Only MAX_DETAIL_IDS stay, soonest first.
        let many: Vec<String> = (0..60u64).map(|n| format!("vid{:08}", n)).collect();
        let items: Vec<Value> = many.iter().enumerate().map(|(n, id)| upcoming_video(id, &format!("2024-01-02T{:02}:{:02}:00Z", n / 60 + 1, n % 60))).collect();
        reset_for_test(); prime_token(); seed_reader();
        let http = FakeHttp::reads(vec![ok(broadcast_items(&[])), ok(broadcast_items(&many)), ok(videos(items))], vec![]);
        read_with(&http, &FakeOwner::matching(), T0, false);
        let asked = http.get_urls()[2].clone();
        assert_eq!(asked.matches("vid0000").count(), MAX_DETAIL_IDS, "details asks for at most the limit");
        assert_eq!(with_live(|v| v.kept.len()), MAX_DETAIL_IDS);
    }

    #[test]
    fn a_401_on_a_slot_token_forces_one_refresh_through_the_same_source_and_retries_once() {
        let _guard = exclusive();
        reset_for_test(); prime_token(); seed_reader();
        let id = video_id(1);
        let http = FakeHttp::reads(vec![
            reply(401, ""), ok(broadcast_items(&[id.clone()])), ok(broadcast_items(&[])),
            ok(videos(vec![live_video(&id, "9", Some("chat-room"))])),
        ], vec![]);
        let owner = FakeOwner::matching();
        let answer = read_with(&http, &owner, T0, false);
        assert_eq!(answer.state, "live");
        assert_eq!(*lock(&owner.forced), vec![false, true, false], "the retry asks the same source with force");
        assert_eq!(kinds_of(&http), vec!["a", "a", "u", "v"]);
        assert_eq!(http.get_bearers(), vec!["slot-token", "slot-token", "slot-token", "access-one"]);
        // A second 401 is not retried again.
        reset_for_test(); prime_token(); seed_reader();
        let http = FakeHttp::reads(vec![reply(401, ""), reply(401, "")], vec![]);
        let owner = FakeOwner::matching();
        read_with(&http, &owner, T0, false);
        assert_eq!(&kinds_of(&http)[..2], &["a", "a"]);
        assert_eq!(*lock(&owner.forced), vec![false, true], "no third token ask for the active read");
    }
}
