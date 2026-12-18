//! Wall 2 home feeds: reads the task app and the home app from Rust.
//!
//! A native request carries no `Origin` or `Sec-Fetch-Site` header, which the task app
//! requires, and the home app sends no CORS headers, so the web view cannot call either.
//! The two base URLs are private. They are read at call time from `feeds.json` in Wall 2's
//! app config directory and never written to a log, an error message or the repository.

use serde::Serialize;
use serde_json::Value;
use std::io::Read;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;
use tauri::Manager;
use tauri_plugin_opener::OpenerExt;

/// Error text the front end treats as "Not set up".
pub(crate) const NOT_CONFIGURED: &str = "not-configured";
const MAX_BODY: u64 = 1_000_000;
/// The Tasks board has no row limit, so its read may be bigger than the small reads.
const BOARD_MAX_BODY: u64 = 8_000_000;
const TIMEOUT: Duration = Duration::from_secs(8);
const MAX_TITLE_CHARS: usize = 200;
const TASK_LIMIT: usize = 3;
const PORTAL_SUFFIX: &str = ".firewalla.net";
const ACTIONS: [&str; 3] = ["reviewed", "name", "revoke-key"];

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct TaskItem {
    pub id: String,
    pub title: String,
    pub due_at: Option<String>,
    pub due_is_all_day: bool,
    pub quadrant: Option<String>,
    /// Effort estimate (the row's `estimate`): `15`, `30`, `45` or `60plus`; None when the task has none.
    pub est: Option<String>,
    /// Up to three of the row's tags, shaped for display (see `shape_tags`).
    pub tags: Vec<TaskTag>,
    /// Counts and dates for the Tasks board only; empty (and not sent) on the small reads.
    #[serde(flatten)]
    pub extra: BoardExtra,
}

/// What the Tasks board adds to a row: counts and dates, never the notes text, link addresses
/// or file names. A field the store did not send as the right type is absent, never an error.
#[derive(Debug, Clone, PartialEq, Default, Serialize)]
pub struct BoardExtra {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subtasks_total: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subtasks_done: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub has_notes: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub links: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub files: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub comment_count: Option<u32>,
    /// The list's name, resolved from `bucket_id` through `/api/buckets`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub list: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub created_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub updated_at: Option<String>,
    /// The task's subtasks in sort order (id, title, done), for the open row; absent when the store sent none.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subtasks: Option<Vec<SubtaskItem>>,
    /// The raw `bucket_id`, kept to look the list up; not sent to the page.
    #[serde(skip)]
    pub bucket_id: Option<String>,
    /// Done and total of the checklist at the top of the notes (`wall2_checklist`); absent when there is none. Never the notes text.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub checklist: Option<crate::wall2_checklist::ChecklistCount>,
    /// True when the task is mirrored on the DevOps board (its `devops` is an object); absent otherwise. Never the card's id or
    /// address. The menu hides Turn into note and Delete on such a row.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub devops: Option<bool>,
}

/// One subtask of a task, as the open row lists it. The title is capped like a task title.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SubtaskItem {
    pub id: String,
    pub title: String,
    pub done: bool,
    pub sort_order: i64,
}

/// Subtasks kept per task.
const MAX_SUBTASKS: usize = 100;

/// One tag on a task row. `icon` and `color` come from the task app's tag list and are
/// names only (never markup or CSS); both are None when the list had no usable entry.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct TaskTag {
    pub label: String,
    pub icon: Option<String>,
    pub color: Option<String>,
    /// The tag lower-cased: the key into the tag list. Not sent to the page.
    #[serde(skip)]
    key: String,
    /// The tag exactly as the task app stores it. Writes send this, never a key rebuilt from `label`
    /// (title casing is not reversible: a stored `ß` is shown as `SS`).
    #[serde(rename = "key")]
    stored: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FirewallaInfo {
    pub api: String,
    pub box_online: Option<bool>,
    pub checked_at: Option<String>,
    pub alarms24h: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SecuritySummary {
    pub reachable: bool,
    pub stale: bool,
    pub last_scan: Option<String>,
    pub alerts: u64,
    pub firewalla: Option<FirewallaInfo>,
    pub portal_url: Option<String>,
    /// Up to three of the open alerts as one-line rows, newest first. Empty when the home
    /// app's alerts carry no readable text.
    pub top_alerts: Vec<AlertRow>,
}

/// One open alert, reduced to what the network tile shows on one line.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AlertRow {
    pub text: String,
    /// `high`, `medium` or `low`; None when the alert names no severity.
    pub severity: Option<String>,
    /// When the alert was raised, epoch milliseconds; None when unreadable.
    pub at_ms: Option<i64>,
}

// Section: configuration

/// A base URL: `http` or `https` (`https` only when `https_only`), a host and an optional
/// port, and nothing else. Returns the normalized base without a trailing slash.
pub(crate) fn validate_base_url(raw: &str, https_only: bool) -> Result<String, String> {
    let bad = || "feeds.json holds an invalid address".to_string();
    let text = raw.trim();
    let rest = if let Some(r) = text.strip_prefix("https://") {
        r
    } else if let Some(r) = text.strip_prefix("http://") {
        if https_only {
            return Err(bad());
        }
        r
    } else {
        return Err(bad());
    };
    if rest.is_empty() || rest.chars().any(|c| matches!(c, '/' | '?' | '#' | '@' | '\\') || c.is_whitespace() || c.is_control()) {
        return Err(bad());
    }
    let (host, port) = if let Some(inner) = rest.strip_prefix('[') {
        let end = inner.find(']').ok_or_else(bad)?;
        let host = &inner[..end];
        if host.is_empty() || !host.chars().all(|c| c.is_ascii_hexdigit() || c == ':' || c == '.') {
            return Err(bad());
        }
        let tail = &inner[end + 1..];
        let port = match tail.strip_prefix(':') {
            Some(p) => Some(p),
            None if tail.is_empty() => None,
            None => return Err(bad()),
        };
        (host, port)
    } else {
        match rest.split_once(':') {
            Some((h, p)) => (h, Some(p)),
            None => (rest, None),
        }
    };
    if !rest.starts_with('[') {
        if host.is_empty() || !host.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-') {
            return Err(bad());
        }
        if host.starts_with('.') || host.ends_with('.') || host.starts_with('-') {
            return Err(bad());
        }
    }
    if let Some(p) = port {
        let n: u32 = p.parse().map_err(|_| bad())?;
        if !p.chars().all(|c| c.is_ascii_digit()) || n == 0 || n > 65535 {
            return Err(bad());
        }
    }
    Ok(text.to_string())
}

/// Read one key of `feeds.json` text. Missing file content or key is "not configured".
pub(crate) fn base_from_config(json_text: Option<&str>, key: &str, https_only: bool) -> Result<String, String> {
    let text = json_text.ok_or_else(|| NOT_CONFIGURED.to_string())?;
    let value: Value = serde_json::from_str(text).map_err(|_| "feeds.json is not valid JSON".to_string())?;
    match value.get(key).and_then(Value::as_str) {
        Some(s) if !s.trim().is_empty() => validate_base_url(s, https_only),
        _ => Err(NOT_CONFIGURED.to_string()),
    }
}

pub(crate) fn read_base(app: &tauri::AppHandle, key: &str, https_only: bool) -> Result<String, String> {
    let dir = app.path().app_config_dir().map_err(|_| NOT_CONFIGURED.to_string())?;
    let text = std::fs::read_to_string(dir.join("feeds.json")).ok();
    base_from_config(text.as_deref(), key, https_only)
}

// Section: http

pub(crate) fn agent() -> &'static ureq::Agent {
    static AGENT: OnceLock<ureq::Agent> = OnceLock::new();
    AGENT.get_or_init(|| ureq::AgentBuilder::new().timeout(TIMEOUT).redirects(0).build())
}

pub(crate) fn read_body(resp: ureq::Response) -> Result<Vec<u8>, String> {
    read_capped(resp.into_reader(), MAX_BODY)
}

/// At most `cap` bytes from a reader; one byte more is "too large".
fn read_capped(reader: impl Read, cap: u64) -> Result<Vec<u8>, String> {
    let mut buf = Vec::new();
    reader.take(cap + 1).read_to_end(&mut buf).map_err(|_| "Could not read the answer".to_string())?;
    if buf.len() as u64 > cap {
        return Err("The answer was too large".to_string());
    }
    Ok(buf)
}

/// With redirects off, a 3xx comes back as a success from the client; only 2xx counts here.
fn status_ok(code: u16) -> bool {
    (200..300).contains(&code)
}

pub(crate) fn require_ok(resp: ureq::Response) -> Result<ureq::Response, String> {
    let code = resp.status();
    if status_ok(code) {
        Ok(resp)
    } else {
        Err(format!("The service answered {code}"))
    }
}

pub(crate) fn describe(err: ureq::Error) -> String {
    match err {
        ureq::Error::Status(code, _) => format!("The service answered {code}"),
        ureq::Error::Transport(_) => "Could not reach the service".to_string(),
    }
}

pub(crate) fn get_json(url: &str) -> Result<Value, String> {
    get_json_with_timeout(url, TIMEOUT)
}

/// `get_json` with its own body cap, for the one read that is allowed to be big (the Tasks board).
fn get_json_capped(url: &str, cap: u64) -> Result<Value, String> {
    let resp = agent().get(url).set("Accept", "application/json").call().map_err(describe)?;
    let resp = require_ok(resp)?;
    serde_json::from_slice(&read_capped(resp.into_reader(), cap)?).map_err(|_| "The answer was not JSON".to_string())
}

/// `get_json` with its own whole-request timeout, for reads that are optional and must not hold up the rest.
pub(crate) fn get_json_with_timeout(url: &str, timeout: Duration) -> Result<Value, String> {
    let resp = agent().get(url).set("Accept", "application/json").timeout(timeout).call().map_err(describe)?;
    let resp = require_ok(resp)?;
    serde_json::from_slice(&read_body(resp)?).map_err(|_| "The answer was not JSON".to_string())
}

// Section: local day

pub(crate) fn now_epoch() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

/// Seconds the PC's local clock is ahead of UTC at the instant `utc` (daylight saving
/// included). Zero when the system will not say.
#[cfg(windows)]
pub(crate) fn local_offset_secs(utc: i64) -> i64 {
    use windows::Win32::Foundation::SYSTEMTIME;
    use windows::Win32::System::Time::SystemTimeToTzSpecificLocalTime;
    let (y, m, d) = crate::wall2_meet::civil_from_days(utc.div_euclid(86_400));
    let rem = utc.rem_euclid(86_400);
    let universal = SYSTEMTIME {
        wYear: y as u16,
        wMonth: m as u16,
        wDayOfWeek: 0,
        wDay: d as u16,
        wHour: (rem / 3600) as u16,
        wMinute: ((rem % 3600) / 60) as u16,
        wSecond: (rem % 60) as u16,
        wMilliseconds: 0,
    };
    let mut local = SYSTEMTIME::default();
    // SAFETY: both pointers are valid for the call; None means the current time zone.
    if unsafe { SystemTimeToTzSpecificLocalTime(None, &universal, &mut local) }.is_err() {
        return 0;
    }
    let secs = days_from_civil(local.wYear as i64, local.wMonth as i64, local.wDay as i64) * 86_400
        + local.wHour as i64 * 3600
        + local.wMinute as i64 * 60
        + local.wSecond as i64;
    secs - utc
}

#[cfg(not(windows))]
pub(crate) fn local_offset_secs(_utc: i64) -> i64 {
    0
}

/// Epoch seconds of the last local midnight at or before `utc`, given the zone's offset.
pub(crate) fn local_midnight(utc: i64, off: &dyn Fn(i64) -> i64) -> i64 {
    let local = utc + off(utc);
    let midnight_local = local.div_euclid(86_400) * 86_400;
    // The offset can differ between now and midnight (a clock change in between), so ask
    // again at the first guess.
    let guess = midnight_local - off(utc);
    midnight_local - off(guess)
}

// Section: tasks

pub(crate) fn valid_task_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

fn as_id(v: &Value) -> Option<String> {
    match v {
        Value::String(s) if !s.is_empty() => Some(s.clone()),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

/// `est` as the wall shows it: `15`, `30`, `45` or `60plus`. Text or a number is read;
/// anything else is None. A number of 60 or more is `60plus`.
fn read_est(v: Option<&Value>) -> Option<String> {
    let minutes = match v? {
        Value::String(s) => match s.trim() {
            "60plus" => return Some("60plus".to_string()),
            other => other.parse::<u64>().ok()?,
        },
        Value::Number(n) => n.as_u64()?,
        _ => return None,
    };
    match minutes {
        15 | 30 | 45 => Some(minutes.to_string()),
        m if m >= 60 => Some("60plus".to_string()),
        _ => None,
    }
}

/// Minutes an `est` counts for in a sum (`60plus` counts as 60).
fn est_minutes(est: Option<&str>) -> u64 {
    match est {
        Some("15") => 15,
        Some("30") => 30,
        Some("45") => 45,
        Some("60plus") => 60,
        _ => 0,
    }
}

/// What `wall2_tasks_summary` keeps. Every field is optional.
#[derive(Debug, Default, Clone, Copy)]
struct Filters<'a> {
    /// Keep tasks whose `tags` contains this (case ignored).
    tag: Option<&'a str>,
    /// Drop tasks whose `tags` contains this (case ignored).
    not_tag: Option<&'a str>,
    /// Keep tasks whose `bucket_id` is this id.
    bucket_id: Option<&'a str>,
    /// Tags kept per row; None keeps the usual three (the board keeps them all).
    max_tags: Option<usize>,
}

fn has_tag(t: &Value, want: &str) -> bool {
    t.get("tags")
        .and_then(Value::as_array)
        .is_some_and(|tags| tags.iter().filter_map(Value::as_str).any(|have| have.trim().eq_ignore_ascii_case(want)))
}

/// Open tasks only (`kind` task, `status` open), every one in server order, narrowed by the filters.
fn open_tasks(body: &Value, f: Filters) -> Vec<TaskItem> {
    let Some(rows) = body.get("tasks").and_then(Value::as_array) else {
        return Vec::new();
    };
    rows.iter()
        .filter(|t| t.get("kind").and_then(Value::as_str) == Some("task") && t.get("status").and_then(Value::as_str) == Some("open"))
        .filter(|t| f.tag.map_or(true, |want| has_tag(t, want)))
        .filter(|t| f.not_tag.map_or(true, |want| !has_tag(t, want)))
        .filter(|t| f.bucket_id.map_or(true, |id| t.get("bucket_id").and_then(Value::as_str) == Some(id)))
        .filter_map(|t| {
            let id = as_id(t.get("id")?)?;
            let raw_title = t.get("title").and_then(Value::as_str).unwrap_or("");
            let title: String = raw_title.chars().take(MAX_TITLE_CHARS).collect();
            Some(TaskItem {
                id,
                title,
                due_at: t.get("due_at").and_then(Value::as_str).map(str::to_string),
                due_is_all_day: t.get("due_is_all_day").and_then(Value::as_bool).unwrap_or(false),
                quadrant: t.get("quadrant").and_then(Value::as_str).map(str::to_string),
                est: read_est(t.get("estimate")),
                tags: shape_tags_n(t.get("tags"), f.tag, f.max_tags.unwrap_or(MAX_ROW_TAGS)),
                extra: BoardExtra::default(),
            })
        })
        .collect()
}

// Section: task tags

/// Tags a row shows at most.
const MAX_ROW_TAGS: usize = 3;
/// Characters a displayed tag may have.
const MAX_TAG_CHARS: usize = 40;
/// Entries kept from the task app's tag list.
const MAX_TAG_META: usize = 200;
/// How long the last good tag list is reused before it is read again.
const TAG_META_TTL_SECS: i64 = 600;
/// After a failed tag list read, how long before the next try (the tasks read still goes on).
const TAG_META_RETRY_SECS: i64 = 60;
/// How long the last good tag list keeps serving when every read since has failed.
const TAG_META_KEEP_SECS: i64 = 3600;
/// The task app's colour names; anything else in its tag list is dropped.
const TAG_COLORS: [&str; 11] = ["teal", "blue", "green", "pink", "magenta", "lime", "brown", "slate", "khaki", "orange", "red"];

/// A character a displayed tag or tag name may not hold: a control character, or one of the
/// invisible format characters that can reorder or hide text (direction marks and overrides,
/// isolates, zero width characters, the soft hyphen, the byte order mark).
pub(crate) fn is_unsafe_char(c: char) -> bool {
    c.is_control()
        || matches!(c, '\u{ad}' | '\u{61c}' | '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{2064}' | '\u{2066}'..='\u{206f}' | '\u{feff}')
}

/// The tags a row shows: each tag string trimmed, empty ones dropped, those with a control
/// or invisible format character, or over 40 characters, dropped, duplicates dropped after lower-casing, the tag
/// the read filtered by (`drop`, case ignored) dropped, and at most three kept. The rule is
/// looser than `valid_tag` (which guards the filters the page sends): the owner's own tags
/// may carry accents or dots. The text stays plain text; the page never reads it as markup.
fn shape_tags(raw: Option<&Value>, drop: Option<&str>) -> Vec<TaskTag> {
    shape_tags_n(raw, drop, MAX_ROW_TAGS)
}

/// `shape_tags` with the cap handed in (the Tasks board keeps every tag).
fn shape_tags_n(raw: Option<&Value>, drop: Option<&str>, max: usize) -> Vec<TaskTag> {
    let Some(list) = raw.and_then(Value::as_array) else {
        return Vec::new();
    };
    let drop = drop.map(|d| d.trim().to_lowercase());
    let mut out: Vec<TaskTag> = Vec::new();
    for raw in list.iter().filter_map(Value::as_str) {
        let name = raw.trim();
        if name.is_empty() || name.chars().count() > MAX_TAG_CHARS || name.chars().any(is_unsafe_char) {
            continue;
        }
        let key = name.to_lowercase();
        if drop.as_deref() == Some(key.as_str()) || out.iter().any(|t| t.key == key) {
            continue;
        }
        out.push(TaskTag { label: tag_label(name), icon: None, color: None, key, stored: raw.to_string() });
        if out.len() >= max {
            break;
        }
    }
    out
}

/// Two letter words that stay in ordinary title case ("To Do", "My Garden"), not capitals.
const SHORT_WORDS: [&str; 26] = [
    "am", "an", "as", "at", "be", "by", "do", "go", "he", "if", "in", "is", "it", "me", "my", "no", "of", "oh", "ok", "on", "or", "so", "to", "up", "us", "we",
];

/// A tag as it reads on the wall. A tag typed with any capital letter keeps its text.
/// Otherwise the first letter of the tag and of each word after a space, slash, hyphen or
/// ampersand is a capital ("r&d" is "R&D": the letters around an ampersand each start a
/// word), with two generic acronym rules: a word of exactly two letters is written in
/// capitals unless it is one of the common words in `SHORT_WORDS`, and a word of up to five
/// letters with no vowel (a, e, i, o, u, y) is written in capitals. There is no table of tag
/// names here; a tag that reads wrong can be given an exception.
fn tag_label(name: &str) -> String {
    if name.chars().any(char::is_uppercase) {
        return name.to_string();
    }
    let mut out = String::with_capacity(name.len());
    let mut word = String::new();
    let flush = |word: &mut String, out: &mut String| {
        let letters = word.chars().count();
        let all_alpha = word.chars().all(char::is_alphabetic);
        let no_vowel = !word.chars().any(|c| matches!(c, 'a' | 'e' | 'i' | 'o' | 'u' | 'y'));
        let two_letter_acronym = letters == 2 && !SHORT_WORDS.contains(&word.as_str());
        if all_alpha && (two_letter_acronym || ((1..=5).contains(&letters) && no_vowel)) {
            out.extend(word.chars().flat_map(char::to_uppercase));
        } else {
            let mut chars = word.chars();
            if let Some(first) = chars.next() {
                out.extend(first.to_uppercase());
                out.push_str(chars.as_str());
            }
        }
        word.clear();
    };
    for c in name.chars() {
        if matches!(c, ' ' | '/' | '-' | '&') {
            flush(&mut word, &mut out);
            out.push(c);
        } else {
            word.push(c);
        }
    }
    flush(&mut word, &mut out);
    out
}

/// What the task app's tag list says about one tag.
#[derive(Debug, Clone, PartialEq)]
struct TagMeta {
    icon: Option<String>,
    color: Option<String>,
}

type TagMetaMap = std::collections::HashMap<String, TagMeta>;

/// A Tabler icon name: 1 to 64 of `a-z`, `0-9` and `-`.
fn valid_icon_name(icon: &str) -> bool {
    (1..=64).contains(&icon.len()) && icon.bytes().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
}

/// The task app's `GET /api/tags` answer as a map from lower-cased name to icon and colour.
/// At most 200 entries; an entry that is not an object or has no usable name is dropped; an
/// icon that is not a plain Tabler name and a colour outside the eleven names are dropped
/// from their entry.
fn parse_tag_meta(body: &Value) -> TagMetaMap {
    let mut map = TagMetaMap::new();
    let Some(list) = body.get("tags").and_then(Value::as_array) else {
        return map;
    };
    for entry in list.iter().take(MAX_TAG_META) {
        let Some(obj) = entry.as_object() else {
            continue;
        };
        let Some(name) = obj.get("name").and_then(Value::as_str) else {
            continue;
        };
        let key = name.trim().to_lowercase();
        if key.is_empty() || key.chars().count() > MAX_TAG_CHARS || key.chars().any(is_unsafe_char) {
            continue;
        }
        let icon = obj.get("icon").and_then(Value::as_str).filter(|i| valid_icon_name(i)).map(str::to_string);
        let color = obj.get("color").and_then(Value::as_str).filter(|c| TAG_COLORS.contains(c)).map(str::to_string);
        map.insert(key, TagMeta { icon, color });
    }
    map
}

/// Give every row tag its icon and colour from the tag list (matched by lower-cased name).
fn join_tag_meta(tasks: &mut [TaskItem], meta: &TagMetaMap) {
    for tag in tasks.iter_mut().flat_map(|t| t.tags.iter_mut()) {
        if let Some(m) = meta.get(&tag.key) {
            tag.icon = m.icon.clone();
            tag.color = m.color.clone();
        }
    }
}

/// The last good tag list and when it was read or last failed (epoch seconds).
#[derive(Default)]
struct TagCache {
    map: TagMetaMap,
    good_at: Option<i64>,
    failed_at: Option<i64>,
}

static TAG_CACHE: Mutex<Option<TagCache>> = Mutex::new(None);

/// Whether the tag list should be read now: never read, or the good copy is ten minutes
/// old, and not within a minute of a failed attempt.
fn tag_meta_due(now: i64, good_at: Option<i64>, failed_at: Option<i64>) -> bool {
    if failed_at.is_some_and(|f| now - f < TAG_META_RETRY_SECS) {
        return false;
    }
    good_at.map_or(true, |g| now - g >= TAG_META_TTL_SECS)
}

/// The task app's tag list for the rows in `tasks`, from memory when it is under ten
/// minutes old. A failed read never fails the tasks read: the last good list keeps serving
/// for at most an hour from when it was read, after which the rows carry their tags with no
/// icon and no colour until a read works. Not read at all when no row has a tag.
fn tag_meta_for(base: &str, tasks: &[TaskItem]) -> TagMetaMap {
    tag_meta_with(&TAG_CACHE, now_epoch(), tasks, &|| get_json(&format!("{base}/api/tags")))
}

/// `tag_meta_for` with its cache, clock and read handed in, so a test can drive the real
/// decisions: a good read, time passing, a failed read, more time passing.
fn tag_meta_with(cache: &Mutex<Option<TagCache>>, now: i64, tasks: &[TaskItem], fetch: &dyn Fn() -> Result<Value, String>) -> TagMetaMap {
    if tasks.iter().all(|t| t.tags.is_empty()) {
        return TagMetaMap::new();
    }
    // What the cache can serve now: its list while under an hour old, else nothing.
    let serve = |c: Option<&TagCache>| match c {
        Some(c) if c.good_at.is_some_and(|g| now - g < TAG_META_KEEP_SECS) => c.map.clone(),
        _ => TagMetaMap::new(),
    };
    let (due, held) = match cache.lock() {
        Ok(guard) => {
            let c = guard.as_ref();
            (tag_meta_due(now, c.and_then(|c| c.good_at), c.and_then(|c| c.failed_at)), serve(c))
        }
        Err(_) => return TagMetaMap::new(),
    };
    if !due {
        return held;
    }
    // The lock is not held across the request, so another read never waits on it.
    let fetched = fetch().map(|body| parse_tag_meta(&body));
    let Ok(mut guard) = cache.lock() else {
        return held;
    };
    let entry = guard.get_or_insert_with(TagCache::default);
    match fetched {
        Ok(map) => {
            entry.map = map;
            entry.good_at = Some(now);
            entry.failed_at = None;
        }
        Err(_) => entry.failed_at = Some(now),
    }
    serve(Some(entry))
}

/// Open tasks only, the first three in server order.
fn pick_tasks(body: &Value) -> Vec<TaskItem> {
    let mut all = open_tasks(body, Filters::default());
    all.truncate(TASK_LIMIT);
    all
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DueTomorrow {
    pub count: u64,
    pub est_minutes: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TasksSummary {
    pub next: Vec<TaskItem>,
    pub remaining: u64,
    pub due_tomorrow: DueTomorrow,
    /// With the `due` filter: how many tasks are due today or overdue, before the limit.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub due_today: Option<u64>,
}

/// A tag: 1 to 40 characters, `^[A-Za-z0-9][A-Za-z0-9 &/_-]{0,39}$`.
fn valid_tag(tag: &str) -> bool {
    let mut chars = tag.chars();
    chars.next().is_some_and(|c| c.is_ascii_alphanumeric())
        && tag.chars().count() <= 40
        && chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, ' ' | '&' | '/' | '_' | '-'))
}

/// A list name: 1 to 60 characters, no control characters.
fn valid_list_name(name: &str) -> bool {
    (1..=60).contains(&name.chars().count()) && !name.chars().any(char::is_control)
}

type CheckedFilters = (Option<String>, Option<String>, Option<String>);

/// Trim the three filters, then validate them. A value of only spaces is refused.
#[allow(non_snake_case)]
fn check_filters(tag: Option<String>, notTag: Option<String>, list: Option<String>) -> Result<CheckedFilters, String> {
    let trim = |v: Option<String>| v.map(|s| s.trim().to_string());
    let (tag, notTag, list) = (trim(tag), trim(notTag), trim(list));
    if tag.as_deref().is_some_and(|t| !valid_tag(t)) || notTag.as_deref().is_some_and(|t| !valid_tag(t)) {
        return Err("Invalid tag".to_string());
    }
    if list.as_deref().is_some_and(|l| !valid_list_name(l)) {
        return Err("Invalid list name".to_string());
    }
    Ok((tag, notTag, list))
}

/// The id of the bucket whose `name` equals `want`, ignoring case and outer spaces.
fn find_bucket(body: &Value, want: &str) -> Option<String> {
    let want = want.trim().to_lowercase();
    body.get("buckets")?
        .as_array()?
        .iter()
        .find(|b| b.get("name").and_then(Value::as_str).is_some_and(|n| n.trim().to_lowercase() == want))
        .and_then(|b| as_id(b.get("id")?))
}

/// Most list names `wall2_tasks_lists` returns.
const MAX_LISTS: usize = 24;
/// Longest list name kept, in characters; anything longer is dropped, as it would be far wider than a chip.
const MAX_LIST_CHARS: usize = 60;

/// The bucket names of an `/api/buckets` answer, in the app's order: each trimmed, empty ones and
/// ones with a control or invisible format character or over 60 characters dropped, duplicates
/// dropped after lower-casing, at most 24.
fn bucket_names(body: &Value) -> Vec<String> {
    let Some(list) = body.get("buckets").and_then(Value::as_array) else {
        return Vec::new();
    };
    let mut out: Vec<String> = Vec::new();
    for name in list.iter().filter_map(|b| b.get("name").and_then(Value::as_str)) {
        let name = name.trim();
        if name.is_empty() || name.chars().count() > MAX_LIST_CHARS || name.chars().any(is_unsafe_char) {
            continue;
        }
        if out.iter().any(|n| n.to_lowercase() == name.to_lowercase()) {
            continue;
        }
        out.push(name.to_string());
        if out.len() == MAX_LISTS {
            break;
        }
    }
    out
}

/// Whether a task is due on the local day that starts at `tomorrow` (epoch seconds) and
/// ends at `after`. A timed task is compared by instant; an all-day one by its date text.
fn due_tomorrow(t: &TaskItem, tomorrow: i64, after: i64, tomorrow_date: &str) -> bool {
    let Some(due) = t.due_at.as_deref() else {
        return false;
    };
    if t.due_is_all_day {
        return due.get(..10) == Some(tomorrow_date);
    }
    parse_iso(due).is_some_and(|secs| secs >= tomorrow as f64 && secs < after as f64)
}

/// The three next tasks, how many more are open, and what is due tomorrow (local day).
#[cfg(test)]
fn summarize(body: &Value, f: Filters, now: i64, off: &dyn Fn(i64) -> i64) -> TasksSummary {
    summarize_n(body, f, now, off, TASK_LIMIT)
}

/// Home's chores ask for more rows than three (a list that scrolls): at most this many.
const MAX_TASK_LIMIT: usize = 20;
/// The `due` filter lists every task due today or overdue: at most this many rows.
const MAX_DUE_LIMIT: usize = 60;

/// The `limit` a caller asked for, 1 to `MAX_TASK_LIMIT` (`MAX_DUE_LIMIT` with the `due`
/// filter); three when it names none.
fn task_limit(limit: Option<u32>, due: bool) -> usize {
    let cap = if due { MAX_DUE_LIMIT } else { MAX_TASK_LIMIT };
    limit.map_or(TASK_LIMIT, |n| (n as usize).clamp(1, cap))
}

/// The one value `due` may have.
fn check_due(due: Option<String>) -> Result<bool, String> {
    match due.as_deref().map(str::trim) {
        None => Ok(false),
        Some("today") => Ok(true),
        Some(_) => Err("Invalid due filter".to_string()),
    }
}

/// Where a task's due date falls against the local day that starts at `today` and ends at
/// `tomorrow` (epoch seconds); `today_date` is that day as `YYYY-MM-DD`. A timed task is
/// compared by instant, an all-day one (or a bare date) by its date text. No due date or an
/// unreadable one is `Later`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum DueWhen {
    Overdue,
    Today,
    Later,
}

fn due_when(t: &TaskItem, today: i64, tomorrow: i64, today_date: &str) -> DueWhen {
    let Some(due) = t.due_at.as_deref() else {
        return DueWhen::Later;
    };
    let bare = due.len() == 10;
    if t.due_is_all_day || bare {
        let Some(date) = due.get(..10).filter(|d| {
            d.bytes().enumerate().all(|(i, c)| if i == 4 || i == 7 { c == b'-' } else { c.is_ascii_digit() })
        }) else {
            return DueWhen::Later;
        };
        return match date.cmp(today_date) {
            std::cmp::Ordering::Less => DueWhen::Overdue,
            std::cmp::Ordering::Equal => DueWhen::Today,
            std::cmp::Ordering::Greater => DueWhen::Later,
        };
    }
    match parse_iso(due) {
        Some(secs) if secs < today as f64 => DueWhen::Overdue,
        Some(secs) if secs < tomorrow as f64 => DueWhen::Today,
        _ => DueWhen::Later,
    }
}

/// As `summarize`, with the first `limit` tasks as `next`.
#[cfg(test)]
fn summarize_n(body: &Value, f: Filters, now: i64, off: &dyn Fn(i64) -> i64, limit: usize) -> TasksSummary {
    summarize_core(body, f, now, off, limit, false)
}

/// The tasks due today or overdue (local day), overdue ones first and each group in server
/// order (`open_tasks` keeps the task app's own order, which is not sorted by due date),
/// the first `limit` of them as `next`, `remaining` the rest, `due_today` the whole count.
#[cfg(test)]
fn summarize_due(body: &Value, f: Filters, now: i64, off: &dyn Fn(i64) -> i64, limit: usize) -> TasksSummary {
    summarize_core(body, f, now, off, limit, true)
}

fn summarize_core(body: &Value, f: Filters, now: i64, off: &dyn Fn(i64) -> i64, limit: usize, due_only: bool) -> TasksSummary {
    let all = open_tasks(body, f);
    let today = local_midnight(now, off);
    let tomorrow = local_midnight(today + 36 * 3600, off);
    let after = local_midnight(today + 60 * 3600, off);
    let (y, m, d) = crate::wall2_meet::civil_from_days((tomorrow + off(tomorrow)).div_euclid(86_400));
    let date = format!("{y:04}-{m:02}-{d:02}");
    let mut count = 0;
    let mut est_total = 0;
    for t in all.iter().filter(|t| due_tomorrow(t, tomorrow, after, &date)) {
        count += 1;
        est_total += est_minutes(t.est.as_deref());
    }
    let (all, due_today) = if due_only {
        let (y, m, d) = crate::wall2_meet::civil_from_days((today + off(today)).div_euclid(86_400));
        let today_date = format!("{y:04}-{m:02}-{d:02}");
        let (mut overdue, mut todays) = (Vec::new(), Vec::new());
        for t in all {
            match due_when(&t, today, tomorrow, &today_date) {
                DueWhen::Overdue => overdue.push(t),
                DueWhen::Today => todays.push(t),
                DueWhen::Later => {}
            }
        }
        overdue.extend(todays);
        let n = overdue.len() as u64;
        (overdue, Some(n))
    } else {
        (all, None)
    };
    let remaining = all.len().saturating_sub(limit) as u64;
    let next = all.into_iter().take(limit).collect();
    TasksSummary { next, remaining, due_tomorrow: DueTomorrow { count, est_minutes: est_total }, due_today }
}

/// The next tasks with optional filters: `tag`, `notTag` (task tags) and `list` (a list
/// name, resolved to its bucket through `/api/buckets`). None of them goes into a URL. An
/// unknown list name gives an empty summary, not an error.
#[tauri::command]
#[allow(non_snake_case)]
pub async fn wall2_tasks_summary(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    tag: Option<String>,
    notTag: Option<String>,
    list: Option<String>,
    limit: Option<u32>,
    due: Option<String>,
) -> Result<TasksSummary, String> {
    crate::wall2_meet::require_wall2(window.label())?;
    let (tag, notTag, list) = check_filters(tag, notTag, list)?;
    let due = check_due(due)?;
    let limit = task_limit(limit, due);
    let base = read_base(&app, "tasksBaseUrl", true)?;
    tauri::async_runtime::spawn_blocking(move || {
        let bucket_id = match list.as_deref() {
            None => None,
            Some(name) => {
                let buckets = get_json(&format!("{base}/api/buckets"))?;
                match find_bucket(&buckets, name) {
                    Some(id) => Some(id),
                    None => return Ok(summarize_core(&Value::Null, Filters::default(), now_epoch(), &local_offset_secs, TASK_LIMIT, due)),
                }
            }
        };
        let body = get_json(&format!("{base}/api/tasks?status=open"))?;
        let f = Filters { tag: tag.as_deref(), not_tag: notTag.as_deref(), bucket_id: bucket_id.as_deref(), max_tags: None };
        let mut summary = summarize_core(&body, f, now_epoch(), &local_offset_secs, limit, due);
        // The tag list is read only when a row has tags, and a failed read leaves the rows as they are.
        let meta = tag_meta_for(&base, &summary.next);
        join_tag_meta(&mut summary.next, &meta);
        remember_shown_n(&read_key(&tag, &notTag, &list, due), &summary.next, limit);
        Ok(summary)
    })
    .await
    .map_err(|_| "The request did not finish".to_string())?
}

/// The names of the task app's lists (its buckets), for the Shelf's chips.
#[tauri::command]
pub async fn wall2_tasks_lists(window: tauri::WebviewWindow, app: tauri::AppHandle) -> Result<Vec<String>, String> {
    crate::wall2_meet::require_wall2(window.label())?;
    let base = read_base(&app, "tasksBaseUrl", true)?;
    tauri::async_runtime::spawn_blocking(move || {
        let body = get_json(&format!("{base}/api/buckets"))?;
        Ok(bucket_names(&body))
    })
    .await
    .map_err(|_| "The request did not finish".to_string())?
}

