//! Music lights on Home: the home app's switch for the house light show that follows the music.
//!
//! The read is `GET {homeBaseUrl}/api/desk/music-lights`; the one write is `POST` to the same
//! path with a body of `on`, `auto` and `presetId` (any of them), answering the fresh read. The
//! wall never edits presets: `wall2_music_lights_open_settings` opens the Havens Home page
//! `{homeBaseUrl}/app/#/musiclights` in the browser. The base is `feeds.json` key `homeBaseUrl`;
//! the desk token is the one typed in Tools (`wall2_desk_token`) and goes only to that base, only
//! as the `X-Desk-Token` header, only on the POST, and only where `wall2_desk::token_may_go_to`
//! allows. Redirects stay off (the shared transport of `wall2_studio`).
//!
//! Answers are `{ok, data|error}`. Only fixed `error` words are compared and no part of an answer
//! is passed on except the shaped fields below (the song title and artist are cleaned and capped).
//! A preset id from the page must be one of the three built-in levels; the body is built with
//! `serde_json`. Words, all fixed: `not-configured`, `absent`, `not-set-up`,
//! `needs-private-address`, `forbidden`, `home-not-set-up`, `unknown`, `busy`, `bad-value`,
//! `unreachable`, `failed`. Nothing here logs.

use crate::wall2_desk::{base, clean_text, off_thread, token_may_go_to, ABSENT, FAILED, FORBIDDEN, INSECURE, NO_TOKEN};
use crate::wall2_studio::{NetErr, Reply, StudioHttp, WriteGuard, BUSY, HOME_NOT_SET_UP, UNKNOWN, UNREACHABLE};
use serde::Serialize;
use serde_json::{Map, Value};
use std::sync::atomic::AtomicBool;
use tauri_plugin_opener::OpenerExt;

const PATH: &str = "/api/desk/music-lights";
/// The Havens Home page with the presets, after the base.
const SETTINGS_PATH: &str = "/app/#/musiclights";
/// The levels the wall may pick; a custom preset is chosen in Havens Home only.
pub(crate) const LEVELS: [&str; 3] = ["ambient", "balanced", "spotlight"];
/// What `waiting.reason` may be; any other reason reads as none.
const WAIT_REASONS: [&str; 3] = ["no-music", "desk-sync", "engine-down"];
/// Mirrors `wall2_studio.rs` `MAX_LINE` (a song title) and `MAX_LABEL` (who was stopped).
const MAX_LINE: usize = 120;
const MAX_LABEL: usize = 40;
/// A custom preset id is `c` and six hex digits (the home app's own rule); anything else is dropped.
const MAX_ID: usize = 16;

pub(crate) const BAD_VALUE: &str = "bad-value";

