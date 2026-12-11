//! Wall 2 checklist: the leading run of checkbox lines at the top of a task's notes, as AE Tasks reads it.
//!
//! This is a port of AE Tasks' `webapp/static/checklist.js` (`splitChecklist`, `splitMeta`, `ITEM_RE`, `GROUP_RE`): the run is
//! anchored to the top of the notes, `## Name` lines inside it name groups, and a trailing `(due ... · 30m)` on an item is its meta.
//! The port follows the JavaScript exactly, `\r` included: JavaScript's `.` does not match `\r`, so a CRLF item line is not an item,
//! while `GROUP_RE`'s trailing `\s*` eats the `\r` of a heading. `wall2_checklist_cases.json` holds what the real checklist.js makes
//! of each case (written by `wall/scripts/checklist-cases.mjs`), and the tests check this port against it.
//!
//! The notes text never reaches the web view. The board read gets only `{done, total}`; the pop-out gets each item's text (meta
//! stripped, capped, with no control or invisible character), its state, depth and group, and hashes it sends back with a tick.
//!
//! A tick reads the task again, checks the hash of the whole checklist block and of the one line (both with every checkbox masked,
//! so a retry after a tick that landed finds "already in that state" instead of "changed"), flips that one bracket byte in the
//! notes as read (every other byte stays), and PATCHes `{"notes", "expect_updated_at"}`: the task app answers 409 and writes
//! nothing when the task changed after the read.

use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::wall2_feeds::{agent, board_ids, describe, get_json, is_unsafe_char, read_base, read_body, valid_task_id};

/// The task app's own cap on notes (`MAX_NOTES_CHARS` in its server), in characters.
pub(crate) const MAX_NOTES_CHARS: usize = 32768;
/// Characters of item text sent to the page.
const MAX_ITEM_CHARS: usize = 200;
/// Characters of a group name sent to the page.
const MAX_GROUP_CHARS: usize = 60;
/// Items sent to the page; `total` still counts them all, and an index stays the item's place in the whole checklist.
const MAX_ITEMS: usize = 200;
/// Hex digits of a line or block hash (64 bits).
const HASH_HEX: usize = 16;
/// What every tick that no longer matches the notes says.
pub(crate) const CHANGED: &str = "The checklist changed; open it again";
/// What a tick says when the task app took the write but its answer did not show the notes, and a read after it did not show the
/// line in its new state either.
pub(crate) const UNCONFIRMED: &str = "Saved, but could not confirm; open it again";

// Section: the grammar (checklist.js, ported)

/// JavaScript's `\s` (and what `trim` removes): WhiteSpace and LineTerminator. Unlike Rust's `is_whitespace`, it holds U+FEFF
/// and not U+0085.
fn js_space(c: char) -> bool {
    matches!(c, '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'..='\u{200a}' | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}')
}

/// The characters JavaScript's `.` does not match (no `s` flag).
fn js_line_end(c: char) -> bool {
    matches!(c, '\n' | '\r' | '\u{2028}' | '\u{2029}')
}

fn js_trim(s: &str) -> &str {
    s.trim_matches(js_space)
}

/// `ITEM_RE = /^(\s*)[-*]\s+\[([ xX])\]\s?(.*)$/` on one line. Returns the lead (`\s*`), the state character, its byte offset in
/// the line, and the text (`(.*)`).
fn item_match(line: &str) -> Option<(&str, char, usize, &str)> {
    let lead_end = line.find(|c: char| !js_space(c)).unwrap_or(line.len());
    let lead = &line[..lead_end];
    let bullet = line[lead_end..].chars().next()?;
    if bullet != '-' && bullet != '*' {
        return None;
    }
    let after_bullet = lead_end + 1;
    let gap = line[after_bullet..].find(|c: char| !js_space(c)).map(|n| after_bullet + n)?;
    if gap == after_bullet || line.as_bytes()[gap] != b'[' {
        return None;
    }
    let state_at = gap + 1;
    let state = line[state_at..].chars().next()?;
    if !matches!(state, ' ' | 'x' | 'X') || line.as_bytes().get(state_at + 1) != Some(&b']') {
        return None;
    }
    let z = &line[state_at + 2..];
    // `\s?(.*)$`: the optional space is taken when it leaves a text `.` can match; otherwise the whole rest must be that text.
    let mut chars = z.chars();
    if let Some(first) = chars.next() {
        if js_space(first) && !chars.as_str().chars().any(js_line_end) {
            return Some((lead, state, state_at, chars.as_str()));
        }
    }
    (!z.chars().any(js_line_end)).then_some((lead, state, state_at, z))
}

/// `GROUP_RE = /^\s*##\s+([^#].*?)\s*$/` on one line: the captured name, untrimmed.
fn group_match(line: &str) -> Option<String> {
    let start = line.find(|c: char| !js_space(c)).unwrap_or(line.len());
    let after = line[start..].strip_prefix("##")?;
    let run: Vec<char> = after.chars().take_while(|c| js_space(*c)).collect();
    if run.is_empty() {
        return None;
    }
    let run_bytes: usize = run.iter().map(|c| c.len_utf8()).sum();
    let tail = &after[run_bytes..];
    // `\s+` gives back one space at a time; at each length the next character opens the name, and the lazy `.*?` then ends where
    // only whitespace is left, which fails when that stretch holds a character `.` cannot match.
    for k in (1..=run.len()).rev() {
        let mut name = String::new();
        let t: String;
        if k == run.len() {
            let mut cs = tail.chars();
            let Some(c) = cs.next() else { continue };
            if c == '#' {
                continue;
            }
            name.push(c);
            t = cs.as_str().to_string();
        } else {
            name.push(run[k]);
            t = run[k + 1..].iter().collect::<String>() + tail;
        }
        let a = t.trim_end_matches(js_space);
        if a.chars().any(js_line_end) {
            continue;
        }
        name.push_str(a);
        return Some(name);
    }
    None
}

