//! YouTube Music search: one anonymous call to YouTube Music's own search (no cookie, no visitor id, no token,
//! no key), read through a strict allow list that keeps only YouTube Music's own playlists (`RDCLAK5uy_`) and
//! albums (`OLAK5uy_`). The call has its own budget (20 an hour, 60 a Pacific day, 2 s apart, one at a time, a
//! day's memory per kind and words), its own state file, a daily check and an off switch kept natively. Every
//! call ends in one outcome word, and a run of bad outcomes marks the search down, so a change on YouTube's side
//! never breaks it silently. Logs carry fixed words and counts only: never words searched for, ids or titles.
//!
//! Everything before the `commands` marker is plain Rust over a folder, a clock, a sleeper and `Http`, so every
//! path runs in a test with a temporary folder and no network.

use super::{check_query, clean_text, lock, pacific_day, thumb_kind, valid_found_list, Cache, Http, HttpReply, ThumbKind, DOWN, FAILED, GOOGLE_IMAGE_HOSTS, INVALID};
use crate::wall2_youtube_log::{self as ylog, CountEvent, Event, Key, Reason};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::io::Read;
use std::path::Path;
use std::sync::Mutex;
use std::time::Duration;

/// The one address called. Fixed: nothing from the page or the answer ever changes it.
const URL: &str = "https://music.youtube.com/youtubei/v1/search?alt=json&prettyPrint=false";
pub(super) const USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:88.0) Gecko/20100101 Firefox/88.0";
/// Every header the call sets. No Cookie, no Authorization, no visitor id and no key, by construction.
pub(super) const HEADERS: [(&str, &str); 3] = [("Content-Type", "application/json"), ("Origin", "https://music.youtube.com"), ("User-Agent", USER_AGENT)];
/// The largest answer read (a full answer is about 220 KB); a longer one is status 598 and never parsed.
const BODY_MAX: u64 = 2 * 1024 * 1024;
/// The whole call, connection to last byte.
const TIMEOUT: Duration = Duration::from_secs(8);
const GAP_MS: u64 = 2000;
const HOURLY: u32 = 20;
const DAILY: u32 = 60;
const TTL: u64 = 24 * 3600;
const MAX_KEYS: usize = 100;
const MAX_ROWS: usize = 20;
/// How long calls rest after YouTube answers 429.
const REST_S: u64 = 3600;
/// While down, a search still tries at most this often.
const PROBE_S: u64 = 3600;
/// `down` outcomes mark the search down when they repeat this many times over at least `DOWN_SPAN_S`.
const DOWN_REPEATS: u32 = 3;
const DOWN_SPAN_S: u64 = 600;
/// `shape` or `refused` this many times in a row marks the search down.
const STREAK_DOWN: u32 = 2;
/// The daily check's words: a search whose answer has held YouTube Music's own lists with covers.
const CANARY_QUERY: &str = "Electronic Euphoria";
const FILE_NAME: &str = "yt-music-search.json";
const FILE_MAX: u64 = 4096;
pub(super) const FUTURE_S: u64 = 3600;
const OWN_PREFIX: &str = "RDCLAK5uy_";
pub(super) const ALBUM_PREFIX: &str = "OLAK5uy_";
/// The section and item shapes the parser reads; any other is counted as unknown (its name is never logged).
const SECTIONS: [&str; 3] = ["musicShelfRenderer", "musicCardShelfRenderer", "itemSectionRenderer"];
const MESSAGES: [&str; 3] = ["messageRenderer", "didYouMeanRenderer", "showingResultsForRenderer"];
const LIST_ITEM: &str = "musicResponsiveListItemRenderer";
/// Subtitle words that name what a row is, never who made it.
pub(super) const TYPE_WORDS: [&str; 10] = ["Playlist", "Album", "Single", "EP", "Song", "Video", "Artist", "Episode", "Podcast", "Profile"];

pub(super) const OFF: &str = "off";
pub(super) const SPENT: &str = "spent";
pub(super) const LIMITED: &str = "limited";
pub(super) const SHAPE: &str = "shape";

/// What is searched for: `all` (top result and shelves, Watch), `featured` (YouTube Music's own playlists) or `albums`.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Kind { All, Featured, Albums }
impl Kind {
    fn parse(word: &str) -> Option<Self> {
        match word { "all" => Some(Self::All), "featured" => Some(Self::Featured), "albums" => Some(Self::Albums), _ => None }
    }
    fn word(self) -> &'static str { match self { Self::All => "all", Self::Featured => "featured", Self::Albums => "albums" } }
    /// ytmusicapi's fixed filter values, sent as they are (the `%3D` included).
    fn params(self) -> Option<&'static str> {
        match self { Self::All => None, Self::Featured => Some("EgeKAQQoADgBagwQDhAKEAMQBBAJEAU%3D"), Self::Albums => Some("EgWKAQIYAWoMEA4QChADEAQQCRAF") }
    }
    fn log(self) -> CountEvent { match self { Self::All => CountEvent::MusicAll, Self::Featured => CountEvent::MusicFeatured, Self::Albums => CountEvent::MusicAlbums } }
}