// Section: shapes

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Song {
    pub title: String,
    pub artist: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MusicLights {
    /// The switch: on by hand, or running under Auto.
    pub on: bool,
    pub auto: bool,
    /// The level in use (a built-in id, or a custom preset's id); None when the answer had none.
    pub preset_id: Option<String>,
    pub running: bool,
    /// `no-music`, `desk-sync` or `engine-down`; None when nothing is waited for.
    pub waiting: Option<String>,
    /// Sonos plays something the lights cannot hear (started outside Music Assistant).
    pub outside: bool,
    pub song: Option<Song>,
    /// Who gave up the house Hue stream when this started (for example "Gaming Desk").
    pub stopped_other: Option<String>,
    pub engine_up: bool,
    /// A token is set on this PC and the base may carry it. Only the fact, never the token.
    pub can_write: bool,
    /// Why `can_write` is false: `not-set-up` or `needs-private-address`.
    pub write_block: Option<String>,
}

fn flag(o: &Map<String, Value>, key: &str) -> bool {
    o.get(key) == Some(&Value::Bool(true))
}

fn preset_id(raw: Option<&Value>) -> Option<String> {
    let s = raw?.as_str()?;
    if s.is_empty() || s.len() > MAX_ID || !s.chars().all(|c| c.is_ascii_alphanumeric()) {
        return None;
    }
    Some(s.to_string())
}

/// The read's `data`, shaped. None when it is not an object.
pub(crate) fn shape(data: &Value, can_write: bool, write_block: Option<&str>) -> Option<MusicLights> {
    let o = data.as_object()?;
    let waiting = o
        .get("waiting")
        .and_then(Value::as_object)
        .and_then(|w| w.get("reason"))
        .and_then(Value::as_str)
        .filter(|r| WAIT_REASONS.contains(r))
        .map(str::to_string);
    let song = o.get("song").and_then(Value::as_object).and_then(|s| {
        let title = clean_text(s.get("title"), MAX_LINE).unwrap_or_default();
        let artist = clean_text(s.get("artist"), MAX_LINE).unwrap_or_default();
        (!title.is_empty() || !artist.is_empty()).then_some(Song { title, artist })
    });
    let engine_up = o.get("engine").and_then(Value::as_object).is_some_and(|e| flag(e, "up"));
    Some(MusicLights {
        on: flag(o, "on"),
        auto: flag(o, "auto"),
        preset_id: preset_id(o.get("presetId")),
        running: flag(o, "running"),
        waiting,
        outside: flag(o, "outside"),
        song,
        stopped_other: clean_text(o.get("stoppedOther"), MAX_LABEL),
        engine_up,
        can_write,
        write_block: write_block.map(str::to_string),
    })
}

// Section: words

/// The fixed word for an answer that is not a 2xx. Only exact `error` words are compared.
pub(crate) fn word_for(get: bool, code: u16, body: &[u8]) -> String {
    let error = serde_json::from_slice::<Value>(body).ok().and_then(|v| v.get("error").and_then(Value::as_str).map(str::to_string));
    let word = match (code, error.as_deref()) {
        (404 | 501, _) if get => ABSENT,
        (404, _) => ABSENT,
        (400, Some("Unknown preset")) => UNKNOWN,
        (400, _) => BAD_VALUE,
        (403, Some("Invalid desk token")) => FORBIDDEN,
        (503, Some("desk writes are not configured")) => HOME_NOT_SET_UP,
        _ => FAILED,
    };
    word.to_string()
}

/// A good answer is a 2xx JSON object with `ok: true` and a `data` object: that object.
fn interpret(get: bool, reply: Result<Reply, NetErr>) -> Result<Value, String> {
    let reply = match reply {
        Ok(r) => r,
        Err(NetErr::Down) => return Err(UNREACHABLE.to_string()),
        Err(NetErr::TooBig) => return Err(FAILED.to_string()),
    };
    if !(200..300).contains(&reply.code) {
        return Err(word_for(get, reply.code, &reply.body));
    }
    let mut body: Value = serde_json::from_slice(&reply.body).map_err(|_| FAILED.to_string())?;
    if body.get("ok").and_then(Value::as_bool) != Some(true) {
        return Err(FAILED.to_string());
    }
    match body.get_mut("data").map(Value::take) {
        Some(d) if d.is_object() => Ok(d),
        _ => Err(FAILED.to_string()),
    }
}

// Section: operations

pub(crate) struct Env<'a> {
    pub http: &'a dyn StudioHttp,
    pub base: &'a str,
    pub token: Option<&'a str>,
}

impl Env<'_> {
    fn write_state(&self) -> (bool, Option<&'static str>) {
        match self.token {
            None => (false, Some(NO_TOKEN)),
            Some(_) if !token_may_go_to(self.base) => (false, Some(INSECURE)),
            Some(_) => (true, None),
        }
    }

    fn finish(&self, data: &Value) -> Result<MusicLights, String> {
        let (can_write, block) = self.write_state();
        shape(data, can_write, block).ok_or_else(|| FAILED.to_string())
    }
}

pub(crate) fn read(env: &Env) -> Result<MusicLights, String> {
    let data = interpret(true, env.http.get(&format!("{}{PATH}", env.base)))?;
    env.finish(&data)
}

