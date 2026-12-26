//! Keyboard lights: sends the music the wall hears to a light program on this PC, and carries the Keyboard
//! card's choices to it.
//!
//! The light program is separate and optional. Its address is `keyboardLightsUrl` in `feeds.json`, loopback only
//! (`http://127.0.0.1:<port>`); without it the Keyboard chip is not drawn. The wall never talks to the keyboard
//! itself. While the switch is on, a thread takes each new audio frame from the light sync slot, runs its own beat
//! detector and posts `{ bands, beat }` to `/music`. When the posts stop, the program goes back to its normal look
//! by itself, so there is nothing to undo. `follow` ties the session to Music sync: it ends when sync does.
//! No audio, only 32 loudness numbers and the beat, leaves the wall, and only to this PC.

use crate::wall2_lightsync::{self, beat};
use serde::Serialize;
use serde_json::{json, Value};
use std::io::Read;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::thread::JoinHandle;
use std::time::Duration;

const NOT_SET_UP: &str = "not-set-up";
const NOT_ANSWERING: &str = "not-answering";
const REFUSED: &str = "refused";
/// The `/about` answer is about 7 KB and `/state` about 8 KB.
const MAX_ANSWER: u64 = 64 * 1024;
/// With no new frame, the program still hears from the wall this often (it gives up after 2 s).
const QUIET_EVERY_MS: f64 = 500.0;
/// How long a silent slot counts as "no new frame yet" and not as silence.
const FRAME_STALE_MS: f64 = 500.0;
/// After a failed post, the next one waits this long.
const RETRY_MS: f64 = 1000.0;
/// A session that follows Music sync waits this long to see it running.
const FOLLOW_GRACE_MS: f64 = 3000.0;

static ON: AtomicBool = AtomicBool::new(false);
static SESSION: Mutex<Option<Session>> = Mutex::new(None);

struct Session {
    stop: Arc<AtomicBool>,
    handle: JoinHandle<()>,
}

fn session() -> std::sync::MutexGuard<'static, Option<Session>> {
    SESSION.lock().unwrap_or_else(|e| e.into_inner())
}

/// True while the keyboard hears music: the capture loop then analyses the audio even when nobody draws it.
pub(crate) fn on() -> bool {
    ON.load(Ordering::Acquire)
}

// Section: address

/// `http://127.0.0.1:<port>` and nothing else: the music goes to a program on this PC only.
fn loopback_port(s: &str) -> Option<u16> {
    let port = s.trim().strip_prefix("http://127.0.0.1:")?;
    let port = port.strip_suffix('/').unwrap_or(port);
    if port.is_empty() || !port.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    port.parse().ok().filter(|p| *p >= 1024)
}

/// The base address from `feeds.json` text; `None` when it is absent or not a loopback address.
fn base_from(text: Option<&str>) -> Option<String> {
    let v: Value = serde_json::from_str(text?).ok()?;
    loopback_port(v.get("keyboardLightsUrl")?.as_str()?).map(|p| format!("http://127.0.0.1:{p}"))
}

fn base(app: &tauri::AppHandle) -> Option<String> {
    use tauri::Manager;
    let dir = app.path().app_config_dir().ok()?;
    base_from(std::fs::read_to_string(dir.join("feeds.json")).ok().as_deref())
}

// Section: http

fn agent() -> &'static ureq::Agent {
    static AGENT: OnceLock<ureq::Agent> = OnceLock::new();
    AGENT.get_or_init(|| ureq::AgentBuilder::new().timeout(Duration::from_millis(700)).redirects(0).build())
}

fn answer(r: Result<ureq::Response, ureq::Error>) -> Result<Value, &'static str> {
    let resp = match r {
        Ok(resp) if resp.status() == 200 => resp,
        Ok(_) | Err(ureq::Error::Status(..)) => return Err(REFUSED),
        Err(ureq::Error::Transport(_)) => return Err(NOT_ANSWERING),
    };
    let mut body = Vec::new();
    resp.into_reader().take(MAX_ANSWER + 1).read_to_end(&mut body).map_err(|_| NOT_ANSWERING)?;
    if body.len() as u64 > MAX_ANSWER {
        return Err(REFUSED);
    }
    serde_json::from_slice(&body).map_err(|_| REFUSED)
}