/// One kept row, as the page gets it.
#[derive(Debug, Serialize, Clone, PartialEq)]
pub struct MusicRow { kind: &'static str, id: String, title: String, by: Option<String>, count: Option<u64>, year: Option<u16>, thumb: Option<String> }

// ---- the parser -------------------------------------------------------------------------------

#[derive(Debug, Default)]
struct Parsed {
    rows: Vec<MusicRow>,
    /// Result rows in the answer (list items and the top result card).
    raw: u32,
    /// Rows with a title, a browse id or a video id: rows the parser understood, kept or not.
    known: u32,
    /// Rows read in full whose list is simply not YouTube Music's own: only the id's prefix kept them out.
    foreign: u32,
    unknown: u32,
    thumb_drop: u32,
    /// The answer has the fixed root path.
    root: bool,
    /// An `itemSectionRenderer` was there (with no rows, that is YouTube's "no results").
    item_section: bool,
    drops: Vec<(&'static str, String)>,
}

fn parse(answer: &Value) -> Parsed {
    let mut p = Parsed::default();
    let Some(sections) = answer.pointer("/contents/tabbedSearchResultsRenderer/tabs/0/tabRenderer/content/sectionListRenderer/contents").and_then(Value::as_array) else { return p };
    p.root = true;
    for section in sections.iter().take(100) {
        let Some(obj) = section.as_object() else { p.unknown += 1; continue };
        for (name, body) in obj {
            match name.as_str() {
                "musicCardShelfRenderer" => { card(body, &mut p); items(body.get("contents"), &mut p); }
                "itemSectionRenderer" => { p.item_section = true; items(body.get("contents"), &mut p); }
                n if SECTIONS.contains(&n) => items(body.get("contents"), &mut p),
                _ => p.unknown += 1,
            }
        }
    }
    p
}

fn items(list: Option<&Value>, p: &mut Parsed) {
    for item in list.and_then(Value::as_array).into_iter().flatten().take(100) {
        let Some(obj) = item.as_object() else { p.unknown += 1; continue };
        for (name, body) in obj {
            match name.as_str() {
                LIST_ITEM => list_item(body, p),
                n if MESSAGES.contains(&n) => {}
                _ => p.unknown += 1,
            }
        }
    }
}

/// The list id a row stands for: `VL` plus a YouTube Music list or album id, else an album's id on its play button.
fn list_id(browse: Option<&str>, play_list: Option<&str>) -> Option<(&'static str, String)> {
    if let Some(list) = browse.and_then(|b| b.strip_prefix("VL")).filter(|l| valid_found_list(l)) {
        if list.starts_with(OWN_PREFIX) { return Some(("playlist", list.to_string())) }
        if list.starts_with(ALBUM_PREFIX) { return Some(("album", list.to_string())) }
    }
    play_list.filter(|id| id.starts_with(ALBUM_PREFIX) && valid_found_list(id)).map(|id| ("album", id.to_string()))
}

/// A row with a title and a well formed list id that has some other prefix: a list the wall does not show, not a broken row.
fn is_foreign(title: Option<&Value>, browse: Option<&str>, play_list: Option<&str>) -> bool {
    let list = browse.and_then(|b| b.strip_prefix("VL")).filter(|l| valid_found_list(l)).or_else(|| play_list.filter(|l| valid_found_list(l)));
    list.is_some_and(|l| !l.starts_with(OWN_PREFIX) && !l.starts_with(ALBUM_PREFIX)) && clean_text(title, 100).is_some()
}

fn list_item(m: &Value, p: &mut Parsed) {
    p.raw += 1;
    let title = m.pointer("/flexColumns/0/musicResponsiveListItemFlexColumnRenderer/text/runs/0/text");
    let browse = m.pointer("/navigationEndpoint/browseEndpoint/browseId").and_then(Value::as_str);
    let play = m.pointer("/overlay/musicItemThumbnailOverlayRenderer/content/musicPlayButtonRenderer/playNavigationEndpoint");
    let video = play.and_then(|e| e.pointer("/watchEndpoint/videoId")).and_then(Value::as_str);
    let play_list = play.and_then(|e| e.pointer("/watchPlaylistEndpoint/playlistId")).and_then(Value::as_str);
    if title.and_then(Value::as_str).is_some() || browse.is_some() || video.is_some() { p.known += 1; }
    let Some((kind, id)) = list_id(browse, play_list) else { p.foreign += u32::from(is_foreign(title, browse, play_list)); return };
    let Some(title) = clean_text(title, 100) else { return };
    let (by, count, year) = subtitle(m.pointer("/flexColumns/1/musicResponsiveListItemFlexColumnRenderer/text/runs"));
    let thumb = picture(m.pointer("/thumbnail/musicThumbnailRenderer/thumbnail/thumbnails"), p);
    keep(p, MusicRow { kind, id, title, by, count, year, thumb });
}

/// The top result card: the same id rules on its title's browse id and its play button.
fn card(c: &Value, p: &mut Parsed) {
    p.raw += 1;
    let run = c.pointer("/title/runs/0");
    let title = run.and_then(|r| r.get("text"));
    let browse = run.and_then(|r| r.pointer("/navigationEndpoint/browseEndpoint/browseId")).and_then(Value::as_str);
    let play_list = c.pointer("/thumbnailOverlay/musicItemThumbnailOverlayRenderer/content/musicPlayButtonRenderer/playNavigationEndpoint/watchPlaylistEndpoint/playlistId").and_then(Value::as_str);
    if title.and_then(Value::as_str).is_some() || browse.is_some() { p.known += 1; }
    let Some((kind, id)) = list_id(browse, play_list) else { p.foreign += u32::from(is_foreign(title, browse, play_list)); return };
    let Some(title) = clean_text(title, 100) else { return };
    let (by, count, year) = subtitle(c.pointer("/subtitle/runs"));
    let thumb = picture(c.pointer("/thumbnail/musicThumbnailRenderer/thumbnail/thumbnails"), p);
    keep(p, MusicRow { kind, id, title, by, count, year, thumb });
}

fn keep(p: &mut Parsed, row: MusicRow) {
    if p.rows.len() < MAX_ROWS && !p.rows.iter().any(|r| r.id == row.id) { p.rows.push(row); }
}

/// `12 songs` (commas allowed, at most five digits) as a number.
fn song_count(text: &str) -> Option<u64> {
    let n = text.strip_suffix(" songs").or_else(|| text.strip_suffix(" song"))?;
    if !n.bytes().all(|b| b.is_ascii_digit() || b == b',') || n.starts_with(',') { return None }
    let digits: String = n.chars().filter(|c| *c != ',').collect();
    if !(1..=5).contains(&digits.len()) { return None }
    digits.parse().ok()
}

pub(super) fn year_of(text: &str) -> Option<u16> {
    (text.len() == 4 && text.bytes().all(|b| b.is_ascii_digit()) && (text.starts_with("19") || text.starts_with("20"))).then(|| text.parse().ok()).flatten()
}

/// From the subtitle runs: who made it (the first run that is not a separator, a type word, a count or a year),
/// the song count and the year. Nothing else is read.
fn subtitle(runs: Option<&Value>) -> (Option<String>, Option<u64>, Option<u16>) {
    let (mut by, mut count, mut year) = (None, None, None);
    for run in runs.and_then(Value::as_array).into_iter().flatten().take(12) {
        let Some(text) = run.get("text").and_then(Value::as_str) else { continue };
        let t = text.trim();
        if t.is_empty() || matches!(t, "\u{2022}" | "," | "&") || TYPE_WORDS.contains(&t) { continue }
        if let Some(n) = song_count(t) { count.get_or_insert(n); continue }
        if let Some(y) = year_of(t) { year.get_or_insert(y); continue }
        if by.is_none() { by = clean_text(run.get("text"), 100); }
    }
    (by, count, year)
}

/// The largest picture `thumb_kind` keeps as list art (a Music list's `s_p` square or a Google image host).
/// When the row had pictures and none is kept, the drop is counted and its shape noted for one fixed-word log line.
fn picture(list: Option<&Value>, p: &mut Parsed) -> Option<String> {
    let mut urls: Vec<(u64, &str)> = list.and_then(Value::as_array).into_iter().flatten().take(10)
        .filter_map(|t| Some((t.get("width").and_then(Value::as_u64).unwrap_or(0), t.get("url")?.as_str()?))).collect();
    urls.sort_by(|a, b| b.0.cmp(&a.0));
    let kept = urls.iter().find_map(|(_, u)| thumb_kind(u).filter(|(k, _)| matches!(k, ThumbKind::Sp | ThumbKind::Gu)).map(|(_, rebuilt)| rebuilt));
    if kept.is_none() {
        if let Some((_, url)) = urls.first() {
            p.thumb_drop += 1;
            let rest = url.strip_prefix("https://").unwrap_or("");
            let (host, tail) = rest.split_once('/').unwrap_or((rest, ""));
            let host = if host == "i.ytimg.com" { "ytimg" } else { GOOGLE_IMAGE_HOSTS.iter().copied().find(|h| *h == host).unwrap_or("other") };
            let seg = ylog::drop_seg(tail.split(['/', '?', '#']).next().unwrap_or(""));
            if p.drops.len() < 5 && !p.drops.iter().any(|(h, s)| *h == host && *s == seg) { p.drops.push((host, seg)); }
        }
    }
    kept
}

// ---- outcomes ---------------------------------------------------------------------------------

/// Each call ends in exactly one of these.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Outcome { Ok, Empty, Shape, Limited, Refused, Down }

impl Parsed {
    /// Every row was readable and only its id's prefix kept it out.
    fn all_foreign(&self) -> bool { self.raw > 0 && self.foreign == self.raw }
}

struct Judged { outcome: Outcome, parsed: Parsed, status: u16, sent: bool, too_big: bool }

fn judge(kind: Kind, reply: Result<HttpReply, bool>) -> Judged {
    let mut j = Judged { outcome: Outcome::Down, parsed: Parsed::default(), status: 0, sent: true, too_big: false };
    let reply = match reply { Ok(r) => r, Err(sent) => { j.sent = sent; return j } };
    j.status = reply.status;
    match reply.status {
        200..=299 => {}
        429 => { j.outcome = Outcome::Limited; return j }
        598 => { j.too_big = true; return j }
        400..=499 => { j.outcome = Outcome::Refused; return j }
        _ => return j,
    }
    let Ok(answer) = serde_json::from_slice::<Value>(&reply.body) else { j.outcome = Outcome::Shape; return j };
    let p = parse(&answer);
    j.outcome = if !p.root { Outcome::Shape }
        else if p.raw == 0 { if p.item_section { Outcome::Empty } else { Outcome::Shape } }
        else if kind == Kind::All && p.known == 0 { Outcome::Shape }
        else if kind != Kind::All && p.rows.is_empty() && !p.all_foreign() { Outcome::Shape }
        else if p.rows.is_empty() { Outcome::Empty }
        else { Outcome::Ok };
    j.parsed = p;
    j
}

/// The daily check passes with one or more YouTube Music own lists that have a title, a count and a kept picture.
fn canary_passes(j: &Judged) -> bool {
    j.outcome == Outcome::Ok && j.parsed.rows.iter().any(|r| r.id.starts_with(OWN_PREFIX) && r.count.is_some() && r.thumb.is_some())
}

// ---- the state file ---------------------------------------------------------------------------

const STATES: [&str; 4] = ["ok", "degraded", "limited", "down"];
const REASONS: [&str; 4] = ["canary", "shape", "refused", "down"];

/// Kept in `yt-music-search.json`. Every value is a number or a fixed word.
#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase", default)]
struct Saved {
    v: u32,
    on: bool,
    /// The Pacific day `used` counts for.
    day: i64,
    used: u32,
    hour_at: u64,
    hour_used: u32,
    canary_day: i64,
    canary_at: u64,
    state: String,
    since: u64,
    reason: String,
    streak: u32,
    streak_of: String,
    last_ok: u64,
    back: u64,
    rest_until: u64,
    probe_at: u64,
    down_first: u64,
    down_count: u32,
    /// The file is there but could not be read or is not valid: off until the switch writes it again. Never saved.
    #[serde(skip)]
    broken: bool,
}
impl Default for Saved {
    fn default() -> Self {
        Self { v: 1, on: true, day: 0, used: 0, hour_at: 0, hour_used: 0, canary_day: 0, canary_at: 0, state: "ok".into(), since: 0, reason: String::new(),
            streak: 0, streak_of: String::new(), last_ok: 0, back: 0, rest_until: 0, probe_at: 0, down_first: 0, down_count: 0, broken: false }
    }
}
impl Saved {
    /// What a file that cannot be trusted reads as: off, so nothing is called until the switch is pressed.
    fn unreadable() -> Self { Self { on: false, broken: true, ..Self::default() } }
}

/// The file as it may be used: unknown words reset, times in the future dropped, counts capped, an ended rest over.
fn clean(mut s: Saved, now: u64) -> Saved {
    if !STATES.contains(&s.state.as_str()) { s.state = "ok".into(); s.reason.clear(); }
    if !REASONS.contains(&s.reason.as_str()) { s.reason.clear(); }
    if !matches!(s.streak_of.as_str(), "shape" | "refused") { s.streak_of.clear(); s.streak = 0; }
    let limit = now.saturating_add(FUTURE_S);
    for t in [&mut s.hour_at, &mut s.canary_at, &mut s.since, &mut s.last_ok, &mut s.back, &mut s.probe_at, &mut s.down_first] {
        if *t > limit { *t = 0; }
    }
    s.rest_until = s.rest_until.min(now.saturating_add(REST_S));
    let today = pacific_day(now);
    if s.day > today { s.day = 0; s.used = 0; }
    if s.canary_day > today { s.canary_day = 0; }
    s.used = s.used.min(DAILY);
    s.hour_used = s.hour_used.min(HOURLY);
    s.streak = s.streak.min(99);
    s.down_count = s.down_count.min(99);
    if s.state == "limited" && now >= s.rest_until { s.state = "ok".into(); s.since = s.rest_until; }
    if s.state == "down" && s.reason.is_empty() { s.reason = "down".into(); }
    s
}

/// A small file, read whole: `Ok(None)` when it is not there, `Err` when it cannot be opened or read or is over the cap.
pub(super) fn read_capped(path: &Path, max: u64) -> Result<Option<Vec<u8>>, ()> {
    let file = match std::fs::File::open(path) {
        Ok(file) => file,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err(()),
    };
    let mut bytes = Vec::new();
    if file.take(max + 1).read_to_end(&mut bytes).is_err() || bytes.len() as u64 > max { return Err(()) }
    Ok(Some(bytes))
}

/// A version 1 state file's JSON. The version and the switch must be there: without them the defaults would read as on.
pub(super) fn read_state(path: &Path, max: u64) -> Result<Option<Value>, ()> {
    let Some(bytes) = read_capped(path, max)? else { return Ok(None) };
    let value = serde_json::from_slice::<Value>(&bytes).map_err(|_| ())?;
    if value.get("v").and_then(Value::as_u64) != Some(1) || !value.get("on").is_some_and(Value::is_boolean) { return Err(()) }
    Ok(Some(value))
}

/// The state file. A missing file is a first run and reads as the defaults. One that is there but cannot be opened, is
/// over the cap or is not a version 1 state fails closed (`Saved::unreadable`): a search that was turned off never
/// turns itself back on, and no budget starts again by itself.
fn read_saved(dir: &Path, now: u64) -> Saved {
    match read_state(&dir.join(FILE_NAME), FILE_MAX) {
        Ok(None) => Saved::default(),
        Ok(Some(value)) => serde_json::from_value::<Saved>(value).map_or_else(|_| Saved::unreadable(), |s| clean(s, now)),
        Err(()) => Saved::unreadable(),
    }
}

/// Write beside the file, then rename over it, so a crash leaves the old file or the new one.
pub(super) fn write_beside(dir: &Path, name: &str, text: &str) -> Result<(), &'static str> {
    std::fs::create_dir_all(dir).map_err(|_| FAILED)?;
    let path = dir.join(name);
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, text).map_err(|_| FAILED)?;
    std::fs::rename(&tmp, &path).map_err(|_| { let _ = std::fs::remove_file(&tmp); FAILED })
}

