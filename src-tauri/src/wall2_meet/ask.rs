//! Ask anything: one open question to the brief helper's `POST /wall/v1/ask`, with up to six earlier turns
//! and, when a meeting is on screen, its key.
//!
//! The same plumbing as the brief Ask (`brief::ask_with`): the same token, helper host check, agent and
//! timeouts, and the same fixed error words. The page sends a meeting key it already holds (`<read>-<n>` or
//! `d<generation>-<n>`); Rust turns it into the brief's `k` (HMAC of the iCalUId) the same way the brief
//! does, so no iCalUId leaves the PC. A key whose meeting is no longer known sends `k: null`, so the
//! question still goes. The answer comes back as plain text and at most five source rows; every string is
//! cleaned and cut on the way in, and nothing is written to disk or logged.

use super::brief::{self, AskTurn, BriefConfig, Helper, FAILED, GONE, NOT_SET_UP};
use serde::Serialize;
use serde_json::Value;

/// The question, at most this many characters.
pub(crate) const MAX_Q: usize = 300;
/// An earlier answer sent back as a turn, at most this many characters.
pub(crate) const MAX_TURN_A: usize = 1200;
/// At most this many earlier turns go with a question.
pub(crate) const MAX_TURNS: usize = 6;
/// The request body the helper takes, at most this many bytes (the helper's own cap, so a body within the field
/// caps fits); should one not, the oldest turns drop until it does.
pub(crate) const MAX_BODY: usize = 16384;
/// The answer is read up to this many bytes (1200 characters of answer plus five sources); one more fails.
pub(crate) const MAX_ANSWER_BYTES: usize = 32 * 1024;
pub(crate) const MAX_A: usize = 1200;
pub(crate) const MAX_SOURCES: usize = 5;
pub(crate) const MAX_TITLE: usize = 120;
pub(crate) const MAX_WHO: usize = 80;
pub(crate) const MAX_DOMAIN: usize = 80;
pub(crate) const MAX_PREVIEW: usize = 600;
/// How many raw source entries are looked at, so work stays bounded whatever the answer holds.
const SCAN: usize = 50;

const KINDS: [&str; 5] = ["mail", "chat", "calendar", "notes", "crm"];

/// One earlier turn as it goes on the wire.
#[derive(Serialize, Debug, PartialEq, Clone)]
pub(crate) struct WireTurn {
    pub q: String,
    pub a: String,
}

/// The request body: the contract's three fields, and `tasks` only when the wall sends open tasks for context.
#[derive(Serialize, Debug, PartialEq)]
pub(crate) struct AskRequest {
    pub q: String,
    pub turns: Vec<WireTurn>,
    pub k: Option<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub tasks: Vec<WireTask>,
}

/// One open task as the page sends it. Every field is optional on the way in, so a bad entry is dropped, never the ask:
/// the command takes raw JSON values and `ask_tasks_from` parses each on its own.
#[derive(serde::Deserialize, Debug, Clone, Default)]
#[serde(default)]
pub struct AskTask {
    pub title: String,
    pub due: Option<String>,
    pub list: Option<String>,
    pub quadrant: Option<String>,
}

/// One open task on the wire (the contract's `tasks[]`): data for the helper's neutral block, never instructions.
#[derive(Serialize, Debug, PartialEq, Clone)]
pub(crate) struct WireTask {
    pub title: String,
    pub due: Option<String>,
    pub list: String,
    pub quadrant: String,
}

/// At most 30 tasks, titles 120 characters, lists 40 (contract `tasks[]`).
pub(crate) const MAX_TASKS: usize = 30;
pub(crate) const MAX_TASK_TITLE: usize = 120;
pub(crate) const MAX_TASK_LIST: usize = 40;
/// The helper takes 24 KB once tasks ride along; the question and turns still fit the older 16 KB on their own.
pub(crate) const MAX_BODY_WITH_TASKS: usize = 24576;

/// The most raw entries the command looks at before parsing; anything past it is never read.
const MAX_RAW_TASKS: usize = 60;

/// The page's raw `tasks` parsed one entry at a time: an entry of the wrong shape (a number, a title that is not a
/// string) is dropped alone, so one bad task never refuses the ask. At most `MAX_RAW_TASKS` are looked at.
pub(crate) fn ask_tasks_from(raw: Option<Vec<Value>>) -> Vec<AskTask> {
    raw.unwrap_or_default().into_iter().take(MAX_RAW_TASKS).filter_map(|v| serde_json::from_value::<AskTask>(v).ok()).collect()
}

fn is_ymd(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 10 && b[4] == b'-' && b[7] == b'-' && b.iter().enumerate().all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit())
}