#[tauri::command]
pub async fn wall2_tasks_next(window: tauri::WebviewWindow, app: tauri::AppHandle) -> Result<Vec<TaskItem>, String> {
    crate::wall2_meet::require_wall2(window.label())?;
    let base = read_base(&app, "tasksBaseUrl", true)?;
    tauri::async_runtime::spawn_blocking(move || {
        let body = get_json(&format!("{base}/api/tasks?status=open"))?;
        let tasks = pick_tasks(&body);
        remember_shown("next", &tasks);
        Ok(tasks)
    })
    .await
    .map_err(|_| "The request did not finish".to_string())?
}

/// Ids the Tasks board showed in its last good read; the board has no row limit, so it keeps
/// its own list instead of the bounded one the small reads share.
static BOARD_SHOWN: Mutex<Vec<String>> = Mutex::new(Vec::new());

/// Ids the wall itself made this session, newest last, at most `ADDED_MAX`. Board reads never clear it, so a board read
/// that lands between an add and its estimate, tags and list writes cannot turn those writes into "Unknown task".
static ADDED_THIS_SESSION: Mutex<Vec<String>> = Mutex::new(Vec::new());
const ADDED_MAX: usize = 50;

/// The ids a board write may name: the last board read's, then the ones the wall added this session.
pub(crate) fn board_ids() -> Vec<String> {
    let mut ids = BOARD_SHOWN.lock().map(|ids| ids.clone()).unwrap_or_default();
    if let Ok(added) = ADDED_THIS_SESSION.lock() {
        ids.extend(added.iter().cloned());
    }
    ids
}

/// Every open task (no row limit, every tag), for the Tasks tab. Same window gate and address
/// as the small reads. The ids it returns can be opened with `wall2_open_task`.
#[tauri::command]
pub async fn wall2_tasks_board(window: tauri::WebviewWindow, app: tauri::AppHandle) -> Result<Vec<TaskItem>, String> {
    crate::wall2_meet::require_wall2(window.label())?;
    let base = read_base(&app, "tasksBaseUrl", true)?;
    tauri::async_runtime::spawn_blocking(move || {
        let body = get_json_capped(&format!("{base}/api/tasks?status=open"), BOARD_MAX_BODY)?;
        let mut tasks = board_tasks(&body)?;
        if let Ok(mut holds) = BOARD_TAGS.lock() {
            *holds = board_tag_holds(&body);
        }
        let meta = tag_meta_for(&base, &tasks);
        join_tag_meta(&mut tasks, &meta);
        if tasks.iter().any(|t| t.extra.bucket_id.is_some()) {
            // Optional read: a slow answer just drops the list names.
            if let Ok(buckets) = get_json_with_timeout(&format!("{base}/api/buckets"), Duration::from_secs(2)) {
                join_list_names(&mut tasks, &buckets);
            }
        }
        // Subtask ids and shown ids are written together under one lock, so a tick checks against one read.
        if let Ok(mut held) = BOARD_SUBS.lock() {
            held.0 = tasks.iter().filter_map(|t| t.extra.subtasks.as_ref().map(|l| (t.id.clone(), l.iter().map(|s| s.id.clone()).collect()))).collect();
            held.1 = tasks.iter().map(|t| t.id.clone()).collect();
        }
        if let Ok(mut dues) = BOARD_DUES.lock() {
            *dues = tasks.iter().filter_map(|t| Some((t.id.clone(), due_day_of(t.due_at.as_deref()?, t.due_is_all_day, &local_offset_secs)?))).collect();
        }
        if let Ok(mut ids) = BOARD_SHOWN.lock() {
            *ids = tasks.iter().map(|t| t.id.clone()).collect();
        }
        Ok(tasks)
    })
    .await
    .map_err(|_| "The request did not finish".to_string())?
}

/// From the board's last good read, held under one lock: per task id the subtask ids it showed (a subtask can be ticked only
/// through the task that listed it), and the task ids it showed.
type BoardSubs = (std::collections::HashMap<String, Vec<String>>, Vec<String>);
static BOARD_SUBS: std::sync::LazyLock<Mutex<BoardSubs>> = std::sync::LazyLock::new(Default::default);

/// What the board's last read holds for one task's tags that the wall must not lose: the entries it does not show
/// (not text, empty, over 40 characters, or with a control or invisible character) kept as the store sent them, and
/// how many tags the task holds in all.
#[derive(Debug, Clone, Default, PartialEq)]
struct TagHold {
    hidden: Vec<Value>,
    total: usize,
}

/// Per task id, from the board's last good read (replaced by each read, and by each tag write for its task).
static BOARD_TAGS: std::sync::LazyLock<Mutex<std::collections::HashMap<String, TagHold>>> = std::sync::LazyLock::new(Default::default);

/// The tag entries `shape_tags_n` leaves out as unfit to show (a repeat of a shown tag is not one of them).
fn hold_of(raw: Option<&Value>) -> TagHold {
    let list = raw.and_then(Value::as_array).cloned().unwrap_or_default();
    let hidden = list
        .iter()
        .filter(|v| match v.as_str().map(str::trim) {
            Some(name) => name.is_empty() || name.chars().count() > MAX_TAG_CHARS || name.chars().any(is_unsafe_char),
            None => true,
        })
        .cloned()
        .collect();
    TagHold { hidden, total: list.len() }
}

/// The holds for every open task of a board answer, from the first open row of each id (as `board_tasks` reads it).
fn board_tag_holds(body: &Value) -> std::collections::HashMap<String, TagHold> {
    let mut out = std::collections::HashMap::new();
    for r in body.get("tasks").and_then(Value::as_array).into_iter().flatten() {
        if r.get("kind").and_then(Value::as_str) == Some("task") && r.get("status").and_then(Value::as_str) == Some("open") {
            if let Some(id) = r.get("id").and_then(as_id) {
                out.entry(id).or_insert_with(|| hold_of(r.get("tags")));
            }
        }
    }
    out
}

/// Every open task in server order, with all its tags, the first of any repeated id. A missing or
/// non-array `tasks` is an error (the front end keeps its last good board); `[]` is a valid empty list.
fn board_tasks(body: &Value) -> Result<Vec<TaskItem>, String> {
    if !body.get("tasks").is_some_and(Value::is_array) {
        return Err("The answer was not a task list".to_string());
    }
    let mut seen = std::collections::HashSet::new();
    let mut tasks = open_tasks(body, Filters { max_tags: Some(usize::MAX), ..Filters::default() });
    tasks.retain(|t| seen.insert(t.id.clone()));
    // The extras come from the same record the retained task did: the first open task row of that id.
    let mut raw: std::collections::HashMap<String, &Value> = std::collections::HashMap::new();
    for r in body.get("tasks").and_then(Value::as_array).into_iter().flatten() {
        if r.get("kind").and_then(Value::as_str) == Some("task") && r.get("status").and_then(Value::as_str) == Some("open") {
            if let Some(id) = r.get("id").and_then(as_id) {
                raw.entry(id).or_insert(r);
            }
        }
    }
    for t in &mut tasks {
        if let Some(r) = raw.get(&t.id) {
            t.extra = board_extra(r);
        }
    }
    Ok(tasks)
}

/// A count from an array field: its length, or None when the field is absent or not an array.
fn array_len(v: Option<&Value>) -> Option<u32> {
    v?.as_array().map(|a| a.len().min(u32::MAX as usize) as u32)
}

/// A timestamp kept only when it is a plain string of sane length with no control characters.
fn plain_stamp(v: Option<&Value>) -> Option<String> {
    let s = v?.as_str()?.trim();
    (!s.is_empty() && s.len() <= 40 && !s.chars().any(is_unsafe_char)).then(|| s.to_string())
}

/// The counts and dates of one raw task. Each bad field is dropped on its own.
fn board_extra(t: &Value) -> BoardExtra {
    let subs = t.get("subtasks").and_then(Value::as_array);
    let done = subs.map(|a| {
        a.iter()
            // The store's contract writes `done` as 0|1 or a bool (never a string), so strings count as not done.
            .filter(|s| match s.get("done") {
                Some(Value::Bool(b)) => *b,
                Some(Value::Number(n)) => n.as_i64().is_some_and(|n| n != 0),
                _ => false,
            })
            .count() as u32
    });
    BoardExtra {
        subtasks_total: subs.map(|a| a.len().min(u32::MAX as usize) as u32),
        subtasks_done: done,
        has_notes: t.get("notes").and_then(Value::as_str).map(|n| !n.trim().is_empty()),
        links: array_len(t.get("links")),
        files: array_len(t.get("attachments")),
        comment_count: t.get("comment_count").and_then(Value::as_u64).map(|n| n.min(u32::MAX as u64) as u32),
        list: None,
        created_at: plain_stamp(t.get("created_at")),
        updated_at: plain_stamp(t.get("updated_at")),
        subtasks: shape_subtasks(subs),
        bucket_id: t.get("bucket_id").and_then(as_id_ref),
        checklist: t.get("notes").and_then(Value::as_str).and_then(crate::wall2_checklist::count),
        devops: t.get("devops").is_some_and(Value::is_object).then_some(true),
    }
}

/// The subtasks a row can list: those with a usable id (checked like a task id), in `sort_order` (then the store's order), at most
/// `MAX_SUBTASKS`. None when the store sent no array or no usable entry. A `done` that is not 0|1 or a bool counts as not done.
fn shape_subtasks(subs: Option<&Vec<Value>>) -> Option<Vec<SubtaskItem>> {
    let mut list: Vec<SubtaskItem> = subs?
        .iter()
        .filter_map(|s| {
            let id = as_id(s.get("id")?)?;
            if !valid_task_id(&id) {
                return None;
            }
            let title: String = s.get("title").and_then(Value::as_str).unwrap_or("").chars().take(MAX_TITLE_CHARS).collect();
            let done = match s.get("done") {
                Some(Value::Bool(b)) => *b,
                Some(Value::Number(n)) => n.as_i64().is_some_and(|n| n != 0),
                _ => false,
            };
            let sort_order = s.get("sort_order").and_then(Value::as_i64).unwrap_or(i64::MAX);
            Some(SubtaskItem { id, title, done, sort_order })
        })
        .collect();
    // A stable sort keeps the store's order among equal or missing `sort_order`.
    list.sort_by_key(|s| s.sort_order);
    list.truncate(MAX_SUBTASKS);
    (!list.is_empty()).then_some(list)
}

fn as_id_ref(v: &Value) -> Option<String> {
    as_id(v)
}

/// Name each task's list from an `/api/buckets` answer (same name rules as the Shelf's chips).
/// An unknown bucket or a bad name leaves the list absent.
fn join_list_names(tasks: &mut [TaskItem], buckets: &Value) {
    let Some(rows) = buckets.get("buckets").and_then(Value::as_array) else {
        return;
    };
    for t in tasks {
        let Some(want) = t.extra.bucket_id.as_deref() else { continue };
        t.extra.list = rows
            .iter()
            .find(|b| b.get("id").and_then(as_id_ref).as_deref() == Some(want))
            .and_then(|b| b.get("name").and_then(Value::as_str))
            .map(str::trim)
            .filter(|n| !n.is_empty() && n.chars().count() <= MAX_LIST_CHARS && !n.chars().any(is_unsafe_char))
            .map(str::to_string);
    }
}

/// The checks before a task is marked done: the window, a well formed id, then one a read showed: the board's (and the
/// ones the wall added), or the small reads' (Home's chores tick through here too).
fn check_done(label: &str, id: &str, board: &[String], reads: &ShownReads) -> Result<(), String> {
    crate::wall2_meet::require_wall2(label)?;
    if !valid_task_id(id) {
        return Err("Invalid task id".to_string());
    }
    check_open_any(label, id, board, reads)
}

#[tauri::command]
pub async fn wall2_task_done(window: tauri::WebviewWindow, app: tauri::AppHandle, id: String) -> Result<(), String> {
    crate::wall2_meet::require_wall2(window.label())?;
    {
        let reads = SHOWN_TASKS.lock().map_err(|_| "Unknown task".to_string())?;
        check_done(window.label(), &id, &board_ids(), &reads)?;
    }
    let base = read_base(&app, "tasksBaseUrl", true)?;
    tauri::async_runtime::spawn_blocking(move || {
        agent()
            .request("PATCH", &format!("{base}/api/tasks/{id}"))
            .set("Content-Type", "application/json")
            .send_string("{\"status\":\"done\"}")
            .map_err(describe)
            .and_then(require_ok)
            .map(|_| ())
    })
    .await
    .map_err(|_| "The request did not finish".to_string())?
}

// Section: adding a task

/// The title a new task may have: trimmed, 1 to `MAX_TITLE_CHARS` characters, no control or invisible format character.
fn check_new_title(raw: &str) -> Result<String, String> {
    let t = raw.trim();
    if t.is_empty() {
        return Err("Type a title first".to_string());
    }
    if t.chars().count() > MAX_TITLE_CHARS {
        return Err(format!("The title is over {MAX_TITLE_CHARS} characters"));
    }
    if t.chars().any(is_unsafe_char) {
        return Err("The title has a character that cannot be used".to_string());
    }
    Ok(t.to_string())
}

/// The quadrant lane as the store's two flags (urgent, important): q1 1/1, q2 1/0, q3 0/1, q4 0/0.
fn lane_flags(lane: &str) -> Result<(u8, u8), String> {
    match lane {
        "q1" => Ok((1, 1)),
        "q2" => Ok((1, 0)),
        "q3" => Ok((0, 1)),
        "q4" => Ok((0, 0)),
        _ => Err("Invalid lane".to_string()),
    }
}

/// An all-day due date as the store holds one (midnight UTC of the date, flagged all day): the local
/// day `days_ahead` after the one that holds `now`.
fn all_day_due(now: i64, off: &dyn Fn(i64) -> i64, days_ahead: i64) -> String {
    let (y, m, d) = crate::wall2_meet::civil_from_days((now + off(now)).div_euclid(86_400) + days_ahead);
    format!("{y:04}-{m:02}-{d:02}T00:00:00Z")
}

/// The request body of a new task, built only from the typed fields. `due` is "today" or "tomorrow".
fn add_body(title: &str, lane: &str, due: Option<&str>, now: i64, off: &dyn Fn(i64) -> i64) -> Result<Value, String> {
    add_body_at(title, lane, due, None, now, off)
}

/// A local time of day "HH:MM" (00:00 to 23:59) as seconds after midnight: exactly that shape.
fn parse_hhmm(raw: &str) -> Option<i64> {
    let b = raw.as_bytes();
    if b.len() != 5 || b[2] != b':' || !b[..2].iter().chain(&b[3..]).all(u8::is_ascii_digit) {
        return None;
    }
    let (h, m): (i64, i64) = (raw[..2].parse().ok()?, raw[3..].parse().ok()?);
    (h < 24 && m < 60).then_some(h * 3600 + m * 60)
}

/// The days from today a new task's due choice names: "today", "tomorrow" or "date:YYYY-MM-DD" (today to two years ahead).
fn add_due_days(due: &str, today: i64) -> Result<i64, String> {
    match due {
        "today" => Ok(0),
        "tomorrow" => Ok(1),
        _ => {
            let Some(day) = due.strip_prefix("date:").and_then(parse_due_date) else {
                return Err("Invalid due".to_string());
            };
            if day < today {
                return Err("That date has passed".to_string());
            }
            if day - today > MAX_DUE_DAYS {
                return Err("That date is too far ahead".to_string());
            }
            Ok(day - today)
        }
    }
}

/// As `add_body`, with the due also "date:YYYY-MM-DD" and an optional local time "HH:MM". A day with no time is all day
/// (midnight UTC of the date, as the store holds one); a day with a time is that local moment in UTC, not all day.
/// A time without a day is refused.
fn add_body_at(title: &str, lane: &str, due: Option<&str>, time: Option<&str>, now: i64, off: &dyn Fn(i64) -> i64) -> Result<Value, String> {
    let title = check_new_title(title)?;
    let (urgent, important) = lane_flags(lane)?;
    let mut body = serde_json::json!({"title": title, "urgent": urgent, "important": important});
    let today = (now + off(now)).div_euclid(86_400);
    let days = due.map(|d| add_due_days(d, today)).transpose()?;
    let secs = time.map(|t| parse_hhmm(t).ok_or_else(|| "Invalid time".to_string())).transpose()?;
    match (days, secs) {
        (None, Some(_)) => return Err("A time needs a day".to_string()),
        (None, None) => {}
        (Some(days), None) => {
            body["due_at"] = Value::String(all_day_due(now, off, days));
            body["due_is_all_day"] = Value::from(1);
        }
        (Some(days), Some(secs)) => {
            body["due_at"] = Value::String(utc_minute(local_to_utc((today + days) * 86_400 + secs, off)?));
            body["due_is_all_day"] = Value::from(0);
        }
    }
    Ok(body)
}

/// Adds a task id the wall just made to the session's added ids, so the estimate, tags and list writes that follow an
/// add pass `check_open_any` whatever board read lands in between. Kept to the newest `ADDED_MAX`.
fn register_added(ids: &mut Vec<String>, id: &str) {
    if valid_task_id(id) && !ids.iter().any(|known| known == id) {
        ids.push(id.to_string());
        if ids.len() > ADDED_MAX {
            let over = ids.len() - ADDED_MAX;
            ids.drain(..over);
        }
    }
}

/// POSTs the body and returns the new task's id: 200 or 201 with an id that passes `valid_task_id`; nothing else.
fn post_new_task(base: &str, body: &Value) -> Result<String, String> {
    let resp = agent()
        .post(&format!("{base}/api/tasks"))
        .set("Content-Type", "application/json")
        .set("Accept", "application/json")
        .send_string(&body.to_string())
        .map_err(describe)?;
    let code = resp.status();
    if code != 200 && code != 201 {
        return Err(format!("The service answered {code}"));
    }
    let answer: Value = serde_json::from_slice(&read_body(resp)?).map_err(|_| "The answer was not JSON".to_string())?;
    let id = answer.get("id").and_then(as_id).or_else(|| answer.get("task").and_then(|t| t.get("id")).and_then(as_id));
    id.filter(|i| valid_task_id(i)).ok_or_else(|| "The answer had no task id".to_string())
}

/// Adds a task to the task app: a title, a lane (q1 to q4) and, optionally, a due ("today", "tomorrow" or
/// "date:YYYY-MM-DD") with an optional local time ("HH:MM"; none is all day). The body is built here from those fields
/// alone. Returns the new task's id, registered as shown so the estimate, tags and list writes may follow.
/// Nothing is logged but fixed words.
#[tauri::command]
pub async fn wall2_task_add(window: tauri::WebviewWindow, app: tauri::AppHandle, title: String, lane: String, due: Option<String>, time: Option<String>) -> Result<String, String> {
    crate::wall2_meet::require_wall2(window.label())?;
    let body = add_body_at(&title, &lane, due.as_deref(), time.as_deref(), now_epoch(), &local_offset_secs)?;
    let base = read_base(&app, "tasksBaseUrl", true)?;
    let out = tauri::async_runtime::spawn_blocking(move || post_new_task(&base, &body))
        .await
        .map_err(|_| "The request did not finish".to_string())?;
    match &out {
        Ok(id) => {
            eprintln!("wall2 task add: added");
            if let Ok(mut ids) = ADDED_THIS_SESSION.lock() {
                register_added(&mut ids, id);
            }
        }
        Err(_) => eprintln!("wall2 task add: refused or failed"),
    }
    out
}

// Section: setting a task's list

/// The raw id (a string or a number, as the store sent it) of the list whose name equals `want`, ignoring case and outer spaces.
fn find_bucket_raw(body: &Value, want: &str) -> Option<Value> {
    let want = want.trim().to_lowercase();
    let id = body
        .get("buckets")?
        .as_array()?
        .iter()
        .find(|b| b.get("name").and_then(Value::as_str).is_some_and(|n| n.trim().to_lowercase() == want))?
        .get("id")?;
    as_id(id).filter(|i| valid_task_id(i))?;
    (id.is_string() || id.is_number()).then(|| id.clone())
}

/// The checks before a list change, in order: the window, the list name, then the id (shown by the last good board read).
/// Returns the trimmed name.
fn check_set_list(label: &str, id: &str, list: &str, board: &[String]) -> Result<String, String> {
    crate::wall2_meet::require_wall2(label)?;
    let name = list.trim();
    if !valid_list_name(name) || name.chars().any(is_unsafe_char) {
        return Err("Invalid list".to_string());
    }
    check_open_any(label, id, board, &ShownReads::new())?;
    Ok(name.to_string())
}

/// The request body of a list change: exactly the list's id, nothing else.
fn list_body(bucket: &Value) -> Value {
    serde_json::json!({"bucket_id": bucket})
}

/// Reads the lists, finds the named one and PATCHes the task into it. An unknown name writes nothing.
fn patch_list(base: &str, id: &str, name: &str) -> Result<(), String> {
    let buckets = get_json(&format!("{base}/api/buckets"))?;
    let bucket = find_bucket_raw(&buckets, name).ok_or_else(|| "Unknown list".to_string())?;
    patch_task(base, id, &list_body(&bucket))
}

/// Moves a task the board showed (or the wall just added) into one of the task app's lists, named as the lists read
/// gave it. The body is built here from the list's id alone. Nothing is logged but fixed words.
#[tauri::command]
pub async fn wall2_task_list(window: tauri::WebviewWindow, app: tauri::AppHandle, id: String, list: String) -> Result<(), String> {
    crate::wall2_meet::require_wall2(window.label())?;
    let board = board_ids();
    let name = check_set_list(window.label(), &id, &list, &board)?;
    let base = read_base(&app, "tasksBaseUrl", true)?;
    let out = tauri::async_runtime::spawn_blocking(move || patch_list(&base, &id, &name))
        .await
        .map_err(|_| "The request did not finish".to_string())?;
    match &out {
        Ok(_) => eprintln!("wall2 task list: changed"),
        Err(_) => eprintln!("wall2 task list: refused or failed"),
    }
    out
}

// Section: moving a task to another lane

/// The request body of a move: exactly the two flags of the lane, nothing else. `clear` sends both flags as null, which
/// leaves the task unrated (the board shows it in Neither), as AE Tasks' own Quadrant > Clear does.
fn move_body(lane: &str) -> Result<Value, String> {
    if lane == "clear" {
        return Ok(serde_json::json!({"urgent": null, "important": null}));
    }
    let (urgent, important) = lane_flags(lane)?;
    Ok(serde_json::json!({"urgent": urgent, "important": important}))
}

/// PATCHes the body to one task. `id` is already checked. Only a 200 is accepted; no Origin header, no redirects.
fn patch_task(base: &str, id: &str, body: &Value) -> Result<(), String> {
    let resp = agent()
        .request("PATCH", &format!("{base}/api/tasks/{id}"))
        .set("Content-Type", "application/json")
        .send_string(&body.to_string())
        .map_err(describe)?;
    match resp.status() {
        200 => Ok(()),
        code => Err(format!("The service answered {code}")),
    }
}

/// The checks before a move, in order: the window, the lane, then the id (well formed and shown by the last good board read).
fn check_move(label: &str, id: &str, lane: &str, board: &[String]) -> Result<Value, String> {
    crate::wall2_meet::require_wall2(label)?;
    let body = move_body(lane)?;
    check_open_any(label, id, board, &ShownReads::new())?;
    Ok(body)
}

/// Moves a task the board showed to another lane (q1 to q4), or clears its quadrant (`clear`). The body is built here from the lane alone.
/// Nothing is logged but fixed words.
#[tauri::command]
pub async fn wall2_task_move(window: tauri::WebviewWindow, app: tauri::AppHandle, id: String, lane: String) -> Result<(), String> {
    crate::wall2_meet::require_wall2(window.label())?;
    let board = board_ids();
    let body = check_move(window.label(), &id, &lane, &board)?;
    let base = read_base(&app, "tasksBaseUrl", true)?;
    let out = tauri::async_runtime::spawn_blocking(move || patch_task(&base, &id, &body))
        .await
        .map_err(|_| "The request did not finish".to_string())?;
    match &out {
        Ok(_) => eprintln!("wall2 task move: moved"),
        Err(_) => eprintln!("wall2 task move: refused or failed"),
    }
    out
}

// Section: setting a task's due date

/// The latest a picked date may be: two years of days from today.
const MAX_DUE_DAYS: i64 = 731;

/// A "date:YYYY-MM-DD" choice as days since the epoch: exactly that shape, a real calendar date.
fn parse_due_date(raw: &str) -> Option<i64> {
    let b = raw.as_bytes();
    if b.len() != 10 || b[4] != b'-' || b[7] != b'-' {
        return None;
    }
    let digits = |r: std::ops::Range<usize>| -> Option<i64> {
        let part = raw.get(r)?;
        if part.bytes().all(|c| c.is_ascii_digit()) { part.parse().ok() } else { None }
    };
    let (y, m, d) = (digits(0..4)?, digits(5..7)?, digits(8..10)?);
    if !(1..=12).contains(&m) || d < 1 || d > days_in_month(y, m) {
        return None;
    }
    Some(days_from_civil(y, m, d))
}

/// The request body of a due change, built only from the typed choice: "today", "tomorrow", "next_week"
/// (the coming Monday; seven days on when today is Monday), "clear" or "date:YYYY-MM-DD" (today to two years
/// ahead). A day is all day, as `add_body` writes it. A clear also clears the reminder; `wall2_task_due` sends it through the
/// snooze's clear, which reads the task first for a repeat.
fn set_due_body(due: &str, now: i64, off: &dyn Fn(i64) -> i64) -> Result<Value, String> {
    let today = (now + off(now)).div_euclid(86_400);
    let days = match due {
        "clear" => return Ok(serde_json::json!({"due_at": Value::Null, "due_is_all_day": 0, "reminder_at": Value::Null})),
        "today" => 0,
        "tomorrow" => 1,
        "next_week" => 7 - (today + 3).rem_euclid(7),
        _ => {
            let Some(day) = due.strip_prefix("date:").and_then(parse_due_date) else {
                return Err("Invalid due".to_string());
            };
            if day < today {
                return Err("That date has passed".to_string());
            }
            if day - today > MAX_DUE_DAYS {
                return Err("That date is too far ahead".to_string());
            }
            day - today
        }
    };
    Ok(serde_json::json!({"due_at": all_day_due(now, off, days), "due_is_all_day": 1}))
}

/// The checks before a due change, in order: the window, the choice, then the id (shown by the last good board read).
fn check_set_due(label: &str, id: &str, due: &str, board: &[String], now: i64, off: &dyn Fn(i64) -> i64) -> Result<Value, String> {
    crate::wall2_meet::require_wall2(label)?;
    let body = set_due_body(due, now, off)?;
    check_open_any(label, id, board, &ShownReads::new())?;
    Ok(body)
}

/// Sends a checked due change. A clear goes the way of the menu's Clear due: the reminder goes too, and a repeat only for the
/// version the wall asked about (`stop_repeat_at`). Blocking; run off the async runtime.
fn due_write(base: &str, id: &str, body: &Value, clear: bool, stop_repeat_at: Option<&str>) -> Result<SnoozeOut, String> {
    if clear {
        snooze_write(base, id, Slot::Clear, stop_repeat_at)
    } else {
        patch_task(base, id, body).map(|_| SnoozeOut::default())
    }
}

/// Sets or clears the due date of a task the board showed. The body is built here from the typed choice alone.
/// Nothing is logged but fixed words.
#[tauri::command]
pub async fn wall2_task_due(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    id: String,
    due: String,
    stop_repeat_at: Option<String>,
) -> Result<SnoozeOut, String> {
    crate::wall2_meet::require_wall2(window.label())?;
    let board = board_ids();
    let body = check_set_due(window.label(), &id, &due, &board, now_epoch(), &local_offset_secs)?;
    let base = read_base(&app, "tasksBaseUrl", true)?;
    let clear = due == "clear";
    let out = tauri::async_runtime::spawn_blocking(move || due_write(&base, &id, &body, clear, stop_repeat_at.as_deref()))
        .await
        .map_err(|_| "The request did not finish".to_string())?;
    match &out {
        Ok(_) => eprintln!("wall2 task due: changed"),
        Err(_) => eprintln!("wall2 task due: refused or failed"),
    }
    out
}

// Section: renaming a task and setting its time

/// The request body of a rename: the title trimmed, 1 to 200 characters, no control or invisible format character.
fn set_title_body(title: &str) -> Result<Value, String> {
    Ok(serde_json::json!({"title": check_new_title(title)?}))
}

/// The checks before a rename, in order: the window, the title, then the id (shown by the last good board read).
fn check_set_title(label: &str, id: &str, title: &str, board: &[String]) -> Result<Value, String> {
    crate::wall2_meet::require_wall2(label)?;
    let body = set_title_body(title)?;
    check_open_any(label, id, board, &ShownReads::new())?;
    Ok(body)
}

/// Renames a task the board showed. The body is built here from the checked title alone. Nothing is logged but fixed words.
#[tauri::command]
pub async fn wall2_task_title(window: tauri::WebviewWindow, app: tauri::AppHandle, id: String, title: String) -> Result<(), String> {
    crate::wall2_meet::require_wall2(window.label())?;
    let board = board_ids();
    let body = check_set_title(window.label(), &id, &title, &board)?;
    let base = read_base(&app, "tasksBaseUrl", true)?;
    let out = tauri::async_runtime::spawn_blocking(move || patch_task(&base, &id, &body))
        .await
        .map_err(|_| "The request did not finish".to_string())?;
    match &out {
        Ok(_) => eprintln!("wall2 task title: changed"),
        Err(_) => eprintln!("wall2 task title: refused or failed"),
    }
    out
}

/// The UTC instant of a local wall clock time (seconds since the epoch, as if the local clock were UTC). A time the clock change
/// skips (spring forward) is refused; a time it repeats (fall back) is its first occurrence. The offsets either side of `local`
/// are the only ones it can have, since clock changes are months apart.
fn local_to_utc(local: i64, off: &dyn Fn(i64) -> i64) -> Result<i64, String> {
    let mut first: Option<i64> = None;
    for o in [off(local - 86_400), off(local + 86_400)] {
        let utc = local - o;
        if off(utc) == o && !matches!(first, Some(f) if f <= utc) {
            first = Some(utc);
        }
    }
    first.ok_or_else(|| "That time is skipped by the clock change".to_string())
}

/// An instant as the store holds a timed due: `YYYY-MM-DDTHH:MM:00Z`.
fn utc_minute(utc: i64) -> String {
    let (y, m, d) = crate::wall2_meet::civil_from_days(utc.div_euclid(86_400));
    let in_day = utc.rem_euclid(86_400);
    format!("{y:04}-{m:02}-{d:02}T{:02}:{:02}:00Z", in_day / 3600, in_day % 3600 / 60)
}

/// The local day (days since the epoch) of a due as the board read it: the date of an all-day due, else the local date of the
/// instant. None when it cannot be read.
fn due_day_of(due_at: &str, all_day: bool, off: &dyn Fn(i64) -> i64) -> Option<i64> {
    if all_day || due_at.len() == 10 {
        return parse_due_date(due_at.get(..10)?);
    }
    let utc = parse_iso(due_at)?.floor() as i64;
    Some((utc + off(utc)).div_euclid(86_400))
}

/// Per task id, the local day of its due in the board's last good read: a time change may keep a task on a day that has passed.
static BOARD_DUES: std::sync::LazyLock<Mutex<std::collections::HashMap<String, i64>>> = std::sync::LazyLock::new(Default::default);

/// The due day the board's last read showed for `id`, if any.
fn board_due_day(id: &str) -> Option<i64> {
    BOARD_DUES.lock().ok()?.get(id).copied()
}

/// The request body of a time change: the day "YYYY-MM-DD" (today to two years ahead, or `kept`, the day the task already has
/// in the board's last read, even when it has passed) at the local time "HH:MM", as that moment in UTC and not all day; with no
/// time, the day all day (midnight UTC, as `add_body` writes it). The reminder is set to the same moment, or cleared when all
/// day, as AE Tasks writes them. A local time the clock change skips is refused.
fn set_time_body(due: &str, time: Option<&str>, kept: Option<i64>, now: i64, off: &dyn Fn(i64) -> i64) -> Result<Value, String> {
    let today = (now + off(now)).div_euclid(86_400);
    let day = parse_due_date(due).ok_or_else(|| "Invalid due".to_string())?;
    let days = if day < today && kept == Some(day) { day - today } else { add_due_days(&format!("date:{due}"), today)? };
    let Some(time) = time else {
        return Ok(serde_json::json!({"due_at": all_day_due(now, off, days), "due_is_all_day": 1, "reminder_at": Value::Null}));
    };
    let secs = parse_hhmm(time).ok_or_else(|| "Invalid time".to_string())?;
    let utc = local_to_utc((today + days) * 86_400 + secs, off)?;
    // Written to both fields, as AE Tasks' editor does: the alarm is what carries the time through to the phone.
    let stamp = utc_minute(utc);
    Ok(serde_json::json!({"due_at": stamp, "due_is_all_day": 0, "reminder_at": stamp}))
}

/// The checks before a time change, in order: the window, the day and time, then the id (shown by the last good board read).
#[allow(clippy::too_many_arguments)]
fn check_set_time(label: &str, id: &str, due: &str, time: Option<&str>, kept: Option<i64>, board: &[String], now: i64, off: &dyn Fn(i64) -> i64) -> Result<Value, String> {
    crate::wall2_meet::require_wall2(label)?;
    let body = set_time_body(due, time, kept, now, off)?;
    check_open_any(label, id, board, &ShownReads::new())?;
    Ok(body)
}

/// Sets the time of day of a task the board showed, on the day given, or clears it back to all day. The body is built here
/// from the typed day and time alone. Nothing is logged but fixed words.
#[tauri::command]
pub async fn wall2_task_time(window: tauri::WebviewWindow, app: tauri::AppHandle, id: String, due: String, time: Option<String>) -> Result<(), String> {
    crate::wall2_meet::require_wall2(window.label())?;
    let board = board_ids();
    let body = check_set_time(window.label(), &id, &due, time.as_deref(), board_due_day(&id), &board, now_epoch(), &local_offset_secs)?;
    let base = read_base(&app, "tasksBaseUrl", true)?;
    let out = tauri::async_runtime::spawn_blocking(move || patch_task(&base, &id, &body))
        .await
        .map_err(|_| "The request did not finish".to_string())?;
    match &out {
        Ok(_) => eprintln!("wall2 task time: changed"),
        Err(_) => eprintln!("wall2 task time: refused or failed"),
    }
    out
}

// Section: snoozing a task

/// A snooze choice, parsed from its typed name before anything is read.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Slot {
    /// A "later today" reminder at this local hour (one of `LATER_HOURS`): the hour the menu showed, so a row left open past
    /// the two hour gap is refused instead of landing on the next hour.
    LaterAt(i64),
    TomorrowAm,
    TomorrowPm,
    Weekend,
    NextMon,
    NextTue,
    /// A picked day (days since the epoch) and, when a time was picked, its seconds after local midnight.
    Date(i64, Option<i64>),
    Clear,
}

/// "later:13", "later:18", "tomorrow_am", "tomorrow_pm", "weekend", "next_mon", "next_tue", "clear",
/// "date:YYYY-MM-DD" or "date:YYYY-MM-DDTHH:MM". Nothing else passes.
fn parse_slot(raw: &str) -> Result<Slot, String> {
    let bad = || "Invalid snooze".to_string();
    Ok(match raw {
        "later:13" => Slot::LaterAt(13),
        "later:18" => Slot::LaterAt(18),
        "tomorrow_am" => Slot::TomorrowAm,
        "tomorrow_pm" => Slot::TomorrowPm,
        "weekend" => Slot::Weekend,
        "next_mon" => Slot::NextMon,
        "next_tue" => Slot::NextTue,
        "clear" => Slot::Clear,
        _ => {
            let pick = raw.strip_prefix("date:").ok_or_else(bad)?;
            let (day, time) = match pick.split_once('T') {
                Some((day, time)) => (day, Some(parse_hhmm(time).ok_or_else(bad)?)),
                None => (pick, None),
            };
            Slot::Date(parse_due_date(day).ok_or_else(bad)?, time)
        }
    })
}