fn get(base: &str, path: &str) -> Result<Value, &'static str> {
    answer(agent().get(&format!("{base}{path}")).call())
}

fn post(base: &str, path: &str, body: &Value) -> Result<Value, &'static str> {
    answer(agent().post(&format!("{base}{path}")).set("Content-Type", "application/json").send_string(&body.to_string()))
}

// Section: the music

/// One message: the 32 band bytes (empty for silence) and, on a beat, how many milliseconds ago it was.
fn message(bands: &[u8], beat: Option<f64>) -> Value {
    json!({ "bands": bands, "beat": beat.map(|ms| ms.clamp(0.0, 1000.0).round()) })
}

/// What the loop needs from outside, so tests can run it on made-up sound.
trait Rig {
    fn now(&mut self) -> f64;
    fn frame(&mut self) -> Option<(u64, Vec<u8>)>;
    fn locked(&mut self) -> bool;
    fn sync_on(&mut self) -> bool;
    /// False when the program did not take it.
    fn send(&mut self, body: &Value) -> bool;
    fn pause(&mut self);
}

fn dance(rig: &mut dyn Rig, stop: &AtomicBool, follow: bool) {
    let mut detector = beat::BeatDetector::new();
    let started = rig.now();
    let (mut last_seq, mut last_frame, mut last_sent, mut hold) = (None::<u64>, started, f64::NEG_INFINITY, f64::NEG_INFINITY);
    let mut seen_sync = false;
    while !stop.load(Ordering::Acquire) {
        let t = rig.now();
        if follow {
            let sync = rig.sync_on();
            seen_sync |= sync;
            if !sync && (seen_sync || t - started > FOLLOW_GRACE_MS) {
                return;
            }
        }
        // A locked PC shows the normal look; the music comes back by itself after the unlock.
        if !rig.locked() {
            let new = rig.frame().filter(|(seq, _)| Some(*seq) != last_seq);
            // The slot keeps its last frame after sync or the keyboard stops: that first one is old sound.
            let first = last_seq.is_none();
            let mut body = None;
            if let Some((seq, bands)) = new {
                last_seq = Some(seq);
                if !first {
                    last_frame = t;
                    let lag = detector.push(&beat::unit_bands(&bands)[..beat::BEAT_BANDS], t, t);
                    body = Some(message(&bands, lag));
                }
            }
            if body.is_none() && t - last_sent >= QUIET_EVERY_MS && t - last_frame > FRAME_STALE_MS {
                body = Some(message(&[], None));
            }
            if let Some(b) = body.filter(|_| t >= hold) {
                last_sent = t;
                if !rig.send(&b) {
                    hold = t + RETRY_MS;
                }
            }
        }
        rig.pause();
    }
}

struct RealRig {
    clock: std::time::Instant,
    base: String,
}

impl Rig for RealRig {
    fn now(&mut self) -> f64 {
        self.clock.elapsed().as_secs_f64() * 1000.0
    }
    fn frame(&mut self) -> Option<(u64, Vec<u8>)> {
        wall2_lightsync::latest_frame()
    }
    fn locked(&mut self) -> bool {
        wall2_lightsync::os_locked()
    }
    fn sync_on(&mut self) -> bool {
        wall2_lightsync::sync_on()
    }
    fn send(&mut self, body: &Value) -> bool {
        post(&self.base, "/music", body).is_ok()
    }
    fn pause(&mut self) {
        std::thread::sleep(Duration::from_millis(4));
    }
}

/// Clears the flag however the thread ends, a panic included.
struct OnGuard;

impl Drop for OnGuard {
    fn drop(&mut self) {
        ON.store(false, Ordering::Release);
    }
}

fn stop_in(slot: &mut Option<Session>) {
    if let Some(s) = slot.take() {
        s.stop.store(true, Ordering::Release);
        let _ = s.handle.join();
    }
}

