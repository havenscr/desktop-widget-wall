//! YouTube Music Discover: the new albums, the new music videos and the mood names on YouTube Music's own public
//! pages, read with no cookie, no visitor id, no token and no key. The pages carry their data as JavaScript strings,
//! which one linear scanner reads; after that only fixed paths are looked up, and every id, title and picture is
//! checked before it is kept. A read that fails marks Discover down at once, and the last good shelves stay on show,
//! marked stale. The reads have their own budget (12 pages a Pacific day, 2 s apart, one at a time, an answer kept
//! 6 hours), their own state file and an off switch kept natively. Logs carry fixed words and counts only.
//!
//! Everything before the `commands` marker is plain Rust over a folder, a clock, a sleeper and `Http`, so every
//! path runs in a test with a temporary folder and no network.

use super::music_search::{read_capped, read_state, write_beside, year_of, MusicHealth, ALBUM_PREFIX, FUTURE_S, LIMITED, OFF, SHAPE, SPENT, TYPE_WORDS};
use super::{clean_text, lock, pacific_day, thumb_kind, valid_found_list, valid_video_id, video_thumb, Http, HttpReply, ThumbKind, DOWN, FAILED};
use crate::wall2_youtube_log::{self as ylog, CountEvent, Event, Key, Reason};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::Path;
use std::sync::Mutex;
use std::time::Duration;

/// The only addresses read, in order: the second only when the first lacks one of the two shelves.
const PAGES: [&str; 2] = ["https://music.youtube.com/explore", "https://music.youtube.com/new_releases"];
/// The largest page read (a full one is about 1.3 MB); a longer one is status 598 and never parsed.
const PAGE_MAX: u64 = 4 * 1024 * 1024;
/// The whole read, connection to last byte.
const TIMEOUT: Duration = Duration::from_secs(12);
const GAP_MS: u64 = 2000;
/// Page reads a Pacific day.
const DAILY: u32 = 12;
/// How long a good answer is kept.
const KEEP_S: u64 = 6 * 3600;
/// The next try after a failed read, and after one that never left the machine.
const RETRY_S: u64 = 30 * 60;
const UNSENT_S: u64 = 60;
/// How long reads rest after YouTube answers 429.
const REST_S: u64 = 3600;
const FILE_NAME: &str = "yt-music-discover.json";
const FILE_MAX: u64 = 4096;
const LAST_NAME: &str = "yt-music-discover-last.json";
const LAST_MAX: u64 = 128 * 1024;

const ALBUMS_ID: &str = "FEmusic_new_releases_albums";
const VIDEOS_ID: &str = "FEmusic_new_releases_videos";
const MOODS_ID: &str = "FEmusic_moods_and_genres";
const SHELF_MAX: usize = 24;
/// A shelf with fewer good items than this is a missing shelf.
const SHELF_MIN: usize = 3;
const MOODS_MAX: usize = 60;
const MOOD_LEN: usize = 40;
const WORDS: [&str; 3] = ["Album", "Single", "EP"];

// ---- the page to JSON -------------------------------------------------------------------------

const PUSH: &[u8] = b"initialData.push(";
const PUSHES_MAX: usize = 10;

/// A cursor that only moves forward, so a whole page is read in one pass however it is written.
struct Scan<'a> { b: &'a [u8], at: usize }
impl<'a> Scan<'a> {
    fn peek(&self) -> Option<u8> { self.b.get(self.at).copied() }
    fn space(&mut self) { while self.peek().is_some_and(|c| c.is_ascii_whitespace()) { self.at += 1; } }
    fn eat(&mut self, c: u8) -> Option<()> { (self.peek() == Some(c)).then(|| self.at += 1) }
    fn at_quote(&self) -> bool { matches!(self.peek(), Some(b'\'' | b'"')) }

    /// The text between the quote here and its closing one, escapes left as they are.
    fn quoted(&mut self) -> Option<&'a [u8]> {
        let quote = self.peek()?;
        self.at += 1;
        let start = self.at;
        loop {
            match self.peek()? {
                b'\\' => self.at += 2,
                c if c == quote => { let text = self.b.get(start..self.at); self.at += 1; return text }
                _ => self.at += 1,
            }
        }
    }

    /// Moves to the `,` or the closing bracket that ends the value here.
    fn skip_value(&mut self) -> Option<()> {
        let mut depth = 0usize;
        loop {
            match self.peek()? {
                b'\'' | b'"' => { self.quoted()?; continue }
                b'(' | b'[' | b'{' => depth += 1,
                b')' | b']' | b'}' if depth == 0 => return Some(()),
                b')' | b']' | b'}' => depth -= 1,
                b',' if depth == 0 => return Some(()),
                _ => {}
            }
            self.at += 1;
        }
    }

    /// Moves past the next push call's opening words.
    fn next_push(&mut self) -> Option<()> {
        let found = self.b.get(self.at..)?.windows(PUSH.len()).position(|w| w == PUSH)?;
        self.at += found + PUSH.len();
        Some(())
    }

    /// The `path` and `data` texts of the object literal here.
    fn object(&mut self) -> Option<(&'a [u8], &'a [u8])> {
        let (mut path, mut data) = (None, None);
        self.space();
        self.eat(b'{')?;
        loop {
            self.space();
            if self.eat(b'}').is_some() { return Some((path?, data?)) }
            let start = self.at;
            let key = if self.at_quote() { self.quoted()? } else {
                while self.peek().is_some_and(|c| c.is_ascii_alphanumeric() || c == b'_') { self.at += 1; }
                self.b.get(start..self.at)?
            };
            self.space();
            self.eat(b':')?;
            self.space();
            if self.at_quote() {
                let text = self.quoted()?;
                match key { b"path" => path = Some(text), b"data" => data = Some(text), _ => {} }
            }
            self.skip_value()?;
            let _ = self.eat(b',');
        }
    }
}

/// `n` hex digits at `at` as a number.
fn hex(raw: &[u8], at: usize, n: usize) -> Option<u32> {
    raw.get(at..at.checked_add(n)?)?.iter().try_fold(0u32, |sum, c| Some(sum * 16 + char::from(*c).to_digit(16)?))
}

/// A JavaScript string's text. A cut or bad `\x` or `\u` gives nothing; a lone surrogate is U+FFFD. Every escape is
/// at least as long as what it stands for, so the text is never longer than `raw`. The bytes are checked as UTF-8 by
/// the JSON reader.
fn unescape(raw: &[u8]) -> Option<Vec<u8>> {
    let mut out = Vec::with_capacity(raw.len());
    let push = |out: &mut Vec<u8>, c: char| out.extend_from_slice(c.encode_utf8(&mut [0; 4]).as_bytes());
    let mut at = 0;
    while let Some(c) = raw.get(at).copied() {
        at += 1;
        if c != b'\\' { out.push(c); continue }
        let esc = raw.get(at).copied()?;
        at += 1;
        match esc {
            b'x' => { push(&mut out, char::from_u32(hex(raw, at, 2)?)?); at += 2; }
            b'u' => {
                let unit = hex(raw, at, 4)?;
                at += 4;
                let low = if (0xd800..0xdc00).contains(&unit) && raw.get(at..at + 2) == Some(b"\\u") { hex(raw, at + 2, 4).filter(|l| (0xdc00..0xe000).contains(l)) } else { None };
                let code = match low { Some(low) => { at += 6; 0x10000 + ((unit - 0xd800) << 10) + (low - 0xdc00) } None => unit };
                push(&mut out, char::from_u32(code).unwrap_or(char::REPLACEMENT_CHARACTER));
            }
            b'n' => out.push(b'\n'),
            b'r' => out.push(b'\r'),
            b't' => out.push(b'\t'),
            b'b' => out.push(8),
            b'f' => out.push(12),
            b'v' => out.push(11),
            b'0' => out.push(0),
            other => out.push(other),
        }
    }
    Some(out)
}

/// The page's own data: the push call whose path is `/browse`.
fn browse_data(page: &[u8]) -> Option<Value> {
    let mut scan = Scan { b: page, at: 0 };
    for _ in 0..PUSHES_MAX {
        scan.next_push()?;
        let Some((path, data)) = scan.object() else { continue };
        if unescape(path).as_deref() != Some(b"/browse") { continue }
        // serde_json refuses more than 128 levels, so nothing after this can run deep.
        if let Some(value) = unescape(data).and_then(|text| serde_json::from_slice(&text).ok()) { return Some(value) }
    }
    None
}

// ---- the shelves ------------------------------------------------------------------------------

/// One kept cover, as the page gets it.
#[derive(Debug, Serialize, Clone, PartialEq)]
pub struct Item { kind: &'static str, id: String, title: String, word: Option<&'static str>, by: Option<String>, thumb: Option<String> }

#[derive(Debug, Serialize, Clone, PartialEq)]
pub struct Shelf { title: String, items: Vec<Item> }