fn write_saved(dir: &Path, s: &Saved) -> Result<(), &'static str> {
    write_beside(dir, FILE_NAME, &serde_json::to_string(s).map_err(|_| FAILED)?)
}

/// A new Pacific day starts a new day's count; an hour after the hour's first call starts a new hour.
fn roll(s: &mut Saved, now: u64) {
    let today = pacific_day(now);
    if s.day != today { s.day = today; s.used = 0; }
    if s.hour_at > now || now - s.hour_at >= 3600 { s.hour_at = now; s.hour_used = 0; }
}

/// Whether a user search may go out now.
fn gate(s: &mut Saved, now: u64) -> Result<(), &'static str> {
    if !s.on { return Err(OFF) }
    if s.state == "limited" && now < s.rest_until { return Err(LIMITED) }
    if s.state == "down" && now < s.probe_at.saturating_add(PROBE_S) { return Err(DOWN) }
    roll(s, now);
    if s.used >= DAILY { return Err(SPENT) }
    if s.hour_used >= HOURLY { return Err(LIMITED) }
    Ok(())
}

#[derive(Debug, PartialEq)]
enum Turn { WentDown, CameBack }

fn go_down(s: &mut Saved, reason: &str, now: u64) -> Option<Turn> {
    s.probe_at = now;
    if s.state == "down" { return None }
    s.state = "down".into();
    s.since = now;
    s.reason = reason.into();
    Some(Turn::WentDown)
}

/// The state after one outcome. `canary` marks the daily check, whose failure is down at once.
fn apply(s: &mut Saved, outcome: Outcome, degraded: bool, canary: bool, now: u64) -> Option<Turn> {
    match outcome {
        Outcome::Ok | Outcome::Empty => {
            let was_down = s.state == "down";
            s.streak = 0;
            s.streak_of.clear();
            s.down_count = 0;
            s.down_first = 0;
            s.last_ok = now;
            let word = if degraded { "degraded" } else { "ok" };
            if s.state != word { s.state = word.into(); s.since = now; }
            s.reason.clear();
            if was_down { s.back = now; return Some(Turn::CameBack) }
            None
        }
        Outcome::Limited => {
            // A rest in between ends a run of bad answers.
            s.streak = 0;
            s.streak_of.clear();
            if s.state != "limited" { s.since = now; }
            s.state = "limited".into();
            s.rest_until = now.saturating_add(REST_S);
            None
        }
        Outcome::Shape | Outcome::Refused if canary => go_down(s, "canary", now),
        // A check that left the machine and got no answer is a failed check too; its reason stays "not answering".
        Outcome::Down if canary => go_down(s, "down", now),
        Outcome::Shape | Outcome::Refused => {
            let word = if outcome == Outcome::Shape { "shape" } else { "refused" };
            if s.streak_of == word { s.streak += 1; } else { s.streak_of = word.into(); s.streak = 1; }
            if s.streak >= STREAK_DOWN { go_down(s, word, now) } else { None }
        }
        Outcome::Down => {
            s.streak = 0;
            s.streak_of.clear();
            if s.down_count == 0 { s.down_first = now; }
            s.down_count += 1;
            if s.down_count >= DOWN_REPEATS && now.saturating_sub(s.down_first) >= DOWN_SPAN_S { go_down(s, "down", now) } else { None }
        }
    }
}

fn shown_state(s: &Saved) -> &'static str {
    if !s.on { return "off" }
    STATES.iter().copied().find(|w| *w == s.state).unwrap_or("ok")
}

fn left_of(s: &Saved, now: u64) -> u32 { if s.day == pacific_day(now) { DAILY.saturating_sub(s.used) } else { DAILY } }

// ---- the engine -------------------------------------------------------------------------------

/// The memory the calls share: one call in flight (`send`), one state file change at a time (`file`), the
/// answers by kind and words, and when the last call went out.
pub(super) struct Engine { send: Mutex<()>, file: Mutex<()>, cache: Mutex<Cache<Vec<MusicRow>>>, last_ms: Mutex<u64> }
impl Engine {
    fn new() -> Self { Self { send: Mutex::new(()), file: Mutex::new(()), cache: Mutex::new(Cache::new(MAX_KEYS)), last_ms: Mutex::new(0) } }
}

struct Ctx<'a> { http: &'a dyn Http, dir: &'a Path, now_ms: &'a dyn Fn() -> u64, sleep_ms: &'a dyn Fn(u64), engine: &'a Engine }
impl Ctx<'_> {
    fn now(&self) -> u64 { (self.now_ms)() / 1000 }
}

/// The client version ytmusicapi sends: `1.` + today's UTC date + `.01.00`.
fn client_version(now: u64) -> String {
    let z = i64::try_from(now / 86_400).unwrap_or(0) + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!("1.{y:04}{m:02}{d:02}.01.00")
}

/// The request body, built as JSON (never by joining strings) from checked words.
fn request_body(kind: Kind, query: &str, now: u64) -> String {
    let mut body = json!({ "context": { "client": { "clientName": "WEB_REMIX", "clientVersion": client_version(now), "hl": "en", "gl": "US" }, "user": {} }, "query": query });
    if let Some(params) = kind.params() { body["params"] = json!(params); }
    body.to_string()
}

/// One call, at least `GAP_MS` after the last one started.
fn send(ctx: &Ctx, kind: Kind, query: &str) -> (Judged, u128) {
    let last = *lock(&ctx.engine.last_ms);
    let now = (ctx.now_ms)();
    if last > 0 && now < last.saturating_add(GAP_MS) { (ctx.sleep_ms)(last + GAP_MS - now); }
    let start = (ctx.now_ms)();
    *lock(&ctx.engine.last_ms) = start;
    let reply = ctx.http.post_public(URL, &request_body(kind, query, start / 1000), BODY_MAX, TIMEOUT);
    let judged = judge(kind, reply);
    (judged, u128::from((ctx.now_ms)().saturating_sub(start)))
}

fn log_call(kind: CountEvent, j: &Judged, ms: u128, canary: bool) {
    let p = &j.parsed;
    let (good, bad) = if canary { (Event::MusicCanaryOk, Event::MusicCanaryFailed) } else { (Event::MusicSearchOk, Event::MusicSearchFailed) };
    let (event, reason) = match j.outcome {
        Outcome::Ok | Outcome::Empty if !canary || canary_passes(j) => (good, Reason::None),
        Outcome::Ok | Outcome::Empty => (bad, Reason::Shape),
        Outcome::Shape => (bad, Reason::Shape),
        Outcome::Limited => (bad, Reason::Limited),
        Outcome::Refused => (bad, Reason::Refused),
        Outcome::Down if j.too_big => (bad, Reason::TooBig),
        Outcome::Down => (bad, Reason::Down),
    };
    ylog::write_music(event, reason, kind, j.status, ms);
    if p.root {
        let kept = p.rows.len() as u32;
        ylog::write_counts(kind, &[(Key::MusicRaw, p.raw), (Key::MusicKept, kept), (Key::MusicDropped, p.raw.saturating_sub(kept)), (Key::MusicUnknown, p.unknown), (Key::MusicThumbDrop, p.thumb_drop)]);
        for (host, seg) in &p.drops { ylog::write_thumb_drop(host, seg); }
    }
}