fn start(base: String, follow: bool) -> Result<(), &'static str> {
    let mut slot = session();
    // A new start replaces the old session, so a click on the chip turns a following session into its own.
    stop_in(&mut slot);
    let stop = Arc::new(AtomicBool::new(false));
    let flag = stop.clone();
    ON.store(true, Ordering::Release);
    let guard = OnGuard;
    let spawned = std::thread::Builder::new().name("keyboard-music".into()).spawn(move || {
        let _guard = guard;
        dance(&mut RealRig { clock: std::time::Instant::now(), base }, &flag, follow);
    });
    // A failed spawn drops the closure, and the guard in it clears the flag.
    *slot = Some(Session { stop, handle: spawned.map_err(|_| "failed")? });
    Ok(())
}

/// The app is closing. The program notices the silence by itself.
pub(crate) fn shutdown() {
    if let Ok(slot) = SESSION.try_lock() {
        if let Some(s) = slot.as_ref() {
            s.stop.store(true, Ordering::Release);
        }
    }
}

// Section: the card

fn id(v: &Value) -> bool {
    v.as_str().is_some_and(|s| (1..=24).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_lowercase() || b == b'_'))
}

/// `#rrggbb`.
fn color(v: &Value) -> bool {
    v.as_str().and_then(|s| s.strip_prefix('#')).is_some_and(|s| s.len() == 6 && s.bytes().all(|b| b.is_ascii_hexdigit()))
}