#[derive(Clone, Copy, PartialEq)]
enum Kind { Album, Video }
impl Kind {
    fn word(self) -> &'static str { match self { Self::Album => "album", Self::Video => "video" } }
    fn id_ok(self, id: &str) -> bool {
        match self { Self::Album => id.starts_with(ALBUM_PREFIX) && valid_found_list(id), Self::Video => valid_video_id(id) }
    }
    /// A picture as `thumb_kind` rebuilds it: list art for an album, and for a video the frame of that very video.
    fn art(self, id: &str, url: &str) -> Option<String> {
        thumb_kind(url).filter(|(k, rebuilt)| match self {
            Self::Album => *k != ThumbKind::Vi,
            Self::Video => *k == ThumbKind::Vi && *rebuilt == video_thumb(id),
        }).map(|(_, rebuilt)| rebuilt)
    }
}

/// The one way an item is made, from a page and from the last good file alike.
fn checked(kind: Kind, id: &str, title: Option<&Value>, word: Option<&str>, by: Option<&Value>, thumb: Option<&str>) -> Option<Item> {
    if !kind.id_ok(id) { return None }
    let word = WORDS.iter().copied().find(|w| kind == Kind::Album && Some(*w) == word);
    Some(Item { kind: kind.word(), id: id.to_string(), title: clean_text(title, 100)?, word, by: clean_text(by, 100), thumb: thumb.and_then(|u| kind.art(id, u)) })
}

/// Keeps the first `SHELF_MAX` different items; with fewer than `SHELF_MIN` there is no shelf.
fn shelf_of(title: Option<&Value>, found: impl Iterator<Item = Item>) -> Option<Shelf> {
    let mut items: Vec<Item> = Vec::new();
    for item in found {
        if items.len() >= SHELF_MAX { break }
        if !items.iter().any(|i| i.id == item.id) { items.push(item); }
    }
    let title = clean_text(title, 100)?;
    (items.len() >= SHELF_MIN).then_some(Shelf { title, items })
}

fn moods_of<'a>(names: impl Iterator<Item = Option<&'a Value>>) -> Vec<String> {
    let mut moods: Vec<String> = Vec::new();
    for name in names.filter_map(|n| clean_text(n, MOOD_LEN)) {
        if moods.len() >= MOODS_MAX { break }
        if !moods.contains(&name) { moods.push(name); }
    }
    if moods.len() < SHELF_MIN { moods.clear(); }
    moods
}

/// What an album is (`Album`, `Single`, `EP`) and who made it, from a subtitle such as `Album • A & B` or `A, B • 45K views`.
/// The page's language follows the machine's address, and in another one the parts cannot be told apart: an album whose
/// first part is not one of the three words, and a video without its count of views, get no word and no name.
fn subtitle(kind: Kind, runs: Option<&Value>) -> (Option<&'static str>, Option<Value>) {
    let text: String = runs.and_then(Value::as_array).into_iter().flatten().take(40).filter_map(|r| r.get("text")?.as_str()).collect();
    let parts: Vec<&str> = text.split('\u{2022}').map(str::trim).collect();
    let views = |t: &str| t.ends_with(" views") || t.ends_with(" view");
    let word = WORDS.iter().copied().find(|w| kind == Kind::Album && parts[0] == *w);
    let known = match kind { Kind::Album => word.is_some(), Kind::Video => parts.len() > 1 && parts.last().is_some_and(|t| views(t)) };
    if !known { return (None, None) }
    let by = parts.iter().find(|t| !t.is_empty() && !TYPE_WORDS.contains(*t) && year_of(t).is_none() && !views(t));
    (word, by.map(|t| Value::from(*t)))
}

/// What one page held. `thumb_drop` counts items that had pictures and kept none.
#[derive(Debug, Default)]
struct Page { albums: Option<Shelf>, videos: Option<Shelf>, moods: Vec<String>, thumb_drop: u32 }

fn cover(row: &Value, kind: Kind, thumb_drop: &mut u32) -> Option<Item> {
    let m = row.get("musicTwoRowItemRenderer")?;
    let id = m.pointer(match kind {
        Kind::Album => "/thumbnailOverlay/musicItemThumbnailOverlayRenderer/content/musicPlayButtonRenderer/playNavigationEndpoint/watchPlaylistEndpoint/playlistId",
        Kind::Video => "/navigationEndpoint/watchEndpoint/videoId",
    })?.as_str()?;
    let mut urls: Vec<(u64, &str)> = m.pointer("/thumbnailRenderer/musicThumbnailRenderer/thumbnail/thumbnails").and_then(Value::as_array).into_iter().flatten().take(10)
        .filter_map(|t| Some((t.get("width").and_then(Value::as_u64).unwrap_or(0), t.get("url")?.as_str()?))).collect();
    urls.sort_by(|a, b| b.0.cmp(&a.0));
    let art = urls.iter().map(|(_, u)| *u).find(|u| kind.art(id, u).is_some());
    let (word, by) = subtitle(kind, m.pointer("/subtitle/runs"));
    let item = checked(kind, id, m.pointer("/title/runs/0/text"), word, by.as_ref(), art)?;
    *thumb_drop += u32::from(!urls.is_empty() && item.thumb.is_none());
    Some(item)
}

/// The shelves of a page's data, each found by the browse id its title opens, never by its words.
fn parse(data: &Value) -> Page {
    let mut page = Page::default();
    let sections = data.pointer("/contents/singleColumnBrowseResultsRenderer/tabs/0/tabRenderer/content/sectionListRenderer/contents").and_then(Value::as_array);
    for shelf in sections.into_iter().flatten().take(50).filter_map(|s| s.get("musicCarouselShelfRenderer")) {
        let Some(run) = shelf.pointer("/header/musicCarouselShelfBasicHeaderRenderer/title/runs/0") else { continue };
        let rows = shelf.get("contents").and_then(Value::as_array).into_iter().flatten().take(100);
        let title = run.get("text");
        let drops = &mut page.thumb_drop;
        match run.pointer("/navigationEndpoint/browseEndpoint/browseId").and_then(Value::as_str) {
            Some(ALBUMS_ID) if page.albums.is_none() => page.albums = shelf_of(title, rows.filter_map(|r| cover(r, Kind::Album, drops))),
            Some(VIDEOS_ID) if page.videos.is_none() => page.videos = shelf_of(title, rows.filter_map(|r| cover(r, Kind::Video, drops))),
            Some(MOODS_ID) if page.moods.is_empty() => page.moods = moods_of(rows.map(|r| r.pointer("/musicNavigationButtonRenderer/buttonText/runs/0/text"))),
            _ => {}
        }
    }
    page
}

// ---- the last good shelves --------------------------------------------------------------------

/// The last good read, kept in memory and in `yt-music-discover-last.json`.
#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
struct Last { read_at: u64, albums: Shelf, videos: Shelf, moods: Vec<String> }
impl Last {
    fn fresh(&self, now: u64) -> bool { self.read_at <= now.saturating_add(FUTURE_S) && now.saturating_sub(self.read_at) < KEEP_S }
}

/// The last good file, every field checked again as if it came from a page. Anything wrong with it is no last good.
fn read_last(dir: &Path, now: u64) -> Option<Last> {
    let bytes = read_capped(&dir.join(LAST_NAME), LAST_MAX).ok()??;
    let v: Value = serde_json::from_slice(&bytes).ok()?;
    if v.get("v").and_then(Value::as_u64) != Some(1) { return None }
    let read_at = v.get("readAt").and_then(Value::as_u64).filter(|t| *t > 0 && *t <= now.saturating_add(FUTURE_S))?;
    let shelf = |name: &str, kind: Kind| {
        let s = v.get(name)?;
        let rows = s.get("items").and_then(Value::as_array).into_iter().flatten().take(100);
        shelf_of(s.get("title"), rows.filter_map(|i| {
            let text = |key: &str| i.get(key).and_then(Value::as_str);
            checked(kind, text("id")?, i.get("title"), text("word"), i.get("by"), text("thumb"))
        }))
    };
    let moods = moods_of(v.get("moods").and_then(Value::as_array).into_iter().flatten().take(100).map(Some));
    Some(Last { read_at, albums: shelf("albums", Kind::Album)?, videos: shelf("videos", Kind::Video)?, moods })
}

fn write_last(dir: &Path, last: &Last) {
    let text = json!({ "v": 1, "readAt": last.read_at, "albums": last.albums, "videos": last.videos, "moods": last.moods }).to_string();
    // When it cannot be written the answer stays in memory, and the older file stays as it was.
    if text.len() as u64 <= LAST_MAX { let _ = write_beside(dir, LAST_NAME, &text); }
}

// ---- the state file ---------------------------------------------------------------------------

const STATES: [&str; 4] = ["ok", "degraded", "limited", "down"];
const REASONS: [&str; 3] = ["shape", "refused", "down"];

/// Kept in `yt-music-discover.json`. Every value is a number or a fixed word.
#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase", default)]
struct Saved {
    v: u32,
    on: bool,
    /// The Pacific day `used` counts for.
    day: i64,
    used: u32,
    state: String,
    since: u64,
    /// Why Discover is down; kept through a rest, so the end of a rest never reads as working again.
    reason: String,
    last_ok: u64,
    back: u64,
    rest_until: u64,
    /// No read before this, after one that failed.
    next_at: u64,
    /// The file is there but cannot be trusted: off until the switch writes it again. Never saved.
    #[serde(skip)]
    broken: bool,
}
impl Default for Saved {
    fn default() -> Self {
        Self { v: 1, on: true, day: 0, used: 0, state: "ok".into(), since: 0, reason: String::new(), last_ok: 0, back: 0, rest_until: 0, next_at: 0, broken: false }
    }
}
impl Saved {
    fn unreadable() -> Self { Self { on: false, broken: true, ..Self::default() } }
}

