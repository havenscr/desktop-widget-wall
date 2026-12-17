//! Channel rows on the Watch list: each saved channel's latest uploads, read from YouTube's public
//! upload feed for that channel (no sign-in, no quota), and the one signed-in call that turns a
//! pasted `@handle` into a channel id. The channel page in the Watch card adds two signed-in reads, a channel's
//! name and counts and its public playlists, under one cap of 12 reads an hour.
//!
//! The feed is XML from outside, so it is parsed strictly and bounded: a fixed address built from a
//! validated id, no redirects, a body cap, no DOCTYPE or unknown entity, a depth cap, an entry cap.
//! Everything before the `commands` marker is plain Rust over the `Http` trait, so every path runs
//! with fakes. Nothing here logs an id, handle, title or address: only the fixed words.

use super::{clean_text, days_from_civil, id_chars, lock, Ctx, Http, BUSY, FAILED, INVALID, NOT_FOUND, SIGN_AGAIN};
use crate::wall2_youtube_log::{write, Event, Reason};
use quick_xml::events::Event as Xml;
use quick_xml::Reader;
use serde::Serialize;
use serde_json::Value;
use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// The only address a feed is read from; the validated channel id is appended and nothing else.
const FEED_URL: &str = "https://www.youtube.com/feeds/videos.xml?channel_id=";
/// A body this long or longer is refused (the real read also stops at this many bytes).
const FEED_CAP: u64 = 256 * 1024;
const FEED_TIMEOUT: Duration = Duration::from_secs(6);
/// A whole refresh stops after this long and returns what it has; the rest come next round.
const CALL_BUDGET: Duration = Duration::from_secs(20);
const MAX_IDS: usize = 50;
const MAX_DEPTH: usize = 8;
const READ_ENTRIES: usize = 20;
const KEEP_ENTRIES: usize = 15;
const TITLE_MAX: usize = 200;
const NAME_MAX: usize = 100;
/// Text of one element is read up to this many bytes, then the rest is ignored.
const TEXT_MAX: usize = 2_000;
const CACHE_TTL: u64 = 30 * 60;
const CACHE_MAX: usize = 50;
/// 2005-01-01 (YouTube's first year) and one day ahead of now bound an upload time.
const FIRST_YEAR: u64 = 1_104_537_600;
const AHEAD: u64 = 86_400;
const RESOLVES_PER_HOUR: usize = 20;
const PIC_MAX: usize = 300;
const PIC_HOSTS: [&str; 2] = ["yt3.ggpht.com", "yt3.googleusercontent.com"];
/// Channel page reads (`channels.list` and `playlists.list`, 1 unit each) allowed in any hour, shared by both:
/// at most 288 units a day. An answer from memory is not counted.
const PAGE_READS_PER_HOUR: usize = 12;
/// A channel's playlists are kept an hour.
const LISTS_TTL: u64 = 3600;
/// The playlists read for a channel page (one page; the tab says how many YouTube has in all).
const LISTS_SIZE: &str = "50";