/// The choices the card and the Tools page may change. The program checks each value; a name not listed here is never sent.
/// `opt` is one setting of one look or effect: `[effect, setting, a switch, 0 to 100 or a color]`. `eggs` is one key effect, on or off.
fn choice(change: &Value) -> Option<Value> {
    let m = change.as_object().filter(|m| m.len() == 1)?;
    let (key, v) = m.iter().next()?;
    let ok = match key.as_str() {
        "look" | "palette" | "music" => id(v),
        "opt" => match v.as_array().map(Vec::as_slice) {
            Some([effect, setting, to]) => id(effect) && id(setting) && (to.is_boolean() || to.as_f64().is_some_and(|n| (0.0..=100.0).contains(&n)) || color(to)),
            _ => false,
        },
        "eggs" => v.as_object().is_some_and(|m| m.len() == 1 && m.iter().all(|(k, v)| id(&json!(k)) && v.is_boolean())),
        "bright" | "depth" | "tone" | "speed" => v.as_f64().is_some_and(|n| (0.0..=100.0).contains(&n)),
        "eggs_on" | "paused" => v.is_boolean(),
        _ => false,
    };
    ok.then(|| change.clone())
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyboardStatus {
    /// An address is set; false hides the chip.
    set_up: bool,
    /// The wall is sending music.
    on: bool,
    /// The program's own state, or null when it does not answer.
    state: Option<Value>,
}

/// Only the parts the card and the Tools page draw.
fn shape_state(v: &Value) -> Option<Value> {
    let m = v.as_object()?;
    let keep = ["look", "palette", "music", "speed", "tone", "bright", "depth", "eggs_on", "eggs", "options", "playing", "paused", "problem", "frame", "hits", "hearing"];
    Some(Value::Object(m.iter().filter(|(k, _)| keep.contains(&k.as_str())).map(|(k, v)| (k.clone(), v.clone())).collect()))
}

#[tauri::command]
pub async fn wall2_keyboard_status(window: tauri::WebviewWindow, app: tauri::AppHandle) -> Result<KeyboardStatus, String> {
    crate::wall2_meet::require_wall2(window.label())?;
    crate::wall2_desk::off_thread(move || {
        let Some(base) = base(&app) else { return Ok(KeyboardStatus { set_up: false, on: on(), state: None }) };
        let state = get(&base, "/state").ok().as_ref().and_then(shape_state);
        Ok(KeyboardStatus { set_up: true, on: on(), state })
    })
    .await
}

/// The looks, palettes and key positions the program offers.
#[tauri::command]
pub async fn wall2_keyboard_about(window: tauri::WebviewWindow, app: tauri::AppHandle) -> Result<Value, String> {
    crate::wall2_meet::require_wall2(window.label())?;
    crate::wall2_desk::off_thread(move || get(&base(&app).ok_or(NOT_SET_UP)?, "/about").map_err(str::to_string)).await
}

#[tauri::command]
pub async fn wall2_keyboard_set(window: tauri::WebviewWindow, app: tauri::AppHandle, change: Value) -> Result<(), String> {
    crate::wall2_meet::require_wall2(window.label())?;
    crate::wall2_desk::off_thread(move || {
        let body = choice(&change).ok_or(REFUSED)?;
        post(&base(&app).ok_or(NOT_SET_UP)?, "/set", &body).map(|_| ()).map_err(str::to_string)
    })
    .await
}

/// Starts or stops the music on the keyboard. A start first checks that the program answers.
#[tauri::command]
pub async fn wall2_keyboard_music(window: tauri::WebviewWindow, app: tauri::AppHandle, on: bool, follow: bool) -> Result<(), String> {
    crate::wall2_meet::require_wall2(window.label())?;
    crate::wall2_desk::off_thread(move || {
        if !on {
            stop_in(&mut session());
            return Ok(());
        }
        let base = base(&app).ok_or(NOT_SET_UP)?;
        post(&base, "/music", &message(&[], None))?;
        start(base, follow)?;
        Ok(())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_loopback_address_with_a_port_is_used() {
        assert_eq!(loopback_port("http://127.0.0.1:8766"), Some(8766));
        assert_eq!(loopback_port(" http://127.0.0.1:8766/ "), Some(8766));
        for bad in [
            "", "http://127.0.0.1", "http://127.0.0.1:", "http://127.0.0.1:80", "http://127.0.0.1:99999", "https://127.0.0.1:8766",
            "http://127.0.0.1:8766/x", "http://127.0.0.1:8766@example.com", "http://localhost:8766", "http://192.0.2.4:8766", "http://127.0.0.1:+8766",
            "http://127.0.0.1:8766//",
        ] {
            assert_eq!(loopback_port(bad), None, "{bad}");
        }
    }

    #[test]
    fn no_file_no_key_or_a_bad_value_is_not_set_up() {
        assert_eq!(base_from(None), None);
        for text in ["{}", "nope", r#"{"keyboardLightsUrl":""}"#, r#"{"keyboardLightsUrl":3}"#, r#"{"keyboardLightsUrl":"http://example.com:8766"}"#] {
            assert_eq!(base_from(Some(text)), None, "{text}");
        }
        assert_eq!(base_from(Some(r#"{"keyboardLightsUrl":"http://127.0.0.1:8766/"}"#)).as_deref(), Some("http://127.0.0.1:8766"));
    }

    #[test]
    fn the_card_changes_one_listed_choice_at_a_time() {
        for ok in [json!({"look":"rain"}), json!({"music":"rings"}), json!({"palette":"ocean"}), json!({"tone":50}), json!({"speed":1.5}), json!({"eggs_on":false}), json!({"paused":false}), json!({"opt":["rings","snare",true]}), json!({"opt":["rings","kick_sens",70]}), json!({"opt":["rain","rest","#19C5ff"]}), json!({"eggs":{"blast":false}}), json!({"bright":0.5}), json!({"depth":0})] {
            assert_eq!(choice(&ok), Some(ok.clone()));
        }
        for bad in [json!({}), json!([]), json!({"home":3}), json!({"look":"../x"}), json!({"look":""}), json!({"tone":"50"}), json!({"tone":101}), json!({"eggs_on":1}), json!({"look":"rain","tone":5}), json!({"opt":["rings","snare"]}), json!({"opt":["rings","snare",null]}), json!({"opt":["rings","snare","on"]}), json!({"opt":["../x","snare",true]}), json!({"opt":["rings","kick_sens",101]}), json!({"opt":"rings"}), json!({"opt":["rain","rest","#19c5f"]}), json!({"opt":["rain","rest","19c5ff0"]}), json!({"opt":["rain","rest","#19c5fg"]}), json!({"eggs":{}}), json!({"eggs":{"blast":1}}), json!({"eggs":{"../x":true}}), json!({"eggs":{"blast":true,"code":true}}), json!({"eggs":true}), json!({"bright":"1"}), json!({"play":"blast"})] {
            assert_eq!(choice(&bad), None, "{bad}");
        }
    }

    #[test]
    fn the_state_carries_only_what_the_card_draws() {
        let s = shape_state(&json!({"look":"rain","frame":[[1,2,3]],"hits":{"rings":[["kick","Kick",true,50]]},"hearing":{"kick":0.5},"eggs":{"blast":true},"options":{"rain":{"trail":4}},"bright":1,"depth":1,"opts":{},"home":255,"unsaved":"C:/secret"})).unwrap();
        assert_eq!(s, json!({"look":"rain","frame":[[1,2,3]],"hits":{"rings":[["kick","Kick",true,50]]},"hearing":{"kick":0.5},"eggs":{"blast":true},"options":{"rain":{"trail":4}},"bright":1,"depth":1}));
        assert_eq!(shape_state(&json!([1])), None);
    }

    /// The steady song of the beat detector's own fixture (how well it finds hard ones is `beat.rs`'s to test): its frame time, its frames as band bytes, its beat count.
    fn song() -> (f64, Vec<Vec<u8>>, usize) {
        let v: Value = serde_json::from_str(include_str!("../tests/fixtures/beat-frames.json")).unwrap();
        let c = v["cases"].as_array().unwrap().iter().find(|c| c["name"] == "steady 120 BPM kick").unwrap();
        let byte = |x: &Value| (x.as_f64().unwrap() * 255.0).round() as u8;
        let frames = c["frames"].as_array().unwrap().iter().map(|f| {
            let mut b: Vec<u8> = f.as_array().unwrap().iter().map(byte).collect();
            b.resize(32, 40);
            b
        });
        (c["frameMs"].as_f64().unwrap(), frames.collect(), c["beats"].as_array().unwrap().len())
    }

    /// That song, on a clock that steps 4 ms a pause.
    struct Fake {
        song: (f64, Vec<Vec<u8>>, usize),
        t: f64,
        silent_from: f64,
        lock: (f64, f64),
        sync: (f64, f64),
        down: (f64, f64),
        end: f64,
        stop: Arc<AtomicBool>,
        sent: Vec<(f64, Value)>,
        tries: usize,
    }

    impl Fake {
        fn new(end: f64) -> Fake {
            let never = (f64::MAX, f64::MAX);
            Fake { song: song(), t: 0.0, silent_from: f64::MAX, lock: never, sync: never, down: never, end, stop: Arc::new(AtomicBool::new(false)), sent: vec![], tries: 0 }
        }
        fn run(mut self, follow: bool) -> Fake {
            let stop = self.stop.clone();
            dance(&mut self, &stop, follow);
            self
        }
        fn beats(&self) -> usize {
            self.sent.iter().filter(|(_, b)| !b["beat"].is_null()).count()
        }
        fn within(&self, a: f64, b: f64) -> usize {
            self.sent.iter().filter(|(t, _)| (a..b).contains(t)).count()
        }
    }

    impl Rig for Fake {
        fn now(&mut self) -> f64 {
            self.t
        }
        fn frame(&mut self) -> Option<(u64, Vec<u8>)> {
            let i = (self.t.min(self.silent_from) / self.song.0) as u64;
            Some((i, self.song.1.get(i as usize % self.song.1.len()).cloned().unwrap_or_default()))
        }
        fn locked(&mut self) -> bool {
            (self.lock.0..self.lock.1).contains(&self.t)
        }
        fn sync_on(&mut self) -> bool {
            (self.sync.0..self.sync.1).contains(&self.t)
        }
        fn send(&mut self, body: &Value) -> bool {
            self.tries += 1;
            let up = !(self.down.0..self.down.1).contains(&self.t);
            if up {
                self.sent.push((self.t, body.clone()));
            }
            up
        }
        fn pause(&mut self) {
            self.t += 4.0;
            if self.t >= self.end {
                self.stop.store(true, Ordering::Release);
            }
        }
    }

    #[test]
    fn every_new_frame_is_sent_once_with_its_beats() {
        let (ms, frames, beats) = song();
        let f = Fake::new(ms * frames.len() as f64).run(false);
        assert!(frames.len() - f.sent.len() <= 3, "{} of {} frames", f.sent.len(), frames.len());
        assert!(beats >= 5 && f.beats().abs_diff(beats) <= 1, "{} of {beats} beats", f.beats());
        for (_, b) in &f.sent {
            assert_eq!(b["bands"].as_array().unwrap().len(), 32);
            assert!(b["beat"].is_null() || (0.0..=1000.0).contains(&b["beat"].as_f64().unwrap()));
            assert!(b.to_string().len() < 1000, "the program reads at most 1000 bytes");
        }
    }

    #[test]
    fn with_no_new_sound_the_program_still_hears_a_quiet_message() {
        let mut f = Fake::new(6_000.0);
        f.silent_from = 2_000.0;
        let f = f.run(false);
        let quiet: Vec<_> = f.sent.iter().filter(|(t, _)| *t > 2_600.0).collect();
        assert!((5..=8).contains(&quiet.len()), "{}", quiet.len());
        assert!(quiet.iter().all(|(_, b)| b["bands"] == json!([]) && b["beat"].is_null()));
    }

    #[test]
    fn a_locked_pc_sends_nothing_and_the_music_comes_back() {
        let mut f = Fake::new(9_000.0);
        f.lock = (3_000.0, 6_000.0);
        let f = f.run(false);
        assert_eq!(f.within(3_000.0, 6_000.0), 0);
        assert!(f.within(6_000.0, 9_000.0) > 80);
    }

    #[test]
    fn a_program_that_is_gone_is_asked_once_a_second_and_taken_back() {
        let mut f = Fake::new(10_000.0);
        f.down = (2_000.0, 7_000.0);
        let f = f.run(false);
        assert!(f.tries - f.sent.len() <= 6, "{} failed tries in 5 s", f.tries - f.sent.len());
        assert!(f.within(8_100.0, 10_000.0) > 50);
    }

    #[test]
    fn a_following_session_ends_with_music_sync_and_an_own_one_does_not() {
        let mut f = Fake::new(9_000.0);
        f.sync = (200.0, 4_000.0);
        let f = f.run(true);
        assert!(f.t < 4_100.0, "ended at {}", f.t);
        let mut f = Fake::new(9_000.0);
        f.sync = (200.0, 4_000.0);
        assert!(f.run(false).t >= 9_000.0);
        let f = Fake::new(9_000.0).run(true);
        assert!((2_900.0..3_200.0).contains(&f.t), "sync never came: {}", f.t);
    }

    #[test]
    fn a_message_fits_what_the_program_takes() {
        assert_eq!(message(&[0, 255], Some(33.4)), json!({"bands":[0,255],"beat":33.0}));
        assert_eq!(message(&[], None), json!({"bands":[],"beat":null}));
        assert_eq!(message(&[], Some(-3.0))["beat"], json!(0.0));
    }

    /// The whole way over a real socket: start, music arrives, stop.
    #[test]
    fn a_session_posts_to_the_address_and_stops() {
        let server = tiny_http::Server::http("127.0.0.1:0").unwrap();
        let port = server.server_addr().to_ip().unwrap().port();
        start(format!("http://127.0.0.1:{port}"), false).unwrap();
        assert!(on());
        let mut req = server.recv_timeout(Duration::from_secs(5)).unwrap().expect("a message");
        assert_eq!(req.url(), "/music");
        let mut body = String::new();
        req.as_reader().read_to_string(&mut body).unwrap();
        assert_eq!(serde_json::from_str::<Value>(&body).unwrap(), json!({"bands":[],"beat":null}));
        req.respond(tiny_http::Response::from_string("{}")).unwrap();
        stop_in(&mut session());
        assert!(!on(), "the flag must clear with the session");
    }

    /// Every command checks the window first, and the wall's two exit paths stop the music.
    #[test]
    fn every_command_checks_the_window_and_the_exits_stop_it() {
        let src = include_str!("wall2_keyboard.rs");
        assert_eq!(src.matches(concat!("#[tauri::", "command]")).count(), 4);
        assert_eq!(src.matches(concat!("crate::wall2_meet::require_", "wall2(window.label())?;")).count(), 4);
        let lib = include_str!("lib.rs");
        assert_eq!(lib.matches(concat!("wall2_keyboard::", "shutdown();")).count(), 2);
    }
}