/// `DUE_RE = /^due\s+(\d{4}-\d{2}-\d{2})(?:[ T](\d{1,2}:\d{2}))?$/i`: the date and the time, when there is one.
fn due_match(part: &str) -> Option<(&str, Option<&str>)> {
    let head = part.get(..3)?;
    if !head.eq_ignore_ascii_case("due") {
        return None;
    }
    let rest = &part[3..];
    let body_at = rest.find(|c: char| !js_space(c))?;
    if body_at == 0 {
        return None;
    }
    let body = &rest[body_at..];
    let digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    let date = body.get(..10).filter(|d| d.is_ascii())?;
    let b = date.as_bytes();
    if !(digits(&date[..4]) && b[4] == b'-' && digits(&date[5..7]) && b[7] == b'-' && digits(&date[8..10])) {
        return None;
    }
    let tail = &body[10..];
    if tail.is_empty() {
        return Some((date, None));
    }
    let sep = tail.as_bytes()[0];
    if !matches!(sep, b' ' | b'T' | b't') {
        return None;
    }
    let time = &tail[1..];
    let (h, m) = time.split_once(':')?;
    ((h.len() == 1 || h.len() == 2) && digits(h) && m.len() == 2 && digits(m)).then_some((date, Some(time)))
}

/// checklist.js `realDate`: the date exists (as `new Date(y, m - 1, d)` reads it, so years 0 to 99 never match) and the time is a
/// real minute.
fn real_date(ymd: &str, time: Option<&str>) -> bool {
    let n = |s: &str| s.parse::<i64>().unwrap_or(-1);
    let (y, m, d) = (n(&ymd[..4]), n(&ymd[5..7]), n(&ymd[8..10]));
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) || (0..=99).contains(&y) {
        return false;
    }
    let leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
    let days = match m {
        2 if leap => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        _ => 31,
    };
    if d > days {
        return false;
    }
    match time {
        None => true,
        Some(t) => {
            let (h, mm) = t.split_once(':').unwrap_or(("", ""));
            (0..=23).contains(&n(h)) && (0..=59).contains(&n(mm))
        }
    }
}

/// One item's text with a trailing `(due ... · 30m)` taken off, and the due and estimate it held (checklist.js `splitMeta`).
/// All or nothing: a parenthetical with any part that is not ours stays in the text.
fn split_meta(text: &str) -> (String, Option<String>, Option<String>) {
    let plain = || (text.to_string(), None, None);
    // `META_RE = /\s*\(([^()]*)\)\s*$/`: the last character before trailing whitespace is `)`, the nearest paren before it is `(`,
    // and the match starts where the whitespace before that `(` starts.
    let body = text.trim_end_matches(js_space);
    let Some(inner_end) = body.strip_suffix(')').map(str::len) else { return plain() };
    let Some(open) = body[..inner_end].rfind(['(', ')']) else { return plain() };
    if body.as_bytes()[open] != b'(' {
        return plain();
    }
    let inner = &body[open + 1..inner_end];
    let start = body[..open].trim_end_matches(js_space).len();
    let parts: Vec<&str> = inner.split('\u{b7}').map(js_trim).filter(|p| !p.is_empty()).collect();
    if parts.is_empty() {
        return plain();
    }
    let (mut due, mut est): (Option<String>, Option<String>) = (None, None);
    for part in parts {
        if let Some((date, time)) = due_match(part) {
            if due.is_some() || !real_date(date, time) {
                return plain();
            }
            due = Some(match time {
                Some(t) => format!("{date}T{}{t}", if t.len() == 4 { "0" } else { "" }),
                None => date.to_string(),
            });
            continue;
        }
        if matches!(part, "15m" | "30m" | "45m" | "60m+" | "1h" | "2h") {
            if est.is_some() {
                return plain();
            }
            est = Some(match part {
                "60m+" => "60plus".to_string(),
                "1h" => "60".to_string(),
                "2h" => "120".to_string(),
                p => p[..p.len() - 1].to_string(),
            });
            continue;
        }
        return plain();
    }
    (text[..start].to_string(), due, est)
}

/// One checklist item as checklist.js reads it, with where its line sits in the notes.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Item {
    pub done: bool,
    pub text: String,
    pub due: Option<String>,
    pub estimate: Option<String>,
    pub group: Option<String>,
    /// How many `## Group` headings come before the item (0 before the first): two groups of one name stay two folds.
    pub fold: u32,
    pub depth: u8,
    /// Byte range of the item's line in the notes (without its `\n`).
    line: (usize, usize),
    /// Byte offset in the notes of the state character between the brackets.
    mark: usize,
}

/// A split checklist: the items, the byte offset where the block ends (the start of the line that ended the run), and the rest.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Split {
    pub items: Vec<Item>,
    block_end: usize,
    rest_start: usize,
}