pub(crate) fn valid_channel_id(s: &str) -> bool { s.len() == 24 && s.starts_with("UC") && id_chars(s, 24..=24) }
/// A handle as the page sends it, without the `@`.
fn valid_handle(s: &str) -> bool {
    (3..=30).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

#[derive(Debug, Serialize, Clone, PartialEq)]
pub struct Upload { id: String, title: String, at: u64 }

/// One channel as the page sees it. `stale` is true when the last read failed and an older copy is shown.
/// `pending` is true when the call ran out of time before this channel was read: the page shows
/// "Checking for uploads" (never "No uploads found") and asks again soon.
#[derive(Debug, Serialize, Clone, PartialEq)]
pub struct ChannelFeed { id: String, name: String, stale: bool, pending: bool, uploads: Vec<Upload> }

struct Cached { fetched: u64, name: String, uploads: Vec<Upload> }
static CACHE: Mutex<Vec<(String, Cached)>> = Mutex::new(Vec::new());
static REFRESHING: AtomicBool = AtomicBool::new(false);
static RESOLVES: Mutex<VecDeque<u64>> = Mutex::new(VecDeque::new());
static PAGE_READS: Mutex<VecDeque<u64>> = Mutex::new(VecDeque::new());

struct Refreshing;
impl Drop for Refreshing { fn drop(&mut self) { REFRESHING.store(false, Ordering::SeqCst); } }

// ---- parsing --------------------------------------------------------------------------------

/// An RFC 3339 time as seconds since 1970, or `None`. Only the shapes YouTube sends are read.
fn rfc3339(text: &str) -> Option<u64> {
    let b = text.trim().as_bytes();
    if b.len() < 20 || !b.is_ascii() { return None }
    let num = |from: usize, to: usize| -> Option<i64> {
        let part = &b[from..to];
        if !part.iter().all(u8::is_ascii_digit) { return None }
        std::str::from_utf8(part).ok()?.parse().ok()
    };
    if b[4] != b'-' || b[7] != b'-' || !matches!(b[10], b'T' | b't') || b[13] != b':' || b[16] != b':' { return None }
    let (y, mo, d, h, mi, s) = (num(0, 4)?, num(5, 7)?, num(8, 10)?, num(11, 13)?, num(14, 16)?, num(17, 19)?);
    let leap = y % 4 == 0 && (y % 100 != 0 || y % 400 == 0);
    let last = match mo { 2 => if leap { 29 } else { 28 }, 4 | 6 | 9 | 11 => 30, _ => 31 };
    if !(1..=12).contains(&mo) || !(1..=last).contains(&d) || h > 23 || mi > 59 || s > 60 { return None }
    let mut i = 19;
    if b[i] == b'.' {
        i += 1;
        let from = i;
        while i < b.len() && b[i].is_ascii_digit() { i += 1 }
        if i == from { return None }
    }
    let offset = match b.get(i)? {
        b'Z' | b'z' if i + 1 == b.len() => 0,
        sign @ (b'+' | b'-') if i + 6 == b.len() && b[i + 3] == b':' => {
            let (oh, om) = (num(i + 1, i + 3)?, num(i + 4, i + 6)?);
            if oh > 23 || om > 59 { return None }
            let v = oh * 3600 + om * 60;
            if *sign == b'+' { v } else { -v }
        }
        _ => return None,
    };
    let secs = days_from_civil(y, mo, d) * 86_400 + h * 3600 + mi * 60 + s.min(59) - offset;
    u64::try_from(secs).ok()
}

/// One title or name: unsafe characters out, white space on one line, capped.
fn tidy(text: &str, max: usize) -> Option<String> {
    let flat = text.split_whitespace().collect::<Vec<_>>().join(" ");
    clean_text(Some(&Value::String(flat)), max)
}

struct Parsed { channel_id: String, name: String, uploads: Vec<Upload> }

#[derive(Default)]
struct Entry { video: String, title: String, published: String }

/// Reads the feed. `Err` means the whole feed is refused: not UTF-8 or not a `feed`, a DOCTYPE, an
/// entity beyond the five and character references, nesting over `MAX_DEPTH`, or an XML error.
fn parse_feed(body: &[u8], now: u64) -> Result<Parsed, ()> {
    if body.len() as u64 >= FEED_CAP { return Err(()) }
    let text = std::str::from_utf8(body).map_err(|_| ())?;
    let mut reader = Reader::from_str(text);
    let mut path: Vec<Vec<u8>> = Vec::new();
    let mut buf = String::new();
    let mut channel_id = String::new();
    let mut name = String::new();
    let mut entry = Entry::default();
    let mut read_entries = 0usize;
    let mut uploads: Vec<Upload> = Vec::new();
    let mut closed = false;
    loop {
        match reader.read_event().map_err(|_| ())? {
            Xml::DocType(_) => return Err(()),
            Xml::Start(e) => {
                if path.len() >= MAX_DEPTH { return Err(()) }
                let tag = e.name().as_ref().to_vec();
                if path.is_empty() && tag != b"feed" { return Err(()) }
                if path.len() == 1 && tag == b"entry" { entry = Entry::default(); }
                path.push(tag);
                buf.clear();
            }
            Xml::Empty(_) => {
                if path.is_empty() || path.len() >= MAX_DEPTH { return Err(()) }
            }
            Xml::Text(t) => {
                let piece = t.decode().map_err(|_| ())?;
                if buf.len() < TEXT_MAX { buf.push_str(&piece); }
            }
            Xml::CData(c) => {
                let piece = c.decode().map_err(|_| ())?;
                if buf.len() < TEXT_MAX { buf.push_str(&piece); }
            }
            Xml::GeneralRef(r) => {
                let piece = if r.is_char_ref() {
                    r.resolve_char_ref().map_err(|_| ())?.ok_or(())?
                } else {
                    match &*r.decode().map_err(|_| ())? { "amp" => '&', "lt" => '<', "gt" => '>', "quot" => '"', "apos" => '\'', _ => return Err(()) }
                };
                if buf.len() < TEXT_MAX { buf.push(piece); }
            }
            Xml::End(_) => {
                let tag = path.pop().ok_or(())?;
                let tag = tag.as_slice();
                match (path.len(), tag) {
                    (1, b"yt:channelId") => channel_id = buf.trim().to_string(),
                    (1, b"title") => name = tidy(&buf, NAME_MAX).unwrap_or_default(),
                    (2, b"yt:videoId") if path[1] == b"entry" => entry.video = buf.trim().to_string(),
                    (2, b"title") if path[1] == b"entry" => entry.title = std::mem::take(&mut buf),
                    (2, b"published") if path[1] == b"entry" => entry.published = buf.trim().to_string(),
                    (1, b"entry") => {
                        read_entries += 1;
                        let at = rfc3339(&entry.published).filter(|at| (FIRST_YEAR..=now + AHEAD).contains(at));
                        if let (true, Some(at)) = (super::valid_video_id(&entry.video), at) {
                            if uploads.len() < KEEP_ENTRIES {
                                uploads.push(Upload { id: entry.video.clone(), title: tidy(&entry.title, TITLE_MAX).unwrap_or_else(|| "Untitled".to_string()), at });
                            }
                        }
                        entry = Entry::default();
                    }
                    _ => {}
                }
                buf.clear();
                if path.is_empty() { closed = true; break }
                if read_entries >= READ_ENTRIES { closed = true; break }
            }
            Xml::Eof => break,
            Xml::Decl(_) | Xml::PI(_) | Xml::Comment(_) => {}
        }
    }
    if !closed { return Err(()) }
    uploads.sort_by(|a, b| b.at.cmp(&a.at));
    Ok(Parsed { channel_id, name, uploads })
}

// ---- reading the feeds ----------------------------------------------------------------------

fn fetch_one(http: &dyn Http, id: &str, now: u64, timeout: Duration) -> Result<Parsed, Reason> {
    let url = format!("{FEED_URL}{id}");
    let started = Instant::now();
    let outcome = (|| {
        let reply = http.get_public(&url, FEED_CAP, timeout.min(FEED_TIMEOUT)).map_err(|()| (Reason::Down, 0))?;
        // Only a plain 200 is a feed: a redirect is as good as down.
        if reply.status != 200 { return Err((Reason::Down, reply.status)) }
        let parsed = parse_feed(&reply.body, now).map_err(|()| (Reason::Invalid, 200))?;
        // YouTube writes the feed's own channel id without the "UC" it starts with (the entries carry it whole): both are this channel.
        if parsed.channel_id != id && id.strip_prefix("UC") != Some(parsed.channel_id.as_str()) { return Err((Reason::Mismatch, 200)) }
        Ok(parsed)
    })();
    match outcome {
        Ok(p) => { write(Event::FeedOk, Reason::None, 200, started.elapsed().as_millis()); Ok(p) }
        Err((reason, status)) => { write(Event::FeedFailed, reason, status, started.elapsed().as_millis()); Err(reason) }
    }
}

fn cached_feed(id: &str, stale: bool) -> Option<ChannelFeed> {
    lock(&CACHE).iter().find(|(k, _)| k == id).map(|(k, c)| ChannelFeed { id: k.clone(), name: c.name.clone(), stale, pending: false, uploads: c.uploads.clone() })
}

fn remember(id: &str, parsed: Parsed, now: u64) {
    let mut cache = lock(&CACHE);
    cache.retain(|(k, _)| k != id);
    while cache.len() >= CACHE_MAX {
        let oldest = cache.iter().enumerate().min_by_key(|(_, (_, c))| c.fetched).map(|(i, _)| i).unwrap_or(0);
        cache.remove(oldest);
    }
    cache.push((id.to_string(), Cached { fetched: now, name: parsed.name, uploads: parsed.uploads }));
}

/// The feeds of 1 to 50 channels. A cached one under 30 minutes old is served as it is; otherwise it is
/// read, and a failed read serves the last good copy marked stale (or nothing, when there is none).
/// One refresh runs at a time. Channels to read go never-read first, then the longest since a good
/// read, so a slow feed cannot starve the tail; each read gets at most the time left of `budget`, so the
/// whole call holds it. A channel the budget did not reach comes back `pending` (its older copy, if any).
fn feeds_with(http: &dyn Http, ids: &[String], now: u64, budget: Duration) -> Result<Vec<ChannelFeed>, &'static str> {
    if ids.is_empty() || ids.len() > MAX_IDS || !ids.iter().all(|i| valid_channel_id(i)) { return Err(INVALID) }
    if REFRESHING.swap(true, Ordering::SeqCst) { write(Event::FeedFailed, Reason::Busy, 0, 0); return Err(BUSY) }
    let _running = Refreshing;
    let started = Instant::now();
    let mut unique: Vec<&str> = Vec::new();
    for id in ids { if !unique.contains(&id.as_str()) { unique.push(id) } }
    let fetched_at = |id: &str| lock(&CACHE).iter().find(|(k, _)| k == id).map(|(_, c)| c.fetched);
    let is_fresh = |id: &str| lock(&CACHE).iter().any(|(k, c)| k == id && now < c.fetched + CACHE_TTL && c.fetched <= now + AHEAD);
    // Never-read first (None sorts before Some), then the oldest good read; ties keep the page's order.
    let mut order: Vec<&str> = unique.iter().copied().filter(|id| !is_fresh(id)).collect();
    order.sort_by_key(|id| fetched_at(id));
    let mut done: Vec<(&str, Option<ChannelFeed>)> = Vec::new();
    for id in order {
        let left = budget.saturating_sub(started.elapsed());
        if left.is_zero() {
            let held = cached_feed(id, true).unwrap_or_else(|| ChannelFeed { id: id.to_string(), name: String::new(), stale: false, pending: true, uploads: Vec::new() });
            done.push((id, Some(ChannelFeed { pending: true, ..held })));
            continue;
        }
        match fetch_one(http, id, now, left) {
            Ok(parsed) => { remember(id, parsed, now); done.push((id, cached_feed(id, false))); }
            Err(_) => done.push((id, cached_feed(id, true))),
        }
    }
    // Answered in the page's order.
    let mut out = Vec::new();
    for id in unique {
        if let Some((_, feed)) = done.iter().find(|(k, _)| *k == id) { out.extend(feed.clone()) } else { out.extend(cached_feed(id, false)) }
    }
    Ok(out)
}