/// The body of a change: only the fields given, each checked. Nothing given, or a preset that is
/// not one of the three levels, is refused before anything is sent.
pub(crate) fn change_body(on: Option<bool>, auto: Option<bool>, preset: Option<&str>) -> Result<String, String> {
    let mut body = Map::new();
    if let Some(v) = on {
        body.insert("on".into(), Value::Bool(v));
    }
    if let Some(v) = auto {
        body.insert("auto".into(), Value::Bool(v));
    }
    if let Some(p) = preset {
        if !LEVELS.contains(&p) {
            return Err(UNKNOWN.to_string());
        }
        body.insert("presetId".into(), Value::String(p.to_string()));
    }
    if body.is_empty() {
        return Err(BAD_VALUE.to_string());
    }
    Ok(Value::Object(body).to_string())
}

pub(crate) fn set(env: &Env, on: Option<bool>, auto: Option<bool>, preset: Option<&str>) -> Result<MusicLights, String> {
    let token = match env.write_state() {
        (true, _) => env.token.unwrap_or_default(),
        (false, why) => return Err(why.unwrap_or(FAILED).to_string()),
    };
    let body = change_body(on, auto, preset)?;
    let headers = [("Content-Type", "application/json"), ("X-Desk-Token", token)];
    let data = interpret(false, env.http.post(&format!("{}{PATH}", env.base), &headers, &body))?;
    env.finish(&data)
}

/// The Havens Home page for the presets, built from the checked base and a constant path.
pub(crate) fn settings_url(base: &str) -> String {
    format!("{base}{SETTINGS_PATH}")
}

// Section: commands (wall2 window only; blocking work off the async thread)

fn writing() -> &'static AtomicBool {
    static WRITING: AtomicBool = AtomicBool::new(false);
    &WRITING
}

#[tauri::command]
pub async fn wall2_music_lights(window: tauri::WebviewWindow, app: tauri::AppHandle) -> Result<MusicLights, String> {
    crate::wall2_meet::require_wall2(window.label())?;
    off_thread(move || {
        let base = base(&app)?;
        let token = crate::wall2_desk_token::read_token();
        read(&Env { http: &crate::wall2_studio::RealHttp, base: &base, token: token.as_deref() })
    })
    .await
}

#[tauri::command]
pub async fn wall2_music_lights_set(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    on: Option<bool>,
    auto: Option<bool>,
    preset_id: Option<String>,
) -> Result<MusicLights, String> {
    crate::wall2_meet::require_wall2(window.label())?;
    off_thread(move || {
        let Some(_guard) = WriteGuard::try_take(writing()) else { return Err(BUSY.to_string()) };
        let base = base(&app)?;
        let token = crate::wall2_desk_token::read_token();
        set(&Env { http: &crate::wall2_studio::RealHttp, base: &base, token: token.as_deref() }, on, auto, preset_id.as_deref())
    })
    .await
}

