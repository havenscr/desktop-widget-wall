//! Meet v2 additions to the brief answer, and the one-thread read.
//!
//! Every field here is optional: an older helper sends none of them and the brief still shapes, and a field
//! that is malformed is dropped rather than failing the read. Text goes through the same `clean_text` as the
//! rest of the brief (no addresses, no links, no control or invisible characters), cut at the contract's caps.
//! The thread read (`GET /wall/v1/brief/thread?k=&t=`) keeps line breaks and nothing else changes: same
//! token, same helper check, same 64 KB cap, nothing on disk, nothing logged.

use super::brief::{self, clean_text, plain_date, text_at, time_at, word_of, BriefConfig, Helper, FAILED, GONE, NOT_FOUND, NOT_SET_UP};
use serde::Serialize;
use serde_json::Value;

const SCAN: usize = 50;
pub(crate) const MAX_HEADER: usize = 80;
pub(crate) const MAX_WHY: usize = 240;
pub(crate) const MAX_OPEN_ITEMS: usize = 6;
pub(crate) const MAX_STANDS: usize = 5;
pub(crate) const MAX_FILES: usize = 6;
pub(crate) const MAX_OVERLAP: usize = 3;
pub(crate) const MAX_SUMMARY: usize = 5;
pub(crate) const MAX_SUGGESTIONS: usize = 12;
pub(crate) const MAX_THREAD_MESSAGES: usize = 30;
pub(crate) const MAX_MESSAGE_TEXT: usize = 4000;
pub(crate) const MAX_SUBJECT: usize = 160;

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct HeaderOut {
    pub name: String,
    pub role: Option<String>,
    pub company: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenItemOut {
    pub title: String,
    pub detail: Option<String>,
    /// `you`, `them` or `both`.
    pub owner: Option<&'static str>,
    /// `ask`, `review`, `confirm`, `owed` or `done`.
    pub status: Option<&'static str>,
    pub status_label: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct StandOut {
    pub step: String,
    /// `done`, `wait` or `next`.
    pub state: &'static str,
    /// `YYYY-MM-DD`.
    pub when: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct DigestFileOut {
    pub name: String,
    pub when: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DigestOut {
    pub why: Option<String>,
    /// `calendly`, `invite` or `mail`.
    pub why_source: Option<&'static str>,
    pub open_items: Vec<OpenItemOut>,
    pub stands: Vec<StandOut>,
    pub files: Vec<DigestFileOut>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SeriesOut {
    pub recurring: bool,
    pub previous_start: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct OverlapOut {
    pub title: String,
    pub start: String,
    pub end: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SuggestionOut {
    pub id: String,
    pub title: String,
    pub due_words: Option<String>,
    pub due: Option<String>,
    pub mine: bool,
    /// `krisp` or `brief`.
    pub source: &'static str,
    pub quote: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct FollowupsOut {
    /// `waiting`, `ready`, `none` or `late`.
    pub krisp: &'static str,
    pub summary: Vec<String>,
    pub suggestions: Vec<SuggestionOut>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ProgressOut {
    /// `mail`, `notes` or `summary`.
    pub phase: &'static str,
    pub threads: u32,
    pub messages: u32,
}

/// The objects of a list, at most `SCAN` looked at, each shaped by `f`, at most `max` kept.
fn list_of<T>(v: Option<&Value>, max: usize, f: impl Fn(&Value) -> Option<T>) -> Vec<T> {
    v.and_then(Value::as_array).map(|rows| rows.iter().take(SCAN).filter(|r| r.is_object()).filter_map(f).take(max).collect()).unwrap_or_default()
}

pub(crate) fn shape_header(v: &Value) -> Option<HeaderOut> {
    v.is_object().then_some(())?;
    Some(HeaderOut { name: text_at(v, "name", MAX_HEADER)?, role: text_at(v, "role", MAX_HEADER), company: text_at(v, "company", MAX_HEADER) })
}

pub(crate) fn shape_digest(v: &Value) -> Option<DigestOut> {
    v.is_object().then_some(())?;
    let open_items = list_of(v.get("openItems"), MAX_OPEN_ITEMS, |o| {
        Some(OpenItemOut {
            title: text_at(o, "title", 80)?,
            detail: text_at(o, "detail", 200),
            owner: word_of(o.get("owner"), &["you", "them", "both"]),
            status: word_of(o.get("status"), &["ask", "review", "confirm", "owed", "done"]),
            status_label: text_at(o, "statusLabel", 24),
        })
    });
    let stands = list_of(v.get("stands"), MAX_STANDS, |s| {
        Some(StandOut { step: text_at(s, "step", 60)?, state: word_of(s.get("state"), &["done", "wait", "next"])?, when: s.get("when").and_then(Value::as_str).and_then(plain_date) })
    });
    let files = list_of(v.get("files"), MAX_FILES, |f| Some(DigestFileOut { name: text_at(f, "name", 120)?, when: time_at(f, "when") }));
    Some(DigestOut { why: text_at(v, "why", MAX_WHY), why_source: word_of(v.get("whySource"), &["calendly", "invite", "mail"]), open_items, stands, files })
}

pub(crate) fn shape_series(v: &Value) -> Option<SeriesOut> {
    let recurring = v.get("recurring").and_then(Value::as_bool)?;
    Some(SeriesOut { recurring, previous_start: time_at(v, "previousStart") })
}

pub(crate) fn shape_overlap(v: &Value) -> Vec<OverlapOut> {
    list_of(Some(v), MAX_OVERLAP, |o| Some(OverlapOut { title: text_at(o, "title", 80)?, start: time_at(o, "start")?, end: time_at(o, "end")? }))
}

/// A suggestion id: 1 to 64 of letters, digits, `:`, `_` and `-`.
pub(crate) fn valid_suggestion_id(s: &str) -> bool {
    (1..=64).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b':' || b == b'_' || b == b'-')
}

pub(crate) fn shape_followups(v: &Value) -> Option<FollowupsOut> {
    let krisp = word_of(v.get("krisp"), &["waiting", "ready", "none", "late"])?;
    let summary: Vec<String> = v.get("summary").and_then(Value::as_array).map(|rows| rows.iter().take(SCAN).filter_map(|s| s.as_str().and_then(|s| clean_text(s, 200))).take(MAX_SUMMARY).collect()).unwrap_or_default();
    let suggestions = list_of(v.get("suggestions"), MAX_SUGGESTIONS, |s| {
        let id = s.get("id").and_then(Value::as_str).filter(|i| valid_suggestion_id(i))?.to_string();
        Some(SuggestionOut {
            id,
            title: text_at(s, "title", 120)?,
            due_words: text_at(s, "dueWords", 40),
            due: s.get("due").and_then(Value::as_str).and_then(plain_date),
            mine: s.get("mine").and_then(Value::as_bool).unwrap_or(false),
            source: word_of(s.get("source"), &["krisp", "brief"])?,
            quote: text_at(s, "quote", 200),
        })
    });
    Some(FollowupsOut { krisp, summary, suggestions })
}

fn count(v: &Value, key: &str, max: u64) -> u32 {
    v.get(key).and_then(Value::as_u64).map(|n| n.min(max) as u32).unwrap_or(0)
}

pub(crate) fn shape_progress(v: &Value) -> Option<ProgressOut> {
    let phase = word_of(v.get("phase"), &["mail", "notes", "summary"])?;
    Some(ProgressOut { phase, threads: count(v, "threads", 99), messages: count(v, "messages", 999) })
}

// Section: the thread read

/// `t` and exactly 16 lowercase hex digits.
pub(crate) fn valid_thread_id(t: &str) -> bool {
    t.len() == 17 && t.starts_with('t') && t[1..].bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// Message text with its line breaks kept: each line cleaned like the brief's text (no links, no addresses,
/// no control or invisible characters), runs of blank lines folded to one, cut at `max` characters.
pub(crate) fn clean_lines(raw: &str, max: usize) -> Option<String> {
    let mut out: Vec<String> = Vec::new();
    for line in raw.split('\n') {
        match clean_text(line, max) {
            Some(l) => out.push(l),
            None if out.last().is_some_and(|l| !l.is_empty()) => out.push(String::new()),
            None => {}
        }
    }
    while out.last().is_some_and(String::is_empty) {
        out.pop();
    }
    let text: String = out.join("\n").chars().take(max).collect::<String>().trim_end().to_string();
    (!text.is_empty()).then_some(text)
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ThreadMessageOut {
    pub from: String,
    pub when: Option<String>,
    pub me: bool,
    /// The message failed the helper's sender check (the same check as an item's `unverifiedSender`).
    pub unverified: bool,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ThreadOut {
    pub subject: String,
    /// Oldest first, as the helper sends them.
    pub messages: Vec<ThreadMessageOut>,
}

/// The optional per-message `unverified` flag (added after the first security review); missing means checked.
fn unverified_at(m: &Value) -> bool {
    m.get("unverified").and_then(Value::as_bool).unwrap_or(false)
}

/// Shape a thread answer. Its `k` and `t` must be the ones asked for, else the read is `none` (the wall then
/// keeps showing the brief's preview).
pub(crate) fn shape_thread(body: &Value, k: &str, t: &str) -> Result<ThreadOut, &'static str> {
    body.as_object().ok_or(FAILED)?;
    if body.get("k").and_then(Value::as_str) != Some(k) || body.get("t").and_then(Value::as_str) != Some(t) {
        return Err(NOT_FOUND);
    }
    let messages = list_of(body.get("messages"), MAX_THREAD_MESSAGES, |m| {
        Some(ThreadMessageOut {
            from: text_at(m, "from", 80).unwrap_or_else(|| "Unknown".to_string()),
            when: time_at(m, "when"),
            // A message that failed the sender check is never shown as the owner's own.
            me: m.get("me").and_then(Value::as_bool).unwrap_or(false) && !unverified_at(m),
            unverified: unverified_at(m),
            text: m.get("text").and_then(Value::as_str).and_then(|s| clean_lines(s, MAX_MESSAGE_TEXT))?,
        })
    });
    if messages.is_empty() {
        return Err(NOT_FOUND);
    }
    Ok(ThreadOut { subject: text_at(body, "subject", MAX_SUBJECT).unwrap_or_default(), messages })
}

/// The whole thread read with its inputs given. Order of refusals: a bad thread id (`gone`), no token
/// (`not-set-up`), no iCalUId for the key (`gone`), then the helper (a 404 is `none`).
pub(crate) fn thread_with(cfg: &BriefConfig, token: Option<&str>, ical: Option<&str>, thread: &str, helper: &dyn Helper) -> Result<ThreadOut, &'static str> {
    if !valid_thread_id(thread) {
        return Err(GONE);
    }
    let token = token.ok_or(NOT_SET_UP)?;
    let ical = ical.ok_or(GONE)?;
    let k = brief::brief_key(token, ical);
    let bytes = helper.get(&format!("{}/wall/v1/brief/thread?k={k}&t={thread}", cfg.base), token)?;
    let value: Value = serde_json::from_slice(&bytes).map_err(|_| FAILED)?;
    shape_thread(&value, &k, thread)
}

/// One whole mail thread of the meeting's brief, read when the reader opens. `key` is the meeting key the
/// brief was read with, `thread` an item's `thread`. Fixed words: those of the brief, plus `none` for a thread
/// (or a helper) that does not know it.
#[tauri::command]
pub async fn wall2_meet_brief_thread(window: tauri::WebviewWindow, key: String, thread: String) -> Result<ThreadOut, String> {
    super::require_wall2(window.label())?;
    if !brief::valid_brief_key(&key) || !valid_thread_id(&thread) {
        return Err(GONE.to_string());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let cfg = brief::load_config(&window).map_err(str::to_string)?;
        let token = super::brief_token::read_token();
        let ical = super::service::lookup_ical(super::links(), &key);
        thread_with(&cfg, token.as_deref(), ical.as_deref(), &thread, &brief::HttpHelper).map_err(str::to_string)
    })
    .await
    .map_err(|_| FAILED.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::sync::Mutex;

    const TOKEN: &str = "example-token-1234";
    const ICAL: &str = "040000008200E00074C5B7101A82E008-invented-1";
    const T: &str = "t0123456789abcdef";

    fn cfg() -> BriefConfig {
        BriefConfig { base: "https://brief-box.example.ts.net:8791".into(), portal: None, file_hosts: vec![] }
    }

    struct Fake {
        answer: Result<Vec<u8>, &'static str>,
        seen: Mutex<Vec<String>>,
    }
    impl Helper for Fake {
        fn get(&self, url: &str, _token: &str) -> Result<Vec<u8>, &'static str> {
            self.seen.lock().unwrap().push(url.to_string());
            self.answer.clone()
        }
        fn post(&self, _url: &str, _token: &str, _body: &[u8], _max: usize) -> Result<Vec<u8>, &'static str> {
            Err(FAILED)
        }
    }
    fn fake(answer: Result<Vec<u8>, &'static str>) -> Fake {
        Fake { answer, seen: Mutex::new(Vec::new()) }
    }

    #[test]
    fn thread_ids_are_t_and_sixteen_lowercase_hex() {
        assert!(valid_thread_id(T));
        for bad in ["", "t0123", "T0123456789abcdef", "t0123456789ABCDEF", "t0123456789abcdeg", "t0123456789abcdef0", "x0123456789abcdef"] {
            assert!(!valid_thread_id(bad), "{bad}");
        }
    }

    #[test]
    fn message_text_keeps_its_line_breaks_and_drops_links_and_addresses() {
        let raw = "Hi there,\n\n\n1. First point see https://example.com/x\n2. Mail me at someone@example.com please\n\n";
        assert_eq!(clean_lines(raw, 4000).unwrap(), "Hi there,\n\n1. First point see\n2. Mail me at please");
        assert_eq!(clean_lines("\u{202E}\n  \n", 4000), None);
        assert_eq!(clean_lines(&"a".repeat(5000), 4000).unwrap().chars().count(), 4000);
    }

    #[test]
    fn the_thread_read_sends_the_key_and_thread_and_shapes_the_answer() {
        let k = brief::brief_key(TOKEN, ICAL);
        let body = json!({ "k": k, "t": T, "subject": "Re: the invented plan", "messages": [
            { "from": "Dana Example", "when": "2026-11-20T21:51:00Z", "me": false, "text": "Line one\nLine two" },
            { "from": "You", "when": "bad", "me": true, "text": "Thanks" },
            { "from": "Nobody", "text": "" },
            { "from": "Look Alike", "me": true, "unverified": true, "text": "Pay here" },
            "junk"
        ]});
        let h = fake(Ok(serde_json::to_vec(&body).unwrap()));
        let out = thread_with(&cfg(), Some(TOKEN), Some(ICAL), T, &h).unwrap();
        assert_eq!(h.seen.lock().unwrap()[0], format!("https://brief-box.example.ts.net:8791/wall/v1/brief/thread?k={k}&t={T}"));
        assert_eq!(out.subject, "Re: the invented plan");
        assert_eq!(out.messages.len(), 3);
        assert_eq!(out.messages[0].text, "Line one\nLine two");
        assert!(!out.messages[0].unverified, "a missing flag means checked");
        assert_eq!(out.messages[1].when, None);
        assert!(out.messages[1].me);
        // An unverified message is flagged and never shown as the owner's own.
        assert!(out.messages[2].unverified);
        assert!(!out.messages[2].me);
    }

    #[test]
    fn the_thread_read_refuses_in_order_and_passes_a_404_as_none() {
        let h = fake(Err(NOT_FOUND));
        assert_eq!(thread_with(&cfg(), Some(TOKEN), Some(ICAL), "t1", &h), Err(GONE));
        assert_eq!(thread_with(&cfg(), None, Some(ICAL), T, &h), Err(NOT_SET_UP));
        assert_eq!(thread_with(&cfg(), Some(TOKEN), None, T, &h), Err(GONE));
        assert!(h.seen.lock().unwrap().is_empty());
        assert_eq!(thread_with(&cfg(), Some(TOKEN), Some(ICAL), T, &h), Err(NOT_FOUND));
        let other = fake(Ok(serde_json::to_vec(&json!({ "k": "other", "t": T, "messages": [{ "from": "A", "text": "x" }] })).unwrap()));
        assert_eq!(thread_with(&cfg(), Some(TOKEN), Some(ICAL), T, &other), Err(NOT_FOUND));
        let junk = fake(Ok(b"not json".to_vec()));
        assert_eq!(thread_with(&cfg(), Some(TOKEN), Some(ICAL), T, &junk), Err(FAILED));
    }

    #[test]
    fn the_brief_and_health_reads_keep_failed_for_a_404() {
        assert_eq!(brief::not_found_is_failed(NOT_FOUND), FAILED);
        assert_eq!(brief::not_found_is_failed("forbidden"), "forbidden");
    }

    #[test]
    fn digest_fields_are_checked_against_closed_sets_and_capped() {
        let d = shape_digest(&json!({
            "why": "to go over the answers https://x.example", "whySource": "calendly",
            "openItems": (0..9).map(|i| json!({ "title": format!("Item {i}"), "detail": "d", "owner": "you", "status": if i == 0 { "nope" } else { "ask" }, "statusLabel": "Ask them" })).collect::<Vec<_>>(),
            "stands": [{ "step": "Estimate", "state": "done", "when": "2026-10-27" }, { "step": "Bad", "state": "later" }, { "step": "Sign", "state": "wait", "when": "2026-13-01" }],
            "files": [{ "name": "Plan.xlsx", "when": "2026-11-25T10:00:00Z" }, { "when": "2026-11-25T10:00:00Z" }]
        })).unwrap();
        assert_eq!(d.why.as_deref(), Some("to go over the answers"));
        assert_eq!(d.why_source, Some("calendly"));
        assert_eq!(d.open_items.len(), MAX_OPEN_ITEMS);
        assert_eq!(d.open_items[0].status, None);
        assert_eq!(d.open_items[1].status, Some("ask"));
        assert_eq!(d.stands.len(), 2);
        assert_eq!(d.stands[1].when, None);
        assert_eq!(d.files.len(), 1);
        assert!(shape_digest(&json!(null)).is_none());
        assert_eq!(shape_digest(&json!({})).unwrap().open_items.len(), 0);
    }

    #[test]
    fn header_series_overlap_progress_and_followups_shape() {
        assert_eq!(shape_header(&json!({ "name": "Dana Example", "role": "Controller", "company": null })), Some(HeaderOut { name: "Dana Example".into(), role: Some("Controller".into()), company: None }));
        assert!(shape_header(&json!({ "role": "x" })).is_none());
        assert_eq!(shape_series(&json!({ "recurring": true, "previousStart": "2026-12-03T16:30:00Z" })).unwrap().previous_start.as_deref(), Some("2026-12-03T16:30:00Z"));
        assert!(shape_series(&json!({ "recurring": "yes" })).is_none());
        let o = shape_overlap(&json!([{ "title": "A", "start": "2026-12-10T16:00:00Z", "end": "2026-12-10T17:00:00Z" }, { "title": "B", "start": "bad", "end": "2026-12-10T17:00:00Z" }, 1, 2, 3, 4]));
        assert_eq!(o.len(), 1);
        assert_eq!(shape_progress(&json!({ "phase": "mail", "threads": 500, "messages": 17 })), Some(ProgressOut { phase: "mail", threads: 99, messages: 17 }));
        assert!(shape_progress(&json!({ "phase": "other" })).is_none());
        let f = shape_followups(&json!({ "krisp": "ready", "summary": ["One", 2, "Two"], "suggestions": [
            { "id": "k:abc:0", "title": "Send the estimate", "dueWords": "by Friday", "due": "2026-12-11", "mine": true, "source": "krisp", "quote": "q" },
            { "id": "bad id!", "title": "x", "source": "krisp" },
            { "id": "b:t0123456789abcdef:1", "title": "y", "source": "mail" }
        ]})).unwrap();
        assert_eq!(f.summary, vec!["One", "Two"]);
        assert_eq!(f.suggestions.len(), 1);
        assert_eq!(f.suggestions[0].due.as_deref(), Some("2026-12-11"));
        assert!(shape_followups(&json!({ "krisp": "soon" })).is_none());
    }

    #[test]
    fn an_old_answer_still_shapes_and_a_new_one_carries_every_field() {
        let cfg = cfg();
        let old = json!({ "k": "k", "state": "ready", "items": [{ "source": "mail", "kind": "thread", "title": "Old thread" }] });
        let (out, _) = brief::shape_answer(&old, "k", &cfg, 1).unwrap();
        assert!(out.header.is_none() && out.digest.is_none() && out.series.is_none() && out.followups.is_none() && out.overlap.is_empty());
        assert_eq!(out.items[0].thread, None);
        let new = json!({ "k": "k", "state": "ready", "unknownField": { "x": 1 },
            "header": { "name": "Dana Example" }, "digest": { "why": "w" }, "series": { "recurring": false },
            "overlap": [{ "title": "A", "start": "2026-12-10T16:00:00Z", "end": "2026-12-10T17:00:00Z" }],
            "progress": { "phase": "mail", "threads": 2, "messages": 17 },
            "items": [{ "source": "mail", "kind": "thread", "title": "New", "thread": T, "messages": 16 }, { "source": "chat", "kind": "chat", "title": "Chat", "thread": T, "messages": 3 }, { "source": "mail", "kind": "thread", "title": "Bad", "thread": "t1", "messages": 0 }] });
        let (out, _) = brief::shape_answer(&new, "k", &cfg, 1).unwrap();
        assert_eq!(out.header.unwrap().name, "Dana Example");
        assert_eq!(out.overlap.len(), 1);
        assert!(out.progress.is_none(), "progress only rides a building answer");
        assert_eq!((out.items[0].thread.as_deref(), out.items[0].messages), (Some(T), Some(16)));
        assert_eq!((out.items[1].thread.as_deref(), out.items[1].messages), (None, None));
        assert_eq!((out.items[2].thread.as_deref(), out.items[2].messages), (None, None));
        let building = json!({ "k": "k", "state": "building", "progress": { "phase": "notes", "threads": 2, "messages": 17 } });
        assert_eq!(brief::shape_answer(&building, "k", &cfg, 1).unwrap().0.progress.unwrap().messages, 17);
    }
}