// ---- resolving a handle ---------------------------------------------------------------------

#[derive(Debug, Serialize, Clone, PartialEq)]
pub struct Resolved { id: String, title: String, pic: Option<String> }

/// A picture address kept only when it is https on exactly one of Google's two picture hosts.
pub(crate) fn good_pic(url: &str) -> Option<String> {
    if url.len() > PIC_MAX { return None }
    let rest = url.strip_prefix("https://")?;
    let (host, path) = rest.split_once('/')?;
    let plain = |c: char| c.is_ascii_graphic() && !matches!(c, '\\' | '"' | '\'' | '<' | '>' | '`');
    (PIC_HOSTS.contains(&host) && !path.is_empty() && url.chars().all(plain)).then(|| url.to_string())
}

fn resolve_with(ctx: &Ctx, handle: &str) -> Result<Resolved, &'static str> {
    let started = Instant::now();
    let result = resolve_inner(ctx, handle);
    match &result {
        Ok(_) => write(Event::ResolveOk, Reason::None, 200, started.elapsed().as_millis()),
        Err(word) => write(Event::ResolveFailed, super::reason_of(word), 0, started.elapsed().as_millis()),
    }
    result
}

fn resolve_inner(ctx: &Ctx, handle: &str) -> Result<Resolved, &'static str> {
    let handle = handle.strip_prefix('@').unwrap_or(handle);
    if !valid_handle(handle) { return Err(INVALID) }
    if ctx.creds.load().ok().flatten().is_none() { return Err(SIGN_AGAIN) }
    {
        let now = (ctx.now)();
        let mut times = lock(&RESOLVES);
        while times.front().is_some_and(|t| *t + 3600 <= now) { times.pop_front(); }
        if times.len() >= RESOLVES_PER_HOUR { return Err(super::QUOTA) }
        times.push_back(now);
    }
    let at_handle = format!("@{handle}");
    let params = [("part", "snippet"), ("fields", "items(id,snippet(title,thumbnails/default/url))"), ("forHandle", at_handle.as_str())];
    let answer = super::api_get(ctx, "channels", &params, false)?;
    let item = answer.get("items").and_then(Value::as_array).and_then(|v| v.first()).ok_or(NOT_FOUND)?;
    let id = item.get("id").and_then(Value::as_str).filter(|v| valid_channel_id(v)).ok_or(FAILED)?;
    let title = clean_text(item.pointer("/snippet/title"), NAME_MAX).ok_or(FAILED)?;
    let pic = item.pointer("/snippet/thumbnails/default/url").and_then(Value::as_str).and_then(good_pic);
    Ok(Resolved { id: id.to_string(), title, pic })
}

// ---- the channel page -----------------------------------------------------------------------

/// A channel's public playlists for its page: up to 50 that play (13 to 64 character ids, at least one video),
/// in YouTube's order, and how many YouTube says the channel has.
#[derive(Debug, Serialize, Clone, PartialEq)]
pub struct ChannelLists { items: Vec<super::YtPlaylist>, total: u64 }

/// Takes one of the hour's channel page reads, or answers busy when the 12 are used.
fn take_page_read(now: u64) -> Result<(), &'static str> {
    let mut times = lock(&PAGE_READS);
    while times.front().is_some_and(|t| *t + 3600 <= now) { times.pop_front(); }
    if times.len() >= PAGE_READS_PER_HOUR { return Err(BUSY) }
    times.push_back(now);
    Ok(())
}

/// The checks before any channel page read: a channel id, then a stored sign-in.
fn page_checks(ctx: &Ctx, id: &str) -> Result<(), &'static str> {
    if !valid_channel_id(id) { return Err(INVALID) }
    if ctx.creds.load().ok().flatten().is_none() { return Err(SIGN_AGAIN) }
    Ok(())
}

/// A channel's name, picture and counts: from the shared memory (a channel the search found costs nothing), else one
/// `channels.list` read under the hourly cap.
fn channel_info_with(ctx: &Ctx, id: &str) -> Result<super::YtChannel, &'static str> {
    page_checks(ctx, id)?;
    let now = (ctx.now)();
    if let Some(c) = super::with_lib(|l| l.channel_info.get(id, now, super::CHANNEL_TTL)) { return Ok(c) }
    take_page_read(now)?;
    super::channel_info_read(ctx, super::lib_gen(), id, now)?.ok_or(NOT_FOUND)
}

/// The playlists of a `playlists.list channelId=` answer that can be played and opened, checked and cleaned.
fn channel_list_rows(answer: &Value) -> ChannelLists {
    let mut items: Vec<super::YtPlaylist> = super::playlist_rows(answer).into_iter().filter(|p| super::valid_found_list(&p.id) && p.count > 0 && p.count < 1_000_000).collect();
    let mut seen = Vec::new();
    items.retain(|p| if seen.contains(&p.id) { false } else { seen.push(p.id.clone()); true });
    let said = answer.pointer("/pageInfo/totalResults").and_then(Value::as_u64).unwrap_or(0).min(100_000);
    ChannelLists { total: said.max(items.len() as u64), items }
}

/// A channel's public playlists: from memory for an hour, else one `playlists.list` read under the hourly cap.
fn channel_lists_with(ctx: &Ctx, id: &str) -> Result<ChannelLists, &'static str> {
    page_checks(ctx, id)?;
    let now = (ctx.now)();
    if let Some(found) = super::with_lib(|l| l.channel_lists.get(id, now, LISTS_TTL)) { return Ok(found) }
    take_page_read(now)?;
    let gen = super::lib_gen();
    let answer = super::api_get(ctx, super::EP_PLAYLISTS, &[("part", "snippet,contentDetails"), ("channelId", id), ("maxResults", LISTS_SIZE),
        ("fields", "items(id,snippet(title,thumbnails(default/url,medium/url,high/url)),contentDetails/itemCount),pageInfo/totalResults")], false)?;
    let found = channel_list_rows(&answer);
    super::put_lib(gen, |l| l.channel_lists.put(id.to_string(), now, found.clone()));
    Ok(found)
}

// ---- commands -------------------------------------------------------------------------------

#[tauri::command]
pub async fn wall2_youtube_channel_feeds(window: tauri::WebviewWindow, ids: Vec<String>) -> Result<Vec<ChannelFeed>, String> {
    super::require(&window)?;
    tauri::async_runtime::spawn_blocking(move || feeds_with(&super::RealHttp, &ids, super::unix_now(), CALL_BUDGET).map_err(str::to_string)).await.map_err(|_| FAILED.to_string())?
}