/// The two hours "later today" can land on, and how far ahead one must be to be offered (AE Tasks' laterSlots, `>=`).
const LATER_HOURS: [i64; 2] = [13, 18];
const LATER_GAP_SECS: i64 = 2 * 3600;

/// The Pacific clock's offset at an instant, by the US rule: daylight time from 2:00 on the second Sunday of March
/// (10:00 UTC) to 2:00 on the first Sunday of November (09:00 UTC).
fn pacific_offset_secs(utc: i64) -> i64 {
    let (year, _, _) = crate::wall2_meet::civil_from_days((utc - 8 * 3600).div_euclid(86_400));
    let first_sunday = |m: i64| {
        let d1 = days_from_civil(year, m, 1);
        d1 + (7 - (d1 + 4).rem_euclid(7)) % 7
    };
    let start = (first_sunday(3) + 7) * 86_400 + 10 * 3600;
    let end = first_sunday(11) * 86_400 + 9 * 3600;
    if (start..end).contains(&utc) { -7 * 3600 } else { -8 * 3600 }
}

/// The zone the task app keeps "My clock" times in, by IANA name. Floating tasks are snoozed only when it is this one.
const SNOOZE_HOME_TZ: &str = "America/Los_Angeles";

/// The PC's clock offset at an instant, or None when Windows cannot say. A snooze never falls back to UTC.
#[cfg(windows)]
fn local_offset_checked(utc: i64) -> Option<i64> {
    use windows::Win32::Foundation::SYSTEMTIME;
    use windows::Win32::System::Time::SystemTimeToTzSpecificLocalTime;
    let (y, m, d) = crate::wall2_meet::civil_from_days(utc.div_euclid(86_400));
    let rem = utc.rem_euclid(86_400);
    let universal = SYSTEMTIME {
        wYear: u16::try_from(y).ok()?,
        wMonth: m as u16,
        wDayOfWeek: 0,
        wDay: d as u16,
        wHour: (rem / 3600) as u16,
        wMinute: ((rem % 3600) / 60) as u16,
        wSecond: (rem % 60) as u16,
        wMilliseconds: 0,
    };
    let mut local = SYSTEMTIME::default();
    // SAFETY: both pointers are valid for the call; None means the current time zone.
    unsafe { SystemTimeToTzSpecificLocalTime(None, &universal, &mut local) }.ok()?;
    let secs = days_from_civil(local.wYear as i64, local.wMonth as i64, local.wDay as i64) * 86_400
        + local.wHour as i64 * 3600
        + local.wMinute as i64 * 60
        + local.wSecond as i64;
    Some(secs - utc)
}

#[cfg(not(windows))]
fn local_offset_checked(utc: i64) -> Option<i64> {
    Some(local_offset_secs(utc))
}

/// What a snooze or a due clear does: write this body, or ask first because the task repeats.
#[derive(Debug, PartialEq)]
enum SnoozePlan {
    Write { body: Value, repeat_cleared: bool },
    Confirm,
}

/// The answer of a snooze or a due change: whether the wall must ask before clearing a repeat, and whether a repeat
/// was cleared with the due.
#[derive(Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SnoozeOut {
    needs_confirm: bool,
    repeat_cleared: bool,
    /// With `needs_confirm`: the `updated_at` the question was asked about. Stop repeating sends it back, and the clear is
    /// refused when the task changed in between.
    #[serde(skip_serializing_if = "Option::is_none")]
    updated_at: Option<String>,
}

/// The facts a snooze decides on, from a fresh read of the task. Every key the guard decides on must be in the answer,
/// as null or a value; the task must still be an open task.
struct SnoozeFacts {
    due_day: Option<i64>,
    repeats: bool,
    floating: bool,
}

fn snooze_facts(task: &Value, off: &dyn Fn(i64) -> i64) -> Result<SnoozeFacts, String> {
    let incomplete = || "The task app's answer was incomplete".to_string();
    for key in ["devops", "recurrence", "kind", "status", "floating", "updated_at"] {
        if task.get(key).is_none() {
            return Err(incomplete());
        }
    }
    task_stamp(task)?;
    if task.get("kind").and_then(Value::as_str) != Some("task") || task.get("status").and_then(Value::as_str) != Some("open") {
        return Err("The task changed; open it again".to_string());
    }
    let flag = |v: Option<&Value>| v.is_some_and(|v| v.as_i64() == Some(1) || v.as_bool() == Some(true));
    let repeats = match task.get("recurrence") {
        None | Some(Value::Null) => false,
        Some(Value::String(s)) => !s.trim().is_empty(),
        Some(_) => true,
    };
    let due_day = match task.get("due_at") {
        None | Some(Value::Null) => None,
        Some(Value::String(s)) => Some(due_day_of(s, flag(task.get("due_is_all_day")), off).ok_or_else(incomplete)?),
        Some(_) => return Err(incomplete()),
    };
    Ok(SnoozeFacts { due_day, repeats, floating: flag(task.get("floating")) })
}

/// The read's `updated_at`, a non-empty string; anything else is an incomplete answer.
fn task_stamp(task: &Value) -> Result<&str, String> {
    task.get("updated_at")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "The task app's answer was incomplete".to_string())
}

/// The day a calendar date is held as when all day: midnight UTC of that date.
fn day_stamp(day: i64) -> String {
    let (y, m, d) = crate::wall2_meet::civil_from_days(day);
    format!("{y:04}-{m:02}-{d:02}T00:00:00Z")
}

/// The local hour `hour` of today, for each "later today" hour still two hours or more ahead.
fn later_slots(today: i64, now: i64, off: &dyn Fn(i64) -> i64) -> Vec<i64> {
    LATER_HOURS
        .iter()
        .filter_map(|h| local_to_utc(today * 86_400 + h * 3600, off).ok())
        .filter(|utc| *utc >= now + LATER_GAP_SECS)
        .collect()
}

/// The Monday that starts next week: the coming Monday, or a week on from it when that is tomorrow (on a Sunday).
fn next_week_monday(today: i64) -> i64 {
    let sunday_first = (today + 4).rem_euclid(7);
    let ahead = match (8 - sunday_first) % 7 {
        0 => 7,
        n => n,
    };
    if ahead == 1 { today + 8 } else { today + ahead }
}

/// The plan for a snooze, from the slot, the task's fresh read, the clock and the PC's offset lookup. Reminder instants
/// are the PC's wall clock; a floating task is snoozed only when the PC and the task app's home zone are both Pacific, now
/// and at the instant written. `home_tz` is asked only when that matters.
fn snooze_plan(
    slot: Slot,
    task: &Value,
    stop_repeat: bool,
    now: i64,
    off: &dyn Fn(i64) -> Option<i64>,
    home_tz: &dyn Fn() -> Option<String>,
) -> Result<SnoozePlan, String> {
    let failed = std::cell::Cell::new(false);
    let o = |t: i64| {
        off(t).unwrap_or_else(|| {
            failed.set(true);
            0
        })
    };
    let plan = snooze_plan_at(slot, task, stop_repeat, now, &o, home_tz);
    if failed.get() {
        return Err("Could not read this PC's time zone".to_string());
    }
    plan
}

fn snooze_plan_at(
    slot: Slot,
    task: &Value,
    stop_repeat: bool,
    now: i64,
    o: &dyn Fn(i64) -> i64,
    home_tz: &dyn Fn() -> Option<String>,
) -> Result<SnoozePlan, String> {
    let facts = snooze_facts(task, o)?;
    let today = (now + o(now)).div_euclid(86_400);
    let passed = || "That time has passed".to_string();
    let at = |day: i64, secs: i64| local_to_utc(day * 86_400 + secs, o);
    let reminder_ok = |utc: i64| -> Result<(), String> {
        if !facts.floating {
            return Ok(());
        }
        let pacific = o(now) == pacific_offset_secs(now) && o(utc) == pacific_offset_secs(utc);
        if pacific && home_tz().as_deref() == Some(SNOOZE_HOME_TZ) {
            Ok(())
        } else {
            Err("Snooze this one in AE Tasks".to_string())
        }
    };
    let with_alarm = |day: i64, hour: i64| -> Result<Value, String> {
        let utc = at(day, hour * 3600)?;
        reminder_ok(utc)?;
        Ok(serde_json::json!({"due_at": day_stamp(day), "due_is_all_day": 1, "reminder_at": utc_minute(utc)}))
    };
    let body = match slot {
        Slot::LaterAt(hour) => {
            if facts.due_day.is_some_and(|d| d > today) {
                return Err(passed());
            }
            // Only the hour the row showed, and only while it is still offered (two hours or more ahead).
            let utc = at(today, hour * 3600).map_err(|_| passed())?;
            if !later_slots(today, now, o).contains(&utc) {
                return Err(passed());
            }
            reminder_ok(utc)?;
            serde_json::json!({"reminder_at": utc_minute(utc)})
        }
        Slot::TomorrowAm => with_alarm(today + 1, 9)?,
        Slot::TomorrowPm => with_alarm(today + 1, 13)?,
        Slot::Weekend => {
            let sunday_first = (today + 4).rem_euclid(7);
            if !(1..=4).contains(&sunday_first) {
                return Err(passed());
            }
            with_alarm(today + 6 - sunday_first, 9)?
        }
        Slot::NextMon => with_alarm(next_week_monday(today), 9)?,
        Slot::NextTue => with_alarm(next_week_monday(today) + 1, 9)?,
        Slot::Date(day, time) => {
            if day < today {
                return Err("That date has passed".to_string());
            }
            if day - today > MAX_DUE_DAYS {
                return Err("That date is too far ahead".to_string());
            }
            match time {
                None => serde_json::json!({"due_at": day_stamp(day), "due_is_all_day": 1, "reminder_at": Value::Null}),
                Some(secs) => {
                    let utc = at(day, secs)?;
                    if utc < now {
                        return Err(passed());
                    }
                    reminder_ok(utc)?;
                    let stamp = utc_minute(utc);
                    serde_json::json!({"due_at": stamp, "due_is_all_day": 0, "reminder_at": stamp})
                }
            }
        }
        Slot::Clear => {
            if facts.repeats && !stop_repeat {
                return Ok(SnoozePlan::Confirm);
            }
            let mut body = serde_json::json!({"due_at": Value::Null, "due_is_all_day": 0, "reminder_at": Value::Null});
            if facts.repeats {
                // A repeating task with no due date is a shape the task app's sync rejects, so the rule leaves with the date.
                body["recurrence"] = Value::Null;
            }
            return Ok(SnoozePlan::Write { body, repeat_cleared: facts.repeats });
        }
    };
    Ok(SnoozePlan::Write { body, repeat_cleared: false })
}

/// The task app's home zone, from a task list read (only list reads carry it). A read of dropped drafts is the smallest
/// list there is. None when it cannot be read. Checked on the server: GET /api/tasks returns `home_tz` on every list, and
/// `status=dropped` and `kind=draft` are filters it accepts.
fn read_home_tz(base: &str) -> Option<String> {
    let body = get_json_capped(&format!("{base}/api/tasks?status=dropped&kind=draft"), MAX_BODY).ok()?;
    body.get("home_tz").and_then(Value::as_str).map(str::to_string)
}

/// A fresh read of one task, for a write that decides on what it holds now.
fn read_task(base: &str, id: &str) -> Result<Value, String> {
    get_json(&format!("{base}/api/tasks/{id}"))
}

/// PATCH a task only if it has not changed since `updated_at` (the exact string the fresh read gave). The task app answers
/// 409 and writes nothing when it has.
fn patch_task_guarded(base: &str, id: &str, mut body: Value, updated_at: &str) -> Result<(), String> {
    body["expect_updated_at"] = Value::String(updated_at.to_string());
    match agent()
        .request("PATCH", &format!("{base}/api/tasks/{id}"))
        .set("Content-Type", "application/json")
        .send_string(&body.to_string())
    {
        Ok(resp) => require_ok(resp).map(|_| ()),
        Err(ureq::Error::Status(409, _)) => Err("The task changed; open it again".to_string()),
        Err(err) => Err(describe(err)),
    }
}

/// Read the task, plan the write and send it guarded by the read's `updated_at`. `stop_repeat_at` is the `updated_at` a
/// repeat question was asked about: the repeat may go only when the task is still that version. Blocking; run off the async
/// runtime.
fn snooze_write(base: &str, id: &str, slot: Slot, stop_repeat_at: Option<&str>) -> Result<SnoozeOut, String> {
    let task = read_task(base, id)?;
    let stamp = task_stamp(&task)?;
    if stop_repeat_at.is_some_and(|seen| seen != stamp) {
        return Err("The task changed; open it again".to_string());
    }
    let plan = snooze_plan(slot, &task, stop_repeat_at.is_some(), now_epoch(), &local_offset_checked, &|| read_home_tz(base))?;
    match plan {
        SnoozePlan::Confirm => Ok(SnoozeOut { needs_confirm: true, repeat_cleared: false, updated_at: Some(stamp.to_string()) }),
        SnoozePlan::Write { body, repeat_cleared } => {
            patch_task_guarded(base, id, body, stamp)?;
            Ok(SnoozeOut { needs_confirm: false, repeat_cleared, updated_at: None })
        }
    }
}

/// The checks before a snooze, in order: the window, the slot, then the id (shown by the last good board read; the small
/// reads do not count).
fn check_snooze(label: &str, id: &str, slot: &str, board: &[String]) -> Result<Slot, String> {
    crate::wall2_meet::require_wall2(label)?;
    let slot = parse_slot(slot)?;
    check_open_any(label, id, board, &ShownReads::new())?;
    Ok(slot)
}

/// Snoozes a task the board showed: a reminder later today, or a new due date with an alarm, a picked date, or no due
/// (`clear`; on a repeating task only with `stop_repeat_at`, the `updatedAt` a `needsConfirm` answer gave, else it answers
/// `needsConfirm` and writes nothing). The body is
/// built here from the slot and a fresh read of the task, and sent guarded by that read's `updated_at`. Nothing is logged
/// but fixed words.
#[tauri::command]
pub async fn wall2_task_snooze(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    id: String,
    slot: String,
    stop_repeat_at: Option<String>,
) -> Result<SnoozeOut, String> {
    crate::wall2_meet::require_wall2(window.label())?;
    let board = board_ids();
    let slot = check_snooze(window.label(), &id, &slot, &board)?;
    let base = read_base(&app, "tasksBaseUrl", true)?;
    let out = tauri::async_runtime::spawn_blocking(move || snooze_write(&base, &id, slot, stop_repeat_at.as_deref()))
        .await
        .map_err(|_| "The request did not finish".to_string())?;
    match &out {
        Ok(o) if o.needs_confirm => eprintln!("wall2 task snooze: asked to confirm"),
        Ok(_) => eprintln!("wall2 task snooze: changed"),
        Err(_) => eprintln!("wall2 task snooze: refused or failed"),
    }
    out
}

// Section: turning a task into a note, and deleting a task

/// The answer of a kind change or a delete: `already` when a retry found it done (the write before it landed after all).
#[derive(Debug, Default, PartialEq, Serialize)]
pub struct DoneOnce {
    already: bool,
}

/// The guard both writes share, on a fresh read of the task: every key it decides on present, a string `updated_at`, not on
/// the DevOps board (the mirrored card would be left behind), and still an open task. A note is let through only when
/// `note_ok` (a kind change finding it done already). Gives the read's `updated_at`.
fn task_write_guard<'a>(task: &'a Value, devops_refusal: &str, note_ok: bool) -> Result<&'a str, String> {
    for key in ["devops", "recurrence", "kind", "status", "floating", "updated_at"] {
        if task.get(key).is_none() {
            return Err("The task app's answer was incomplete".to_string());
        }
    }
    let stamp = task_stamp(task)?;
    if !task.get("devops").is_some_and(Value::is_null) {
        return Err(devops_refusal.to_string());
    }
    let kind = task.get("kind").and_then(Value::as_str);
    let open = task.get("status").and_then(Value::as_str) == Some("open");
    if !(open && (kind == Some("task") || (note_ok && kind == Some("note")))) {
        return Err("The task changed; open it again".to_string());
    }
    Ok(stamp)
}

const KIND_DEVOPS: &str = "On the DevOps board: change it in AE Tasks";
const DELETE_DEVOPS: &str = "On the DevOps board: delete it in AE Tasks";

/// Read the task, then PATCH exactly `{"kind":"note"}` guarded by the read's `updated_at`. A read that finds it a note already
/// answers `already` and writes nothing. Blocking; run off the async runtime.
fn kind_write(base: &str, id: &str) -> Result<DoneOnce, String> {
    let task = read_task(base, id)?;
    let stamp = task_write_guard(&task, KIND_DEVOPS, true)?;
    if task.get("kind").and_then(Value::as_str) == Some("note") {
        return Ok(DoneOnce { already: true });
    }
    patch_task_guarded(base, id, serde_json::json!({"kind": "note"}), stamp)?;
    Ok(DoneOnce { already: false })
}

/// The delete's address: the task, guarded by the fresh read's `updated_at` (percent-encoded), and nothing else. Never `board`,
/// which would reach the DevOps card.
fn delete_url(base: &str, id: &str, stamp: &str) -> String {
    format!("{base}/api/tasks/{id}?expect_updated_at={}", urlencoding::encode(stamp))
}

/// Read the task, then `DELETE /api/tasks/{id}?expect_updated_at=<the read's stamp>` (the task app's Trash keeps it 30 days;
/// it answers 409 and deletes nothing when the task changed after the read). `take_slot` (the rate limit) runs only once the
/// read and the guard pass, just before the delete, so a refused or unreachable delete never holds the next one back. Any 2xx
/// is success; a 404, on the read or the delete, is a delete that landed already. Blocking.
fn delete_write(base: &str, id: &str, take_slot: impl FnOnce() -> Result<(), String>) -> Result<DoneOnce, String> {
    let task = match read_task(base, id) {
        Err(e) if e == "The service answered 404" => return Ok(DoneOnce { already: true }),
        other => other?,
    };
    let stamp = task_write_guard(&task, DELETE_DEVOPS, false)?;
    take_slot()?;
    match agent().request("DELETE", &delete_url(base, id, stamp)).call() {
        Ok(resp) if status_ok(resp.status()) => Ok(DoneOnce { already: false }),
        Ok(resp) => Err(format!("The service answered {}", resp.status())),
        Err(ureq::Error::Status(404, _)) => Ok(DoneOnce { already: true }),
        Err(ureq::Error::Status(409, _)) => Err("The task changed; open it again".to_string()),
        Err(err) => Err(describe(err)),
    }
}

/// The checks before a kind change or a delete, in order: the window, then an id the last good board read showed (or one the
/// wall added); the small reads do not count.
fn check_board_write(label: &str, id: &str, board: &[String]) -> Result<(), String> {
    crate::wall2_meet::require_wall2(label)?;
    check_open_any(label, id, board, &ShownReads::new())
}

/// At most one delete every `DELETE_GAP_MS`, on top of the menu's confirm step.
const DELETE_GAP_MS: i64 = 3000;
static LAST_DELETE: Mutex<Option<i64>> = Mutex::new(None);

/// Milliseconds since the Unix epoch, for the delete gap.
fn now_epoch_ms() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

/// Takes the delete slot at `now` (milliseconds) unless one was taken less than `DELETE_GAP_MS` ago.
fn take_delete_slot(last: &mut Option<i64>, now: i64) -> Result<(), String> {
    if last.is_some_and(|t| now >= t && now - t < DELETE_GAP_MS) {
        return Err("Wait a moment before deleting another task".to_string());
    }
    *last = Some(now);
    Ok(())
}

/// Turns a task the board showed into a note (it moves to Notes; turning it back is in AE Tasks). Refused on a DevOps
/// mirrored row. Nothing is logged but fixed words.
#[tauri::command]
pub async fn wall2_task_kind(window: tauri::WebviewWindow, app: tauri::AppHandle, id: String) -> Result<DoneOnce, String> {
    crate::wall2_meet::require_wall2(window.label())?;
    check_board_write(window.label(), &id, &board_ids())?;
    let base = read_base(&app, "tasksBaseUrl", true)?;
    let out = tauri::async_runtime::spawn_blocking(move || kind_write(&base, &id))
        .await
        .map_err(|_| "The request did not finish".to_string())?;
    match &out {
        Ok(_) => eprintln!("wall2 task kind: changed"),
        Err(_) => eprintln!("wall2 task kind: refused or failed"),
    }
    out
}

/// Deletes a task the board showed (to AE Tasks' Trash for 30 days). Refused on a DevOps mirrored row and within three
/// seconds of the last delete. Nothing is logged but fixed words.
#[tauri::command]
pub async fn wall2_task_delete(window: tauri::WebviewWindow, app: tauri::AppHandle, id: String) -> Result<DoneOnce, String> {
    crate::wall2_meet::require_wall2(window.label())?;
    check_board_write(window.label(), &id, &board_ids())?;
    let base = read_base(&app, "tasksBaseUrl", true)?;
    let take_slot = || {
        let mut last = LAST_DELETE.lock().map_err(|_| "Could not delete the task".to_string())?;
        take_delete_slot(&mut last, now_epoch_ms())
    };
    let out = tauri::async_runtime::spawn_blocking(move || delete_write(&base, &id, take_slot))
        .await
        .map_err(|_| "The request did not finish".to_string())?;
    match &out {
        Ok(_) => eprintln!("wall2 task delete: changed"),
        Err(_) => eprintln!("wall2 task delete: refused or failed"),
    }
    out
}

// Section: setting a task's estimate

/// The request body of an estimate change, built only from the typed choice: "15", "30", "45", "60plus"
/// or "clear" (null). Nothing else passes.
fn set_estimate_body(estimate: &str) -> Result<Value, String> {
    let value = match estimate {
        "15" | "30" | "45" | "60plus" => Value::from(estimate),
        "clear" => Value::Null,
        _ => return Err("Invalid estimate".to_string()),
    };
    Ok(serde_json::json!({"estimate": value}))
}

/// The checks before an estimate change, in order: the window, the choice, then the id (shown by the last good board read).
fn check_set_estimate(label: &str, id: &str, estimate: &str, board: &[String]) -> Result<Value, String> {
    crate::wall2_meet::require_wall2(label)?;
    let body = set_estimate_body(estimate)?;
    check_open_any(label, id, board, &ShownReads::new())?;
    Ok(body)
}

/// Sets or clears the estimate of a task the board showed. The body is built here from the typed choice alone.
/// Nothing is logged but fixed words.
#[tauri::command]
pub async fn wall2_task_estimate(window: tauri::WebviewWindow, app: tauri::AppHandle, id: String, estimate: String) -> Result<(), String> {
    crate::wall2_meet::require_wall2(window.label())?;
    let board = board_ids();
    let body = check_set_estimate(window.label(), &id, &estimate, &board)?;
    let base = read_base(&app, "tasksBaseUrl", true)?;
    let out = tauri::async_runtime::spawn_blocking(move || patch_task(&base, &id, &body))
        .await
        .map_err(|_| "The request did not finish".to_string())?;
    match &out {
        Ok(_) => eprintln!("wall2 task estimate: changed"),
        Err(_) => eprintln!("wall2 task estimate: refused or failed"),
    }
    out
}

// Section: ticking a subtask

/// The checks before a subtask tick, in order: the window, the task (shown by the last good board read), then the subtask
/// (listed under that task by the same read). Returns the request body, exactly `{"done":1}` or `{"done":0}`.
fn check_subtask_done(label: &str, task_id: &str, sub_id: &str, done: bool, board: &[String], subs: &std::collections::HashMap<String, Vec<String>>) -> Result<Value, String> {
    crate::wall2_meet::require_wall2(label)?;
    check_open_any(label, task_id, board, &ShownReads::new())?;
    if !valid_task_id(sub_id) || !subs.get(task_id).is_some_and(|l| l.iter().any(|s| s == sub_id)) {
        return Err("Unknown subtask".to_string());
    }
    Ok(serde_json::json!({"done": u8::from(done)}))
}

/// A `done` as the store writes it: 0|1 or a bool.
fn read_done(v: &Value) -> Option<bool> {
    match v {
        Value::Bool(b) => Some(*b),
        Value::Number(n) => n.as_i64().map(|n| n != 0),
        _ => None,
    }
}

/// PATCHes one subtask and returns the `done` the store kept, from the answer (`done`, or `subtask.done`); an answer that does not
/// say leaves what was asked. Only a 200 is accepted; no Origin header, no redirects. `sub_id` is already checked.
fn patch_subtask(base: &str, sub_id: &str, asked: bool, body: &Value) -> Result<bool, String> {
    let resp = agent()
        .request("PATCH", &format!("{base}/api/subtasks/{sub_id}"))
        .set("Content-Type", "application/json")
        .set("Accept", "application/json")
        .send_string(&body.to_string())
        .map_err(describe)?;
    if resp.status() != 200 {
        return Err(format!("The service answered {}", resp.status()));
    }
    let answer: Value = serde_json::from_slice(&read_body(resp)?).unwrap_or(Value::Null);
    let stored = [answer.get("done"), answer.get("subtask").and_then(|s| s.get("done"))].into_iter().flatten().find_map(read_done);
    Ok(stored.unwrap_or(asked))
}

/// The one word logged for a refused or failed tick: never a title or an id.
fn subtask_reason_word(err: &str) -> &'static str {
    if err.starts_with("Unknown") {
        "unknown"
    } else if err.starts_with("The service answered") {
        "refused"
    } else if err == "Could not reach the service" {
        "unreachable"
    } else {
        "failed"
    }
}

/// Ticks or unticks one subtask of a task the board showed, and returns the `done` the store kept. Both ids must come from the
/// board's last good read (the subtask under that task). Logs `subtask-done ok` or `subtask-done` and a fixed reason word.
#[tauri::command]
pub async fn wall2_subtask_done(window: tauri::WebviewWindow, app: tauri::AppHandle, task_id: String, sub_id: String, done: bool) -> Result<bool, String> {
    crate::wall2_meet::require_wall2(window.label())?;
    let (subs, board) = BOARD_SUBS.lock().map(|h| h.clone()).unwrap_or_default();
    let out = match check_subtask_done(window.label(), &task_id, &sub_id, done, &board, &subs) {
        Err(e) => Err(e),
        Ok(body) => {
            let base = read_base(&app, "tasksBaseUrl", true)?;
            tauri::async_runtime::spawn_blocking(move || patch_subtask(&base, &sub_id, done, &body))
                .await
                .map_err(|_| "The request did not finish".to_string())?
        }
    };
    match &out {
        Ok(_) => eprintln!("wall2 subtask-done ok"),
        Err(e) => eprintln!("wall2 subtask-done {}", subtask_reason_word(e)),
    }
    out
}

// Section: setting a task's tags

/// Tags a task may carry after a write.
const MAX_WRITE_TAGS: usize = 8;

/// The request body of a tag change. `tags` are stored keys (each 1 to 40 characters, no control or invisible
/// characters, sent exactly as given), repeats dropped ignoring case. The entries the wall never showed (`hold.hidden`)
/// are appended unchanged, so a write never drops a tag the wall could not display. A list may shrink at any time; it
/// may grow only to eight tags in all. An empty list clears the shown tags.
fn set_tags_body(tags: &[String], hold: &TagHold) -> Result<Value, String> {
    let mut out: Vec<Value> = Vec::new();
    let mut seen: Vec<String> = Vec::new();
    for raw in tags {
        let tag = raw.trim();
        if tag.is_empty() || tag.chars().count() > MAX_TAG_CHARS || tag.chars().any(is_unsafe_char) {
            return Err("Invalid tag".to_string());
        }
        let lower = tag.to_lowercase();
        if !seen.contains(&lower) {
            seen.push(lower);
            out.push(Value::String(raw.clone()));
        }
    }
    out.extend(hold.hidden.iter().cloned());
    if out.len() > MAX_WRITE_TAGS && out.len() > hold.total {
        return Err("A task holds 8 tags at most. Remove one before adding another".to_string());
    }
    Ok(serde_json::json!({"tags": out}))
}

/// The checks before a tag change, in order: the window, the tags, then the id (shown by the last good board read).
fn check_set_tags(label: &str, id: &str, tags: &[String], board: &[String], hold: &TagHold) -> Result<Value, String> {
    crate::wall2_meet::require_wall2(label)?;
    let body = set_tags_body(tags, hold)?;
    check_open_any(label, id, board, &ShownReads::new())?;
    Ok(body)
}

/// The `tags` array of a task answer: at the top, or inside `task`.
fn answer_tags(answer: &Value) -> Option<&Value> {
    [answer.get("tags"), answer.get("task").and_then(|t| t.get("tags"))].into_iter().flatten().find(|t| t.is_array())
}

/// PATCHes the tags, then returns the tags the store kept (it rewrites aliases on save): from the PATCH answer,
/// else from a fresh read of the one task. Only a 200 is accepted; no Origin header, no redirects.
fn patch_tags(base: &str, id: &str, body: &Value) -> Result<(Vec<TaskTag>, TagHold), String> {
    let resp = agent()
        .request("PATCH", &format!("{base}/api/tasks/{id}"))
        .set("Content-Type", "application/json")
        .set("Accept", "application/json")
        .send_string(&body.to_string())
        .map_err(describe)?;
    if !(200..300).contains(&resp.status()) {
        return Err(format!("The service answered {}", resp.status()));
    }
    let answer: Value = serde_json::from_slice(&read_body(resp)?).unwrap_or(Value::Null);
    let stored = match answer_tags(&answer) {
        Some(t) => t.clone(),
        None => {
            let fresh = get_json(&format!("{base}/api/tasks/{id}"))?;
            answer_tags(&fresh).cloned().ok_or_else(|| "The service did not say which tags it kept".to_string())?
        }
    };
    let hold = hold_of(Some(&stored));
    let mut tags = shape_tags_n(Some(&stored), None, usize::MAX);
    // Icons and colours are a nicety: a failed read leaves the plain labels.
    if let Ok(list) = get_json(&format!("{base}/api/tags")) {
        let meta = parse_tag_meta(&list);
        for tag in &mut tags {
            if let Some(m) = meta.get(&tag.key) {
                tag.icon = m.icon.clone();
                tag.color = m.color.clone();
            }
        }
    }
    Ok((tags, hold))
}

/// Sets the tags of a task the board showed (at most eight, from the menu) and returns what the store kept.
/// Logs a count only, never a tag.
#[tauri::command]
pub async fn wall2_task_tags(window: tauri::WebviewWindow, app: tauri::AppHandle, id: String, tags: Vec<String>) -> Result<Vec<TaskTag>, String> {
    crate::wall2_meet::require_wall2(window.label())?;
    let board = board_ids();
    let hold = BOARD_TAGS.lock().ok().and_then(|m| m.get(&id).cloned()).unwrap_or_default();
    let body = check_set_tags(window.label(), &id, &tags, &board, &hold)?;
    let base = read_base(&app, "tasksBaseUrl", true)?;
    let task = id.clone();
    let out = tauri::async_runtime::spawn_blocking(move || patch_tags(&base, &id, &body))
        .await
        .map_err(|_| "The request did not finish".to_string())?;
    match &out {
        Ok((kept, _)) => eprintln!("wall2 task-tags ok n={}", kept.len()),
        Err(_) => eprintln!("wall2 task-tags failed"),
    }
    let (kept, now) = out?;
    if let Ok(mut m) = BOARD_TAGS.lock() {
        m.insert(task, now);
    }
    Ok(kept)
}

/// The task app's tags in its own order, each with its icon and colour: what the Tags menu lists.
/// A name that repeats ignoring case, is unusable, or past 200 entries is dropped.
fn parse_tag_options(body: &Value) -> Vec<TaskTag> {
    let mut out: Vec<TaskTag> = Vec::new();
    let meta = parse_tag_meta(body);
    let names: Vec<Value> = body
        .get("tags")
        .and_then(Value::as_array)
        .map(|l| l.iter().take(MAX_TAG_META).filter_map(|e| e.get("name").cloned()).collect())
        .unwrap_or_default();
    for mut tag in shape_tags_n(Some(&Value::Array(names)), None, usize::MAX) {
        if out.iter().any(|t| t.key == tag.key) {
            continue;
        }
        if let Some(m) = meta.get(&tag.key) {
            tag.icon = m.icon.clone();
            tag.color = m.color.clone();
        }
        out.push(tag);
    }
    out
}

/// Every tag the task app has, for the Tags menu. Same window gate and address as the other reads.
#[tauri::command]
pub async fn wall2_task_tag_list(window: tauri::WebviewWindow, app: tauri::AppHandle) -> Result<Vec<TaskTag>, String> {
    crate::wall2_meet::require_wall2(window.label())?;
    let base = read_base(&app, "tasksBaseUrl", true)?;
    tauri::async_runtime::spawn_blocking(move || get_json(&format!("{base}/api/tags")).map(|b| parse_tag_options(&b)))
        .await
        .map_err(|_| "The request did not finish".to_string())?
}

// Section: opening a task

/// The task ids each kind of read showed in its last good answer, by read (`next`, or the
/// summary's filters), oldest first. Only these can be opened, so the web view cannot ask
/// the system to open an address for an id it made up. The filters come from the web view,
/// so the list keeps at most `MAX_SHOWN_READS` kinds (the oldest goes first); each holds at
/// most the ids its read showed (up to 60 for the `due` read).
static SHOWN_TASKS: Mutex<ShownReads> = Mutex::new(Vec::new());
const MAX_SHOWN_READS: usize = 8;

/// One key per kind of read, so Work's list and Home's chores do not replace each other.
fn read_key(tag: &Option<String>, not_tag: &Option<String>, list: &Option<String>, due: bool) -> String {
    format!(
        "summary|{}|{}|{}|{}",
        tag.as_deref().unwrap_or(""),
        not_tag.as_deref().unwrap_or(""),
        list.as_deref().unwrap_or(""),
        if due { "due" } else { "" }
    )
}

/// One kind of read: its key, the ids it showed, the `limit` it asked for and when (epoch seconds).
#[derive(Debug, Clone, PartialEq)]
struct Shown {
    key: String,
    ids: Vec<String>,
    limit: usize,
    at: i64,
}

type ShownReads = Vec<Shown>;

/// The old freshness boundary, retained only to pin the stale-list regression test.
#[cfg(test)]
const SHOWN_FRESH_SECS: i64 = 300;

/// Keep `tasks` as the ids `key`'s read showed (at most three), and drop the oldest reads past
/// `MAX_SHOWN_READS`.
#[cfg(test)]
fn remember_in(reads: &mut ShownReads, key: &str, tasks: &[TaskItem]) {
    remember_in_n(reads, key, tasks, TASK_LIMIT, 0);
}

/// As `remember_in`, for a read that asked for `limit` rows, at time `now`. A read replaces
/// what the same kind of read remembered, except a shorter one:
/// a one-row read (the "open the first task" key) must not make the rows of the 60 row list
/// beside it unknown, so it adds its ids in front of the longer read's (bounded union, newest
/// first, at most `MAX_DUE_LIMIT`) and leaves that read's limit and time alone, so the union
/// lasts until the next full read replaces it. (Keying by the limit instead would
/// use up the eight kinds; the union costs none.)
fn remember_in_n(reads: &mut ShownReads, key: &str, tasks: &[TaskItem], limit: usize, now: i64) {
    let fresh: Vec<String> = tasks.iter().take(limit.min(MAX_DUE_LIMIT)).map(|t| t.id.clone()).collect();
    let old = reads.iter().position(|r| r.key == key).map(|i| reads.remove(i));
    let entry = match old {
        Some(o) if limit < o.limit => {
            let mut ids = fresh.clone();
            ids.extend(o.ids.iter().filter(|id| !fresh.contains(id)).cloned());
            ids.truncate(MAX_DUE_LIMIT);
            Shown { key: key.to_string(), ids, limit: o.limit, at: o.at }
        }
        _ => Shown { key: key.to_string(), ids: fresh, limit, at: now },
    };
    reads.push(entry);
    while reads.len() > MAX_SHOWN_READS {
        // Home's chores read is never the one dropped: Work's list chips each make a kind of read, so a few picks would
        // otherwise push it out and Home's tick (`wall2_task_done`) would answer "Unknown task" until Home read again.
        let pinned = chores_read_key();
        let oldest = reads.iter().position(|r| r.key != pinned).unwrap_or(0);
        reads.remove(oldest);
    }
}