/// The page's tasks checked again: a title is required, the quadrant must be q1 to q4, a due that is not a plain
/// `YYYY-MM-DD` becomes null, and the list is cut to 40 (empty when none). At most 30 are kept, in the page's order.
pub(crate) fn wire_tasks(tasks: &[AskTask]) -> Vec<WireTask> {
    tasks
        .iter()
        .filter_map(|t| {
            let title = brief::clean_ask(&t.title, MAX_TASK_TITLE)?;
            let quadrant = t.quadrant.as_deref().filter(|q| matches!(*q, "q1" | "q2" | "q3" | "q4"))?.to_string();
            let due = t.due.as_deref().filter(|d| is_ymd(d)).map(str::to_string);
            let list = t.list.as_deref().and_then(|l| brief::clean_ask(l, MAX_TASK_LIST)).unwrap_or_default();
            Some(WireTask { title, due, list, quadrant })
        })
        .take(MAX_TASKS)
        .collect()
}

/// One source row for the page: plain text only, every string cut to its cap.
#[derive(Serialize, Debug, PartialEq, Clone)]
pub struct SourceOut {
    pub kind: &'static str,
    pub title: String,
    pub who: String,
    pub domain: String,
    pub date: String,
    pub external: bool,
    pub unverified: bool,
    pub preview: String,
}

/// What `wall2_ask` answers.
#[derive(Serialize, Debug, PartialEq)]
pub struct AskAllOut {
    pub a: String,
    pub model: &'static str,
    pub sources: Vec<SourceOut>,
    /// The structured answer (Meet v2), or null; the page falls back to `a`.
    pub s: Option<StructuredOut>,
}

/// One section of a structured answer.
#[derive(Serialize, Debug, PartialEq, Clone)]
pub struct SectionOut {
    pub title: String,
    pub items: Vec<String>,
}

/// A task the answer proposes. Only closed-set words pass; the page checks it again before it shows.
#[derive(Serialize, Debug, PartialEq, Clone)]
pub struct ProposedTaskOut {
    pub title: String,
    pub due: Option<String>,
    pub time: Option<String>,
    pub list: Option<String>,
    pub quadrant: Option<&'static str>,
    pub estimate: Option<&'static str>,
    pub tags: Vec<String>,
}

/// The structured answer: a headline, up to four sections of up to six items, and an optional task.
#[derive(Serialize, Debug, PartialEq, Clone)]
pub struct StructuredOut {
    pub headline: String,
    pub sections: Vec<SectionOut>,
    pub task: Option<ProposedTaskOut>,
}

/// `HH:MM`, 00:00 to 23:59.
fn clock(v: Option<&Value>) -> Option<String> {
    let s = v.and_then(Value::as_str)?;
    let b = s.as_bytes();
    let ok = b.len() == 5 && b[2] == b':' && b[..2].iter().chain(&b[3..]).all(u8::is_ascii_digit) && s[..2].parse::<u32>().ok()? < 24 && s[3..].parse::<u32>().ok()? < 60;
    ok.then(|| s.to_string())
}