fn log_turn(turn: Option<Turn>, reason: &str) {
    let why = match reason { "shape" | "canary" => Reason::Shape, "refused" => Reason::Refused, _ => Reason::Down };
    match turn {
        Some(Turn::WentDown) => ylog::write(Event::MusicDown, why, 0, 0),
        Some(Turn::CameBack) => ylog::write(Event::MusicBack, Reason::None, 0, 0),
        None => {}
    }
}

/// What a search answers: the kept rows, the state word after it and the searches left today.
#[derive(Debug, Serialize, Clone, PartialEq)]
pub struct MusicAnswer { items: Vec<MusicRow>, state: &'static str, left: u32 }

/// The answer kept for these words. The cache lock is taken and given back in here: it is never held while the file
/// lock is taken, and the file lock is never held while this one is, so two searches cannot wait for each other.
fn kept_answer(ctx: &Ctx, key: &str) -> Option<Vec<MusicRow>> {
    let now = ctx.now();
    lock(&ctx.engine.cache).get(key, now, TTL)
}

fn answer_from_file(ctx: &Ctx, items: Vec<MusicRow>) -> Result<MusicAnswer, &'static str> {
    let now = ctx.now();
    let s = { let _f = lock(&ctx.engine.file); read_saved(ctx.dir, now) };
    if !s.on { return Err(OFF) }
    Ok(MusicAnswer { items, state: shown_state(&s), left: left_of(&s, now) })
}

/// A search: the same kind and words again within a day are answered from memory and cost nothing; otherwise
/// the budget is reserved before the call and given back only when the request never left the machine.
fn search_with(ctx: &Ctx, query: &str, kind: &str) -> Result<MusicAnswer, &'static str> {
    let kind = Kind::parse(kind).ok_or(INVALID)?;
    let query = check_query(query).ok_or(INVALID)?;
    let key = format!("{}\u{1}{}", kind.word(), query.to_lowercase());
    if let Some(items) = kept_answer(ctx, &key) { return answer_from_file(ctx, items) }
    let _one = lock(&ctx.engine.send);
    // The same words may have been answered while this call waited its turn.
    if let Some(items) = kept_answer(ctx, &key) { return answer_from_file(ctx, items) }
    let reserved_at = ctx.now();
    let probe_before = {
        let _f = lock(&ctx.engine.file);
        let mut s = read_saved(ctx.dir, reserved_at);
        if let Err(word) = gate(&mut s, reserved_at) {
            let reason = match word { OFF if s.broken => Reason::Failed, OFF => Reason::Off, SPENT => Reason::Quota, LIMITED => Reason::Limited, _ => Reason::Down };
            ylog::write_music(Event::MusicSearchFailed, reason, kind.log(), 0, 0);
            return Err(word)
        }
        s.used += 1;
        s.hour_used += 1;
        let probe_before = s.probe_at;
        if s.state == "down" { s.probe_at = reserved_at; }
        write_saved(ctx.dir, &s)?;
        probe_before
    };
    let (judged, ms) = send(ctx, kind, &query);
    log_call(kind.log(), &judged, ms, false);
    let now = ctx.now();
    let (outcome, state, left) = {
        let _f = lock(&ctx.engine.file);
        let mut s = read_saved(ctx.dir, now);
        // The file went bad while the call was out: it is left as it is, for the switch to write again.
        if s.broken { return Err(OFF) }
        if !judged.sent {
            // Nothing reached YouTube (no connection): the reserve and the hour's try go back and the state does not change.
            if s.day == pacific_day(reserved_at) { s.used = s.used.saturating_sub(1); }
            if s.hour_at <= reserved_at { s.hour_used = s.hour_used.saturating_sub(1); }
            if s.state == "down" && s.probe_at == reserved_at { s.probe_at = probe_before; }
            let _ = write_saved(ctx.dir, &s);
            return Err(DOWN)
        }
        // While down, an answer with nothing but other people's lists is no proof that YouTube Music's own can be read again.
        let outcome = if s.state == "down" && judged.parsed.all_foreign() { Outcome::Shape } else { judged.outcome };
        let turn = apply(&mut s, outcome, judged.parsed.unknown > 0, false, now);
        log_turn(turn, &s.reason);
        let _ = write_saved(ctx.dir, &s);
        (outcome, shown_state(&s), left_of(&s, now))
    };
    match outcome {
        Outcome::Ok | Outcome::Empty => {
            let items = judged.parsed.rows;
            lock(&ctx.engine.cache).put(key, now, items.clone());
            Ok(MusicAnswer { items, state, left })
        }
        Outcome::Shape => Err(SHAPE),
        Outcome::Limited => Err(LIMITED),
        Outcome::Refused | Outcome::Down => Err(DOWN),
    }
}

/// The daily check, at most once a Pacific day, outside the day's budget. A call that never left the machine
/// gives the day back so a later read tries again.
fn canary(ctx: &Ctx) {
    let _one = lock(&ctx.engine.send);
    let now = ctx.now();
    let today = pacific_day(now);
    let before = {
        let _f = lock(&ctx.engine.file);
        let mut s = read_saved(ctx.dir, now);
        if !s.on || s.canary_day == today || (s.state == "limited" && now < s.rest_until) { return }
        let before = (s.canary_day, s.canary_at);
        s.canary_day = today;
        s.canary_at = now;
        if write_saved(ctx.dir, &s).is_err() { return }
        before
    };
    let (judged, ms) = send(ctx, Kind::Featured, CANARY_QUERY);
    log_call(CountEvent::MusicCanary, &judged, ms, true);
    let now = ctx.now();
    let _f = lock(&ctx.engine.file);
    let mut s = read_saved(ctx.dir, now);
    if s.broken { return }
    if !judged.sent {
        (s.canary_day, s.canary_at) = before;
        let _ = write_saved(ctx.dir, &s);
        return
    }
    let outcome = match judged.outcome {
        Outcome::Limited | Outcome::Down => judged.outcome,
        _ if canary_passes(&judged) => Outcome::Ok,
        _ => Outcome::Shape,
    };
    let turn = apply(&mut s, outcome, judged.parsed.unknown > 0, true, now);
    log_turn(turn, &s.reason);
    let _ = write_saved(ctx.dir, &s);
}

/// The search's health as Tools shows it. `until` is when a rest ends; `back` is set on the day it came back.
#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MusicHealth {
    pub(super) state: &'static str, pub(super) since: Option<u64>, pub(super) reason: Option<String>, pub(super) last_ok: Option<u64>, pub(super) canary_at: Option<u64>,
    pub(super) on: bool, pub(super) left: u32, pub(super) until: Option<u64>, pub(super) back: Option<u64>,
}

fn health_of(s: &Saved, now: u64) -> MusicHealth {
    let nonzero = |t: u64| (t > 0).then_some(t);
    let state = shown_state(s);
    let until = if state == "limited" { nonzero(s.rest_until) }
        else if s.hour_used >= HOURLY && now.saturating_sub(s.hour_at) < 3600 { Some(s.hour_at + 3600) }
        else { None };
    let back = (matches!(state, "ok" | "degraded") && s.back > 0 && pacific_day(s.back) == pacific_day(now)).then_some(s.back);
    MusicHealth { state, since: nonzero(s.since), reason: if s.broken { Some("file".into()) } else { (state == "down").then(|| s.reason.clone()) }, last_ok: nonzero(s.last_ok), canary_at: nonzero(s.canary_at),
        on: s.on, left: left_of(s, now), until, back }
}

/// The health, after the day's check if it has not run yet.
fn health_with(ctx: &Ctx) -> MusicHealth {
    let due = {
        let now = ctx.now();
        let _f = lock(&ctx.engine.file);
        let s = read_saved(ctx.dir, now);
        s.on && s.canary_day != pacific_day(now)
    };
    if due { canary(ctx); }
    let now = ctx.now();
    let _f = lock(&ctx.engine.file);
    health_of(&read_saved(ctx.dir, now), now)
}