/// The file as it may be used: unknown words reset, times in the future dropped, counts capped, an ended rest over.
fn clean(mut s: Saved, now: u64) -> Saved {
    if !STATES.contains(&s.state.as_str()) { s.state = "ok".into(); s.reason.clear(); }
    if !REASONS.contains(&s.reason.as_str()) { s.reason.clear(); }
    let limit = now.saturating_add(FUTURE_S);
    for t in [&mut s.since, &mut s.last_ok, &mut s.back] { if *t > limit { *t = 0; } }
    if s.next_at > now.saturating_add(RETRY_S) { s.next_at = 0; }
    s.rest_until = s.rest_until.min(now.saturating_add(REST_S));
    if s.day > pacific_day(now) { s.day = 0; s.used = 0; }
    s.used = s.used.min(DAILY);
    if s.state == "limited" && now >= s.rest_until { s.state = if s.reason.is_empty() { "ok" } else { "down" }.into(); s.since = s.rest_until; }
    if s.state == "down" && s.reason.is_empty() { s.reason = "down".into(); }
    s
}

/// A missing file is a first run; one that cannot be trusted fails closed, as the search's does.
fn read_saved(dir: &Path, now: u64) -> Saved {
    match read_state(&dir.join(FILE_NAME), FILE_MAX) {
        Ok(None) => Saved::default(),
        Ok(Some(value)) => serde_json::from_value::<Saved>(value).map_or_else(|_| Saved::unreadable(), |s| clean(s, now)),
        Err(()) => Saved::unreadable(),
    }
}

fn write_saved(dir: &Path, s: &Saved) -> Result<(), &'static str> {
    write_beside(dir, FILE_NAME, &serde_json::to_string(s).map_err(|_| FAILED)?)
}

/// Whether a page may be read now. A new Pacific day starts a new count.
fn gate(s: &mut Saved, now: u64) -> Result<(), &'static str> {
    if !s.on { return Err(OFF) }
    if s.state == "limited" { return Err(LIMITED) }
    if now < s.next_at { return Err(if s.state == "down" && s.reason == "shape" { SHAPE } else { DOWN }) }
    let today = pacific_day(now);
    if s.day != today { s.day = today; s.used = 0; }
    if s.used >= DAILY { return Err(SPENT) }
    Ok(())
}

/// Each read that left the machine ends in one of these; `Unsent` is one that did not.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Outcome { Ok, Shape, Limited, Refused, Down, Unsent }

/// The state after a whole read (one or two pages). A failure is down at once. Answers the turn it made, if any.
fn apply(s: &mut Saved, outcome: Outcome, degraded: bool, now: u64) -> Option<Event> {
    let was_down = !s.reason.is_empty();
    let word = match outcome {
        Outcome::Unsent => return None,
        Outcome::Ok => {
            let word = if degraded { "degraded" } else { "ok" };
            if s.state != word { s.state = word.into(); s.since = now; }
            s.reason.clear();
            s.next_at = 0;
            s.last_ok = now;
            if was_down { s.back = now; }
            return was_down.then_some(Event::MusicBack)
        }
        Outcome::Limited => {
            if s.state != "limited" { s.state = "limited".into(); s.since = now; }
            s.rest_until = now.saturating_add(REST_S);
            return None
        }
        Outcome::Shape => "shape",
        Outcome::Refused => "refused",
        Outcome::Down => "down",
    };
    s.next_at = now.saturating_add(RETRY_S);
    if s.state != "down" { s.state = "down".into(); s.since = now; }
    s.reason = word.into();
    (!was_down).then_some(Event::MusicDown)
}

/// Discover's health in the search's shape; there is no daily check, so `canaryAt` is always null.
fn health_of(s: &Saved, now: u64) -> MusicHealth {
    let nonzero = |t: u64| (t > 0).then_some(t);
    let state = if s.on { STATES.iter().copied().find(|w| *w == s.state).unwrap_or("ok") } else { OFF };
    let today = pacific_day(now);
    MusicHealth {
        state,
        since: nonzero(s.since),
        reason: if s.broken { Some("file".into()) } else { (state == "down").then(|| s.reason.clone()) },
        last_ok: nonzero(s.last_ok),
        canary_at: None,
        on: s.on,
        left: if s.day == today { DAILY.saturating_sub(s.used) } else { DAILY },
        until: if state == "limited" { nonzero(s.rest_until) } else { None },
        back: (matches!(state, "ok" | "degraded") && s.back > 0 && pacific_day(s.back) == today).then_some(s.back),
    }
}

// ---- the engine -------------------------------------------------------------------------------

/// What the reads share: one in flight (`send`), one state file change at a time (`file`), the last good shelves and
/// when the last read went out. `file` and `last` are never held together.
struct Engine { send: Mutex<()>, file: Mutex<()>, last: Mutex<Option<Last>>, last_ms: Mutex<u64> }
impl Engine {
    fn new() -> Self { Self { send: Mutex::new(()), file: Mutex::new(()), last: Mutex::new(None), last_ms: Mutex::new(0) } }
}

struct Ctx<'a> { http: &'a dyn Http, dir: &'a Path, now_ms: &'a dyn Fn() -> u64, sleep_ms: &'a dyn Fn(u64), engine: &'a Engine }
impl Ctx<'_> {
    fn now(&self) -> u64 { (self.now_ms)() / 1000 }
    fn saved(&self) -> Saved { let _f = lock(&self.engine.file); read_saved(self.dir, self.now()) }
    fn last(&self) -> Option<Last> {
        let mut last = lock(&self.engine.last);
        if last.is_none() { *last = read_last(self.dir, self.now()); }
        last.clone()
    }
}

/// The answer. With a `problem` the shelves are the last good ones (or none) and `stale` is true.
#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DiscoverAnswer { albums: Option<Shelf>, videos: Option<Shelf>, moods: Vec<String>, read_at: Option<u64>, stale: bool, problem: Option<&'static str>, health: MusicHealth }

fn answer(ctx: &Ctx, s: &Saved, problem: Option<&'static str>) -> DiscoverAnswer {
    let (stale, health) = (problem.is_some(), health_of(s, ctx.now()));
    match ctx.last() {
        Some(l) => DiscoverAnswer { albums: Some(l.albums), videos: Some(l.videos), moods: l.moods, read_at: Some(l.read_at), stale, problem, health },
        None => DiscoverAnswer { albums: None, videos: None, moods: Vec::new(), read_at: None, stale, problem, health },
    }
}

fn judge(reply: Result<HttpReply, bool>) -> (Outcome, u16, Page) {
    let (outcome, status, body) = match reply {
        Err(false) => (Outcome::Unsent, 0, None),
        Err(true) => (Outcome::Down, 0, None),
        Ok(r) => (match r.status { 200..=299 => Outcome::Ok, 429 => Outcome::Limited, 598 => Outcome::Shape, 300..=499 => Outcome::Refused, _ => Outcome::Down }, r.status, Some(r.body)),
    };
    let data = body.filter(|_| outcome == Outcome::Ok).and_then(|b| browse_data(&b));
    (outcome, status, data.as_ref().map(parse).unwrap_or_default())
}

/// Waits until `GAP_MS` after the last page read started.
fn wait_turn(ctx: &Ctx) {
    let last = *lock(&ctx.engine.last_ms);
    let now = (ctx.now_ms)();
    // A clock set back never makes the wait longer than the gap.
    if last > 0 && now < last.saturating_add(GAP_MS) { (ctx.sleep_ms)((last + GAP_MS - now).min(GAP_MS)); }
}

/// One page, sent at once: the wait and the gate come before it.
fn read_page(ctx: &Ctx, url: &str) -> (Outcome, Page) {
    let start = (ctx.now_ms)();
    *lock(&ctx.engine.last_ms) = start;
    let (outcome, status, page) = judge(ctx.http.get_page(url, PAGE_MAX, TIMEOUT));
    let ms = u128::from((ctx.now_ms)().saturating_sub(start));
    let (event, reason) = match outcome {
        Outcome::Ok if page.albums.is_some() || page.videos.is_some() => (Event::MusicSearchOk, Reason::None),
        Outcome::Shape => (Event::MusicSearchFailed, Reason::TooBig),
        Outcome::Ok => (Event::MusicSearchFailed, Reason::Shape),
        Outcome::Limited => (Event::MusicSearchFailed, Reason::Limited),
        Outcome::Refused => (Event::MusicSearchFailed, Reason::Refused),
        Outcome::Down | Outcome::Unsent => (Event::MusicSearchFailed, Reason::Down),
    };
    ylog::write_music(event, reason, CountEvent::MusicDiscover, status, ms);
    if outcome == Outcome::Ok {
        let count = |s: &Option<Shelf>| s.as_ref().map_or(0, |s| s.items.len() as u32);
        ylog::write_counts(CountEvent::MusicDiscover, &[(Key::Albums, count(&page.albums)), (Key::Videos, count(&page.videos)), (Key::Moods, page.moods.len() as u32), (Key::MusicThumbDrop, page.thumb_drop)]);
    }
    (outcome, page)
}