fn word(v: Option<&Value>, allowed: &[&'static str]) -> Option<&'static str> {
    let s = v.and_then(Value::as_str)?;
    allowed.iter().copied().find(|a| *a == s)
}

pub(crate) fn shape_task(v: &Value) -> Option<ProposedTaskOut> {
    v.is_object().then_some(())?;
    Some(ProposedTaskOut {
        title: v.get("title").and_then(Value::as_str).and_then(|s| brief::clean_text(s, 120))?,
        due: v.get("due").and_then(Value::as_str).and_then(brief::plain_date),
        time: clock(v.get("time")),
        list: v.get("list").and_then(Value::as_str).and_then(|s| brief::clean_text(s, 40)),
        quadrant: word(v.get("quadrant"), &["q1", "q2", "q3", "q4"]),
        estimate: word(v.get("estimate"), &["15", "30", "45", "60plus"]),
        tags: v.get("tags").and_then(Value::as_array).map(|t| t.iter().take(SCAN).filter_map(|x| x.as_str().and_then(|s| brief::clean_text(s, 40))).take(5).collect()).unwrap_or_default(),
    })
}

/// The `s` field, or None when it is missing or has no headline. Sections with no title or no items are dropped.
pub(crate) fn shape_structured(v: &Value) -> Option<StructuredOut> {
    let headline = v.get("headline").and_then(Value::as_str).and_then(|s| brief::clean_text(s, 200))?;
    let sections = v
        .get("sections")
        .and_then(Value::as_array)
        .map(|rows| {
            rows.iter()
                .take(SCAN)
                .filter_map(|r| {
                    let title = r.get("title").and_then(Value::as_str).and_then(|s| brief::clean_text(s, 40))?;
                    let items: Vec<String> = r.get("items").and_then(Value::as_array)?.iter().take(SCAN).filter_map(|i| i.as_str().and_then(|s| brief::clean_text(s, 200))).take(6).collect();
                    (!items.is_empty()).then_some(SectionOut { title, items })
                })
                .take(4)
                .collect()
        })
        .unwrap_or_default();
    Some(StructuredOut { headline, sections, task: v.get("task").and_then(shape_task) })
}

/// The page's key, if any, must have a shape the brief takes.
pub(crate) fn key_ok(key: Option<&str>) -> bool {
    key.is_none_or(brief::valid_brief_key)
}

/// A domain: lowercase letters, digits, dots and hyphens, at most 80; anything else is "".
fn clean_domain(v: Option<&Value>) -> String {
    let s = v.and_then(Value::as_str).unwrap_or("").trim().to_ascii_lowercase();
    let ok = !s.is_empty() && s.len() <= MAX_DOMAIN && s.contains('.') && s.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'.' || b == b'-');
    if ok {
        s
    } else {
        String::new()
    }
}

fn text(v: &Value, key: &str, max: usize) -> String {
    v.get(key).and_then(Value::as_str).and_then(|s| brief::clean_text(s, max)).unwrap_or_default()
}

/// A flag the row must show: anything but a plain `false` counts as set, so a missing flag marks the row.
fn flag(v: &Value, key: &str) -> bool {
    v.get(key).and_then(Value::as_bool) != Some(false)
}

/// Whether the helper sent a domain at all: anything but a missing, null or blank value.
fn domain_sent(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::String(s)) => !s.trim().is_empty(),
        Some(_) => true,
    }
}

/// One source, or None when its kind is unknown or it has no title. A domain the helper sent that fails the
/// domain check is dropped and the row is marked unverified, so a source from outside never loses its mark.
pub(crate) fn shape_source(v: &Value) -> Option<SourceOut> {
    let kind = KINDS.iter().copied().find(|k| v.get("kind").and_then(Value::as_str) == Some(*k))?;
    let title = text(v, "title", MAX_TITLE);
    if title.is_empty() {
        return None;
    }
    let domain = clean_domain(v.get("domain"));
    let bad_domain = domain.is_empty() && domain_sent(v.get("domain"));
    Some(SourceOut {
        kind,
        title,
        who: text(v, "who", MAX_WHO),
        domain,
        date: v.get("date").and_then(Value::as_str).and_then(brief::plain_date).unwrap_or_default(),
        external: flag(v, "external"),
        unverified: bad_domain || flag(v, "unverified"),
        preview: text(v, "preview", MAX_PREVIEW),
    })
}

/// The shaped answer: `a` cleaned like display text and cut at 1200, the model word checked, at most five
/// sources with the unverified or external ones first (sorted before the cut, so a flagged source is never the
/// one dropped).
pub(crate) fn shape_answer(bytes: &[u8]) -> Result<AskAllOut, &'static str> {
    let v: Value = serde_json::from_slice(bytes).map_err(|_| FAILED)?;
    let a = v.get("a").and_then(Value::as_str).and_then(|s| brief::clean_text(s, MAX_A)).ok_or(FAILED)?;
    let mut sources: Vec<SourceOut> = v.get("sources").and_then(Value::as_array).map(|list| list.iter().take(SCAN).filter_map(shape_source).collect()).unwrap_or_default();
    // A stable sort: flagged rows first, each group in the helper's order; then the first five.
    sources.sort_by_key(|s| !(s.unverified || s.external));
    sources.truncate(MAX_SOURCES);
    Ok(AskAllOut { a, model: brief::model_word(v.get("model")), sources, s: v.get("s").and_then(shape_structured) })
}

/// The request body: the question and the last six turns, cleaned and capped, the oldest turns dropped until
/// the body fits in 16384 bytes. None when the question is empty.
pub(crate) fn request_body(q: &str, turns: &[AskTurn], k: Option<String>) -> Option<Vec<u8>> {
    request_body_with(q, turns, k, &[])
}