#[tauri::command]
pub async fn wall2_music_lights_open_settings(window: tauri::WebviewWindow, app: tauri::AppHandle) -> Result<(), String> {
    crate::wall2_meet::require_wall2(window.label())?;
    let opener = app.clone();
    let url = off_thread(move || base(&app).map(|b| settings_url(&b))).await?;
    opener.opener().open_url(url, None::<&str>).map_err(|_| FAILED.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::cell::RefCell;
    use std::collections::VecDeque;

    const TOKEN: &str = "s3cr3t-desk-token-value";
    const TAILNET: &str = "https://box.tail1234.ts.net";
    const PUBLIC: &str = "https://home.example.com";

    #[derive(Debug, Clone)]
    struct Call {
        method: &'static str,
        url: String,
        headers: Vec<(String, String)>,
        body: String,
    }

    #[derive(Default)]
    struct Fake {
        replies: RefCell<VecDeque<Result<Reply, NetErr>>>,
        calls: RefCell<Vec<Call>>,
    }

    impl Fake {
        fn push(&self, code: u16, body: &str) {
            self.replies.borrow_mut().push_back(Ok(Reply { code, body: body.as_bytes().to_vec() }));
        }
        fn next(&self) -> Result<Reply, NetErr> {
            self.replies.borrow_mut().pop_front().unwrap_or(Err(NetErr::Down))
        }
    }

    impl StudioHttp for Fake {
        fn get(&self, url: &str) -> Result<Reply, NetErr> {
            self.calls.borrow_mut().push(Call { method: "GET", url: url.to_string(), headers: Vec::new(), body: String::new() });
            self.next()
        }
        fn post(&self, url: &str, headers: &[(&str, &str)], body: &str) -> Result<Reply, NetErr> {
            let h = headers.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect();
            self.calls.borrow_mut().push(Call { method: "POST", url: url.to_string(), headers: h, body: body.to_string() });
            self.next()
        }
    }

    fn view() -> Value {
        json!({
            "on": true, "auto": true, "presetId": "balanced", "autoPresetId": "balanced", "running": true,
            "waiting": null, "heard": true, "outside": false,
            "song": {"title": "Night Drive", "artist": "Neon Coast"},
            "stoppedOther": "Gaming Desk", "tryUntil": null,
            "engine": {"up": true, "fps": 46.2, "lastError": null}
        })
    }

    fn ok(data: Value) -> String {
        json!({"ok": true, "data": data}).to_string()
    }

    #[test]
    fn read_shapes_the_answer() {
        let f = Fake::default();
        f.push(200, &ok(view()));
        let m = read(&Env { http: &f, base: TAILNET, token: Some(TOKEN) }).unwrap();
        assert_eq!(
            m,
            MusicLights {
                on: true,
                auto: true,
                preset_id: Some("balanced".into()),
                running: true,
                waiting: None,
                outside: false,
                song: Some(Song { title: "Night Drive".into(), artist: "Neon Coast".into() }),
                stopped_other: Some("Gaming Desk".into()),
                engine_up: true,
                can_write: true,
                write_block: None,
            }
        );
        let calls = f.calls.borrow();
        assert_eq!(calls.len(), 1);
        assert_eq!(calls[0].method, "GET");
        assert_eq!(calls[0].url, format!("{TAILNET}/api/desk/music-lights"));
        // A read never carries the token.
        assert!(calls[0].headers.is_empty());
    }

    #[test]
    fn read_drops_unknown_reasons_and_odd_ids() {
        let mut v = view();
        v["waiting"] = json!({"reason": "something-new"});
        v["presetId"] = json!("../etc");
        v["song"] = json!({"title": "  ", "artist": ""});
        v["stoppedOther"] = json!(42);
        let m = shape(&v, false, Some(NO_TOKEN)).unwrap();
        assert_eq!(m.waiting, None);
        assert_eq!(m.preset_id, None);
        assert_eq!(m.song, None);
        assert_eq!(m.stopped_other, None);
        assert!(!m.can_write);
        assert_eq!(m.write_block.as_deref(), Some(NO_TOKEN));
        let mut w = view();
        w["waiting"] = json!({"reason": "desk-sync"});
        w["presetId"] = json!("c1a2b3c");
        assert_eq!(shape(&w, true, None).unwrap().waiting.as_deref(), Some("desk-sync"));
        assert_eq!(shape(&w, true, None).unwrap().preset_id.as_deref(), Some("c1a2b3c"));
    }

    #[test]
    fn read_caps_and_cleans_the_song() {
        let mut v = view();
        v["song"] = json!({"title": format!("Long\n{}", "a".repeat(300)), "artist": "B"});
        let m = shape(&v, true, None).unwrap();
        let s = m.song.unwrap();
        assert!(s.title.starts_with("Long a"));
        assert_eq!(s.title.chars().count(), MAX_LINE);
    }

    #[test]
    fn read_words() {
        let f = Fake::default();
        let e = Env { http: &f, base: TAILNET, token: None };
        f.push(404, "Not found");
        assert_eq!(read(&e).unwrap_err(), ABSENT);
        f.push(500, r#"{"ok":false,"error":"Could not read the music lights"}"#);
        assert_eq!(read(&e).unwrap_err(), FAILED);
        assert_eq!(read(&e).unwrap_err(), UNREACHABLE);
        f.push(200, r#"{"ok":true}"#);
        assert_eq!(read(&e).unwrap_err(), FAILED);
        f.push(200, r#"{"ok":false,"data":{}}"#);
        assert_eq!(read(&e).unwrap_err(), FAILED);
    }

    #[test]
    fn set_sends_only_what_was_given_with_the_token_header() {
        let f = Fake::default();
        f.push(200, &ok(view()));
        let m = set(&Env { http: &f, base: TAILNET, token: Some(TOKEN) }, Some(false), Some(false), None).unwrap();
        assert!(m.on);
        let calls = f.calls.borrow();
        assert_eq!(calls.len(), 1);
        assert_eq!(calls[0].method, "POST");
        assert_eq!(calls[0].url, format!("{TAILNET}/api/desk/music-lights"));
        assert_eq!(serde_json::from_str::<Value>(&calls[0].body).unwrap(), json!({"on": false, "auto": false}));
        assert!(calls[0].headers.contains(&("X-Desk-Token".to_string(), TOKEN.to_string())));
        assert!(calls[0].headers.contains(&("Content-Type".to_string(), "application/json".to_string())));
    }

    #[test]
    fn set_picks_a_level() {
        let f = Fake::default();
        f.push(200, &ok(view()));
        set(&Env { http: &f, base: TAILNET, token: Some(TOKEN) }, None, None, Some("spotlight")).unwrap();
        assert_eq!(serde_json::from_str::<Value>(&f.calls.borrow()[0].body).unwrap(), json!({"presetId": "spotlight"}));
    }

    #[test]
    fn set_refuses_before_sending() {
        let f = Fake::default();
        // No token, and a base the token may not go to: nothing is sent.
        assert_eq!(set(&Env { http: &f, base: TAILNET, token: None }, Some(true), None, None).unwrap_err(), NO_TOKEN);
        assert_eq!(set(&Env { http: &f, base: PUBLIC, token: Some(TOKEN) }, Some(true), None, None).unwrap_err(), INSECURE);
        // A custom or made-up preset, and an empty change.
        assert_eq!(set(&Env { http: &f, base: TAILNET, token: Some(TOKEN) }, None, None, Some("c1a2b3c")).unwrap_err(), UNKNOWN);
        assert_eq!(set(&Env { http: &f, base: TAILNET, token: Some(TOKEN) }, None, None, Some("balanced\"}")).unwrap_err(), UNKNOWN);
        assert_eq!(set(&Env { http: &f, base: TAILNET, token: Some(TOKEN) }, None, None, None).unwrap_err(), BAD_VALUE);
        assert!(f.calls.borrow().is_empty());
    }

    #[test]
    fn set_words() {
        let f = Fake::default();
        let e = Env { http: &f, base: TAILNET, token: Some(TOKEN) };
        f.push(403, r#"{"ok":false,"error":"Invalid desk token"}"#);
        assert_eq!(set(&e, Some(true), None, None).unwrap_err(), FORBIDDEN);
        f.push(503, r#"{"ok":false,"error":"desk writes are not configured"}"#);
        assert_eq!(set(&e, Some(true), None, None).unwrap_err(), HOME_NOT_SET_UP);
        f.push(400, r#"{"ok":false,"error":"Unknown preset"}"#);
        assert_eq!(set(&e, None, None, Some("ambient")).unwrap_err(), UNKNOWN);
        f.push(400, r#"{"ok":false,"error":"on must be true or false"}"#);
        assert_eq!(set(&e, Some(true), None, None).unwrap_err(), BAD_VALUE);
        f.push(404, "");
        assert_eq!(set(&e, Some(true), None, None).unwrap_err(), ABSENT);
        f.push(302, "");
        assert_eq!(set(&e, Some(true), None, None).unwrap_err(), FAILED);
    }

    #[test]
    fn settings_url_is_the_havens_home_page() {
        assert_eq!(settings_url(TAILNET), "https://box.tail1234.ts.net/app/#/musiclights");
    }
}