/// Takes one page read from the day's budget, right before it goes out: the switch, the rest and the budget are looked
/// at here, after the wait, so Off pressed during the first page or during the wait stops the second.
fn reserve(ctx: &Ctx) -> Result<u64, &'static str> {
    let _f = lock(&ctx.engine.file);
    let now = ctx.now();
    let mut s = read_saved(ctx.dir, now);
    gate(&mut s, now)?;
    s.used += 1;
    write_saved(ctx.dir, &s).map_err(|_| DOWN)?;
    Ok(now)
}

/// Changes the state file, unless it went bad meanwhile: then it is left as it is, for the switch to write again.
fn change(ctx: &Ctx, f: impl FnOnce(&mut Saved, u64)) -> Saved {
    let _f = lock(&ctx.engine.file);
    let now = ctx.now();
    let mut s = read_saved(ctx.dir, now);
    if !s.broken { f(&mut s, now); let _ = write_saved(ctx.dir, &s); }
    s
}

/// One whole read: the first page, and the second only when the first lacks one of the two shelves.
/// `Err` is a read the gate or the budget refused, which changes nothing.
fn read_pages(ctx: &Ctx) -> Result<(Outcome, bool), &'static str> {
    let mut got = Page::default();
    for (i, url) in PAGES.iter().enumerate() {
        wait_turn(ctx);
        let reserved_at = reserve(ctx)?;
        let (outcome, page) = read_page(ctx, url);
        if outcome == Outcome::Unsent {
            // The read goes back. The next try is soon, or at the usual time when the first page did go out.
            change(ctx, |s, now| {
                if s.day == pacific_day(reserved_at) { s.used = s.used.saturating_sub(1); }
                s.next_at = now.saturating_add(if i == 0 { UNSENT_S } else { RETRY_S });
            });
        }
        if outcome != Outcome::Ok { return Ok((outcome, false)) }
        got = Page { albums: got.albums.or(page.albums), videos: got.videos.or(page.videos), moods: if got.moods.is_empty() { page.moods } else { got.moods }, thumb_drop: 0 };
        if let (Some(albums), Some(videos)) = (&got.albums, &got.videos) {
            let degraded = i > 0 || got.moods.is_empty();
            let last = Last { read_at: ctx.now(), albums: albums.clone(), videos: videos.clone(), moods: got.moods };
            let mut kept = lock(&ctx.engine.last);
            write_last(ctx.dir, &last);
            *kept = Some(last);
            return Ok((Outcome::Ok, degraded))
        }
    }
    Ok((Outcome::Shape, false))
}

/// The answer when no read is needed: Discover is off, or the last good read is still young.
fn without_read(ctx: &Ctx) -> Option<DiscoverAnswer> {
    let s = ctx.saved();
    if !s.on { return Some(answer(ctx, &s, Some(OFF))) }
    ctx.last().is_some_and(|l| l.fresh(ctx.now())).then(|| answer(ctx, &s, None))
}

fn discover_with(ctx: &Ctx) -> DiscoverAnswer {
    if let Some(a) = without_read(ctx) { return a }
    let _one = lock(&ctx.engine.send);
    // Another caller may have read the pages while this one waited its turn.
    if let Some(a) = without_read(ctx) { return a }
    let (outcome, degraded) = match read_pages(ctx) {
        Ok(end) => end,
        Err(word) => return answer(ctx, &ctx.saved(), Some(word)),
    };
    let s = change(ctx, |s, now| {
        let turn = apply(s, outcome, degraded, now);
        let why = match s.reason.as_str() { "" => Reason::None, "shape" => Reason::Shape, "refused" => Reason::Refused, _ => Reason::Down };
        if let Some(turn) = turn { ylog::write_music(turn, why, CountEvent::MusicDiscover, 0, 0); }
    });
    let problem = match outcome {
        _ if !s.on => Some(OFF),
        Outcome::Ok => None,
        Outcome::Shape => Some(SHAPE),
        Outcome::Limited => Some(LIMITED),
        Outcome::Refused | Outcome::Down | Outcome::Unsent => Some(DOWN),
    };
    answer(ctx, &s, problem)
}

fn health_with(ctx: &Ctx) -> MusicHealth { health_of(&ctx.saved(), ctx.now()) }