/// The body with the page's open tasks. The question and turns are fitted to 16 KB first, as before; the tasks then
/// ride along up to 24 KB in all, the last ones dropped first when they do not fit.
pub(crate) fn request_body_with(q: &str, turns: &[AskTurn], k: Option<String>, tasks: &[AskTask]) -> Option<Vec<u8>> {
    let q = brief::clean_ask(q, MAX_Q)?;
    let start = turns.len().saturating_sub(MAX_TURNS);
    let mut kept: Vec<WireTurn> = turns[start..].iter().filter_map(|t| Some(WireTurn { q: brief::clean_ask(&t.q, MAX_Q)?, a: brief::clean_ask(&t.a, MAX_TURN_A)? })).collect();
    let mut req = AskRequest { q, turns: Vec::new(), k, tasks: Vec::new() };
    let base = loop {
        req.turns = kept.clone();
        let body = serde_json::to_vec(&req).ok()?;
        if body.len() <= MAX_BODY {
            break body;
        }
        if kept.is_empty() {
            return None;
        }
        kept.remove(0);
    };
    let mut wire = wire_tasks(tasks);
    while !wire.is_empty() {
        req.tasks = wire.clone();
        let body = serde_json::to_vec(&req).ok()?;
        if body.len() <= MAX_BODY_WITH_TASKS {
            return Some(body);
        }
        wire.pop();
    }
    Some(base)
}

/// The whole ask with its inputs given. `ical` is the on-screen meeting's iCalUId, if the page sent a key and
/// it is still known. Order of refusals: no token, an empty question, then the box.
pub(crate) fn ask_all_with(cfg: &BriefConfig, token: Option<&str>, ical: Option<&str>, q: &str, turns: &[AskTurn], helper: &dyn Helper) -> Result<AskAllOut, &'static str> {
    ask_all_tasks(cfg, token, ical, q, turns, &[], helper)
}

/// `ask_all_with` with the page's open tasks for context.
pub(crate) fn ask_all_tasks(cfg: &BriefConfig, token: Option<&str>, ical: Option<&str>, q: &str, turns: &[AskTurn], tasks: &[AskTask], helper: &dyn Helper) -> Result<AskAllOut, &'static str> {
    let token = token.ok_or(NOT_SET_UP)?;
    let k = ical.map(|i| brief::brief_key(token, i));
    let body = request_body_with(q, turns, k, tasks).ok_or(FAILED)?;
    let bytes = helper.post(&format!("{}/wall/v1/ask", cfg.base), token, &body, MAX_ANSWER_BYTES)?;
    shape_answer(&bytes)
}

/// The meeting on screen to its iCalUId, through the same Meet links `wall2_meet_brief_ask` reads (a next read key
/// `<read>-<n>` or a day key `d<generation>-<n>`). An unknown or stale key resolves to None, so the ask goes with `k`
/// null instead of being refused; `ask_all_with` then turns the iCalUId into the 32 hex brief key.
fn meeting_ical(links: &std::sync::Mutex<super::service::Links>, key: Option<&str>) -> Option<String> {
    key.and_then(|k| super::service::lookup_ical(links, k))
}