#[tauri::command]
pub async fn wall2_youtube_channel_resolve(window: tauri::WebviewWindow, handle: String) -> Result<Resolved, String> {
    super::require(&window)?;
    use tauri::Manager;
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || super::read_with_app(&app, |ctx| resolve_with(ctx, &handle))).await.map_err(|_| FAILED.to_string())?
}

#[tauri::command]
pub async fn wall2_youtube_channel_info(window: tauri::WebviewWindow, id: String) -> Result<super::YtChannel, String> {
    super::require(&window)?;
    use tauri::Manager;
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || super::read_with_app(&app, |ctx| channel_info_with(ctx, &id))).await.map_err(|_| FAILED.to_string())?
}

#[tauri::command]
pub async fn wall2_youtube_channel_playlists(window: tauri::WebviewWindow, id: String) -> Result<ChannelLists, String> {
    super::require(&window)?;
    use tauri::Manager;
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || super::read_with_app(&app, |ctx| channel_lists_with(ctx, &id))).await.map_err(|_| FAILED.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::wall2_youtube::tests::{client, exclusive, reply, FakeCreds, FakeHttp};
    use crate::wall2_youtube::{lock as lk, Token, TOKEN};
    use serde_json::json;
    use std::sync::MutexGuard;

    const T0: u64 = 1_800_000_000;
    const CH_A: &str = "UCaaaaaaaaaaaaaaaaaaaaaa";
    const CH_B: &str = "UCbbbbbbbbbbbbbbbbbbbbbb";
    const NOW_STAMP: &str = "2027-01-15T08:00:00+00:00";

    static CH_LOCK: Mutex<()> = Mutex::new(());
    /// One test at a time (the cache, the busy flag and the resolve count are shared), from a clean slate.
    fn solo() -> MutexGuard<'static, ()> {
        let g = CH_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        lock(&CACHE).clear();
        lock(&RESOLVES).clear();
        REFRESHING.store(false, Ordering::SeqCst);
        g
    }

    fn entry(video: &str, title: &str, published: &str) -> String {
        format!("<entry><id>yt:video:{video}</id><yt:videoId>{video}</yt:videoId><title>{title}</title><link rel=\"alternate\" href=\"https://example.invalid/w\"/><author><name>N</name></author><published>{published}</published><updated>{published}</updated><media:group><media:title>{title}</media:title><media:community><media:starRating count=\"1\"/></media:community></media:group></entry>")
    }
    /// The shape YouTube sends: the feed's own id and channel id come without the "UC" every channel id starts with.
    fn feed_of(channel: &str, name: &str, entries: &[String]) -> String {
        let channel = channel.strip_prefix("UC").unwrap_or(channel);
        format!("<?xml version=\"1.0\" encoding=\"UTF-8\"?><feed xmlns:yt=\"http://www.youtube.com/xml/schemas/2015\" xmlns:media=\"http://search.yahoo.com/mrss/\" xmlns=\"http://www.w3.org/2005/Atom\"><link rel=\"self\" href=\"x\"/><id>yt:channel:{channel}</id><yt:channelId>{channel}</yt:channelId><title>{name}</title><author><name>{name}</name></author><published>2015-01-01T00:00:00+00:00</published>{}</feed>", entries.concat())
    }
    fn good(channel: &str) -> String {
        feed_of(channel, "Mira Vale", &[entry("AAAAAAAAAAA", "Older one", "2026-12-01T10:00:00+00:00"), entry("BBBBBBBBBBB", "Newest one", NOW_STAMP)])
    }
    fn ids(list: &[&str]) -> Vec<String> { list.iter().map(|s| s.to_string()).collect() }
    fn run(http: &FakeHttp, list: &[&str], now: u64) -> Result<Vec<ChannelFeed>, &'static str> { feeds_with(http, &ids(list), now, Duration::from_secs(20)) }
    fn parse(text: &str) -> Result<Parsed, ()> { parse_feed(text.as_bytes(), T0) }
    fn lines(prefix: &str) -> Vec<String> { crate::wall2_youtube_log::test_lines().into_iter().filter(|l| l.starts_with(prefix)).collect() }

    #[test]
    fn a_good_feed_gives_name_and_uploads_newest_first() {
        let _s = solo();
        let http = FakeHttp::public(vec![reply(200, &good(CH_A))]);
        let out = run(&http, &[CH_A], T0).unwrap();
        assert_eq!(out.len(), 1);
        assert_eq!((out[0].id.as_str(), out[0].name.as_str(), out[0].stale), (CH_A, "Mira Vale", false));
        let titles: Vec<_> = out[0].uploads.iter().map(|u| u.title.as_str()).collect();
        assert_eq!(titles, ["Newest one", "Older one"]);
        assert_eq!(out[0].uploads[0].at, 1_800_000_000);
        assert_eq!(http.public_urls(), [format!("{FEED_URL}{CH_A}")]);
        assert!(http.public_urls()[0].starts_with("https://www.youtube.com/feeds/videos.xml?channel_id=UC"));
    }

    #[test]
    fn a_doctype_or_an_unknown_entity_refuses_the_feed() {
        let bomb = "<?xml version=\"1.0\"?><!DOCTYPE feed [<!ENTITY a \"aaaaaaaaaa\"><!ENTITY b \"&a;&a;&a;&a;&a;&a;&a;&a;\">]><feed><yt:channelId>UCaaaaaaaaaaaaaaaaaaaaaa</yt:channelId><title>&b;&b;&b;</title></feed>";
        assert!(parse(bomb).is_err());
        let external = format!("<!DOCTYPE feed SYSTEM \"https://example.invalid/x.dtd\">{}", good(CH_A));
        assert!(parse(&external).is_err());
        let unknown = good(CH_A).replace("Newest one", "Newest &custom; one");
        assert!(parse(&unknown).is_err());
        // The five entities and character references are fine.
        let fine = good(CH_A).replace("Newest one", "Tom &amp; Jerry &lt;3 &#233;&#x41;");
        assert_eq!(parse(&fine).unwrap().uploads[0].title, "Tom & Jerry <3 \u{e9}A");
    }

    #[test]
    fn a_body_at_or_over_the_cap_is_refused() {
        let _s = solo();
        let mut big = good(CH_A);
        big.push_str(&" ".repeat(300 * 1024));
        assert!(parse(&big).is_err());
        let at_cap = format!("{}{}", good(CH_A), " ".repeat(FEED_CAP as usize - good(CH_A).len()));
        assert_eq!(at_cap.len() as u64, FEED_CAP);
        assert!(parse(&at_cap).is_err());
        let under = format!("{}{}", good(CH_A), " ".repeat(FEED_CAP as usize - good(CH_A).len() - 1));
        assert!(parse(&under).is_ok());
        let http = FakeHttp::public(vec![reply(200, &big)]);
        assert_eq!(run(&http, &[CH_A], T0).unwrap(), vec![]);
        assert!(lines("feed-failed invalid").len() >= 1);
    }

    #[test]
    fn a_redirect_is_down_and_a_network_failure_is_down() {
        let _s = solo();
        for answer in [reply(302, ""), reply(301, &good(CH_A)), reply(404, ""), reply(500, "x"), Err(())] {
            let http = FakeHttp::public(vec![answer]);
            assert_eq!(run(&http, &[CH_A], T0).unwrap(), vec![], "nothing cached, nothing served");
        }
        assert!(lines("feed-failed down").len() >= 5);
    }

    #[test]
    fn a_feed_for_another_channel_is_refused() {
        let _s = solo();
        let http = FakeHttp::public(vec![reply(200, &good(CH_B))]);
        assert_eq!(run(&http, &[CH_A], T0).unwrap(), vec![]);
        assert!(!lines("feed-failed mismatch").is_empty());
        // A feed with no channel id at all is no match either.
        let bare = &CH_A[2..];
        let none = good(CH_A).replace(&format!("<yt:channelId>{bare}</yt:channelId>"), "");
        assert_ne!(none, good(CH_A));
        let http = FakeHttp::public(vec![reply(200, &none)]);
        assert_eq!(run(&http, &[CH_A], T0).unwrap(), vec![]);
        // Only a missing "UC" is forgiven: part of the id is no match.
        let part = good(CH_A).replace(&format!("<yt:channelId>{bare}<"), &format!("<yt:channelId>{}<", &bare[1..]));
        let http = FakeHttp::public(vec![reply(200, &part)]);
        assert_eq!(run(&http, &[CH_A], T0).unwrap(), vec![]);
    }

    #[test]
    fn a_feed_names_its_channel_with_or_without_uc() {
        let _s = solo();
        let bare = good(CH_A);
        assert!(bare.contains(&format!("<yt:channelId>{}</yt:channelId>", &CH_A[2..])));
        let http = FakeHttp::public(vec![reply(200, &bare)]);
        assert_eq!(run(&http, &[CH_A], T0).unwrap()[0].uploads.len(), 2);
        lock(&CACHE).clear();
        let whole = bare.replace(&format!("<yt:channelId>{}<", &CH_A[2..]), &format!("<yt:channelId>{CH_A}<"));
        let http = FakeHttp::public(vec![reply(200, &whole)]);
        assert_eq!(run(&http, &[CH_A], T0).unwrap()[0].uploads.len(), 2);
    }

    #[test]
    fn two_hundred_entries_read_twenty_and_keep_fifteen() {
        let entries: Vec<String> = (0..200).map(|i| entry(&format!("V{i:010}"), &format!("Title {i}"), "2026-12-01T10:00:00Z")).collect();
        let parsed = parse(&feed_of(CH_A, "N", &entries)).unwrap();
        assert_eq!(parsed.uploads.len(), KEEP_ENTRIES);
        assert_eq!(parsed.uploads[0].title, "Title 0");
        // Entries past the twentieth are never read, so a bad entry there changes nothing.
        let mut tail: Vec<String> = (0..20).map(|i| entry(&format!("V{i:010}"), "t", "2026-12-01T10:00:00Z")).collect();
        tail.push("<entry><broken".to_string());
        assert_eq!(parse(&feed_of(CH_A, "N", &tail)).unwrap().uploads.len(), KEEP_ENTRIES);
    }

    #[test]
    fn bad_video_ids_and_dates_drop_only_that_entry() {
        let entries = vec![
            entry("short", "Bad id", "2026-12-01T10:00:00Z"),
            entry("has space!!", "Bad id two", "2026-12-01T10:00:00Z"),
            entry("CCCCCCCCCCC", "Future", "2027-02-01T10:00:00Z"),
            entry("DDDDDDDDDDD", "Nineteen ninety nine", "1999-05-01T10:00:00Z"),
            entry("EEEEEEEEEEE", "Not a date", "yesterday"),
            entry("FFFFFFFFFFF", "Good", "2026-12-02T10:00:00.123+02:00"),
        ];
        let parsed = parse(&feed_of(CH_A, "N", &entries)).unwrap();
        assert_eq!(parsed.uploads.len(), 1);
        assert_eq!(parsed.uploads[0].title, "Good");
        assert_eq!(parsed.uploads[0].at, 1_796_198_400);
    }

    #[test]
    fn rfc3339_has_exact_edges() {
        assert_eq!(rfc3339("2023-03-14T10:20:30Z"), Some(1_678_789_230));
        assert_eq!(rfc3339("2023-03-14T12:20:30+02:00"), Some(1_678_789_230));
        assert_eq!(rfc3339("2023-03-14T08:50:30-01:30"), Some(1_678_789_230));
        assert_eq!(rfc3339("2023-03-14T10:20:30.999Z"), Some(1_678_789_230));
        for bad in ["", "2023-03-14", "2023-13-14T10:20:30Z", "2023-02-30T10:20:30Z", "2023-03-14T24:20:30Z", "2023-03-14T10:20:30", "2023-03-14T10:20:30+0200", "2023-03-14T10:20:30.Z", "2023-03-14 10:20:30Z", "20x3-03-14T10:20:30Z"] {
            assert_eq!(rfc3339(bad), None, "{bad}");
        }
    }

    #[test]
    fn titles_lose_bidi_and_control_characters_and_are_cut() {
        let nasty = format!("Hi\u{202e}there\u{200b}\u{0007} {}", "x".repeat(300));
        let parsed = parse(&feed_of(CH_A, &format!("Na\u{202d}me{}", "y".repeat(200)), &[entry("AAAAAAAAAAA", &nasty, NOW_STAMP)])).unwrap();
        let title = &parsed.uploads[0].title;
        assert!(title.starts_with("Hithere xxx"), "{title}");
        assert_eq!(title.chars().count(), TITLE_MAX);
        assert!(!title.chars().any(super::super::unsafe_char));
        assert!(parsed.name.starts_with("Name") && parsed.name.chars().count() == NAME_MAX);
        // Markup in a title stays text.
        let marked = parse(&good(CH_A).replace("Newest one", "&lt;script&gt;alert(1)&lt;/script&gt;")).unwrap();
        assert_eq!(marked.uploads[0].title, "<script>alert(1)</script>");
    }

    #[test]
    fn deep_nesting_and_a_wrong_root_are_refused() {
        let deep = format!("<feed>{}{}</feed>", "<a>".repeat(MAX_DEPTH), "</a>".repeat(MAX_DEPTH));
        assert!(parse(&deep).is_err());
        let ok_depth = format!("<feed>{}{}</feed>", "<a>".repeat(MAX_DEPTH - 1), "</a>".repeat(MAX_DEPTH - 1));
        assert!(parse(&ok_depth).is_ok());
        assert!(parse("<html><body>hi</body></html>").is_err());
        assert!(parse("not xml at all").is_err());
        assert!(parse("<feed><title>cut off").is_err());
        assert!(parse("<feed></notfeed>").is_err());
        assert!(parse_feed(&[0xff, 0xfe, b'<'], T0).is_err());
    }

    #[test]
    fn the_cache_serves_under_thirty_minutes_then_rereads_then_keeps_a_stale_copy() {
        let _s = solo();
        let http = FakeHttp::public(vec![reply(200, &good(CH_A)), reply(500, ""), reply(200, &good(CH_A))]);
        assert!(!run(&http, &[CH_A], T0).unwrap()[0].stale);
        let hit = run(&http, &[CH_A], T0 + CACHE_TTL - 1).unwrap();
        assert!(!hit[0].stale);
        assert_eq!(http.public_urls().len(), 1, "a cache hit reads nothing");
        // Past the TTL the read fails: the last good copy comes back marked stale.
        let stale = run(&http, &[CH_A], T0 + CACHE_TTL).unwrap();
        assert!(stale[0].stale);
        assert_eq!(stale[0].uploads.len(), 2);
        assert_eq!(http.public_urls().len(), 2);
        // The next read succeeds and clears it.
        let again = run(&http, &[CH_A], T0 + CACHE_TTL + 1).unwrap();
        assert!(!again[0].stale);
    }

    #[test]
    fn the_cache_keeps_at_most_fifty_channels() {
        let _s = solo();
        let all: Vec<String> = (0..60).map(|i| format!("UC{i:022}")).collect();
        for chunk in all.chunks(50) {
            let http = FakeHttp::public(chunk.iter().map(|c| reply(200, &good(c))).collect());
            let list: Vec<&str> = chunk.iter().map(String::as_str).collect();
            run(&http, &list, T0).unwrap();
        }
        assert_eq!(lock(&CACHE).len(), CACHE_MAX);
    }

    #[test]
    fn the_input_is_checked_and_a_second_refresh_is_busy() {
        let _s = solo();
        let http = FakeHttp::public(vec![]);
        let too_many: Vec<String> = (0..51).map(|i| format!("UC{i:022}")).collect();
        for bad in [vec![], too_many, ids(&["UCshort"]), ids(&["XCaaaaaaaaaaaaaaaaaaaaaa"]), ids(&["UCaaaaaaaaaaaaaaaaaaaaa!"]), ids(&[CH_A, "../etc/passwd"])] {
            assert_eq!(feeds_with(&http, &bad, T0, Duration::from_secs(20)), Err(INVALID));
        }
        assert!(http.public_urls().is_empty());
        REFRESHING.store(true, Ordering::SeqCst);
        assert_eq!(run(&http, &[CH_A], T0), Err(BUSY));
        assert!(http.public_urls().is_empty());
        REFRESHING.store(false, Ordering::SeqCst);
        assert!(run(&http, &[CH_A], T0).is_ok(), "the guard is released after a call");
        assert!(!REFRESHING.load(Ordering::SeqCst));
    }

    #[test]
    fn a_call_over_budget_marks_the_unread_channels_pending() {
        let _s = solo();
        let http = FakeHttp::public(vec![reply(200, &good(CH_A)), reply(200, &good(CH_B))]);
        let out = feeds_with(&http, &ids(&[CH_A, CH_B]), T0, Duration::ZERO).unwrap();
        assert_eq!(out.len(), 2);
        assert!(out.iter().all(|f| f.pending && !f.stale && f.uploads.is_empty()), "never read and out of time: pending, not empty-and-final");
        assert!(http.public_urls().is_empty());
        // Duplicates are asked once.
        let out = run(&http, &[CH_A, CH_A], T0).unwrap();
        assert_eq!(out.len(), 1);
        assert!(!out[0].pending);
        assert_eq!(http.public_urls().len(), 1);
    }

    #[test]
    fn a_stale_copy_read_after_the_budget_is_pending_and_stale() {
        let _s = solo();
        let http = FakeHttp::public(vec![reply(200, &good(CH_A))]);
        run(&http, &[CH_A], T0).unwrap();
        let out = feeds_with(&http, &ids(&[CH_A, CH_B]), T0 + CACHE_TTL + 5, Duration::ZERO).unwrap();
        let a = out.iter().find(|f| f.id == CH_A).unwrap();
        assert!(a.stale && a.pending && a.uploads.len() == 2, "the old copy stays on show");
        let b = out.iter().find(|f| f.id == CH_B).unwrap();
        assert!(b.pending && b.uploads.is_empty());
        assert_eq!(http.public_urls().len(), 1, "nothing was read after the budget ran out");
    }

    fn seed(id: &str, fetched: u64) { remember(id, parse(&good(id)).unwrap(), fetched); }

    #[test]
    fn channels_are_read_never_read_first_then_the_oldest_good_read() {
        let _s = solo();
        const CH_C: &str = "UCcccccccccccccccccccccc";
        seed(CH_A, T0 + 100);
        seed(CH_B, T0);
        let late = T0 + 2 * CACHE_TTL;
        let http = FakeHttp::public(vec![reply(200, &good(CH_C)), reply(200, &good(CH_B)), reply(200, &good(CH_A))]);
        let out = feeds_with(&http, &ids(&[CH_A, CH_B, CH_C]), late, Duration::from_secs(20)).unwrap();
        let urls = http.public_urls();
        assert_eq!(urls, [format!("{FEED_URL}{CH_C}"), format!("{FEED_URL}{CH_B}"), format!("{FEED_URL}{CH_A}")]);
        let order: Vec<&str> = out.iter().map(|f| f.id.as_str()).collect();
        assert_eq!(order, [CH_A, CH_B, CH_C], "answered in the page's order");
    }

    #[test]
    fn a_slow_feed_cannot_starve_the_tail_across_calls() {
        let _s = solo();
        // The first call only reaches the first channel it picks (budget gone after one read), the next call starts at the other.
        let slow = SlowHttp::new(Duration::from_millis(30));
        let first = feeds_with(&slow, &ids(&[CH_A, CH_B]), T0, Duration::from_millis(20)).unwrap();
        assert_eq!(slow.calls().len(), 1);
        assert_eq!(first.iter().filter(|f| f.pending).count(), 1);
        let second = feeds_with(&slow, &ids(&[CH_A, CH_B]), T0 + 1, Duration::from_millis(20)).unwrap();
        let calls = slow.calls();
        assert_eq!(calls.len(), 2);
        assert_ne!(calls[0].0, calls[1].0, "the channel read first time is not read first again");
        assert!(second.iter().all(|f| !f.pending || f.uploads.is_empty()));
    }

    /// A fake feed host that takes `delay` per read and records the address and the time limit it was given.
    struct SlowHttp { delay: Duration, seen: Mutex<Vec<(String, Duration)>> }
    impl SlowHttp {
        fn new(delay: Duration) -> Self { Self { delay, seen: Mutex::new(Vec::new()) } }
        fn calls(&self) -> Vec<(String, Duration)> { lk(&self.seen).clone() }
    }
    impl Http for SlowHttp {
        fn post_form(&self, _: &str, _: &[(&str, &str)], _: Duration) -> Result<crate::wall2_youtube::HttpReply, ()> { Err(()) }
        fn get(&self, _: &str, _: &str, _: u64, _: Duration) -> Result<crate::wall2_youtube::HttpReply, ()> { Err(()) }
        fn get_public(&self, url: &str, _: u64, timeout: Duration) -> Result<crate::wall2_youtube::HttpReply, ()> {
            lk(&self.seen).push((url.to_string(), timeout));
            std::thread::sleep(self.delay);
            reply(200, &good(url.rsplit('=').next().unwrap()))
        }
    }

    #[test]
    fn each_read_gets_only_the_time_left_so_the_whole_call_holds_its_budget() {
        let _s = solo();
        let slow = SlowHttp::new(Duration::from_millis(60));
        let started = Instant::now();
        let all: Vec<String> = (0..4).map(|i| format!("UC{i:022}")).collect();
        let out = feeds_with(&slow, &all, T0, Duration::from_millis(100)).unwrap();
        let calls = slow.calls();
        assert_eq!(calls.len(), 2, "the third and fourth are never started");
        assert!(calls[0].1 <= Duration::from_millis(100));
        assert!(calls[1].1 < Duration::from_millis(50), "a read started late gets the remainder, not a full 6 s: {:?}", calls[1].1);
        assert_eq!(out.iter().filter(|f| f.pending).count(), 2);
        assert!(started.elapsed() < Duration::from_millis(400));
        // And the timeout is never over the per-feed limit.
        lock(&CACHE).clear();
        let slow = SlowHttp::new(Duration::ZERO);
        feeds_with(&slow, &ids(&[CH_A]), T0, Duration::from_secs(20)).unwrap();
        assert_eq!(slow.calls()[0].1, FEED_TIMEOUT);
    }

    #[test]
    fn the_log_carries_fixed_words_and_numbers_only() {
        let _s = solo();
        let http = FakeHttp::public(vec![reply(200, &good(CH_A)), reply(404, "")]);
        run(&http, &[CH_A, CH_B], T0).unwrap();
        for line in crate::wall2_youtube_log::test_lines().iter().filter(|l| l.starts_with("feed-")) {
            assert!(!line.contains("UC") && !line.contains("Mira") && !line.contains("youtube"), "{line}");
            assert!(line.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'-' | b' ' | b'\n')));
        }
        assert!(!lines("feed-ok none 200").is_empty());
    }

    // ---- resolve ----

    fn signed_in() { *lk(&TOKEN) = Some(Token { access: "access-one".into(), expires: Instant::now() + Duration::from_secs(3600) }); }
    fn resolve(http: &FakeHttp, creds: &FakeCreds, handle: &str) -> Result<Resolved, &'static str> {
        let c = client();
        let clock = || T0;
        resolve_with(&Ctx { http, creds, client: &c, now: &clock }, handle)
    }
    fn channel_answer(id: &str, pic: &str) -> Result<crate::wall2_youtube::HttpReply, ()> {
        reply(200, &json!({ "items": [{ "id": id, "snippet": { "title": "Mira Vale", "thumbnails": { "default": { "url": pic } } } }] }).to_string())
    }

    #[test]
    fn resolve_returns_id_title_and_a_checked_picture() {
        let _s = solo();
        let _t = exclusive();
        signed_in();
        let http = FakeHttp::reads(vec![channel_answer(CH_A, "https://yt3.ggpht.com/abc=s88")], vec![]);
        let got = resolve(&http, &FakeCreds::new(Some("stored-refresh")), "@mira.vale").unwrap();
        assert_eq!(got, Resolved { id: CH_A.into(), title: "Mira Vale".into(), pic: Some("https://yt3.ggpht.com/abc=s88".into()) });
        let url = &http.get_urls()[0];
        assert!(url.contains("/channels?") && url.contains("forHandle=%40mira.vale"), "{url}");
        assert!(lines("resolve-ok none").len() >= 1);
    }

    #[test]
    fn resolve_signed_out_or_with_a_bad_handle_sends_nothing() {
        let _s = solo();
        let _t = exclusive();
        let http = FakeHttp::reads(vec![], vec![]);
        assert_eq!(resolve(&http, &FakeCreds::new(None), "@mira.vale"), Err(SIGN_AGAIN));
        for bad in ["", "@", "@ab", "@has space", "@semi;colon", "@a/b", "@x?y=z", &format!("@{}", "a".repeat(31)), "@caf\u{e9}e"] {
            assert_eq!(resolve(&http, &FakeCreds::new(Some("stored-refresh")), bad), Err(INVALID), "{bad}");
        }
        assert!(http.get_urls().is_empty());
    }

    #[test]
    fn resolve_drops_a_picture_from_any_other_host() {
        let _s = solo();
        let _t = exclusive();
        signed_in();
        for pic in ["http://yt3.ggpht.com/a", "https://yt3.ggpht.com.evil.example/a", "https://evil.example/yt3.ggpht.com/a", "https://yt3.ggpht.com@evil.example/a", "https://yt3.ggpht.com:444/a", "https://yt3.ggpht.com", "https://yt3.ggpht.com/a b", &format!("https://yt3.googleusercontent.com/{}", "a".repeat(300)), "javascript:alert(1)", ""] {
            assert_eq!(good_pic(pic), None, "{pic}");
        }
        assert!(good_pic("https://yt3.googleusercontent.com/ytc/x=s88-c").is_some());
        let http = FakeHttp::reads(vec![channel_answer(CH_A, "https://evil.example/a")], vec![]);
        let got = resolve(&http, &FakeCreds::new(Some("stored-refresh")), "@mira.vale").unwrap();
        assert_eq!(got.pic, None);
        assert_eq!(got.id, CH_A);
    }

    #[test]
    fn resolve_refuses_a_bad_id_answers_not_found_and_caps_an_hour() {
        let _s = solo();
        let _t = exclusive();
        signed_in();
        let creds = FakeCreds::new(Some("stored-refresh"));
        let http = FakeHttp::reads(vec![channel_answer("UCshort", "https://yt3.ggpht.com/a"), reply(200, "{\"items\":[]}")], vec![]);
        assert_eq!(resolve(&http, &creds, "@mira.vale"), Err(FAILED));
        assert_eq!(resolve(&http, &creds, "@mira.vale"), Err(NOT_FOUND));
        lock(&RESOLVES).clear();
        let http = FakeHttp::reads((0..RESOLVES_PER_HOUR).map(|_| channel_answer(CH_A, "https://yt3.ggpht.com/a")).collect(), vec![]);
        for _ in 0..RESOLVES_PER_HOUR { assert!(resolve(&http, &creds, "@mira.vale").is_ok()); }
        assert_eq!(resolve(&http, &creds, "@mira.vale"), Err(crate::wall2_youtube::QUOTA));
        assert_eq!(http.get_urls().len(), RESOLVES_PER_HOUR, "the refused call sends nothing");
    }

    // ---- the channel page ----

    fn page<R>(http: &FakeHttp, creds: &FakeCreds, now: u64, f: impl FnOnce(&Ctx) -> R) -> R {
        let c = client();
        let clock = move || now;
        f(&Ctx { http, creds, client: &c, now: &clock })
    }
    fn page_slate() { lock(&PAGE_READS).clear(); signed_in(); }
    fn info_answer(id: &str) -> Result<crate::wall2_youtube::HttpReply, ()> {
        reply(200, &json!({ "items": [{ "id": id, "snippet": { "title": "Lofi \u{202e}Harbor", "thumbnails": { "default": { "url": "https://evil.example/p.jpg" } } }, "statistics": { "subscriberCount": "1200000", "hiddenSubscriberCount": false, "videoCount": "340" } }] }).to_string())
    }
    fn lists_answer(total: u64) -> Result<crate::wall2_youtube::HttpReply, ()> {
        let list = |id: &str, n: u64, thumb: &str| json!({ "id": id, "snippet": { "title": format!("List {id}"), "thumbnails": { "medium": { "url": thumb } } }, "contentDetails": { "itemCount": n } });
        reply(200, &json!({ "pageInfo": { "totalResults": total }, "items": [
            list("PLchannelpage0001", 84, "https://i.ytimg.com/vi/Ab3dEfGh1jK/mqdefault.jpg"),
            list("PLshort", 9, ""),
            list("PLchannelpage0002", 0, ""),
            list("PLchannelpage0003", 12, "https://evil.example/vi/Ab3dEfGh1jK/x.jpg"),
            list("PLchannelpage0001", 84, ""),
        ] }).to_string())
    }

    #[test]
    fn channel_info_reads_once_cleans_the_answer_and_answers_from_memory() {
        let _s = solo();
        let _t = exclusive();
        page_slate();
        let creds = FakeCreds::new(Some("stored-refresh"));
        let http = FakeHttp::reads(vec![info_answer(CH_A), reply(200, "{\"items\":[]}")], vec![]);
        let got = page(&http, &creds, T0, |c| channel_info_with(c, CH_A)).unwrap();
        let shown = serde_json::to_value(&got).unwrap();
        assert_eq!(shown["title"], "Lofi Harbor", "the bidi mark is gone");
        assert_eq!((shown["pic"].is_null(), shown["subscribers"].as_u64(), shown["videos"].as_u64()), (true, Some(1_200_000), Some(340)));
        let url = &http.get_urls()[0];
        assert!(url.contains("/channels?") && url.contains("part=snippet%2Cstatistics") && url.contains(&format!("id={CH_A}")), "{url}");
        // The same channel again: from memory, no read and no slot of the hour's cap.
        assert_eq!(page(&http, &creds, T0 + 60, |c| channel_info_with(c, CH_A)).unwrap(), got);
        assert_eq!((http.get_urls().len(), lock(&PAGE_READS).len()), (1, 1));
        assert_eq!(page(&http, &creds, T0, |c| channel_info_with(c, CH_B)), Err(NOT_FOUND));
    }

    #[test]
    fn a_bad_id_or_no_sign_in_sends_nothing_and_takes_no_slot() {
        let _s = solo();
        let _t = exclusive();
        page_slate();
        let http = FakeHttp::reads(vec![], vec![]);
        let creds = FakeCreds::new(Some("stored-refresh"));
        for bad in ["", "UCshort", "UCaaaaaaaaaaaaaaaaaaaaa/", "XXaaaaaaaaaaaaaaaaaaaaaa", "UCaaaaaaaaaaaaaaaaaaaaaaa", "UCaaaaaaaaaa.aaaaaaaaaaa"] {
            assert_eq!(page(&http, &creds, T0, |c| channel_info_with(c, bad)), Err(INVALID), "{bad}");
            assert_eq!(page(&http, &creds, T0, |c| channel_lists_with(c, bad)), Err(INVALID), "{bad}");
        }
        let out = FakeCreds::new(None);
        assert_eq!(page(&http, &out, T0, |c| channel_info_with(c, CH_A)), Err(SIGN_AGAIN));
        assert_eq!(page(&http, &out, T0, |c| channel_lists_with(c, CH_A)), Err(SIGN_AGAIN));
        assert!(http.get_urls().is_empty());
        assert!(lock(&PAGE_READS).is_empty());
    }

    #[test]
    fn channel_playlists_keep_only_lists_that_play_say_the_total_and_last_an_hour() {
        let _s = solo();
        let _t = exclusive();
        page_slate();
        let creds = FakeCreds::new(Some("stored-refresh"));
        let http = FakeHttp::reads(vec![lists_answer(6), lists_answer(1)], vec![]);
        let got = page(&http, &creds, T0, |c| channel_lists_with(c, CH_A)).unwrap();
        let shown = serde_json::to_value(&got).unwrap();
        let ids: Vec<&str> = shown["items"].as_array().unwrap().iter().map(|p| p["id"].as_str().unwrap()).collect();
        assert_eq!(ids, ["PLchannelpage0001", "PLchannelpage0003"]);
        assert_eq!(shown["items"][0]["thumb"], "https://i.ytimg.com/vi/Ab3dEfGh1jK/mqdefault.jpg");
        assert!(shown["items"][1]["thumb"].is_null(), "a picture from another host is dropped");
        assert_eq!(shown["total"], 6);
        let url = &http.get_urls()[0];
        assert!(url.contains("/playlists?") && url.contains(&format!("channelId={CH_A}")) && url.contains("maxResults=50") && url.contains("pageInfo%2FtotalResults"), "{url}");
        assert_eq!(page(&http, &creds, T0 + LISTS_TTL - 1, |c| channel_lists_with(c, CH_A)).unwrap(), got);
        assert_eq!(http.get_urls().len(), 1);
        // After the hour it is read again; a total under the lists kept reads as the lists kept.
        let again = page(&http, &creds, T0 + LISTS_TTL, |c| channel_lists_with(c, CH_A)).unwrap();
        assert_eq!(serde_json::to_value(&again).unwrap()["total"], 2);
    }

    #[test]
    fn both_reads_share_twelve_an_hour_then_answer_busy_without_sending() {
        let _s = solo();
        let _t = exclusive();
        page_slate();
        let creds = FakeCreds::new(Some("stored-refresh"));
        let id = |n: usize| format!("UC{:0>22}", n);
        let http = FakeHttp::reads((0..PAGE_READS_PER_HOUR).map(|n| if n % 2 == 0 { lists_answer(1) } else { info_answer(&id(n)) }).collect(), vec![]);
        for n in 0..PAGE_READS_PER_HOUR {
            if n % 2 == 0 { assert!(page(&http, &creds, T0, |c| channel_lists_with(c, &id(n))).is_ok(), "{n}"); }
            else { assert!(page(&http, &creds, T0, |c| channel_info_with(c, &id(n))).is_ok(), "{n}"); }
        }
        assert_eq!(page(&http, &creds, T0, |c| channel_info_with(c, CH_B)), Err(BUSY));
        assert_eq!(page(&http, &creds, T0, |c| channel_lists_with(c, CH_B)), Err(BUSY));
        assert_eq!(http.get_urls().len(), PAGE_READS_PER_HOUR, "the refused reads send nothing");
        // A kept answer still shows past the cap; an hour later the cap has room again.
        assert!(page(&http, &creds, T0, |c| channel_lists_with(c, &id(0))).is_ok());
        let later = FakeHttp::reads(vec![info_answer(CH_B)], vec![]);
        assert!(page(&later, &creds, T0 + 3600, |c| channel_info_with(c, CH_B)).is_ok());
    }

    #[test]
    fn signing_out_clears_the_kept_playlists() {
        let _s = solo();
        let _t = exclusive();
        page_slate();
        let creds = FakeCreds::new(Some("stored-refresh"));
        let http = FakeHttp::reads(vec![lists_answer(1)], vec![]);
        page(&http, &creds, T0, |c| channel_lists_with(c, CH_A)).unwrap();
        assert_eq!(crate::wall2_youtube::with_lib(|l| l.channel_lists.len()), 1);
        crate::wall2_youtube::clear_library(false);
        assert_eq!(crate::wall2_youtube::with_lib(|l| l.channel_lists.len()), 0);
    }
}