/// checklist.js `splitChecklist`.
pub(crate) fn split_checklist(notes: &str) -> Split {
    let mut lines: Vec<(usize, &str)> = Vec::new();
    let mut at = 0;
    for line in notes.split('\n') {
        lines.push((at, line));
        at += line.len() + 1;
    }
    // For each line, the next line after it that is not blank (checklist.js looks it up with `slice(i + 1).find`).
    let mut next_full: Vec<Option<usize>> = vec![None; lines.len()];
    let mut seen = None;
    for i in (0..lines.len()).rev() {
        next_full[i] = seen;
        if !js_trim(lines[i].1).is_empty() {
            seen = Some(i);
        }
    }
    let mut items = Vec::new();
    let mut group: Option<String> = None;
    let mut fold = 0u32;
    let mut i = 0;
    while i < lines.len() {
        let (start, line) = lines[i];
        if js_trim(line).is_empty() {
            let next = next_full[i].map(|n| lines[n].1);
            if !items.is_empty() && next.is_some_and(|l| item_match(l).is_some() || group_match(l).is_some()) {
                i += 1;
                continue;
            }
            break;
        }
        if let Some(head) = group_match(line) {
            if !head.trim_end_matches(js_space).ends_with('#') {
                let next = next_full[i].map(|n| lines[n].1);
                if !next.is_some_and(|l| item_match(l).is_some()) {
                    break;
                }
                group = Some(js_trim(&head).to_string());
                fold += 1;
                i += 1;
                continue;
            }
        }
        let Some((lead, state, state_at, text)) = item_match(line) else { break };
        let (text, due, estimate) = split_meta(js_trim(text));
        let width: usize = lead.chars().map(|c| if c == '\t' { 2 } else { c.len_utf16() }).sum();
        items.push(Item {
            done: state != ' ',
            text: js_trim(&text).to_string(),
            due,
            estimate,
            group: group.clone(),
            fold,
            depth: (width / 2).min(4) as u8,
            line: (start, start + line.len()),
            mark: start + state_at,
        });
        i += 1;
    }
    let block_end = lines.get(i).map_or(notes.len(), |(s, _)| *s);
    // `rest` drops leading empty lines (`replace(/^\n+/, '')`).
    let rest_start = block_end + notes[block_end..].bytes().take_while(|b| *b == b'\n').count();
    Split { items, block_end, rest_start }
}

impl Split {
    pub(crate) fn rest<'a>(&self, notes: &'a str) -> &'a str {
        &notes[self.rest_start.min(notes.len())..]
    }
    pub(crate) fn done(&self) -> u32 {
        self.items.iter().filter(|i| i.done).count() as u32
    }
}

// Section: hashes and the flip

fn hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    digest.iter().take(HASH_HEX / 2).map(|b| format!("{b:02x}")).collect()
}

/// The hash of one item's line, its state character masked: ticking it does not change it.
fn line_hash(notes: &str, item: &Item) -> String {
    let mut line = notes.as_bytes()[item.line.0..item.line.1].to_vec();
    line[item.mark - item.line.0] = b'?';
    hex(&line)
}

/// The hash of the whole checklist block (every line of the run, headings and blank lines included), every state character
/// masked: any change but a tick changes it, so an index that shifted is never ticked.
fn block_hash(notes: &str, split: &Split) -> String {
    let mut block = notes.as_bytes()[..split.block_end].to_vec();
    for item in &split.items {
        block[item.mark] = b'?';
    }
    hex(&block)
}

/// The notes with item `index`'s state byte set to `done` (`x` or a space): one byte, every other byte as it was. The state
/// characters are ASCII, so the text stays valid UTF-8.
fn flip(notes: &str, item: &Item, done: bool) -> String {
    let mut bytes = notes.as_bytes().to_vec();
    bytes[item.mark] = if done { b'x' } else { b' ' };
    String::from_utf8(bytes).unwrap_or_else(|_| notes.to_string())
}

// Section: what the page gets

/// The board read's checklist count; absent when the notes hold no checklist.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct ChecklistCount {
    pub done: u32,
    pub total: u32,
}