/// The key of Home's chores read (`CHORES_TODAY_ARGS` in `wall/src/home/useChores.ts`: tag home, due today).
fn chores_read_key() -> String {
    read_key(&Some("home".to_string()), &None, &None, true)
}

fn shown_in(reads: &ShownReads, id: &str) -> bool {
    reads.iter().any(|r| r.ids.iter().any(|known| known == id))
}

fn remember_shown(key: &str, tasks: &[TaskItem]) {
    remember_shown_n(key, tasks, TASK_LIMIT);
}

fn remember_shown_n(key: &str, tasks: &[TaskItem], limit: usize) {
    if let Ok(mut reads) = SHOWN_TASKS.lock() {
        remember_in_n(&mut reads, key, tasks, limit, now_epoch());
    }
}

/// The checks before a task is opened, in order: the calling window must be Wall 2's (the
/// shared check), then the id must be well formed and one the last good reads showed.
fn check_open_task(label: &str, id: &str, reads: &ShownReads) -> Result<(), String> {
    crate::wall2_omni::require_wall2(label)?;
    if !valid_task_id(id) || !shown_in(reads, id) {
        return Err("Unknown task".to_string());
    }
    Ok(())
}

/// A task the board showed, or one the small reads showed; the window is checked first either way.
fn check_open_any(label: &str, id: &str, board: &[String], reads: &ShownReads) -> Result<(), String> {
    if board.iter().any(|known| known == id) {
        crate::wall2_omni::require_wall2(label)?;
        if !valid_task_id(id) {
            return Err("Unknown task".to_string());
        }
        Ok(())
    } else {
        check_open_task(label, id, reads)
    }
}

/// True for a task id the task app accepts in its address: a 26 character Crockford base32 ULID
/// (digits and capital letters, no I, L, O or U).
fn is_task_ulid(id: &str) -> bool {
    id.len() == 26 && id.bytes().all(|b| b.is_ascii_digit() || (b.is_ascii_uppercase() && !matches!(b, b'I' | b'L' | b'O' | b'U')))
}

/// The address that opens a task. The task app opens one task's sheet from the hash `#/?task={id}`, so a ULID id
/// gets that address. Any other id gets the app's own page (the base URL with a trailing slash), as the app would
/// ignore it. The id is checked before this is called.
fn task_link(base: &str, id: &str) -> String {
    if is_task_ulid(id) {
        format!("{base}/#/?task={id}")
    } else {
        format!("{base}/")
    }
}

/// True for an Edge app id as edge://apps shows it: exactly 32 letters a to p.
fn valid_edge_app_id(id: &str) -> bool {
    id.len() == 32 && id.bytes().all(|b| (b'a'..=b'p').contains(&b))
}

/// Which Edge program a launch step starts.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum EdgeExe {
    /// `msedge_proxy.exe`, Edge's launcher for installed apps.
    Proxy,
    /// `msedge.exe`.
    Edge,
}

/// The Edge launches to try in order, each with its own argument list (never a command line): the installed app by its id
/// when the setting holds one (with the task address as its launch URL when the id is a task ULID), then the task address
/// in an app window. When none starts, the default browser opens the
/// address (as before). An app id that is not 32 letters a to p is never passed on: its step is skipped and the plan falls
/// through to the app window and the default browser, so a bad saved setting cannot stop a task opening.
fn tasks_launch_plan(base: &str, task_id: &str, app_id: Option<&str>) -> Result<Vec<(EdgeExe, Vec<String>)>, String> {
    let mut plan = Vec::new();
    let link = task_link(base, task_id);
    match app_id.map(str::trim).filter(|id| !id.is_empty()) {
        Some(id) if !valid_edge_app_id(id) => eprintln!("wall2 open task: saved app id is not valid; skipped"),
        Some(id) => {
            let mut args = vec!["--profile-directory=Default".to_string(), format!("--app-id={id}")];
            if is_task_ulid(task_id) {
                args.push(format!("--app-launch-url-for-shortcuts-menu-item={link}"));
            }
            plan.push((EdgeExe::Proxy, args));
        }
        None => {}
    }
    plan.push((EdgeExe::Edge, vec![format!("--app={link}")]));
    Ok(plan)
}

/// The places Edge installs to, under Program Files (x86), Program Files and the user's local app data.
#[cfg(windows)]
fn edge_paths(exe: EdgeExe) -> Vec<std::path::PathBuf> {
    let name = match exe {
        EdgeExe::Proxy => "msedge_proxy.exe",
        EdgeExe::Edge => "msedge.exe",
    };
    ["ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA"]
        .iter()
        .filter_map(|v| std::env::var_os(v))
        .map(|root| std::path::PathBuf::from(root).join("Microsoft").join("Edge").join("Application").join(name))
        .collect()
}

/// Starts one Edge program with its own arguments (no shell). False when it is not installed or did not start.
#[cfg(windows)]
fn spawn_edge(exe: EdgeExe, args: &[String]) -> bool {
    edge_paths(exe)
        .into_iter()
        .find(|p| p.is_file())
        .is_some_and(|path| std::process::Command::new(path).args(args).spawn().is_ok())
}

/// Not Windows: no Edge launcher, so the default browser opens the address.
#[cfg(not(windows))]
fn spawn_edge(_exe: EdgeExe, _args: &[String]) -> bool {
    false
}

/// Open a task the wall showed in the task app, on that task's sheet: on Windows its installed Edge app (`app_id`, from the
/// wall's setting), else the task address in an Edge app window,
/// else the system's default handler (as `wall2_open_link`). Only the Wall 2 window may call it (`forbidden` otherwise),
/// and only an id from the last good task reads is accepted.
#[tauri::command]
pub fn wall2_open_task(window: tauri::WebviewWindow, app: tauri::AppHandle, id: String, app_id: Option<String>) -> Result<(), String> {
    {
        let reads = SHOWN_TASKS.lock().map_err(|_| "Unknown task".to_string())?;
        let board = board_ids();
        check_open_any(window.label(), &id, &board, &reads)?;
    }
    let base = read_base(&app, "tasksBaseUrl", true)?;
    let plan = tasks_launch_plan(&base, &id, app_id.as_deref())?;
    if plan.iter().any(|(exe, args)| spawn_edge(*exe, args)) {
        return Ok(());
    }
    app.opener().open_url(task_link(&base, &id), None::<&str>).map_err(|_| "Could not open the link".to_string())
}

// Section: home security

/// Python truthiness of a JSON value, for the alert `id` test.
fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().map_or(true, |f| f != 0.0),
        Some(Value::String(s)) => !s.is_empty(),
        Some(Value::Array(a)) => !a.is_empty(),
        Some(Value::Object(o)) => !o.is_empty(),
    }
}

fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = (if y >= 0 { y } else { y - 399 }) / 400;
    let yoe = y - era * 400;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// Epoch seconds of an ISO 8601 timestamp (`Z` or an offset required), or NaN when it is unreadable, including a time with no offset.
fn parse_time(raw: Option<&Value>) -> f64 {
    let Some(s) = raw.and_then(Value::as_str) else {
        return f64::NAN;
    };
    parse_iso(s.trim()).unwrap_or(f64::NAN)
}

fn days_in_month(y: i64, m: i64) -> i64 {
    match m {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        _ => {
            if (y % 4 == 0 && y % 100 != 0) || y % 400 == 0 {
                29
            } else {
                28
            }
        }
    }
}

/// Epoch seconds of `YYYY-MM-DDTHH:MM[:SS[.fraction]]` followed by `Z` or `+HH:MM` / `-HH:MM`.
/// This matches the reference's `datetime.fromisoformat` for the shapes the home app sends,
/// with one deliberate difference: a value with no offset (naive) or a date only is
/// unreadable here, where the reference would read it as local time. The home app always
/// sends an offset, and an unreadable time keeps a done request hiding, the safe side.
pub(crate) fn parse_iso(s: &str) -> Option<f64> {
    let b = s.as_bytes();
    let num = |from: usize, to: usize| -> Option<i64> {
        let part = s.get(from..to)?;
        if part.is_empty() || !part.bytes().all(|c| c.is_ascii_digit()) {
            return None;
        }
        part.parse().ok()
    };
    if b.len() < 16 || b[4] != b'-' || b[7] != b'-' || b[10] != b'T' || b[13] != b':' {
        return None;
    }
    let (y, mo, d) = (num(0, 4)?, num(5, 7)?, num(8, 10)?);
    let (h, mi) = (num(11, 13)?, num(14, 16)?);
    if y < 1 || !(1..=12).contains(&mo) || d < 1 || d > days_in_month(y, mo) || h > 23 || mi > 59 {
        return None;
    }
    let mut i = 16;
    let mut sec = 0;
    let mut has_seconds = false;
    if b.get(i) == Some(&b':') {
        sec = num(i + 1, i + 3)?;
        if sec > 59 {
            return None;
        }
        i += 3;
        has_seconds = true;
    }
    let mut frac = 0.0;
    if b.get(i) == Some(&b'.') {
        if !has_seconds {
            return None; // a fraction needs seconds before it
        }
        let start = i + 1;
        let mut end = start;
        while end < b.len() && b[end].is_ascii_digit() {
            end += 1;
        }
        if end == start {
            return None;
        }
        frac = format!("0.{}", &s[start..end]).parse().ok()?;
        i = end;
    }
    let offset = match b.get(i) {
        Some(b'Z') if i + 1 == b.len() => 0,
        Some(&sign) if (sign == b'+' || sign == b'-') && b.len() == i + 6 && b[i + 3] == b':' => {
            let (oh, om) = (num(i + 1, i + 3)?, num(i + 4, i + 6)?);
            if oh > 23 || om > 59 {
                return None;
            }
            let total = oh * 3600 + om * 60;
            if sign == b'-' { -total } else { total }
        }
        _ => return None, // no offset (naive) or trailing text
    };
    let days = days_from_civil(y, mo, d);
    Some((days * 86_400 + h * 3600 + mi * 60 + sec - offset) as f64 + frac)
}

/// Whether the home app's own page hides this alert (port of its `alertHidden` rule).
/// A waiting "reviewed" request hides at once. A done request hides until a summary
/// newer than the request arrives. A failed request hides nothing. An unreadable time
/// leaves a done request hiding.
fn alert_hidden(alert: &Value, received: f64) -> bool {
    let Some(obj) = alert.as_object() else {
        return false;
    };
    if !truthy(obj.get("id")) {
        return false;
    }
    let mut found: std::collections::HashMap<String, &Value> = std::collections::HashMap::new();
    if let Some(reqs) = obj.get("requests").and_then(Value::as_object) {
        for (k, v) in reqs {
            if v.is_object() {
                found.insert(k.clone(), v);
            }
        }
    }
    if let Some(latest) = obj.get("request").filter(|v| v.is_object()) {
        if let Some(action) = latest.get("action").and_then(Value::as_str) {
            found.entry(action.to_string()).or_insert(latest);
        }
    }
    if let Some(r) = found.get("reviewed") {
        if r.get("status").and_then(Value::as_str) == Some("requested") {
            return true;
        }
    }
    for action in ACTIONS {
        let Some(req) = found.get(action) else { continue };
        if req.get("status").and_then(Value::as_str) != Some("done") {
            continue;
        }
        let finished = parse_time(req.get("finishedAt"));
        if !(received > finished) {
            return true;
        }
    }
    false
}

fn visible_alerts(alerts: &[Value], received_at: Option<&Value>) -> u64 {
    let received = parse_time(received_at);
    alerts.iter().filter(|a| !alert_hidden(a, received)).count() as u64
}

const MAX_ALERT_ROWS: usize = 3;
const MAX_ALERT_CHARS: usize = 120;

/// The first string field present among `keys`, trimmed, with control characters removed
/// and capped at `MAX_ALERT_CHARS`.
fn first_text(obj: &serde_json::Map<String, Value>, keys: &[&str]) -> Option<String> {
    keys.iter().find_map(|k| {
        let raw = obj.get(*k)?.as_str()?;
        let clean: String = raw.chars().filter(|c| !c.is_control()).collect();
        let clean = clean.split_whitespace().collect::<Vec<_>>().join(" ");
        if clean.is_empty() {
            return None;
        }
        Some(clean.chars().take(MAX_ALERT_CHARS).collect())
    })
}

/// A type slug as words: underscores and hyphens become spaces, runs of spaces collapse,
/// and the first letter is capitalised (`abnormal_upload` reads "Abnormal upload").
fn humanize_slug(raw: &str) -> String {
    let spaced: String = raw.chars().map(|c| if c == '_' || c == '-' { ' ' } else { c }).collect();
    let words = spaced.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut chars = words.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().chain(chars).collect(),
        None => String::new(),
    }
}

/// `high`, `medium` or `low` from the common severity words; None for anything else.
fn alert_severity(obj: &serde_json::Map<String, Value>) -> Option<String> {
    let raw = first_text(obj, &["severity", "level", "priority"])?.to_ascii_lowercase();
    let level = match raw.as_str() {
        "critical" | "high" | "severe" | "error" | "urgent" => "high",
        "medium" | "moderate" | "warning" | "warn" => "medium",
        "low" | "info" | "minor" | "notice" => "low",
        _ => return None,
    };
    Some(level.to_string())
}

/// Epoch milliseconds from an ISO time string or a number of seconds (or milliseconds,
/// when it is too large to be seconds).
fn alert_time(obj: &serde_json::Map<String, Value>) -> Option<i64> {
    for k in ["ts", "at", "time", "createdAt", "detectedAt", "firstSeen", "lastSeen"] {
        match obj.get(k) {
            Some(Value::String(_)) => {
                let secs = parse_time(obj.get(k));
                if secs.is_finite() {
                    return Some((secs * 1000.0).round() as i64);
                }
            }
            Some(Value::Number(n)) => {
                let Some(f) = n.as_f64().filter(|f| f.is_finite() && *f > 0.0) else { continue };
                return Some(if f > 1e11 { f.round() as i64 } else { (f * 1000.0).round() as i64 });
            }
            _ => {}
        }
    }
    None
}

/// Up to three visible alerts with readable text, newest first (alerts with no time last,
/// in the home app's order).
fn alert_rows(alerts: &[Value], received_at: Option<&Value>) -> Vec<AlertRow> {
    let received = parse_time(received_at);
    let mut rows: Vec<AlertRow> = alerts
        .iter()
        .filter(|a| !alert_hidden(a, received))
        .filter_map(|a| {
            let obj = a.as_object()?;
            Some(AlertRow {
                text: first_text(obj, &["title", "message", "text", "summary", "reason"])
                    .or_else(|| first_text(obj, &["type"]).map(|t| humanize_slug(&t)))
                    .filter(|t| !t.is_empty())?,
                severity: alert_severity(obj),
                at_ms: alert_time(obj),
            })
        })
        .collect();
    rows.sort_by(|a, b| b.at_ms.unwrap_or(i64::MIN).cmp(&a.at_ms.unwrap_or(i64::MIN)));
    rows.truncate(MAX_ALERT_ROWS);
    rows
}

/// The portal link, kept only when it is `https` on `firewalla.net` or a subdomain.
fn portal_link(raw: Option<&Value>) -> Option<String> {
    let text = raw?.as_str()?.trim();
    let rest = text.strip_prefix("https://")?;
    if text.len() > 300 || text.chars().any(|c| c.is_whitespace() || c.is_control() || c == '\\') {
        return None;
    }
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    if authority.is_empty() || authority.contains('@') {
        return None;
    }
    let host = match authority.rsplit_once(':') {
        Some((h, p)) if !p.is_empty() && p.chars().all(|c| c.is_ascii_digit()) => h,
        Some(_) => return None,
        None => authority,
    }
    .to_ascii_lowercase();
    if host.is_empty() || !host.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-') {
        return None;
    }
    if host == "firewalla.net" || host.ends_with(PORTAL_SUFFIX) {
        Some(text.to_string())
    } else {
        None
    }
}

fn stamp(raw: Option<&Value>) -> Option<String> {
    match raw.and_then(Value::as_str) {
        Some(s) if !s.is_empty() && s.chars().count() <= 40 => Some(s.to_string()),
        _ => None,
    }
}

fn firewalla_info(health: Option<&Value>) -> Option<FirewallaInfo> {
    let fw = health?.get("firewalla")?.as_object()?;
    let api = match fw.get("api").and_then(Value::as_str) {
        Some(a @ ("up" | "down" | "unknown")) => a.to_string(),
        _ => "unknown".to_string(),
    };
    Some(FirewallaInfo {
        api,
        box_online: fw.get("boxOnline").and_then(Value::as_bool),
        checked_at: stamp(fw.get("checkedAt")),
        alarms24h: fw.get("alarms24h").and_then(Value::as_u64),
    })
}

/// The compact answer from the home app's body. A body of the wrong shape is unreachable.
fn shape_security(body: &Value) -> SecuritySummary {
    let mut out = SecuritySummary {
        reachable: false,
        stale: false,
        last_scan: None,
        alerts: 0,
        firewalla: None,
        portal_url: None,
        top_alerts: Vec::new(),
    };
    if body.get("ok").and_then(Value::as_bool) != Some(true) {
        return out;
    }
    out.reachable = true;
    let Some(summary) = body.get("summary").filter(|s| s.is_object()) else {
        // The home app answered but has no scan yet: say so as stale.
        out.stale = true;
        return out;
    };
    out.stale = truthy(body.get("stale"));
    out.last_scan = stamp(summary.get("lastScan"));
    if let Some(alerts) = summary.get("alerts").and_then(Value::as_array) {
        out.alerts = visible_alerts(alerts, body.get("receivedAt"));
        out.top_alerts = alert_rows(alerts, body.get("receivedAt"));
    }
    let health = summary.get("health");
    out.firewalla = firewalla_info(health);
    if let Some(fw) = health.and_then(|h| h.get("firewalla")).filter(|f| f.is_object()) {
        out.portal_url = portal_link(fw.get("portalUrl"));
    }
    out
}

#[tauri::command]
pub async fn wall2_home_security(window: tauri::WebviewWindow, app: tauri::AppHandle) -> Result<SecuritySummary, String> {
    crate::wall2_meet::require_wall2(window.label())?;
    let base = read_base(&app, "homeBaseUrl", false)?;
    let summary = tauri::async_runtime::spawn_blocking(move || {
        let body = get_json(&format!("{base}/api/security?lite=1"))?;
        Ok::<_, String>(shape_security(&body))
    })
    .await
    .map_err(|_| "The request did not finish".to_string())??;
    remember_portal(summary.portal_url.clone());
    Ok(summary)
}

// Section: connections

/// Which connectors are set up. Booleans only: never an address, a key or a token.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Connections {
    pub tasks: bool,
    pub home: bool,
    pub agents: bool,
    pub brief: bool,
    pub calendar: bool,
    pub sonos: bool,
    pub keylights: bool,
    pub share: bool,
    pub stagepop: bool,
}

/// How a config file read went. Only a file that is plainly not there is `Absent`; any other failure is `Unknown`.
pub(crate) enum FileRead {
    Absent,
    Unknown,
    Text(String),
}

pub(crate) fn read_file(path: &std::path::Path) -> FileRead {
    match std::fs::read_to_string(path) {
        Ok(t) => FileRead::Text(t),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => FileRead::Absent,
        Err(_) => FileRead::Unknown,
    }
}

/// `meet.json` counts as set up when it exists, valid or not (Meet then shows its own message, as for `{"accounts":[]}`),
/// and also when the check fails for any reason other than "not found".
fn meet_present(meta: &std::io::Result<std::fs::Metadata>) -> bool {
    match meta {
        Ok(_) => true,
        Err(e) => e.kind() != std::io::ErrorKind::NotFound,
    }
}

/// What `connections_from` is built from, all already read.
struct ConnectionInputs {
    feeds: FileRead,
    meet_json_present: bool,
    keylights: FileRead,
    share_key: crate::wall2_meet::store::Fetch<String>,
    /// A `share-key.json` marker exists beside the key (or could not be checked): the key belongs to a configured base.
    share_marked: bool,
    stagepop_token: crate::wall2_meet::store::Fetch<String>,
}

/// A credential counts as set up unless it is plainly missing or blank: a failed read must never hide a feature.
fn credential_configured(f: &crate::wall2_meet::store::Fetch<String>) -> bool {
    use crate::wall2_meet::store::Fetch;
    match f {
        Fetch::Missing => false,
        Fetch::Found(v) => !v.trim().is_empty(),
        Fetch::Failed => true,
    }
}

/// `keylights.json` has an address entry: presence, not validity. A file that exists but cannot be read or is not an
/// object counts as set up.
fn keylights_present(f: &FileRead) -> bool {
    match f {
        FileRead::Absent => false,
        FileRead::Unknown => true,
        FileRead::Text(t) => match serde_json::from_str::<Value>(t) {
            Ok(Value::Object(m)) => ["left", "right"].iter().any(|k| match m.get(*k) {
                None | Some(Value::Null) => false,
                Some(Value::String(s)) => !s.trim().is_empty(),
                Some(_) => true,
            }),
            _ => true,
        },
    }
}

/// Pure answer. "Configured" means present, not valid, and unknown means configured: a `feeds.json` that cannot be read,
/// is not JSON or is not an object makes every feed key true. Only a missing file or an absent key reads false.
/// A feed key that is not a string is absent for the readers that use `read_base`; the brief reader counts it as present.
fn connections_from(i: &ConnectionInputs) -> Connections {
    let feeds: Option<Value> = match &i.feeds {
        FileRead::Absent => None,
        FileRead::Unknown => return from_feeds(i, |_| true, true),
        FileRead::Text(t) => match serde_json::from_str::<Value>(t) {
            Ok(v) if v.is_object() => Some(v),
            _ => return from_feeds(i, |_| true, true),
        },
    };
    let has = |key: &str| {
        feeds.as_ref().and_then(|v| v.get(key)).and_then(Value::as_str).is_some_and(|s| !s.trim().is_empty())
    };
    let brief = feeds.as_ref().and_then(|v| v.get("briefHelperUrl")).is_some_and(|v| match v {
        Value::Null => false,
        Value::String(s) => !s.trim().is_empty(),
        _ => true,
    });
    // Share: a valid shareBaseUrl, or the owner's earlier key (no marker) while the property is absent. A set but unusable
    // value, or a key bound to a base that is gone, shows no Share link instead of one that would go elsewhere.
    let prop = feeds.as_ref().and_then(|v| v.get("shareBaseUrl"));
    let share = match prop {
        Some(v) => v.as_str().is_some_and(|s| validate_base_url(s, true).is_ok()),
        None => credential_configured(&i.share_key) && !i.share_marked,
    };
    let mut c = from_feeds(i, has, share);
    c.brief = brief;
    c
}

fn from_feeds(i: &ConnectionInputs, has: impl Fn(&str) -> bool, share: bool) -> Connections {
    let home = has("homeBaseUrl");
    Connections {
        tasks: has("tasksBaseUrl"),
        home,
        agents: has("omniHelperUrl"),
        brief: has("briefHelperUrl"),
        calendar: i.meet_json_present,
        sonos: has("sonosBaseUrl") || home,
        keylights: keylights_present(&i.keylights) || home,
        share,
        stagepop: credential_configured(&i.stagepop_token),
    }
}

/// Which connectors are set up, from files and credentials that already exist. Wall 2 window only.
#[tauri::command]
pub async fn wall2_connections(window: tauri::WebviewWindow, app: tauri::AppHandle) -> Result<Connections, String> {
    crate::wall2_meet::require_wall2(window.label())?;
    let dir = app.path().app_config_dir().ok();
    crate::wall2_desk::off_thread(move || {
        // No config folder at all reads as unknown, so everything counts as set up.
        let (feeds, keylights, meet) = match &dir {
            Some(d) => (read_file(&d.join("feeds.json")), read_file(&d.join("keylights.json")), meet_present(&std::fs::metadata(d.join("meet.json")))),
            None => (FileRead::Unknown, FileRead::Unknown, true),
        };
        Ok(connections_from(&ConnectionInputs {
            feeds,
            meet_json_present: meet,
            keylights,
            share_key: crate::wall2_share::key_fetch(),
            share_marked: dir.as_deref().is_none_or(crate::wall2_share::marker_present),
            stagepop_token: crate::wall2_stagepop::token_fetch(),
        }))
    })
    .await
}

// Section: links

/// The portal link from the most recent successful security read. Only ever set from
/// `portal_link`, so it is already checked; the web view never supplies a URL.
static LAST_PORTAL: Mutex<Option<String>> = Mutex::new(None);

/// The stored value after a good read: replaced only by a new `Some`; a read without a
/// portal link keeps the last good one.
fn next_portal(current: Option<String>, read: Option<String>) -> Option<String> {
    read.or(current)
}

fn remember_portal(read: Option<String>) {
    if let Ok(mut slot) = LAST_PORTAL.lock() {
        *slot = next_portal(slot.take(), read);
    }
}

fn last_portal() -> Option<String> {
    LAST_PORTAL.lock().ok().and_then(|p| p.clone())
}

/// An `https` link with a host and any path; no userinfo, whitespace or backslashes.
fn https_link(raw: &str) -> Option<String> {
    let text = raw.trim();
    let rest = text.strip_prefix("https://")?;
    if text.len() > 500 || text.chars().any(|c| c.is_whitespace() || c.is_control() || c == '\\') {
        return None;
    }
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    if authority.is_empty() || authority.contains('@') {
        return None;
    }
    let host = match authority.rsplit_once(':') {
        Some((h, p)) if !p.is_empty() && p.chars().all(|c| c.is_ascii_digit()) => h,
        Some(_) => return None,
        None => authority,
    };
    if host.is_empty()
        || host.starts_with(['.', '-'])
        || host.ends_with('.')
        || !host.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
    {
        return None;
    }
    Some(text.to_string())
}

/// The optional `homeSecurityUrl` key of `feeds.json` text, validated.
fn security_link_from_config(json_text: Option<&str>) -> Option<String> {
    let value: Value = serde_json::from_str(json_text?).ok()?;
    https_link(value.get("homeSecurityUrl")?.as_str()?)
}