/// The off switch. Off refuses every call and the daily check. A state file that cannot be read is written again by
/// either press (with the day's and the hour's counts at 0), so the choice just made is the one kept.
fn set_on_with(ctx: &Ctx, on: bool) -> Result<MusicHealth, &'static str> {
    let now = ctx.now();
    let _f = lock(&ctx.engine.file);
    let mut s = read_saved(ctx.dir, now);
    if s.on != on || s.broken {
        s.on = on;
        s.broken = false;
        write_saved(ctx.dir, &s)?;
        ylog::write(if on { Event::MusicOn } else { Event::MusicOff }, Reason::None, 0, 0);
    }
    Ok(health_of(&s, now))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    /// 2026-12-14 17:00 UTC, which is 09:00 the same day in Pacific time.
    fn t0() -> u64 { (super::super::days_from_civil(2026, 12, 14) * 86_400 + 17 * 3600) as u64 }

    fn temp(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("wall-ytm-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    fn own_id(n: u32) -> String { format!("{OWN_PREFIX}{n:04}abcdefghijklmnopqrstuvwxyz1234") }
    fn album_id(n: u32) -> String { format!("{ALBUM_PREFIX}{n:04}ABCDEFGHIJKLMNOPQRSTUVWXYZ5") }
    fn thumbs(url: &str) -> Value { json!({ "musicThumbnailRenderer": { "thumbnail": { "thumbnails": [ { "url": "https://evil.example/x.jpg", "width": 60 }, { "url": url, "width": 544 } ] } } }) }
    fn runs(texts: &[&str]) -> Value { json!({ "runs": texts.iter().map(|t| json!({ "text": t })).collect::<Vec<_>>() }) }
    fn flex(title: &str, sub: &[&str]) -> Value {
        json!([ { "musicResponsiveListItemFlexColumnRenderer": { "text": runs(&[title]) } }, { "musicResponsiveListItemFlexColumnRenderer": { "text": runs(sub) } } ])
    }
    fn own_row(n: u32, title: &str) -> Value {
        json!({ "musicResponsiveListItemRenderer": {
            "thumbnail": thumbs(&format!("https://lh3.googleusercontent.com/cover{n}=w544-h544-l90-rj")),
            "flexColumns": flex(title, &["YouTube Music", " \u{2022} ", "75 songs"]),
            "navigationEndpoint": { "browseEndpoint": { "browseId": format!("VL{}", own_id(n)) } },
            "overlay": { "musicItemThumbnailOverlayRenderer": { "content": { "musicPlayButtonRenderer": { "playNavigationEndpoint": { "watchPlaylistEndpoint": { "playlistId": own_id(n) } } } } } }
        } })
    }
    fn album_row(n: u32, title: &str) -> Value {
        json!({ "musicResponsiveListItemRenderer": {
            "thumbnail": thumbs(&format!("https://yt3.googleusercontent.com/art{n}=w544-h544-l90-rj")),
            "flexColumns": flex(title, &["Album", " \u{2022} ", "Stand In Artist", " \u{2022} ", "2023"]),
            "navigationEndpoint": { "browseEndpoint": { "browseId": "MPREb_abcdefghijk" } },
            "overlay": { "musicItemThumbnailOverlayRenderer": { "content": { "musicPlayButtonRenderer": { "playNavigationEndpoint": { "watchPlaylistEndpoint": { "playlistId": album_id(n) } } } } } }
        } })
    }
    fn song_row() -> Value {
        json!({ "musicResponsiveListItemRenderer": {
            "flexColumns": flex("A Song", &["Song", " \u{2022} ", "Someone"]),
            "overlay": { "musicItemThumbnailOverlayRenderer": { "content": { "musicPlayButtonRenderer": { "playNavigationEndpoint": { "watchEndpoint": { "videoId": "abcdefghijk" } } } } } }
        } })
    }
    fn answer(sections: Vec<Value>) -> Value {
        json!({ "contents": { "tabbedSearchResultsRenderer": { "tabs": [ { "tabRenderer": { "content": { "sectionListRenderer": { "contents": sections } } } } ] } } })
    }
    fn shelf(items: Vec<Value>) -> Value { json!({ "musicShelfRenderer": { "contents": items } }) }
    fn no_results() -> Value { answer(vec![json!({ "itemSectionRenderer": { "contents": [ { "messageRenderer": { "text": runs(&["No results"]) } } ] } })]) }
    fn reply(status: u16, body: &Value) -> Result<HttpReply, bool> { Ok(HttpReply { status, body: body.to_string().into_bytes() }) }

    struct Fake { replies: Mutex<std::collections::VecDeque<Result<HttpReply, bool>>>, seen: Mutex<Vec<(String, String)>> }
    impl Fake {
        fn new(replies: Vec<Result<HttpReply, bool>>) -> Self { Self { replies: Mutex::new(replies.into()), seen: Mutex::new(Vec::new()) } }
        fn calls(&self) -> usize { lock(&self.seen).len() }
    }
    impl Http for Fake {
        fn post_form(&self, _: &str, _: &[(&str, &str)], _: Duration) -> Result<HttpReply, ()> { Err(()) }
        fn get(&self, _: &str, _: &str, _: u64, _: Duration) -> Result<HttpReply, ()> { Err(()) }
        fn post_public(&self, url: &str, body: &str, limit: u64, timeout: Duration) -> Result<HttpReply, bool> {
            assert_eq!((limit, timeout), (BODY_MAX, TIMEOUT));
            lock(&self.seen).push((url.to_string(), body.to_string()));
            lock(&self.replies).pop_front().unwrap_or(Err(false))
        }
    }

    /// A test world: a folder, a clock that the sleeper moves forward, and its own engine.
    struct World { dir: std::path::PathBuf, ms: AtomicU64, slept: AtomicU64, engine: Engine }
    impl World {
        fn new(name: &str) -> Self { Self { dir: temp(name), ms: AtomicU64::new(t0() * 1000), slept: AtomicU64::new(0), engine: Engine::new() } }
        fn at(&self, secs: u64) { self.ms.store(secs * 1000, Ordering::SeqCst); }
        fn later(&self, secs: u64) { self.ms.fetch_add(secs * 1000, Ordering::SeqCst); }
        fn run<R>(&self, http: &dyn Http, f: impl FnOnce(&Ctx) -> R) -> R {
            let now = || self.ms.load(Ordering::SeqCst);
            let sleep = |ms: u64| { self.slept.fetch_add(ms, Ordering::SeqCst); self.ms.fetch_add(ms, Ordering::SeqCst); };
            f(&Ctx { http, dir: &self.dir, now_ms: &now, sleep_ms: &sleep, engine: &self.engine })
        }
        fn search(&self, http: &dyn Http, q: &str, kind: &str) -> Result<MusicAnswer, &'static str> { self.run(http, |c| search_with(c, q, kind)) }
        fn health(&self, http: &dyn Http) -> MusicHealth { self.run(http, health_with) }
        fn saved(&self) -> Saved { read_saved(&self.dir, self.ms.load(Ordering::SeqCst) / 1000) }
    }

    #[test]
    fn parses_a_featured_answer() {
        let p = parse(&answer(vec![shelf(vec![own_row(1, "List One")])]));
        assert_eq!(p.rows, vec![MusicRow { kind: "playlist", id: own_id(1), title: "List One".into(), by: Some("YouTube Music".into()), count: Some(75), year: None,
            thumb: Some("https://lh3.googleusercontent.com/cover1=w544-h544-l90-rj".into()) }]);
        assert_eq!((p.raw, p.known, p.unknown, p.thumb_drop), (1, 1, 0, 0));
    }

    #[test]
    fn reads_an_album_from_its_play_button_and_never_keeps_the_browse_id() {
        let j = judge(Kind::Albums, reply(200, &answer(vec![shelf(vec![album_row(2, "Album Two")])])));
        assert_eq!(j.outcome, Outcome::Ok);
        let row = &j.parsed.rows[0];
        assert_eq!((row.kind, row.id.as_str(), row.by.as_deref(), row.year, row.count), ("album", album_id(2).as_str(), Some("Stand In Artist"), Some(2023), None));
        assert!(!serde_json::to_string(&j.parsed.rows).unwrap().contains("MPREb_"));
    }

    #[test]
    fn the_top_result_card_and_item_sections_are_read() {
        let card = json!({ "musicCardShelfRenderer": {
            "title": { "runs": [ { "text": "Card List", "navigationEndpoint": { "browseEndpoint": { "browseId": format!("VL{}", own_id(7)) } } } ] },
            "subtitle": runs(&["Playlist", " \u{2022} ", "YouTube Music"]),
            "thumbnail": thumbs("https://yt3.googleusercontent.com/card=w544-h544"),
            "contents": [ song_row() ] } });
        let one = |row: Value| json!({ "itemSectionRenderer": { "contents": [ row ] } });
        let j = judge(Kind::All, reply(200, &answer(vec![card, one(own_row(7, "Card List")), one(album_row(3, "Album Three")), one(song_row())])));
        assert_eq!(j.outcome, Outcome::Ok);
        let ids: Vec<&str> = j.parsed.rows.iter().map(|r| r.id.as_str()).collect();
        // The card's list and the same list again in a section are one row; YouTube's order is kept.
        assert_eq!(ids, [own_id(7).as_str(), album_id(3).as_str()]);
        assert_eq!(j.parsed.rows[0].by.as_deref(), Some("YouTube Music"));
        assert_eq!((j.parsed.raw, j.parsed.known), (5, 5));
    }

    #[test]
    fn drops_ids_that_fail_the_prefix_or_the_id_rule() {
        let mut rows = Vec::new();
        for browse in ["VLPLabcdefghijklmnopqrstuvwxyz", "VLRDCLAK5uy_ab", "VLRDCLAK5uy_abc!defghijklmnop", "VLRDAMVMabcdefghijklmnop", "RDCLAK5uy_abcdefghijklmnop"] {
            let mut row = own_row(1, "Bad");
            row["musicResponsiveListItemRenderer"]["navigationEndpoint"]["browseEndpoint"]["browseId"] = json!(browse);
            row["musicResponsiveListItemRenderer"]["overlay"] = json!({});
            rows.push(row);
        }
        for play in ["OLAK5uy_shrt", "OLAK5uy_abc def ghijklmnopqrstu", "PLabcdefghijklmnopqrstuvw"] {
            let mut row = album_row(1, "Bad");
            row["musicResponsiveListItemRenderer"]["overlay"]["musicItemThumbnailOverlayRenderer"]["content"]["musicPlayButtonRenderer"]["playNavigationEndpoint"]["watchPlaylistEndpoint"]["playlistId"] = json!(play);
            rows.push(row);
        }
        let p = parse(&answer(vec![shelf(rows.clone())]));
        assert!(p.rows.is_empty());
        // Three are well formed lists with another prefix; the other five have no id that can be read.
        assert_eq!((p.raw, p.foreign), (8, 3));
        // Only other people's lists is an answer with nothing to show; one row that cannot be read makes it a broken shape.
        for (kind, good) in [(Kind::Featured, vec![rows[0].clone(), rows[3].clone()]), (Kind::Albums, vec![rows[7].clone()])] {
            assert_eq!(judge(kind, reply(200, &answer(vec![shelf(good.clone())]))).outcome, Outcome::Empty);
            let mut mixed = good;
            mixed.push(rows[1].clone());
            assert_eq!(judge(kind, reply(200, &answer(vec![shelf(mixed)]))).outcome, Outcome::Shape);
        }
        let mut untitled = rows[0].clone();
        untitled["musicResponsiveListItemRenderer"]["flexColumns"] = json!([]);
        assert_eq!(judge(Kind::Featured, reply(200, &answer(vec![shelf(vec![untitled])]))).outcome, Outcome::Shape);
        assert_eq!(judge(Kind::Featured, reply(200, &answer(vec![shelf(vec![own_row(1, "x")])]))).outcome, Outcome::Ok);
    }

    /// A list YouTube Music did not make: everything reads, only the prefix is another one.
    fn foreign_row(n: u32) -> Value {
        let mut row = own_row(n, "Someone's List");
        row["musicResponsiveListItemRenderer"]["navigationEndpoint"]["browseEndpoint"]["browseId"] = json!(format!("VLPL{n:04}abcdefghijklmnopqrstuvwxyz"));
        row["musicResponsiveListItemRenderer"]["overlay"] = json!({});
        row
    }

    #[test]
    fn other_peoples_lists_never_take_the_search_down_but_fail_the_daily_check() {
        let foreign = answer(vec![shelf(vec![foreign_row(1), foreign_row(2)])]);
        let w = World::new("foreign");
        let fake = Fake::new(vec![reply(200, &foreign), reply(200, &foreign), reply(200, &foreign), reply(200, &foreign)]);
        for q in ["one", "two", "three"] {
            let got = w.search(&fake, q, "featured").unwrap();
            assert_eq!((got.items.len(), got.state), (0, "ok"));
            w.later(5);
        }
        // YouTube Music's own prefix changing looks the same, and the daily check still catches it.
        let h = w.health(&fake);
        assert_eq!((h.state, h.reason.as_deref()), ("down", Some("canary")));
        // Nor does the hour's try read such an answer as the search being back.
        w.later(3600);
        let fake = Fake::new(vec![reply(200, &foreign)]);
        assert_eq!(w.search(&fake, "four", "featured"), Err(SHAPE));
        assert_eq!((fake.calls(), w.saved().state.as_str(), w.saved().back), (1, "down", 0));
    }

    #[test]
    fn drops_pictures_thumb_kind_refuses() {
        let mut row = own_row(1, "List");
        row["musicResponsiveListItemRenderer"]["thumbnail"] = json!({ "musicThumbnailRenderer": { "thumbnail": { "thumbnails": [
            { "url": "http://lh3.googleusercontent.com/a", "width": 544 }, { "url": "https://lh3.googleusercontent.com:8080/a", "width": 226 },
            { "url": "https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg", "width": 120 } ] } } });
        let p = parse(&answer(vec![shelf(vec![row])]));
        assert_eq!(p.rows.len(), 1);
        assert_eq!(p.rows[0].thumb, None);
        assert_eq!(p.thumb_drop, 1);
        assert_eq!(p.drops, vec![("other", "long".to_string())]);
    }

    #[test]
    fn subtitles_read_only_owner_count_and_year() {
        assert_eq!(subtitle(Some(&runs(&["Playlist", " \u{2022} ", "YouTube Music", " \u{2022} ", "1,204 songs"])["runs"])), (Some("YouTube Music".into()), Some(1204), None));
        assert_eq!(subtitle(Some(&runs(&["Single", " \u{2022} ", "A", " & ", "B", " \u{2022} ", "1999"])["runs"])), (Some("A".into()), None, Some(1999)));
        assert_eq!(song_count("123456 songs"), None);
        assert_eq!(song_count("1 song"), Some(1));
        assert_eq!(year_of("2150"), None);
    }

    #[test]
    fn a_real_no_results_is_empty_and_never_shape() {
        assert_eq!(judge(Kind::Featured, reply(200, &no_results())).outcome, Outcome::Empty);
        assert_eq!(judge(Kind::All, reply(200, &answer(vec![shelf(vec![song_row()])]))).outcome, Outcome::Empty);
        let w = World::new("empty");
        let fake = Fake::new(vec![reply(200, &no_results()), reply(200, &no_results())]);
        assert_eq!(w.search(&fake, "nothing here", "featured").unwrap().items, vec![]);
        w.later(10);
        assert!(w.search(&fake, "nothing else", "featured").is_ok());
        assert_eq!((w.saved().state.as_str(), w.saved().streak), ("ok", 0));
    }

    #[test]
    fn shape_drift_is_found_and_two_in_a_row_are_down() {
        let unknown_layout = json!({ "musicResponsiveListItemRenderer": { "somethingNew": { "x": 1 } } });
        assert_eq!(judge(Kind::All, reply(200, &answer(vec![shelf(vec![unknown_layout.clone()])]))).outcome, Outcome::Shape);
        assert_eq!(judge(Kind::Featured, reply(200, &answer(vec![shelf(vec![song_row()])]))).outcome, Outcome::Shape);
        assert_eq!(judge(Kind::All, Ok(HttpReply { status: 200, body: b"<html>".to_vec() })).outcome, Outcome::Shape);
        assert_eq!(judge(Kind::All, reply(200, &json!({ "contents": {} }))).outcome, Outcome::Shape);
        assert_eq!(judge(Kind::All, reply(200, &answer(vec![]))).outcome, Outcome::Shape);

        let w = World::new("shape");
        let bad = answer(vec![shelf(vec![unknown_layout])]);
        let fake = Fake::new(vec![reply(200, &bad), reply(200, &bad), reply(200, &answer(vec![shelf(vec![own_row(1, "x")])]))]);
        assert_eq!(w.search(&fake, "one", "all"), Err(SHAPE));
        assert_eq!(w.saved().state, "ok");
        w.later(5);
        assert_eq!(w.search(&fake, "two", "all"), Err(SHAPE));
        let s = w.saved();
        assert_eq!((s.state.as_str(), s.reason.as_str(), s.since), ("down", "shape", t0() + 5));
        // While down, a search is refused without a call until an hour has passed, then one probe goes out.
        w.later(60);
        assert_eq!(w.search(&fake, "three", "all"), Err(DOWN));
        assert_eq!(fake.calls(), 2);
        w.later(3600);
        let back = w.search(&fake, "three", "all").unwrap();
        assert_eq!((back.state, back.items.len()), ("ok", 1));
        assert_eq!(w.saved().back, t0() + 5 + 60 + 3600);
        assert_eq!(w.health(&Fake::new(vec![])).back, Some(t0() + 5 + 60 + 3600));
    }

    #[test]
    fn an_unknown_renderer_is_degraded_with_results_kept() {
        let w = World::new("degraded");
        let odd = answer(vec![shelf(vec![own_row(1, "x")]), json!({ "brandNewShelfRenderer": {} })]);
        let fake = Fake::new(vec![reply(200, &odd)]);
        let got = w.search(&fake, "words", "all").unwrap();
        assert_eq!((got.state, got.items.len()), ("degraded", 1));
    }

    #[test]
    fn a_429_rests_an_hour_and_5xx_repeats_are_down() {
        let w = World::new("limited");
        let fake = Fake::new(vec![Ok(HttpReply { status: 429, body: vec![] }), reply(200, &no_results())]);
        assert_eq!(w.search(&fake, "a", "all"), Err(LIMITED));
        assert_eq!(w.health(&fake).until, Some(t0() + 3600));
        w.later(1800);
        assert_eq!(w.search(&fake, "b", "all"), Err(LIMITED));
        assert_eq!(fake.calls(), 1);
        w.later(1800);
        assert!(w.search(&fake, "b", "all").is_ok());

        let w = World::new("fivexx");
        let err = || Ok(HttpReply { status: 503, body: vec![] });
        let fake = Fake::new(vec![err(), err(), err(), err()]);
        assert_eq!(w.search(&fake, "a", "all"), Err(DOWN));
        w.later(300);
        assert_eq!(w.search(&fake, "b", "all"), Err(DOWN));
        w.later(200);
        assert_eq!(w.search(&fake, "c", "all"), Err(DOWN));
        // Three over less than ten minutes is not down yet; a fourth past ten minutes is.
        assert_eq!(w.saved().state, "ok");
        w.later(200);
        assert_eq!(w.search(&fake, "d", "all"), Err(DOWN));
        assert_eq!((w.saved().state.as_str(), w.saved().reason.as_str()), ("down", "down"));
    }

    #[test]
    fn a_rest_or_an_outage_in_between_ends_a_run_of_bad_answers() {
        for (name, status, wait) in [("run-limited", 429, 3600), ("run-down", 503, 5)] {
            let w = World::new(name);
            let bad = || reply(200, &json!({ "contents": {} }));
            let fake = Fake::new(vec![bad(), Ok(HttpReply { status, body: vec![] }), bad(), bad()]);
            assert_eq!(w.search(&fake, "a", "all"), Err(SHAPE));
            w.later(5);
            assert!(w.search(&fake, "b", "all").is_err());
            w.later(wait);
            assert_eq!(w.search(&fake, "c", "all"), Err(SHAPE));
            assert_eq!((w.saved().state.as_str(), w.saved().streak), ("ok", 1), "{name}");
            w.later(5);
            assert_eq!(w.search(&fake, "d", "all"), Err(SHAPE));
            assert_eq!(w.saved().state, "down", "{name}");
        }
    }

    #[test]
    fn a_try_that_never_left_the_machine_gives_the_hour_back() {
        let w = World::new("probe");
        let no = || Ok(HttpReply { status: 403, body: vec![] });
        let fake = Fake::new(vec![no(), no(), Err(false), reply(200, &no_results())]);
        assert!(w.search(&fake, "a", "all").is_err());
        w.later(3);
        assert!(w.search(&fake, "b", "all").is_err());
        let went_down = w.saved().probe_at;
        w.later(3600);
        assert_eq!(w.search(&fake, "c", "all"), Err(DOWN));
        assert_eq!((fake.calls(), w.saved().state.as_str(), w.saved().probe_at), (3, "down", went_down));
        w.later(3);
        assert_eq!(w.search(&fake, "c", "all").unwrap().state, "ok");
        assert_eq!(fake.calls(), 4);
    }

    #[test]
    fn two_refusals_in_a_row_are_down() {
        let w = World::new("refused");
        let no = || Ok(HttpReply { status: 403, body: vec![] });
        let fake = Fake::new(vec![no(), no()]);
        assert_eq!(w.search(&fake, "a", "all"), Err(DOWN));
        w.later(3);
        assert_eq!(w.search(&fake, "b", "all"), Err(DOWN));
        assert_eq!(w.saved().reason, "refused");
    }

    #[test]
    fn an_oversize_answer_is_never_parsed() {
        let good = answer(vec![shelf(vec![own_row(1, "x")])]);
        let j = judge(Kind::Featured, reply(598, &good));
        assert_eq!((j.outcome, j.too_big, j.parsed.rows.len(), j.parsed.root), (Outcome::Down, true, 0, false));
    }

    #[test]
    fn the_canary_runs_once_a_day_and_passes_or_fails() {
        let w = World::new("canary");
        let good = answer(vec![shelf(vec![own_row(1, "x")])]);
        let fake = Fake::new(vec![reply(200, &good)]);
        let h = w.health(&fake);
        assert_eq!((h.state, h.canary_at, h.left), ("ok", Some(t0()), DAILY));
        assert!(lock(&fake.seen)[0].1.contains(CANARY_QUERY));
        w.later(1800);
        w.health(&fake);
        assert_eq!(fake.calls(), 1);

        // Next Pacific day: a list with no count and no kept picture fails the check, and that is down at once.
        w.later(24 * 3600);
        let mut weak = own_row(1, "x");
        weak["musicResponsiveListItemRenderer"]["flexColumns"] = flex("x", &["YouTube Music"]);
        let fake = Fake::new(vec![reply(200, &answer(vec![shelf(vec![weak])]))]);
        let h = w.health(&fake);
        assert_eq!((h.state, h.reason.as_deref()), ("down", Some("canary")));

        // A check that never left the machine gives the day back.
        w.later(24 * 3600);
        let offline = Fake::new(vec![Err(false), reply(200, &good)]);
        assert_eq!(w.health(&offline).state, "down");
        w.later(60);
        let h = w.health(&offline);
        assert_eq!((h.state, offline.calls()), ("ok", 2));
        assert_eq!(h.back, Some(w.ms.load(Ordering::SeqCst) / 1000));
    }

    #[test]
    fn a_daily_check_that_got_no_answer_is_down_at_once_and_a_limited_one_rests() {
        let cases: [(&str, Result<HttpReply, bool>, &str, Option<&str>); 4] = [
            ("canary-503", Ok(HttpReply { status: 503, body: vec![] }), "down", Some("down")),
            ("canary-lost", Err(true), "down", Some("down")),
            ("canary-big", Ok(HttpReply { status: 598, body: vec![] }), "down", Some("down")),
            ("canary-429", Ok(HttpReply { status: 429, body: vec![] }), "limited", None),
        ];
        for (name, answer, state, reason) in cases {
            let w = World::new(name);
            let h = w.health(&Fake::new(vec![answer]));
            assert_eq!((h.state, h.reason.as_deref(), h.since), (state, reason, Some(t0())), "{name}");
        }
    }

    /// Waits at most ten seconds for `ready`, so a broken build fails here and never hangs.
    fn within(ready: impl Fn() -> bool) -> bool {
        for _ in 0..1000 {
            if ready() { return true }
            std::thread::sleep(Duration::from_millis(10));
        }
        false
    }

    #[test]
    fn an_answer_from_memory_gives_the_cache_back_before_it_takes_the_file() {
        let w = World::new("locks-kept");
        let fake = Fake::new(vec![reply(200, &no_results())]);
        w.search(&fake, "a", "all").unwrap();
        // The clock is read between the two locks, so it can see whether the cache is still held there.
        let held = std::cell::Cell::new(false);
        let now = || {
            if w.engine.cache.try_lock().is_err() { held.set(true); }
            w.ms.load(Ordering::SeqCst)
        };
        let ctx = Ctx { http: &fake, dir: &w.dir, now_ms: &now, sleep_ms: &|_| {}, engine: &w.engine };
        assert!(search_with(&ctx, "a", "all").is_ok());
        assert_eq!(fake.calls(), 1);
        assert!(!held.get());
    }

    #[test]
    fn a_search_gives_the_file_back_before_it_takes_the_cache() {
        /// Holds its one answer until `go` is 2; `go` is 1 once the call is out.
        struct Gate { go: AtomicU64 }
        impl Http for Gate {
            fn post_form(&self, _: &str, _: &[(&str, &str)], _: Duration) -> Result<HttpReply, ()> { Err(()) }
            fn get(&self, _: &str, _: &str, _: u64, _: Duration) -> Result<HttpReply, ()> { Err(()) }
            fn post_public(&self, _: &str, _: &str, _: u64, _: Duration) -> Result<HttpReply, bool> {
                self.go.store(1, Ordering::SeqCst);
                within(|| self.go.load(Ordering::SeqCst) == 2);
                reply(200, &no_results())
            }
        }
        let w = World::new("locks-put");
        let gate = Gate { go: AtomicU64::new(0) };
        std::thread::scope(|t| {
            let search = t.spawn(|| w.search(&gate, "a", "all"));
            assert!(within(|| gate.go.load(Ordering::SeqCst) == 1));
            let cache = lock(&w.engine.cache);
            gate.go.store(2, Ordering::SeqCst);
            // With the cache held here, the search must still finish with the file: its result is saved and the lock is free.
            let free = within(|| w.engine.file.try_lock().is_ok_and(|_file| w.saved().last_ok > 0));
            drop(cache);
            assert!(search.join().unwrap().is_ok());
            assert!(free);
        });
    }

    #[test]
    fn off_refuses_calls_and_the_canary() {
        let w = World::new("off");
        let fake = Fake::new(vec![reply(200, &no_results())]);
        assert_eq!(w.run(&fake, |c| set_on_with(c, false)).unwrap().state, "off");
        assert_eq!(w.search(&fake, "a", "all"), Err(OFF));
        assert_eq!(w.health(&fake).state, "off");
        assert_eq!(fake.calls(), 0);
        assert!(!w.saved().on);
        assert!(w.run(&fake, |c| set_on_with(c, true)).unwrap().on);
        assert!(w.search(&fake, "a", "featured").is_ok());
    }

    #[test]
    fn budgets_gap_hour_day_and_the_unsent_reserve() {
        let w = World::new("budget");
        let replies: Vec<_> = (0..80).map(|_| reply(200, &no_results())).collect();
        let fake = Fake::new(replies);
        w.search(&fake, "q0", "all").unwrap();
        w.search(&fake, "q1", "all").unwrap();
        assert_eq!(w.slept.load(Ordering::SeqCst), GAP_MS);
        // The same words again are answered from memory.
        w.search(&fake, "Q1", "all").unwrap();
        assert_eq!(fake.calls(), 2);
        for n in 2..20 { w.later(2); w.search(&fake, &format!("q{n}"), "all").unwrap(); }
        assert_eq!(w.search(&fake, "q20", "all"), Err(LIMITED));
        assert_eq!(fake.calls(), 20);
        let mut n = 20;
        for _ in 0..2 { w.later(3600); for _ in 0..20 { w.later(2); w.search(&fake, &format!("q{n}"), "all").unwrap(); n += 1; } }
        assert_eq!(w.saved().used, 60);
        w.later(3600);
        assert_eq!(w.search(&fake, "more", "all"), Err(SPENT));
        assert_eq!(fake.calls(), 60);
        // Midnight Pacific is 08:00 UTC; the next day's first search goes out.
        w.at(t0() + 16 * 3600);
        let offline = Fake::new(vec![Err(false)]);
        assert_eq!(w.search(&offline, "new day", "all"), Err(DOWN));
        let s = w.saved();
        assert_eq!((s.used, s.hour_used, s.state.as_str()), (0, 0, "ok"));
        // A call that failed after it left counts.
        let lost = Fake::new(vec![Err(true)]);
        w.later(3);
        assert_eq!(w.search(&lost, "new day", "all"), Err(DOWN));
        assert_eq!(w.saved().used, 1);
    }

    #[test]
    fn the_request_is_anonymous_and_its_address_fixed() {
        let names: Vec<String> = HEADERS.iter().map(|(n, _)| n.to_ascii_lowercase()).collect();
        assert_eq!(names, ["content-type", "origin", "user-agent"]);
        let w = World::new("request");
        let fake = Fake::new(vec![reply(200, &no_results())]);
        w.search(&fake, "  Some Words  ", "featured").unwrap();
        let (url, body) = lock(&fake.seen)[0].clone();
        assert_eq!(url, URL);
        let sent: Value = serde_json::from_str(&body).unwrap();
        assert_eq!(sent, json!({ "context": { "client": { "clientName": "WEB_REMIX", "clientVersion": "1.20261214.01.00", "hl": "en", "gl": "US" }, "user": {} },
            "query": "Some Words", "params": "EgeKAQQoADgBagwQDhAKEAMQBBAJEAU%3D" }));
        let lower = body.to_ascii_lowercase();
        for word in ["cookie", "visitor", "authorization", "\"key\"", "token"] { assert!(!lower.contains(word), "{word}"); }
        assert_eq!(client_version(0), "1.19700101.01.00");
        assert_eq!(client_version((super::super::days_from_civil(2028, 2, 29) * 86_400 + 86_399) as u64), "1.20280229.01.00");
        assert_eq!(w.search(&fake, "x", "songs"), Err(INVALID));
        assert_eq!(w.search(&fake, "a\u{202e}b", "all"), Err(INVALID));
    }

    #[test]
    fn the_state_file_drops_future_times_and_unknown_words() {
        let w = World::new("file");
        std::fs::create_dir_all(&w.dir).unwrap();
        let now = t0();
        std::fs::write(w.dir.join(FILE_NAME), json!({ "v": 1, "on": true, "state": "melting", "reason": "because", "since": now + 999_999, "lastOk": now - 10, "used": 500, "day": pacific_day(now) }).to_string()).unwrap();
        let s = w.saved();
        assert_eq!((s.state.as_str(), s.reason.as_str(), s.since, s.last_ok, s.used), ("ok", "", 0, now - 10, DAILY));
    }

    #[test]
    fn a_state_file_that_cannot_be_trusted_is_off_until_the_switch_writes_it() {
        let bad: [(&str, Vec<u8>); 8] = [
            ("oversize", format!("{{\"v\":1,\"on\":true,\"pad\":\"{}\"}}", "x".repeat(5000)).into_bytes()),
            ("cut", b"{\"v\":1,\"on\":tr".to_vec()),
            ("empty", Vec::new()),
            ("bytes", vec![0xff, 0xfe, 0x00]),
            ("array", b"[]".to_vec()),
            ("no switch", b"{\"v\":1}".to_vec()),
            ("version", b"{\"v\":2,\"on\":true}".to_vec()),
            ("type", b"{\"v\":1,\"on\":true,\"used\":\"many\"}".to_vec()),
        ];
        let w = World::new("broken");
        std::fs::create_dir_all(&w.dir).unwrap();
        let path = w.dir.join(FILE_NAME);
        for (name, bytes) in bad {
            std::fs::write(&path, &bytes).unwrap();
            let fake = Fake::new(vec![reply(200, &no_results())]);
            let h = w.health(&fake);
            assert_eq!((h.state, h.on, h.reason.as_deref()), ("off", false, Some("file")), "{name}");
            assert_eq!(w.search(&fake, name, "all"), Err(OFF), "{name}");
            assert_eq!(fake.calls(), 0, "{name}");
            // Reading never writes: the file is as it was.
            assert_eq!(std::fs::read(&path).unwrap(), bytes, "{name}");
            // Off pressed again is kept as a plain off; On starts the search again.
            let h = w.run(&fake, |c| set_on_with(c, false)).unwrap();
            assert_eq!((h.state, h.reason), ("off", None), "{name}");
            assert_eq!((w.saved().on, w.saved().broken), (false, false), "{name}");
            std::fs::write(&path, &bytes).unwrap();
            let h = w.run(&fake, |c| set_on_with(c, true)).unwrap();
            assert_eq!((h.state, h.on), ("ok", true), "{name}");
            assert!(w.search(&fake, name, "all").is_ok(), "{name}");
        }
        // No file at all is a first run.
        std::fs::remove_file(&path).unwrap();
        assert_eq!(w.saved(), Saved::default());
    }

    #[test]
    fn a_file_that_goes_bad_while_a_call_is_out_is_left_for_the_switch() {
        /// Breaks the state file, then answers.
        struct Breaks { path: std::path::PathBuf }
        impl Http for Breaks {
            fn post_form(&self, _: &str, _: &[(&str, &str)], _: Duration) -> Result<HttpReply, ()> { Err(()) }
            fn get(&self, _: &str, _: &str, _: u64, _: Duration) -> Result<HttpReply, ()> { Err(()) }
            fn post_public(&self, _: &str, _: &str, _: u64, _: Duration) -> Result<HttpReply, bool> {
                std::fs::write(&self.path, b"junk").unwrap();
                reply(200, &no_results())
            }
        }
        let w = World::new("goes-bad");
        let http = Breaks { path: w.dir.join(FILE_NAME) };
        assert_eq!(w.search(&http, "a", "all"), Err(OFF));
        assert_eq!(std::fs::read(&http.path).unwrap(), b"junk");
        assert!(w.run(&http, |c| set_on_with(c, true)).unwrap().on);
        // The daily check leaves it alone as well.
        assert_eq!(w.health(&http).reason.as_deref(), Some("file"));
        assert_eq!(std::fs::read(&http.path).unwrap(), b"junk");
    }

    #[test]
    fn log_lines_never_carry_words_ids_or_titles() {
        let w = World::new("log");
        let fake = Fake::new(vec![reply(200, &answer(vec![shelf(vec![own_row(9, "Hidden Title Words")])]))]);
        w.search(&fake, "Private Query Words", "all").unwrap();
        let lines = ylog::test_lines();
        assert!(lines.iter().any(|l| l.starts_with("music-search-ok none music-all 200 ")));
        assert!(lines.iter().any(|l| l == "music-all raw=1 kept=1 dropped=0 unknown=0 thumb-drop=0\n"));
        for l in lines {
            for secret in ["Private", "Query", "Hidden", "Title", OWN_PREFIX, "cover9", "music.youtube.com"] { assert!(!l.contains(secret), "{l}"); }
        }
    }

    #[test]
    fn the_commands_check_the_window_label() {
        let whole = include_str!("music_search.rs").replace("\r\n", "\n");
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

use tauri::Manager;
use tauri::WebviewWindow;

static ENGINE: std::sync::OnceLock<Engine> = std::sync::OnceLock::new();

pub(super) fn now_ms() -> u64 { std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0) }

/// Runs one step with the real network, clock and folder. A clock that reads 0 is no clock: nothing runs.
fn with_real<R>(app: &tauri::AppHandle, f: impl FnOnce(&Ctx) -> R) -> Result<R, String> {
    let dir = app.path().app_config_dir().map_err(|_| FAILED.to_string())?;
    if now_ms() == 0 { return Err(FAILED.to_string()) }
    let sleep = |ms: u64| std::thread::sleep(Duration::from_millis(ms));
    Ok(f(&Ctx { http: &super::RealHttp, dir: &dir, now_ms: &now_ms, sleep_ms: &sleep, engine: ENGINE.get_or_init(Engine::new) }))
}

/// A YouTube Music search of one kind (`all`, `featured` or `albums`).
#[tauri::command]
pub async fn wall2_ytmusic_search(window: WebviewWindow, query: String, kind: String) -> Result<MusicAnswer, String> {
    super::require(&window)?;
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || with_real(&app, |ctx| search_with(ctx, &query, &kind).map_err(str::to_string))?).await.map_err(|_| FAILED.to_string())?
}

/// The search's health, after the day's check when it is due.
#[tauri::command]
pub async fn wall2_ytmusic_health(window: WebviewWindow) -> Result<MusicHealth, String> {
    super::require(&window)?;
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || with_real(&app, health_with)).await.map_err(|_| FAILED.to_string())?
}

/// Turns the search on or off; off is kept in the state file and refuses every call.
#[tauri::command]
pub async fn wall2_ytmusic_set_on(window: WebviewWindow, on: bool) -> Result<MusicHealth, String> {
    super::require(&window)?;
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || with_real(&app, |ctx| set_on_with(ctx, on).map_err(str::to_string))?).await.map_err(|_| FAILED.to_string())?
}