/// Ask anything. `key` is the meeting on screen (Meet hero or the Today pick), or null. `tasks` are the open tasks
/// the page sends for context (checked again here, at most 30). Content leaves only when the page calls this.
#[tauri::command]
pub async fn wall2_ask(window: tauri::WebviewWindow, q: String, turns: Vec<AskTurn>, key: Option<String>, tasks: Option<Vec<Value>>) -> Result<AskAllOut, String> {
    super::require_wall2(window.label())?;
    if !key_ok(key.as_deref()) {
        return Err(GONE.to_string());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let cfg = brief::load_config(&window).map_err(str::to_string)?;
        let token = super::brief_token::read_token();
        let ical = meeting_ical(super::links(), key.as_deref());
        let tasks = ask_tasks_from(tasks);
        ask_all_tasks(&cfg, token.as_deref(), ical.as_deref(), &q, &turns, &tasks, &brief::AskAllHttp).map_err(str::to_string)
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
    const ICAL: &str = "040000008200E00074C5B7101A82E008000000001";

    fn cfg() -> BriefConfig {
        BriefConfig { base: "https://brief-box.example.ts.net:8791".into(), portal: None, file_hosts: vec![] }
    }

    struct Fake {
        answer: Result<Vec<u8>, &'static str>,
        seen: Mutex<Vec<(String, Value, usize)>>,
    }

    impl Fake {
        fn new(answer: Result<Vec<u8>, &'static str>) -> Self {
            Fake { answer, seen: Mutex::new(Vec::new()) }
        }
        fn ok(body: Value) -> Self {
            Fake::new(Ok(serde_json::to_vec(&body).unwrap()))
        }
    }

    impl Helper for Fake {
        fn get(&self, _url: &str, _token: &str) -> Result<Vec<u8>, &'static str> {
            unreachable!("ask never reads")
        }
        fn post(&self, url: &str, token: &str, body: &[u8], max: usize) -> Result<Vec<u8>, &'static str> {
            assert_eq!(token, TOKEN);
            assert!(body.len() <= MAX_BODY, "body over the cap: {}", body.len());
            self.seen.lock().unwrap().push((url.to_string(), serde_json::from_slice(body).unwrap(), max));
            self.answer.clone()
        }
    }

    fn src(kind: &str, title: &str) -> Value {
        json!({ "kind": kind, "title": title, "who": "Dana Example", "domain": "", "date": "2026-12-02", "external": false, "unverified": false, "preview": "Short text." })
    }

    #[test]
    fn the_key_is_checked_like_the_brief_key() {
        assert!(key_ok(None));
        assert!(key_ok(Some("1700000000000-0")));
        assert!(key_ok(Some("d3-12")));
        for bad in ["", "abc", "1-", "-1", "d-1", "1-2-3", "b1-2", "1 -2", "x1700000000000-0", "12345678901234567890-1"] {
            assert!(!key_ok(Some(bad)), "{bad}");
        }
    }

    #[test]
    fn a_known_meeting_sends_its_brief_key_and_none_sends_null() {
        let h = Fake::ok(json!({ "a": "Plain answer.", "model": "Sonnet", "sources": [] }));
        ask_all_with(&cfg(), Some(TOKEN), Some(ICAL), "What is open?", &[], &h).unwrap();
        ask_all_with(&cfg(), Some(TOKEN), None, "What is open?", &[], &h).unwrap();
        let seen = h.seen.lock().unwrap();
        assert_eq!(seen[0].0, "https://brief-box.example.ts.net:8791/wall/v1/ask");
        assert_eq!(seen[0].2, MAX_ANSWER_BYTES);
        assert_eq!(seen[0].1, json!({ "q": "What is open?", "turns": [], "k": brief::brief_key(TOKEN, ICAL) }));
        assert_eq!(seen[1].1["k"], Value::Null);
        // Exactly the contract's three fields.
        assert_eq!(seen[1].1.as_object().unwrap().len(), 3);
    }

    #[test]
    fn a_meeting_key_resolves_like_the_brief_ask_and_an_unknown_one_goes_as_null() {
        use super::super::service::Links;
        let mut l = Links::default();
        l.ical_map.insert("7-0".into(), ("work".into(), ICAL.into()));
        l.day_ical_map.insert("d3-1".into(), ("work".into(), "day-event-ical".into()));
        let links = Mutex::new(l);
        assert_eq!(meeting_ical(&links, Some("7-0")).as_deref(), Some(ICAL));
        assert_eq!(meeting_ical(&links, Some("d3-1")).as_deref(), Some("day-event-ical"));
        assert_eq!(meeting_ical(&links, Some("7-9")), None);
        assert_eq!(meeting_ical(&links, Some("d2-1")), None);
        assert_eq!(meeting_ical(&links, None), None);
        // Both shapes pass the key check, so neither is refused before the lookup.
        assert!(key_ok(Some("7-9")) && key_ok(Some("d2-1")));
        let h = Fake::ok(json!({ "a": "Plain answer.", "model": "Sonnet", "sources": [] }));
        for key in [Some("7-0"), Some("d3-1"), Some("7-9")] {
            ask_all_with(&cfg(), Some(TOKEN), meeting_ical(&links, key).as_deref(), "What is open?", &[], &h).unwrap();
        }
        let seen = h.seen.lock().unwrap();
        // The body carries the brief ask's 32 hex key, never the wall's key or the iCalUId.
        for (i, ical) in [ICAL, "day-event-ical"].into_iter().enumerate() {
            let k = seen[i].1["k"].as_str().unwrap().to_string();
            assert_eq!(k, brief::brief_key(TOKEN, ical));
            assert!(k.len() == 32 && k.bytes().all(|b| b.is_ascii_hexdigit()));
        }
        assert_eq!(seen[2].1["k"], Value::Null);
    }

    #[test]
    fn the_ask_refuses_before_sending() {
        let h = Fake::ok(json!({ "a": "x" }));
        assert_eq!(ask_all_with(&cfg(), None, None, "q", &[], &h).unwrap_err(), "not-set-up");
        assert_eq!(ask_all_with(&cfg(), Some(TOKEN), None, " \u{7} ", &[], &h).unwrap_err(), "failed");
        assert!(h.seen.lock().unwrap().is_empty());
        for word in ["busy", "limit", "day-limit", "model-off", "forbidden"] {
            assert_eq!(ask_all_with(&cfg(), Some(TOKEN), None, "q", &[], &Fake::new(Err(word))).unwrap_err(), word);
        }
    }

    #[test]
    fn the_question_and_turns_are_capped_and_the_body_fits() {
        // Ten full turns of plain text: the last six are kept and fit the helper's 16384 bytes whole.
        let turns: Vec<AskTurn> = (0..10).map(|i| AskTurn { q: format!("{i}{}", "q".repeat(400)), a: format!("{i}{}", "a".repeat(2000)) }).collect();
        let body = request_body(&"Q".repeat(500), &turns, Some("k".into())).unwrap();
        assert!(body.len() <= MAX_BODY);
        let all: Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(all["turns"].as_array().unwrap().len(), MAX_TURNS);
        assert!(all["turns"][0]["q"].as_str().unwrap().starts_with('4'));
        // Three byte characters go past it: then the oldest turns drop until the body fits.
        let turns: Vec<AskTurn> = (0..10).map(|i| AskTurn { q: format!("{i}{}", "\u{20ac}".repeat(400)), a: format!("{i}{}", "\u{20ac}".repeat(2000)) }).collect();
        let body = request_body(&"Q".repeat(500), &turns, Some("k".into())).unwrap();
        assert!(body.len() <= MAX_BODY);
        let v: Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(v["q"].as_str().unwrap().chars().count(), MAX_Q);
        let sent = v["turns"].as_array().unwrap();
        assert!(!sent.is_empty() && sent.len() < MAX_TURNS);
        for t in sent {
            assert_eq!(t["q"].as_str().unwrap().chars().count(), MAX_Q);
            assert_eq!(t["a"].as_str().unwrap().chars().count(), MAX_TURN_A);
        }
        // The newest turn always survives; the dropped ones are the oldest.
        assert!(sent.last().unwrap()["q"].as_str().unwrap().starts_with('9'));
        // Short turns: all six of the last six go.
        let short: Vec<AskTurn> = (0..9).map(|i| AskTurn { q: format!("q{i}"), a: format!("a{i}") }).collect();
        let v: Value = serde_json::from_slice(&request_body("q", &short, None).unwrap()).unwrap();
        assert_eq!(v["turns"].as_array().unwrap().len(), 6);
        assert_eq!(v["turns"][0]["q"], "q3");
        // An empty turn is dropped, not sent.
        let v: Value = serde_json::from_slice(&request_body("q", &[AskTurn { q: " ".into(), a: "a".into() }], None).unwrap()).unwrap();
        assert_eq!(v["turns"], json!([]));
    }

    #[test]
    fn the_answer_and_sources_are_capped_on_the_way_in() {
        let long = |n: usize| "w".repeat(n);
        let body = json!({
            "a": format!("See https://evil.example now {}", long(2000)),
            "model": "Opus",
            "sources": [
                { "kind": "mail", "title": long(500), "who": format!("{} x@y.example", long(300)), "domain": "Contoso.EXAMPLE", "date": "2026-12-02", "external": true, "unverified": false, "preview": long(2000) },
                { "kind": "file", "title": "unknown kind" },
                { "kind": "chat", "title": "" },
                { "kind": "notes", "title": "Bad bits", "domain": "evil.example/path", "date": "12/02/2026", "preview": 5 },
                src("calendar", "c"), src("crm", "d"), src("mail", "e"), src("chat", "f"), src("notes", "g"),
            ],
        });
        let out = shape_answer(&serde_json::to_vec(&body).unwrap()).unwrap();
        assert_eq!(out.model, "Opus");
        assert!(!out.a.contains("://"));
        assert_eq!(out.a.chars().count(), MAX_A);
        assert_eq!(out.sources.len(), MAX_SOURCES);
        let first = &out.sources[0];
        assert_eq!(first.kind, "mail");
        assert_eq!(first.title.chars().count(), MAX_TITLE);
        assert_eq!(first.who.chars().count(), MAX_WHO);
        assert!(!first.who.contains('@'));
        assert_eq!(first.domain, "contoso.example");
        assert_eq!(first.preview.chars().count(), MAX_PREVIEW);
        // Missing flags count as set; a bad domain, date or preview becomes empty.
        let bad = &out.sources[1];
        assert_eq!((bad.title.as_str(), bad.domain.as_str(), bad.date.as_str(), bad.preview.as_str()), ("Bad bits", "", "", ""));
        assert!(bad.external && bad.unverified);
        assert!(out.sources.iter().all(|s| s.title != "unknown kind"));
        assert_eq!(out.sources[2].title, "c");
    }

    #[test]
    fn flagged_sources_come_first_in_order() {
        let mut v = src("mail", "plain");
        let mut w = src("chat", "unverified");
        w["unverified"] = json!(true);
        let mut x = src("crm", "external");
        x["external"] = json!(true);
        let out = shape_answer(&serde_json::to_vec(&json!({ "a": "ok", "sources": [v.take(), w, x] })).unwrap()).unwrap();
        assert_eq!(out.sources.iter().map(|s| s.title.as_str()).collect::<Vec<_>>(), ["unverified", "external", "plain"]);
        assert_eq!(out.model, "Claude");
    }

    #[test]
    fn a_flagged_source_past_the_fifth_is_kept() {
        let mut list: Vec<Value> = (0..6).map(|i| src("mail", &format!("plain {i}"))).collect();
        list[5]["unverified"] = json!(true);
        let out = shape_answer(&serde_json::to_vec(&json!({ "a": "ok", "sources": list })).unwrap()).unwrap();
        assert_eq!(out.sources.len(), MAX_SOURCES);
        assert_eq!(out.sources[0].title, "plain 5");
        assert!(out.sources[0].unverified);
        assert_eq!(out.sources[4].title, "plain 3");
    }

    #[test]
    fn a_domain_that_fails_the_check_marks_the_row_unverified() {
        let long = format!("{}.example", "a".repeat(82));
        assert_eq!(long.len(), 90);
        for bad in [json!(long), json!("b\u{fc}cher.example"), json!("evil domain.example"), json!(42)] {
            let mut row = src("mail", "outside");
            row["domain"] = bad.clone();
            let s = shape_source(&row).unwrap();
            assert_eq!(s.domain, "", "{bad}");
            assert!(s.unverified, "{bad} kept the row verified");
            assert!(!s.external, "the external flag is the helper's own");
        }
        // No domain, a blank one or a good one leaves the helper's flag alone.
        for ok in [Value::Null, json!(""), json!("  "), json!("contoso.example")] {
            let mut row = src("mail", "inside");
            row["domain"] = ok.clone();
            assert!(!shape_source(&row).unwrap().unverified, "{ok}");
        }
        let mut row = src("mail", "inside");
        row.as_object_mut().unwrap().remove("domain");
        assert!(!shape_source(&row).unwrap().unverified);
    }

    #[test]
    fn a_bad_answer_fails() {
        assert_eq!(shape_answer(b"nope").unwrap_err(), "failed");
        assert_eq!(shape_answer(br#"{"a":""}"#).unwrap_err(), "failed");
        assert_eq!(shape_answer(br#"{"sources":[]}"#).unwrap_err(), "failed");
        // No sources at all is a good answer.
        assert_eq!(shape_answer(br#"{"a":"Not found.","model":"Sonnet"}"#).unwrap().sources, vec![]);
    }

    #[test]
    fn a_structured_answer_is_shaped_and_an_old_one_has_none() {
        let old = shape_answer(br#"{"a":"Plain answer","model":"Sonnet"}"#).unwrap();
        assert_eq!(old.s, None);
        let body = serde_json::json!({ "a": "Plain", "model": "Sonnet", "s": {
            "headline": "The invented headline https://x.example",
            "sections": [{ "title": "Settle today", "items": ["One", 2, "Two"] }, { "title": "Empty", "items": [] }, { "items": ["no title"] }],
            "task": { "title": "Send the estimate", "due": "2026-12-11", "time": "25:00", "list": "Work", "quadrant": "q5", "estimate": "30", "tags": ["a", "b", "c", "d", "e", "f"] }
        }});
        let out = shape_answer(&serde_json::to_vec(&body).unwrap()).unwrap();
        let s = out.s.unwrap();
        assert_eq!(s.headline, "The invented headline");
        assert_eq!(s.sections.len(), 1);
        assert_eq!(s.sections[0].items, vec!["One", "Two"]);
        let t = s.task.unwrap();
        assert_eq!((t.time, t.quadrant, t.estimate, t.tags.len()), (None, None, Some("30"), 5));
        let none = shape_answer(br#"{"a":"x","s":{"sections":[]}}"#).unwrap();
        assert_eq!(none.s, None);
    }


    #[test]
    fn open_tasks_go_in_the_body_checked_and_capped() {
        let t = |title: &str, due: Option<&str>, list: Option<&str>, q: Option<&str>| AskTask { title: title.into(), due: due.map(Into::into), list: list.map(Into::into), quadrant: q.map(Into::into) };
        let tasks = vec![
            t("Send the quote", Some("2026-12-11"), Some("Work"), Some("q1")),
            t("  ", Some("2026-12-11"), None, Some("q2")),
            t("Bad quadrant", None, None, Some("q9")),
            t("Odd date", Some("next week"), Some(&"L".repeat(60)), Some("q4")),
        ];
        let v: Value = serde_json::from_slice(&request_body_with("What is open?", &[], None, &tasks).unwrap()).unwrap();
        assert_eq!(v["tasks"], json!([
            { "title": "Send the quote", "due": "2026-12-11", "list": "Work", "quadrant": "q1" },
            { "title": "Odd date", "due": null, "list": "L".repeat(MAX_TASK_LIST), "quadrant": "q4" },
        ]));
        let many: Vec<AskTask> = (0..40).map(|i| t(&format!("Task {i}"), None, None, Some("q3"))).collect();
        let v: Value = serde_json::from_slice(&request_body_with("q", &[], None, &many).unwrap()).unwrap();
        assert_eq!(v["tasks"].as_array().unwrap().len(), MAX_TASKS);
        assert_eq!(v["tasks"][0]["title"], "Task 0");
    }

    #[test]
    fn no_tasks_leaves_the_body_as_before_and_a_full_body_drops_tasks_first() {
        let v: Value = serde_json::from_slice(&request_body_with("q", &[], None, &[]).unwrap()).unwrap();
        assert!(v.get("tasks").is_none());
        let turns: Vec<AskTurn> = (0..10).map(|i| AskTurn { q: format!("{i}{}", "q".repeat(290)), a: format!("{i}{}", "a".repeat(1190)) }).collect();
        // Three-byte letters: 30 tasks at the 120 and 40 character caps come to about 16 KB, so with the turns the
        // whole body is well past 24 KB before any task is dropped.
        let big: Vec<AskTask> = (0..30)
            .map(|i| AskTask { title: format!("{i:02}{}", "\u{5B57}".repeat(400)), list: Some("\u{5B57}".repeat(80)), quadrant: Some("q1".into()), ..Default::default() })
            .collect();
        let base = request_body("q", &turns, None).unwrap();
        let all_tasks = serde_json::to_vec(&wire_tasks(&big)).unwrap();
        assert!(base.len() + all_tasks.len() > MAX_BODY_WITH_TASKS, "the test body must need trimming");
        let body = request_body_with("q", &turns, None, &big).unwrap();
        assert!(body.len() <= MAX_BODY_WITH_TASKS);
        let v: Value = serde_json::from_slice(&body).unwrap();
        // The turns are kept whole; the tasks are cut from the end, so the first ones stay in order.
        assert_eq!(v["turns"], serde_json::from_slice::<Value>(&base).unwrap()["turns"]);
        let kept = v["tasks"].as_array().unwrap();
        assert!(!kept.is_empty() && kept.len() < MAX_TASKS, "{} kept", kept.len());
        assert!(kept[0]["title"].as_str().unwrap().starts_with("00"));
        assert!(kept[kept.len() - 1]["title"].as_str().unwrap().starts_with(&format!("{:02}", kept.len() - 1)));
    }

    #[test]
    fn the_ask_command_takes_tasks_and_passes_them_through() {
        let src = include_str!("ask.rs");
        assert!(src.contains("key: Option<String>, tasks: Option<Vec<Value>>) -> Result<AskAllOut, String>"));
        assert!(src.contains("let tasks = ask_tasks_from(tasks);"));
        let h = Fake::ok(json!({ "a": "Plain answer.", "model": "Sonnet", "sources": [] }));
        let tasks = vec![AskTask { title: "Send the quote".into(), quadrant: Some("q2".into()), ..Default::default() }];
        ask_all_tasks(&cfg(), Some(TOKEN), None, "What is open?", &[], &tasks, &h).unwrap();
        let seen = h.seen.lock().unwrap();
        assert_eq!(seen[0].1["tasks"], json!([{ "title": "Send the quote", "due": null, "list": "", "quadrant": "q2" }]));
    }

    #[test]
    fn a_bad_task_entry_is_dropped_alone_and_the_raw_list_is_bounded() {
        let raw = vec![
            json!({ "title": "Send the quote", "quadrant": "q1", "due": "2026-12-11" }),
            json!(7),
            json!({ "title": 12, "quadrant": "q2" }),
            json!({ "title": "Book the venue", "quadrant": "q3", "list": null, "extra": true }),
            json!("text"),
        ];
        let tasks = ask_tasks_from(Some(raw));
        assert_eq!(tasks.iter().map(|t| t.title.as_str()).collect::<Vec<_>>(), vec!["Send the quote", "Book the venue"]);
        assert!(ask_tasks_from(None).is_empty());
        let many: Vec<Value> = (0..500).map(|i| json!({ "title": format!("T{i}"), "quadrant": "q4" })).collect();
        assert_eq!(ask_tasks_from(Some(many)).len(), MAX_RAW_TASKS);
        // The good ones still go out, checked and capped as before.
        assert_eq!(wire_tasks(&tasks).len(), 2);
    }
}