/// The count for one task's notes, or None when they hold no checklist.
pub(crate) fn count(notes: &str) -> Option<ChecklistCount> {
    if notes.chars().count() > MAX_NOTES_CHARS {
        return None;
    }
    let split = split_checklist(notes);
    (!split.items.is_empty()).then(|| ChecklistCount { done: split.done(), total: split.items.len() as u32 })
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ChecklistItem {
    /// The item's place in the whole checklist (groups included), which a tick names.
    pub index: u32,
    pub text: String,
    pub done: bool,
    pub depth: u8,
    pub group: Option<String>,
    /// The item's fold: 0 before the first group, then one more for each `## Group` heading.
    pub fold: u32,
    pub line_hash: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ChecklistView {
    pub items: Vec<ChecklistItem>,
    pub block_hash: String,
    pub done: u32,
    pub total: u32,
    /// Set when a tick was saved but the notes the task app kept are not the notes sent.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub warning: Option<String>,
}

/// Text fit for the page: no control or invisible character, at most `max` characters.
fn shown(text: &str, max: usize) -> String {
    text.chars().filter(|c| !is_unsafe_char(*c)).take(max).collect::<String>().trim().to_string()
}

pub(crate) fn view(notes: &str) -> ChecklistView {
    let split = split_checklist(notes);
    let items = split
        .items
        .iter()
        .take(MAX_ITEMS)
        .enumerate()
        .map(|(index, item)| ChecklistItem {
            index: index as u32,
            text: shown(&item.text, MAX_ITEM_CHARS),
            done: item.done,
            depth: item.depth,
            group: item.group.as_deref().map(|g| shown(g, MAX_GROUP_CHARS)),
            fold: item.fold,
            line_hash: line_hash(notes, item),
        })
        .collect();
    ChecklistView { items, block_hash: block_hash(notes, &split), done: split.done(), total: split.items.len() as u32, warning: None }
}

// Section: the fresh read

/// The task object of an answer: at the top, or inside `task`.
fn task_of(answer: &Value) -> &Value {
    match answer.get("task") {
        Some(t) if t.is_object() => t,
        _ => answer,
    }
}

/// What a fresh read must say before the checklist is shown or ticked: an open task (`kind` and `status` present), its notes (a
/// string, or null for none) within the task app's cap, and `updated_at` as the exact string a tick sends back.
fn fresh_notes(answer: &Value) -> Result<(String, String), String> {
    let t = task_of(answer);
    let (Some(kind), Some(status)) = (t.get("kind"), t.get("status")) else {
        return Err("The task app's answer was incomplete".to_string());
    };
    if kind.as_str() != Some("task") || status.as_str() != Some("open") {
        return Err("This task is no longer open".to_string());
    }
    let notes = match t.get("notes") {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Null) => String::new(),
        _ => return Err("The task app's answer was incomplete".to_string()),
    };
    let Some(Value::String(stamp)) = t.get("updated_at") else {
        return Err("The task app's answer was incomplete".to_string());
    };
    if notes.chars().count() > MAX_NOTES_CHARS {
        return Err("These notes are too long to show here".to_string());
    }
    Ok((notes, stamp.clone()))
}

/// The checks before either command, in order: the window, then the id (well formed and in the board's ids, never another read's).
fn check_id(label: &str, id: &str, board: &[String]) -> Result<(), String> {
    crate::wall2_meet::require_wall2(label)?;
    if !valid_task_id(id) || !board.iter().any(|known| known == id) {
        return Err("Unknown task".to_string());
    }
    Ok(())
}

/// A hash the page sent back: 16 lowercase hex digits.
fn valid_hash(h: &str) -> bool {
    h.len() == HASH_HEX && h.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// The one word logged for a refused or failed call: never a title, an id or any notes text.
fn reason_word(err: &str) -> &'static str {
    if err.starts_with("Unknown") {
        "unknown"
    } else if err == CHANGED {
        "changed"
    } else if err == UNCONFIRMED {
        "unconfirmed"
    } else if err.starts_with("The service answered") {
        "refused"
    } else if err == "Could not reach the service" {
        "unreachable"
    } else {
        "failed"
    }
}

fn read_checklist(base: &str, id: &str) -> Result<ChecklistView, String> {
    let (notes, _) = fresh_notes(&get_json(&format!("{base}/api/tasks/{id}"))?)?;
    Ok(view(&notes))
}

/// The checklist of a task the board showed, read fresh: each item's text (meta stripped, capped), state, depth, group and line
/// hash, the block hash, and the counts. No other notes text. Logs fixed words only.
#[tauri::command]
pub async fn wall2_task_checklist(window: tauri::WebviewWindow, app: tauri::AppHandle, id: String) -> Result<ChecklistView, String> {
    crate::wall2_meet::require_wall2(window.label())?;
    let board = board_ids();
    check_id(window.label(), &id, &board)?;
    let base = read_base(&app, "tasksBaseUrl", true)?;
    let out = tauri::async_runtime::spawn_blocking(move || read_checklist(&base, &id))
        .await
        .map_err(|_| "The request did not finish".to_string())?;
    match &out {
        Ok(_) => eprintln!("wall2 task checklist: read"),
        Err(e) => eprintln!("wall2 task checklist: {}", reason_word(e)),
    }
    out
}

// Section: ticking one line

/// What a tick does with a fresh read: refuse unless the block and the line still hash as the page saw them; nothing to write when
/// the item is already in that state; else the new notes.
fn plan_tick(notes: &str, index: u32, line: &str, block: &str, done: bool) -> Result<Option<String>, String> {
    let split = split_checklist(notes);
    if block_hash(notes, &split) != block {
        return Err(CHANGED.to_string());
    }
    let item = split.items.get(index as usize).ok_or_else(|| CHANGED.to_string())?;
    if line_hash(notes, item) != line {
        return Err(CHANGED.to_string());
    }
    Ok((item.done != done).then(|| flip(notes, item, done)))
}

/// The notes a PATCH answer says the task app kept, when it says: a string only. Null, no `notes` key or an answer that is not JSON
/// says nothing, and the tick reads the task again.
fn answer_notes(answer: &Value) -> Option<String> {
    match task_of(answer).get("notes") {
        Some(Value::String(s)) => Some(s.clone()),
        _ => None,
    }
}

/// True when `notes` hold item `index` as a tick left it: the same block and line as before (both hashes mask the state) and the
/// item in the state sent.
fn shows_tick(notes: &str, index: u32, line: &str, block: &str, done: bool) -> bool {
    let split = split_checklist(notes);
    block_hash(notes, &split) == block && split.items.get(index as usize).is_some_and(|item| item.done == done && line_hash(notes, item) == line)
}

/// The checklist as the task app kept it after a tick: `sent` when they match, else the kept notes with a warning.
fn kept_view(kept: &str, sent: &str) -> ChecklistView {
    let mut v = view(kept);
    if kept != sent {
        v.warning = Some("Saved, but the notes changed too".to_string());
    }
    v
}

fn tick(base: &str, id: &str, index: u32, line: &str, block: &str, done: bool) -> Result<ChecklistView, String> {
    let (notes, stamp) = fresh_notes(&get_json(&format!("{base}/api/tasks/{id}"))?)?;
    let Some(sent) = plan_tick(&notes, index, line, block, done)? else {
        return Ok(view(&notes));
    };
    let body = serde_json::json!({"notes": sent, "expect_updated_at": stamp});
    let resp = agent()
        .request("PATCH", &format!("{base}/api/tasks/{id}"))
        .set("Content-Type", "application/json")
        .set("Accept", "application/json")
        .send_string(&body.to_string());
    let resp = match resp {
        Ok(r) => r,
        Err(ureq::Error::Status(409, _)) => return Err(CHANGED.to_string()),
        Err(e) => return Err(describe(e)),
    };
    if resp.status() != 200 {
        return Err(format!("The service answered {}", resp.status()));
    }
    // The task app stores notes as sent (type and length checks only, no strip or normalising), so an answer that echoes them can be
    // compared byte for byte. Its `updated_at` strictly increases per task row, so an edit in the same instant as the read above
    // cannot pass `expect_updated_at`.
    let answer: Value = read_body(resp).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or(Value::Null);
    if let Some(kept) = answer_notes(&answer) {
        return Ok(kept_view(&kept, &sent));
    }
    // No notes in the answer: saved only if a read now shows the line in its new state.
    match get_json(&format!("{base}/api/tasks/{id}")).and_then(|a| fresh_notes(&a)) {
        Ok((kept, _)) if shows_tick(&kept, index, line, block, done) => Ok(kept_view(&kept, &sent)),
        _ => Err(UNCONFIRMED.to_string()),
    }
}

/// Ticks or clears one checklist line of a task the board showed, and returns the checklist as saved (new hashes included, so the
/// next tick needs no new read). `index`, `line_hash` and `block_hash` are what `wall2_task_checklist` (or the last tick) gave.
/// Logs fixed words only.
#[tauri::command]
pub async fn wall2_task_check_line(window: tauri::WebviewWindow, app: tauri::AppHandle, id: String, index: u32, line_hash: String, block_hash: String, done: bool) -> Result<ChecklistView, String> {
    crate::wall2_meet::require_wall2(window.label())?;
    let board = board_ids();
    check_id(window.label(), &id, &board)?;
    if !valid_hash(&line_hash) || !valid_hash(&block_hash) {
        return Err(CHANGED.to_string());
    }
    let base = read_base(&app, "tasksBaseUrl", true)?;
    let out = tauri::async_runtime::spawn_blocking(move || tick(&base, &id, index, &line_hash, &block_hash, done))
        .await
        .map_err(|_| "The request did not finish".to_string())?;
    match &out {
        Ok(_) => eprintln!("wall2 task check-line: ok"),
        Err(e) => eprintln!("wall2 task check-line: {}", reason_word(e)),
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::time::Duration;

    #[test]
    fn commands_check_the_window_first() {
        let src = include_str!("wall2_checklist.rs");
        for command in ["pub async fn wall2_task_checklist(", "pub async fn wall2_task_check_line("] {
            let body = &src[src.find(command).expect("command")..];
            let first = body[body.find('{').expect("body") + 1..].trim_start();
            assert!(first.starts_with("crate::wall2_meet::require_wall2(window.label())?;"), "{command}");
            assert!(first.contains("let board = board_ids();"), "{command} names ids from the board only");
        }
    }

    #[test]
    fn the_port_matches_checklist_js_on_every_case() {
        let cases: Vec<Value> = serde_json::from_str(include_str!("wall2_checklist_cases.json")).unwrap();
        assert!(cases.len() >= 50);
        for case in cases {
            let notes = case["notes"].as_str().unwrap();
            let split = split_checklist(notes);
            let got: Vec<Value> = split
                .items
                .iter()
                .map(|i| json!({"done": i.done, "text": i.text, "due": i.due, "estimate": i.estimate, "group": i.group, "depth": i.depth}))
                .collect();
            assert_eq!(Value::from(got), case["items"], "items of {notes:?}");
            assert_eq!(split.rest(notes), case["rest"].as_str().unwrap(), "rest of {notes:?}");
        }
    }

    #[test]
    fn crlf_notes_hold_no_checklist_as_in_ae() {
        assert_eq!(count("- [ ] a\r\n- [x] b\r\n"), None);
        assert_eq!(count("- [ ] a\n- [x] b\n"), Some(ChecklistCount { done: 1, total: 2 }));
    }

    #[test]
    fn a_flip_changes_one_byte_and_reads_back_flipped() {
        let notes = "  ## Plan  \n- [ ] a (due 2026-09-11 · 30m)\n\t- [X] b ünïcode\n\n- [ ] c\n\nprose - [ ] stays\n";
        let split = split_checklist(notes);
        assert_eq!(split.items.len(), 3);
        for (i, item) in split.items.iter().enumerate() {
            let out = flip(notes, item, !item.done);
            let diff = notes.bytes().zip(out.bytes()).filter(|(a, b)| a != b).count();
            assert_eq!((out.len(), diff), (notes.len(), 1));
            let again = split_checklist(&out);
            for (j, it) in again.items.iter().enumerate() {
                assert_eq!(it.done, if i == j { !split.items[j].done } else { split.items[j].done });
                assert_eq!(it.text, split.items[j].text);
            }
        }
        // Unticking an `X` writes a space; ticking writes a lower-case x.
        assert!(flip(notes, &split.items[1], false).contains("\t- [ ] b"));
        assert!(flip(notes, &split.items[0], true).contains("- [x] a"));
    }

    #[test]
    fn hashes_ignore_ticks_and_see_every_other_change() {
        let notes = "- [ ] a\n## G\n- [ ] b\n\nprose";
        let v = view(notes);
        let ticked = flip(notes, &split_checklist(notes).items[0], true);
        let w = view(&ticked);
        assert_eq!((v.block_hash.clone(), v.items[0].line_hash.clone()), (w.block_hash.clone(), w.items[0].line_hash.clone()));
        assert_eq!(v.items[0].line_hash.len(), 16);
        // Prose below the block is not part of it.
        assert_eq!(view("- [ ] a\n## G\n- [ ] b\n\nother prose").block_hash, v.block_hash);
        assert_ne!(view("- [ ] a\n## H\n- [ ] b\n\nprose").block_hash, v.block_hash);
        assert_ne!(view("- [ ] a!\n## G\n- [ ] b\n\nprose").items[0].line_hash, v.items[0].line_hash);
    }

    #[test]
    fn a_tick_is_refused_when_the_block_or_line_changed_and_skipped_when_already_so() {
        let notes = "## A\n- [ ] same\n## B\n- [ ] same\n- [x] other";
        let v = view(notes);
        // Two equal lines in two groups hash alike, so the block hash is what tells them apart after a shift.
        assert_eq!(v.items[0].line_hash, v.items[1].line_hash);
        let shifted = "## A\n## B\n- [ ] same\n- [x] other";
        let item = &v.items[1];
        assert_eq!(plan_tick(shifted, 0, &item.line_hash, &v.block_hash, true), Err(CHANGED.to_string()));
        // Same block, wrong index or line.
        assert_eq!(plan_tick(notes, 9, &item.line_hash, &v.block_hash, true), Err(CHANGED.to_string()));
        assert_eq!(plan_tick(notes, 2, &item.line_hash, &v.block_hash, true), Err(CHANGED.to_string()));
        // A tick that already landed (a retry after a timeout): nothing to write.
        assert_eq!(plan_tick(notes, 2, &v.items[2].line_hash, &v.block_hash, true), Ok(None));
        let out = plan_tick(notes, 1, &item.line_hash, &v.block_hash, true).unwrap().unwrap();
        assert_eq!(out, "## A\n- [ ] same\n## B\n- [x] same\n- [x] other");
    }

    #[test]
    fn the_page_gets_item_text_only() {
        let notes = "- [ ] call \u{202e}Bob (due 2026-09-11 · 30m)\n## \u{200b}Group\n- [x] b\n\nsecret prose";
        let v = view(notes);
        let sent = serde_json::to_string(&v).unwrap();
        assert!(!sent.contains("secret") && !sent.contains("due") && !sent.contains('\u{202e}') && !sent.contains('\u{200b}'));
        assert_eq!(v.items[0].text, "call Bob");
        assert_eq!(v.items[1].group.as_deref(), Some("Group"));
        assert_eq!((v.done, v.total), (1, 2));
        let long = format!("- [ ] {}", "y".repeat(500));
        assert_eq!(view(&long).items[0].text.chars().count(), MAX_ITEM_CHARS);
        let many: String = (0..250).map(|i| format!("- [ ] {i}\n")).collect();
        let m = view(&many);
        assert_eq!((m.items.len(), m.total, m.items[199].index), (MAX_ITEMS, 250, 199));
    }

    #[test]
    fn a_fresh_read_must_be_an_open_task_with_its_keys() {
        let ok = json!({"task": {"kind": "task", "status": "open", "notes": "- [ ] a", "updated_at": "2026-12-11 10:00:00.123"}});
        assert_eq!(fresh_notes(&ok), Ok(("- [ ] a".to_string(), "2026-12-11 10:00:00.123".to_string())));
        let top = json!({"kind": "task", "status": "open", "notes": null, "updated_at": "x"});
        assert_eq!(fresh_notes(&top), Ok((String::new(), "x".to_string())));
        assert!(fresh_notes(&json!({"kind": "task", "status": "open", "notes": "a"})).is_err(), "no updated_at");
        assert!(fresh_notes(&json!({"kind": "task", "status": "open", "updated_at": "x"})).is_err(), "no notes key");
        assert!(fresh_notes(&json!({"kind": "note", "status": "open", "notes": "", "updated_at": "x"})).is_err());
        assert!(fresh_notes(&json!({"kind": "task", "status": "done", "notes": "", "updated_at": "x"})).is_err());
        assert!(fresh_notes(&json!({"status": "open", "notes": "", "updated_at": "x"})).is_err(), "no kind");
        let big = json!({"kind": "task", "status": "open", "notes": "é".repeat(MAX_NOTES_CHARS + 1), "updated_at": "x"});
        assert!(fresh_notes(&big).is_err());
        let fits = json!({"kind": "task", "status": "open", "notes": "é".repeat(MAX_NOTES_CHARS), "updated_at": "x"});
        assert!(fresh_notes(&fits).is_ok(), "the cap counts characters, not bytes");
    }

    #[test]
    fn ids_come_from_the_board_only_and_hashes_are_checked() {
        let board = vec!["01ABC".to_string()];
        assert!(check_id(crate::WALL2_LABEL, "01ABC", &board).is_ok());
        assert_eq!(check_id(crate::WALL2_LABEL, "01XYZ", &board), Err("Unknown task".to_string()));
        assert_eq!(check_id("main", "01ABC", &board), Err("forbidden".to_string()));
        assert!(valid_hash("0123456789abcdef") && !valid_hash("0123456789ABCDEF") && !valid_hash("abc"));
    }

    /// A server that answers each request in turn from `answers` and hands back each request it read.
    fn server(answers: Vec<(u16, String)>) -> (String, std::sync::mpsc::Receiver<String>) {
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

    fn task_json(notes: &str, stamp: &str) -> String {
        json!({"id": "01ABC", "kind": "task", "status": "open", "notes": notes, "updated_at": stamp}).to_string()
    }

    #[test]
    fn a_tick_reads_fresh_and_patches_one_byte_with_the_stamp() {
        let notes = "- [ ] a\n- [ ] b\r\nprose";
        let v = view("- [ ] a\n- [ ] b\r\nprose");
        let sent = "- [x] a\n- [ ] b\r\nprose";
        let (base, rx) = server(vec![(200, task_json(notes, "2026-12-11T10:00:00.5Z")), (200, task_json(sent, "2026-12-11T10:00:01Z"))]);
        let out = tick(&base, "01ABC", 0, &v.items[0].line_hash, &v.block_hash, true).unwrap();
        assert_eq!((out.done, out.total, out.warning.clone()), (1, 1, None));
        let get = rx.recv().unwrap();
        assert!(get.starts_with("GET /api/tasks/01ABC "));
        let patch = rx.recv().unwrap();
        assert!(patch.starts_with("PATCH /api/tasks/01ABC "));
        let body: Value = serde_json::from_str(&patch[patch.find("\r\n\r\n").unwrap() + 4..]).unwrap();
        assert_eq!(body, json!({"notes": sent, "expect_updated_at": "2026-12-11T10:00:00.5Z"}));
    }

    #[test]
    fn a_tick_that_already_landed_writes_nothing() {
        let notes = "- [x] a\n- [ ] b";
        let v = view("- [ ] a\n- [ ] b");
        let (base, rx) = server(vec![(200, task_json(notes, "s"))]);
        let out = tick(&base, "01ABC", 0, &v.items[0].line_hash, &v.block_hash, true).unwrap();
        assert_eq!(out.done, 1);
        assert!(rx.recv().unwrap().starts_with("GET "));
        assert!(rx.recv_timeout(Duration::from_millis(300)).is_err(), "no PATCH");
    }

    #[test]
    fn a_409_is_the_checklist_changed() {
        let notes = "- [ ] a";
        let v = view(notes);
        let (base, _rx) = server(vec![(200, task_json(notes, "s")), (409, "{\"error\":\"stale\"}".to_string())]);
        assert_eq!(tick(&base, "01ABC", 0, &v.items[0].line_hash, &v.block_hash, true), Err(CHANGED.to_string()));
    }

    #[test]
    fn a_changed_block_is_refused_before_any_write() {
        let v = view("- [ ] a\n- [ ] b");
        let (base, rx) = server(vec![(200, task_json("- [ ] a2\n- [ ] b", "s"))]);
        assert_eq!(tick(&base, "01ABC", 1, &v.items[1].line_hash, &v.block_hash, true), Err(CHANGED.to_string()));
        assert!(rx.recv().unwrap().starts_with("GET "));
        assert!(rx.recv_timeout(Duration::from_millis(300)).is_err(), "no PATCH");
    }

    #[test]
    fn an_answer_with_other_notes_is_saved_with_a_warning() {
        let notes = "- [ ] a";
        let v = view(notes);
        let (base, _rx) = server(vec![(200, task_json(notes, "s")), (200, json!({"task": {"notes": "- [x] a\n- [ ] new"}}).to_string())]);
        let out = tick(&base, "01ABC", 0, &v.items[0].line_hash, &v.block_hash, true).unwrap();
        assert_eq!(out.warning.as_deref(), Some("Saved, but the notes changed too"));
        assert_eq!((out.done, out.total), (1, 2));
    }

    /// One tick against a server that answers the read, the PATCH with `patch_answer`, then a second read with `reread`.
    fn tick_with(patch_answer: &str, reread: (u16, String)) -> (Result<ChecklistView, String>, Vec<String>) {
        let notes = "- [ ] a\n- [ ] b";
        let v = view(notes);
        let (base, rx) = server(vec![(200, task_json(notes, "s")), (200, patch_answer.to_string()), reread]);
        let out = tick(&base, "01ABC", 1, &v.items[1].line_hash, &v.block_hash, true);
        let seen: Vec<String> = rx.try_iter().chain(std::iter::from_fn(|| rx.recv_timeout(Duration::from_millis(300)).ok())).collect();
        (out, seen)
    }

    #[test]
    fn an_answer_without_notes_is_saved_only_when_a_read_shows_the_tick() {
        let ticked = task_json("- [ ] a\n- [x] b", "t");
        for answer in [json!({"task": {"notes": null}}).to_string(), json!({"task": {"id": "01ABC"}}).to_string(), "not json".to_string()] {
            let (out, seen) = tick_with(&answer, (200, ticked.clone()));
            let v = out.unwrap_or_else(|e| panic!("{answer}: {e}"));
            assert_eq!((v.done, v.total, v.warning.clone()), (1, 2, None), "{answer}");
            assert_eq!(seen.len(), 3, "{answer}: read, PATCH, read again");
            assert!(seen[2].starts_with("GET /api/tasks/01ABC "), "{answer}");
        }
        // The read after shows the old state, or fails: never reported as saved.
        let (out, _) = tick_with("not json", (200, task_json("- [ ] a\n- [ ] b", "t")));
        assert_eq!(out, Err(UNCONFIRMED.to_string()));
        let (out, _) = tick_with(&json!({"task": {"notes": null}}).to_string(), (500, "{}".to_string()));
        assert_eq!(out, Err(UNCONFIRMED.to_string()));
        let (out, _) = tick_with("{}", (200, task_json("- [ ] a!\n- [x] b", "t")));
        assert_eq!(out, Err(UNCONFIRMED.to_string()), "a changed block does not confirm");
    }

    #[test]
    fn a_flip_after_a_multibyte_lead_sets_the_right_byte() {
        for notes in ["\u{a0}- [ ] a\n- [ ] b", "\u{3000}* [ ] wide\n\u{a0}\u{a0}- [X] deep"] {
            let split = split_checklist(notes);
            assert_eq!(split.items.len(), 2, "{notes:?}");
            for item in &split.items {
                let out = flip(notes, item, !item.done);
                assert_eq!(out.len(), notes.len());
                assert_eq!(notes.bytes().zip(out.bytes()).filter(|(a, b)| a != b).count(), 1, "{notes:?}");
                assert_eq!(split_checklist(&out).items.iter().map(|i| i.done).collect::<Vec<_>>().len(), 2);
            }
        }
        let notes = "\u{3000}* [ ] wide\n\u{a0}\u{a0}- [X] deep";
        let split = split_checklist(notes);
        assert_eq!(flip(notes, &split.items[0], true), "\u{3000}* [x] wide\n\u{a0}\u{a0}- [X] deep");
        assert_eq!(flip(notes, &split.items[1], false), "\u{3000}* [ ] wide\n\u{a0}\u{a0}- [ ] deep");
    }

    #[test]
    fn a_tick_on_star_bullets_and_an_upper_x_clear_inside_a_group() {
        let notes = "## Before\n* [ ] one\n## After\n* [X] two\n* [ ] three\n\nprose";
        let v = view(notes);
        assert_eq!(v.items.iter().map(|i| (i.group.clone(), i.fold)).collect::<Vec<_>>(), vec![(Some("Before".into()), 1), (Some("After".into()), 2), (Some("After".into()), 2)]);
        let sent = "## Before\n* [ ] one\n## After\n* [ ] two\n* [ ] three\n\nprose";
        let (base, rx) = server(vec![(200, task_json(notes, "s")), (200, task_json(sent, "t"))]);
        let out = tick(&base, "01ABC", 1, &v.items[1].line_hash, &v.block_hash, false).unwrap();
        assert_eq!((out.done, out.total, out.warning), (0, 3, None));
        let patch = rx.iter().nth(1).unwrap();
        let body: Value = serde_json::from_str(&patch[patch.find("\r\n\r\n").unwrap() + 4..]).unwrap();
        assert_eq!(body["notes"], json!(sent));
    }

    #[test]
    fn two_groups_of_one_name_stay_two_folds() {
        let v = view("## A\n- [ ] one\n## A\n- [ ] two");
        assert_eq!(v.items.iter().map(|i| i.fold).collect::<Vec<_>>(), vec![1, 2]);
        assert_eq!(view("- [ ] lead\n## A\n- [ ] one").items[0].fold, 0);
    }

    #[test]
    fn notes_at_exactly_the_cap_tick_and_one_past_it_do_not() {
        let head = "- [ ] a\n\n";
        let notes = format!("{head}{}", "p".repeat(MAX_NOTES_CHARS - head.len()));
        assert_eq!(notes.chars().count(), MAX_NOTES_CHARS);
        assert_eq!(count(&notes), Some(ChecklistCount { done: 0, total: 1 }));
        let v = view(&notes);
        let sent = notes.replacen("[ ]", "[x]", 1);
        let (base, _rx) = server(vec![(200, task_json(&notes, "s")), (200, task_json(&sent, "t"))]);
        assert_eq!(tick(&base, "01ABC", 0, &v.items[0].line_hash, &v.block_hash, true).map(|v| v.done), Ok(1));
        let over = format!("{notes}p");
        assert_eq!(count(&over), None);
        let (base, rx) = server(vec![(200, task_json(&over, "s"))]);
        assert_eq!(tick(&base, "01ABC", 0, &v.items[0].line_hash, &v.block_hash, true), Err("These notes are too long to show here".to_string()));
        assert!(rx.recv().unwrap().starts_with("GET "));
        assert!(rx.recv_timeout(Duration::from_millis(300)).is_err(), "no PATCH");
    }

    #[test]
    fn a_closed_task_or_other_failure_writes_nothing() {
        let v = view("- [ ] a");
        let closed = json!({"kind": "task", "status": "done", "notes": "- [ ] a", "updated_at": "s"}).to_string();
        let (base, _rx) = server(vec![(200, closed)]);
        assert_eq!(tick(&base, "01ABC", 0, &v.items[0].line_hash, &v.block_hash, true), Err("This task is no longer open".to_string()));
        let (base, _rx) = server(vec![(500, "{}".to_string())]);
        assert_eq!(read_checklist(&base, "01ABC"), Err("The service answered 500".to_string()));
    }
}