fn security_link(app: &tauri::AppHandle) -> Option<String> {
    let dir = app.path().app_config_dir().ok()?;
    let text = std::fs::read_to_string(dir.join("feeds.json")).ok();
    security_link_from_config(text.as_deref())
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct LinkAvailability {
    pub security: bool,
    pub portal: bool,
}

#[tauri::command]
pub fn wall2_links(window: tauri::WebviewWindow, app: tauri::AppHandle) -> LinkAvailability {
    if crate::wall2_meet::require_wall2(window.label()).is_err() {
        return LinkAvailability { security: false, portal: false };
    }
    LinkAvailability { security: security_link(&app).is_some(), portal: last_portal().is_some() }
}

#[tauri::command]
pub fn wall2_open_link(window: tauri::WebviewWindow, app: tauri::AppHandle, kind: String) -> Result<(), String> {
    crate::wall2_meet::require_wall2(window.label())?;
    let url = match kind.as_str() {
        "security" => security_link(&app),
        "portal" => last_portal(),
        fixed => fixed_link(fixed).map(str::to_string),
    }
    .ok_or_else(|| "No such link".to_string())?;
    app.opener().open_url(url, None::<&str>).map_err(|_| "Could not open the link".to_string())
}

/// The one address `wall2_open_camera` opens: the Windows Camera app. Fixed here, never built from anything the page sends.
const CAMERA_URI: &str = "microsoft.windows.camera:";

/// Opens the Windows Camera app so the camera can be checked before a call. Takes no arguments; only the Wall 2
/// window may call it (`forbidden` otherwise); any other failure answers `failed`.
#[tauri::command]
pub fn wall2_open_camera(window: tauri::WebviewWindow, app: tauri::AppHandle) -> Result<(), String> {
    crate::wall2_meet::require_wall2(window.label())?;
    app.opener().open_url(CAMERA_URI, None::<&str>).map_err(|_| "failed".to_string())
}

fn fixed_link(kind: &str) -> Option<&'static str> {
    match kind {
        "youtube-music" => Some("https://music.youtube.com/"),
        // The two links YouTube API Services asks every app that uses them to show.
        "youtube-terms" => Some("https://www.youtube.com/t/terms"),
        "google-privacy" => Some("https://policies.google.com/privacy"),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn inputs(feeds: FileRead, meet: bool, kl: FileRead, share: crate::wall2_meet::store::Fetch<String>, sp: crate::wall2_meet::store::Fetch<String>) -> Connections {
        connections_from(&ConnectionInputs { feeds, meet_json_present: meet, keylights: kl, share_key: share, share_marked: false, stagepop_token: sp })
    }

    fn text(t: &str) -> FileRead {
        FileRead::Text(t.to_string())
    }

    const NONE: Connections = Connections { tasks: false, home: false, agents: false, brief: false, calendar: false, sonos: false, keylights: false, share: false, stagepop: false };

    #[test]
    fn share_flag_follows_the_base_the_key_and_its_marker() {
        use crate::wall2_meet::store::Fetch;
        let key = || Fetch::Found("k".to_string());
        let flag = |feeds: &str, key: Fetch<String>, marked: bool| {
            connections_from(&ConnectionInputs {
                feeds: FileRead::Text(feeds.to_string()),
                meet_json_present: false,
                keylights: FileRead::Absent,
                share_key: key,
                share_marked: marked,
                stagepop_token: Fetch::Missing,
            })
            .share
        };
        assert!(flag(r#"{"shareBaseUrl":"https://s.example.invalid"}"#, Fetch::Missing, false));
        assert!(!flag(r#"{"shareBaseUrl":"http://s.example.invalid"}"#, key(), false));
        assert!(!flag(r#"{"shareBaseUrl":null}"#, key(), false));
        assert!(flag("{}", key(), false));
        assert!(flag("{}", Fetch::Failed, false));
        assert!(!flag("{}", key(), true));
        assert!(!flag("{}", Fetch::Missing, false));
    }

    #[test]
    fn connections_answers() {
        use crate::wall2_meet::store::Fetch::{Failed, Found, Missing};
        let all = r#"{"tasksBaseUrl":"http://a","homeBaseUrl":"http://b","omniHelperUrl":"http://c","briefHelperUrl":"http://d","sonosBaseUrl":"http://e"}"#;
        let found = || Found("x".to_string());
        let t = inputs(text(all), true, text(r#"{"left":"203.0.113.5"}"#), found(), found());
        assert_eq!(t, Connections { tasks: true, home: true, agents: true, brief: true, calendar: true, sonos: true, keylights: true, share: true, stagepop: true });
        // Nothing present: a missing feeds.json and keylights.json, no meet.json, no credentials.
        assert_eq!(inputs(FileRead::Absent, false, FileRead::Absent, Missing, Missing), NONE);
        // Empty strings are absent.
        let empty = r#"{"tasksBaseUrl":"","homeBaseUrl":"  ","omniHelperUrl":"","briefHelperUrl":"","sonosBaseUrl":""}"#;
        assert_eq!(inputs(text(empty), false, text(r#"{"left":"","right":" "}"#), Missing, Missing), NONE);
        // Failed credential reads count as set up; blank values do not.
        let failed = inputs(FileRead::Absent, false, FileRead::Absent, Failed, Failed);
        assert!(failed.share && failed.stagepop && !failed.tasks);
        assert_eq!(inputs(FileRead::Absent, false, FileRead::Absent, Found(" ".into()), Found(String::new())), NONE);
        // The home app alone carries sonos and key lights.
        let home = inputs(text(r#"{"homeBaseUrl":"http://b"}"#), false, FileRead::Absent, Missing, Missing);
        assert!(home.home && home.sonos && home.keylights && !home.tasks);
    }

    #[test]
    fn unreadable_feeds_count_as_set_up() {
        use crate::wall2_meet::store::Fetch::Missing;
        // Not found is absent; anything else that is not a readable object is unknown, so every feed key is true.
        assert_eq!(inputs(FileRead::Absent, false, FileRead::Absent, Missing, Missing), NONE);
        for f in [FileRead::Unknown, text("{ nope"), text("[]"), text("")] {
            let c = inputs(f, false, FileRead::Absent, Missing, Missing);
            assert!(c.tasks && c.home && c.agents && c.brief && c.sonos && c.keylights, "unknown feeds");
            assert!(!c.calendar && !c.stagepop);
        }
    }

    #[test]
    fn brief_counts_a_non_string_as_present() {
        use crate::wall2_meet::store::Fetch::Missing;
        let c = |j: &str| inputs(text(j), false, FileRead::Absent, Missing, Missing);
        assert!(c(r#"{"briefHelperUrl":5}"#).brief);
        assert!(c(r#"{"briefHelperUrl":"http://d"}"#).brief);
        assert!(!c(r#"{"briefHelperUrl":null}"#).brief);
        assert!(!c(r#"{"briefHelperUrl":" "}"#).brief);
        // The read_base readers treat a non-string as absent.
        assert!(!c(r#"{"tasksBaseUrl":5}"#).tasks);
    }

    #[test]
    fn keylights_is_presence_not_validity() {
        assert!(!keylights_present(&FileRead::Absent));
        assert!(keylights_present(&FileRead::Unknown));
        assert!(keylights_present(&text("{ broken")));
        assert!(keylights_present(&text("[]")));
        assert!(keylights_present(&text(r#"{"left":"not an address"}"#)));
        assert!(keylights_present(&text(r#"{"right":"203.0.113.9"}"#)));
        assert!(!keylights_present(&text("{}")));
        assert!(!keylights_present(&text(r#"{"left":"","right":null}"#)));
    }

    #[test]
    fn meet_json_presence() {
        let dir = std::env::temp_dir().join(format!("wall-conn-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert!(!meet_present(&std::fs::metadata(dir.join("meet.json"))));
        std::fs::write(dir.join("meet.json"), r#"{"accounts":[]}"#).unwrap();
        assert!(meet_present(&std::fs::metadata(dir.join("meet.json"))));
        assert!(meet_present(&Err(std::io::Error::from(std::io::ErrorKind::PermissionDenied))));
        assert!(!meet_present(&Err(std::io::Error::from(std::io::ErrorKind::NotFound))));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn read_file_tells_absent_from_unknown() {
        let dir = std::env::temp_dir().join(format!("wall-conn-rf-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert!(matches!(read_file(&dir.join("nope.json")), FileRead::Absent));
        // A directory where the file should be is a read failure that is not NotFound.
        std::fs::create_dir_all(dir.join("feeds.json")).unwrap();
        assert!(matches!(read_file(&dir.join("feeds.json")), FileRead::Unknown));
        std::fs::write(dir.join("ok.json"), "{}").unwrap();
        assert!(matches!(read_file(&dir.join("ok.json")), FileRead::Text(_)));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn connections_command_checks_the_window_first() {
        let src = include_str!("wall2_feeds.rs");
        let body = &src[src.find("pub async fn wall2_connections(").expect("command")..];
        let first = body[body.find('{').expect("body") + 1..].trim_start();
        assert!(first.starts_with("crate::wall2_meet::require_wall2(window.label())?;"));
    }

    #[test]
    fn link_commands_check_the_window_first() {
        let src = include_str!("wall2_feeds.rs");
        for (command, check) in [
            ("pub fn wall2_links(", "if crate::wall2_meet::require_wall2(window.label()).is_err()"),
            ("pub fn wall2_open_link(", "crate::wall2_meet::require_wall2(window.label())?;"),
            ("pub fn wall2_open_camera(", "crate::wall2_meet::require_wall2(window.label())?;"),
            ("pub async fn wall2_tasks_summary(", "crate::wall2_meet::require_wall2(window.label())?;"),
            ("pub async fn wall2_tasks_lists(", "crate::wall2_meet::require_wall2(window.label())?;"),
            ("pub async fn wall2_tasks_next(", "crate::wall2_meet::require_wall2(window.label())?;"),
            ("pub async fn wall2_task_done(", "crate::wall2_meet::require_wall2(window.label())?;"),
            ("pub async fn wall2_task_add(", "crate::wall2_meet::require_wall2(window.label())?;"),
            ("pub async fn wall2_task_list(", "crate::wall2_meet::require_wall2(window.label())?;"),
            ("pub async fn wall2_task_move(", "crate::wall2_meet::require_wall2(window.label())?;"),
            ("pub async fn wall2_task_due(", "crate::wall2_meet::require_wall2(window.label())?;"),
            ("pub async fn wall2_task_estimate(", "crate::wall2_meet::require_wall2(window.label())?;"),
            ("pub async fn wall2_task_title(", "crate::wall2_meet::require_wall2(window.label())?;"),
            ("pub async fn wall2_task_time(", "crate::wall2_meet::require_wall2(window.label())?;"),
            ("pub async fn wall2_task_snooze(", "crate::wall2_meet::require_wall2(window.label())?;"),
            ("pub async fn wall2_task_kind(", "crate::wall2_meet::require_wall2(window.label())?;"),
            ("pub async fn wall2_task_delete(", "crate::wall2_meet::require_wall2(window.label())?;"),
            ("pub async fn wall2_task_tags(", "crate::wall2_meet::require_wall2(window.label())?;"),
            ("pub async fn wall2_subtask_done(", "crate::wall2_meet::require_wall2(window.label())?;"),
            ("pub async fn wall2_task_tag_list(", "crate::wall2_meet::require_wall2(window.label())?;"),
            ("pub async fn wall2_home_security(", "crate::wall2_meet::require_wall2(window.label())?;"),

        ] {
            let body = &src[src.find(command).expect("command")..];
            let first = body[body.find('{').expect("body") + 1..].trim_start();
            assert!(first.starts_with(check), "{command}");
        }
    }


    fn add_server(code: u16, body: &'static str) -> (String, std::sync::mpsc::Receiver<String>) {
        use std::io::{Read as _, Write as _};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            if let Ok((mut s, _)) = listener.accept() {
                let _ = s.set_read_timeout(Some(Duration::from_secs(5)));
                // Read to the blank line, then exactly Content-Length body bytes: no guessing by timeout.
                let mut seen = Vec::new();
                let mut buf = [0u8; 4096];
                let head_end = loop {
                    if let Some(i) = seen.windows(4).position(|w| w == b"\r\n\r\n") {
                        break i + 4;
                    }
                    match s.read(&mut buf) {
                        Ok(0) | Err(_) => break seen.len(),
                        Ok(n) => seen.extend_from_slice(&buf[..n]),
                    }
                };
                let head = String::from_utf8_lossy(&seen[..head_end]).to_lowercase();
                let want = head
                    .lines()
                    .find_map(|l| l.strip_prefix("content-length:").and_then(|v| v.trim().parse::<usize>().ok()))
                    .unwrap_or(0);
                while seen.len() < head_end + want {
                    match s.read(&mut buf) {
                        Ok(0) | Err(_) => break,
                        Ok(n) => seen.extend_from_slice(&buf[..n]),
                    }
                }
                let _ = tx.send(String::from_utf8_lossy(&seen).to_string());
                let _ = s.write_all(format!("HTTP/1.1 {code} X\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).as_bytes());
            }
        });
        (base, rx)
    }

    // 2026-03-08 20:00 UTC; at UTC-8 that is 12:00 on the 8th, at UTC+14 it is 10:00 on the 9th.
    const ADD_NOW: i64 = 1_773_000_000;

    #[test]
    fn add_body_has_the_flags_of_each_lane_and_nothing_else() {
        let off = |_: i64| 0;
        for (lane, u, i) in [("q1", 1, 1), ("q2", 1, 0), ("q3", 0, 1), ("q4", 0, 0)] {
            let b = add_body("  Buy milk ", lane, None, ADD_NOW, &off).unwrap();
            assert_eq!(b, json!({"title": "Buy milk", "urgent": u, "important": i}), "{lane}");
        }
    }

    #[test]
    fn add_body_due_is_the_local_day_all_day() {
        let behind = |_: i64| -8 * 3600;
        let ahead = |_: i64| 14 * 3600;
        let b = add_body("x", "q4", Some("today"), ADD_NOW, &behind).unwrap();
        assert_eq!(b["due_at"], "2026-03-08T00:00:00Z");
        assert_eq!(b["due_is_all_day"], 1);
        assert_eq!(add_body("x", "q4", Some("tomorrow"), ADD_NOW, &behind).unwrap()["due_at"], "2026-03-09T00:00:00Z");
        assert_eq!(add_body("x", "q4", Some("today"), ADD_NOW, &ahead).unwrap()["due_at"], "2026-03-09T00:00:00Z");
        assert_eq!(add_body("x", "q4", Some("tomorrow"), ADD_NOW, &ahead).unwrap()["due_at"], "2026-03-10T00:00:00Z");
        // The month's last day rolls over.
        assert_eq!(all_day_due(1_772_323_200, &|_| 0, 1), "2026-03-02T00:00:00Z");
        assert_eq!(all_day_due(1_772_236_800, &|_| 0, 1), "2026-03-01T00:00:00Z");
        let keys: Vec<&String> = b.as_object().unwrap().keys().collect();
        assert_eq!(keys.len(), 5);
    }

    #[test]
    fn add_refuses_bad_titles_lanes_and_due_values() {
        let off = |_: i64| 0;
        for bad in ["", "   ", "\t\n", "a\nb", "a\u{0}b", "a\u{202e}b", "a\u{200b}b", "a\u{2066}b", "a\u{feff}b", &"x".repeat(201)] {
            assert!(add_body(bad, "q1", None, ADD_NOW, &off).is_err(), "{bad:?}");
        }
        assert!(add_body(&"x".repeat(200), "q1", None, ADD_NOW, &off).is_ok());
        assert!(add_body("é ünï 日本", "q1", None, ADD_NOW, &off).is_ok());
        for lane in ["", "q0", "q5", "Q1", "urgent", "q1 "] {
            assert_eq!(add_body("x", lane, None, ADD_NOW, &off), Err("Invalid lane".to_string()), "{lane}");
        }
        for due in ["", "Today", "next week", "2026-03-08", "today "] {
            assert_eq!(add_body("x", "q1", Some(due), ADD_NOW, &off), Err("Invalid due".to_string()), "{due}");
        }
    }

    #[test]
    fn add_posts_the_body_and_returns_only_a_valid_id() {
        let (base, rx) = add_server(201, r#"{"id":"abc-123","title":"x"}"#);
        let body = json!({"title": "Buy milk", "urgent": 0, "important": 1});
        assert_eq!(post_new_task(&base, &body), Ok("abc-123".to_string()));
        let seen = rx.recv_timeout(Duration::from_secs(5)).unwrap();
        assert!(seen.starts_with("POST /api/tasks HTTP/1.1"), "{seen}");
        assert!(seen.to_ascii_lowercase().contains("content-type: application/json"), "{seen}");
        assert!(!seen.to_ascii_lowercase().contains("origin:"), "{seen}");
        assert!(seen.ends_with(&body.to_string()), "{seen}");
        assert_eq!(post_new_task(&add_server(200, r#"{"id":42}"#).0, &body), Ok("42".to_string()));
        assert_eq!(post_new_task(&add_server(201, r#"{"task":{"id":"t9"}}"#).0, &body), Ok("t9".to_string()));
    }

    #[test]
    fn add_body_takes_a_picked_date_and_a_local_time() {
        let behind = |_: i64| -8 * 3600;
        let utc = |_: i64| 0;
        // A picked date with no time is all day, like today and tomorrow.
        let b = add_body_at("x", "q3", Some("date:2026-03-13"), None, ADD_NOW, &behind).unwrap();
        assert_eq!((b["due_at"].as_str(), b["due_is_all_day"].as_i64()), (Some("2026-03-13T00:00:00Z"), Some(1)));
        // 09:00 at UTC-8 is 17:00 UTC the same day; 18:00 at UTC-8 rolls into the next UTC day.
        let b = add_body_at("x", "q3", Some("date:2026-03-13"), Some("09:00"), ADD_NOW, &behind).unwrap();
        assert_eq!((b["due_at"].as_str(), b["due_is_all_day"].as_i64()), (Some("2026-03-13T17:00:00Z"), Some(0)));
        let b = add_body_at("x", "q3", Some("today"), Some("18:00"), ADD_NOW, &behind).unwrap();
        assert_eq!(b["due_at"], "2026-03-09T02:00:00Z");
        let b = add_body_at("x", "q1", Some("tomorrow"), Some("13:00"), ADD_NOW, &utc).unwrap();
        assert_eq!(b["due_at"], "2026-03-09T13:00:00Z");
        assert_eq!(b.as_object().unwrap().len(), 5, "title, two flags, due and all day: nothing else");
        // The old path is unchanged.
        assert_eq!(add_body("x", "q1", Some("today"), ADD_NOW, &utc), add_body_at("x", "q1", Some("today"), None, ADD_NOW, &utc));
    }

    #[test]
    fn add_body_refuses_bad_dates_and_times() {
        let off = |_: i64| 0;
        for due in ["2026-03-13", "date:2026-3-13", "date:2026-02-30", "date:20260313", "date:2026-03-13 "] {
            assert_eq!(add_body_at("x", "q1", Some(due), None, ADD_NOW, &off), Err("Invalid due".to_string()), "{due}");
        }
        assert_eq!(add_body_at("x", "q1", Some("date:2026-03-07"), None, ADD_NOW, &off), Err("That date has passed".to_string()));
        assert_eq!(add_body_at("x", "q1", Some("date:2030-01-01"), None, ADD_NOW, &off), Err("That date is too far ahead".to_string()));
        for time in ["9:00", "24:00", "12:60", "12-00", "1200", "12:00:00", "ab:cd", " 9:00"] {
            assert_eq!(add_body_at("x", "q1", Some("today"), Some(time), ADD_NOW, &off), Err("Invalid time".to_string()), "{time}");
        }
        assert_eq!(add_body_at("x", "q1", None, Some("09:00"), ADD_NOW, &off), Err("A time needs a day".to_string()));
        assert_eq!(parse_hhmm("00:00"), Some(0));
        assert_eq!(parse_hhmm("23:59"), Some(86_340));
    }

    #[test]
    fn an_added_id_is_registered_so_the_writes_after_it_pass() {
        let mut board = vec!["a1".to_string()];
        register_added(&mut board, "new-7");
        register_added(&mut board, "new-7");
        register_added(&mut board, "../x");
        assert_eq!(board, vec!["a1".to_string(), "new-7".to_string()]);
        // The chain after an add: estimate, tags and list all accept the new id on the same board.
        assert!(check_set_estimate("wall2", "new-7", "30", &board).is_ok());
        assert!(check_set_tags("wall2", "new-7", &["work".to_string()], &board, &TagHold::default()).is_ok());
        assert_eq!(check_set_list("wall2", "new-7", " Work ", &board), Ok("Work".to_string()));
        // An id never shown or added is refused, and the window comes first.
        assert_eq!(check_set_list("wall2", "other", "Work", &board), Err("Unknown task".to_string()));
        assert_eq!(check_set_list("main", "new-7", "Work", &board), Err("forbidden".to_string()));
    }

    #[test]
    fn a_board_read_between_an_add_and_its_writes_never_drops_the_new_id() {
        // The add lands, then a board read that started before it replaces the shown ids without the new task.
        let mut added = vec![];
        register_added(&mut added, "new-9");
        let read_without_it = vec!["a1".to_string()];
        let mut board = read_without_it.clone();
        board.extend(added.iter().cloned());
        assert!(check_set_estimate("wall2", "new-9", "30", &board).is_ok());
        assert!(check_set_tags("wall2", "new-9", &["work".to_string()], &board, &TagHold::default()).is_ok());
        assert_eq!(check_set_list("wall2", "new-9", "Work", &board), Ok("Work".to_string()));
        assert!(check_open_any("wall2", "new-9", &board, &ShownReads::new()).is_ok());
        // The set keeps only the newest ADDED_MAX ids.
        for i in 0..(ADDED_MAX + 5) {
            register_added(&mut added, &format!("n{i}"));
        }
        assert_eq!(added.len(), ADDED_MAX);
        assert!(!added.iter().any(|x| x == "new-9" || x == "n0"));
        assert_eq!(added.last().map(String::as_str), Some(format!("n{}", ADDED_MAX + 4).as_str()));
    }

    #[test]
    fn board_ids_joins_the_last_read_and_the_ids_added_this_session() {
        *BOARD_SHOWN.lock().unwrap() = vec!["a1".to_string()];
        register_added(&mut ADDED_THIS_SESSION.lock().unwrap(), "new-11");
        // A board read replaces BOARD_SHOWN only; the added id stays.
        *BOARD_SHOWN.lock().unwrap() = vec!["a2".to_string()];
        let ids = board_ids();
        assert!(ids.contains(&"a2".to_string()) && ids.contains(&"new-11".to_string()) && !ids.contains(&"a1".to_string()));
    }

    #[test]
    fn list_write_sends_only_the_list_id_of_a_known_name() {
        let buckets = json!({"buckets": [{"id": "b1", "name": "Home"}, {"id": 7, "name": " Work "}, {"id": "../x", "name": "Bad"}, {"id": {"a": 1}, "name": "Odd"}]});
        assert_eq!(find_bucket_raw(&buckets, "work"), Some(json!(7)));
        assert_eq!(find_bucket_raw(&buckets, "HOME"), Some(json!("b1")));
        assert_eq!(find_bucket_raw(&buckets, "Bad"), None);
        assert_eq!(find_bucket_raw(&buckets, "Odd"), None);
        assert_eq!(find_bucket_raw(&buckets, "Nowhere"), None);
        assert_eq!(list_body(&json!(7)), json!({"bucket_id": 7}));
        let board = vec!["t1".to_string()];
        for bad in ["", "   ", "a\nb", "a\u{202e}b", &"x".repeat(61)] {
            assert_eq!(check_set_list("wall2", "t1", bad, &board), Err("Invalid list".to_string()), "{bad:?}");
        }
        let (base, rx) = add_server(200, "{}");
        patch_task(&base, "t1", &list_body(&json!("b1"))).unwrap();
        let seen = rx.recv_timeout(Duration::from_secs(5)).unwrap();
        assert!(seen.starts_with("PATCH /api/tasks/t1 HTTP/1.1"), "{seen}");
        assert!(seen.ends_with(r#"{"bucket_id":"b1"}"#), "{seen}");
    }

    #[test]
    fn edge_app_ids_are_32_letters_a_to_p() {
        assert!(valid_edge_app_id(&"a".repeat(32)));
        assert!(valid_edge_app_id("abcdefghijklmnopabcdefghijklmnop"));
        for bad in [&"a".repeat(31), &"a".repeat(33), &format!("{}q", "a".repeat(31)), &format!("{}A", "a".repeat(31)), &format!("{} ", "a".repeat(31)), &format!("{}&", "a".repeat(31)), ""] {
            assert!(!valid_edge_app_id(bad), "{bad:?}");
        }
    }

    #[test]
    fn tasks_launch_plan_passes_each_value_as_its_own_argument() {
        let base = "https://tasks.example.invalid";
        let id = "abcdefghijklmnopabcdefghijklmnop";
        let ulid = "01HZX3K9M2N4P5Q6R7S8T9V0WX";
        let link = format!("https://tasks.example.invalid/#/?task={ulid}");
        assert_eq!(
            tasks_launch_plan(base, ulid, Some(id)),
            Ok(vec![
                (
                    EdgeExe::Proxy,
                    vec!["--profile-directory=Default".to_string(), format!("--app-id={id}"), format!("--app-launch-url-for-shortcuts-menu-item={link}")]
                ),
                (EdgeExe::Edge, vec![format!("--app={link}")]),
            ])
        );
        // A non-ULID task id keeps today's two proxy arguments and the bare address.
        assert_eq!(
            tasks_launch_plan(base, "open-test-2", Some(id)),
            Ok(vec![
                (EdgeExe::Proxy, vec!["--profile-directory=Default".to_string(), format!("--app-id={id}")]),
                (EdgeExe::Edge, vec!["--app=https://tasks.example.invalid/".to_string()]),
            ])
        );
        let plain = Ok(vec![(EdgeExe::Edge, vec!["--app=https://tasks.example.invalid/".to_string()])]);
        assert_eq!(tasks_launch_plan(base, "open-test-2", None), plain);
        assert_eq!(tasks_launch_plan(base, "open-test-2", Some("  ")), plain);
        assert_eq!(tasks_launch_plan(base, ulid, None), Ok(vec![(EdgeExe::Edge, vec![format!("--app={link}")])]));
        // A bad saved id skips the proxy step, is never passed on, and still opens the app window, then the browser.
        for bad in ["abc", "abcdefghijklmnopabcdefghijklmnoq", "x --remote-debugging-port=9222", "a\" & calc"] {
            assert_eq!(tasks_launch_plan(base, "open-test-2", Some(bad)), plain, "{bad}");
        }
        // Windows-only code sits behind cfg, with a stub elsewhere; nothing reaches a shell. A Windows checkout has CRLF line
        // ends, so the source is normalized before matching across a line break.
        let src = include_str!("wall2_feeds.rs").replace("\r\n", "\n");
        assert_eq!(src.matches("#[cfg(windows)]\nfn spawn_edge(").count(), 1);
        assert_eq!(src.matches("#[cfg(not(windows))]\nfn spawn_edge(").count(), 1);
        let start = src.find("fn spawn_edge(").unwrap();
        let spawn = &src[start..start + 400];
        assert!(spawn.contains(".args(args)") && !spawn.contains("cmd") && !spawn.contains("powershell"));
    }

    #[test]
    fn add_failures_say_a_plain_reason() {
        let body = json!({"title": "x", "urgent": 0, "important": 0});
        assert_eq!(post_new_task(&add_server(400, r#"{"error":"bad"}"#).0, &body), Err("The service answered 400".to_string()));
        assert_eq!(post_new_task(&add_server(500, "oops").0, &body), Err("The service answered 500".to_string()));
        assert_eq!(post_new_task(&add_server(302, "").0, &body), Err("The service answered 302".to_string()));
        assert_eq!(post_new_task(&add_server(201, "<html>").0, &body), Err("The answer was not JSON".to_string()));
        for odd in ["{}", "[]", "null", r#"{"id":""}"#, r#"{"id":"a/b"}"#, r#"{"id":"../x"}"#, r#"{"id":null}"#] {
            assert_eq!(post_new_task(&add_server(201, odd).0, &body), Err("The answer had no task id".to_string()), "{odd}");
        }
        let gone = {
            let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            format!("http://{}", l.local_addr().unwrap())
        };
        assert_eq!(post_new_task(&gone, &body), Err("Could not reach the service".to_string()));
    }

    #[test]
    fn move_body_is_the_two_flags_of_each_lane() {
        for (lane, u, i) in [("q1", 1, 1), ("q2", 1, 0), ("q3", 0, 1), ("q4", 0, 0)] {
            assert_eq!(move_body(lane), Ok(json!({"urgent": u, "important": i})), "{lane}");
        }
        for lane in ["", "q0", "q5", "Q1", "urgent", "q1 ", "unset", "Clear", "clear ", " clear", "null"] {
            assert_eq!(move_body(lane), Err("Invalid lane".to_string()), "{lane}");
        }
    }

    #[test]
    fn move_body_clear_sends_both_flags_as_null() {
        let body = move_body("clear").unwrap();
        assert_eq!(body, json!({"urgent": null, "important": null}));
        assert_eq!(body.as_object().map(|o| o.len()), Some(2));
        assert_eq!(body.to_string(), r#"{"urgent":null,"important":null}"#);
    }

    #[test]
    fn move_clear_runs_the_same_checks() {
        let board = vec!["t1".to_string()];
        assert_eq!(check_move("wall2", "t1", "clear", &board), Ok(json!({"urgent": null, "important": null})));
        assert_eq!(check_move("wall2", "t2", "clear", &board), Err("Unknown task".to_string()));
        assert_eq!(check_move("wall2", "t1", "clear", &[]), Err("Unknown task".to_string()));
        assert!(check_move("main", "t1", "clear", &board).is_err());
    }

    #[test]
    fn move_clear_patches_the_one_task() {
        let (base, rx) = add_server(200, r#"{"id":"t1"}"#);
        let body = move_body("clear").unwrap();
        assert_eq!(patch_task(&base, "t1", &body), Ok(()));
        let seen = rx.recv_timeout(Duration::from_secs(5)).unwrap();
        assert!(seen.starts_with("PATCH /api/tasks/t1 HTTP/1.1"), "{seen}");
        assert!(seen.ends_with(r#"{"urgent":null,"important":null}"#), "{seen}");
    }

    #[test]
    fn move_checks_lane_and_board_id_and_window() {
        let board = vec!["t1".to_string()];
        assert_eq!(check_move("wall2", "t1", "q2", &board), Ok(json!({"urgent": 1, "important": 0})));
        assert_eq!(check_move("wall2", "t1", "q9", &board), Err("Invalid lane".to_string()));
        assert_eq!(check_move("wall2", "t2", "q2", &board), Err("Unknown task".to_string()));
        assert_eq!(check_move("wall2", "t1", "q2", &[]), Err("Unknown task".to_string()));
        for bad in ["", "a/b", "../x", "a b", "t1?x=1"] {
            assert!(check_move("wall2", bad, "q2", &[bad.to_string()]).is_err(), "{bad:?}");
        }
        assert!(check_move("main", "t1", "q2", &board).is_err());
    }

    #[test]
    fn move_patches_the_one_task_with_no_origin() {
        let (base, rx) = add_server(200, r#"{"id":"t1"}"#);
        let body = move_body("q3").unwrap();
        assert_eq!(patch_task(&base, "t1", &body), Ok(()));
        let seen = rx.recv_timeout(Duration::from_secs(5)).unwrap();
        assert!(seen.starts_with("PATCH /api/tasks/t1 HTTP/1.1"), "{seen}");
        assert!(seen.to_ascii_lowercase().contains("content-type: application/json"), "{seen}");
        assert!(!seen.to_ascii_lowercase().contains("origin:"), "{seen}");
        assert!(seen.ends_with(&body.to_string()), "{seen}");
    }

    #[test]
    fn move_failures_say_a_plain_reason() {
        let body = move_body("q1").unwrap();
        for code in [201u16, 204, 400, 404, 500, 302, 307] {
            assert_eq!(patch_task(&add_server(code, "").0, "t1", &body), Err(format!("The service answered {code}")), "{code}");
        }
        let gone = {
            let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            format!("http://{}", l.local_addr().unwrap())
        };
        assert_eq!(patch_task(&gone, "t1", &body), Err("Could not reach the service".to_string()));
    }

    #[test]
    fn due_body_per_choice_with_a_fixed_clock() {
        // ADD_NOW is Sunday 2026-03-08 in UTC.
        let off = |_: i64| 0;
        let behind = |_: i64| -8 * 3600;
        let ahead = |_: i64| 14 * 3600;
        let one = |d: &str, o: &dyn Fn(i64) -> i64| set_due_body(d, ADD_NOW, o).unwrap();
        assert_eq!(one("today", &off), json!({"due_at": "2026-03-08T00:00:00Z", "due_is_all_day": 1}));
        assert_eq!(one("tomorrow", &off), json!({"due_at": "2026-03-09T00:00:00Z", "due_is_all_day": 1}));
        assert_eq!(one("next_week", &off), json!({"due_at": "2026-03-09T00:00:00Z", "due_is_all_day": 1}));
        assert_eq!(one("clear", &off), json!({"due_at": null, "due_is_all_day": 0, "reminder_at": null}));
        assert_eq!(one("date:2026-03-20", &off), json!({"due_at": "2026-03-20T00:00:00Z", "due_is_all_day": 1}));
        assert_eq!(one("date:2026-03-08", &off)["due_at"], "2026-03-08T00:00:00Z");
        // The local day decides, not the UTC one.
        assert_eq!(one("today", &behind)["due_at"], "2026-03-08T00:00:00Z");
        assert_eq!(one("today", &ahead)["due_at"], "2026-03-09T00:00:00Z");
        assert_eq!(one("next_week", &ahead)["due_at"], "2026-03-16T00:00:00Z");
        assert_eq!(one("date:2026-03-08", &behind)["due_at"], "2026-03-08T00:00:00Z");
        assert_eq!(set_due_body("date:2026-03-08", ADD_NOW, &ahead), Err("That date has passed".to_string()));
        // Monday: the coming Monday is seven days on; Wednesday: five.
        let monday = ADD_NOW + 86_400;
        assert_eq!(set_due_body("next_week", monday, &off).unwrap()["due_at"], "2026-03-16T00:00:00Z");
        let wednesday = ADD_NOW + 3 * 86_400;
        assert_eq!(set_due_body("next_week", wednesday, &off).unwrap()["due_at"], "2026-03-16T00:00:00Z");
        assert_eq!(one("clear", &off).as_object().unwrap().len(), 3);
    }

    #[test]
    fn title_body_is_the_trimmed_title_and_nothing_else() {
        assert_eq!(set_title_body("  Call the marina  "), Ok(json!({"title": "Call the marina"})));
        assert_eq!(set_title_body("   "), Err("Type a title first".to_string()));
        assert!(set_title_body(&"a".repeat(200)).is_ok());
        assert_eq!(set_title_body(&"a".repeat(201)), Err("The title is over 200 characters".to_string()));
        assert!(set_title_body("bad\u{0007}bell").is_err());
        assert!(set_title_body("hidden\u{200b}space").is_err());
        let board = vec!["t1".to_string()];
        assert!(check_set_title("main", "t1", "x", &board).is_err(), "only the Wall 2 window");
        assert_eq!(check_set_title("wall2", "t1", "x", &board), Ok(json!({"title": "x"})));
        assert!(check_set_title("wall2", "nope", "x", &board).is_err(), "only a task the board showed");
    }

    /// America/Los_Angeles as the PC would report it: Pacific Daylight Time from 02:00 PST on the second Sunday of March to
    /// 02:00 PDT on the first Sunday of November (the US rules since 2007), Pacific Standard Time otherwise.
    fn los_angeles(utc: i64) -> i64 {
        let (y, _, _) = crate::wall2_meet::civil_from_days(utc.div_euclid(86_400));
        let first_sunday = |m: i64| {
            let d1 = days_from_civil(y, m, 1);
            d1 + (7 - (d1 + 4).rem_euclid(7)) % 7
        };
        let start = (first_sunday(3) + 7) * 86_400 + 10 * 3600;
        let end = first_sunday(11) * 86_400 + 9 * 3600;
        if (start..end).contains(&utc) { -7 * 3600 } else { -8 * 3600 }
    }

    #[test]
    fn time_body_refuses_a_skipped_local_time_and_takes_the_first_of_a_repeated_one() {
        let now = 1_803_081_600; // 2027-02-20T00:00:00Z, Friday 2027-02-19 in Los Angeles.
        assert_eq!(los_angeles(now), -8 * 3600);
        // Spring forward, Sunday 2027-03-14: 02:00 to 02:59 never happen.
        for t in ["02:00", "02:30", "02:59"] {
            assert_eq!(set_time_body("2027-03-14", Some(t), None, now, &los_angeles), Err("That time is skipped by the clock change".to_string()), "{t}");
        }
        assert_eq!(set_time_body("2027-03-14", Some("01:59"), None, now, &los_angeles).unwrap()["due_at"], "2027-03-14T09:59:00Z");
        assert_eq!(set_time_body("2027-03-14", Some("03:00"), None, now, &los_angeles).unwrap()["due_at"], "2027-03-14T10:00:00Z");
        // Fall back, Sunday 2027-11-07: 01:00 to 01:59 happen twice; the first (daylight time) is the one stored.
        assert_eq!(set_time_body("2027-11-07", Some("01:30"), None, now, &los_angeles).unwrap()["due_at"], "2027-11-07T08:30:00Z");
        assert_eq!(set_time_body("2027-11-07", Some("00:59"), None, now, &los_angeles).unwrap()["due_at"], "2027-11-07T07:59:00Z");
        assert_eq!(set_time_body("2027-11-07", Some("02:00"), None, now, &los_angeles).unwrap()["due_at"], "2027-11-07T10:00:00Z");
        // Plain days either side of the changes.
        assert_eq!(set_time_body("2027-07-01", Some("09:00"), None, now, &los_angeles).unwrap()["due_at"], "2027-07-01T16:00:00Z");
        assert_eq!(set_time_body("2027-12-01", Some("09:00"), None, now, &los_angeles).unwrap()["due_at"], "2027-12-01T17:00:00Z");
        // The quick add with a time goes through the same conversion.
        assert_eq!(add_body_at("Call", "q1", Some("date:2027-03-14"), Some("02:30"), now, &los_angeles), Err("That time is skipped by the clock change".to_string()));
        assert_eq!(add_body_at("Call", "q1", Some("date:2027-11-07"), Some("01:30"), now, &los_angeles).unwrap()["due_at"], "2027-11-07T08:30:00Z");
    }

    #[test]
    fn time_body_keeps_an_overdue_day_the_task_already_has_and_refuses_a_new_past_day() {
        // ADD_NOW is Sunday 2026-03-08 in UTC; the task is due Thursday 2026-03-05 in the board's last read.
        let off = |_: i64| 0;
        let kept = parse_due_date("2026-03-05");
        assert_eq!(set_time_body("2026-03-05", Some("09:00"), kept, ADD_NOW, &off), Ok(json!({"due_at": "2026-03-05T09:00:00Z", "due_is_all_day": 0, "reminder_at": "2026-03-05T09:00:00Z"})));
        assert_eq!(set_time_body("2026-03-05", None, kept, ADD_NOW, &off), Ok(json!({"due_at": "2026-03-05T00:00:00Z", "due_is_all_day": 1, "reminder_at": null})));
        assert_eq!(set_time_body("2026-03-04", Some("09:00"), kept, ADD_NOW, &off), Err("That date has passed".to_string()));
        assert_eq!(set_time_body("2026-03-05", Some("09:00"), None, ADD_NOW, &off), Err("That date has passed".to_string()));
        let board = vec!["t1".to_string()];
        assert!(check_set_time("wall2", "t1", "2026-03-05", Some("09:00"), kept, &board, ADD_NOW, &off).is_ok());
        // The day a board read holds: an all-day due is its date; a timed one is its local date.
        let behind = |_: i64| -8 * 3600;
        assert_eq!(due_day_of("2026-03-05T00:00:00Z", true, &behind), parse_due_date("2026-03-05"));
        assert_eq!(due_day_of("2026-03-06T03:00:00Z", false, &behind), parse_due_date("2026-03-05"));
        assert_eq!(due_day_of("2026-03-05", false, &behind), parse_due_date("2026-03-05"));
        assert_eq!(due_day_of("soon", false, &behind), None);
    }

    #[test]
    fn time_body_is_the_local_moment_or_the_day_all_day() {
        // ADD_NOW is Sunday 2026-03-08 in UTC.
        let off = |_: i64| 0;
        let behind = |_: i64| -8 * 3600;
        assert_eq!(set_time_body("2026-03-13", Some("09:00"), None, ADD_NOW, &off), Ok(json!({"due_at": "2026-03-13T09:00:00Z", "due_is_all_day": 0, "reminder_at": "2026-03-13T09:00:00Z"})));
        assert_eq!(set_time_body("2026-03-13", Some("09:00"), None, ADD_NOW, &behind), Ok(json!({"due_at": "2026-03-13T17:00:00Z", "due_is_all_day": 0, "reminder_at": "2026-03-13T17:00:00Z"})));
        assert_eq!(set_time_body("2026-03-13", Some("18:30"), None, ADD_NOW, &behind).unwrap()["due_at"], "2026-03-14T02:30:00Z");
        // No time: back to all day on that day.
        assert_eq!(set_time_body("2026-03-13", None, None, ADD_NOW, &behind), Ok(json!({"due_at": "2026-03-13T00:00:00Z", "due_is_all_day": 1, "reminder_at": null})));
        for bad in ["9:00", "24:00", "12:60", "", "09:00:00", "0900"] {
            assert_eq!(set_time_body("2026-03-13", Some(bad), None, ADD_NOW, &off), Err("Invalid time".to_string()), "{bad:?}");
        }
        assert_eq!(set_time_body("2026-03-07", Some("09:00"), None, ADD_NOW, &off), Err("That date has passed".to_string()));
        assert_eq!(set_time_body("2026-3-13", Some("09:00"), None, ADD_NOW, &off), Err("Invalid due".to_string()));
        assert_eq!(set_time_body("date:2026-03-13", Some("09:00"), None, ADD_NOW, &off), Err("Invalid due".to_string()));
        let board = vec!["t1".to_string()];
        assert!(check_set_time("main", "t1", "2026-03-13", Some("09:00"), None, &board, ADD_NOW, &off).is_err());
        assert!(check_set_time("wall2", "zz", "2026-03-13", Some("09:00"), None, &board, ADD_NOW, &off).is_err());
        assert!(check_set_time("wall2", "t1", "2026-03-13", Some("09:00"), None, &board, ADD_NOW, &off).is_ok());
    }

    #[test]
    fn due_refuses_bad_dates_past_dates_and_junk() {
        let off = |_: i64| 0;
        for bad in ["", "Today", "next week", "2026-03-20", "date:", "date:2026-3-20", "date:2026-02-30", "date:2027-02-29",
            "date:2026-13-01", "date:2026-00-10", "date:2026-03-00", "date:2026-03-32", "date: 2026-03-20", "date:2026-03-20 ",
            "date:+026-03-20", "date:2026/03/20", "date:2026-03-2x", "date:\u{ff12}\u{ff10}\u{ff12}\u{ff16}-03-20", "clear ", "date:2026-03-20T00:00:00Z"] {
            assert_eq!(set_due_body(bad, ADD_NOW, &off), Err("Invalid due".to_string()), "{bad:?}");
        }
        for past in ["date:2026-03-07", "date:2025-12-31", "date:0001-01-01"] {
            assert_eq!(set_due_body(past, ADD_NOW, &off), Err("That date has passed".to_string()), "{past}");
        }
        // Today plus 731 days passes; one more does not. 2026-03-08 + 731 = 2028-03-08.
        assert!(set_due_body("date:2028-03-08", ADD_NOW, &off).is_ok());
        assert_eq!(set_due_body("date:2028-03-09", ADD_NOW, &off), Err("That date is too far ahead".to_string()));
        assert!(set_due_body("date:2028-02-29", ADD_NOW, &off).is_ok());
    }

    #[test]
    fn due_checks_choice_board_id_and_window() {
        let off = |_: i64| 0;
        let board = vec!["t1".to_string()];
        assert_eq!(check_set_due("wall2", "t1", "tomorrow", &board, ADD_NOW, &off), Ok(json!({"due_at": "2026-03-09T00:00:00Z", "due_is_all_day": 1})));
        assert_eq!(check_set_due("wall2", "t1", "soon", &board, ADD_NOW, &off), Err("Invalid due".to_string()));
        assert_eq!(check_set_due("wall2", "t2", "today", &board, ADD_NOW, &off), Err("Unknown task".to_string()));
        assert_eq!(check_set_due("wall2", "t1", "today", &[], ADD_NOW, &off), Err("Unknown task".to_string()));
        for bad in ["", "a/b", "../x", "a b", "t1?x=1"] {
            assert!(check_set_due("wall2", bad, "today", &[bad.to_string()], ADD_NOW, &off).is_err(), "{bad:?}");
        }
        assert!(check_set_due("main", "t1", "today", &board, ADD_NOW, &off).is_err());
    }

    #[test]
    fn due_patches_the_one_task_and_fails_plainly() {
        let off = |_: i64| 0;
        let body = set_due_body("tomorrow", ADD_NOW, &off).unwrap();
        let (base, rx) = add_server(200, r#"{"id":"t1"}"#);
        assert_eq!(patch_task(&base, "t1", &body), Ok(()));
        let seen = rx.recv_timeout(Duration::from_secs(5)).unwrap();
        assert!(seen.starts_with("PATCH /api/tasks/t1 HTTP/1.1"), "{seen}");
        assert!(!seen.to_ascii_lowercase().contains("origin:"), "{seen}");
        assert!(seen.ends_with(r#"{"due_at":"2026-03-09T00:00:00Z","due_is_all_day":1}"#), "{seen}");
        let clear = set_due_body("clear", ADD_NOW, &off).unwrap();
        let (base, rx) = add_server(200, "");
        assert_eq!(patch_task(&base, "t1", &clear), Ok(()));
        assert!(rx.recv_timeout(Duration::from_secs(5)).unwrap().ends_with(r#"{"due_at":null,"due_is_all_day":0,"reminder_at":null}"#));
        for code in [201u16, 204, 400, 404, 500, 302, 307] {
            assert_eq!(patch_task(&add_server(code, "").0, "t1", &body), Err(format!("The service answered {code}")), "{code}");
        }
        let gone = {
            let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            format!("http://{}", l.local_addr().unwrap())
        };
        assert_eq!(patch_task(&gone, "t1", &body), Err("Could not reach the service".to_string()));
    }

    #[test]
    fn estimate_body_is_only_the_typed_choices() {
        for (choice, want) in [("15", json!("15")), ("30", json!("30")), ("45", json!("45")), ("60plus", json!("60plus")), ("clear", Value::Null)] {
            assert_eq!(set_estimate_body(choice), Ok(json!({"estimate": want})), "{choice}");
        }
        assert_eq!(set_estimate_body("45").unwrap().to_string(), r#"{"estimate":"45"}"#);
        assert_eq!(set_estimate_body("clear").unwrap().to_string(), r#"{"estimate":null}"#);
        for bad in ["20", "60", "", "junk", "15 ", "\u{0661}\u{0665}", "\u{ff11}\u{ff15}", "60PLUS", "null", "Clear"] {
            assert_eq!(set_estimate_body(bad), Err("Invalid estimate".to_string()), "{bad:?}");
        }
    }

    #[test]
    fn estimate_checks_choice_board_id_and_window() {
        let board = vec!["t1".to_string()];
        assert_eq!(check_set_estimate("wall2", "t1", "30", &board), Ok(json!({"estimate": "30"})));
        assert_eq!(check_set_estimate("wall2", "t1", "20", &board), Err("Invalid estimate".to_string()));
        assert_eq!(check_set_estimate("wall2", "t2", "30", &board), Err("Unknown task".to_string()));
        assert_eq!(check_set_estimate("wall2", "t1", "30", &[]), Err("Unknown task".to_string()));
        for bad in ["", "a/b", "../x", "a b", "t1?x=1"] {
            assert!(check_set_estimate("wall2", bad, "30", &[bad.to_string()]).is_err(), "{bad:?}");
        }
        assert!(check_set_estimate("main", "t1", "30", &board).is_err());
    }

    #[test]
    fn estimate_patches_the_one_task_and_fails_plainly() {
        let body = set_estimate_body("60plus").unwrap();
        let (base, rx) = add_server(200, r#"{"id":"t1"}"#);
        assert_eq!(patch_task(&base, "t1", &body), Ok(()));
        let seen = rx.recv_timeout(Duration::from_secs(5)).unwrap();
        assert!(seen.starts_with("PATCH /api/tasks/t1 HTTP/1.1"), "{seen}");
        assert!(!seen.to_ascii_lowercase().contains("origin:"), "{seen}");
        assert!(seen.ends_with(r#"{"estimate":"60plus"}"#), "{seen}");
        let clear = set_estimate_body("clear").unwrap();
        let (base, rx) = add_server(200, "");
        assert_eq!(patch_task(&base, "t1", &clear), Ok(()));
        assert!(rx.recv_timeout(Duration::from_secs(5)).unwrap().ends_with(r#"{"estimate":null}"#));
        for code in [201u16, 204, 400, 404, 500, 302, 307] {
            assert_eq!(patch_task(&add_server(code, "").0, "t1", &body), Err(format!("The service answered {code}")), "{code}");
        }
        let gone = {
            let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            format!("http://{}", l.local_addr().unwrap())
        };
        assert_eq!(patch_task(&gone, "t1", &body), Err("Could not reach the service".to_string()));
    }

    #[test]
    fn board_lists_subtasks_in_sort_order_and_drops_unusable_ones() {
        let body = json!({"tasks": [{"id": "a", "title": "A", "kind": "task", "status": "open",
            "subtasks": [{"id": 3, "title": "Third", "done": 0, "sort_order": 2}, {"id": "s1", "title": "First", "done": 1, "sort_order": 0},
                {"id": "s2", "title": "Second", "done": true, "sort_order": 1}, {"id": "bad/id", "title": "x"}, {"title": "no id"}, {"id": "s4", "done": "yes"}]}]});
        let a = &board_tasks(&body).unwrap()[0];
        let list = a.extra.subtasks.clone().unwrap();
        let ids: Vec<&str> = list.iter().map(|s| s.id.as_str()).collect();
        assert_eq!(ids, ["s1", "s2", "3", "s4"]);
        assert_eq!(list.iter().map(|s| s.done).collect::<Vec<_>>(), [true, true, false, false]);
        // The closed row's counts still come from the whole array.
        assert_eq!((a.extra.subtasks_total, a.extra.subtasks_done), (Some(6), Some(2)));
        let none = board_tasks(&json!({"tasks": [{"id": "b", "title": "B", "kind": "task", "status": "open", "subtasks": []}]})).unwrap();
        assert!(none[0].extra.subtasks.is_none());
    }

    #[test]
    fn subtask_tick_checks_window_task_and_owner() {
        let board = vec!["t1".to_string(), "t2".to_string()];
        let mut subs = std::collections::HashMap::new();
        subs.insert("t1".to_string(), vec!["s1".to_string()]);
        subs.insert("t2".to_string(), vec!["s2".to_string()]);
        assert_eq!(check_subtask_done("wall2", "t1", "s1", true, &board, &subs), Ok(json!({"done": 1})));
        assert_eq!(check_subtask_done("wall2", "t1", "s1", false, &board, &subs).unwrap().to_string(), r#"{"done":0}"#);
        // A subtask of another task, a made up one, a bad shape and a task the board never showed are all refused.
        assert_eq!(check_subtask_done("wall2", "t1", "s2", true, &board, &subs), Err("Unknown subtask".to_string()));
        for bad in ["", "s9", "../s1", "s1?x=1", "s 1"] {
            assert_eq!(check_subtask_done("wall2", "t1", bad, true, &board, &subs), Err("Unknown subtask".to_string()), "{bad:?}");
        }
        assert_eq!(check_subtask_done("wall2", "t3", "s1", true, &board, &subs), Err("Unknown task".to_string()));
        assert_eq!(check_subtask_done("wall2", "t1", "s1", true, &[], &subs), Err("Unknown task".to_string()));
        assert!(check_subtask_done("main", "t1", "s1", true, &board, &subs).is_err());
    }

    #[test]
    fn subtask_tick_patches_the_one_subtask_and_returns_the_stored_value() {
        let body = json!({"done": 1});
        let (base, rx) = add_server(200, r#"{"id":"s1","done":1}"#);
        assert_eq!(patch_subtask(&base, "s1", true, &body), Ok(true));
        let seen = rx.recv_timeout(Duration::from_secs(5)).unwrap();
        assert!(seen.starts_with("PATCH /api/subtasks/s1 HTTP/1.1"), "{seen}");
        assert!(!seen.to_ascii_lowercase().contains("origin:"), "{seen}");
        assert!(seen.ends_with(r#"{"done":1}"#), "{seen}");
        // The stored value wins over the asked one, wherever the answer carries it; an answer without one leaves the ask.
        assert_eq!(patch_subtask(&add_server(200, r#"{"subtask":{"done":false}}"#).0, "s1", true, &body), Ok(false));
        assert_eq!(patch_subtask(&add_server(200, r#"{"done":0}"#).0, "s1", true, &body), Ok(false));
        assert_eq!(patch_subtask(&add_server(200, "").0, "s1", true, &body), Ok(true));
        for code in [201u16, 204, 400, 404, 500, 302, 307] {
            assert_eq!(patch_subtask(&add_server(code, "").0, "s1", true, &body), Err(format!("The service answered {code}")), "{code}");
        }
        let gone = {
            let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            format!("http://{}", l.local_addr().unwrap())
        };
        assert_eq!(patch_subtask(&gone, "s1", true, &body), Err("Could not reach the service".to_string()));
    }

    #[test]
    fn subtask_log_words_are_fixed() {
        assert_eq!(subtask_reason_word("Unknown subtask"), "unknown");
        assert_eq!(subtask_reason_word("The service answered 500"), "refused");
        assert_eq!(subtask_reason_word("Could not reach the service"), "unreachable");
        assert_eq!(subtask_reason_word("anything with a Title in it"), "failed");
    }

    #[test]
    fn tags_body_sends_stored_keys_dedupes_and_limits() {
        let v = |l: &[&str]| l.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        let none = TagHold::default();
        assert_eq!(set_tags_body(&v(&["home", "Home", "work"]), &none).unwrap().to_string(), r#"{"tags":["home","work"]}"#);
        // A stored key goes out exactly: never trimmed, case-folded or title-cased.
        assert_eq!(set_tags_body(&v(&["Stra\u{df}e", " Pad "]), &none).unwrap().to_string(), "{\"tags\":[\"Stra\u{df}e\",\" Pad \"]}");
        assert_eq!(set_tags_body(&[], &none).unwrap().to_string(), r#"{"tags":[]}"#);
        let eight: Vec<String> = (0..8).map(|i| format!("t{i}")).collect();
        let hold8 = TagHold { hidden: vec![], total: 8 };
        assert!(set_tags_body(&eight, &hold8).is_ok());
        let nine: Vec<String> = (0..9).map(|i| format!("t{i}")).collect();
        assert!(set_tags_body(&nine, &hold8).unwrap_err().starts_with("A task holds 8 tags at most"));
        let mut dup = eight.clone();
        dup.push("T0".to_string());
        assert!(set_tags_body(&dup, &hold8).is_ok());
        for bad in ["", "   ", "a\nb", "a\u{0}b", "a\u{202e}b", &"x".repeat(41)] {
            assert_eq!(set_tags_body(&v(&[bad]), &none), Err("Invalid tag".to_string()), "{bad:?}");
        }
        assert!(set_tags_body(&v(&[&"x".repeat(40)]), &none).is_ok());
    }

    #[test]
    fn shown_tags_carry_the_stored_key_beside_the_label() {
        let tags = shape_tags_n(Some(&json!(["Stra\u{df}e", "\u{df}"])), None, 8);
        assert_eq!(tags[1].label, "SS");
        assert_eq!(tags[1].stored, "\u{df}");
        assert_eq!(serde_json::to_value(&tags[1]).unwrap()["key"], "\u{df}");
        let opts = parse_tag_options(&json!({"tags": [{"name": "\u{df}"}]}));
        assert_eq!(opts[0].stored, "\u{df}");
    }

    #[test]
    fn tags_write_keeps_the_tags_the_wall_does_not_show() {
        let row = json!({"id": "t1", "kind": "task", "status": "open", "tags": ["home", "x".repeat(41), "bad\u{202e}", "", 7, "work"]});
        let holds = board_tag_holds(&json!({"tasks": [row.clone()]}));
        let hold = holds.get("t1").unwrap().clone();
        assert_eq!(hold.total, 6);
        assert_eq!(hold.hidden.len(), 4);
        // Ticking one tag off still sends every hidden entry back, unchanged and after the shown tags.
        let body = set_tags_body(&["work".to_string()], &hold).unwrap();
        assert_eq!(body["tags"], json!(["work", "x".repeat(41), "bad\u{202e}", "", 7]));
        // Clearing the shown tags keeps them too.
        assert_eq!(set_tags_body(&[], &hold).unwrap()["tags"].as_array().unwrap().len(), 4);
        // The shown list of the same row does not include them.
        let shown = board_tasks(&json!({"tasks": [row]})).unwrap();
        assert_eq!(shown[0].tags.iter().map(|t| t.stored.as_str()).collect::<Vec<_>>(), ["home", "work"]);
    }

    #[test]
    fn tags_over_the_cap_can_remove_but_not_add() {
        let ten: Vec<String> = (0..10).map(|i| format!("t{i}")).collect();
        let hold = TagHold { hidden: vec![], total: 10 };
        assert!(set_tags_body(&ten[..9], &hold).is_ok());
        assert!(set_tags_body(&ten, &hold).is_ok());
        let mut eleven = ten.clone();
        eleven.push("more".to_string());
        assert!(set_tags_body(&eleven, &hold).is_err());
        // Hidden entries count toward the cap.
        let h = TagHold { hidden: vec![json!("x".repeat(41))], total: 8 };
        let seven: Vec<String> = (0..7).map(|i| format!("t{i}")).collect();
        assert!(set_tags_body(&seven, &h).is_ok());
        let eight: Vec<String> = (0..8).map(|i| format!("t{i}")).collect();
        assert!(set_tags_body(&eight, &h).is_err());
    }

    #[test]
    fn tags_checks_tags_board_id_and_window() {
        let board = vec!["t1".to_string()];
        let one = vec!["home".to_string()];
        let h = TagHold::default();
        assert_eq!(check_set_tags("wall2", "t1", &one, &board, &h), Ok(json!({"tags": ["home"]})));
        assert_eq!(check_set_tags("wall2", "t1", &["".to_string()], &board, &h), Err("Invalid tag".to_string()));
        assert_eq!(check_set_tags("wall2", "t2", &one, &board, &h), Err("Unknown task".to_string()));
        assert!(check_set_tags("main", "t1", &one, &board, &h).is_err());
    }

    /// A server that answers each connection in turn from `routes` (status, body), sending back every request it saw.
    fn route_server(routes: Vec<(u16, &'static str)>) -> (String, std::sync::mpsc::Receiver<String>) {
        use std::io::{Read as _, Write as _};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            for (code, body) in routes {
                let Ok((mut s, _)) = listener.accept() else { return };
                let _ = s.set_read_timeout(Some(Duration::from_secs(5)));
                let mut seen = Vec::new();
                let mut buf = [0u8; 4096];
                let head_end = loop {
                    if let Some(i) = seen.windows(4).position(|w| w == b"\r\n\r\n") {
                        break i + 4;
                    }
                    match s.read(&mut buf) {
                        Ok(0) | Err(_) => break seen.len(),
                        Ok(n) => seen.extend_from_slice(&buf[..n]),
                    }
                };
                let head = String::from_utf8_lossy(&seen[..head_end]).to_lowercase();
                let want = head.lines().find_map(|l| l.strip_prefix("content-length:").and_then(|v| v.trim().parse::<usize>().ok())).unwrap_or(0);
                while seen.len() < head_end + want {
                    match s.read(&mut buf) {
                        Ok(0) | Err(_) => break,
                        Ok(n) => seen.extend_from_slice(&buf[..n]),
                    }
                }
                let _ = tx.send(String::from_utf8_lossy(&seen).to_string());
                let _ = s.write_all(format!("HTTP/1.1 {code} X\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).as_bytes());
            }
        });
        (base, rx)
    }

    #[test]
    fn tags_write_returns_what_the_store_kept() {
        let body = set_tags_body(&["biz dev".to_string(), "home".to_string()], &TagHold::default()).unwrap();
        // The PATCH answer carries the stored tags (an alias was rewritten), then the tag list gives icons.
        let (base, rx) = route_server(vec![
            (200, r#"{"id":"t1","tags":["business development","home"]}"#),
            (200, r##"{"tags":[{"name":"home","icon":"home","color":"teal"},{"name":"business development","color":"nope"}]}"##),
        ]);
        let (kept, _) = patch_tags(&base, "t1", &body).unwrap();
        let seen = rx.recv_timeout(Duration::from_secs(5)).unwrap();
        assert!(seen.starts_with("PATCH /api/tasks/t1 HTTP/1.1"), "{seen}");
        assert!(!seen.to_ascii_lowercase().contains("origin:"), "{seen}");
        assert!(seen.ends_with(r#"{"tags":["biz dev","home"]}"#), "{seen}");
        assert_eq!(kept.iter().map(|t| t.label.as_str()).collect::<Vec<_>>(), ["Business Development", "Home"]);
        assert_eq!(kept[1].icon.as_deref(), Some("home"));
        assert_eq!(kept[1].color.as_deref(), Some("teal"));
        assert_eq!(kept[0].color, None);
    }

    #[test]
    fn tags_write_reads_the_task_when_the_answer_has_no_tags() {
        let body = set_tags_body(&["home".to_string()], &TagHold::default()).unwrap();
        let (base, rx) = route_server(vec![(200, r#"{"ok":true}"#), (200, r#"{"task":{"id":"t1","tags":["home"]}}"#), (500, "")]);
        let (kept, _) = patch_tags(&base, "t1", &body).unwrap();
        assert_eq!(kept.len(), 1);
        let _patch = rx.recv_timeout(Duration::from_secs(5)).unwrap();
        let get = rx.recv_timeout(Duration::from_secs(5)).unwrap();
        assert!(get.starts_with("GET /api/tasks/t1 HTTP/1.1"), "{get}");
        // Nothing to say what was kept: a plain error.
        let (base, _rx) = route_server(vec![(200, "{}"), (200, "{}")]);
        assert_eq!(patch_tags(&base, "t1", &body), Err("The service did not say which tags it kept".to_string()));
    }

    #[test]
    fn tags_write_counts_any_2xx_as_written() {
        let body = set_tags_body(&["home".to_string()], &TagHold::default()).unwrap();
        let (base, _rx) = route_server(vec![(201, r#"{"tags":["home"]}"#), (200, r#"{"tags":[]}"#)]);
        assert_eq!(patch_tags(&base, "t1", &body).unwrap().0.len(), 1);
        // 204 says nothing: the task is read back as it is now.
        let (base, rx) = route_server(vec![(204, ""), (200, r#"{"task":{"id":"t1","tags":["home"]}}"#), (200, r#"{"tags":[]}"#)]);
        assert_eq!(patch_tags(&base, "t1", &body).unwrap().0.len(), 1);
        let _patch = rx.recv_timeout(Duration::from_secs(5)).unwrap();
        let get = rx.recv_timeout(Duration::from_secs(5)).unwrap();
        assert!(get.starts_with("GET /api/tasks/t1 HTTP/1.1"), "{get}");
    }

    #[test]
    fn tags_write_fails_plainly() {
        let body = set_tags_body(&["home".to_string()], &TagHold::default()).unwrap();
        for code in [400u16, 404, 500, 302, 307] {
            assert_eq!(patch_tags(&add_server(code, "").0, "t1", &body), Err(format!("The service answered {code}")), "{code}");
        }
        let gone = {
            let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            format!("http://{}", l.local_addr().unwrap())
        };
        assert_eq!(patch_tags(&gone, "t1", &body), Err("Could not reach the service".to_string()));
    }

    #[test]
    fn tag_options_keep_server_order_icons_and_drop_repeats() {
        let body = json!({"tags": [
            {"name": "home", "icon": "home", "color": "teal"},
            {"name": "work", "color": "blue"},
            {"name": "Home", "icon": "home", "color": "teal"},
            {"name": "bad\u{202e}"},
            {"icon": "x"},
            "junk"
        ]});
        let list = parse_tag_options(&body);
        assert_eq!(list.iter().map(|t| t.label.as_str()).collect::<Vec<_>>(), ["Home", "Work"]);
        assert_eq!(list[0].icon.as_deref(), Some("home"));
        assert_eq!(list[1].color.as_deref(), Some("blue"));
        assert!(parse_tag_options(&json!({})).is_empty());
    }

    #[test]
    fn bucket_names_keep_the_apps_order_and_clean_each_name() {
        let body = json!({"buckets": [
            {"id": "1", "name": "  Inbox "},
            {"id": "2", "name": ""},
            {"id": "3", "name": "inbox"},
            {"id": "4", "name": "Bad\u{200b}name"},
            {"id": "5"},
            {"id": "6", "name": "House, garden"},
            {"id": "7", "name": "x".repeat(61)},
        ]});
        assert_eq!(bucket_names(&body), vec!["Inbox".to_string(), "House, garden".to_string()]);
        assert!(bucket_names(&json!({})).is_empty());
        assert!(bucket_names(&json!({"buckets": "no"})).is_empty());
    }

    #[test]
    fn bucket_names_stop_at_the_cap() {
        let rows: Vec<Value> = (0..40).map(|i| json!({"name": format!("List {i}")})).collect();
        let names = bucket_names(&json!({ "buckets": rows }));
        assert_eq!(names.len(), MAX_LISTS);
        assert_eq!(names[0], "List 0");
    }

    #[test]
    fn camera_command_opens_one_fixed_uri_and_takes_no_arguments() {
        assert_eq!(CAMERA_URI, "microsoft.windows.camera:");
        let src = include_str!("wall2_feeds.rs").replace("\r\n", "\n");
        let start = src.find("pub fn wall2_open_camera(").expect("command");
        let body = &src[start..start + src[start..].find("\n}\n").expect("end")];
        // No argument besides the window and the app handle, and the opener gets the constant only.
        assert!(body.lines().next().unwrap().ends_with("(window: tauri::WebviewWindow, app: tauri::AppHandle) -> Result<(), String> {"));
        assert!(body.contains("open_url(CAMERA_URI, None::<&str>)"));
        assert_eq!(body.matches("open_url(").count(), 1);
    }

    #[test]
    fn base_url_accepts_scheme_host_port() {
        assert_eq!(validate_base_url("https://example.invalid:8443", true).unwrap(), "https://example.invalid:8443");
        assert_eq!(validate_base_url(" http://192.0.2.10:8080 ", false).unwrap(), "http://192.0.2.10:8080");
        assert!(validate_base_url("https://example.invalid", true).is_ok());
        assert!(validate_base_url("http://[2001:db8::1]:8080", false).is_ok());
    }

    #[test]
    fn base_url_rejects_path_query_fragment_userinfo_scheme() {
        assert!(validate_base_url("https://example.invalid/api", true).is_err());
        assert!(validate_base_url("https://example.invalid/", true).is_err());
        assert!(validate_base_url("https://example.invalid?x=1", true).is_err());
        assert!(validate_base_url("https://example.invalid#top", true).is_err());
        assert!(validate_base_url("https://user:pw@example.invalid", true).is_err());
        assert!(validate_base_url("http://example.invalid:8443", true).is_err());
        assert!(validate_base_url("ftp://example.invalid", false).is_err());
        assert!(validate_base_url("example.invalid", false).is_err());
        assert!(validate_base_url("https://", true).is_err());
        assert!(validate_base_url("https://example.invalid:99999", true).is_err());
        assert!(validate_base_url("https://example.invalid:", true).is_err());
    }

    #[test]
    fn config_missing_file_or_key_is_not_configured() {
        assert_eq!(base_from_config(None, "tasksBaseUrl", true), Err(NOT_CONFIGURED.to_string()));
        assert_eq!(base_from_config(Some("{}"), "tasksBaseUrl", true), Err(NOT_CONFIGURED.to_string()));
        let both = r#"{"tasksBaseUrl":"https://example.invalid:8443","homeBaseUrl":"http://192.0.2.10:8080"}"#;
        assert!(base_from_config(Some(both), "tasksBaseUrl", true).is_ok());
        assert!(base_from_config(Some(both), "homeBaseUrl", false).is_ok());
        assert!(base_from_config(Some("not json"), "tasksBaseUrl", true).is_err());
    }

    /// A zone that is UTC-5 until 2026-03-08 07:00 UTC, then UTC-4 (a spring-forward night).
    fn us_east(utc: i64) -> i64 {
        // 2026-03-08T07:00:00Z
        if utc < 1_772_953_200 { -5 * 3600 } else { -4 * 3600 }
    }

    fn shown_task(id: &str) -> TaskItem {
        TaskItem { id: id.to_string(), title: "A".to_string(), due_at: None, due_is_all_day: false, quadrant: None, est: None, tags: Vec::new(), extra: BoardExtra::default() }
    }

    #[test]
    fn open_task_accepts_only_ids_from_a_good_read() {
        let mut reads = ShownReads::new();
        assert!(!shown_in(&reads, "open-test-1"));
        remember_in(&mut reads, "work", &[shown_task("open-test-1"), shown_task("open-test-2")]);
        remember_in(&mut reads, "home", &[shown_task("open-test-3")]);
        assert!(shown_in(&reads, "open-test-1"));
        assert!(shown_in(&reads, "open-test-3"), "a second kind of read does not replace the first");
        // The next good read of the same kind replaces its ids.
        remember_in(&mut reads, "work", &[shown_task("open-test-2")]);
        assert!(!shown_in(&reads, "open-test-1"));
        assert!(shown_in(&reads, "open-test-2"));
        assert!(!shown_in(&reads, "open-test-9"));
        assert!(!valid_task_id("../x"));
        assert_eq!(task_link("https://example.invalid:8443", "open-test-2"), "https://example.invalid:8443/");
        assert_eq!(task_link("https://example.invalid:8443", "01HZX3K9M2N4P5Q6R7S8T9V0WX"), "https://example.invalid:8443/#/?task=01HZX3K9M2N4P5Q6R7S8T9V0WX");
        for bad in ["01HZX3K9M2N4P5Q6R7S8T9V0W", "01hzx3k9m2n4p5q6r7s8t9v0wx", "01HZX3K9M2N4P5Q6R7S8T9V0WI", "01HZX3K9M2N4P5Q6R7S8T9V0W&"] {
            assert_eq!(task_link("https://example.invalid:8443", bad), "https://example.invalid:8443/", "{bad}");
        }
        assert_ne!(read_key(&Some("home".into()), &None, &None, false), read_key(&None, &Some("home".into()), &None, false));
        assert_ne!(read_key(&None, &Some("home".into()), &None, false), read_key(&None, &Some("home".into()), &None, true));
    }

    #[test]
    fn open_task_checks_the_window_first() {
        let mut reads = ShownReads::new();
        remember_in(&mut reads, "work", &[shown_task("win-test-1")]);
        assert_eq!(check_open_task("wall2", "win-test-1", &reads), Ok(()));
        assert_eq!(check_open_task("main", "win-test-1", &reads), Err("forbidden".to_string()));
        assert_eq!(check_open_task("main", "../x", &reads), Err("forbidden".to_string()));
        assert_eq!(check_open_task("wall2", "win-test-9", &reads), Err("Unknown task".to_string()));
        assert_eq!(check_open_task("wall2", "../x", &reads), Err("Unknown task".to_string()));
    }

    #[test]
    fn shown_task_reads_are_bounded() {
        let mut reads = ShownReads::new();
        // Many kinds of read: only the newest MAX_SHOWN_READS are kept, the oldest go first.
        for i in 0..(MAX_SHOWN_READS + 20) {
            remember_in(&mut reads, &format!("kind-{i}"), &[shown_task(&format!("bound-{i}"))]);
        }
        assert_eq!(reads.len(), MAX_SHOWN_READS);
        assert!(!shown_in(&reads, "bound-0"));
        assert!(shown_in(&reads, &format!("bound-{}", MAX_SHOWN_READS + 19)));
        // A read never keeps more than the three ids it shows.
        let many: Vec<TaskItem> = (0..10).map(|i| shown_task(&format!("many-{i}"))).collect();
        remember_in(&mut reads, "many", &many);
        assert!(shown_in(&reads, "many-2"));
        assert!(!shown_in(&reads, "many-3"));
    }

    #[test]
    fn est_mapping() {
        assert_eq!(read_est(Some(&json!("15"))).as_deref(), Some("15"));
        assert_eq!(read_est(Some(&json!(45))).as_deref(), Some("45"));
        assert_eq!(read_est(Some(&json!("60plus"))).as_deref(), Some("60plus"));
        assert_eq!(read_est(Some(&json!(90))).as_deref(), Some("60plus"));
        assert_eq!(read_est(Some(&json!(20))), None);
        assert_eq!(read_est(Some(&json!("soon"))), None);
        assert_eq!(read_est(Some(&json!(null))), None);
        assert_eq!(read_est(None), None);
        let body = json!({"tasks": [{"id": "1", "title": "A", "kind": "task", "status": "open", "estimate": "30"}]});
        assert_eq!(pick_tasks(&body)[0].est.as_deref(), Some("30"));
    }

    #[test]
    fn tag_and_list_validation() {
        for ok in ["home", "Home", "a", "errand & chores", "tax/business", "a_b-c", "a234567890123456789012345678901234567890"] {
            assert!(valid_tag(ok), "{ok}");
        }
        for bad in ["", " home", "&home", "a?b", "a.b", "a\nb", "a%20b", "é", "a2345678901234567890123456789012345678901"] {
            assert!(!valid_tag(bad), "{bad}");
        }
        for ok in ["Tasks (To-Do)", "Tax / Business", "DevOps (other board, parked)", "012345678901234567890123456789012345678901234567890123456789"] {
            assert!(valid_list_name(ok), "{ok}");
        }
        for bad in ["", "0123456789012345678901234567890123456789012345678901234567890", "a\nb", "a\u{7}b"] {
            assert!(!valid_list_name(bad), "{bad:?}");
        }
    }

    #[test]
    fn filters_are_trimmed_before_they_are_checked() {
        let s = |v: &str| Some(v.to_string());
        assert_eq!(
            check_filters(s("  home "), None, s(" Tax / Business  ")),
            Ok((s("home"), None, s("Tax / Business")))
        );
        assert!(check_filters(s("   "), None, None).is_err());
        assert!(check_filters(None, s(""), None).is_err());
        assert!(check_filters(None, None, s("    ")).is_err());
        assert!(check_filters(s("a?b"), None, None).is_err());
        assert_eq!(check_filters(None, None, None), Ok((None, None, None)));
    }

    #[test]
    fn bucket_lookup_ignores_case_and_outer_spaces() {
        let body = json!({"buckets": [
            {"id": "B1", "name": "Tasks (To-Do)", "hidden": false},
            {"id": "B2", "name": "Tax / Business", "hidden": false},
            {"id": "B3", "name": "DevOps (other board, parked)", "hidden": true}
        ]});
        assert_eq!(find_bucket(&body, "  tax / business ").as_deref(), Some("B2"));
        assert_eq!(find_bucket(&body, "TASKS (to-do)").as_deref(), Some("B1"));
        assert_eq!(find_bucket(&body, "devops (other board, parked)").as_deref(), Some("B3"));
        assert_eq!(find_bucket(&body, "Garage"), None);
        assert_eq!(find_bucket(&json!({"nope": 1}), "Tasks"), None);
    }

    #[test]
    fn local_midnight_follows_the_clock_change() {
        // 2026-03-08T18:00:00Z is 14:00 local (UTC-4); local midnight was 05:00Z (UTC-5).
        assert_eq!(local_midnight(1_772_992_800, &us_east), 1_772_946_000);
        // The next midnight is 04:00Z the next day, 23 hours after the first.
        assert_eq!(local_midnight(1_772_946_000 + 36 * 3600, &us_east), 1_772_946_000 + 23 * 3600);
        assert_eq!(local_midnight(1_000_000, &|_| 0), 950_400);
    }

    fn summary_body() -> Value {
        json!({"tasks": [
            {"id": "1", "title": "One", "kind": "task", "status": "open", "tags": ["home", "errand"], "bucket_id": "B1", "estimate": "15", "due_at": "2026-03-09T16:00:00Z"},
            {"id": "2", "title": "Two", "kind": "task", "status": "open", "tags": ["work"], "bucket_id": "B2", "estimate": "60plus", "due_at": "2026-03-09", "due_is_all_day": true},
            {"id": "3", "title": "Three", "kind": "task", "status": "open", "tags": ["Home"], "bucket_id": "B2", "estimate": "30", "due_at": "2026-03-09T03:00:00Z"},
            {"id": "4", "title": "Four", "kind": "task", "status": "open", "tags": ["home"], "bucket_id": "B1", "estimate": "45", "due_at": "2026-03-10T03:30:00Z"},
            {"id": "5", "title": "Five", "kind": "task", "status": "open", "tags": [], "bucket_id": "B1", "estimate": null},
            {"id": "6", "title": "Six", "kind": "task", "status": "done", "tags": ["home"], "bucket_id": "B1", "due_at": "2026-03-09T16:00:00Z"},
            {"id": "7", "title": "Seven", "kind": "note", "status": "open", "tags": ["home"], "bucket_id": "B1"}
        ]})
    }

    const NOW: i64 = 1_772_992_800;

    fn ids(s: &TasksSummary) -> Vec<&str> {
        s.next.iter().map(|t| t.id.as_str()).collect()
    }

    #[test]
    fn summary_counts_remaining_and_tomorrow() {
        // Now is 2026-03-08 14:00 local. Tomorrow is 2026-03-09 local: 04:00Z to 04:00Z next day.
        let got = summarize(&summary_body(), Filters::default(), NOW, &us_east);
        assert_eq!(ids(&got), ["1", "2", "3"]);
        assert_eq!(got.remaining, 2);
        // Task 1 (16:00Z), task 2 (all-day 03-09), task 4 (2026-03-10T03:30Z = 23:30 local on 03-09).
        // Task 3 (03:00Z on 03-09 = 23:00 local on 03-08) is today, so it does not count.
        assert_eq!(got.due_tomorrow, DueTomorrow { count: 3, est_minutes: 15 + 60 + 45 });
    }

    #[test]
    fn summary_limit_asks_for_more_rows_and_remembers_them() {
        assert_eq!(task_limit(None, false), 3);
        assert_eq!(task_limit(Some(0), false), 1);
        assert_eq!(task_limit(Some(5), false), 5);
        assert_eq!(task_limit(Some(500), false), MAX_TASK_LIMIT);
        let got = summarize_n(&summary_body(), Filters::default(), NOW, &us_east, 20);
        assert_eq!(ids(&got), ["1", "2", "3", "4", "5"]);
        assert_eq!(got.remaining, 0);
        let two = summarize_n(&summary_body(), Filters::default(), NOW, &us_east, 2);
        assert_eq!((ids(&two), two.remaining), (vec!["1", "2"], 3));
        let mut reads = ShownReads::new();
        let many: Vec<TaskItem> = (0..30).map(|i| shown_task(&format!("lim-{i}"))).collect();
        remember_in_n(&mut reads, "home", &many, 20, 0);
        assert!(shown_in(&reads, "lim-19"));
        assert!(!shown_in(&reads, "lim-20"));
    }

    #[test]
    fn summary_filters_by_tag() {
        let got = summarize(&summary_body(), Filters { tag: Some("HOME"), ..Filters::default() }, NOW, &us_east);
        assert_eq!(ids(&got), ["1", "3", "4"]);
        assert_eq!(got.remaining, 0);
        assert_eq!(got.due_tomorrow, DueTomorrow { count: 2, est_minutes: 15 + 45 });
    }

    fn tag_names(t: &TaskItem) -> Vec<&str> {
        t.tags.iter().map(|g| g.label.as_str()).collect()
    }

    #[test]
    fn row_tags_are_shaped_for_display() {
        let long = "y".repeat(40);
        let body = json!({"tasks": [
            {"id": "1", "title": "A", "kind": "task", "status": "open", "tags": ["home", "errands", "  Garden  ", "phone call", "repairs"]},
            {"id": "2", "title": "B", "kind": "task", "status": "open", "tags": ["Errands", "errands", "ERRANDS", "", "   "]},
            {"id": "3", "title": "C", "kind": "task", "status": "open", "tags": ["fine", "bad\ttab", "bell\u{7}", "x".repeat(41), long]},
            {"id": "4", "title": "D", "kind": "task", "status": "open", "tags": ["<b onload=x>Hi</b>", 5, null, {"a": 1}]},
            {"id": "5", "title": "E", "kind": "task", "status": "open"},
            {"id": "6", "title": "F", "kind": "task", "status": "open", "tags": "home"}
        ]});
        let rows = open_tasks(&body, Filters::default());
        // Without a filter the `home` tag is kept like any other, and the cap is three.
        assert_eq!(tag_names(&rows[0]), ["Home", "Errands", "Garden"]);
        // With the filtered tag dropped (case and outer spaces ignored) the next ones fill the three.
        let tags = shape_tags(body["tasks"][0].get("tags"), Some(" HOME "));
        assert_eq!(tags.iter().map(|t| t.label.as_str()).collect::<Vec<_>>(), ["Errands", "Garden", "Phone Call"]);
        // Duplicates after lower-casing and empty tags go; the first spelling wins.
        assert_eq!(tag_names(&rows[1]), ["Errands"]);
        // A control character or more than 40 characters drops that tag only; exactly 40 stays.
        let forty = format!("Y{}", "y".repeat(39));
        assert_eq!(tag_names(&rows[2]), ["Fine", forty.as_str()]);
        // Hostile text is kept as plain text, untouched when it has a capital letter; non-strings are ignored.
        assert_eq!(tag_names(&rows[3]), ["<b onload=x>Hi</b>"]);
        assert!(rows[4].tags.is_empty() && rows[5].tags.is_empty());
    }

    #[test]
    fn tag_labels_follow_the_rule() {
        let table = [
            ("errands", "Errands"),
            ("phone call", "Phone Call"),
            ("Phone call", "Phone call"),
            ("iPhone", "iPhone"),
            ("AE", "AE"),
            ("ae", "AE"),
            ("hc", "HC"),
            ("tv", "TV"),
            ("dbx", "DBX"),
            ("msft", "MSFT"),
            ("power bi", "Power BI"),
            ("qa gate", "QA Gate"),
            ("eos", "Eos"),
            // Common two letter words keep ordinary title case; other two letter words are acronyms.
            ("to do", "To Do"),
            ("my to do", "My To Do"),
            ("to-do/later", "To-Do/Later"),
            ("go live", "Go Live"),
            ("up next", "Up Next"),
            ("ok", "Ok"),
            ("us", "Us"),
            ("is it", "Is It"),
            ("r&d", "R&D"),
            ("q&a", "Q&A"),
            ("xy", "XY"),
            ("ux", "UX"),
            ("gym", "Gym"),
            ("rhythm", "Rhythm"),
            ("x", "X"),
            ("a", "A"),
            ("plant-2", "Plant-2"),
            ("home/garden", "Home/Garden"),
            ("front-door repairs", "Front-Door Repairs"),
            ("\u{e9}cole", "\u{c9}cole"),
        ];
        for (raw, want) in table {
            assert_eq!(tag_label(raw), want, "{raw}");
        }
    }

    #[test]
    fn tag_list_parse_keeps_only_safe_names() {
        let mut many: Vec<Value> = (0..250).map(|i| json!({"name": format!("t{i}"), "icon": "tag", "color": "teal"})).collect();
        let body = json!({"tags": [
            {"name": "Errands", "icon": "shopping-cart", "color": "orange"},
            {"name": "garden", "icon": "Plant 2", "color": "chartreuse"},
            {"name": "  Phone Call ", "icon": null, "color": "blue"},
            {"name": "", "icon": "tag", "color": "red"},
            {"name": "bad\u{7}", "icon": "tag"},
            {"icon": "tag"},
            "text",
            5,
            {"name": "iconless", "icon": "<svg onload=x>", "color": "<b>"},
            {"name": "long", "icon": "a".repeat(65), "color": "slate"}
        ]});
        let map = parse_tag_meta(&body);
        assert_eq!(map.get("errands"), Some(&TagMeta { icon: Some("shopping-cart".into()), color: Some("orange".into()) }));
        assert_eq!(map.get("garden"), Some(&TagMeta { icon: None, color: None }), "a bad icon and a bad colour are dropped, the entry stays");
        assert_eq!(map.get("phone call"), Some(&TagMeta { icon: None, color: Some("blue".into()) }));
        assert_eq!(map.get("iconless"), Some(&TagMeta { icon: None, color: None }));
        assert_eq!(map.get("long"), Some(&TagMeta { icon: None, color: Some("slate".into()) }));
        assert_eq!(map.len(), 5, "empty, control-character and nameless entries and non-objects are dropped");
        for c in TAG_COLORS {
            assert!(parse_tag_meta(&json!({"tags": [{"name": "k", "color": c}]})).get("k").is_some_and(|m| m.color.as_deref() == Some(c)));
        }
        many.insert(0, json!({"name": "first"}));
        let capped = parse_tag_meta(&json!({"tags": many}));
        assert_eq!(capped.len(), MAX_TAG_META);
        assert!(capped.contains_key("first") && capped.contains_key("t198") && !capped.contains_key("t199"));
        assert!(parse_tag_meta(&json!([1, 2])).is_empty());
        assert!(parse_tag_meta(&json!({"tags": "x"})).is_empty());
        assert!(parse_tag_meta(&Value::Null).is_empty());
    }

    #[test]
    fn row_tags_join_the_tag_list_by_lower_case_name() {
        let body = json!({"tasks": [{"id": "1", "title": "A", "kind": "task", "status": "open", "tags": ["Errands", "unlisted", "PHONE call"]}]});
        let mut rows = open_tasks(&body, Filters::default());
        let meta = parse_tag_meta(&json!({"tags": [
            {"name": "errands", "icon": "shopping-cart", "color": "orange"},
            {"name": "phone call", "icon": "phone", "color": "blue"}
        ]}));
        join_tag_meta(&mut rows, &meta);
        let t = &rows[0].tags;
        assert_eq!((t[0].icon.as_deref(), t[0].color.as_deref()), (Some("shopping-cart"), Some("orange")));
        assert_eq!((t[1].icon.as_deref(), t[1].color.as_deref()), (None, None), "a tag the list does not know has neither");
        assert_eq!((t[2].icon.as_deref(), t[2].color.as_deref(), t[2].label.as_str()), (Some("phone"), Some("blue"), "PHONE call"));
        // What the page receives: label, the stored key, icon and colour only.
        let sent = serde_json::to_value(&rows[0]).unwrap();
        assert_eq!(sent["tags"][0], json!({"label": "Errands", "icon": "shopping-cart", "color": "orange", "key": "Errands"}));
    }

    #[test]
    fn a_failed_tag_list_read_still_returns_the_rows() {
        let body = json!({"tasks": [{"id": "1", "title": "A", "kind": "task", "status": "open", "tags": ["errands"]}]});
        let mut got = summarize_n(&body, Filters::default(), NOW, &us_east, 3);
        // A failed read joins nothing: the tag stays with no icon and no colour.
        join_tag_meta(&mut got.next, &TagMetaMap::new());
        assert_eq!(ids(&got), ["1"]);
        assert_eq!(got.next[0].tags[0], TaskTag { label: "Errands".into(), icon: None, color: None, key: "errands".into(), stored: "errands".into() });
        // The read is skipped when no row has tags, so a bare list never waits on it.
        assert!(tag_meta_for("https://example.invalid", &[shown_task("1")]).is_empty());
    }

    #[test]
    fn the_tag_list_is_read_again_after_ten_minutes_and_not_right_after_a_failure() {
        assert!(tag_meta_due(1000, None, None));
        assert!(!tag_meta_due(1000 + 599, Some(1000), None));
        assert!(tag_meta_due(1000 + 600, Some(1000), None));
        assert!(!tag_meta_due(1030, None, Some(1000)), "a failure waits a minute");
        assert!(tag_meta_due(1060, None, Some(1000)));
        assert!(!tag_meta_due(1000 + 700, Some(1000), Some(1000 + 690)), "a recent failure holds back even a stale copy");
    }

    fn due_body() -> Value {
        json!({"tasks": [
            {"id": "later", "title": "L", "kind": "task", "status": "open", "tags": ["home"], "due_at": "2026-03-09T04:00:00Z"},
            {"id": "none", "title": "N", "kind": "task", "status": "open", "tags": ["home"]},
            {"id": "today-last", "title": "T", "kind": "task", "status": "open", "tags": ["home"], "due_at": "2026-03-09T03:59:00Z"},
            {"id": "overdue-timed", "title": "O", "kind": "task", "status": "open", "tags": ["home"], "due_at": "2026-03-08T04:59:00Z"},
            {"id": "today-first", "title": "F", "kind": "task", "status": "open", "tags": ["work"], "due_at": "2026-03-08T05:00:00Z"},
            {"id": "all-day-today", "title": "A", "kind": "task", "status": "open", "tags": ["work"], "due_at": "2026-03-08", "due_is_all_day": true},
            {"id": "all-day-old", "title": "D", "kind": "task", "status": "open", "tags": ["work"], "due_at": "2026-03-07T00:00:00Z", "due_is_all_day": true},
            {"id": "all-day-next", "title": "X", "kind": "task", "status": "open", "tags": ["work"], "due_at": "2026-03-09", "due_is_all_day": true},
            {"id": "bare", "title": "B", "kind": "task", "status": "open", "tags": ["work"], "due_at": "2026-03-08"},
            {"id": "junk", "title": "J", "kind": "task", "status": "open", "tags": ["work"], "due_at": "soon"},
            {"id": "done", "title": "Z", "kind": "task", "status": "done", "due_at": "2026-03-08T12:00:00Z"}
        ]})
    }

    #[test]
    fn the_last_good_tag_list_serves_for_an_hour_through_failed_reads_then_stops() {
        let rows = open_tasks(&json!({"tasks": [{"id": "1", "title": "A", "kind": "task", "status": "open", "tags": ["errands"]}]}), Filters::default());
        let plain = [shown_task("1")];
        let cache: Mutex<Option<TagCache>> = Mutex::new(None);
        let calls = std::cell::Cell::new(0);
        let good = json!({"tags": [{"name": "errands", "icon": "shopping-cart", "color": "orange"}]});
        let ok = || {
            calls.set(calls.get() + 1);
            Ok(good.clone())
        };
        let err = || {
            calls.set(calls.get() + 1);
            Err("The service answered 500".to_string())
        };
        let has = |m: &TagMetaMap| m.get("errands").is_some_and(|t| t.icon.as_deref() == Some("shopping-cart"));
        // A good read.
        assert!(has(&tag_meta_with(&cache, 0, &rows, &ok)));
        assert_eq!(calls.get(), 1);
        // Within ten minutes nothing is read again.
        assert!(has(&tag_meta_with(&cache, 599, &rows, &err)));
        assert_eq!(calls.get(), 1);
        // Ten minutes on, the read fails: the old list still serves.
        assert!(has(&tag_meta_with(&cache, 700, &rows, &err)));
        assert_eq!(calls.get(), 2);
        // Within a minute of the failure nothing is tried; a minute on it is tried and fails again.
        assert!(has(&tag_meta_with(&cache, 759, &rows, &err)));
        assert_eq!(calls.get(), 2);
        assert!(has(&tag_meta_with(&cache, 760, &rows, &err)));
        assert_eq!(calls.get(), 3);
        // One second short of an hour from the good read, the list still serves; at the hour it stops.
        assert!(has(&tag_meta_with(&cache, 3599, &rows, &err)));
        let expired = tag_meta_with(&cache, 3600, &rows, &err);
        assert!(expired.is_empty(), "after an hour of failures the rows carry no icon and no colour");
        let mut joined = rows.clone();
        join_tag_meta(&mut joined, &expired);
        assert_eq!((joined[0].tags[0].icon.clone(), joined[0].tags[0].color.clone()), (None, None));
        // It stays empty while reads keep failing, and a read that works brings the list back.
        assert!(tag_meta_with(&cache, 3700, &rows, &err).is_empty());
        assert!(has(&tag_meta_with(&cache, 3800, &rows, &ok)));
        // Rows with no tags never read it, whatever the cache holds.
        let before = calls.get();
        assert!(tag_meta_with(&cache, 99_999, &plain, &err).is_empty());
        assert_eq!(calls.get(), before);
    }

    #[test]
    fn invisible_format_characters_are_dropped_like_control_characters() {
        let tags = json!(["fine", "a\u{200e}b", "a\u{200f}b", "a\u{202a}b", "a\u{202e}b", "a\u{2066}b", "a\u{2069}b", "a\u{200b}b", "a\u{feff}b", "a\u{ad}b", "ok\u{e9}"]);
        let got = shape_tags(Some(&tags), None);
        assert_eq!(got.iter().map(|t| t.label.as_str()).collect::<Vec<_>>(), ["Fine", "Ok\u{e9}"]);
        let meta = parse_tag_meta(&json!({"tags": [{"name": "a\u{202e}b", "color": "red"}, {"name": "plain", "color": "red"}]}));
        assert_eq!(meta.len(), 1);
        assert!(meta.contains_key("plain"));
    }

    #[test]
    fn due_today_keeps_today_and_overdue_with_overdue_first() {
        // Now is 2026-03-08 14:00 local (UTC-4 after the clock change); the local day is 05:00Z to 04:00Z.
        let got = summarize_due(&due_body(), Filters::default(), NOW, &us_east, 60);
        assert_eq!(ids(&got), ["overdue-timed", "all-day-old", "today-last", "today-first", "all-day-today", "bare"]);
        assert_eq!((got.due_today, got.remaining), (Some(6), 0));
        // A task with no due date, an unreadable one, tomorrow's and a done one never show.
        for id in ["later", "none", "junk", "done", "all-day-next"] {
            assert!(!ids(&got).contains(&id), "{id}");
        }
        // The filters still apply: only `work` tasks, or not `home`.
        let work = summarize_due(&due_body(), Filters { tag: Some("work"), ..Filters::default() }, NOW, &us_east, 60);
        assert_eq!(ids(&work), ["all-day-old", "today-first", "all-day-today", "bare"]);
        let not_home = summarize_due(&due_body(), Filters { not_tag: Some("home"), ..Filters::default() }, NOW, &us_east, 60);
        assert_eq!(ids(&not_home), ids(&work));
    }

    #[test]
    fn due_today_follows_the_local_day_in_a_positive_offset() {
        let ahead = |_: i64| 10 * 3600;
        // NOW is 04:00 on 2026-03-09 local; that day is 2026-03-08T14:00Z to 2026-03-09T14:00Z.
        let body = json!({"tasks": [
            {"id": "late", "title": "A", "kind": "task", "status": "open", "due_at": "2026-03-09T13:59:00Z"},
            {"id": "after", "title": "B", "kind": "task", "status": "open", "due_at": "2026-03-09T14:00:00Z"},
            {"id": "yesterday", "title": "C", "kind": "task", "status": "open", "due_at": "2026-03-08T13:59:00Z"},
            {"id": "date", "title": "D", "kind": "task", "status": "open", "due_at": "2026-03-09", "due_is_all_day": true},
            {"id": "date-old", "title": "E", "kind": "task", "status": "open", "due_at": "2026-03-08", "due_is_all_day": true}
        ]});
        let got = summarize_due(&body, Filters::default(), NOW, &ahead, 60);
        assert_eq!(ids(&got), ["yesterday", "date-old", "late", "date"]);
        // The same body against UTC-4: the all-day 03-09 is tomorrow there.
        let behind = summarize_due(&body, Filters::default(), NOW, &us_east, 60);
        assert_eq!(ids(&behind), ["yesterday", "date-old"]);
    }

    #[test]
    fn due_today_limit_counts_and_remembers_up_to_sixty() {
        assert_eq!(task_limit(Some(500), true), MAX_DUE_LIMIT);
        assert_eq!(task_limit(Some(60), true), 60);
        assert_eq!(task_limit(Some(60), false), MAX_TASK_LIMIT);
        assert_eq!(task_limit(None, true), 3);
        assert_eq!(check_due(None), Ok(false));
        assert_eq!(check_due(Some("today".into())), Ok(true));
        assert!(check_due(Some("tomorrow".into())).is_err());
        assert!(check_due(Some("".into())).is_err());
        let rows: Vec<Value> = (0..70)
            .map(|i| json!({"id": format!("r{i}"), "title": "R", "kind": "task", "status": "open", "due_at": "2026-03-08T12:00:00Z"}))
            .collect();
        let got = summarize_due(&json!({"tasks": rows}), Filters::default(), NOW, &us_east, 60);
        assert_eq!((got.next.len(), got.remaining, got.due_today), (60, 10, Some(70)));
        // Every row the page can tick can be opened and completed: all sixty ids are remembered.
        let mut reads = ShownReads::new();
        remember_in_n(&mut reads, "due", &got.next, 60, 0);
        assert!(shown_in(&reads, "r59") && !shown_in(&reads, "r60"));
        // The plain read still reports no due count.
        assert_eq!(summarize_n(&due_body(), Filters::default(), NOW, &us_east, 3).due_today, None);
    }

    #[test]
    fn a_short_read_does_not_make_the_rows_of_the_long_read_unknown() {
        // The 60 row list is read, then the "open the first task" key reads one row with the same filters.
        let sixty: Vec<TaskItem> = (0..60).map(|i| shown_task(&format!("row-{i}"))).collect();
        let mut reads = ShownReads::new();
        remember_in_n(&mut reads, "work-due", &sixty, 60, 1000);
        remember_in_n(&mut reads, "work-due", &sixty[..1], 1, 1100);
        // Row 12 can still be opened (the check Rust makes before it opens one), and ticking needs only a good id.
        assert_eq!(check_open_task("wall2", "row-11", &reads), Ok(()));
        assert!(shown_in(&reads, "row-59"));
        assert_eq!(reads.len(), 1, "the same kind of read keeps one entry");
        assert_eq!(reads[0].ids.len(), 60, "the union holds each id once");
        // The union keeps the long read's limit and time, so a one row read cannot extend it.
        assert_eq!((reads[0].limit, reads[0].at), (60, 1000));
        // A newer id from the short read is in front and also openable.
        let newer = [shown_task("row-new")];
        remember_in_n(&mut reads, "work-due", &newer, 1, 1200);
        assert!(shown_in(&reads, "row-new") && shown_in(&reads, "row-11"));
        assert_eq!(reads[0].ids[0], "row-new");
        // Even after five minutes, a short read must preserve rows the page still shows.
        remember_in_n(&mut reads, "work-due", &sixty[..1], 1, 1000 + SHOWN_FRESH_SECS + 1);
        assert!(shown_in(&reads, "row-0") && shown_in(&reads, "row-11"));
        // The next full read replaces the union at once and sets the limit again.
        remember_in_n(&mut reads, "work-due", &sixty[10..20], 60, 2000);
        assert!(shown_in(&reads, "row-12") && !shown_in(&reads, "row-0"));
        assert_eq!(reads[0].limit, 60);
        // A different kind of read is never merged in.
        remember_in_n(&mut reads, "other", &sixty[..1], 1, 2001);
        assert_eq!(reads.len(), 2);
    }

    #[test]
    fn summary_drops_by_not_tag() {
        let got = summarize(&summary_body(), Filters { not_tag: Some("home"), ..Filters::default() }, NOW, &us_east);
        assert_eq!(ids(&got), ["2", "5"]);
        assert_eq!(got.due_tomorrow, DueTomorrow { count: 1, est_minutes: 60 });
    }

    #[test]
    fn summary_filters_by_bucket_and_combines() {
        let by_bucket = summarize(&summary_body(), Filters { bucket_id: Some("B1"), ..Filters::default() }, NOW, &us_east);
        assert_eq!(ids(&by_bucket), ["1", "4", "5"]);
        let both = summarize(&summary_body(), Filters { tag: Some("home"), bucket_id: Some("B2"), ..Filters::default() }, NOW, &us_east);
        assert_eq!(ids(&both), ["3"]);
        let none = summarize(&summary_body(), Filters { bucket_id: Some("B9"), ..Filters::default() }, NOW, &us_east);
        assert!(none.next.is_empty());
        assert_eq!(none.remaining, 0);
    }

    #[test]
    fn summary_of_a_missing_body_is_empty() {
        let got = summarize(&Value::Null, Filters::default(), NOW, &us_east);
        assert_eq!(got, TasksSummary { next: vec![], remaining: 0, due_tomorrow: DueTomorrow { count: 0, est_minutes: 0 }, due_today: None });
    }

    #[test]
    fn task_id_validation() {
        assert!(valid_task_id("abc_123-XYZ"));
        assert!(valid_task_id(&"a".repeat(64)));
        assert!(!valid_task_id(""));
        assert!(!valid_task_id(&"a".repeat(65)));
        assert!(!valid_task_id("../x"));
        assert!(!valid_task_id("a b"));
        assert!(!valid_task_id("a?b=1"));
    }

    #[test]
    fn tasks_filter_and_cut_to_three() {
        let body = json!({"tasks": [
            {"id": "n", "title": "A note", "kind": "note", "status": "open"},
            {"id": "d", "title": "Done one", "kind": "task", "status": "done"},
            {"id": "1", "title": "One", "kind": "task", "status": "open", "due_at": "2026-11-11T20:00:00Z", "due_is_all_day": false, "quadrant": "hotfix"},
            {"id": "2", "title": "Two", "kind": "task", "status": "open", "due_is_all_day": true},
            {"id": "3", "title": "x".repeat(300), "kind": "task", "status": "open"},
            {"id": "4", "title": "Four", "kind": "task", "status": "open"}
        ]});
        let got = pick_tasks(&body);
        assert_eq!(got.len(), 3);
        assert_eq!(got[0].id, "1");
        assert_eq!(got[0].due_at.as_deref(), Some("2026-11-11T20:00:00Z"));
        assert_eq!(got[0].quadrant.as_deref(), Some("hotfix"));
        assert!(got[1].due_is_all_day);
        assert_eq!(got[1].due_at, None);
        assert_eq!(got[2].title.chars().count(), 200);
        assert!(pick_tasks(&json!({"nope": 1})).is_empty());
    }

    #[test]
    fn board_keeps_every_task_and_every_tag() {
        let mut rows: Vec<Value> = (0..80).map(|i| json!({"id": format!("t{i}"), "title": "T", "kind": "task", "status": "open", "quadrant": "q2"})).collect();
        rows.push(json!({"id": "tg", "title": "Tagged", "kind": "task", "status": "open", "quadrant": null, "tags": ["a1", "b2", "c3", "d4", "e5"]}));
        rows.push(json!({"id": "dn", "title": "Done", "kind": "task", "status": "done"}));
        rows.push(json!({"id": "nt", "title": "Note", "kind": "note", "status": "open"}));
        let got = board_tasks(&json!({"tasks": rows})).unwrap();
        assert_eq!(got.len(), 81);
        assert_eq!(got[0].quadrant.as_deref(), Some("q2"));
        let last = &got[80];
        assert_eq!(last.quadrant, None);
        assert_eq!(last.tags.len(), 5);
        // The small reads still stop at three tags and three rows.
        assert_eq!(open_tasks(&json!({"tasks": [{"id": "x", "title": "X", "kind": "task", "status": "open", "tags": ["a1", "b2", "c3", "d4"]}]}), Filters::default())[0].tags.len(), 3);
    }

    #[test]
    fn board_rejects_a_malformed_list_and_keeps_an_empty_one() {
        assert!(board_tasks(&json!({"tasks": []})).unwrap().is_empty());
        for bad in [json!({}), json!({"tasks": null}), json!({"tasks": {}}), json!({"tasks": "x"}), json!([]), json!({"nope": 1})] {
            assert!(board_tasks(&bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn board_reads_counts_dates_and_list_names() {
        let rows = json!([
            {"id": "a", "title": "A", "kind": "task", "status": "open", "bucket_id": "b2", "notes": "secret text",
             "subtasks": [{"id": "1", "done": 1}, {"id": "2", "done": 0}, {"id": "3", "done": true}, {"id": "4"}],
             "links": [{"url": "https://x.example/private"}, {"url": "u2"}], "attachments": [{"filename": "tax.pdf"}],
             "comment_count": 3, "created_at": "2026-11-03T10:00:00Z", "updated_at": "2026-12-01T09:00:00Z"},
            {"id": "b", "title": "B", "kind": "task", "status": "open", "notes": "  ", "subtasks": "x", "links": 5,
             "attachments": null, "comment_count": "many", "created_at": 12, "updated_at": "bad\u{7}", "bucket_id": 9}
        ]);
        let mut got = board_tasks(&json!({"tasks": rows})).unwrap();
        join_list_names(&mut got, &json!({"buckets": [{"id": "b1", "name": "One"}, {"id": "b2", "name": " Tax / Business "}]}));
        let a = &got[0].extra;
        assert_eq!((a.subtasks_total, a.subtasks_done, a.has_notes, a.links, a.files, a.comment_count), (Some(4), Some(2), Some(true), Some(2), Some(1), Some(3)));
        assert_eq!(a.list.as_deref(), Some("Tax / Business"));
        assert_eq!(a.created_at.as_deref(), Some("2026-11-03T10:00:00Z"));
        let b = &got[1].extra;
        assert_eq!((b.subtasks_total, b.links, b.files, b.comment_count, b.created_at.clone(), b.updated_at.clone(), b.list.clone()), (None, None, None, None, None, None, None));
        assert_eq!(b.has_notes, Some(false));
        // Nothing private reaches the page: no notes text, link address, file name or raw bucket id.
        let sent = serde_json::to_string(&got).unwrap();
        for leak in ["secret text", "private", "tax.pdf", "bucket_id", "\"b2\""] {
            assert!(!sent.contains(leak), "{leak}");
        }
        assert_eq!((a.devops, b.devops), (None, None));
        let mirrored = board_tasks(&json!({"tasks": [{"id": "m", "title": "M", "kind": "task", "status": "open", "devops": {"id": 4411, "url": "https://dev.example/card/4411"}}]})).unwrap();
        assert_eq!(mirrored[0].extra.devops, Some(true));
        let sent_m = serde_json::to_string(&mirrored).unwrap();
        assert!(sent_m.contains("\"devops\":true") && !sent_m.contains("4411"), "{sent_m}");
        // The small reads send none of the board fields.
        let small = serde_json::to_string(&open_tasks(&json!({"tasks": [{"id": "x", "title": "X", "kind": "task", "status": "open", "notes": "n", "subtasks": [{}]}]}), Filters::default())).unwrap();
        assert!(!small.contains("subtasks") && !small.contains("has_notes"));
    }

    #[test]
    fn board_keeps_the_first_of_a_repeated_id() {
        let row = |id: &str, title: &str| json!({"id": id, "title": title, "kind": "task", "status": "open"});
        let got = board_tasks(&json!({"tasks": [row("a", "First"), row("b", "B"), row("a", "Second")]})).unwrap();
        assert_eq!(got.iter().map(|t| (t.id.as_str(), t.title.as_str())).collect::<Vec<_>>(), vec![("a", "First"), ("b", "B")]);

        // The counts, notes, list and dates come from the same record as the title.
        let full = |title: &str, notes: &str, subs: Value, bucket: &str, stamp: &str| {
            json!({"id": "a", "title": title, "kind": "task", "status": "open", "notes": notes, "subtasks": subs,
                   "bucket_id": bucket, "created_at": stamp, "updated_at": stamp})
        };
        let got = board_tasks(&json!({"tasks": [
            json!({"id": "a", "title": "Dropped", "kind": "task", "status": "done", "notes": "x", "bucket_id": "z"}),
            full("First", "", json!([{"done": true}]), "b1", "2026-01-01T00:00:00Z"),
            full("Second", "has notes", json!([{"done": false}, {"done": true}, {}]), "b2", "2026-02-02T00:00:00Z"),
        ]}))
        .unwrap();
        assert_eq!(got.len(), 1);
        let e = &got[0].extra;
        assert_eq!(got[0].title, "First");
        assert_eq!((e.subtasks_total, e.subtasks_done, e.has_notes), (Some(1), Some(1), Some(false)));
        assert_eq!((e.bucket_id.as_deref(), e.created_at.as_deref()), (Some("b1"), Some("2026-01-01T00:00:00Z")));
    }

    #[test]
    fn join_list_names_edges() {
        let task = |bucket: Option<&str>| {
            let mut t = shown_task("1");
            t.extra.bucket_id = bucket.map(str::to_string);
            t
        };
        let long = "x".repeat(MAX_LIST_CHARS + 1);
        let ok60 = "y".repeat(MAX_LIST_CHARS);
        let buckets = json!({"buckets": [{"id": 1, "name": "Numeric"}, {"id": "s", "name": "  Padded  "}, {"id": "long", "name": long}, {"id": "ok", "name": ok60}, {"id": "e", "name": "   "}]});
        let mut rows = vec![task(Some("1")), task(Some("s")), task(Some("long")), task(Some("ok")), task(Some("e")), task(Some("nope")), task(None)];
        join_list_names(&mut rows, &buckets);
        let names: Vec<Option<&str>> = rows.iter().map(|t| t.extra.list.as_deref()).collect();
        assert_eq!(names, vec![Some("Numeric"), Some("Padded"), None, Some(ok60.as_str()), None, None, None]);
        // A string id in the task matches a numeric id in the buckets, and the other way round.
        let mut one = vec![task(Some("7"))];
        join_list_names(&mut one, &json!({"buckets": [{"id": "7", "name": "Str"}]}));
        let mut num = vec![task(Some("8"))];
        join_list_names(&mut num, &json!({"buckets": [{"id": 8, "name": "Num"}]}));
        assert_eq!(num[0].extra.list.as_deref(), Some("Num"));
        assert_eq!(one[0].extra.list.as_deref(), Some("Str"));
        // Empty or malformed bucket lists name nothing.
        for b in [json!([]), json!({}), json!(null), json!({"buckets": []}), json!({"buckets": "x"})] {
            let mut r = vec![task(Some("1"))];
            join_list_names(&mut r, &b);
            assert_eq!(r[0].extra.list, None);
        }
    }

    #[test]
    fn board_read_has_its_own_cap() {
        assert!(BOARD_MAX_BODY > MAX_BODY);
        let big = MAX_BODY as usize + 10;
        assert!(read_capped(std::io::Cursor::new(vec![b'x'; big]), MAX_BODY).is_err());
        assert_eq!(read_capped(std::io::Cursor::new(vec![b'x'; big]), BOARD_MAX_BODY).map(|b| b.len()), Ok(big));
        assert_eq!(read_capped(std::io::Cursor::new(vec![b'x'; 5]), 5).map(|b| b.len()), Ok(5));
        assert!(read_capped(std::io::Cursor::new(vec![b'x'; 6]), 5).is_err());
    }

    #[test]
    fn open_task_board_branch_checks_board_ids_and_window() {
        let reads = ShownReads::new();
        let board = vec!["brd-1".to_string()];
        assert_eq!(check_open_any("wall2", "brd-1", &board, &reads), Ok(()));
        assert_eq!(check_open_any("main", "brd-1", &board, &reads), Err("forbidden".to_string()));
        assert_eq!(check_open_any("wall2", "brd-9", &board, &reads), Err("Unknown task".to_string()));
        assert_eq!(check_open_any("main", "brd-9", &board, &reads), Err("forbidden".to_string()));
        let bad = vec!["../x".to_string()];
        assert_eq!(check_open_any("wall2", "../x", &bad, &reads), Err("Unknown task".to_string()));
    }

    fn alert(extra: Value) -> Value {
        let mut a = json!({"id": "a1"});
        a.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
        a
    }

    #[test]
    fn requested_review_hides() {
        let a = alert(json!({"requests": {"reviewed": {"status": "requested"}}}));
        assert!(alert_hidden(&a, 100.0));
        let latest = alert(json!({"request": {"action": "reviewed", "status": "requested"}}));
        assert!(alert_hidden(&latest, 100.0));
    }

    #[test]
    fn done_request_hides_until_newer_summary() {
        let a = alert(json!({"requests": {"name": {"status": "done", "finishedAt": "2026-11-11T10:00:00Z"}}}));
        let before = parse_iso("2026-11-11T09:00:00Z").unwrap();
        let after = parse_iso("2026-11-11T11:00:00Z").unwrap();
        assert!(alert_hidden(&a, before));
        assert!(alert_hidden(&a, parse_iso("2026-11-11T10:00:00Z").unwrap()));
        assert!(!alert_hidden(&a, after));
    }

    #[test]
    fn failed_request_hides_nothing() {
        let a = alert(json!({"requests": {"reviewed": {"status": "failed"}, "revoke-key": {"status": "failed"}}}));
        assert!(!alert_hidden(&a, 100.0));
    }

    #[test]
    fn unreadable_times_keep_a_done_request_hiding() {
        let bad_finished = alert(json!({"requests": {"reviewed": {"status": "done", "finishedAt": "soon"}}}));
        assert!(alert_hidden(&bad_finished, 100.0));
        let ok = alert(json!({"requests": {"reviewed": {"status": "done", "finishedAt": "2026-11-11T10:00:00Z"}}}));
        assert!(alert_hidden(&ok, f64::NAN));
        // Without a usable receivedAt the count keeps the hidden alert out.
        assert_eq!(visible_alerts(&[ok.clone(), json!({"id": "b"})], Some(&json!("garbage"))), 1);
        assert_eq!(visible_alerts(&[ok, json!({"id": "b"})], Some(&json!("2026-11-12T00:00:00Z"))), 2);
    }

    #[test]
    fn alert_without_id_is_never_hidden() {
        assert!(!alert_hidden(&json!({"requests": {"reviewed": {"status": "requested"}}}), 1.0));
        assert!(!alert_hidden(&json!("text"), 1.0));
    }

    #[test]
    fn time_parsing_accepts_these_shapes() {
        assert_eq!(parse_iso("1970-01-01T00:00:00Z"), Some(0.0));
        assert_eq!(parse_iso("1970-01-01T00:00Z"), Some(0.0)); // no seconds
        assert_eq!(parse_iso("1970-01-01T01:00:00+01:00"), Some(0.0));
        assert_eq!(parse_iso("1970-01-01T01:00+01:00"), Some(0.0));
        assert_eq!(parse_iso("1969-12-31T16:00:00-08:00"), Some(0.0));
        assert_eq!(parse_iso("1970-01-01T00:00:00.500Z"), Some(0.5));
        assert_eq!(parse_iso("1970-01-01T00:00:00.123456+00:00"), Some(0.123456));
        assert_eq!(parse_iso("1970-01-01T23:59:59-23:59"), Some(86_399.0 + 86_340.0));
        assert!(parse_iso("2024-02-29T12:00:00Z").is_some()); // leap day
        assert!(parse_iso("2000-02-29T12:00:00Z").is_some()); // 400 year rule
        assert!(parse_iso("2026-12-31T23:59:59Z").is_some());
    }

    #[test]
    fn time_parsing_rejects_these_shapes() {
        for bad in [
            "nope",
            "",
            "2026-11-11",                // date only
            "2026-11-11T10:00",          // naive, no seconds
            "2026-11-11T10:00:00",       // naive
            "2026-11-11T10:00:00.5",     // naive with fraction
            "2026-11-11 10:00:00Z",      // space separator
            "2026-11-11t10:00:00Z",      // lower case T
            "2026-11-11T10:00:00z",      // lower case z
            "2026-13-01T00:00:00Z",      // month 13
            "2026-00-10T00:00:00Z",      // month 0
            "2026-04-31T00:00:00Z",      // April has 30 days
            "2025-02-29T00:00:00Z",      // not a leap year
            "1900-02-29T00:00:00Z",      // century, not a leap year
            "2026-11-00T00:00:00Z",      // day 0
            "2026-11-11T24:00:00Z",      // hour 24
            "2026-11-11T10:60:00Z",      // minute 60
            "2026-11-11T10:00:60Z",      // second 60 (leap seconds are not read)
            "2026-11-11T10:00:00.Z",     // empty fraction
            "2026-11-11T10:00.5Z",       // fraction without seconds
            "2026-11-11T10:00.5+01:00",  // fraction without seconds, with offset
            "2026-11-11T10:00:00+24:00", // offset of a full day
            "2026-11-11T10:00:00+01:60", // offset minute 60
            "2026-11-11T10:00:00+0100",  // offset without a colon
            "2026-11-11T10:00:00+01",    // offset hour only
            "2026-11-11T10:00:00Zjunk",  // trailing text
            "0000-01-01T00:00:00Z",      // year 0
            "+026-11-11T10:00:00Z",      // sign in a date field
        ] {
            assert_eq!(parse_iso(bad), None, "{bad}");
        }
    }

    #[test]
    fn naive_time_keeps_a_done_request_hiding() {
        let a = alert(json!({"requests": {"name": {"status": "done", "finishedAt": "2026-11-11T10:00:00"}}}));
        assert!(alert_hidden(&a, parse_iso("2026-12-01T00:00:00Z").unwrap()));
    }

    #[test]
    fn only_2xx_counts_as_success() {
        assert!(status_ok(200));
        assert!(status_ok(204));
        assert!(status_ok(299));
        assert!(!status_ok(199));
        assert!(!status_ok(301));
        assert!(!status_ok(302));
        assert!(!status_ok(404));
        assert!(!status_ok(500));
    }

    #[test]
    fn https_link_checks() {
        assert!(https_link("https://example.invalid/app/#/security").is_some());
        assert!(https_link("https://home.example.invalid:8443/a?b=1").is_some());
        assert!(https_link("http://example.invalid/").is_none());
        assert!(https_link("https://user@example.invalid/").is_none());
        assert!(https_link("https://example.invalid@evil.example/").is_none());
        assert!(https_link("https://example.invalid:abc/").is_none());
        assert!(https_link("https:///path").is_none());
        assert!(https_link("https://exa mple.invalid/").is_none());
        assert!(https_link("https://example.invalid\\evil").is_none());
        assert!(https_link("javascript:alert(1)").is_none());
        assert!(https_link("").is_none());
    }

    #[test]
    fn security_link_reads_the_optional_key() {
        let ok = r#"{"homeSecurityUrl": "https://example.invalid/app/#/security"}"#;
        assert_eq!(security_link_from_config(Some(ok)).as_deref(), Some("https://example.invalid/app/#/security"));
        assert!(security_link_from_config(Some(r#"{"homeBaseUrl": "http://192.0.2.5:5000"}"#)).is_none());
        assert!(security_link_from_config(Some(r#"{"homeSecurityUrl": "http://example.invalid/"}"#)).is_none());
        assert!(security_link_from_config(Some(r#"{"homeSecurityUrl": 5}"#)).is_none());
        assert!(security_link_from_config(Some("not json")).is_none());
        assert!(security_link_from_config(None).is_none());
    }

    #[test]
    fn youtube_music_link_is_fixed() {
        assert_eq!(fixed_link("youtube-music"), Some("https://music.youtube.com/"));
        assert_eq!(fixed_link("youtube-terms"), Some("https://www.youtube.com/t/terms"));
        assert_eq!(fixed_link("google-privacy"), Some("https://policies.google.com/privacy"));
        assert_eq!(fixed_link("https://www.youtube.com/t/terms"), None);
        assert_eq!(fixed_link("other"), None);
    }

    #[test]
    fn portal_link_is_replaced_by_a_new_one_and_never_cleared() {
        let a = Some("https://my.firewalla.net/a".to_string());
        let b = Some("https://my.firewalla.net/b".to_string());
        assert_eq!(next_portal(None, a.clone()), a);
        assert_eq!(next_portal(a.clone(), b.clone()), b);
        assert_eq!(next_portal(a.clone(), None), a);
        assert_eq!(next_portal(None, None), None);
    }

    #[test]
    fn portal_host_check() {
        let ok = |s: &str| portal_link(Some(&json!(s)));
        assert!(ok("https://firewalla.net/x").is_some());
        assert!(ok("https://my.firewalla.net/box/abc?x=1").is_some());
        assert!(ok("https://MY.Firewalla.NET").is_some());
        assert!(ok("http://my.firewalla.net/").is_none());
        assert!(ok("https://evilfirewalla.net/").is_none());
        assert!(ok("https://firewalla.net.evil.example/").is_none());
        assert!(ok("https://my.firewalla.net@evil.example/").is_none());
        assert!(ok("https://example.invalid/").is_none());
        assert!(portal_link(Some(&json!(5))).is_none());
        assert!(portal_link(None).is_none());
    }

    #[test]
    fn shape_reads_a_full_body() {
        let body = json!({
            "ok": true, "stale": false, "receivedAt": "2026-11-11T12:00:00Z",
            "summary": {
                "lastScan": "2026-11-11T11:55:00Z",
                "alerts": [{"id": "a"}, {"id": "b", "requests": {"reviewed": {"status": "requested"}}}],
                "health": {"firewalla": {"api": "up", "boxOnline": true, "checkedAt": "2026-11-11T11:58:00Z", "alarms24h": 3,
                    "portalUrl": "https://my.firewalla.net/x"}}
            }
        });
        let s = shape_security(&body);
        assert!(s.reachable && !s.stale);
        assert_eq!(s.alerts, 1);
        assert_eq!(s.last_scan.as_deref(), Some("2026-11-11T11:55:00Z"));
        let fw = s.firewalla.unwrap();
        assert_eq!((fw.api.as_str(), fw.box_online, fw.alarms24h), ("up", Some(true), Some(3)));
        assert_eq!(s.portal_url.as_deref(), Some("https://my.firewalla.net/x"));
    }

    #[test]
    fn humanize_slug_reads_a_type_as_words() {
        assert_eq!(humanize_slug("abnormal_upload"), "Abnormal upload");
        assert_eq!(humanize_slug("new-device__joined"), "New device joined");
        assert_eq!(humanize_slug("Already words"), "Already words");
        assert_eq!(humanize_slug("_-_"), "");
        assert_eq!(humanize_slug("étrange_type"), "Étrange type");
        // A title is never rewritten, only a type.
        let rows = alert_rows(&[json!({"id": "t", "title": "keep_this", "type": "x_y"})], None);
        assert_eq!(rows[0].text, "keep_this");
    }

    #[test]
    fn alert_rows_read_text_severity_and_time() {
        let alerts = vec![
            json!({"id": "a", "title": "  New device\n joined  ", "severity": "High", "firstSeen": "2026-11-11T10:00:00Z"}),
            json!({"id": "b", "message": "Port scan blocked", "level": "info", "ts": 1_794_380_000}),
            json!({"id": "c", "type": "abnormal_upload", "ts": 1_794_395_000_000u64}),
            json!({"id": "d"}),
            json!({"id": "e", "title": "Hidden", "requests": {"reviewed": {"status": "requested"}}}),
            json!({"id": "f", "title": "No time", "severity": "sideways"}),
        ];
        let rows = alert_rows(&alerts, None);
        assert_eq!(rows.len(), 3);
        assert_eq!(rows[0].text, "Abnormal upload");
        assert_eq!(rows[0].at_ms, Some(1_794_395_000_000));
        assert_eq!((rows[1].text.as_str(), rows[1].severity.as_deref()), ("New device joined", Some("high")));
        assert_eq!(rows[1].at_ms, Some(1_794_391_200_000));
        assert_eq!((rows[2].text.as_str(), rows[2].severity.as_deref()), ("Port scan blocked", Some("low")));
        assert_eq!(rows[2].at_ms, Some(1_794_380_000_000));
        let long = alert_rows(&[json!({"id": "x", "title": "y".repeat(500)})], None);
        assert_eq!(long[0].text.chars().count(), MAX_ALERT_CHARS);
        assert_eq!((long[0].severity.clone(), long[0].at_ms), (None, None));
    }

    #[test]
    fn shape_handles_odd_bodies() {
        assert!(!shape_security(&json!("x")).reachable);
        assert!(!shape_security(&json!({"ok": false})).reachable);
        let no_scan = shape_security(&json!({"ok": true}));
        assert!(no_scan.reachable && no_scan.stale);
        let odd = shape_security(&json!({"ok": true, "summary": {"health": {"firewalla": {"api": "sideways", "boxOnline": "yes"}}}}));
        let fw = odd.firewalla.unwrap();
        assert_eq!((fw.api.as_str(), fw.box_online), ("unknown", None));
    }

    const SNOOZE_CASES: &str = include_str!("../../wall/src/tasks/board/snoozeCases.json");

    /// A wall clock "YYYY-MM-DDTHH:MM" on the Pacific clock, as UTC.
    fn pacific_at(raw: &str) -> i64 {
        let day = parse_due_date(&raw[..10]).unwrap();
        local_to_utc(day * 86_400 + parse_hhmm(&raw[11..]).unwrap(), &pacific_offset_secs).unwrap()
    }

    /// A fresh task read for a case: an open plain task, with the case's own fields on top and its dropped keys removed.
    fn snooze_task(case: &Value) -> Value {
        let mut task = json!({"id": "t1", "kind": "task", "status": "open", "devops": null, "recurrence": null, "floating": 0,
            "updated_at": "2027-03-01T00:00:00Z", "due_at": null, "due_is_all_day": 0});
        if let Some(extra) = case.get("task").and_then(Value::as_object) {
            for (k, v) in extra {
                task[k] = v.clone();
            }
        }
        for k in case.get("drop").and_then(Value::as_array).into_iter().flatten() {
            task.as_object_mut().unwrap().remove(k.as_str().unwrap());
        }
        task
    }

    fn pacific_plan(slot: &str, task: &Value, now: i64) -> Result<SnoozePlan, String> {
        let off = |t: i64| Some(pacific_offset_secs(t));
        parse_slot(slot).and_then(|slot| snooze_plan(slot, task, false, now, &off, &|| Some(SNOOZE_HOME_TZ.to_string())))
    }

    fn written(plan: Result<SnoozePlan, String>) -> Option<Value> {
        match plan {
            Ok(SnoozePlan::Write { body, .. }) => Some(body),
            _ => None,
        }
    }

    #[test]
    fn snooze_show_cases_from_the_shared_file() {
        let cases: Value = serde_json::from_str(SNOOZE_CASES).unwrap();
        for case in cases["shown"].as_array().unwrap() {
            let name = case["name"].as_str().unwrap();
            let now = pacific_at(case["now"].as_str().unwrap());
            let today = (now + pacific_offset_secs(now)).div_euclid(86_400);
            let mut task = snooze_task(case);
            if let Some(due) = case["due"].as_str() {
                task["due_at"] = json!(format!("{due}T00:00:00Z"));
                task["due_is_all_day"] = json!(1);
            }
            let expect = &case["expect"];
            // Each "later today" hour is accepted exactly when a reminder row shows it.
            let shown: Vec<&str> = ["later", "tonight"].iter().filter_map(|k| expect[*k].as_str()).collect();
            for hour in LATER_HOURS {
                let got = written(pacific_plan(&format!("later:{hour}"), &task, now)).map(|b| b["reminder_at"].as_str().unwrap().to_string());
                let hm = format!("{hour:02}:00");
                let want = shown.contains(&hm.as_str()).then(|| {
                    utc_minute(local_to_utc(today * 86_400 + parse_hhmm(&hm).unwrap(), &pacific_offset_secs).unwrap())
                });
                assert_eq!(got, want, "{name}: later:{hour}");
            }
            for (key, slot) in [("tomorrow", "tomorrow_am"), ("tomorrow", "tomorrow_pm"), ("weekend", "weekend"), ("next_mon", "next_mon"), ("next_tue", "next_tue")] {
                let got = written(pacific_plan(slot, &task, now)).map(|b| b["due_at"].as_str().unwrap()[..10].to_string());
                assert_eq!(got.as_deref(), expect[key].as_str(), "{name}: {slot}");
            }
            for (slot, want) in case.get("instants").and_then(Value::as_object).into_iter().flatten() {
                let got = written(pacific_plan(slot, &task, now)).unwrap();
                assert_eq!(got["reminder_at"], *want, "{name}: {slot} instant");
            }
        }
    }

    #[test]
    fn snooze_write_cases_from_the_shared_file() {
        let cases: Value = serde_json::from_str(SNOOZE_CASES).unwrap();
        let pacific = |t: i64| Some(pacific_offset_secs(t));
        let utc = |_: i64| Some(0);
        let pst_only = |_: i64| Some(-8 * 3600);
        let fails = |_: i64| None;
        for case in cases["writes"].as_array().unwrap() {
            let name = case["name"].as_str().unwrap();
            let now = pacific_at(case["now"].as_str().unwrap());
            let off: &dyn Fn(i64) -> Option<i64> = match case.get("pc").and_then(Value::as_str) {
                None => &pacific,
                Some("utc") => &utc,
                Some("pst_only") => &pst_only,
                Some("fails") => &fails,
                Some(other) => panic!("{name}: unknown pc {other}"),
            };
            let home = case.get("home_tz").and_then(Value::as_str).unwrap_or(SNOOZE_HOME_TZ).to_string();
            let stop = case.get("stop_repeat").and_then(Value::as_bool).unwrap_or(false);
            let got = parse_slot(case["slot"].as_str().unwrap())
                .and_then(|slot| snooze_plan(slot, &snooze_task(case), stop, now, off, &|| Some(home.clone())));
            if let Some(err) = case.get("error") {
                assert_eq!(got, Err(err.as_str().unwrap().to_string()), "{name}");
            } else if case.get("confirm").is_some() {
                assert_eq!(got, Ok(SnoozePlan::Confirm), "{name}");
            } else {
                let repeat_cleared = case.get("repeat_cleared").is_some();
                assert_eq!(got, Ok(SnoozePlan::Write { body: case["body"].clone(), repeat_cleared }), "{name}");
            }
        }
    }

    #[test]
    fn snooze_reads_the_home_zone_only_for_a_floating_reminder() {
        let asked = std::cell::Cell::new(0);
        let off = |t: i64| Some(pacific_offset_secs(t));
        let home = || {
            asked.set(asked.get() + 1);
            Some(SNOOZE_HOME_TZ.to_string())
        };
        let now = pacific_at("2027-03-10T10:59");
        let plain = json!({"kind": "task", "status": "open", "devops": null, "recurrence": null, "floating": 0, "updated_at": "x"});
        assert!(snooze_plan(Slot::TomorrowAm, &plain, false, now, &off, &home).is_ok());
        let mut floating = plain.clone();
        floating["floating"] = json!(true);
        assert!(snooze_plan(Slot::Date(parse_due_date("2027-04-02").unwrap(), None), &floating, false, now, &off, &home).is_ok());
        assert_eq!(asked.get(), 0);
        assert!(snooze_plan(Slot::TomorrowAm, &floating, false, now, &off, &home).is_ok());
        assert_eq!(asked.get(), 1);
        assert_eq!(snooze_plan(Slot::TomorrowAm, &floating, false, now, &off, &|| None), Err("Snooze this one in AE Tasks".to_string()));
    }

    #[test]
    fn snooze_slots_parse_exactly() {
        assert_eq!(parse_slot("next_tue"), Ok(Slot::NextTue));
        assert_eq!(parse_slot("date:2027-04-02T14:30"), Ok(Slot::Date(parse_due_date("2027-04-02").unwrap(), Some(14 * 3600 + 30 * 60))));
        assert_eq!(parse_slot("date:2027-04-02"), Ok(Slot::Date(parse_due_date("2027-04-02").unwrap(), None)));
        assert_eq!(parse_slot("later:13"), Ok(Slot::LaterAt(13)));
        assert_eq!(parse_slot("later:18"), Ok(Slot::LaterAt(18)));
        for bad in ["", "Later", "later", "tonight", "later:12", "later:", "later:013", "soon", "date:", "date:2027-02-30", "date:2027-04-02T", "date:2027-04-02T24:00", "date:2027-04-02T9:00",
            "date:2027-04-02 14:30", "2027-04-02", "date:2027-04-02T14:30Z"] {
            assert_eq!(parse_slot(bad), Err("Invalid snooze".to_string()), "{bad:?}");
        }
    }

    #[test]
    fn snooze_pacific_rule_matches_the_test_clock() {
        let start = pacific_at("2026-01-01T00:00");
        for hour in 0..(3 * 366 * 24) {
            let t = start + hour * 3600;
            assert_eq!(pacific_offset_secs(t), los_angeles(t), "{t}");
        }
    }

    #[test]
    fn snooze_checks_the_window_then_the_slot_then_a_board_id() {
        let board = vec!["t1".to_string()];
        assert_eq!(check_snooze("wall2", "t1", "later:13", &board), Ok(Slot::LaterAt(13)));
        assert!(check_snooze("main", "t1", "later:13", &board).is_err());
        assert_eq!(check_snooze("wall2", "t1", "nap", &board), Err("Invalid snooze".to_string()));
        assert_eq!(check_snooze("wall2", "t2", "later:13", &board), Err("Unknown task".to_string()));
        assert_eq!(check_snooze("wall2", "t1", "later:13", &[]), Err("Unknown task".to_string()));
    }

    #[test]
    fn snooze_later_row_left_open_past_its_gap_is_refused() {
        // The menu opened at 10:59 shows Later today at 1 PM (and Tonight at 6 PM); the click lands at 11:01.
        let task = snooze_task(&json!({}));
        let opened = pacific_at("2027-03-10T10:59");
        let first = later_slots((opened + pacific_offset_secs(opened)).div_euclid(86_400), opened, &pacific_offset_secs)[0];
        assert_eq!(utc_minute(first), "2027-03-10T21:00:00Z");
        let clicked = pacific_at("2027-03-10T11:01");
        assert_eq!(pacific_plan("later:13", &task, clicked), Err("That time has passed".to_string()));
        // The other row still means 6 PM, the hour it showed.
        assert_eq!(written(pacific_plan("later:18", &task, clicked)).unwrap()["reminder_at"], json!("2027-03-11T02:00:00Z"));
    }

    #[test]
    fn snooze_patch_sends_the_stamp_and_maps_a_conflict() {
        let (base, rx) = add_server(200, "{}");
        assert_eq!(patch_task_guarded(&base, "t1", json!({"reminder_at": null}), "2027-03-01T00:00:00Z"), Ok(()));
        let sent = rx.recv_timeout(Duration::from_secs(5)).unwrap();
        assert!(sent.starts_with("PATCH /api/tasks/t1 "), "{sent}");
        let body: Value = serde_json::from_str(&sent[sent.find("\r\n\r\n").unwrap() + 4..]).unwrap();
        assert_eq!(body, json!({"reminder_at": null, "expect_updated_at": "2027-03-01T00:00:00Z"}));
        let (base, _rx) = add_server(409, r#"{"error":"task changed since it was read; fetch it again and retry"}"#);
        assert_eq!(patch_task_guarded(&base, "t1", json!({}), "x"), Err("The task changed; open it again".to_string()));
        let (base, _rx) = add_server(500, "{}");
        assert_eq!(patch_task_guarded(&base, "t1", json!({}), "x"), Err("The service answered 500".to_string()));
    }

    /// A server that answers `answers` in turn on one listener, one connection each, and sends every request it read.
    fn seq_server(answers: Vec<(u16, &'static str)>) -> (String, std::sync::mpsc::Receiver<String>) {
        use std::io::{Read as _, Write as _};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            for (code, body) in answers {
                let Ok((mut s, _)) = listener.accept() else { return };
                let _ = s.set_read_timeout(Some(Duration::from_secs(5)));
                let mut seen = Vec::new();
                let mut buf = [0u8; 4096];
                loop {
                    let text = String::from_utf8_lossy(&seen).to_string();
                    if let Some(i) = text.find("\r\n\r\n") {
                        let want = text[..i]
                            .to_lowercase()
                            .lines()
                            .find_map(|l| l.strip_prefix("content-length:").and_then(|v| v.trim().parse::<usize>().ok()))
                            .unwrap_or(0);
                        if seen.len() >= i + 4 + want {
                            break;
                        }
                    }
                    match s.read(&mut buf) {
                        Ok(0) | Err(_) => break,
                        Ok(n) => seen.extend_from_slice(&buf[..n]),
                    }
                }
                let _ = tx.send(String::from_utf8_lossy(&seen).to_string());
                let _ = s.write_all(format!("HTTP/1.1 {code} X\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).as_bytes());
            }
        });
        (base, rx)
    }

    const REPEAT_TASK: &str = r#"{"id":"t1","kind":"task","status":"open","devops":null,"recurrence":"weekly","floating":0,"updated_at":"2027-03-01T10:00:00.123Z","due_at":"2027-03-12T00:00:00Z","due_is_all_day":1}"#;
    const REPEAT_STAMP: &str = "2027-03-01T10:00:00.123Z";

    fn patch_body(sent: &str) -> Value {
        assert!(sent.starts_with("PATCH /api/tasks/t1 "), "{sent}");
        serde_json::from_str(&sent[sent.find("\r\n\r\n").unwrap() + 4..]).unwrap()
    }

    #[test]
    fn snooze_write_reads_the_task_then_sends_its_stamp() {
        let wait = Duration::from_secs(5);
        // A repeat asks first, and the answer names the version it asked about.
        let (base, rx) = seq_server(vec![(200, REPEAT_TASK)]);
        assert_eq!(
            snooze_write(&base, "t1", Slot::Clear, None),
            Ok(SnoozeOut { needs_confirm: true, repeat_cleared: false, updated_at: Some(REPEAT_STAMP.to_string()) })
        );
        assert!(rx.recv_timeout(wait).unwrap().starts_with("GET /api/tasks/t1 "));
        assert_eq!(serde_json::to_value(SnoozeOut { needs_confirm: true, repeat_cleared: false, updated_at: Some("s".into()) }).unwrap(),
            json!({"needsConfirm": true, "repeatCleared": false, "updatedAt": "s"}));
        assert_eq!(serde_json::to_value(SnoozeOut::default()).unwrap(), json!({"needsConfirm": false, "repeatCleared": false}));
        // Stop repeating for that version clears both, guarded by the fresh read's stamp.
        let (base, rx) = seq_server(vec![(200, REPEAT_TASK), (200, "{}")]);
        assert_eq!(snooze_write(&base, "t1", Slot::Clear, Some(REPEAT_STAMP)), Ok(SnoozeOut { needs_confirm: false, repeat_cleared: true, updated_at: None }));
        assert!(rx.recv_timeout(wait).unwrap().starts_with("GET /api/tasks/t1 "));
        assert_eq!(
            patch_body(&rx.recv_timeout(wait).unwrap()),
            json!({"due_at": null, "due_is_all_day": 0, "reminder_at": null, "recurrence": null, "expect_updated_at": REPEAT_STAMP})
        );
        // The task changed after the question: refused, and nothing is sent after the read.
        let (base, rx) = seq_server(vec![(200, REPEAT_TASK), (200, "{}")]);
        assert_eq!(snooze_write(&base, "t1", Slot::Clear, Some("2027-02-01T00:00:00Z")), Err("The task changed; open it again".to_string()));
        assert!(rx.recv_timeout(wait).unwrap().starts_with("GET /api/tasks/t1 "));
        assert!(rx.recv_timeout(Duration::from_millis(300)).is_err());
        let (base, _rx) = seq_server(vec![(200, REPEAT_TASK), (409, "{}")]);
        assert_eq!(snooze_write(&base, "t1", Slot::Clear, Some(REPEAT_STAMP)), Err("The task changed; open it again".to_string()));
        // The fresh read fails: nothing is written.
        for (code, body, want) in [
            (404, "{}", "The service answered 404"),
            (500, "{}", "The service answered 500"),
            (503, "busy", "The service answered 503"),
            (200, "<html>", "The answer was not JSON"),
        ] {
            let (base, rx) = seq_server(vec![(code, body), (200, "{}")]);
            assert_eq!(snooze_write(&base, "t1", Slot::Clear, Some(REPEAT_STAMP)), Err(want.to_string()), "{code} {body}");
            assert!(rx.recv_timeout(wait).unwrap().starts_with("GET "));
            assert!(rx.recv_timeout(Duration::from_millis(300)).is_err(), "{code} {body}: wrote after a failed read");
        }
        // A stamp that is not a string is an incomplete answer, with or without a stop.
        let odd = r#"{"id":"t1","kind":"task","status":"open","devops":null,"recurrence":"weekly","floating":0,"updated_at":17,"due_at":null,"due_is_all_day":0}"#;
        for stop in [None, Some("17")] {
            let (base, _rx) = seq_server(vec![(200, odd)]);
            assert_eq!(snooze_write(&base, "t1", Slot::Clear, stop), Err("The task app's answer was incomplete".to_string()));
        }
    }

    #[test]
    fn due_clear_goes_through_the_repeat_question_end_to_end() {
        let wait = Duration::from_secs(5);
        let clear = set_due_body("clear", 0, &|_| 0).unwrap();
        let (base, rx) = seq_server(vec![(200, REPEAT_TASK)]);
        let asked = due_write(&base, "t1", &clear, true, None).unwrap();
        assert_eq!(asked, SnoozeOut { needs_confirm: true, repeat_cleared: false, updated_at: Some(REPEAT_STAMP.to_string()) });
        assert!(rx.recv_timeout(wait).unwrap().starts_with("GET /api/tasks/t1 "));
        assert!(rx.recv_timeout(Duration::from_millis(300)).is_err());
        let (base, rx) = seq_server(vec![(200, REPEAT_TASK), (200, "{}")]);
        let stopped = due_write(&base, "t1", &clear, true, asked.updated_at.as_deref()).unwrap();
        assert_eq!(stopped, SnoozeOut { needs_confirm: false, repeat_cleared: true, updated_at: None });
        rx.recv_timeout(wait).unwrap();
        assert_eq!(
            patch_body(&rx.recv_timeout(wait).unwrap()),
            json!({"due_at": null, "due_is_all_day": 0, "reminder_at": null, "recurrence": null, "expect_updated_at": REPEAT_STAMP})
        );
        // A set date is one plain PATCH, with no read first.
        let (base, rx) = seq_server(vec![(200, "{}")]);
        let body = json!({"due_at": "2027-03-11T00:00:00Z", "due_is_all_day": 1});
        assert_eq!(due_write(&base, "t1", &body, false, None), Ok(SnoozeOut::default()));
        assert_eq!(patch_body(&rx.recv_timeout(wait).unwrap()), body);
    }

    #[test]
    fn done_takes_a_board_id_or_a_small_read_id_only() {
        let board = vec!["b1".to_string()];
        let mut reads = ShownReads::new();
        remember_in_n(&mut reads, "home", &[shown_task("c1")], 20, now_epoch());
        assert_eq!(check_done("wall2", "b1", &board, &reads), Ok(()));
        assert_eq!(check_done("wall2", "c1", &board, &reads), Ok(()));
        assert_eq!(check_done("wall2", "zz", &board, &reads), Err("Unknown task".to_string()));
        assert_eq!(check_done("wall2", "b1", &[], &ShownReads::new()), Err("Unknown task".to_string()));
        assert_eq!(check_done("wall2", "../x", &["../x".to_string()], &reads), Err("Invalid task id".to_string()));
        assert!(check_done("main", "b1", &board, &reads).is_err());
        // A task the wall added this session passes before any board read shows it.
        let mut added = Vec::new();
        register_added(&mut added, "n1");
        assert_eq!(check_done("wall2", "n1", &added, &ShownReads::new()), Ok(()));
    }

    #[test]
    fn home_chores_read_outlives_many_list_reads() {
        let mut reads = ShownReads::new();
        remember_in_n(&mut reads, &chores_read_key(), &[shown_task("chore1")], 3, 1);
        // Work's card read for every list chip, more kinds than the bound keeps.
        for i in 0..(MAX_SHOWN_READS * 3) {
            let list = Some(format!("List {i}"));
            remember_in_n(&mut reads, &read_key(&None, &Some("home".to_string()), &list, false), &[shown_task(&format!("w{i}"))], 20, 2);
        }
        assert_eq!(reads.len(), MAX_SHOWN_READS);
        assert_eq!(check_done("wall2", "chore1", &[], &reads), Ok(()));
        assert!(!shown_in(&reads, "w0"));
        assert!(shown_in(&reads, &format!("w{}", MAX_SHOWN_READS * 3 - 1)));
        assert_eq!(chores_read_key(), "summary|home|||due");
    }

    const OPEN_TASK: &str = r#"{"id":"t1","kind":"task","status":"open","devops":null,"recurrence":null,"floating":0,"updated_at":"2027-03-01T10:00:00.5Z"}"#;

    #[test]
    fn task_write_guard_refuses_partial_mirrored_and_changed_reads() {
        let ok: Value = serde_json::from_str(OPEN_TASK).unwrap();
        assert_eq!(task_write_guard(&ok, DELETE_DEVOPS, false), Ok("2027-03-01T10:00:00.5Z"));
        for key in ["devops", "recurrence", "kind", "status", "floating", "updated_at"] {
            let mut t = ok.clone();
            t.as_object_mut().unwrap().remove(key);
            assert_eq!(task_write_guard(&t, DELETE_DEVOPS, false), Err("The task app's answer was incomplete".to_string()), "{key}");
        }
        let mut t = ok.clone();
        t["updated_at"] = json!(5);
        assert_eq!(task_write_guard(&t, DELETE_DEVOPS, false), Err("The task app's answer was incomplete".to_string()));
        let mut t = ok.clone();
        t["devops"] = json!({"id": 12});
        assert_eq!(task_write_guard(&t, DELETE_DEVOPS, false), Err(DELETE_DEVOPS.to_string()));
        assert_eq!(task_write_guard(&t, KIND_DEVOPS, true), Err(KIND_DEVOPS.to_string()));
        let mut t = ok.clone();
        t["status"] = json!("done");
        assert_eq!(task_write_guard(&t, DELETE_DEVOPS, false), Err("The task changed; open it again".to_string()));
        let mut t = ok.clone();
        t["kind"] = json!("note");
        assert_eq!(task_write_guard(&t, DELETE_DEVOPS, false), Err("The task changed; open it again".to_string()));
        assert!(task_write_guard(&t, KIND_DEVOPS, true).is_ok());
    }

    #[test]
    fn kind_write_sends_exactly_the_kind_with_the_stamp() {
        let wait = Duration::from_secs(5);
        let (base, rx) = seq_server(vec![(200, OPEN_TASK), (200, "{}")]);
        assert_eq!(kind_write(&base, "t1"), Ok(DoneOnce { already: false }));
        assert!(rx.recv_timeout(wait).unwrap().starts_with("GET /api/tasks/t1 "));
        assert_eq!(patch_body(&rx.recv_timeout(wait).unwrap()), json!({"kind": "note", "expect_updated_at": "2027-03-01T10:00:00.5Z"}));
        // A retry that finds it a note already writes nothing.
        let note = r#"{"id":"t1","kind":"note","status":"open","devops":null,"recurrence":null,"floating":0,"updated_at":"x"}"#;
        let (base, rx) = seq_server(vec![(200, note), (200, "{}")]);
        assert_eq!(kind_write(&base, "t1"), Ok(DoneOnce { already: true }));
        rx.recv_timeout(wait).unwrap();
        assert!(rx.recv_timeout(Duration::from_millis(300)).is_err());
        let mirrored = r#"{"id":"t1","kind":"task","status":"open","devops":{"id":3},"recurrence":null,"floating":0,"updated_at":"x"}"#;
        let (base, _rx) = seq_server(vec![(200, mirrored)]);
        assert_eq!(kind_write(&base, "t1"), Err(KIND_DEVOPS.to_string()));
        let (base, _rx) = seq_server(vec![(200, OPEN_TASK), (409, "{}")]);
        assert_eq!(kind_write(&base, "t1"), Err("The task changed; open it again".to_string()));
        let (base, _rx) = seq_server(vec![(500, "{}")]);
        assert_eq!(kind_write(&base, "t1"), Err("The service answered 500".to_string()));
    }

    /// A slot taker that always grants, and counts how often it was asked.
    fn slot_counter() -> (std::sync::Arc<std::sync::atomic::AtomicUsize>, impl Fn() -> Result<(), String>) {
        let n = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let m = n.clone();
        (n, move || {
            m.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            Ok(())
        })
    }

    #[test]
    fn delete_write_guards_with_the_read_stamp_and_reads_404_as_done() {
        let wait = Duration::from_secs(5);
        for code in [200u16, 202, 204] {
            let (base, rx) = seq_server(vec![(200, OPEN_TASK), (code, "")]);
            assert_eq!(delete_write(&base, "t1", || Ok(())), Ok(DoneOnce { already: false }), "{code}");
            assert!(rx.recv_timeout(wait).unwrap().starts_with("GET /api/tasks/t1 "));
            let del = rx.recv_timeout(wait).unwrap();
            assert!(del.starts_with("DELETE /api/tasks/t1?expect_updated_at=2027-03-01T10%3A00%3A00.5Z HTTP/1.1\r\n"), "{del}");
            assert!(!del.contains("board"), "{del}");
        }
        assert_eq!(delete_url("http://h", "t1", "2027-03-01T10:00:00+00:00"), "http://h/api/tasks/t1?expect_updated_at=2027-03-01T10%3A00%3A00%2B00%3A00");
        let plus = r#"{"id":"t1","kind":"task","status":"open","devops":null,"recurrence":null,"floating":0,"updated_at":"2027-03-01T10:00:00+00:00"}"#;
        let (base, rx) = seq_server(vec![(200, plus), (204, "")]);
        assert_eq!(delete_write(&base, "t1", || Ok(())), Ok(DoneOnce { already: false }));
        rx.recv_timeout(wait).unwrap();
        assert!(rx.recv_timeout(wait).unwrap().starts_with("DELETE /api/tasks/t1?expect_updated_at=2027-03-01T10%3A00%3A00%2B00%3A00 HTTP/1.1\r\n"));
        // Changed after the read: the task app deletes nothing, and the wall says so.
        let (base, _rx) = seq_server(vec![(200, OPEN_TASK), (409, "{}")]);
        assert_eq!(delete_write(&base, "t1", || Ok(())), Err("The task changed; open it again".to_string()));
        let (base, _rx) = seq_server(vec![(200, OPEN_TASK), (404, "{}")]);
        assert_eq!(delete_write(&base, "t1", || Ok(())), Ok(DoneOnce { already: true }));
        let (base, rx) = seq_server(vec![(404, "{}"), (200, "")]);
        assert_eq!(delete_write(&base, "t1", || Ok(())), Ok(DoneOnce { already: true }));
        rx.recv_timeout(wait).unwrap();
        assert!(rx.recv_timeout(Duration::from_millis(300)).is_err());
        let mirrored = r#"{"id":"t1","kind":"task","status":"open","devops":{"id":3},"recurrence":null,"floating":0,"updated_at":"x"}"#;
        let (base, rx) = seq_server(vec![(200, mirrored), (204, "")]);
        assert_eq!(delete_write(&base, "t1", || Ok(())), Err(DELETE_DEVOPS.to_string()));
        rx.recv_timeout(wait).unwrap();
        assert!(rx.recv_timeout(Duration::from_millis(300)).is_err());
        let (base, _rx) = seq_server(vec![(200, OPEN_TASK), (500, "{}")]);
        assert_eq!(delete_write(&base, "t1", || Ok(())), Err("The service answered 500".to_string()));
        let (base, _rx) = seq_server(vec![(200, OPEN_TASK), (302, "")]);
        assert_eq!(delete_write(&base, "t1", || Ok(())), Err("The service answered 302".to_string()));
    }

    #[test]
    fn a_refused_or_unreachable_delete_takes_no_slot() {
        let wait = Duration::from_secs(5);
        let mirrored = r#"{"id":"t1","kind":"task","status":"open","devops":{"id":3},"recurrence":null,"floating":0,"updated_at":"x"}"#;
        let (n, take) = slot_counter();
        let (base, _rx) = seq_server(vec![(200, mirrored)]);
        assert!(delete_write(&base, "t1", &take).is_err());
        let (base, _rx) = seq_server(vec![(500, "{}")]);
        assert!(delete_write(&base, "t1", &take).is_err());
        let (base, _rx) = seq_server(vec![(404, "{}")]);
        assert_eq!(delete_write(&base, "t1", &take), Ok(DoneOnce { already: true }));
        assert_eq!(n.load(std::sync::atomic::Ordering::SeqCst), 0);
        // A slot refused sends no delete.
        let (base, rx) = seq_server(vec![(200, OPEN_TASK), (204, "")]);
        assert_eq!(delete_write(&base, "t1", || Err("Wait a moment before deleting another task".to_string())), Err("Wait a moment before deleting another task".to_string()));
        rx.recv_timeout(wait).unwrap();
        assert!(rx.recv_timeout(Duration::from_millis(300)).is_err());
        let (base, _rx) = seq_server(vec![(200, OPEN_TASK), (204, "")]);
        assert!(delete_write(&base, "t1", &take).is_ok());
        assert_eq!(n.load(std::sync::atomic::Ordering::SeqCst), 1);
    }

    #[test]
    fn kind_and_delete_take_a_board_id_only() {
        let board = vec!["b1".to_string()];
        assert_eq!(check_board_write("wall2", "b1", &board), Ok(()));
        assert!(check_board_write("main", "b1", &board).is_err());
        assert_eq!(check_board_write("wall2", "zz", &board), Err("Unknown task".to_string()));
        assert_eq!(check_board_write("wall2", "../x", &["../x".to_string()]), Err("Unknown task".to_string()));
    }

    #[test]
    fn deletes_are_three_seconds_apart() {
        let mut last = None;
        assert_eq!(take_delete_slot(&mut last, 100_000), Ok(()));
        assert_eq!(take_delete_slot(&mut last, 102_999), Err("Wait a moment before deleting another task".to_string()));
        assert_eq!(take_delete_slot(&mut last, 103_000), Ok(()));
        // A clock that stepped back does not lock deletes out.
        assert_eq!(take_delete_slot(&mut last, 50_000), Ok(()));
    }
}