/// The off switch. Off refuses every read. A state file that cannot be read is written again by either press, so the
/// choice just made is the one kept.
fn set_on_with(ctx: &Ctx, on: bool) -> Result<MusicHealth, &'static str> {
    let _f = lock(&ctx.engine.file);
    let now = ctx.now();
    let mut s = read_saved(ctx.dir, now);
    if s.on != on || s.broken {
        s.on = on;
        s.broken = false;
        write_saved(ctx.dir, &s)?;
        ylog::write_music(if on { Event::MusicOn } else { Event::MusicOff }, Reason::None, CountEvent::MusicDiscover, 0, 0);
    }
    Ok(health_of(&s, now))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    const EXPLORE: &str = include_str!("../../tests/fixtures/ytmusic-explore.html");
    const NEW_RELEASES: &str = include_str!("../../tests/fixtures/ytmusic-new-releases.html");

    /// 2026-12-14 17:00 UTC, which is 09:00 the same day in Pacific time.
    fn t0() -> u64 { (super::super::days_from_civil(2026, 12, 14) * 86_400 + 17 * 3600) as u64 }

    fn ok(html: &str) -> Result<HttpReply, bool> { Ok(HttpReply { status: 200, body: html.as_bytes().to_vec() }) }
    fn status(status: u16) -> Result<HttpReply, bool> { Ok(HttpReply { status, body: Vec::new() }) }

    /// A value as the page writes it: JSON in a JavaScript string, with the page's own escapes.
    fn escaped(v: &Value) -> String {
        v.to_string().chars().map(|c| match c {
            '"' => "\\x22".into(), '\'' => "\\x27".into(), '{' => "\\x7b".into(), '}' => "\\x7d".into(), '[' => "\\x5b".into(), ']' => "\\x5d".into(),
            '=' => "\\x3d".into(), '/' => "\\/".into(), '\\' => "\\\\".into(), c => c.to_string(),
        }).collect()
    }
    fn push(path: &str, data: &str) -> String { format!("initialData.push({{path: '{path}', params: JSON.parse('\\x7b\\x7d'), data: '{data}'}});") }
    fn html(v: &Value) -> String { format!("<script>{}{}</script>", push("\\/guide", "\\x7b\\x7d"), push("\\/browse", &escaped(v))) }
    fn shelf(id: &str, rows: Vec<Value>) -> Value {
        json!({ "musicCarouselShelfRenderer": { "header": { "musicCarouselShelfBasicHeaderRenderer": { "title": { "runs": [ { "text": "A Shelf", "navigationEndpoint": { "browseEndpoint": { "browseId": id } } } ] } } }, "contents": rows } })
    }
    fn data(shelves: Vec<Value>) -> Value {
        json!({ "contents": { "singleColumnBrowseResultsRenderer": { "tabs": [ { "tabRenderer": { "content": { "sectionListRenderer": { "contents": shelves } } } } ] } } })
    }
    fn album_id(n: usize) -> String { format!("{ALBUM_PREFIX}{n:04}ABCDEFGHIJKLMNOPQRSTUVWXYZ5") }
    fn album(id: &str, title: &str, art: &str) -> Value {
        json!({ "musicTwoRowItemRenderer": {
            "title": { "runs": [ { "text": title } ] }, "subtitle": { "runs": [ { "text": "EP" }, { "text": " \u{2022} " }, { "text": "A" }, { "text": " & " }, { "text": "B" } ] },
            "thumbnailRenderer": { "musicThumbnailRenderer": { "thumbnail": { "thumbnails": [ { "url": art, "width": 544 } ] } } },
            "thumbnailOverlay": { "musicItemThumbnailOverlayRenderer": { "content": { "musicPlayButtonRenderer": { "playNavigationEndpoint": { "watchPlaylistEndpoint": { "playlistId": id } } } } } }
        } })
    }
    fn video(id: &str, title: &str, art: &str) -> Value {
        json!({ "musicTwoRowItemRenderer": {
            "title": { "runs": [ { "text": title } ] }, "subtitle": { "runs": [ { "text": "Someone" }, { "text": " \u{2022} " }, { "text": "45K views" } ] },
            "thumbnailRenderer": { "musicThumbnailRenderer": { "thumbnail": { "thumbnails": [ { "url": art, "width": 544 } ] } } },
            "navigationEndpoint": { "watchEndpoint": { "videoId": id } }
        } })
    }
    fn mood(name: &str) -> Value { json!({ "musicNavigationButtonRenderer": { "buttonText": { "runs": [ { "text": name } ] } } }) }
    const ART: &str = "https://yt3.googleusercontent.com/art=w544-h544-l90-rj";
    fn albums(n: usize) -> Value { shelf(ALBUMS_ID, (0..n).map(|i| album(&album_id(i), &format!("Album {i}"), ART)).collect()) }
    fn videos(n: usize) -> Value { shelf(VIDEOS_ID, (0..n).map(|i| video(&format!("video{i:06}"), &format!("Video {i}"), &format!("https://i.ytimg.com/vi/video{i:06}/hqdefault.jpg"))).collect()) }
    fn moods(n: usize) -> Value { shelf(MOODS_ID, (0..n).map(|i| mood(&format!("Mood {i}"))).collect()) }
    fn read(v: &Value) -> Page { browse_data(html(v).as_bytes()).as_ref().map(parse).unwrap() }

    struct Fake { replies: Mutex<std::collections::VecDeque<Result<HttpReply, bool>>>, seen: Mutex<Vec<String>> }
    impl Fake {
        fn new(replies: Vec<Result<HttpReply, bool>>) -> Self { Self { replies: Mutex::new(replies.into()), seen: Mutex::new(Vec::new()) } }
        fn calls(&self) -> usize { lock(&self.seen).len() }
    }
    impl Http for Fake {
        fn post_form(&self, _: &str, _: &[(&str, &str)], _: Duration) -> Result<HttpReply, ()> { Err(()) }
        fn get(&self, _: &str, _: &str, _: u64, _: Duration) -> Result<HttpReply, ()> { Err(()) }
        fn get_page(&self, url: &str, limit: u64, timeout: Duration) -> Result<HttpReply, bool> {
            assert_eq!((limit, timeout), (PAGE_MAX, TIMEOUT));
            lock(&self.seen).push(url.to_string());
            lock(&self.replies).pop_front().expect("no read was expected")
        }
    }

    /// A test world: a folder, a clock that the sleeper moves forward, and its own engine.
    struct World { dir: std::path::PathBuf, ms: AtomicU64, slept: AtomicU64, engine: Engine }
    impl World {
        fn new(name: &str) -> Self {
            let dir = std::env::temp_dir().join(format!("wall-ytd-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            Self { dir, ms: AtomicU64::new(t0() * 1000), slept: AtomicU64::new(0), engine: Engine::new() }
        }
        fn now(&self) -> u64 { self.ms.load(Ordering::SeqCst) / 1000 }
        fn later(&self, secs: u64) { self.ms.fetch_add(secs * 1000, Ordering::SeqCst); }
        /// The app closed and opened again on the same folder.
        fn restart(&mut self) { self.engine = Engine::new(); }
        fn run<R>(&self, http: &dyn Http, f: impl FnOnce(&Ctx) -> R) -> R {
            let now = || self.ms.load(Ordering::SeqCst);
            let sleep = |ms: u64| { self.slept.fetch_add(ms, Ordering::SeqCst); self.ms.fetch_add(ms, Ordering::SeqCst); };
            f(&Ctx { http, dir: &self.dir, now_ms: &now, sleep_ms: &sleep, engine: &self.engine })
        }
        fn discover(&self, http: &dyn Http) -> DiscoverAnswer { self.run(http, discover_with) }
        fn one(&self, reply: Result<HttpReply, bool>) -> DiscoverAnswer { self.discover(&Fake::new(vec![reply])) }
        /// An answer that must come without any read.
        fn quiet(&self) -> DiscoverAnswer { self.discover(&Fake::new(vec![])) }
        fn health(&self) -> MusicHealth { self.run(&Fake::new(vec![]), health_with) }
        fn saved(&self) -> Saved { read_saved(&self.dir, self.now()) }
    }
    impl Drop for World { fn drop(&mut self) { let _ = std::fs::remove_dir_all(&self.dir); } }

    #[test]
    fn a_good_page_gives_both_shelves_and_the_moods() {
        let w = World::new("good");
        let fake = Fake::new(vec![ok(EXPLORE)]);
        let a = w.discover(&fake);
        assert_eq!(*lock(&fake.seen), [PAGES[0]]);
        let (al, vi) = (a.albums.unwrap(), a.videos.unwrap());
        assert_eq!((al.title.as_str(), al.items.len(), vi.title.as_str(), vi.items.len(), a.moods.len()), ("New albums & singles", 5, "New music videos", 5, 12));
        let first = &al.items[0];
        assert_eq!((first.kind, first.id.as_str(), first.title.as_str(), first.word, first.by.as_deref()), ("album", "OLAK5uy_nyFudDJ9hdo1iLU7xLyRBIkwg2VHpAkgg", "Southern Soul", Some("Album"), Some("Sir Charles Jones")));
        assert!(first.thumb.as_deref().unwrap().ends_with("=w544-h544-l90-rj"));
        assert_eq!((vi.items[0].kind, vi.items[0].word, vi.items[0].by.as_deref()), ("video", None, Some("Moresson")));
        assert_eq!(vi.items[1].by.as_deref(), Some("Humberto & Ronaldo, MC Livinho & MC MARI"));
        assert_eq!(vi.items[0].thumb, Some(format!("https://i.ytimg.com/vi/{}/mqdefault.jpg", vi.items[0].id)));
        assert_eq!((a.stale, a.problem, a.read_at, a.health.state, a.health.left), (false, None, Some(t0()), "ok", DAILY - 1));
    }

    #[test]
    fn the_answer_has_the_names_the_page_reads() {
        let w = World::new("json");
        let keys = |v: &Value| v.as_object().unwrap().keys().cloned().collect::<Vec<_>>();
        let v = serde_json::to_value(w.one(ok(EXPLORE))).unwrap();
        assert_eq!(keys(&v), ["albums", "videos", "moods", "readAt", "stale", "problem", "health"]);
        assert_eq!(keys(&v["albums"]), ["title", "items"]);
        assert_eq!(keys(&v["albums"]["items"][0]), ["kind", "id", "title", "word", "by", "thumb"]);
        assert_eq!(keys(&v["health"]), ["state", "since", "reason", "lastOk", "canaryAt", "on", "left", "until", "back"]);
        assert!(v["problem"].is_null() && v["health"]["canaryAt"].is_null());
    }

    #[test]
    fn the_second_page_helps_out_and_reads_as_degraded() {
        let w = World::new("fallback");
        let fake = Fake::new(vec![ok(&html(&data(vec![albums(4), moods(5)]))), ok(NEW_RELEASES)]);
        let a = w.discover(&fake);
        assert_eq!(*lock(&fake.seen), PAGES);
        assert_eq!((a.albums.unwrap().title.as_str(), a.videos.unwrap().title.as_str(), a.moods.len()), ("A Shelf", "Music videos", 5));
        assert_eq!((a.problem, a.health.state, a.health.left, w.slept.load(Ordering::SeqCst)), (None, "degraded", DAILY - 2, GAP_MS));
        // No moods is degraded too, without a second read.
        let w = World::new("no-moods");
        let a = w.one(ok(&html(&data(vec![albums(3), videos(3)]))));
        assert_eq!((a.problem, a.health.state, a.moods.len()), (None, "degraded", 0));
    }

    #[test]
    fn a_cut_page_never_panics_and_reads_as_shape() {
        let bytes = EXPLORE.as_bytes();
        let end = EXPLORE.rfind("'});ytcfg").unwrap();
        for cut in (0..end).step_by(97).chain(end - 40..=end) {
            let p = judge(Ok(HttpReply { status: 200, body: bytes[..cut].to_vec() })).2;
            assert!(p.albums.is_none() && p.videos.is_none() && p.moods.is_empty(), "{cut}");
        }
        let w = World::new("cut");
        let cut = &EXPLORE[..9000];
        let a = w.discover(&Fake::new(vec![ok(cut), ok(cut)]));
        assert_eq!((a.problem, a.stale, a.albums, a.videos, a.read_at), (Some(SHAPE), true, None, None, None));
        assert_eq!((a.health.state, a.health.reason.as_deref()), ("down", Some("shape")));
    }

    #[test]
    fn a_wrong_shape_gives_nothing() {
        for v in [json!({}), json!([]), json!(null), json!("x"), data(vec![]), data(vec![json!(1), json!({ "gridRenderer": {} }), json!({ "musicCarouselShelfRenderer": [] })]),
            data(vec![shelf(ALBUMS_ID, vec![json!(null), json!({ "musicTwoRowItemRenderer": 7 }), mood("x")]), shelf(VIDEOS_ID, vec![album(&album_id(1), "x", ART)])]), data(vec![albums(2), videos(2), moods(2)])] {
            let p = read(&v);
            assert!(p.albums.is_none() && p.videos.is_none() && p.moods.is_empty(), "{v}");
        }
        // The id decides which shelf it is, never its title.
        assert!(read(&data(vec![shelf("FEmusic_other", (0..5).map(|i| album(&album_id(i), "x", ART)).collect())])).albums.is_none());
        for page in ["", "<html></html>", "initialData.push(", "initialData.push({", "initialData.push({path", "initialData.push({path:", "initialData.push({path: '\\/browse'})", "initialData.push({path: '\\/browse', data: JSON.parse('1')})", "initialData.push({:'x'})"] {
            assert!(browse_data(page.as_bytes()).is_none(), "{page}");
        }
    }

    #[test]
    fn hostile_text_ids_and_pictures_are_cleaned_or_dropped() {
        let long = "x".repeat(50_000);
        let rows = vec![
            album(&album_id(1), "A\u{202e}B\u{0007}\u{200b} \"q\" \\ 'C' \u{1f3b5}", "http://yt3.googleusercontent.com/a"),
            album(&album_id(2), &long, "https://evil.example/a.jpg"),
            album(&album_id(3), "Frame", "https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg"),
            album("OLAK5uy_../../etc/passwd/abcdefgh", "Slashes", ART),
            album("PLabcdefghijklmnopqrstuvwxyz", "Prefix", ART),
            album(&album_id(4), "\u{202e}\u{200b} ", ART),
            album(&album_id(1), "Twice", ART),
        ];
        let p = read(&data(vec![shelf(ALBUMS_ID, rows)]));
        let items = p.albums.unwrap().items;
        assert_eq!(items.iter().map(|i| i.id.clone()).collect::<Vec<_>>(), [album_id(1), album_id(2), album_id(3)]);
        assert_eq!(items[0].title, "AB \"q\" \\ 'C' \u{1f3b5}");
        assert_eq!((items[0].word, items[0].by.as_deref()), (Some("EP"), Some("A & B")));
        assert_eq!(items[1].title.len(), 100);
        assert!(items.iter().all(|i| i.thumb.is_none()), "http, a foreign host and a video frame are no album art");
        assert_eq!(p.thumb_drop, 3);
        let bad = ["abc/efghijk", "abcdefghij", "abcdefghijkl", "abcdefghi k"].iter().map(|id| video(id, "x", ART)).collect();
        assert!(read(&data(vec![shelf(VIDEOS_ID, bad)])).videos.is_none());
        let art = (0..3).map(|i| video(&format!("video{i:06}"), "x", ART)).collect();
        assert!(read(&data(vec![shelf(VIDEOS_ID, art)])).videos.unwrap().items.iter().all(|i| i.thumb.is_none()), "list art is no video frame");
        assert_eq!(read(&data(vec![shelf(MOODS_ID, vec![mood(&long), mood("a"), mood("a"), mood("b\u{2066}")])])).moods, ["x".repeat(MOOD_LEN), "a".into(), "b".into()]);
    }

    #[test]
    fn a_video_shows_only_its_own_picture() {
        let frame = |id: &str| format!("https://i.ytimg.com/vi/{id}/hqdefault.jpg");
        let rows = (0..4).map(|i| { let id = format!("video{i:06}"); video(&id, "x", &frame(if i == 1 { "othervideo1" } else { &id })) }).collect();
        let p = read(&data(vec![shelf(VIDEOS_ID, rows)]));
        let items = p.videos.unwrap().items;
        assert_eq!(items.iter().map(|i| i.thumb.is_some()).collect::<Vec<_>>(), [true, false, true, true]);
        assert_eq!((items[0].thumb.as_deref(), p.thumb_drop), (Some("https://i.ytimg.com/vi/video000000/mqdefault.jpg"), 1));
        // Its own frame is taken even when a larger picture of another video stands beside it.
        let mut row = video("video000009", "x", &frame("othervideo1"));
        row["musicTwoRowItemRenderer"]["thumbnailRenderer"]["musicThumbnailRenderer"]["thumbnail"]["thumbnails"].as_array_mut().unwrap().push(json!({ "url": frame("video000009"), "width": 100 }));
        assert_eq!(cover(&row, Kind::Video, &mut 0).unwrap().thumb.as_deref(), Some("https://i.ytimg.com/vi/video000009/mqdefault.jpg"));
    }

    #[test]
    fn a_line_in_another_language_gives_no_word_and_no_name() {
        let line = |kind: Kind, text: &str| { let (word, by) = subtitle(kind, Some(&json!([{ "text": text }]))); (word, by.and_then(|b| b.as_str().map(str::to_string))) };
        let name = |s: &str| Some(s.to_string());
        for text in ["\u{c1}lbum \u{2022} A & B", "Sencillo \u{2022} A & B", "\u{30a2}\u{30eb}\u{30d0}\u{30e0} \u{2022} A & B", "A & B", "album \u{2022} A", "\u{2022} A", ""] {
            assert_eq!(line(Kind::Album, text), (None, None), "{text}");
        }
        for text in ["Someone \u{2022} 45 mil visualizaciones", "Video musical \u{2022} Someone \u{2022} 45 mil vistas", "\u{52d5}\u{753b} \u{2022} Someone", "Someone", "45K views", ""] {
            assert_eq!(line(Kind::Video, text), (None, None), "{text}");
        }
        assert_eq!(line(Kind::Album, "Single \u{2022} A & B"), (Some("Single"), name("A & B")));
        assert_eq!(line(Kind::Album, "Album \u{2022} 2026 \u{2022} A"), (Some("Album"), name("A")));
        assert_eq!(line(Kind::Video, "Someone \u{2022} 45K views"), (None, name("Someone")));
        assert_eq!(line(Kind::Video, "Someone \u{2022} 1 view"), (None, name("Someone")));
        // The cover itself stays, with its name and picture.
        let mut row = album(&album_id(1), "T", ART);
        row["musicTwoRowItemRenderer"]["subtitle"] = json!({ "runs": [ { "text": "\u{c1}lbum" }, { "text": " \u{2022} " }, { "text": "A" } ] });
        let item = cover(&row, Kind::Album, &mut 0).unwrap();
        assert_eq!((item.title.as_str(), item.word, item.by, item.thumb.is_some()), ("T", None, None, true));
    }

    #[test]
    fn deep_json_bad_escapes_and_many_pushes_end_quietly() {
        let deep = format!("{}{}", "\\x5b".repeat(50_000), "\\x5d".repeat(50_000));
        for text in [deep.as_str(), "\\x7b\\x2", "\\u12", "\\", "\\xzz", "\\u{7b}", "\\x22\\ud800\\x22 x", "\u{0}"] {
            assert!(browse_data(push("\\/browse", text).as_bytes()).is_none());
        }
        // A lone surrogate inside the JSON itself is refused by the JSON reader.
        assert!(browse_data(push("\\/browse", "\\x22\\\\ud800\\x22").as_bytes()).is_none());
        assert!(browse_data(b"initialData.push({path: '\\/browse', data: '\x22\xff\xfe\x22'});").is_none());
        // Only the first ten push calls are looked at.
        let good = push("\\/browse", &escaped(&json!({ "ok": 1 })));
        assert!(browse_data(format!("{}{good}", push("\\/guide", "x").repeat(9)).as_bytes()).is_some());
        assert!(browse_data(format!("{}{good}", push("\\/guide", "x").repeat(10)).as_bytes()).is_none());
        // Shapes that would cost a square of the page's size in a scanner that goes back.
        let start = std::time::Instant::now();
        for text in ["initialData.push(".repeat(100_000), "initialData.push({path: '".repeat(80_000), format!("initialData.push({{a: {}", "(".repeat(2_000_000)), "initialData.push({a:1,".to_string() + &"b:'\\',".repeat(300_000)] {
            assert!(browse_data(text.as_bytes()).is_none());
        }
        assert!(start.elapsed() < Duration::from_secs(20), "{:?}", start.elapsed());
    }

    #[test]
    fn the_escape_table() {
        let good: [(&str, &str); 14] = [("a\\x7bb", "a{b"), ("\\xe9", "\u{e9}"), ("\\u00e9\\u2022", "\u{e9}\u{2022}"), ("\\ud83c\\udfb5", "\u{1f3b5}"), ("\\ud83c", "\u{fffd}"), ("\\udfb5x", "\u{fffd}x"),
            ("\\ud83c\\u0041", "\u{fffd}A"), ("\\ud83c\\ud83c\\udfb5", "\u{fffd}\u{1f3b5}"), ("\\n\\r\\t\\b\\f\\v\\0", "\n\r\t\u{8}\u{c}\u{b}\0"), ("\\/\\\\\\'\\\"", "/\\'\""), ("\\q", "q"), ("\\\u{e9}", "\u{e9}"), ("\u{1f3b5}", "\u{1f3b5}"), ("\\x5cx41", "\\x41")];
        for (raw, text) in good {
            let got = unescape(raw.as_bytes()).unwrap();
            assert_eq!(String::from_utf8(got.clone()).unwrap(), text, "{raw}");
            assert!(got.len() <= raw.len());
        }
        for raw in ["\\", "\\x", "\\x2", "\\x2g", "\\u", "\\u004", "\\u00g0", "\\u{41}", "a\\x+1"] { assert_eq!(unescape(raw.as_bytes()), None, "{raw}"); }
    }

    #[test]
    fn shelves_and_moods_are_capped() {
        let p = read(&data(vec![albums(40), videos(40), moods(90)]));
        assert_eq!((p.albums.unwrap().items.len(), p.videos.unwrap().items.len(), p.moods.len()), (24, 24, 60));
    }

    #[test]
    fn a_page_over_the_cap_is_shape_and_one_that_stops_is_down() {
        struct Stops;
        impl std::io::Read for Stops { fn read(&mut self, _: &mut [u8]) -> std::io::Result<usize> { Err(std::io::ErrorKind::TimedOut.into()) } }
        let page = |status, text: &str, limit| super::super::page_reply(status, &mut text.as_bytes(), limit).map(|r| (r.status, r.body.len()));
        assert_eq!(page(200, "12345", 5), Ok((200, 5)));
        assert_eq!(page(200, "123456", 5), Ok((598, 0)));
        assert_eq!(page(429, "a long page", 5), Ok((429, 0)), "a refusal keeps its own status however long its page is");
        assert_eq!(super::super::page_reply(200, &mut Stops, 5).map(|r| r.status), Err(true));
        let w = World::new("big");
        let fake = Fake::new(vec![status(598)]);
        assert_eq!((w.discover(&fake).problem, fake.calls(), w.health().reason.as_deref()), (Some(SHAPE), 1, Some("shape")));
    }

    #[test]
    fn a_failed_read_is_down_at_once_and_the_last_good_shelves_stay() {
        let cases: [(&str, Result<HttpReply, bool>, &str, &str); 5] = [("500", status(500), DOWN, "down"), ("lost", Err(true), DOWN, "down"), ("404", status(404), DOWN, "refused"), ("302", status(302), DOWN, "refused"), ("598", status(598), SHAPE, "shape")];
        for (name, bad, problem, reason) in cases {
            let mut w = World::new(&format!("down-{name}"));
            let good = w.one(ok(EXPLORE));
            w.later(KEEP_S);
            let a = w.one(bad);
            assert_eq!((a.problem, a.stale, a.health.state, a.health.reason.as_deref()), (Some(problem), true, "down", Some(reason)), "{name}");
            assert_eq!((&a.albums, &a.videos, &a.moods, a.read_at), (&good.albums, &good.videos, &good.moods, good.read_at), "{name}");
            w.restart();
            let b = w.quiet();
            assert_eq!((&b.albums, &b.videos, &b.moods, b.read_at, b.stale, b.problem), (&good.albums, &good.videos, &good.moods, good.read_at, true, Some(problem)), "{name}");
            // Back after a good read, on the same day.
            w.later(RETRY_S);
            let c = w.one(ok(EXPLORE));
            assert_eq!((c.problem, c.stale, c.health.state, c.health.reason, c.health.back), (None, false, "ok", None, Some(w.now())), "{name}");
        }
    }

    #[test]
    fn a_tampered_last_good_file_is_checked_again() {
        let mut w = World::new("tamper");
        w.one(ok(EXPLORE));
        let path = w.dir.join(LAST_NAME);
        let good: Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        let mut show = |v: &Value| { std::fs::write(&path, v.to_string()).unwrap(); w.restart(); read_last(&w.dir, w.now()) };
        assert_eq!(show(&good).unwrap().albums.items.len(), 5);
        let mut v = good.clone();
        v["albums"]["items"][0]["id"] = json!("PL_not_an_album_id_at_all");
        v["albums"]["items"][1]["thumb"] = json!("https://evil.example/x.jpg");
        v["albums"]["items"][2]["title"] = json!("a\u{202e}b");
        v["albums"]["items"][2]["word"] = json!("<b>");
        v["moods"][0] = json!({ "x": 1 });
        v["videos"]["items"][0]["thumb"] = v["videos"]["items"][1]["thumb"].clone();
        let last = show(&v).unwrap();
        assert_eq!((last.albums.items.len(), &last.albums.items[0].thumb, last.albums.items[1].title.as_str(), last.albums.items[1].word, last.moods.len()), (4, &None, "ab", None, 11));
        assert_eq!(last.videos.items.iter().map(|i| i.thumb.is_some()).collect::<Vec<_>>(), [false, true, true, true, true], "another video's picture is dropped");
        let set = |key: &str, to: Value| { let mut v = good.clone(); v[key] = to; v };
        for (name, v) in [("version", set("v", json!(2))), ("time", set("readAt", json!(t0() + 999_999))), ("no time", set("readAt", json!("x"))), ("shelf", set("videos", json!([]))), ("size", set("pad", json!("x".repeat(LAST_MAX as usize))))] {
            assert_eq!(show(&v), None, "{name}");
        }
        std::fs::write(&path, b"{\"v\":1,").unwrap();
        w.restart();
        let a = w.one(status(500));
        assert_eq!((a.albums, a.videos, a.read_at, a.stale, a.problem), (None, None, None, true, Some(DOWN)));
    }

    #[test]
    fn an_answer_is_kept_six_hours_and_over_a_restart() {
        let mut w = World::new("keep");
        let first = w.one(ok(EXPLORE));
        w.later(KEEP_S - 1);
        assert_eq!(w.quiet(), first);
        w.restart();
        assert_eq!(w.quiet(), first);
        w.later(1);
        let fake = Fake::new(vec![ok(EXPLORE)]);
        assert_eq!((w.discover(&fake).read_at, fake.calls()), (Some(t0() + KEEP_S), 1));
    }

    #[test]
    fn the_days_budget_and_the_wait_after_a_failure() {
        let w = World::new("budget");
        for used in 1..=DAILY {
            assert_eq!(w.one(status(500)).health.left, DAILY - used);
            w.later(RETRY_S - 1);
            assert_eq!(w.quiet().problem, Some(DOWN));
            w.later(1);
        }
        let a = w.quiet();
        assert_eq!((a.problem, a.stale, a.health.left), (Some(SPENT), true, 0));
        w.later(86_400);
        assert_eq!(w.one(ok(EXPLORE)).health.left, DAILY - 1);
        // The second page needs a read of its own: without one the state is left as it was.
        let w = World::new("budget-second");
        std::fs::create_dir_all(&w.dir).unwrap();
        write_saved(&w.dir, &Saved { day: pacific_day(t0()), used: DAILY - 1, ..Saved::default() }).unwrap();
        let a = w.one(ok(&html(&data(vec![albums(4)]))));
        assert_eq!((a.problem, a.health.state, a.health.left), (Some(SPENT), "ok", 0));
    }

    #[test]
    fn a_read_that_never_left_the_machine_changes_nothing() {
        let w = World::new("unsent");
        let a = w.one(Err(false));
        assert_eq!((a.problem, a.stale, a.health.state, a.health.left, a.health.since), (Some(DOWN), true, "ok", DAILY, None));
        w.later(UNSENT_S - 1);
        assert_eq!(w.quiet().problem, Some(DOWN));
        w.later(1);
        assert_eq!(w.one(ok(EXPLORE)).problem, None);
        // The first page went out and counts; the second did not.
        let w = World::new("unsent-second");
        let a = w.discover(&Fake::new(vec![ok(&html(&data(vec![albums(4)]))), Err(false)]));
        assert_eq!((a.problem, a.health.state, a.health.left), (Some(DOWN), "ok", DAILY - 1));
        w.later(RETRY_S - 1);
        assert_eq!(w.quiet().problem, Some(DOWN));
    }

    #[test]
    fn a_429_rests_an_hour() {
        let w = World::new("rest");
        let a = w.one(status(429));
        assert_eq!((a.problem, a.stale, a.health.state, a.health.until), (Some(LIMITED), true, "limited", Some(t0() + REST_S)));
        w.later(REST_S - 1);
        assert_eq!(w.quiet().problem, Some(LIMITED));
        w.later(1);
        assert_eq!(w.health().state, "ok");
        // A rest in the middle of an outage ends as down, not as working.
        assert_eq!(w.one(status(500)).health.state, "down");
        w.later(RETRY_S);
        assert_eq!(w.one(status(429)).health.state, "limited");
        w.later(REST_S);
        assert_eq!((w.health().state, w.health().reason.as_deref()), ("down", Some("down")));
        assert!(w.one(ok(EXPLORE)).health.back.is_some());
    }

    #[test]
    fn off_refuses_every_read_and_is_kept() {
        let mut w = World::new("off");
        let good = w.one(ok(EXPLORE));
        let h = w.run(&Fake::new(vec![]), |c| set_on_with(c, false)).unwrap();
        assert_eq!((h.state, h.on), ("off", false));
        assert_eq!(w.quiet().problem, Some(OFF), "a young answer is marked too");
        w.later(KEEP_S * 2);
        w.restart();
        let a = w.quiet();
        assert_eq!((a.problem, a.stale, a.albums, a.health.state), (Some(OFF), true, good.albums, "off"));
        assert!(w.run(&Fake::new(vec![]), |c| set_on_with(c, true)).unwrap().on);
        assert_eq!(w.one(ok(EXPLORE)).problem, None);
    }

    /// The first page lacks a shelf, so a second read is due; Off is pressed while the first is out, or during the wait.
    #[test]
    fn off_during_a_read_or_the_wait_stops_the_second_page() {
        struct OffMeanwhile<'a> { w: &'a World, inner: Fake }
        impl Http for OffMeanwhile<'_> {
            fn post_form(&self, _: &str, _: &[(&str, &str)], _: Duration) -> Result<HttpReply, ()> { Err(()) }
            fn get(&self, _: &str, _: &str, _: u64, _: Duration) -> Result<HttpReply, ()> { Err(()) }
            fn get_page(&self, url: &str, limit: u64, timeout: Duration) -> Result<HttpReply, bool> {
                self.w.run(&Fake::new(vec![]), |c| set_on_with(c, false)).unwrap();
                self.inner.get_page(url, limit, timeout)
            }
        }
        let first = || Fake::new(vec![ok(&html(&data(vec![albums(4)])))]);
        let check = |w: &World, a: DiscoverAnswer, seen: &Fake| {
            assert_eq!(*lock(&seen.seen), [PAGES[0]], "nothing goes out after Off");
            assert_eq!((a.problem, a.stale, a.health.state, a.health.on, a.health.left), (Some(OFF), true, "off", false, DAILY - 1), "only the page that went out counts");
            let s = w.saved();
            assert_eq!((s.used, s.state.as_str(), s.next_at), (1, "ok", 0), "a read that was stopped is no failure");
            // On again: it reads at once.
            assert!(w.run(&Fake::new(vec![]), |c| set_on_with(c, true)).unwrap().on);
            assert_eq!(w.one(ok(EXPLORE)).problem, None);
        };
        let w = World::new("off-in-read");
        let http = OffMeanwhile { w: &w, inner: first() };
        let a = w.discover(&http);
        check(&w, a, &http.inner);

        let w = World::new("off-in-wait");
        let fake = first();
        let now = || w.ms.load(Ordering::SeqCst);
        let sleep = |ms: u64| {
            assert_eq!(ms, GAP_MS);
            w.later(1);
            w.run(&Fake::new(vec![]), |c| set_on_with(c, false)).unwrap();
            w.later(1);
        };
        let a = discover_with(&Ctx { http: &fake, dir: &w.dir, now_ms: &now, sleep_ms: &sleep, engine: &w.engine });
        check(&w, a, &fake);
    }

    #[test]
    fn a_state_file_that_cannot_be_trusted_is_off_until_the_switch_writes_it() {
        let w = World::new("broken");
        std::fs::create_dir_all(&w.dir).unwrap();
        let path = w.dir.join(FILE_NAME);
        for bad in ["", "[]", "{\"v\":1,\"on\":tr", "{\"v\":1}", "{\"v\":2,\"on\":true}", "{\"v\":1,\"on\":true,\"used\":\"many\"}", &format!("{{\"v\":1,\"on\":true,\"pad\":\"{}\"}}", "x".repeat(5000))] {
            std::fs::write(&path, bad).unwrap();
            let a = w.quiet();
            assert_eq!((a.problem, a.health.state, a.health.on, a.health.reason.as_deref()), (Some(OFF), "off", false, Some("file")), "{bad}");
            assert_eq!(std::fs::read_to_string(&path).unwrap(), bad, "reading never writes");
            assert_eq!(w.run(&Fake::new(vec![]), |c| set_on_with(c, true)).unwrap().state, "ok", "{bad}");
        }
        std::fs::write(&path, json!({ "v": 1, "on": true, "state": "melting", "reason": "because", "since": t0() + 999_999, "nextAt": t0() + 999_999, "used": 500, "day": pacific_day(t0()) }).to_string()).unwrap();
        let s = w.saved();
        assert_eq!((s.state.as_str(), s.reason.as_str(), s.since, s.next_at, s.used), ("ok", "", 0, 0, DAILY));
    }

    #[test]
    fn a_file_that_goes_bad_during_a_read_is_left_for_the_switch() {
        struct Breaks(std::path::PathBuf);
        impl Http for Breaks {
            fn post_form(&self, _: &str, _: &[(&str, &str)], _: Duration) -> Result<HttpReply, ()> { Err(()) }
            fn get(&self, _: &str, _: &str, _: u64, _: Duration) -> Result<HttpReply, ()> { Err(()) }
            fn get_page(&self, _: &str, _: u64, _: Duration) -> Result<HttpReply, bool> { std::fs::write(&self.0, "junk").unwrap(); ok(EXPLORE) }
        }
        let w = World::new("goes-bad");
        let path = w.dir.join(FILE_NAME);
        let a = w.discover(&Breaks(path.clone()));
        assert_eq!((a.problem, a.health.reason.as_deref(), std::fs::read_to_string(path).unwrap().as_str()), (Some(OFF), Some("file"), "junk"));
    }

    #[test]
    fn log_lines_never_carry_titles_ids_or_addresses() {
        let w = World::new("log");
        w.one(ok(EXPLORE));
        w.later(KEEP_S);
        w.one(status(500));
        w.later(RETRY_S);
        w.one(ok(EXPLORE));
        w.run(&Fake::new(vec![]), |c| set_on_with(c, false)).unwrap();
        assert_eq!(ylog::test_lines(), [
            "music-search-ok none music-discover 200 0\n", "music-discover albums=5 videos=5 moods=12 thumb-drop=0\n",
            "music-search-failed down music-discover 500 0\n", "music-down down music-discover 0 0\n",
            "music-search-ok none music-discover 200 0\n", "music-discover albums=5 videos=5 moods=12 thumb-drop=0\n", "music-back none music-discover 0 0\n",
            "music-off none music-discover 0 0\n",
        ]);
    }

    #[test]
    fn the_real_read_is_anonymous_and_follows_no_redirect() {
        use std::io::{BufRead, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/explore", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let mut asked = Vec::new();
            for head in ["302 Found\r\nLocation: /elsewhere\r\nSet-Cookie: a=b; Path=/", "200 OK"] {
                let (mut stream, _) = listener.accept().unwrap();
                let lines: Vec<String> = std::io::BufReader::new(stream.try_clone().unwrap()).lines().map(Result::unwrap).take_while(|l| !l.is_empty()).collect();
                write!(stream, "HTTP/1.1 {head}\r\nContent-Length: 2\r\nConnection: close\r\n\r\nhi").unwrap();
                asked.push(lines);
            }
            asked
        });
        let get = || super::super::RealHttp.get_page(&url, PAGE_MAX, TIMEOUT).map(|r| (r.status, r.body.len()));
        assert_eq!((get(), get()), (Ok((302, 0)), Ok((200, 2))));
        for lines in server.join().unwrap() {
            assert_eq!(lines[0], "GET /explore HTTP/1.1");
            assert!(lines.contains(&format!("User-Agent: {}", super::super::music_search::USER_AGENT)), "{lines:?}");
            for line in &lines[1..] {
                let name = line.split(':').next().unwrap_or("").to_ascii_lowercase();
                assert!(["host", "user-agent", "accept", "accept-encoding"].contains(&name.as_str()), "{line}");
            }
        }
    }

    #[test]
    fn the_commands_check_the_window_label() {
        let whole = include_str!("discover.rs").replace("\r\n", "\n");
        let marker = ["// ---- ", "commands ----"].concat();
        let source = whole.rsplit_once(marker.as_str()).unwrap().1;
        let attribute = ["#[tauri", "::command]"].concat();
        let parts = source.split(attribute.as_str()).skip(1).collect::<Vec<_>>();
        assert_eq!(parts.len(), 3);
        for part in parts {
            let body: String = part.lines().skip(1).take(3).collect::<Vec<_>>().join("\n");
            assert!(body.contains("super::require(&window)?"), "{body}");
        }
    }
}

// ---- commands -------------------------------------------------------------------------------

use super::music_search::now_ms;
use tauri::Manager;
use tauri::WebviewWindow;

static ENGINE: std::sync::OnceLock<Engine> = std::sync::OnceLock::new();

/// Runs one step with the real network, clock and folder, off the async thread. A clock that reads 0 is no clock:
/// nothing runs.
async fn with_real<R: Send + 'static>(window: &WebviewWindow, f: impl FnOnce(&Ctx) -> R + Send + 'static) -> Result<R, String> {
    let dir = window.app_handle().path().app_config_dir().map_err(|_| FAILED.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        if now_ms() == 0 { return Err(FAILED.to_string()) }
        let sleep = |ms: u64| std::thread::sleep(Duration::from_millis(ms));
        Ok(f(&Ctx { http: &super::RealHttp, dir: &dir, now_ms: &now_ms, sleep_ms: &sleep, engine: ENGINE.get_or_init(Engine::new) }))
    }).await.map_err(|_| FAILED.to_string())?
}

/// The new albums, the new music videos and the moods. A failed read is an answer with a `problem`, never an error.
#[tauri::command]
pub async fn wall2_ytmusic_discover(window: WebviewWindow) -> Result<DiscoverAnswer, String> {
    super::require(&window)?;
    with_real(&window, discover_with).await
}

/// Discover's health. Reads the state file only.
#[tauri::command]
pub async fn wall2_ytmusic_discover_health(window: WebviewWindow) -> Result<MusicHealth, String> {
    super::require(&window)?;
    with_real(&window, health_with).await
}

/// Turns Discover on or off; off is kept in the state file and refuses every read.
#[tauri::command]
pub async fn wall2_ytmusic_discover_set_on(window: WebviewWindow, on: bool) -> Result<MusicHealth, String> {
    super::require(&window)?;
    with_real(&window, move |ctx| set_on_with(ctx, on).map_err(str::to_string)).await?
}
