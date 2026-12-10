//! Wall 2 keys: send a short, fixed key chord to the program the owner is working in.
//!
//! A key is sent only when the owner clicks it on the wall, and only a chord that is written
//! in the local `keys.json` (or the small built-in default) for the program that was in front.
//! One widening: a set tied to programs (never the general set) whose program was not the one
//! in front goes to the topmost open window of its own programs instead (`pick_target`).
//! The page sends an app id and a key index; it never sends a chord, a key code or text. Each
//! step on the way fails closed with a fixed reason word (see `Refusal`), the only log line is
//! fixed words and numbers, and no window title leaves this module (a title is only compared
//! with the word Calendar). The one process name that does leave is the file
//! name of the program in front when it has no entry, so the owner can write one.
//!
//! The chord vocabulary is fixed (`parse_chord`): the modifiers Ctrl, Alt, Shift and Win, and
//! letters, digits, F1 to F24, Enter, Tab, Esc, Space, Backspace, Delete, Insert, Home, End,
//! PageUp, PageDown, the four arrows, the period, the backtick, the equals sign, and the volume
//! and media keys (VolumeUp, VolumeDown, VolumeMute, PlayPause, NextTrack, PrevTrack) as single
//! keys. A chord has at most six steps, a step has at most one ordinary key.
//!
//! A key is either a chord or a wall action (`wall2_keylib::WallAction`, a fixed list). Rust
//! runs a chord, and the two actions that are system calls (lock, monitors to sleep); for any
//! other action it answers with the fixed action name and the page runs the control that
//! already does it. Keys come from `keys.json` and from the fixed library (`wall2_keylib`).
//! Two exceptions to "a library key goes only to its group's programs", both only by a library id
//! from the wall2 window (`send_pass`): the three recording keys (`RECORDING_KEYS`, whose recorder
//! hotkeys are global) are sent whatever is in front while the native signal says a recorder is
//! running, only as their fixed chord; the three PowerToys tool keys (`TOOL_KEYS`) are sent
//! whatever is in front, only as their default shortcut.
//! Every decision below is a pure function with a test; the Win32 calls are in the `win`
//! module, compiled on Windows only.
#![cfg_attr(not(windows), allow(dead_code))]

use crate::wall2_keylib::{self, parse_action, LibAction, WallAction};
use crate::wall2_omni::require_wall2;
use crate::wall2_winutil::{exe_matches, Rect};
use crate::wall2_zones::{parse_fraction_zones, parse_zone_apps, FractionZone, ZoneApp};
use serde::Serialize;
use serde_json::Value;
use std::collections::HashSet;

// Section: limits

/// `keys.json` larger than this is not read.
const MAX_FILE_BYTES: u64 = 32 * 1024;
const MAX_APPS: usize = 12;
const MAX_KEYS: usize = 8;
/// The keys `pinned` in `keys.json` may hold.
const MAX_PINNED: usize = wall2_keylib::MAX_PINS;
const MAX_STEPS: usize = 6;
const MAX_CHORD_CHARS: usize = 64;
const MAX_LABEL_CHARS: usize = 16;
const MAX_ID_CHARS: usize = 24;
const MAX_EXE_CHARS: usize = 64;
/// The pause between the steps of a chord, in milliseconds. Fixed; the file cannot change it.
#[cfg_attr(not(windows), allow(dead_code))]
const STEP_GAP_MS: u64 = 150;
/// The pause between the two presses of a studio Go live or End show, in milliseconds.
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) const STUDIO_REPEAT_MS: u64 = 400;

// Section: chords

const CTRL: u8 = 1;
const ALT: u8 = 2;
const SHIFT: u8 = 4;
const WIN: u8 = 8;

/// The virtual-key codes of the modifiers, in the order they are pressed.
const MODIFIER_KEYS: [(u8, u16); 4] = [(CTRL, 0x11), (ALT, 0x12), (SHIFT, 0x10), (WIN, 0x5B)];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct Step {
    mods: u8,
    key: Option<u16>,
}

/// The virtual-key code of one ordinary key name, from the fixed vocabulary. Case does not
/// matter. None for anything else.
fn key_code(name: &str) -> Option<u16> {
    let n = name.to_ascii_lowercase();
    let b = n.as_bytes();
    if b.len() == 1 && b[0].is_ascii_lowercase() {
        return Some(b[0].to_ascii_uppercase() as u16);
    }
    if b.len() == 1 && b[0].is_ascii_digit() {
        return Some(b[0] as u16);
    }
    if let Some(num) = n.strip_prefix('f') {
        if let Ok(k) = num.parse::<u16>() {
            // No leading zero or plus sign: "f01" is not a key name.
            if (1..=24).contains(&k) && num == k.to_string() {
                return Some(0x70 + k - 1);
            }
        }
        return None;
    }
    Some(match n.as_str() {
        "enter" => 0x0D,
        "tab" => 0x09,
        "esc" => 0x1B,
        "space" => 0x20,
        "backspace" => 0x08,
        "delete" => 0x2E,
        "insert" => 0x2D,
        "home" => 0x24,
        "end" => 0x23,
        "pageup" => 0x21,
        "pagedown" => 0x22,
        "left" => 0x25,
        "up" => 0x26,
        "right" => 0x27,
        "down" => 0x28,
        // Punctuation that Windows shortcuts use.
        "." => 0xBE,
        "`" => 0xC0,
        "=" => 0xBB,
        // Volume and media keys, sent as single keys.
        "volumemute" => 0xAD,
        "volumedown" => 0xAE,
        "volumeup" => 0xAF,
        "nexttrack" => 0xB0,
        "prevtrack" => 0xB1,
        "playpause" => 0xB3,
        _ => return None,
    })
}

fn modifier_bit(name: &str) -> Option<u8> {
    match name.to_ascii_lowercase().as_str() {
        "ctrl" => Some(CTRL),
        "alt" => Some(ALT),
        "shift" => Some(SHIFT),
        "win" => Some(WIN),
        _ => None,
    }
}

/// Keys that need the extended flag when sent, so the arrows do not act as the number pad.
fn is_extended(vk: u16) -> bool {
    matches!(vk, 0x21..=0x28 | 0x2D | 0x2E | 0x5B)
}

/// Parse a chord such as `Alt+H, R` or `Win+Shift+S`: steps separated by commas, each a
/// combination of modifiers and at most one ordinary key. Returns None for anything outside
/// the vocabulary, an empty step or chord, a repeated modifier, more than one ordinary key
/// in a step, or more than six steps.
pub(crate) fn parse_steps(text: &str) -> Option<Vec<Step>> {
    if text.is_empty() || text.chars().count() > MAX_CHORD_CHARS {
        return None;
    }
    let mut steps = Vec::new();
    for part in text.split(',') {
        let mut mods = 0u8;
        let mut key = None;
        let mut any = false;
        for token in part.split('+') {
            let token = token.trim();
            if token.is_empty() || !token.is_ascii() {
                return None;
            }
            any = true;
            if let Some(bit) = modifier_bit(token) {
                if mods & bit != 0 {
                    return None;
                }
                mods |= bit;
            } else {
                let code = key_code(token)?;
                if key.is_some() {
                    return None;
                }
                key = Some(code);
            }
        }
        if !any {
            return None;
        }
        steps.push(Step { mods, key });
        if steps.len() > MAX_STEPS {
            return None;
        }
    }
    Some(steps)
}

/// One key event of a send plan, or the pause between two steps.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Event {
    Key { vk: u16, up: bool },
    Gap,
}

/// The events for a chord: per step, the modifiers go down in a fixed order, then the key
/// goes down and up, then the modifiers come up in reverse (modifiers are released last).
/// A gap sits between steps. Every down has an up.
pub(crate) fn plan_events(steps: &[Step]) -> Vec<Event> {
    let mut events = Vec::new();
    for (i, step) in steps.iter().enumerate() {
        if i > 0 {
            events.push(Event::Gap);
        }
        let held: Vec<u16> = MODIFIER_KEYS.iter().filter(|(bit, _)| step.mods & bit != 0).map(|(_, vk)| *vk).collect();
        for &vk in &held {
            events.push(Event::Key { vk, up: false });
        }
        if let Some(vk) = step.key {
            events.push(Event::Key { vk, up: false });
            events.push(Event::Key { vk, up: true });
        }
        for &vk in held.iter().rev() {
            events.push(Event::Key { vk, up: true });
        }
    }
    events
}

/// The keys still held after the first `sent` events of a plan were delivered, most recently
/// pressed last. The release after a failure is built from this.
pub(crate) fn still_down(events: &[Event], sent: usize) -> Vec<u16> {
    let mut down: Vec<u16> = Vec::new();
    for e in events.iter().take(sent) {
        if let Event::Key { vk, up } = *e {
            if up {
                down.retain(|&k| k != vk);
            } else if !down.contains(&vk) {
                down.push(vk);
            }
        }
    }
    down
}

/// Chords Windows does not accept from a program, so they could only fail or mislead: Win+L
/// (lock) and Ctrl+Alt+Delete. Alt+F4 stays allowed.
pub(crate) fn blocked_chord(steps: &[Step]) -> bool {
    steps.iter().any(|st| (st.mods & WIN != 0 && st.key == Some(b'L' as u16)) || (st.mods & CTRL != 0 && st.mods & ALT != 0 && st.key == Some(0x2E)))
}

/// The volume and media virtual keys: VolumeMute, VolumeDown, VolumeUp, NextTrack, PrevTrack,
/// PlayPause.
const GLOBAL_KEYS: [u16; 6] = [0xAD, 0xAE, 0xAF, 0xB0, 0xB1, 0xB3];

/// Whether a chord is exactly one of the volume or media keys, alone (no modifier, one step).
/// These act on the whole system, so they need no program in front and raise no window.
pub(crate) fn is_global_chord(steps: &[Step]) -> bool {
    matches!(steps, [Step { mods: 0, key: Some(vk) }] if GLOBAL_KEYS.contains(vk))
}

/// The three recording keys of the library and the chord each one must still be. Camtasia's
/// recorder hotkeys are global, so these may be sent whatever is in front, while a recorder is
/// running (`send_pass`).
pub(crate) const RECORDING_KEYS: [(&str, &str); 3] = [("rec-stop", "F10"), ("rec-toggle", "F9"), ("rec-marker", "Ctrl+M")];

/// The PowerToys keys that open a tool of their own over the whole screen (PowerToys Run, Color
/// picker, Text Extractor) and the default shortcut each must still be. PowerToys catches it
/// whatever is in front and the tool acts on no window, so the key is sent whatever is in front
/// (`send_pass`). A shortcut changed in PowerToys gets no pass and is checked like any other key,
/// since it could be anything (Alt+F4) and PowerToys may not be running to catch it.
/// "Keep window on top" and "Paste as plain text" act on the window in front and are not here.
pub(crate) const TOOL_KEYS: [(&str, &str); 3] = [("pt-run", "Alt+Space"), ("pt-color", "Win+Shift+C"), ("pt-ocr", "Win+Shift+T")];

/// Proof that a library key may skip the "program in front" check: a recording key while a
/// recorder runs, or a PowerToys tool key. It cannot be built anywhere but `send_pass`, so a send
/// that holds one has passed every condition.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct SendPass(());

/// The two exceptions to "a library key goes only to its group's programs". A recording key: the
/// id is one of `RECORDING_KEYS`, its chord is exactly the one listed for it, and `recording` (the
/// native signal, read in Rust by the command, never taken from the page) is true. A tool key: the
/// id is one of `TOOL_KEYS` and its chord is exactly the default listed for it. Anything else gets
/// None and is checked like any other key.
pub(crate) fn send_pass(id: &str, steps: &[Step], recording: bool) -> Option<SendPass> {
    let fixed_for = |list: &[(&str, &str)]| list.iter().find(|(key, _)| *key == id).and_then(|(_, chord)| parse_chord(chord)).is_some_and(|fixed| fixed == steps);
    let tool = fixed_for(&TOOL_KEYS);
    let rec = recording && fixed_for(&RECORDING_KEYS);
    (tool || rec).then_some(SendPass(()))
}

/// What a chord send must do first: Ok(true) to check the target and bring it forward, Ok(false)
/// to send at once (a global key), or the refusal.
pub(crate) fn plan_target(app: &AppDef, steps: &[Step], remembered: Option<&Remembered>, live: &Live) -> Result<bool, Refusal> {
    plan_target_for(app, steps, remembered, live, None)
}

/// `plan_target`, with the two exceptions: a `SendPass` sends at once, nothing is checked or
/// brought forward (the recorder's or PowerToys' hotkey is global).
pub(crate) fn plan_target_for(app: &AppDef, steps: &[Step], remembered: Option<&Remembered>, live: &Live, pass: Option<SendPass>) -> Result<bool, Refusal> {
    if is_global_chord(steps) || pass.is_some() {
        return Ok(false);
    }
    check_target(app, remembered, live).map(|_| true)
}

/// A chord in the fixed vocabulary that a program can send; None otherwise (see
/// `parse_steps` for the vocabulary rules and `blocked_chord` for the refused ones).
pub(crate) fn parse_chord(text: &str) -> Option<Vec<Step>> {
    parse_steps(text).filter(|steps| !blocked_chord(steps))
}

// Section: config

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct KeyDef {
    pub label: String,
    pub icon: String,
    pub action: KeyAction,
}

/// What a key does: press a chord, or run a wall action.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum KeyAction {
    Chord(Vec<Step>),
    Wall(WallAction),
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct AppDef {
    pub id: String,
    pub name: String,
    pub matcher: Matcher,
    /// Auto shows this set when no set of its own matches the program in front.
    pub fallback: bool,
    pub keys: Vec<KeyDef>,
}

/// Which programs a set accepts: its executable names (the file part, any case), or any
/// program (the general set).
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Matcher {
    Any,
    Exe(Vec<String>),
}

impl AppDef {
    /// Whether this set's own rule accepts a program, given its image path: the file part
    /// equals the entry's executable name, ignoring case; the general set accepts any.
    pub(crate) fn accepts(&self, image_path: &str) -> bool {
        match &self.matcher {
            Matcher::Any => true,
            Matcher::Exe(exes) => exes.iter().any(|exe| exe_matches(image_path, exe)),
        }
    }

    pub(crate) fn is_general(&self) -> bool {
        self.matcher == Matcher::Any
    }
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Config {
    pub apps: Vec<AppDef>,
    /// The keys `Always here` shows by default when `keys.json` names some; empty otherwise.
    pub pinned: Vec<KeyDef>,
    /// Optional placement rectangles and program rules used only by My zones.
    pub zones: Vec<FractionZone>,
    pub zone_apps: Vec<ZoneApp>,
}

/// The built-in default when there is no `keys.json`: no sets of its own. The built-in sets
/// (`with_builtin_sets`) and the default pins (`wall2_keylib::DEFAULT_PINS`) come from the
/// fixed library.
pub(crate) const DEFAULT_CONFIG: &str = r#"{"apps":[]}"#;

/// The icon names a key may use. The front end draws exactly these (`keyIcons.tsx`, and a test
/// there reads this list); anything else is a config error.
pub(crate) const ICON_NAMES: [&str; 54] = [
    "refresh",
    "screenshot",
    "camera",
    "clipboard",
    "desktop",
    "brush",
    "gauge",
    "code",
    "copy",
    "save",
    "undo",
    "search",
    "lock",
    "mic",
    "play",
    "window",
    "keyboard",
    "arrow-left",
    "arrow-right",
    "arrow-up",
    "bell",
    "bulb",
    "calendar",
    "chat",
    "checklist",
    "filter",
    "flag",
    "folder",
    "hand",
    "leaf",
    "link",
    "mail",
    "monitor-off",
    "moon",
    "next",
    "phone-off",
    "plus",
    "previous",
    "record",
    "screen-share",
    "settings",
    "shield",
    "sliders",
    "speaker",
    "sum",
    "table",
    "terminal",
    "timer",
    "timer-off",
    "tv",
    "video",
    "volume",
    "volume-low",
    "volume-off",
];

/// A short display text: ASCII letters, digits, spaces and a few marks; no control
/// characters; no leading or trailing space.
fn valid_label(s: &str, max: usize) -> bool {
    !s.is_empty()
        && s.chars().count() <= max
        && s == s.trim()
        && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, ' ' | '-' | '+' | '.' | '/' | '&' | '#'))
}

/// A lower case identifier: letters, digits and dashes.
pub(crate) fn valid_id(s: &str, max: usize) -> bool {
    !s.is_empty()
        && s.chars().count() <= max
        && s.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

/// A bare executable file name: no folder, ends in `.exe`, plain characters only.
fn valid_exe(s: &str) -> bool {
    let lower = s.to_ascii_lowercase();
    lower.len() > 4
        && lower.len() <= MAX_EXE_CHARS
        && lower.ends_with(".exe")
        && s == s.trim()
        && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | ' '))
}

/// One key of `keys.json`: a label, an icon from the fixed set and either a chord or a wall
/// action from the fixed list. `at` names the place for an error, `icon_at` the place for the
/// icon error (which names the set). The error text never repeats the file's own words.
fn parse_key(key: &Value, at: &str, icon_at: &str) -> Result<KeyDef, String> {
    let kf = |k: &str| key.get(k).and_then(Value::as_str);
    let label = kf("label").filter(|s| valid_label(s, MAX_LABEL_CHARS)).ok_or_else(|| format!("{at}: label is missing or not plain text"))?;
    let icon = kf("icon").filter(|s| ICON_NAMES.contains(s)).ok_or_else(|| format!("{icon_at}: icon is not one of the allowed names"))?;
    let action = match (key.get("action"), key.get("chord")) {
        (Some(_), Some(_)) => return Err(format!("{at}: give a chord or an action, not both")),
        (Some(a), None) => KeyAction::Wall(a.as_str().and_then(parse_action).ok_or_else(|| format!("{at}: action is not in the fixed list"))?),
        (None, _) => match kf("chord").and_then(parse_steps) {
            None => return Err(format!("{at}: chord is not in the allowed key list")),
            Some(steps) if blocked_chord(&steps) => return Err(format!("{at}: Windows does not accept that chord from a program")),
            Some(steps) => KeyAction::Chord(steps),
        },
    };
    Ok(KeyDef { label: label.to_string(), icon: icon.to_string(), action })
}

/// Set ids the file may not use: the pinned row, the page's "For you" page, and the built-in
/// sets' own prefix.
fn reserved_id(id: &str) -> bool {
    id == "pinned" || id == "foryou" || id.starts_with("lib-")
}

/// Read `keys.json` text. Any problem refuses the whole file with a message that names the
/// place (app and key number) and never repeats the file's own text.
pub(crate) fn parse_config(text: &str) -> Result<Config, String> {
    let root: Value = serde_json::from_str(text).map_err(|_| "keys.json is not valid JSON".to_string())?;
    let zones = parse_fraction_zones(root.get("zones"))?;
    let zone_apps = parse_zone_apps(root.get("zoneApps"), valid_exe)?;
    let apps = root.get("apps").and_then(Value::as_array).ok_or_else(|| "keys.json needs an \"apps\" list".to_string())?;
    if apps.len() > MAX_APPS {
        return Err(format!("keys.json has more than {MAX_APPS} apps"));
    }
    let mut ids = HashSet::new();
    let mut exes = HashSet::new();
    let mut general = false;
    let mut out = Vec::new();
    for (ai, app) in apps.iter().enumerate() {
        let n = ai + 1;
        let field = |k: &str| app.get(k).and_then(Value::as_str);
        let id = field("id").filter(|s| valid_id(s, MAX_ID_CHARS)).ok_or_else(|| format!("app {n}: id must be lower case letters, digits and dashes"))?;
        if reserved_id(id) {
            return Err(format!("app {n}: id is reserved"));
        }
        let name = field("name").filter(|s| valid_label(s, MAX_LABEL_CHARS)).ok_or_else(|| format!("app {n}: name is missing or not plain text"))?;
        let matcher = match (field("match"), app.get("match").is_some(), field("exe")) {
            (Some("*"), _, None) => Matcher::Any,
            (None, false, Some(exe)) if valid_exe(exe) => Matcher::Exe(vec![exe.to_string()]),
            (None, false, _) => return Err(format!("app {n}: exe must be a file name ending in .exe")),
            _ => return Err(format!("app {n}: match must be \"*\" and then exe is left out")),
        };
        if !ids.insert(id.to_string()) {
            return Err(format!("app {n}: id is used twice"));
        }
        match &matcher {
            Matcher::Any if general => return Err(format!("app {n}: only one general set is allowed")),
            Matcher::Any => general = true,
            Matcher::Exe(list) if !exes.insert(list[0].to_ascii_lowercase()) => return Err(format!("app {n}: exe is used twice")),
            Matcher::Exe(_) => {}
        }
        let keys = app.get("keys").and_then(Value::as_array).ok_or_else(|| format!("app {n}: needs a \"keys\" list"))?;
        if keys.is_empty() || keys.len() > MAX_KEYS {
            return Err(format!("app {n}: needs between 1 and {MAX_KEYS} keys"));
        }
        let mut defs = Vec::new();
        for (ki, key) in keys.iter().enumerate() {
            let m = ki + 1;
            defs.push(parse_key(key, &format!("app {n}, key {m}"), &format!("app {n} (set \"{id}\"), key {m}"))?);
        }
        let fallback = matcher == Matcher::Any;
        out.push(AppDef { id: id.to_string(), name: name.to_string(), matcher, fallback, keys: defs });
    }
    let mut pinned = Vec::new();
    if let Some(list) = root.get("pinned") {
        let list = list.as_array().ok_or_else(|| "pinned must be a list".to_string())?;
        if list.len() > MAX_PINNED {
            return Err(format!("pinned has more than {MAX_PINNED} keys"));
        }
        for (ki, key) in list.iter().enumerate() {
            let m = ki + 1;
            pinned.push(parse_key(key, &format!("pinned key {m}"), &format!("pinned key {m}"))?);
        }
    }
    Ok(Config { apps: out, pinned, zones, zone_apps })
}

/// The set Auto shows for the program in front: the one whose executable matches the file
/// part of its image path, else the fallback set (general), else none.
pub(crate) fn auto_set<'a>(config: &'a Config, image_path: &str) -> Option<&'a AppDef> {
    config.apps.iter().find(|a| !a.is_general() && a.accepts(image_path)).or_else(|| config.apps.iter().find(|a| a.fallback))
}

/// A key of a built-in set or a pin, from a library entry.
fn lib_key_def(e: &wall2_keylib::LibEntry) -> Option<KeyDef> {
    key_def_of(e, wall2_keylib::action_of(e)?)
}

/// A key from a library entry and the action it should carry.
fn key_def_of(e: &wall2_keylib::LibEntry, action: LibAction) -> Option<KeyDef> {
    let action = match action {
        LibAction::Wall(a) => KeyAction::Wall(a),
        LibAction::Chord(c) => KeyAction::Chord(c),
    };
    Some(KeyDef { label: e.label.to_string(), icon: e.icon.to_string(), action })
}

/// The config with the built-in sets from the library added after the file's own: a General
/// set (the fallback only when the file has none) and one set per app group, left out when the
/// file already has a set for any of its programs, so the file always wins.
pub(crate) fn with_builtin_sets(mut config: Config) -> Config {
    let has_general = config.apps.iter().any(|a| a.fallback);
    let file_exes: HashSet<String> = config
        .apps
        .iter()
        .filter_map(|a| match &a.matcher {
            Matcher::Exe(v) => Some(v.iter().map(|e| e.to_ascii_lowercase()).collect::<Vec<_>>()),
            Matcher::Any => None,
        })
        .flatten()
        .collect();
    for (id, name, group) in wall2_keylib::builtin_sets() {
        let (matcher, fallback) = match group {
            None => (Matcher::Any, !has_general),
            Some(g) => {
                let exes = wall2_keylib::group_exes(g);
                if exes.iter().any(|e| file_exes.contains(&e.to_ascii_lowercase())) {
                    continue;
                }
                (Matcher::Exe(exes), false)
            }
        };
        let keys: Vec<KeyDef> = wall2_keylib::builtin_set_ids(id).into_iter().filter_map(wall2_keylib::find).filter_map(lib_key_def).collect();
        if !keys.is_empty() {
            config.apps.push(AppDef { id: id.to_string(), name: name.to_string(), matcher, fallback, keys });
        }
    }
    config
}

// Section: refusals

/// Why a send did not happen. The page turns each word into one short line.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Refusal {
    /// A send is already running.
    Busy,
    /// No such app id or key index in the loaded config.
    NoKey,
    /// Nothing is remembered, or the remembered program is not that app, and no window of that
    /// app is open to use instead.
    NoApp,
    /// The remembered window is gone, hidden, or is now another program's.
    Gone,
    /// The program runs as administrator and the wall does not.
    Elevated,
    /// The window could not be brought to the front.
    NotForward,
    /// The keys could not be delivered.
    Failed,
    /// Not a Windows build.
    Unsupported,
    /// ShareX.exe was not found, or what was found failed the path checks.
    NotInstalled,
    /// The picked browser window's active tab is not StreamYard.
    NotStreamYard,
}

impl Refusal {
    pub(crate) fn word(self) -> &'static str {
        match self {
            Refusal::Busy => "busy",
            Refusal::NoKey => "no key",
            Refusal::NoApp => "no app",
            Refusal::Gone => "gone",
            Refusal::Elevated => "elevated",
            Refusal::NotForward => "not forward",
            Refusal::Failed => "failed",
            Refusal::Unsupported => "unsupported",
            Refusal::NotInstalled => "not installed",
            Refusal::NotStreamYard => "not streamyard",
        }
    }
}

/// What the program in front was when it was remembered.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Remembered {
    pub hwnd: isize,
    pub pid: u32,
    /// Full image path of the process.
    pub image: String,
}

/// What a live look at the remembered window found.
#[derive(Clone, Debug, Default)]
pub(crate) struct Live {
    pub exists: bool,
    pub visible: bool,
    /// The window still belongs to the process it did when it was remembered.
    pub same_process: bool,
    /// The image path of that process now; None when it cannot be read.
    pub image: Option<String>,
    /// A window of the wall itself.
    pub own: bool,
    /// Out of reach: elevated while the wall is not.
    pub elevated: bool,
}

/// The checks before anything is brought forward or sent, in order. Ok only when the
/// remembered window is the entry's app and is alive, visible, the same process, not the
/// wall, and reachable.
pub(crate) fn check_target(app: &AppDef, remembered: Option<&Remembered>, live: &Live) -> Result<(), Refusal> {
    let rem = remembered.ok_or(Refusal::NoApp)?;
    if !app.accepts(&rem.image) {
        return Err(Refusal::NoApp);
    }
    if live.own {
        return Err(Refusal::NoApp);
    }
    if !live.exists || !live.visible || !live.same_process {
        return Err(Refusal::Gone);
    }
    match (&app.matcher, &live.image) {
        (Matcher::Any, _) => {}
        (Matcher::Exe(_), Some(img)) if app.accepts(img) => {}
        _ => return Err(Refusal::Gone),
    }
    if live.elevated {
        return Err(Refusal::Elevated);
    }
    Ok(())
}

/// One top-level window as the picker sees it.
#[derive(Clone, Debug, PartialEq, Eq)]
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub(crate) struct Cand {
    pub hwnd: isize,
    pub pid: u32,
    /// Full image path of the window's process.
    pub image: String,
    pub visible: bool,
    /// It has an owner window (a dialog or tool window), so it is not a main window.
    pub owned: bool,
    pub has_title: bool,
    /// The title is that of a main Outlook window, not a compose, reminder or other pop-out
    /// (only set for a window the set accepts).
    pub main: bool,
    /// Hidden by the shell (another virtual desktop, a suspended app), though marked visible.
    pub cloaked: bool,
    /// The title starts with the word Calendar (only set for a window the set accepts).
    pub calendar: bool,
    /// The title contains the word Meeting, so it is a call window (only set for a window the set accepts).
    pub call: bool,
    /// The window's area in pixels, to tell the biggest window of an app when no title says which is the call.
    pub area: i64,
}

#[cfg_attr(not(any(windows, test)), allow(dead_code))]
fn usable(app: &AppDef, c: &Cand) -> bool {
    c.visible && !c.cloaked && !c.owned && c.has_title && c.main && app.accepts(&c.image)
}

#[cfg_attr(not(any(windows, test)), allow(dead_code))]
fn remembered_of(c: &Cand) -> Remembered {
    Remembered { hwnd: c.hwnd, pid: c.pid, image: c.image.clone() }
}

/// The window a key goes to: the remembered one when the set accepts it (the rule until now);
/// else, for a set tied to programs only (never the general set), the topmost window of those
/// programs (`candidates` is in z order, topmost first) that is a visible, uncloaked, unowned
/// main Outlook window.
/// None when there is no such window.
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub(crate) fn pick_target(app: &AppDef, remembered: Option<&Remembered>, candidates: &[Cand]) -> Option<Remembered> {
    if let Some(rem) = remembered.filter(|r| app.accepts(&r.image)) {
        return Some(rem.clone());
    }
    match app.matcher {
        Matcher::Any => None,
        Matcher::Exe(_) => candidates.iter().find(|c| usable(app, c)).map(remembered_of),
    }
}

/// The window "Open in Teams" and "Open in Zoom" bring forward during a call, from the visible, uncloaked, unowned,
/// titled windows of the app's programs (`candidates` is in z order, topmost first): the topmost one whose title says
/// Meeting (the call window; Zoom's is "Zoom Meeting"), else the largest. None when the app has no such window.
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub(crate) fn pick_call_window(app: &AppDef, candidates: &[Cand]) -> Option<Remembered> {
    let usable: Vec<&Cand> = candidates.iter().filter(|c| c.visible && !c.cloaked && !c.owned && c.has_title && app.accepts(&c.image)).collect();
    let mut best: Option<&Cand> = None;
    for c in &usable {
        if best.map_or(true, |b| c.area > b.area) {
            best = Some(c);
        }
    }
    usable.iter().find(|c| c.call).copied().or(best).map(remembered_of)
}

/// The library set of a call app (`teams` or `zoom`): the programs its keys go to. None for any other word.
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
fn call_app(kind: &str) -> Option<AppDef> {
    let id = match kind {
        "teams" => "teams-mute",
        "zoom" => "zoom-mute",
        _ => return None,
    };
    resolve_library(id).ok().map(|(set, _)| set)
}

/// Bring the Teams or Zoom window forward (restored if minimised). `kind` is `teams` or `zoom`. Answers `failed` when
/// there is no such window or it did not come forward.
#[cfg(windows)]
pub(crate) async fn front_call_window(kind: &str) -> Result<(), String> {
    let app = call_app(kind).ok_or_else(|| Refusal::Failed.word().to_string())?;
    let raised = tauri::async_runtime::spawn_blocking(move || win::raise_call_window(&app)).await.map_err(|_| Refusal::Busy.word().to_string())?;
    if raised {
        Ok(())
    } else {
        Err(Refusal::Failed.word().to_string())
    }
}

#[cfg(not(windows))]
pub(crate) async fn front_call_window(kind: &str) -> Result<(), String> {
    let _ = kind;
    Err(Refusal::Unsupported.word().to_string())
}

/// Open in Teams / Open in Zoom during a call: brings that app's window to the front. Only the Wall 2 window may call it
/// (`forbidden` otherwise). `kind` is `teams` or `zoom`; any failure answers a fixed word.
#[tauri::command]
pub async fn wall2_call_front(window: tauri::WebviewWindow, kind: String) -> Result<(), String> {
    require_wall2(window.label())?;
    front_call_window(&kind).await
}

/// The one chord the Open event path ever sends, and only as a last resort: New Outlook's own
/// "Go to Calendar" shortcut. It is a global hotkey for some programs (a screen annotation tool
/// can own Ctrl+2), so it is sent only after the Calendar button was tried through UI Automation
/// and a probe showed no other program holds the chord. If another program does, nothing is sent
/// and the window is only raised.
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
const OUTLOOK_CALENDAR_CHORD: &str = "Ctrl+2";

/// What to do for an Open event: raise a usable window already titled Calendar (no key is sent),
/// else switch the usable main Outlook window to its Calendar (first by invoking its own
/// Calendar button through UI Automation, then Ctrl+2 only when no other program holds that
/// hotkey, else just raise it), else launch the Calendar.
#[derive(Debug, PartialEq)]
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub(crate) enum CalendarAction {
    Raise(Remembered),
    Switch(Remembered),
    Launch,
}

#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub(crate) fn calendar_action(app: &AppDef, candidates: &[Cand]) -> CalendarAction {
    if app.is_general() {
        return CalendarAction::Launch;
    }
    if let Some(c) = candidates.iter().find(|c| usable(app, c) && c.calendar) {
        return CalendarAction::Raise(remembered_of(c));
    }
    match candidates.iter().find(|c| usable(app, c)) {
        Some(c) => CalendarAction::Switch(remembered_of(c)),
        None => CalendarAction::Launch,
    }
}

/// The new top-level Outlook window a launch produced: the topmost usable window of the set,
/// titled Calendar, that was not open before (`before` holds every top-level handle of the set
/// seen before the launch, usable or not, so a cloaked or still-loading window is never new).
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub(crate) fn new_window(app: &AppDef, before: &[isize], candidates: &[Cand]) -> Option<isize> {
    if app.is_general() {
        return None;
    }
    candidates.iter().find(|c| usable(app, c) && c.calendar && !before.contains(&c.hwnd)).map(|c| c.hwnd)
}

/// True when the launch only activated an Outlook window that already existed: the foreground
/// moved, after the wait began, to one of the handles seen before the launch. An Outlook window
/// that was already in front when the wait began proves nothing (the wall may not take focus),
/// so the wait runs on.
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub(crate) fn launch_reused_window(foreground: isize, at_start: isize, before: &[isize]) -> bool {
    foreground != 0 && foreground != at_start && before.contains(&foreground)
}

/// Whether the Calendar key may be sent: the send guard is held, the target passed the checks
/// and the target is confirmed in front. Any one missing means nothing is sent.
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub(crate) fn may_send_calendar_key(guard_taken: bool, target_checked: bool, foreground_confirmed: bool) -> bool {
    guard_taken && target_checked && foreground_confirmed
}

/// One element of Outlook's UI Automation tree, reduced to what the picker needs.
#[derive(Debug, Clone, PartialEq)]
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub(crate) struct UiaNode {
    pub control_type: UiaControl,
    /// The raw UI Automation control type id, for the click log only.
    pub type_id: i32,
    pub name: String,
    pub left: i32,
    pub width: i32,
    pub height: i32,
    /// False when UI Automation reports the element offscreen.
    pub visible: bool,
}

/// Control types the Calendar rail item may be exposed as.
#[derive(Debug, Clone, Copy, PartialEq)]
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub(crate) enum UiaControl {
    Button,
    TabItem,
    ListItem,
    Hyperlink,
    MenuItem,
    Other,
}

/// UI Automation control type ids (UIA_ButtonControlTypeId and the rest) to the kinds above.
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub(crate) fn control_from_id(id: i32) -> UiaControl {
    match id {
        50000 => UiaControl::Button,
        50019 => UiaControl::TabItem,
        50007 => UiaControl::ListItem,
        50005 => UiaControl::Hyperlink,
        50011 => UiaControl::MenuItem,
        _ => UiaControl::Other,
    }
}

/// How far right of the Outlook window's left edge the navigation rail's items may sit.
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub(crate) const RAIL_MAX_OFFSET: i32 = 120;

/// The Calendar item: a visible element of an accepted type with a non-empty rectangle whose
/// name, trimmed and ignoring case, is "Calendar", and that sits in the navigation rail: its left
/// edge is within `RAIL_MAX_OFFSET` px of `window_left` (a Calendar control inside a page is
/// never accepted, so nothing else is pressed). A Button or TabItem is preferred over the other
/// types; then the leftmost; the first listed on a tie. Returns an index into `nodes`, or None
/// when no element passes (the caller then activates nothing).
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub(crate) fn pick_calendar_element(nodes: &[UiaNode], window_left: i32) -> Option<usize> {
    nodes
        .iter()
        .enumerate()
        .filter(|(_, n)| {
            n.control_type != UiaControl::Other
                && n.name.trim().eq_ignore_ascii_case("Calendar")
                && n.visible
                && n.width > 0
                && n.height > 0
                && n.left >= window_left.saturating_sub(8)
                && n.left <= window_left.saturating_add(RAIL_MAX_OFFSET)
        })
        .min_by_key(|(_, n)| (!matches!(n.control_type, UiaControl::Button | UiaControl::TabItem), n.left))
        .map(|(i, _)| i)
}

/// A rectangle in screen pixels: left, top, right, bottom.
pub(crate) type ScreenRect = (i32, i32, i32, i32);

/// What to do after the Calendar item was pressed through a pattern.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub(crate) enum ClickPlan {
    /// The window title already shows Calendar: nothing more is sent.
    Verified,
    /// Click the centre of the item, in screen pixels (still subject to the live checks).
    At(i32, i32),
    /// Do not click; the fixed word says why.
    Skip(&'static str),
}

/// Every fixed word `click_skip` can carry. The log keeps only lowercase letters and hyphens,
/// so each is that. The code returns these constants, never a literal, and a test checks the
/// whole list.
pub(crate) mod skip {
    pub const TITLE_OK: &str = "title-ok";
    pub const LATE: &str = "late";
    pub const ABANDONED: &str = "abandoned";
    pub const NO_RECT: &str = "no-rect";
    pub const NO_WINDOW: &str = "no-window";
    pub const OUTSIDE_WINDOW: &str = "outside-window";
    pub const OUTSIDE_RAIL: &str = "outside-rail";
    pub const NOT_FOREGROUND: &str = "not-foreground";
    pub const OTHER_WINDOW: &str = "other-window";
    pub const NO_SCREEN: &str = "no-screen";
    pub const NO_CURSOR: &str = "no-cursor";
    pub const SEND_FAILED: &str = "send-failed";
    pub const PARTIAL_SEND: &str = "partial-send";
    pub const BUTTON_HELD: &str = "button-held";
    pub const MODIFIER_HELD: &str = "modifier-held";
    pub const DPI_UNAWARE: &str = "dpi-unaware";
    pub const RESTORE_FAILED: &str = "restore-failed";
    pub const NONE: &str = "none";
}

#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub(crate) const SKIP_WORDS: &[&str] = &[
    skip::TITLE_OK,
    skip::LATE,
    skip::ABANDONED,
    skip::NO_RECT,
    skip::NO_WINDOW,
    skip::OUTSIDE_WINDOW,
    skip::OUTSIDE_RAIL,
    skip::NOT_FOREGROUND,
    skip::OTHER_WINDOW,
    skip::NO_SCREEN,
    skip::NO_CURSOR,
    skip::SEND_FAILED,
    skip::PARTIAL_SEND,
    skip::BUTTON_HELD,
    skip::MODIFIER_HELD,
    skip::DPI_UNAWARE,
    skip::RESTORE_FAILED,
    skip::NONE,
];

/// Decide whether a real click is wanted, from facts that need no live window lookup. Order:
/// the title showing Calendar ends it (never a click on a switch that worked); then the
/// deadline; then the item's rectangle must be non-empty and the window's rectangle known; then
/// the click point (the item's centre) must lie inside the window, inside the item, and in the
/// navigation rail: its x within `RAIL_MAX_OFFSET` px right of the window's left edge, so a wide
/// item whose centre falls outside the rail is never clicked.
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub(crate) fn click_plan(title_calendar: bool, live: bool, item: Option<ScreenRect>, window: Option<ScreenRect>) -> ClickPlan {
    if title_calendar {
        return ClickPlan::Verified;
    }
    if !live {
        return ClickPlan::Skip(skip::LATE);
    }
    let Some((l, t, r, b)) = item.filter(|&(l, t, r, b)| r > l && b > t) else {
        return ClickPlan::Skip(skip::NO_RECT);
    };
    let Some((wl, wt, wr, wb)) = window.filter(|&(l, t, r, b)| r > l && b > t) else {
        return ClickPlan::Skip(skip::NO_WINDOW);
    };
    let (x, y) = (l + (r - l) / 2, t + (b - t) / 2);
    if x < wl || x >= wr || y < wt || y >= wb {
        return ClickPlan::Skip(skip::OUTSIDE_WINDOW);
    }
    if x < wl || x > wl.saturating_add(RAIL_MAX_OFFSET) || x < l || x >= r || y < t || y >= b {
        return ClickPlan::Skip(skip::OUTSIDE_RAIL);
    }
    ClickPlan::At(x, y)
}

/// The live checks just before the pointer moves: the Outlook window is in front, and the
/// window under the point has the Outlook window as its root. A skip word, or None when the
/// click may go ahead.
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub(crate) fn click_ready(foreground: bool, root_is_outlook: bool) -> Option<&'static str> {
    if !foreground {
        Some(skip::NOT_FOREGROUND)
    } else if !root_is_outlook {
        Some(skip::OTHER_WINDOW)
    } else {
        None
    }
}

/// Whether `GetAsyncKeyState` says the key is down (the high bit, which makes the value negative).
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub(crate) fn key_is_down(raw: i16) -> bool {
    raw < 0
}

/// Virtual-key codes whose being held refuses a click: the mouse buttons, then Ctrl, Shift, Alt
/// (VK_CONTROL, VK_SHIFT, VK_MENU) and both Windows keys.
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub(crate) const BUTTON_KEYS: [i32; 3] = [0x01, 0x02, 0x04];
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub(crate) const MODIFIER_KEYS_HELD: [i32; 5] = [0x11, 0x10, 0x12, 0x5B, 0x5C];

/// How close the pointer must be to the injected point to count as still being there (the
/// normalised absolute point rounds to the nearest pixel).
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub(crate) const POINTER_SLACK: i32 = 2;

/// Everything the click reads or does in the world, so the decision can be tested without one.
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub(crate) trait ClickEnv {
    /// The activation gate still allows the click (the search was not abandoned or finished).
    fn gate_active(&self) -> bool;
    /// The caller's absolute deadline has not passed.
    fn before_deadline(&self) -> bool;
    fn buttons_held(&self) -> bool;
    fn modifiers_held(&self) -> bool;
    fn dpi_aware(&self) -> bool;
    /// Cross-process: the item's rectangle. May block.
    fn item_rect(&self) -> Option<ScreenRect>;
    /// Cross-process: the window's rectangle. May block.
    fn window_rect(&self) -> Option<ScreenRect>;
    /// The virtual screen: left, top, width, height.
    fn virtual_screen(&self) -> (i32, i32, i32, i32);
    fn foreground(&self) -> bool;
    fn root_is_outlook(&self, x: i32, y: i32) -> bool;
    fn cursor(&self) -> Option<(i32, i32)>;
    /// One SendInput batch: absolute move to the point, left down, left up. Returns how many of
    /// the three went in.
    fn send_click(&mut self, ax: i32, ay: i32) -> usize;
    /// A lone left-button release.
    fn send_left_up(&mut self) -> bool;
    fn set_cursor(&mut self, x: i32, y: i32) -> bool;
}

/// How `click_sequence` ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub(crate) enum ClickEnd {
    /// The title showed Calendar; nothing was sent.
    Verified,
    /// Nothing was clicked; the fixed word says why.
    Skip(&'static str),
    /// A click went in; the word is `none`, or `restore-failed` when the pointer could not be put back.
    Clicked(&'static str),
}

#[cfg_attr(not(any(windows, test)), allow(dead_code))]
fn gate_word(env: &dyn ClickEnv) -> Option<&'static str> {
    if !env.gate_active() {
        Some(skip::ABANDONED)
    } else if !env.before_deadline() {
        Some(skip::LATE)
    } else {
        None
    }
}

#[cfg_attr(not(any(windows, test)), allow(dead_code))]
fn input_word(env: &dyn ClickEnv) -> Option<&'static str> {
    if env.buttons_held() {
        Some(skip::BUTTON_HELD)
    } else if env.modifiers_held() {
        Some(skip::MODIFIER_HELD)
    } else {
        None
    }
}

/// The whole real-click decision and send, in order. Nothing is sent unless, right before the
/// one SendInput batch: the gate is still active and the deadline has not passed, no mouse
/// button or modifier is held, the process is per-monitor DPI aware, the click point (centre of
/// the item, re-read after the blocking calls) lies inside the window, the item and the rail,
/// Outlook is in front, and the window under the point has Outlook as its root. The batch
/// carries its own absolute position (move, down, up), so the pointer cannot have strayed. A
/// partial insertion releases the button. The pointer is put back only when it is still at the
/// injected point.
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub(crate) fn click_sequence(env: &mut dyn ClickEnv, title_calendar: bool) -> ClickEnd {
    if title_calendar {
        return ClickEnd::Verified;
    }
    if let Some(w) = gate_word(env).or_else(|| input_word(env)) {
        return ClickEnd::Skip(w);
    }
    if !env.dpi_aware() {
        return ClickEnd::Skip(skip::DPI_UNAWARE);
    }
    // Each cross-process read can block: look at the gate and the clock again after it.
    let item = env.item_rect();
    if let Some(w) = gate_word(env) {
        return ClickEnd::Skip(w);
    }
    let window = env.window_rect();
    if let Some(w) = gate_word(env) {
        return ClickEnd::Skip(w);
    }
    let (x, y) = match click_plan(false, true, item, window) {
        ClickPlan::At(x, y) => (x, y),
        ClickPlan::Skip(w) => return ClickEnd::Skip(w),
        ClickPlan::Verified => return ClickEnd::Verified,
    };
    let (vx, vy, vw, vh) = env.virtual_screen();
    let Some((ax, ay)) = virtual_desk_coords(x, y, vx, vy, vw, vh) else {
        return ClickEnd::Skip(skip::NO_SCREEN);
    };
    let ready = |env: &dyn ClickEnv| click_ready(env.foreground(), env.root_is_outlook(x, y));
    if let Some(w) = ready(env) {
        return ClickEnd::Skip(w);
    }
    let Some(saved) = env.cursor() else {
        return ClickEnd::Skip(skip::NO_CURSOR);
    };
    // The last look, with nothing blocking between it and the send.
    if let Some(w) = gate_word(env).or_else(|| input_word(env)).or_else(|| ready(env)) {
        return ClickEnd::Skip(w);
    }
    let sent = env.send_click(ax, ay);
    let mut end = match sent {
        3 => ClickEnd::Clicked(skip::NONE),
        2 => {
            // The button went down and the release did not: let it up.
            let _ = env.send_left_up();
            ClickEnd::Skip(skip::PARTIAL_SEND)
        }
        _ => ClickEnd::Skip(skip::SEND_FAILED),
    };
    // Put the pointer back, but only if it is still where the click put it.
    if sent > 0 && saved != (x, y) {
        if let Some((cx, cy)) = env.cursor() {
            if (cx - x).abs() <= POINTER_SLACK && (cy - y).abs() <= POINTER_SLACK && !env.set_cursor(saved.0, saved.1) {
                if let ClickEnd::Clicked(_) = end {
                    end = ClickEnd::Clicked(skip::RESTORE_FAILED);
                }
            }
        }
    }
    end
}

/// A screen point as SendInput wants it with MOUSEEVENTF_VIRTUALDESK: 0 to 65535 across the
/// virtual screen (origin `vx`,`vy`, size `vw`,`vh`), rounded to nearest. None when the virtual
/// screen is smaller than two pixels in either direction.
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub(crate) fn virtual_desk_coords(x: i32, y: i32, vx: i32, vy: i32, vw: i32, vh: i32) -> Option<(i32, i32)> {
    if vw < 2 || vh < 2 {
        return None;
    }
    let norm = |v: i32, origin: i32, size: i32| -> i32 {
        let d = (size - 1) as i64;
        let n = ((v - origin) as i64).clamp(0, d) * 65535;
        ((n + d / 2) / d) as i32
    };
    Some((norm(x, vx, vw), norm(y, vy, vh)))
}

/// Activation gate shared by the click and its UI Automation thread.
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub(crate) const GATE_IDLE: u8 = 0;
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub(crate) const GATE_ACTIVE: u8 = 1;
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub(crate) const GATE_ABANDONED: u8 = 2;

/// The search thread claims the right to press an element. False once the caller gave up.
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub(crate) fn claim_activation(gate: &std::sync::atomic::AtomicU8) -> bool {
    use std::sync::atomic::Ordering::SeqCst;
    gate.compare_exchange(GATE_IDLE, GATE_ACTIVE, SeqCst, SeqCst).is_ok()
}

/// The search thread's press did not work: the claim is handed back so the search may go on.
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub(crate) fn release_activation(gate: &std::sync::atomic::AtomicU8) {
    use std::sync::atomic::Ordering::SeqCst;
    let _ = gate.compare_exchange(GATE_ACTIVE, GATE_IDLE, SeqCst, SeqCst);
}

/// The click phase is over (a click went in, or none was wanted): nothing may click after this.
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub(crate) const GATE_DONE: u8 = 3;

/// The click phase ends: the gate moves from ACTIVE to DONE, so nothing clicks after it.
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub(crate) fn finish_activation(gate: &std::sync::atomic::AtomicU8) {
    use std::sync::atomic::Ordering::SeqCst;
    let _ = gate.compare_exchange(GATE_ACTIVE, GATE_DONE, SeqCst, SeqCst);
}

/// The caller gives up on the search. The gate becomes ABANDONED whether it was idle or already
/// active, so neither a press nor the click that follows it can start afterwards. Returns true
/// when a press was already claimed (so it counts as pressed); false when the gate was closed
/// before any press.
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub(crate) fn abandon_search(gate: &std::sync::atomic::AtomicU8) -> bool {
    use std::sync::atomic::Ordering::SeqCst;
    match gate.swap(GATE_ABANDONED, SeqCst) {
        GATE_IDLE | GATE_ABANDONED => false,
        _ => true,
    }
}

/// How a UI Automation search ended.
#[derive(Debug, Clone, Copy, PartialEq)]
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub(crate) enum SearchEnd {
    /// An element was pressed (or a press had started when the caller gave up).
    Invoked,
    /// Nothing was pressed.
    Missed,
    /// A previous search is still running: this click only raises.
    Busy,
}

/// What a Calendar switch did, step by step.
#[derive(Debug, Clone, Copy, PartialEq)]
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub(crate) struct SwitchResult {
    pub end: SearchEnd,
    pub probe: Option<Probe>,
    /// The window is in front after every step above.
    pub front: bool,
}

/// The steps of a Calendar switch, in order: raise the window (a minimised or covered Chromium
/// window reports offscreen items), search and press, probe Ctrl+2 only when the search found
/// nothing (never when it pressed something or was busy), then confirm the window is in front
/// and raise it again if it is not (the press or the probe may have changed the foreground).
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub(crate) fn run_switch(
    raise: impl FnOnce(),
    search: impl FnOnce() -> SearchEnd,
    probe: impl FnOnce() -> Probe,
    in_front: impl FnOnce() -> bool,
    raise_again: impl FnOnce() -> bool,
) -> SwitchResult {
    raise();
    let end = search();
    let probe = if end == SearchEnd::Missed { Some(probe()) } else { None };
    let front = in_front() || raise_again();
    SwitchResult { end, probe, front }
}

/// Result of trying to register Ctrl+2 as a hotkey.
#[derive(Debug, Clone, Copy, PartialEq)]
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub(crate) enum Probe {
    Free,
    Owned,
    Error,
}

/// ERROR_HOTKEY_ALREADY_REGISTERED (1409) means another program owns the chord; any other
/// failure is an unknown state. Accepts the raw code or an HRESULT carrying it
/// (0x80070581, FACILITY_WIN32): only the low 16 bits are compared, and only when the high
/// half is empty or the Win32 facility.
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub(crate) fn probe_from_error(code: u32) -> Probe {
    let win32 = code >> 16 == 0 || code >> 16 == 0x8007;
    if win32 && code & 0xFFFF == 1409 {
        Probe::Owned
    } else {
        Probe::Error
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub(crate) enum Route {
    Done,
    SendKey,
    RaiseOnly,
}

/// After the button invoke: done when it worked (no probe was taken, so `probe` is None); the
/// key only when the probe found the chord free; otherwise (owned, unknown, or no probe)
/// raise the window and send nothing.
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub(crate) fn calendar_route(invoked: bool, probe: Option<Probe>) -> Route {
    if invoked {
        return Route::Done;
    }
    match probe {
        Some(Probe::Free) => Route::SendKey,
        Some(Probe::Owned) | Some(Probe::Error) | None => Route::RaiseOnly,
    }
}

/// What the Outlook click reports to its caller. The caller starts a second window with the
/// `outlookcal:` scheme when this is false, so it is true whenever an Outlook window was found,
/// whatever the route and whatever the raise returned: raising is best effort (the foreground
/// lock may refuse it). False only when no Outlook window exists.
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub(crate) fn calendar_handled(target_found: bool, route: Option<Route>, raise_ok: bool) -> bool {
    let _ = (route, raise_ok);
    target_found
}

/// Other usable Outlook windows, topmost first, whose frame a new window may copy.
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub(crate) fn siblings(app: &AppDef, new: isize, candidates: &[Cand]) -> Vec<isize> {
    candidates.iter().filter(|c| c.hwnd != new && usable(app, c)).map(|c| c.hwnd).collect()
}

/// The left third of a work area, full height.
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub(crate) fn left_third(work: Rect) -> Rect {
    Rect { left: work.left, top: work.top, right: work.left + work.width() / 3, bottom: work.bottom }
}

/// Where a new Outlook window goes: the frame of another open Outlook window when there is one
/// (`sibling`), else the left third of the largest work area. None when neither is known.
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub(crate) fn placement_target(sibling: Option<Rect>, work_areas: &[Rect]) -> Option<Rect> {
    if let Some(r) = sibling.filter(|r| r.width() > 0 && r.height() > 0) {
        return Some(r);
    }
    work_areas
        .iter()
        .filter(|w| w.width() > 0 && w.height() > 0)
        .max_by_key(|w| i64::from(w.width()) * i64::from(w.height()))
        .map(|w| left_third(*w))
}

/// The set the Open event path uses: New Outlook's own program only.
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
fn new_outlook_set() -> AppDef {
    AppDef { id: "olk".to_string(), name: "New Outlook".to_string(), matcher: Matcher::Exe(vec!["olk.exe".to_string()]), fallback: false, keys: Vec::new() }
}

/// Show New Outlook's Calendar in a window that is already open: raise one titled Calendar
/// (no key), else press its Calendar button, else (hotkey free) send Ctrl+2. The key goes only
/// after that window passes the same checks and send guard as any key and is confirmed in front.
/// True whenever an Outlook window was found, even if a step refused (see `calendar_handled`);
/// false only when no window exists (or the send guard is busy), so the caller starts the Calendar.
#[cfg(windows)]
pub(crate) fn show_outlook_calendar() -> bool {
    win::show_outlook_calendar(&new_outlook_set())
}

#[cfg(not(windows))]
pub(crate) fn show_outlook_calendar() -> bool {
    false
}

/// Every New Outlook top-level window open now (usable or not), to tell a window a launch makes
/// from the ones before it.
#[cfg(windows)]
pub(crate) fn outlook_windows() -> Vec<isize> {
    win::outlook_windows(&new_outlook_set())
}

#[cfg(not(windows))]
pub(crate) fn outlook_windows() -> Vec<isize> {
    Vec::new()
}

/// After `outlookcal:` was launched: wait up to about six seconds for a new Outlook window, then
/// move it to where Outlook normally sits. Best effort, never blocks longer than that.
#[cfg(windows)]
pub(crate) fn place_new_outlook_window(before: &[isize]) {
    win::place_new_outlook_window(&new_outlook_set(), before);
}

#[cfg(not(windows))]
pub(crate) fn place_new_outlook_window(_before: &[isize]) {}

// Section: commands

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct KeyInfo {
    pub label: String,
    pub icon: String,
    /// The wall action name when the key runs one (never a chord).
    pub action: Option<String>,
}

fn key_info(k: &KeyDef) -> KeyInfo {
    KeyInfo {
        label: k.label.clone(),
        icon: k.icon.clone(),
        action: match &k.action {
            KeyAction::Wall(a) => Some(a.name()),
            KeyAction::Chord(_) => None,
        },
    }
}

/// One set as the row shows it: name and key labels and icons only, never a chord.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SetInfo {
    pub id: String,
    pub name: String,
    pub general: bool,
    pub keys: Vec<KeyInfo>,
}

/// What the row shows: every set (so the page can step through them), the one Auto picks for
/// the program in front, and what is in front. `front` is `app` (a program is remembered),
/// or `idle` (nothing remembered yet). `exe` is the file name of that program, given only
/// when no set of its own matches it, so the owner can write one.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KeysSummary {
    pub front: &'static str,
    pub auto_id: Option<String>,
    pub exe: Option<String>,
    pub sets: Vec<SetInfo>,
    /// `file` when `keys.json` is in use, `default` for the built-in one.
    pub source: &'static str,
    /// What "Always here" shows until the owner picks his own: `lib:<id>` for a library key,
    /// `file:<n>` for the n-th key of `pinned` in `keys.json`.
    pub default_pins: Vec<String>,
    /// The keys of `pinned` in `keys.json` (labels and icons only), for `file:<n>` pins.
    pub file_pins: Vec<KeyInfo>,
}

/// Build the summary from the config and what was remembered. Pure.
pub(crate) fn summarise(config: &Config, source: &'static str, remembered: Option<&Remembered>) -> KeysSummary {
    let sets = config
        .apps
        .iter()
        .map(|a| SetInfo {
            id: a.id.clone(),
            name: a.name.clone(),
            general: a.is_general(),
            keys: a.keys.iter().map(key_info).collect(),
        })
        .collect();
    let default_pins: Vec<String> = if config.pinned.is_empty() {
        wall2_keylib::DEFAULT_PINS.iter().map(|id| format!("lib:{id}")).collect()
    } else {
        (0..config.pinned.len()).map(|i| format!("file:{i}")).collect()
    };
    let file_pins: Vec<KeyInfo> = config.pinned.iter().map(key_info).collect();
    let Some(rem) = remembered else {
        return KeysSummary { front: "idle", auto_id: None, exe: None, sets, source, default_pins, file_pins };
    };
    let auto = auto_set(config, &rem.image);
    let own = auto.is_some_and(|a| !a.is_general());
    KeysSummary {
        front: "app",
        auto_id: auto.map(|a| a.id.clone()),
        exe: (!own).then(|| crate::wall2_winutil::exe_file_part(&rem.image)).filter(|e| valid_exe(e)),
        sets,
        source,
        default_pins,
        file_pins,
    }
}

/// The loaded config from what reading the file gave: only a file that does not exist falls
/// back to the built-in keys; any other failure is the fixed "could not be read" state, with no
/// keys offered. An invalid file is an error too, never silently replaced.
pub(crate) fn config_from_read(read: Result<Vec<u8>, std::io::ErrorKind>) -> Result<(Config, &'static str), String> {
    let buf = match read {
        Err(std::io::ErrorKind::NotFound) => return parse_config(DEFAULT_CONFIG).map(|c| (c, "default")),
        Err(_) => return Err(UNREADABLE.to_string()),
        Ok(buf) => buf,
    };
    if buf.len() as u64 > MAX_FILE_BYTES {
        return Err("keys.json is larger than 32 KB".to_string());
    }
    let text = String::from_utf8(buf).map_err(|_| "keys.json is not text".to_string())?;
    parse_config(&text).map(|c| (c, "file"))
}

/// Shown when `keys.json` exists but cannot be read (permissions, a sharing violation).
pub(crate) const UNREADABLE: &str = "keys file could not be read";

/// Read the file, at most one byte past the limit.
pub(crate) fn read_keys_file(path: &std::path::Path) -> Result<Vec<u8>, std::io::ErrorKind> {
    use std::io::Read;
    let file = std::fs::File::open(path).map_err(|e| e.kind())?;
    let mut buf = Vec::new();
    file.take(MAX_FILE_BYTES + 1).read_to_end(&mut buf).map_err(|e| e.kind())?;
    Ok(buf)
}

pub(crate) fn load_config(app: &tauri::AppHandle) -> Result<(Config, &'static str), String> {
    use tauri::Manager;
    // No config folder at all is the same as no file: the built-in keys.
    let read = match app.path().app_config_dir() {
        Ok(dir) => read_keys_file(&dir.join("keys.json")),
        Err(_) => Err(std::io::ErrorKind::NotFound),
    };
    config_from_read(read).map(|(config, source)| (with_builtin_sets(config), source))
}

/// A set that accepts any program, for keys that carry no set of their own (pins).
fn anywhere(id: &str, name: &str) -> AppDef {
    AppDef { id: id.to_string(), name: name.to_string(), matcher: Matcher::Any, fallback: false, keys: Vec::new() }
}

/// The set and key a click names: a set id and an index, where the id `pinned` is the `pinned`
/// list of `keys.json`. NoKey for anything else.
pub(crate) fn resolve(config: &Config, set_id: &str, index: usize) -> Result<(AppDef, KeyDef), Refusal> {
    if set_id == "pinned" {
        let key = config.pinned.get(index).ok_or(Refusal::NoKey)?.clone();
        return Ok((anywhere("pinned", "Pinned"), key));
    }
    let app = config.apps.iter().find(|a| a.id == set_id).ok_or(Refusal::NoKey)?;
    let key = app.keys.get(index).ok_or(Refusal::NoKey)?.clone();
    Ok((app.clone(), key))
}

/// The set and key of a library id. The set accepts the programs of the key's group, so a
/// pinned key never types into an app its group does not allow. NoKey for an id outside the
/// library, a "coming" key, or a shortcut still to be worked out.
pub(crate) fn resolve_library(id: &str) -> Result<(AppDef, KeyDef), Refusal> {
    let entry = wall2_keylib::find(id).ok_or(Refusal::NoKey)?;
    // A PowerToys key follows PowerToys' own settings: off sends nothing, a set shortcut replaces the default.
    let action = wall2_keylib::action_live(entry, crate::wall2_powertoys::current().as_ref()).ok_or(Refusal::NoKey)?;
    let key = key_def_of(entry, action).ok_or(Refusal::NoKey)?;
    let mut set = anywhere("library", "Library");
    set.matcher = wall2_keylib::matcher_of(entry);
    Ok((set, key))
}

/// What a click answers on success: nothing more to do (the chord was sent, or Rust did the
/// action), or the fixed name of a wall action for the page to run.
pub(crate) fn outcome(action: &WallAction) -> Option<String> {
    if action.runs_in_rust() {
        None
    } else {
        Some(action.name())
    }
}

/// The program the owner is working in, and its keys. An error (a fixed word) on a system the
/// commands do not support, so the page shows no row there; an error text when `keys.json`
/// has a problem.
#[tauri::command]
pub async fn wall2_keys_summary(window: tauri::WebviewWindow, app: tauri::AppHandle) -> Result<KeysSummary, String> {
    require_wall2(window.label())?;
    #[cfg(windows)]
    {
        win::start_tracking();
        let (config, source) = load_config(&app)?;
        let remembered = tauri::async_runtime::spawn_blocking(win::current).await.map_err(|_| Refusal::Busy.word().to_string())?;
        Ok(summarise(&config, source, remembered.as_ref()))
    }
    #[cfg(not(windows))]
    {
        let _ = app;
        Err(Refusal::Unsupported.word().to_string())
    }
}

/// The fixed library, for the picker: ids, labels, icons, groups and what each does, never a
/// chord.
#[tauri::command]
pub async fn wall2_keys_library(window: tauri::WebviewWindow) -> Result<Vec<wall2_keylib::LibGroupInfo>, String> {
    require_wall2(window.label())?;
    Ok(wall2_keylib::library_info_with(wall2_keylib::powertoys_detected(), crate::wall2_powertoys::current().as_ref()))
}

/// Run one key of a set. Ok(None) when it is done (a chord was delivered, or Rust ran the
/// action); Ok(Some(name)) when it is a wall action the page must run; an error is one of the
/// fixed words of `Refusal`.
#[tauri::command]
pub async fn wall2_keys_send(window: tauri::WebviewWindow, app: tauri::AppHandle, set_id: String, index: usize) -> Result<Option<String>, String> {
    require_wall2(window.label())?;
    #[cfg(windows)]
    {
        let (config, _) = load_config(&app).map_err(|_| Refusal::NoKey.word().to_string())?;
        let (set, key) = resolve(&config, &set_id, index).map_err(|r| r.word().to_string())?;
        // A key of a set never gets the recording exception; only a library key by its fixed id can.
        run_key(set, key.action, None).await
    }
    #[cfg(not(windows))]
    {
        let _ = (app, set_id, index);
        Err(Refusal::Unsupported.word().to_string())
    }
}

/// Run one key of the library, by its id (a pinned key). The same rules as a set's key.
#[tauri::command]
pub async fn wall2_keys_send_library(window: tauri::WebviewWindow, id: String) -> Result<Option<String>, String> {
    require_wall2(window.label())?;
    #[cfg(windows)]
    {
        let (set, key) = resolve_library(&id).map_err(|r| r.word().to_string())?;
        // The exceptions (`send_pass`): the native recording signal is read here, in Rust, after the window check above.
        let pass = match &key.action {
            KeyAction::Chord(steps) => send_pass(&id, steps, crate::wall2_signals::recording_now()),
            KeyAction::Wall(_) => None,
        };
        run_key(set, key.action, pass).await
    }
    #[cfg(not(windows))]
    {
        let _ = id;
        Err(Refusal::Unsupported.word().to_string())
    }
}

#[cfg(windows)]
async fn run_key(set: AppDef, action: KeyAction, pass: Option<SendPass>) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || win::run(&set, &action, pass).map_err(|r| r.word().to_string()))
        .await
        .map_err(|_| Refusal::Busy.word().to_string())?
}

// Section: Windows

#[cfg(windows)]
pub(crate) mod win {
    use super::*;
    use crate::wall2_winutil::{is_shell_class, sys, try_begin};
    use crate::wall2_outlook_log::{write_click, ClickLog, Match};
    use std::collections::HashMap;
    use std::ffi::c_void;
    use std::cell::RefCell;
    use std::sync::atomic::{AtomicBool, AtomicU8, Ordering};
    use std::sync::{Arc, Mutex, Once};
    use std::time::{Duration, Instant};
    use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED};
    use windows::Win32::Foundation::{HWND, POINT, RECT};
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED};
    use windows::core::VARIANT;
    use windows::Win32::UI::Accessibility::{
        CUIAutomation, IUIAutomation, IUIAutomationElement, IUIAutomationInvokePattern, IUIAutomationLegacyIAccessiblePattern, IUIAutomationSelectionItemPattern, IUIAutomationTogglePattern, PropertyConditionFlags_IgnoreCase, ToggleState_Off, TreeScope_Descendants,
        UIA_InvokePatternId, UIA_LegacyIAccessiblePatternId, UIA_NamePropertyId, UIA_SelectionItemPatternId, UIA_TogglePatternId,
    };
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        RegisterHotKey, UnregisterHotKey, MOD_CONTROL, MOD_NOREPEAT,
        GetAsyncKeyState, SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, INPUT_MOUSE, MOUSE_EVENT_FLAGS, KEYBDINPUT, MOUSEEVENTF_ABSOLUTE, MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP, MOUSEEVENTF_MOVE, MOUSEEVENTF_VIRTUALDESK, MOUSEINPUT, KEYBD_EVENT_FLAGS, KEYEVENTF_EXTENDEDKEY, KEYEVENTF_KEYUP, VIRTUAL_KEY,
    };
    use windows::Win32::UI::HiDpi::{GetAwarenessFromDpiAwarenessContext, GetThreadDpiAwarenessContext, DPI_AWARENESS_PER_MONITOR_AWARE};
    use windows::Win32::UI::WindowsAndMessaging::{
        GetAncestor, GetCursorPos, GetForegroundWindow, GetSystemMetrics, GetWindow, GetWindowRect, IsHungAppWindow, IsIconic, IsWindow, IsWindowVisible, IsZoomed, SetCursorPos, SetForegroundWindow, ShowWindowAsync, WindowFromPoint, GA_ROOT, GW_OWNER, SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN, SW_RESTORE,
    };

    /// Held while a send runs, so clicks never overlap.
    static SENDING: AtomicBool = AtomicBool::new(false);
    static REMEMBERED: Mutex<Option<Remembered>> = Mutex::new(None);
    static TRACKING: Once = Once::new();

    const POLL: Duration = Duration::from_millis(400);
    const FOREGROUND_WAIT: Duration = Duration::from_millis(800);
    const FOREGROUND_POLL: Duration = Duration::from_millis(25);
    const NEW_WINDOW_WAIT: Duration = Duration::from_millis(6000);
    const NEW_WINDOW_POLL: Duration = Duration::from_millis(200);
    const PLACEMENT_RECHECK: Duration = Duration::from_millis(500);
    const PLACEMENT_RESTORE_WAIT: Duration = Duration::from_millis(200);

    /// Start the light poll that remembers the last foreground window that is not the wall's
    /// own. Starts once; the thread ends with the app.
    pub fn start_tracking() {
        TRACKING.call_once(|| {
            let _ = std::thread::Builder::new().name("wall2-keys-foreground".into()).spawn(|| {
                let mut last = 0isize;
                loop {
                    poll_once(&mut last);
                    std::thread::sleep(POLL);
                }
            });
        });
    }

    fn poll_once(last: &mut isize) {
        let fg = unsafe { GetForegroundWindow() }.0 as isize;
        if fg == 0 || fg == *last {
            return;
        }
        *last = fg;
        let pid = sys::pid_of(fg);
        // The wall taking focus when clicked, and the desktop shell, never replace it.
        if pid == 0 || pid == std::process::id() || is_shell_class(&sys::class_name(fg)) || !sys::has_title(fg) {
            return;
        }
        let next = sys::image_path(pid).map(|image| Remembered { hwnd: fg, pid, image });
        if let Ok(mut slot) = REMEMBERED.lock() {
            *slot = next;
        }
    }

    /// The remembered program, when its window still exists and is the same process.
    pub fn current() -> Option<Remembered> {
        let rem = REMEMBERED.lock().ok()?.clone()?;
        let alive = unsafe { IsWindow(sys::hwnd(rem.hwnd)).as_bool() } && sys::pid_of(rem.hwnd) == rem.pid;
        alive.then_some(rem)
    }

    pub fn look(rem: &Remembered) -> Live {
        let hw = sys::hwnd(rem.hwnd);
        let exists = unsafe { IsWindow(hw).as_bool() };
        let pid = if exists { sys::pid_of(rem.hwnd) } else { 0 };
        Live {
            exists,
            visible: exists && unsafe { IsWindowVisible(hw).as_bool() },
            same_process: exists && pid == rem.pid,
            image: if exists { sys::image_path(pid) } else { None },
            own: pid == std::process::id(),
            elevated: exists && sys::keys_blocked(pid),
        }
    }

    pub fn bring_forward(hwnd: isize) -> bool {
        let hw = sys::hwnd(hwnd);
        unsafe {
            if IsHungAppWindow(hw).as_bool() {
                return false;
            }
            if IsIconic(hw).as_bool() {
                let _ = ShowWindowAsync(hw, SW_RESTORE);
            }
            let _ = SetForegroundWindow(hw);
        }
        let started = Instant::now();
        loop {
            if foreground_is(hwnd) {
                return true;
            }
            if started.elapsed() >= FOREGROUND_WAIT {
                return false;
            }
            std::thread::sleep(FOREGROUND_POLL);
        }
    }

    /// Bring the topmost main window of `app` forward (`pick_call_window`), checked like any key target.
    pub fn raise_call_window(app: &AppDef) -> bool {
        let Some(rem) = pick_call_window(app, &candidates(app)) else { return false };
        check_target(app, Some(&rem), &look(&rem)).is_ok() && (foreground_is(rem.hwnd) || bring_forward(rem.hwnd))
    }

    pub fn foreground_is(hwnd: isize) -> bool {
        unsafe { GetForegroundWindow() }.0 as isize == hwnd
    }

    fn key_input(vk: u16, up: bool) -> INPUT {
        let mut flags = KEYBD_EVENT_FLAGS(0);
        if up {
            flags |= KEYEVENTF_KEYUP;
        }
        if is_extended(vk) {
            flags |= KEYEVENTF_EXTENDEDKEY;
        }
        INPUT { r#type: INPUT_KEYBOARD, Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: VIRTUAL_KEY(vk), wScan: 0, dwFlags: flags, time: 0, dwExtraInfo: 0 } } }
    }

    /// Deliver key events; returns how many were accepted.
    fn deliver(events: &[Event]) -> usize {
        let inputs: Vec<INPUT> = events
            .iter()
            .filter_map(|e| match *e {
                Event::Key { vk, up } => Some(key_input(vk, up)),
                Event::Gap => None,
            })
            .collect();
        if inputs.is_empty() {
            return 0;
        }
        unsafe { SendInput(&inputs, std::mem::size_of::<INPUT>() as i32) as usize }
    }

    /// Release everything still held, best effort.
    fn release(down: &[u16]) {
        let ups: Vec<Event> = down.iter().rev().map(|&vk| Event::Key { vk, up: true }).collect();
        if !ups.is_empty() {
            deliver(&ups);
        }
    }

    /// Carry out one key. A chord goes to the program in front when `set` accepts it; a wall
    /// action never types: Rust does the two system calls, and for every other action the
    /// answer is the fixed name for the page to run.
    pub fn run(set: &AppDef, action: &KeyAction, pass: Option<SendPass>) -> Result<Option<String>, Refusal> {
        match action {
            KeyAction::Chord(steps) => send(set, steps, pass).map(|_| None),
            KeyAction::Wall(WallAction::Lock) => system_call(lock).map(|_| None),
            KeyAction::Wall(WallAction::DisplaysOff) => detach(displays_off).map(|_| None),
            KeyAction::Wall(WallAction::ShareX(task)) => crate::wall2_sharex::launch(*task).map(|_| None),
            KeyAction::Wall(a) => Ok(outcome(a)),
        }
    }

    /// One system call at a time, under the same guard as a chord.
    fn system_call(call: fn() -> bool) -> Result<(), Refusal> {
        let _busy = try_begin(&SENDING).ok_or(Refusal::Busy)?;
        if call() {
            Ok(())
        } else {
            Err(Refusal::Failed)
        }
    }

    /// Run a system call on its own short-lived thread and answer at once, without holding the
    /// send guard, so no other key answers "busy" while a slow window delays the broadcast. Ok
    /// when the thread started.
    fn detach(call: fn() -> bool) -> Result<(), Refusal> {
        std::thread::Builder::new().name("wall2-keys-system".into()).spawn(move || {
            let _ = call();
        })
        .map(|_| ())
        .map_err(|_| Refusal::Failed)
    }

    /// Lock the PC through the system's own call.
    fn lock() -> bool {
        unsafe { windows::Win32::System::Shutdown::LockWorkStation().is_ok() }
    }

    /// Ask Windows to put every monitor to sleep (SC_MONITORPOWER, 2); they wake on input. A
    /// broadcast through `SendMessageTimeoutW`: the one second limit is per window that does not
    /// answer, not in total, which is why it runs detached (`detach`) and never holds the guard.
    /// It is a broadcast on purpose: a message to the wall's own window can be swallowed by the
    /// window toolkit.
    fn displays_off() -> bool {
        use windows::Win32::Foundation::{LPARAM, WPARAM};
        use windows::Win32::UI::WindowsAndMessaging::{SendMessageTimeoutW, HWND_BROADCAST, SC_MONITORPOWER, SMTO_ABORTIFHUNG, WM_SYSCOMMAND};
        let mut result: usize = 0;
        let sent = unsafe {
            SendMessageTimeoutW(HWND_BROADCAST, WM_SYSCOMMAND, WPARAM(SC_MONITORPOWER as usize), LPARAM(2), SMTO_ABORTIFHUNG, 1000, Some(&mut result as *mut usize))
        };
        sent.0 != 0
    }

    fn send(app: &AppDef, steps: &[Step], pass: Option<SendPass>) -> Result<(), Refusal> {
        let _busy = try_begin(&SENDING).ok_or(Refusal::Busy)?;
        let mut remembered = current_for_send();
        let direct = remembered.as_ref().is_some_and(|r| app.accepts(&r.image));
        if !direct && !app.is_general() && !is_global_chord(steps) && pass.is_none() {
            // The program in front is not this set's: use the topmost open window of the set's own programs.
            let cands = candidates(app);
            let picked = pick_target(app, remembered.as_ref(), &cands);
            crate::wall2_signals::note(format!("keys fallback windows {} picked {}", cands.len(), u8::from(picked.is_some())));
            if picked.is_some() {
                remembered = picked;
            }
        }
        let needs_target = plan_target_for(app, steps, remembered.as_ref(), &remembered.as_ref().map(look).unwrap_or_default(), pass)?;
        // A global key (volume, media) has no target: it is sent at once, nothing is raised, and
        // the front window is not compared before each step.
        let target = if needs_target { Some(remembered.as_ref().map(|r| r.hwnd).ok_or(Refusal::NoApp)?) } else { None };
        if let Some(t) = target {
            if !foreground_is(t) && !bring_forward(t) {
                return Err(Refusal::NotForward);
            }
        }
        play(steps, target)
    }

    /// Send one chord (`times` times, 400 ms apart: StreamYard wants Go live and End show pressed twice) to the studio window the owner picked (`wall2_studio_keys`). The window is looked
    /// at again here, right before anything is raised or sent: `check_target` against `app` (a browser
    /// image only), then `title_ok` (a title check may only refuse), then the same raise and step by
    /// step send as any key.
    pub fn send_studio(app: &AppDef, rem: &Remembered, steps: &[Step], times: u8, title_ok: &dyn Fn(isize) -> bool) -> Result<(), Refusal> {
        let _busy = try_begin(&SENDING).ok_or(Refusal::Busy)?;
        for i in 0..times.max(1) {
            if i > 0 {
                std::thread::sleep(Duration::from_millis(STUDIO_REPEAT_MS));
            }
            // Before every send, the first and the repeat: the window is looked at again and must be in front.
            check_target(app, Some(rem), &look(rem))?;
            if !title_ok(rem.hwnd) {
                return Err(Refusal::NotStreamYard);
            }
            if !foreground_is(rem.hwnd) && !bring_forward(rem.hwnd) {
                return Err(Refusal::NotForward);
            }
            play(steps, Some(rem.hwnd))?;
        }
        Ok(())
    }

    /// Deliver a plan one step at a time: the front window must still be the target before EVERY
    /// delivery, the first step included, and anything held is released if a step fails. A tiny race
    /// remains between the check and the SendInput call, because SendInput goes to the global foreground.
    fn play(steps: &[Step], target: Option<isize>) -> Result<(), Refusal> {
        play_with(steps, target, &foreground_is, &mut |step, sent| flush(step, sent))
    }

    /// `play` with the foreground reader and the delivery passed in, so a test can refuse before anything is sent.
    pub(super) fn play_with(steps: &[Step], target: Option<isize>, is_front: &dyn Fn(isize) -> bool, flush: &mut dyn FnMut(&mut Vec<Event>, &mut usize) -> bool) -> Result<(), Refusal> {
        let events = plan_events(steps);
        let mut sent = 0usize;
        let mut step: Vec<Event> = Vec::new();
        for e in events.iter() {
            match e {
                Event::Gap => {
                    if target.is_some_and(|t| !is_front(t)) {
                        return Err(Refusal::NotForward);
                    }
                    if !flush(&mut step, &mut sent) {
                        release(&still_down(&events, sent));
                        return Err(Refusal::Failed);
                    }
                    std::thread::sleep(Duration::from_millis(STEP_GAP_MS));
                    sent += 1; // the gap itself
                }
                Event::Key { .. } => step.push(*e),
            }
        }
        if target.is_some_and(|t| !is_front(t)) {
            return Err(Refusal::NotForward);
        }
        if !flush(&mut step, &mut sent) {
            release(&still_down(&events, sent));
            return Err(Refusal::Failed);
        }
        Ok(())
    }

    /// Every top-level window in z order, topmost first, leaving out the wall's own, the shell's
    /// and any that is not answering. The title is read only to test for the word Calendar, and
    /// only for a window of a program `app` accepts.
    fn candidates(app: &AppDef) -> Vec<Cand> {
        let own = std::process::id();
        let mut images: HashMap<u32, Option<String>> = HashMap::new();
        let mut out = Vec::new();
        for h in sys::top_level_windows() {
            let pid = sys::pid_of(h);
            if pid == 0 || pid == own || is_shell_class(&sys::class_name(h)) {
                continue;
            }
            let hw = sys::hwnd(h);
            if unsafe { IsHungAppWindow(hw).as_bool() } {
                continue;
            }
            let Some(image) = images.entry(pid).or_insert_with(|| sys::image_path(pid)).clone() else {
                continue;
            };
            let accepted = app.accepts(&image);
            out.push(Cand {
                hwnd: h,
                pid,
                visible: unsafe { IsWindowVisible(hw).as_bool() },
                owned: unsafe { GetWindow(hw, GW_OWNER) }.map(|o| !o.0.is_null()).unwrap_or(false),
                has_title: sys::has_title(h),
                main: accepted && sys::title_is_main_outlook(h),
                cloaked: {
                    let mut cloaked = 0u32;
                    let _ = unsafe { DwmGetWindowAttribute(hw, DWMWA_CLOAKED, &mut cloaked as *mut u32 as *mut c_void, 4) };
                    cloaked != 0
                },
                calendar: accepted && sys::title_matches(h, "Calendar"),
                call: accepted && sys::title_contains(h, "Meeting"),
                area: if accepted { sys::window_area(h) } else { 0 },
                image,
            });
        }
        out
    }

    /// Show the Calendar in a window of `app` that is already open. A window titled Calendar is
    /// raised and no key is sent. Otherwise the topmost main window is checked like any key
    /// target, then it is brought forward (restored if minimised) and its Calendar item is pressed through UI
    /// Automation (on its own thread, capped at 4 s with retries; one line per click goes to `wall2-outlook.log`; while an earlier search thread is still alive the click only raises, route `busy`). If that fails, Ctrl+2 is probed with RegisterHotKey: free means it is sent (once
    /// the window is confirmed in front); held by another program (a screen annotation tool can
    /// take it) means no key is sent and the window is only raised. Once a window was found the
    /// result is true whatever happens (`calendar_handled`), so the caller never opens a second
    /// window; false only when no window exists or the send guard is busy.
    pub fn show_outlook_calendar(app: &AppDef) -> bool {
        let busy = try_begin(&SENDING);
        let guard_taken = busy.is_some();
        if !guard_taken {
            return false;
        }
        match calendar_action(app, &candidates(app)) {
            CalendarAction::Launch => calendar_handled(false, None, false),
            CalendarAction::Raise(rem) => {
                let raised = check_target(app, Some(&rem), &look(&rem)).is_ok() && (foreground_is(rem.hwnd) || bring_forward(rem.hwnd));
                calendar_handled(true, Some(Route::RaiseOnly), raised)
            }
            CalendarAction::Switch(rem) => {
                let target_checked = check_target(app, Some(&rem), &look(&rem)).is_ok();
                if !target_checked {
                    return calendar_handled(true, None, false);
                }
                // `run_switch`: raise, search, probe, confirm in front. Raising comes first because a
                // minimised or covered Chromium window reports its items offscreen.
                let click = RefCell::new(ClickLog { pattern: "none", verify: "none", click_skip: "none", ..Default::default() });
                click.borrow_mut().iconic = unsafe { IsIconic(sys::hwnd(rem.hwnd)).as_bool() };
                let res = run_switch(
                    || {
                        let step = Instant::now();
                        bring_forward(rem.hwnd);
                        click.borrow_mut().raise_ms = step.elapsed().as_millis();
                    },
                    || {
                        // First choice: press Outlook's own Calendar item (no key, so no global hotkey fires).
                        let step = Instant::now();
                        let (end, timed_out, found) = invoke_calendar_button(rem.hwnd);
                        let mut c = click.borrow_mut();
                        c.uia_ms = step.elapsed().as_millis();
                        c.timed_out = timed_out;
                        c.attempts = found.attempts;
                        c.matches = found.matches;
                        c.selected = found.selected;
                        c.pattern = found.pattern;
                        c.verify = found.verify;
                        c.click = found.clicked;
                        c.click_skip = found.click_skip;
                        c.title_cal = found.title_cal;
                        c.title_cal_click = found.title_cal_click;
                        end
                    },
                    || probe_calendar_hotkey(),
                    || foreground_is(rem.hwnd),
                    || bring_forward(rem.hwnd),
                );
                let mut click = click.into_inner();
                let foreground_confirmed = res.front;
                let route = calendar_route(res.end == SearchEnd::Invoked, res.probe);
                let raise_ok = match route {
                    Route::Done | Route::RaiseOnly => foreground_confirmed,
                    Route::SendKey => {
                        may_send_calendar_key(guard_taken, target_checked, foreground_confirmed)
                            && parse_chord(OUTLOOK_CALENDAR_CHORD).is_some_and(|steps| play(&steps, Some(rem.hwnd)).is_ok())
                    }
                };
                click.route = match (res.end, route) {
                    (SearchEnd::Busy, _) => "busy",
                    (_, Route::Done) => "done",
                    (_, Route::SendKey) => "send-key",
                    (_, Route::RaiseOnly) => "raise-only",
                };
                write_click(&click);
                calendar_handled(true, Some(route), raise_ok)
            }
        }
    }

    /// Probe Ctrl+2 with RegisterHotKey: success means no other program holds it. The chord is
    /// released at once; if that release fails the chord is reported Owned (nothing is sent).
    /// The window where this process holds the chord is only the two calls. The probe cannot see
    /// hotkeys implemented with a low-level keyboard hook, which RegisterHotKey never reports.
    fn probe_calendar_hotkey() -> Probe {
        const PROBE_ID: i32 = 0x5742;
        unsafe {
            match RegisterHotKey(HWND::default(), PROBE_ID, MOD_CONTROL | MOD_NOREPEAT, '2' as u32) {
                Ok(()) => {
                    if UnregisterHotKey(HWND::default(), PROBE_ID).is_ok() {
                        Probe::Free
                    } else {
                        Probe::Owned
                    }
                }
                Err(e) => probe_from_error(e.code().0 as u32),
            }
        }
    }

    /// The whole search, retries included.
    const UIA_CAP: Duration = Duration::from_millis(4000);
    /// Pause between two searches while the accessibility tree is still being built.
    const UIA_RETRY: Duration = Duration::from_millis(300);
    /// Extra time after the press for the two title checks and the click (each check polls up to `POLL`, 400 ms).
    const VERIFY_CAP: Duration = Duration::from_millis(1000);
    const TITLE_STEP: Duration = Duration::from_millis(40);

    /// What the UI Automation thread found, shared so a timed-out search still reports it.
    #[derive(Clone)]
    struct Found {
        attempts: u32,
        matches: Vec<Match>,
        selected: Option<Match>,
        pattern: &'static str,
        /// `title` once the window title showed Calendar (after the press or the click), else `none`.
        verify: &'static str,
        clicked: bool,
        click_skip: &'static str,
        title_cal: bool,
        title_cal_click: bool,
    }

    impl Default for Found {
        fn default() -> Self {
            Found { attempts: 0, matches: Vec::new(), selected: None, pattern: "none", verify: "none", clicked: false, click_skip: "none", title_cal: false, title_cal_click: false }
        }
    }

    /// Set while a search thread is alive, so a second click does not start a second search.
    static UIA_BUSY: AtomicBool = AtomicBool::new(false);

    /// Clears `UIA_BUSY` when the search thread ends, however it ends.
    struct BusyGuard;
    impl Drop for BusyGuard {
        fn drop(&mut self) {
            UIA_BUSY.store(false, Ordering::SeqCst);
        }
    }

    /// Press the Calendar item in an Outlook window through UI Automation. Every UI Automation
    /// call is a cross-process COM call with no timeout of its own, so the whole attempt runs on
    /// its own thread and is waited on for 4 s. On timeout the search is abandoned through the
    /// activation gate: the thread claims the gate before any press, so after the timeout either
    /// the gate was closed first and nothing is pressed, or a press had already started and it
    /// counts as invoked (no Ctrl+2 follows). A press already under way cannot be recalled, and
    /// the thread ends on its own. Returns how it ended, whether it timed out, and what the
    /// search saw; `Busy` when an earlier search thread is still alive.
    fn invoke_calendar_button(hwnd: isize) -> (SearchEnd, bool, Found) {
        if UIA_BUSY.swap(true, Ordering::SeqCst) {
            return (SearchEnd::Busy, false, Found::default());
        }
        let gate = Arc::new(AtomicU8::new(GATE_IDLE));
        let shared = Arc::new(Mutex::new(Found::default()));
        let (tx, rx) = std::sync::mpsc::channel();
        let flag = gate.clone();
        let seen = shared.clone();
        let started = Instant::now();
        let spawned = std::thread::Builder::new().name("outlook-uia".to_string()).spawn(move || {
            let _busy = BusyGuard;
            let _ = tx.send(uia_invoke(hwnd, &flag, started + UIA_CAP, started + UIA_CAP + VERIFY_CAP - POLL, &seen));
        });
        let snapshot = |s: &Mutex<Found>| match s.lock() {
            Ok(g) => g.clone(),
            Err(_) => Found::default(),
        };
        if spawned.is_err() {
            UIA_BUSY.store(false, Ordering::SeqCst);
            return (SearchEnd::Missed, false, snapshot(&shared));
        }
        let end = |ok: bool| if ok { SearchEnd::Invoked } else { SearchEnd::Missed };
        match rx.recv_timeout(UIA_CAP + VERIFY_CAP) {
            Ok(done) => (end(done), false, snapshot(&shared)),
            Err(_) => {
                let pressing = abandon_search(&gate);
                let mut found = snapshot(&shared);
                // Re-read after closing the gate: a press that finished meanwhile is recorded.
                let pressed = pressing || found.pattern != "none";
                if pressed && found.pattern == "none" {
                    found.pattern = "pending";
                }
                (end(pressed), true, found)
            }
        }
    }

    /// Poll the Outlook window title for the Calendar module (starting `Calendar - `, as `title_is_main_outlook` reads it, not a bare `Calendar` prefix) for up to `POLL` (400 ms); true at the first yes.
    fn title_shows_calendar(hwnd: isize) -> bool {
        let end = Instant::now() + POLL;
        loop {
            if sys::title_matches(hwnd, "Calendar - ") {
                return true;
            }
            if Instant::now() >= end {
                return false;
            }
            std::thread::sleep(TITLE_STEP);
        }
    }

    /// After a pattern press: look for Calendar in the title; when it is not there, and only
    /// then, make one guarded real click on the item (`click_sequence`) and look again. What
    /// happened is written to `shared` as fixed words and numbers. The click phase ends with the
    /// gate in DONE, so nothing can click after it.
    unsafe fn verify_and_click(el: &IUIAutomationElement, hwnd: isize, gate: &AtomicU8, click_deadline: Instant, shared: &Mutex<Found>) {
        let record = |f: &dyn Fn(&mut Found)| {
            if let Ok(mut g) = shared.lock() {
                f(&mut g);
            }
        };
        let after_press = title_shows_calendar(hwnd);
        record(&|g| {
            g.title_cal = after_press;
            g.title_cal_click = after_press;
            if after_press {
                g.verify = "title";
            }
        });
        let mut env = RealEnv { hwnd, el, gate, deadline: click_deadline };
        let end = click_sequence(&mut env, after_press);
        finish_activation(gate);
        match end {
            ClickEnd::Verified => record(&|g| g.click_skip = skip::TITLE_OK),
            ClickEnd::Skip(why) => record(&|g| g.click_skip = why),
            ClickEnd::Clicked(note) => {
                let after_click = title_shows_calendar(hwnd);
                record(&|g| {
                    g.clicked = true;
                    g.click_skip = note;
                    g.title_cal_click = after_click;
                    if after_click {
                        g.verify = "title";
                    }
                });
            }
        }
    }

    /// The real world behind `ClickEnv`. Screen coordinates are physical pixels: UI Automation
    /// rectangles, `GetWindowRect` and the normalised `SendInput` point agree only because the
    /// process is per-monitor DPI aware (tao sets PER_MONITOR_AWARE_V2 when the event loop
    /// starts), which `dpi_aware` confirms before any click.
    struct RealEnv<'a> {
        hwnd: isize,
        el: &'a IUIAutomationElement,
        gate: &'a AtomicU8,
        deadline: Instant,
    }

    impl ClickEnv for RealEnv<'_> {
        fn gate_active(&self) -> bool {
            self.gate.load(Ordering::SeqCst) == GATE_ACTIVE
        }
        fn before_deadline(&self) -> bool {
            Instant::now() < self.deadline
        }
        fn buttons_held(&self) -> bool {
            BUTTON_KEYS.iter().any(|&vk| key_is_down(unsafe { GetAsyncKeyState(vk) }))
        }
        fn modifiers_held(&self) -> bool {
            MODIFIER_KEYS_HELD.iter().any(|&vk| key_is_down(unsafe { GetAsyncKeyState(vk) }))
        }
        fn dpi_aware(&self) -> bool {
            unsafe { GetAwarenessFromDpiAwarenessContext(GetThreadDpiAwarenessContext()) == DPI_AWARENESS_PER_MONITOR_AWARE }
        }
        fn item_rect(&self) -> Option<ScreenRect> {
            unsafe { self.el.CurrentBoundingRectangle().ok().map(|r| (r.left, r.top, r.right, r.bottom)) }
        }
        fn window_rect(&self) -> Option<ScreenRect> {
            let mut win = RECT::default();
            unsafe { GetWindowRect(HWND(self.hwnd as *mut c_void), &mut win).ok().map(|_| (win.left, win.top, win.right, win.bottom)) }
        }
        fn virtual_screen(&self) -> (i32, i32, i32, i32) {
            unsafe { (GetSystemMetrics(SM_XVIRTUALSCREEN), GetSystemMetrics(SM_YVIRTUALSCREEN), GetSystemMetrics(SM_CXVIRTUALSCREEN), GetSystemMetrics(SM_CYVIRTUALSCREEN)) }
        }
        fn foreground(&self) -> bool {
            foreground_is(self.hwnd)
        }
        fn root_is_outlook(&self, x: i32, y: i32) -> bool {
            unsafe { GetAncestor(WindowFromPoint(POINT { x, y }), GA_ROOT) == HWND(self.hwnd as *mut c_void) }
        }
        fn cursor(&self) -> Option<(i32, i32)> {
            let mut p = POINT::default();
            unsafe { GetCursorPos(&mut p).ok().map(|_| (p.x, p.y)) }
        }
        fn send_click(&mut self, ax: i32, ay: i32) -> usize {
            unsafe { inject_mouse(ax, ay, &[MouseStep::Move, MouseStep::Down, MouseStep::Up]) }
        }
        fn send_left_up(&mut self) -> bool {
            unsafe { inject_mouse(0, 0, &[MouseStep::UpOnly]) == 1 }
        }
        fn set_cursor(&mut self, x: i32, y: i32) -> bool {
            unsafe { SetCursorPos(x, y).is_ok() }
        }
    }

    /// One mouse input of the click.
    #[derive(Clone, Copy)]
    enum MouseStep {
        /// Absolute move to the point.
        Move,
        /// Left button down, at the same absolute point.
        Down,
        /// Left button up, at the same absolute point.
        Up,
        /// A bare left-button release (no position), to undo a down whose up did not go in.
        UpOnly,
    }

    /// The one place mouse input is built and sent: all the steps go in one `SendInput` batch,
    /// each carrying the absolute point, so the pointer cannot be anywhere else when the button
    /// goes down. Returns how many inputs were inserted.
    unsafe fn inject_mouse(ax: i32, ay: i32, steps: &[MouseStep]) -> usize {
        let abs = MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK;
        let build = |s: &MouseStep| {
            let flags = match s {
                MouseStep::Move => abs | MOUSEEVENTF_MOVE,
                MouseStep::Down => abs | MOUSEEVENTF_LEFTDOWN,
                MouseStep::Up => abs | MOUSEEVENTF_LEFTUP,
                MouseStep::UpOnly => MOUSEEVENTF_LEFTUP,
            };
            INPUT { r#type: INPUT_MOUSE, Anonymous: INPUT_0 { mi: MOUSEINPUT { dx: ax, dy: ay, mouseData: 0, dwFlags: flags, time: 0, dwExtraInfo: 0 } } }
        };
        let inputs: Vec<INPUT> = steps.iter().map(build).collect();
        SendInput(&inputs, std::mem::size_of::<INPUT>() as i32) as usize
    }

    /// The UI Automation attempt itself, on its own thread: COM is initialised here and released
    /// after every COM object is dropped. The accessibility tree of a WebView2 app is built on
    /// the first query, so the search is retried until the deadline.
    fn uia_invoke(hwnd: isize, gate: &AtomicU8, deadline: Instant, click_deadline: Instant, shared: &Mutex<Found>) -> bool {
        // S_OK and S_FALSE both need a matching CoUninitialize; RPC_E_CHANGED_MODE and failures do not.
        let init = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
        let result = uia_search(hwnd, gate, deadline, click_deadline, shared);
        if init.is_ok() {
            unsafe { CoUninitialize() };
        }
        result
    }

    /// One element reduced to the picker's node plus its log record.
    unsafe fn read_node(el: &IUIAutomationElement) -> (UiaNode, Match) {
        let name = el.CurrentName().map(|b| b.to_string()).unwrap_or_default();
        let type_id = el.CurrentControlType().map(|t| t.0).unwrap_or(0);
        let (left, width, height) = el
            .CurrentBoundingRectangle()
            .map(|r| (r.left, r.right - r.left, r.bottom - r.top))
            .unwrap_or((i32::MAX, 0, 0));
        let visible = el.CurrentIsOffscreen().map(|b| !b.as_bool()).unwrap_or(true);
        let node = UiaNode { control_type: control_from_id(type_id), type_id, name, left, width, height, visible };
        (node, Match { type_id, offscreen: !visible, width, height, left })
    }

    /// Act on the element: Invoke when it has it, else Toggle, else SelectionItem.Select, else the legacy
    /// default action. The gate is claimed first and again checked against the deadline: a
    /// caller that gave up, or a search past its time, presses nothing. Returns the fixed word
    /// of the one that worked, `none` when none did or nothing was claimed. A press that is
    /// already running when the caller gives up cannot be recalled.
    unsafe fn activate(el: &IUIAutomationElement, gate: &AtomicU8, deadline: Instant) -> &'static str {
        if Instant::now() > deadline || !claim_activation(gate) {
            return "none";
        }
        // The pattern lookups are cross-process calls that can be slow: look again right
        // before each press.
        let live = || gate.load(Ordering::SeqCst) == GATE_ACTIVE && Instant::now() <= deadline;
        if let Ok(p) = el.GetCurrentPatternAs::<IUIAutomationInvokePattern>(UIA_InvokePatternId) {
            if live() && p.Invoke().is_ok() {
                return "invoke";
            }
        }
        if let Ok(p) = el.GetCurrentPatternAs::<IUIAutomationTogglePattern>(UIA_TogglePatternId) {
            // Toggle only an item that reads Off; an On or unreadable state falls through to Select, so a
            // selected item is never switched off.
            if live() && p.CurrentToggleState().is_ok_and(|s| s == ToggleState_Off) && p.Toggle().is_ok() {
                return "toggle";
            }
        }
        if let Ok(p) = el.GetCurrentPatternAs::<IUIAutomationSelectionItemPattern>(UIA_SelectionItemPatternId) {
            if live() && p.Select().is_ok() {
                return "select";
            }
        }
        if let Ok(p) = el.GetCurrentPatternAs::<IUIAutomationLegacyIAccessiblePattern>(UIA_LegacyIAccessiblePatternId) {
            if live() && p.DoDefaultAction().is_ok() {
                return "default-action";
            }
        }
        release_activation(gate);
        "none"
    }

    fn uia_search(hwnd: isize, gate: &AtomicU8, deadline: Instant, click_deadline: Instant, shared: &Mutex<Found>) -> bool {
        unsafe {
            let Ok(auto) = CoCreateInstance::<_, IUIAutomation>(&CUIAutomation, None, CLSCTX_INPROC_SERVER) else {
                return false;
            };
            let Ok(root) = auto.ElementFromHandle(HWND(hwnd as *mut c_void)) else {
                return false;
            };
            // Warm the tree: the first query makes Chromium build its accessibility tree, so it
            // is spent on two cheap calls on the window itself rather than on the search.
            let _ = root.CurrentName();
            let window_left = root.CurrentBoundingRectangle().map(|r| r.left).unwrap_or(i32::MIN);
            // Name match ignoring case; the picker trims and compares again locally.
            let Ok(is_calendar) = auto.CreatePropertyConditionEx(UIA_NamePropertyId, &VARIANT::from("Calendar"), PropertyConditionFlags_IgnoreCase) else {
                return false;
            };
            loop {
                if gate.load(Ordering::SeqCst) == GATE_ABANDONED {
                    return false;
                }
                if let Ok(mut g) = shared.lock() {
                    g.attempts += 1;
                }
                // Every item named Calendar, of any type, scoped to the Outlook window; the rail
                // guard in the picker decides which one (if any) is pressed.
                if let Ok(found) = root.FindAll(TreeScope_Descendants, &is_calendar) {
                    let count = found.Length().unwrap_or(0);
                    let mut nodes = Vec::new();
                    let mut elems = Vec::new();
                    let mut seen = Vec::new();
                    for i in 0..count {
                        let Ok(el) = found.GetElement(i) else { continue };
                        let (node, m) = read_node(&el);
                        nodes.push(node);
                        seen.push(m);
                        elems.push(el);
                    }
                    if let Ok(mut g) = shared.lock() {
                        g.matches = seen.clone();
                    }
                    if let Some(i) = pick_calendar_element(&nodes, window_left) {
                        let word = activate(&elems[i], gate, deadline);
                        if word != "none" {
                            if let Ok(mut g) = shared.lock() {
                                g.pattern = word;
                                g.selected = seen.get(i).copied();
                            }
                            verify_and_click(&elems[i], hwnd, gate, click_deadline, shared);
                            return true;
                        }
                    }
                }
                if Instant::now() + UIA_RETRY > deadline {
                    break;
                }
                std::thread::sleep(UIA_RETRY);
            }
        }
        false
    }

    pub fn outlook_windows(app: &AppDef) -> Vec<isize> {
        candidates(app).iter().filter(|c| app.accepts(&c.image)).map(|c| c.hwnd).collect()
    }

    /// Wait for the window a launch made and move it, off the UI thread (the caller is already a
    /// blocking task). Its frame follows another open Outlook window when one is not maximised,
    /// else the left third of the largest work area. The move restores a maximised window first
    /// and honours the DWM frame (`wall2_arrange::move_outer`).
    pub fn place_new_outlook_window(app: &AppDef, before: &[isize]) {
        let started = Instant::now();
        let at_start = unsafe { GetForegroundWindow() }.0 as isize;
        let new = loop {
            let cands = candidates(app);
            if let Some(h) = new_window(app, before, &cands) {
                break (h, cands);
            }
            // The launch only activated a window that already existed: nothing new will come.
            if launch_reused_window(unsafe { GetForegroundWindow() }.0 as isize, at_start, before) {
                return;
            }
            if started.elapsed() >= NEW_WINDOW_WAIT {
                return;
            }
            std::thread::sleep(NEW_WINDOW_POLL);
        };
        let (h, cands) = new;
        let sibling = siblings(app, h, &cands).into_iter().find_map(crate::wall2_arrange::visible_frame);
        let Some(target) = placement_target(sibling, &crate::wall2_arrange::work_areas()) else {
            return;
        };
        place_at(h, target);
        // Outlook may re-apply its saved placement after the async move: look once more and redo it.
        std::thread::sleep(PLACEMENT_RECHECK);
        let hw = sys::hwnd(h);
        if unsafe { !IsWindow(hw).as_bool() } {
            return;
        }
        let drifted = unsafe { IsZoomed(hw).as_bool() || IsIconic(hw).as_bool() } || crate::wall2_arrange::visible_frame(h) != Some(target);
        if drifted {
            place_at(h, target);
        }
    }

    /// Restore a minimised or maximised window, then move it so its visible edges land on `target`.
    fn place_at(h: isize, target: Rect) {
        let hw = sys::hwnd(h);
        unsafe {
            if IsIconic(hw).as_bool() || IsZoomed(hw).as_bool() {
                let _ = ShowWindowAsync(hw, SW_RESTORE);
                std::thread::sleep(PLACEMENT_RESTORE_WAIT);
            }
        }
        let _ = crate::wall2_arrange::move_outer(h, target);
    }

    /// The remembered window as it is right now (the poll may be up to 400 ms behind, and
    /// the window the owner clicked from is the wall).
    fn current_for_send() -> Option<Remembered> {
        REMEMBERED.lock().ok()?.clone()
    }

    /// Deliver the buffered step. `sent` counts events of the whole plan delivered so far.
    fn flush(step: &mut Vec<Event>, sent: &mut usize) -> bool {
        if step.is_empty() {
            return true;
        }
        let want = step.len();
        let got = deliver(step);
        *sent += got;
        step.clear();
        got == want
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn chord(s: &str) -> Vec<Step> {
        parse_chord(s).unwrap_or_else(|| panic!("{s:?} should parse"))
    }

    #[test]
    fn every_vocabulary_item_parses() {
        for c in 'a'..='z' {
            assert_eq!(key_code(&c.to_string()), Some(c.to_ascii_uppercase() as u16));
            assert_eq!(key_code(&c.to_ascii_uppercase().to_string()), Some(c.to_ascii_uppercase() as u16));
        }
        for d in '0'..='9' {
            assert_eq!(key_code(&d.to_string()), Some(d as u16));
        }
        for k in 1..=24u16 {
            assert_eq!(key_code(&format!("F{k}")), Some(0x70 + k - 1));
            assert_eq!(key_code(&format!("f{k}")), Some(0x70 + k - 1));
        }
        let named = [
            ("Enter", 0x0D),
            ("Tab", 0x09),
            ("Esc", 0x1B),
            ("Space", 0x20),
            ("Backspace", 0x08),
            ("Delete", 0x2E),
            ("Insert", 0x2D),
            ("Home", 0x24),
            ("End", 0x23),
            ("PageUp", 0x21),
            ("PageDown", 0x22),
            ("Left", 0x25),
            ("Up", 0x26),
            ("Right", 0x27),
            ("Down", 0x28),
        ];
        for (name, code) in named {
            assert_eq!(key_code(name), Some(code), "{name}");
            assert_eq!(key_code(&name.to_uppercase()), Some(code), "{name} upper");
        }
        for (name, code) in [(".", 0xBE), ("`", 0xC0), ("=", 0xBB), ("VolumeUp", 0xAF), ("VolumeDown", 0xAE), ("VolumeMute", 0xAD), ("PlayPause", 0xB3), ("NextTrack", 0xB0), ("PrevTrack", 0xB1)] {
            assert_eq!(key_code(name), Some(code), "{name}");
            assert_eq!(key_code(&name.to_lowercase()), Some(code), "{name} lower");
        }
        for m in ["Ctrl", "Alt", "Shift", "Win", "ctrl", "WIN"] {
            assert!(modifier_bit(m).is_some(), "{m}");
        }
    }

    #[test]
    fn the_two_default_chords() {
        assert_eq!(chord("Alt+H, R"), vec![Step { mods: ALT, key: Some(b'H' as u16) }, Step { mods: 0, key: Some(b'R' as u16) }]);
        assert_eq!(chord("Win+Shift+S"), vec![Step { mods: WIN | SHIFT, key: Some(b'S' as u16) }]);
    }

    #[test]
    fn bad_chords_are_refused() {
        let long_but_ok = ["A"; 6].join(", ");
        assert!(parse_chord(&long_but_ok).is_some());
        let too_many = ["A"; 7].join(", ");
        for bad in [
            "",
            " ",
            ",",
            "A,",
            ",A",
            "+",
            "Ctrl+",
            "+A",
            "Ctrl++A",
            "Ctrl+Ctrl+A",
            "ctrl+CTRL+A",
            "A+B",
            "F0",
            "F25",
            "F01",
            "F+1",
            "Windows+A",
            "Super+A",
            "Meta+A",
            "Cmd+A",
            "Control+A",
            "Ctrl+Alt+Del",
            "Ctrl+Alt+Delete+A",
            "0x41",
            "65",
            "AA",
            "Hello",
            "Ctrl+é",
            "Ctrl+\u{0}",
            "Ctrl+A;B",
            "Ctrl A",
            "type:hello",
            "Ctrl+Alt+Shift+Win+Ctrl+A",
        ] {
            assert!(parse_chord(bad).is_none(), "{bad:?} should be refused");
        }
        assert!(parse_chord(&too_many).is_none(), "seven steps");
        assert!(parse_chord(&"A, ".repeat(40)).is_none(), "over the length bound");
        // Shifted punctuation and plain text are not in the vocabulary.
        for punct in ["Ctrl+;", "Ctrl+-", "Shift+/", "Ctrl+\\", "Ctrl+,", "Ctrl+[", "Ctrl+'"] {
            assert!(parse_chord(punct).is_none(), "{punct:?}");
        }
    }

    #[test]
    fn chords_windows_will_not_accept_from_a_program_are_refused() {
        for bad in ["Win+L", "win+l", "Win+Shift+L", "Ctrl+Alt+Delete", "Alt+Ctrl+Delete", "Ctrl+Alt+Shift+Delete", "A, Win+L", "Ctrl+Alt+Delete, A"] {
            assert!(parse_chord(bad).is_none(), "{bad:?}");
        }
        // Alt+F4 and near misses stay allowed.
        for good in ["Alt+F4", "Win+D", "Win+V", "Ctrl+Delete", "Alt+Delete", "Ctrl+Alt+L", "Win+K", "Delete"] {
            assert!(parse_chord(good).is_some(), "{good:?}");
        }
        let text = config_with(r#"{"label":"Lock","icon":"lock","chord":"Win+L"}"#);
        let err = parse_config(&text).unwrap_err();
        assert!(err.contains("app 1, key 1") && err.contains("does not accept that chord"), "{err}");
    }

    #[test]
    fn every_allowed_icon_name_is_accepted_and_an_unknown_one_names_the_set_and_key() {
        for name in ICON_NAMES {
            let text = config_with(&format!(r#"{{"label":"A","icon":"{name}","chord":"A"}}"#));
            assert!(parse_config(&text).is_ok(), "{name}");
        }
        assert_eq!(ICON_NAMES.len(), 54);
        let unique: HashSet<&str> = ICON_NAMES.iter().copied().collect();
        assert_eq!(unique.len(), ICON_NAMES.len());
        let key = r#"{"label":"A","icon":"refresh","chord":"A"}"#;
        let text = config_with(&format!(r#"{key},{{"label":"B","icon":"refersh","chord":"A"}}"#));
        let err = parse_config(&text).unwrap_err();
        assert!(err.contains("set \"pbi\"") && err.contains("key 2") && err.contains("icon"), "{err}");
        assert!(!err.contains("refersh"), "the file's own text is never repeated: {err}");
        for bad in ["", "Refresh", "REFRESH", "<b>", "x", "refresh "] {
            let text = config_with(&format!(r#"{{"label":"A","icon":"{bad}","chord":"A"}}"#));
            assert!(parse_config(&text).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn only_a_missing_keys_file_falls_back_to_the_built_in_keys() {
        use std::io::ErrorKind;
        let (c, source) = config_from_read(Err(ErrorKind::NotFound)).expect("missing is fine");
        assert_eq!((source, c.apps.len()), ("default", 0));
        for kind in [ErrorKind::PermissionDenied, ErrorKind::Other, ErrorKind::TimedOut, ErrorKind::WouldBlock, ErrorKind::InvalidData] {
            assert_eq!(config_from_read(Err(kind)), Err(UNREADABLE.to_string()), "{kind:?}");
        }
        let good = config_with(r#"{"label":"A","icon":"keyboard","chord":"A"}"#);
        assert_eq!(config_from_read(Ok(good.into_bytes())).map(|(_, s)| s), Ok("file"));
        assert!(config_from_read(Ok(vec![b'x'; 40_000])).unwrap_err().contains("larger than 32 KB"));
        assert!(config_from_read(Ok(vec![0xff, 0xfe])).is_err());
        assert!(config_from_read(Ok(b"nope".to_vec())).is_err(), "an invalid file is never replaced by the default");
    }

    #[test]
    fn a_real_unreadable_path_is_not_a_missing_one() {
        let missing = std::env::temp_dir().join("wall2-keys-test-missing-folder").join("keys.json");
        assert_eq!(read_keys_file(&missing), Err(std::io::ErrorKind::NotFound));
        // A file another program holds open exclusively (a sharing violation on Windows), or a
        // folder where the file should be (elsewhere), exists but cannot be read.
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            let path = std::env::temp_dir().join(format!("wall2-keys-test-locked-{}.json", std::process::id()));
            std::fs::write(&path, b"{}").expect("write");
            let held = std::fs::OpenOptions::new().read(true).share_mode(0).open(&path).expect("open exclusively");
            let got = read_keys_file(&path);
            drop(held);
            let _ = std::fs::remove_file(&path);
            assert!(got.is_err() && got != Err(std::io::ErrorKind::NotFound), "{got:?}");
        }
        #[cfg(not(windows))]
        {
            let got = read_keys_file(&std::env::temp_dir());
            assert!(got.is_err() && got != Err(std::io::ErrorKind::NotFound), "{got:?}");
        }
    }

    #[cfg(windows)]
    #[test]
    fn a_focus_change_before_the_first_step_refuses_and_sends_nothing() {
        let delivered = std::cell::Cell::new(false);
        let got = win::play_with(&chord("Alt+1"), Some(7), &|_| false, &mut |_, _| {
            delivered.set(true);
            true
        });
        assert_eq!(got, Err(Refusal::NotForward));
        assert!(!delivered.get());
    }

    #[test]
    fn spaces_and_case_do_not_matter() {
        assert_eq!(chord("  alt + h ,r "), chord("Alt+H, R"));
        assert_eq!(chord("CTRL+SHIFT+F5"), chord("Ctrl+Shift+f5"));
    }

    #[test]
    fn a_step_may_be_modifiers_only() {
        assert_eq!(chord("Alt"), vec![Step { mods: ALT, key: None }]);
        assert_eq!(plan_events(&chord("Alt")), vec![Event::Key { vk: 0x12, up: false }, Event::Key { vk: 0x12, up: true }]);
    }

    fn down(vk: u16) -> Event {
        Event::Key { vk, up: false }
    }
    fn up(vk: u16) -> Event {
        Event::Key { vk, up: true }
    }

    #[test]
    fn the_plan_presses_modifiers_first_and_releases_them_last() {
        assert_eq!(
            plan_events(&chord("Win+Shift+S")),
            vec![down(0x10), down(0x5B), down(b'S' as u16), up(b'S' as u16), up(0x5B), up(0x10)]
        );
        assert_eq!(
            plan_events(&chord("Ctrl+Alt+Shift+Win+F5")),
            vec![down(0x11), down(0x12), down(0x10), down(0x5B), down(0x74), up(0x74), up(0x5B), up(0x10), up(0x12), up(0x11)]
        );
        // Two steps get one gap between them; the first step ends before the second starts.
        assert_eq!(
            plan_events(&chord("Alt+H, R")),
            vec![down(0x12), down(b'H' as u16), up(b'H' as u16), up(0x12), Event::Gap, down(b'R' as u16), up(b'R' as u16)]
        );
        assert!(plan_events(&[]).is_empty());
    }

    #[test]
    fn every_down_has_an_up_for_every_chord_shape() {
        for text in ["A", "Ctrl+A", "Ctrl+Alt+Shift+Win+Esc", "Alt+H, R", "F1, F2, F3, F4, F5, F6", "Win", "Ctrl+Shift+Left, Enter"] {
            let events = plan_events(&chord(text));
            assert!(still_down(&events, events.len()).is_empty(), "{text}: nothing stays down");
            let mut depth: Vec<u16> = Vec::new();
            for e in &events {
                if let Event::Key { vk, up } = *e {
                    if up {
                        // Releases never come before their press.
                        assert!(depth.contains(&vk), "{text}: up before down");
                        depth.retain(|&k| k != vk);
                    } else {
                        depth.push(vk);
                    }
                }
            }
            assert!(depth.is_empty(), "{text}");
        }
    }

    #[test]
    fn what_is_still_down_after_a_partial_send_is_released() {
        let events = plan_events(&chord("Ctrl+Shift+S"));
        // Delivered: Ctrl down, Shift down, S down. S up and the two modifier releases are not.
        assert_eq!(still_down(&events, 3), vec![0x11, 0x10, b'S' as u16]);
        assert_eq!(still_down(&events, 0), Vec::<u16>::new());
        assert_eq!(still_down(&events, 1), vec![0x11]);
        assert_eq!(still_down(&events, 4), vec![0x11, 0x10]);
        assert_eq!(still_down(&events, 99), Vec::<u16>::new());
    }

    #[test]
    fn extended_keys_are_the_arrows_and_navigation() {
        for vk in [0x21u16, 0x22, 0x23, 0x24, 0x25, 0x26, 0x27, 0x28, 0x2D, 0x2E, 0x5B] {
            assert!(is_extended(vk), "{vk:#x}");
        }
        for vk in [b'A' as u16, 0x0D, 0x09, 0x1B, 0x20, 0x08, 0x70, 0x11, 0x12, 0x10] {
            assert!(!is_extended(vk), "{vk:#x}");
        }
    }

    fn config_with(keys: &str) -> String {
        format!(r#"{{"apps":[{{"id":"pbi","name":"Power BI","exe":"PBIDesktop.exe","keys":[{keys}]}}]}}"#)
    }

    #[test]
    fn the_default_config_names_no_sets_and_no_pins() {
        let c = parse_config(DEFAULT_CONFIG).expect("valid");
        assert!(c.apps.is_empty() && c.pinned.is_empty());
    }

    fn chord_of(k: &KeyDef) -> Vec<Step> {
        match &k.action {
            KeyAction::Chord(c) => c.clone(),
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn the_readme_example_with_five_keys_is_valid() {
        let text = config_with(
            r#"{"label":"Format","icon":"brush","chord":"Alt+H, F, P"},
               {"label":"Refresh","icon":"refresh","chord":"Alt+H, R"},
               {"label":"Perf","icon":"gauge","chord":"Alt+V, P"},
               {"label":"TMDL","icon":"code","chord":"Ctrl+Shift+M"},
               {"label":"Snip","icon":"screenshot","chord":"Win+Shift+S"}"#,
        );
        let c = parse_config(&text).expect("valid");
        assert_eq!(c.apps[0].keys.len(), 5);
    }

    #[test]
    fn config_bounds_hold() {
        let key = r#"{"label":"A","icon":"keyboard","chord":"A"}"#;
        let nine = vec![key; 9].join(",");
        assert!(parse_config(&config_with(&nine)).unwrap_err().contains("between 1 and 8"));
        let eight = vec![key; 8].join(",");
        assert!(parse_config(&config_with(&eight)).is_ok());
        assert!(parse_config(&config_with("")).is_err(), "an app with no keys");
        // Thirteen apps.
        let app = |i: usize| format!(r#"{{"id":"a{i}","name":"A","exe":"a{i}.exe","keys":[{key}]}}"#);
        let many = (0..13).map(app).collect::<Vec<_>>().join(",");
        assert!(parse_config(&format!(r#"{{"apps":[{many}]}}"#)).unwrap_err().contains("more than 12"));
        let twelve = (0..12).map(app).collect::<Vec<_>>().join(",");
        assert!(parse_config(&format!(r#"{{"apps":[{twelve}]}}"#)).is_ok());
    }

    #[test]
    fn a_hostile_file_cannot_make_it_type_arbitrary_text_or_exceed_limits() {
        let bad_chords = [
            r#""chord":"type hello world""#,
            r#""chord":"Ctrl+A, Ctrl+B, Ctrl+C, Ctrl+D, Ctrl+E, Ctrl+F, Ctrl+G""#,
            r#""chord":["Ctrl+A"]"#,
            r#""chord":65"#,
            r#""chord":"0x41""#,
            r#""chord":"""#,
            r#""chord":"Ctrl+A+B""#,
            r#""chord":"Ctrl+Ctrl+A""#,
            r#""text":"hello""#,
        ];
        for c in bad_chords {
            let text = config_with(&format!(r#"{{"label":"X","icon":"keyboard",{c}}}"#));
            assert!(parse_config(&text).is_err(), "{c}");
        }
        // Delays and key codes by number have nowhere to go: unknown fields are ignored, and
        // the chord still has to be valid.
        let text = config_with(r#"{"label":"X","icon":"keyboard","chord":"A","delayMs":60000,"vk":13,"text":"rm"}"#);
        let c = parse_config(&text).expect("extra fields are ignored");
        assert_eq!(chord_of(&c.apps[0].keys[0]), chord("A"));
    }

    #[test]
    fn labels_ids_and_exe_names_are_plain() {
        for bad_label in ["", " A", "A ", "<b>", "A\nB", "this label is far too long", "é", "A\"B"] {
            let text = config_with(&format!(r#"{{"label":{},"icon":"keyboard","chord":"A"}}"#, serde_json::to_string(bad_label).unwrap()));
            assert!(parse_config(&text).is_err(), "{bad_label:?}");
        }
        for bad_exe in ["", ".exe", "tool", "tool.dll", r"C:\x\tool.exe", "a/b.exe", "..\\tool.exe", "tool.exe ", &format!("{}.exe", "a".repeat(70))] {
            let text = format!(r#"{{"apps":[{{"id":"a","name":"A","exe":{},"keys":[{{"label":"A","icon":"keyboard","chord":"A"}}]}}]}}"#, serde_json::to_string(bad_exe).unwrap());
            assert!(parse_config(&text).is_err(), "{bad_exe:?}");
        }
        for bad_id in ["", "A", "a b", "a_b", "a/b", &"a".repeat(25)] {
            let text = format!(r#"{{"apps":[{{"id":{},"name":"A","exe":"a.exe","keys":[{{"label":"A","icon":"keyboard","chord":"A"}}]}}]}}"#, serde_json::to_string(bad_id).unwrap());
            assert!(parse_config(&text).is_err(), "{bad_id:?}");
        }
    }

    #[test]
    fn duplicates_and_shapes_are_refused() {
        let key = r#"{"label":"A","icon":"keyboard","chord":"A"}"#;
        let app = |id: &str, exe: &str| format!(r#"{{"id":"{id}","name":"A","exe":"{exe}","keys":[{key}]}}"#);
        assert!(parse_config(&format!(r#"{{"apps":[{},{}]}}"#, app("a", "a.exe"), app("a", "b.exe"))).unwrap_err().contains("id is used twice"));
        assert!(parse_config(&format!(r#"{{"apps":[{},{}]}}"#, app("a", "A.exe"), app("b", "a.EXE"))).unwrap_err().contains("exe is used twice"));
        for bad in ["", "not json", "[]", "{}", r#"{"apps":{}}"#, r#"{"apps":[1]}"#, r#"{"apps":[null]}"#, r#"{"apps":[{"keys":5}]}"#] {
            assert!(parse_config(bad).is_err(), "{bad:?}");
        }
        assert_eq!(parse_config(r#"{"apps":[]}"#), Ok(Config { apps: vec![], pinned: vec![], zones: vec![], zone_apps: vec![] }));
        // The error text never repeats the file's own words.
        let err = parse_config(&config_with(r#"{"label":"X","icon":"keyboard","chord":"SECRETWORD"}"#)).unwrap_err();
        assert!(!err.contains("SECRETWORD"), "{err}");
    }

    #[test]
    fn zones_and_zone_apps_are_part_of_the_bounded_config() {
        let c = parse_config(r#"{"apps":[],"zones":[{"x":0,"y":0,"w":0.4,"h":1},{"x":0.4,"y":0,"w":0.6,"h":1}],"zoneApps":[{"exe":"mail.exe","zone":2}]}"#).unwrap();
        assert_eq!(c.zones.len(), 2);
        assert_eq!(c.zone_apps, vec![ZoneApp { exe: "mail.exe".into(), zone: 2 }]);
        for bad in [
            r#"{"apps":[],"zones":[{"x":0,"y":0,"w":1.1,"h":1}]}"#,
            r#"{"apps":[],"zoneApps":[{"exe":"mail.exe","zone":17}]}"#,
            r#"{"apps":[],"zoneApps":[{"exe":"mail","zone":1}]}"#,
        ] {
            assert!(parse_config(bad).is_err(), "{bad}");
        }
    }

    const PBI_CONFIG: &str = r#"{"apps":[{"id":"powerbi","name":"Power BI","exe":"PBIDesktop.exe","keys":[{"label":"Refresh","icon":"refresh","chord":"Alt+H, R"},{"label":"Snip","icon":"screenshot","chord":"Win+Shift+S"}]}]}"#;

    fn pbi() -> AppDef {
        parse_config(PBI_CONFIG).unwrap().apps.remove(0)
    }

    fn rem(image: &str) -> Remembered {
        Remembered { hwnd: 10, pid: 20, image: image.to_string() }
    }

    fn good_live() -> Live {
        Live { exists: true, visible: true, same_process: true, image: Some(r"C:\P\bin\PBIDesktop.exe".to_string()), own: false, elevated: false }
    }

    fn with_general() -> Config {
        let text = r#"{"apps":[{"id":"general","name":"General","match":"*","keys":[{"label":"Snip","icon":"screenshot","chord":"Win+Shift+S"}]},{"id":"powerbi","name":"Power BI","exe":"PBIDesktop.exe","keys":[{"label":"Refresh","icon":"refresh","chord":"Alt+H, R"}]}]}"#;
        parse_config(text).expect("valid")
    }

    #[test]
    fn the_app_match_rule_compares_the_file_part_case_insensitively() {
        let c = parse_config(PBI_CONFIG).unwrap();
        assert!(auto_set(&c, r"C:\Program Files\Microsoft Power BI Desktop\bin\PBIDesktop.exe").is_some());
        assert!(auto_set(&c, r"c:\x\pbidesktop.EXE").is_some());
        assert!(auto_set(&c, r"C:\x\PBIDesktopSetup.exe").is_none());
        assert!(auto_set(&c, r"C:\PBIDesktop.exe\other.exe").is_none());
        assert!(auto_set(&c, "").is_none());
    }

    #[test]
    fn auto_prefers_the_apps_own_set_then_the_general_one() {
        let c = with_general();
        assert_eq!(auto_set(&c, r"C:\x\PBIDesktop.exe").map(|a| a.id.as_str()), Some("powerbi"));
        assert_eq!(auto_set(&c, r"C:\x\notepad.exe").map(|a| a.id.as_str()), Some("general"));
        assert!(auto_set(&parse_config(PBI_CONFIG).unwrap(), r"C:\x\notepad.exe").is_none());
    }

    #[test]
    fn a_general_set_accepts_any_remembered_window_and_keeps_every_other_check() {
        let c = with_general();
        let general = &c.apps[0];
        assert!(general.is_general());
        let r = rem(r"C:\x\notepad.exe");
        let live = Live { image: Some(r"C:\x\notepad.exe".into()), ..good_live() };
        assert_eq!(check_target(general, Some(&r), &live), Ok(()));
        assert_eq!(check_target(general, None, &live), Err(Refusal::NoApp));
        assert_eq!(check_target(general, Some(&r), &Live { own: true, ..live.clone() }), Err(Refusal::NoApp));
        assert_eq!(check_target(general, Some(&r), &Live { exists: false, ..live.clone() }), Err(Refusal::Gone));
        assert_eq!(check_target(general, Some(&r), &Live { visible: false, ..live.clone() }), Err(Refusal::Gone));
        assert_eq!(check_target(general, Some(&r), &Live { same_process: false, ..live.clone() }), Err(Refusal::Gone));
        assert_eq!(check_target(general, Some(&r), &Live { elevated: true, ..live }), Err(Refusal::Elevated));
        // A specific set still refuses another app (a held set in the wrong app).
        assert_eq!(check_target(&c.apps[1], Some(&r), &good_live()), Err(Refusal::NoApp));
    }

    #[test]
    fn only_one_general_set_and_match_must_be_a_star() {
        let key = r#"{"label":"A","icon":"keyboard","chord":"A"}"#;
        let set = |id: &str, extra: &str| format!(r#"{{"id":"{id}","name":"A",{extra},"keys":[{key}]}}"#);
        assert!(parse_config(&format!(r#"{{"apps":[{},{}]}}"#, set("a", r#""match":"*""#), set("b", r#""match":"*""#))).unwrap_err().contains("only one general"));
        for bad in [r#""match":"all""#, r#""match":"""#, r#""match":1"#, r#""match":"*","exe":"a.exe""#, r#""match":"*.exe""#] {
            assert!(parse_config(&format!(r#"{{"apps":[{}]}}"#, set("a", bad))).is_err(), "{bad}");
        }
        assert!(parse_config(&format!(r#"{{"apps":[{}]}}"#, set("a", r#""match":"*""#))).is_ok());
    }

    #[test]
    fn a_good_target_passes() {
        let r = rem(r"C:\P\bin\PBIDesktop.exe");
        assert_eq!(check_target(&pbi(), Some(&r), &good_live()), Ok(()));
    }

    #[test]
    fn each_refusal() {
        let app = pbi();
        let r = rem(r"C:\P\bin\PBIDesktop.exe");
        // Nothing remembered, or another program remembered.
        assert_eq!(check_target(&app, None, &good_live()), Err(Refusal::NoApp));
        assert_eq!(check_target(&app, Some(&rem(r"C:\x\notepad.exe")), &good_live()), Err(Refusal::NoApp));
        // The wall itself.
        assert_eq!(check_target(&app, Some(&r), &Live { own: true, ..good_live() }), Err(Refusal::NoApp));
        // The window is gone, hidden, or another process now.
        assert_eq!(check_target(&app, Some(&r), &Live { exists: false, ..good_live() }), Err(Refusal::Gone));
        assert_eq!(check_target(&app, Some(&r), &Live { visible: false, ..good_live() }), Err(Refusal::Gone));
        assert_eq!(check_target(&app, Some(&r), &Live { same_process: false, ..good_live() }), Err(Refusal::Gone));
        // The process's image no longer equals the entry's, or cannot be read.
        assert_eq!(check_target(&app, Some(&r), &Live { image: Some(r"C:\x\other.exe".into()), ..good_live() }), Err(Refusal::Gone));
        assert_eq!(check_target(&app, Some(&r), &Live { image: None, ..good_live() }), Err(Refusal::Gone));
        // Elevated while the wall is not.
        assert_eq!(check_target(&app, Some(&r), &Live { elevated: true, ..good_live() }), Err(Refusal::Elevated));
    }

    #[test]
    fn refusal_words_are_fixed_and_distinct() {
        let all = [Refusal::Busy, Refusal::NoKey, Refusal::NoApp, Refusal::Gone, Refusal::Elevated, Refusal::NotForward, Refusal::Failed, Refusal::Unsupported, Refusal::NotInstalled, Refusal::NotStreamYard];
        let words: HashSet<&str> = all.iter().map(|r| r.word()).collect();
        assert_eq!(words.len(), all.len());
        assert_eq!(Refusal::NotForward.word(), "not forward");
        assert_eq!(Refusal::NotInstalled.word(), "not installed");
        assert_eq!(Refusal::NotStreamYard.word(), "not streamyard");
    }

    #[test]
    fn the_summary_lists_sets_by_name_and_never_a_chord_or_title() {
        let c = parse_config(PBI_CONFIG).unwrap();
        let s = summarise(&c, "default", Some(&rem(r"C:\P\PBIDesktop.exe")));
        assert_eq!((s.front, s.auto_id.as_deref(), s.exe.clone()), ("app", Some("powerbi"), None));
        assert_eq!(s.sets.len(), 1);
        assert_eq!((s.sets[0].id.as_str(), s.sets[0].name.as_str(), s.sets[0].general), ("powerbi", "Power BI", false));
        assert_eq!(
            s.sets[0].keys,
            vec![KeyInfo { label: "Refresh".into(), icon: "refresh".into(), action: None }, KeyInfo { label: "Snip".into(), icon: "screenshot".into(), action: None }]
        );
        // No set of its own and no general set: nothing picked, the file name is given.
        let other = summarise(&c, "file", Some(&rem(r"C:\x\Notepad.exe")));
        assert_eq!((other.front, other.auto_id.clone(), other.exe.as_deref(), other.source), ("app", None, Some("notepad.exe"), "file"));
        let idle = summarise(&c, "default", None);
        assert_eq!((idle.front, idle.auto_id.clone(), idle.sets.len()), ("idle", None, 1));
        // With a general set the fallback is picked, and the file name is still given.
        let g = with_general();
        let fall = summarise(&g, "file", Some(&rem(r"C:\x\Notepad.exe")));
        assert_eq!((fall.auto_id.as_deref(), fall.exe.as_deref()), (Some("general"), Some("notepad.exe")));
        assert!(fall.sets[0].general && !fall.sets[1].general);
        let own = summarise(&g, "file", Some(&rem(r"C:\x\PBIDesktop.exe")));
        assert_eq!((own.auto_id.as_deref(), own.exe), (Some("powerbi"), None));
    }

    #[test]
    fn the_commands_are_gated_to_wall2_before_anything_else() {
        assert_eq!(require_wall2("main"), Err("forbidden".to_string()));
        let src = include_str!("wall2_keys.rs");
        for name in ["pub async fn wall2_keys_summary(", "pub async fn wall2_keys_send(", "pub async fn wall2_keys_library(", "pub async fn wall2_keys_send_library(", "pub async fn wall2_call_front("] {
            let at = src.find(name).expect("command");
            let body = &src[at..];
            let open = body.find('{').expect("body");
            let first = body[open + 1..].trim_start();
            assert!(first.starts_with("require_wall2(window.label())?;"), "{name}: {}", &first[..first.len().min(60)]);
        }
    }

    // Section: wall actions, pins, the library

    #[test]
    fn a_key_may_carry_a_wall_action_instead_of_a_chord_and_never_both() {
        let c = parse_config(&config_with(r#"{"label":"Thirds","icon":"window","action":"layout:thirds"},{"label":"Mood","icon":"keyboard","action":"mood:evening"}"#)).expect("valid");
        assert_eq!(c.apps[0].keys[0].action, KeyAction::Wall(WallAction::LayoutThirds));
        assert_eq!(c.apps[0].keys[1].action, KeyAction::Wall(WallAction::Mood("evening".into())));
        let both = parse_config(&config_with(r#"{"label":"X","icon":"keyboard","chord":"A","action":"zen"}"#)).unwrap_err();
        assert!(both.contains("not both"), "{both}");
        for bad in ["\"lock \"", "\"Lock\"", "\"task:add\"", "\"run:calc\"", "\"mood:Bad\"", "\"\"", "5", "null", "[\"zen\"]"] {
            let err = parse_config(&config_with(&format!(r#"{{"label":"X","icon":"keyboard","action":{bad}}}"#))).unwrap_err();
            assert!(err.contains("app 1, key 1") && err.contains("fixed list"), "{bad}: {err}");
            assert!(!err.contains("calc"), "the file's own words are never echoed: {err}");
        }
    }

    #[test]
    fn pinned_keys_in_the_file_are_checked_like_any_key_and_hold_at_most_five() {
        let key = r#"{"label":"A","icon":"keyboard","chord":"A"}"#;
        let five = vec![key; 5].join(",");
        let c = parse_config(&format!(r#"{{"apps":[],"pinned":[{five}]}}"#)).expect("five is fine");
        assert_eq!(c.pinned.len(), 5);
        let six = vec![key; 6].join(",");
        assert!(parse_config(&format!(r#"{{"apps":[],"pinned":[{six}]}}"#)).unwrap_err().contains("more than 5"));
        assert!(parse_config(r#"{"apps":[],"pinned":{}}"#).is_err());
        let bad_icon = parse_config(r#"{"apps":[],"pinned":[{"label":"A","icon":"nope","chord":"A"}]}"#).unwrap_err();
        assert!(bad_icon.contains("pinned key 1") && !bad_icon.contains("nope"), "{bad_icon}");
        assert!(parse_config(r#"{"apps":[],"pinned":[{"label":"A","icon":"keyboard","chord":"Win+L"}]}"#).is_err());
        let mixed = parse_config(r#"{"apps":[],"pinned":[{"label":"A","icon":"window","action":"layout:focus"},{"label":"B","icon":"keyboard","chord":"Ctrl+B"}]}"#).expect("valid");
        assert_eq!(mixed.pinned[0].action, KeyAction::Wall(WallAction::LayoutFocus));
        assert_eq!(chord_of(&mixed.pinned[1]), chord("Ctrl+B"));
    }

    #[test]
    fn the_pinned_defaults_are_the_five_library_keys_until_the_file_names_its_own() {
        let none = summarise(&parse_config(DEFAULT_CONFIG).unwrap(), "default", None);
        assert_eq!(none.default_pins, vec!["lib:thirds", "lib:focus", "lib:record-169", "lib:snip", "lib:strip-dark"]);
        assert!(none.file_pins.is_empty());
        let named = parse_config(r#"{"apps":[],"pinned":[{"label":"A","icon":"window","action":"zen"},{"label":"B","icon":"keyboard","chord":"Ctrl+B"}]}"#).unwrap();
        let s = summarise(&named, "file", None);
        assert_eq!(s.default_pins, vec!["file:0", "file:1"]);
        assert_eq!(s.file_pins[0].action.as_deref(), Some("zen"));
        assert_eq!(s.file_pins[1].action, None);
        let text = serde_json::to_string(&s).unwrap();
        assert!(!text.contains("Ctrl+B") && !text.to_lowercase().contains("chord"), "{text}");
    }

    #[test]
    fn set_ids_the_file_may_not_use_are_reserved() {
        let set = |id: &str| format!(r#"{{"apps":[{{"id":"{id}","name":"A","exe":"a.exe","keys":[{{"label":"A","icon":"keyboard","chord":"A"}}]}}]}}"#);
        for id in ["pinned", "foryou", "lib-teams", "lib-x"] {
            assert!(parse_config(&set(id)).unwrap_err().contains("reserved"), "{id}");
        }
        assert!(parse_config(&set("library")).is_ok());
    }

    #[test]
    fn built_in_sets_are_added_after_the_files_and_the_file_wins() {
        let merged = with_builtin_sets(parse_config(DEFAULT_CONFIG).unwrap());
        let ids: Vec<&str> = merged.apps.iter().map(|a| a.id.as_str()).collect();
        assert_eq!(ids, vec!["lib-general", "lib-teams", "lib-zoom", "lib-agents", "lib-vscode", "lib-browser", "lib-mail", "lib-recording", "lib-powerbi", "lib-excel"]);
        assert!(merged.apps[0].fallback && merged.apps[0].is_general());
        assert_eq!(auto_set(&merged, r"C:\x\notepad.exe").map(|a| a.id.as_str()), Some("lib-general"));
        assert_eq!(auto_set(&merged, r"C:\Apps\ms-teams.exe").map(|a| a.id.as_str()), Some("lib-teams"));
        assert_eq!(auto_set(&merged, r"C:\Apps\EXCEL.EXE").map(|a| a.id.as_str()), Some("lib-excel"));
        assert_eq!(auto_set(&merged, r"C:\Apps\Code.exe").map(|a| a.id.as_str()), Some("lib-vscode"));
        // A file with its own general set and its own set for Excel keeps both; the built-ins
        // that would overlap are left out and the built-in General is not a fallback.
        let file = with_builtin_sets(
            parse_config(r#"{"apps":[{"id":"mine","name":"Mine","match":"*","keys":[{"label":"A","icon":"keyboard","chord":"A"}]},{"id":"xl","name":"XL","exe":"excel.exe","keys":[{"label":"B","icon":"keyboard","chord":"B"}]}]}"#).unwrap(),
        );
        assert_eq!(auto_set(&file, r"C:\x\notepad.exe").map(|a| a.id.as_str()), Some("mine"));
        assert_eq!(auto_set(&file, r"C:\x\excel.exe").map(|a| a.id.as_str()), Some("xl"));
        assert!(file.apps.iter().all(|a| a.id != "lib-excel"), "overlapping built-in set dropped");
        assert!(file.apps.iter().any(|a| a.id == "lib-general" && !a.fallback));
        for a in &merged.apps {
            assert!(!a.keys.is_empty() && a.keys.len() <= MAX_KEYS, "{}", a.id);
        }
    }

    #[test]
    fn a_click_names_a_set_and_an_index_and_anything_else_is_no_key() {
        let merged = with_builtin_sets(parse_config(r#"{"apps":[],"pinned":[{"label":"P","icon":"window","action":"zen"}]}"#).unwrap());
        let (set, key) = resolve(&merged, "lib-general", 0).expect("the first general key");
        assert!(set.is_general() && key.label == "Snip");
        assert_eq!(resolve(&merged, "lib-general", 99).unwrap_err(), Refusal::NoKey);
        assert_eq!(resolve(&merged, "nope", 0).unwrap_err(), Refusal::NoKey);
        assert_eq!(resolve(&merged, "", 0).unwrap_err(), Refusal::NoKey);
        let (pset, pkey) = resolve(&merged, "pinned", 0).expect("pinned");
        assert!(pset.is_general() && pkey.action == KeyAction::Wall(WallAction::Zen));
        assert_eq!(resolve(&merged, "pinned", 1).unwrap_err(), Refusal::NoKey);
        assert_eq!(resolve(&parse_config(DEFAULT_CONFIG).unwrap(), "pinned", 0).unwrap_err(), Refusal::NoKey);
    }

    #[test]
    fn a_library_click_names_an_id_and_only_a_runnable_one_works() {
        assert!(resolve_library("snip").is_ok());
        for id in ["", "nope", "SNIP", "snip ", "../snip", "new-chat", "task-add", "tv-off", "alarms-seen", "pbi-refresh", "pbi-perf", "pbi-tmdl"] {
            assert_eq!(resolve_library(id).unwrap_err(), Refusal::NoKey, "{id:?}");
        }
        // A check shortcut can be sent once pinned.
        assert!(resolve_library("rec-toggle").is_ok());
    }

    #[test]
    fn a_pinned_app_key_is_held_to_its_groups_programs() {
        let (set, key) = resolve_library("teams-mute").unwrap();
        assert!(matches!(key.action, KeyAction::Chord(_)));
        assert!(set.accepts(r"C:\Apps\ms-teams.exe") && !set.accepts(r"C:\Apps\notepad.exe"));
        let r = rem(r"C:\Apps\notepad.exe");
        let live = Live { image: Some(r"C:\Apps\notepad.exe".into()), ..good_live() };
        assert_eq!(check_target(&set, Some(&r), &live), Err(Refusal::NoApp), "a Teams key never types into another app");
        let (any, _) = resolve_library("snip").unwrap();
        assert_eq!(check_target(&any, Some(&r), &live), Ok(()), "an anywhere key goes to the app in front");
        let (blocked_set, _) = resolve_library("snip").unwrap();
        assert_eq!(check_target(&blocked_set, None, &live), Err(Refusal::NoApp), "nothing in front, nothing sent");
    }

    #[test]
    fn rust_answers_with_the_action_name_unless_it_ran_the_action_itself() {
        assert_eq!(outcome(&WallAction::LayoutThirds), Some("layout:thirds".to_string()));
        assert_eq!(outcome(&WallAction::Mood("evening".into())), Some("mood:evening".to_string()));
        assert_eq!(outcome(&WallAction::SonosPlaySuggested), Some("sonos:play-suggested".to_string()));
        assert_eq!(outcome(&WallAction::Lock), None);
        assert_eq!(outcome(&WallAction::DisplaysOff), None);
        assert_eq!(outcome(&parse_action("sharex:region").unwrap()), None, "Rust starts ShareX itself; the page runs nothing");
    }

    #[test]
    fn the_library_chords_use_the_widened_vocabulary_and_win_l_stays_refused() {
        for good in ["Win+.", "Ctrl+`", "Alt+=", "Win+Home", "Win+Tab", "Win+1", "F24", "F13", "Esc", "Ctrl+Shift+Esc", "VolumeUp", "VolumeDown", "VolumeMute", "PlayPause", "NextTrack", "PrevTrack", "Win+Left", "Win+Ctrl+Alt+V"] {
            assert!(parse_chord(good).is_some(), "{good}");
        }
        for bad in ["Win+L", "Ctrl+Alt+Delete", "Win+Shift+L", "F25", "VolumeUp+A", "Volume"] {
            assert!(parse_chord(bad).is_none(), "{bad}");
        }
    }

    #[test]
    fn the_icon_list_has_no_repeats_and_every_name_is_plain() {
        let set: HashSet<&&str> = ICON_NAMES.iter().collect();
        assert_eq!(set.len(), ICON_NAMES.len());
        assert!(ICON_NAMES.iter().all(|n| valid_id(n, 24)));
    }

    // Section: global keys

    #[test]
    fn only_the_fixed_volume_and_media_keys_alone_are_global() {
        for g in ["VolumeUp", "VolumeDown", "VolumeMute", "PlayPause", "NextTrack", "PrevTrack"] {
            assert!(is_global_chord(&chord(g)), "{g}");
        }
        for not in ["Ctrl+VolumeUp", "VolumeUp, VolumeUp", "Win+D", "A", "F24", "Shift+PlayPause", "Win+Shift+S", "Alt+="] {
            assert!(!is_global_chord(&chord(not)), "{not}");
        }
    }

    #[test]
    fn a_global_key_needs_no_program_and_is_not_stopped_by_an_elevated_one() {
        let (set, _) = resolve_library("volume-up").unwrap();
        let steps = chord("VolumeUp");
        // Nothing remembered.
        assert_eq!(plan_target(&set, &steps, None, &Live::default()), Ok(false));
        // An elevated program remembered.
        let r = rem(r"C:\x\taskmgr.exe");
        let live = Live { elevated: true, ..good_live() };
        assert_eq!(plan_target(&set, &steps, Some(&r), &live), Ok(false));
        // Any other key still needs its target, and is still refused for the same reasons.
        let snip = chord("Win+Shift+S");
        assert_eq!(plan_target(&set, &snip, None, &Live::default()), Err(Refusal::NoApp));
        assert_eq!(plan_target(&set, &snip, Some(&r), &live), Err(Refusal::Elevated));
        assert_eq!(plan_target(&set, &snip, Some(&r), &Live { image: Some(r"C:\x\taskmgr.exe".into()), ..good_live() }), Ok(true));
    }

    #[test]
    fn the_library_volume_and_media_keys_are_exactly_the_global_ones() {
        for e in wall2_keylib::LIBRARY {
            if let Some(LibAction::Chord(c)) = wall2_keylib::action_of(e) {
                let named = ["volume-up", "volume-down", "mute", "play-pause", "next-track", "previous-track"].contains(&e.id);
                assert_eq!(is_global_chord(&c), named, "{}", e.id);
            }
        }
    }

    // Section: the recording exception

    fn library_steps(id: &str) -> Vec<Step> {
        match resolve_library(id).unwrap().1.action {
            KeyAction::Chord(steps) => steps,
            KeyAction::Wall(_) => panic!("{id} is not a chord"),
        }
    }

    #[test]
    fn the_three_recording_keys_are_the_library_chords_and_none_is_a_refused_chord() {
        assert_eq!(RECORDING_KEYS.map(|(id, _)| id), ["rec-stop", "rec-toggle", "rec-marker"]);
        for (id, chord) in RECORDING_KEYS {
            let fixed = parse_chord(chord).unwrap_or_else(|| panic!("{chord}"));
            assert!(!blocked_chord(&fixed), "{id}: Win+L and Ctrl+Alt+Delete never get through");
            assert_eq!(library_steps(id), fixed, "{id} is still the chord the exception names");
            assert!(!is_global_chord(&fixed), "{id} is not a volume or media key");
        }
    }

    #[test]
    fn each_recording_key_is_refused_while_not_recording_and_allowed_while_recording() {
        for (id, _) in RECORDING_KEYS {
            let steps = library_steps(id);
            assert_eq!(send_pass(id, &steps, false), None, "{id} not recording");
            assert!(send_pass(id, &steps, true).is_some(), "{id} recording");
        }
    }

    #[test]
    fn with_another_app_in_front_a_recording_key_needs_the_pass_and_nothing_else_does() {
        let notepad = rem(r"C:\Apps\notepad.exe");
        let live = Live { image: Some(r"C:\Apps\notepad.exe".into()), ..good_live() };
        for (id, _) in RECORDING_KEYS {
            let (set, _) = resolve_library(id).unwrap();
            let steps = library_steps(id);
            // Not recording: checked like any key of the Recording group, so Notepad in front or nothing in front refuses.
            assert_eq!(plan_target(&set, &steps, Some(&notepad), &live), Err(Refusal::NoApp), "{id}");
            assert_eq!(plan_target(&set, &steps, None, &Live::default()), Err(Refusal::NoApp), "{id}");
            assert_eq!(plan_target_for(&set, &steps, Some(&notepad), &live, send_pass(id, &steps, false)), Err(Refusal::NoApp), "{id} not recording");
            // Recording: sent at once, nothing checked and nothing brought forward.
            assert_eq!(plan_target_for(&set, &steps, Some(&notepad), &live, send_pass(id, &steps, true)), Ok(false), "{id} recording");
            assert_eq!(plan_target_for(&set, &steps, None, &Live::default(), send_pass(id, &steps, true)), Ok(false), "{id} recording, nothing in front");
        }
    }

    #[test]
    fn no_other_library_key_gets_the_pass_even_while_recording() {
        let notepad = rem(r"C:\Apps\notepad.exe");
        let live = Live { image: Some(r"C:\Apps\notepad.exe".into()), ..good_live() };
        let named: Vec<&str> = RECORDING_KEYS.iter().map(|(id, _)| *id).chain(TOOL_KEYS.iter().map(|(id, _)| *id)).collect();
        let mut tried = 0;
        for e in wall2_keylib::LIBRARY {
            if named.contains(&e.id) {
                continue;
            }
            let Ok((set, key)) = resolve_library(e.id) else { continue };
            let KeyAction::Chord(steps) = key.action else { continue };
            tried += 1;
            assert_eq!(send_pass(e.id, &steps, true), None, "{}", e.id);
            // Those of a group with programs of its own (the others in the Recording group included) stay refused in Notepad.
            if !set.is_general() {
                assert_eq!(plan_target_for(&set, &steps, Some(&notepad), &live, send_pass(e.id, &steps, true)), Err(Refusal::NoApp), "{}", e.id);
            }
        }
        assert!(tried > 30, "the whole library was tried, not a few");
        // The other keys of the Recording group in particular.
        for id in ["rec-layout", "rec-windows"] {
            let steps = resolve_library(id).ok().and_then(|(_, k)| if let KeyAction::Chord(s) = k.action { Some(s) } else { None }).unwrap_or_default();
            assert_eq!(send_pass(id, &steps, true), None, "{id}");
        }
    }

    #[test]
    fn a_recording_key_id_with_any_other_chord_gets_no_pass() {
        for (id, _) in RECORDING_KEYS {
            for bad in ["Win+Shift+S", "Alt+F4", "F11", "Ctrl+Shift+Esc", "F9, F10", "Ctrl+M, Ctrl+M", "VolumeMute"] {
                let steps = parse_chord(bad).unwrap();
                assert_eq!(send_pass(id, &steps, true), None, "{id} with {bad}");
            }
            assert_eq!(send_pass(id, &[], true), None, "{id} with nothing");
        }
        // And an id that only looks like one.
        let f10 = parse_chord("F10").unwrap();
        for id in ["", "rec-stop ", "REC-STOP", "rec-stop2", "rec", "snip", "pinned", "library", "../rec-stop"] {
            assert_eq!(send_pass(id, &f10, true), None, "{id:?}");
        }
    }

    #[test]
    fn a_powertoys_tool_key_goes_whatever_is_in_front_and_the_window_keys_do_not() {
        let notepad = rem(r"C:\Apps\notepad.exe");
        let live = Live { image: Some(r"C:\Apps\notepad.exe".into()), ..good_live() };
        let closed = Live { exists: false, ..Live::default() };
        for (id, chord) in TOOL_KEYS {
            let (set, _) = resolve_library(id).unwrap();
            let steps = parse_chord(chord).unwrap();
            for recording in [false, true] {
                let pass = send_pass(id, &steps, recording);
                assert!(pass.is_some(), "{id}");
                // The window last in front has closed (the tool's own overlay, or an app shut since): sent at once.
                assert_eq!(plan_target_for(&set, &steps, Some(&notepad), &closed, pass), Ok(false), "{id} after the window closed");
                assert_eq!(plan_target_for(&set, &steps, None, &Live::default(), pass), Ok(false), "{id} with nothing in front");
                assert_eq!(plan_target_for(&set, &steps, Some(&notepad), &live, pass), Ok(false), "{id} with Notepad in front");
            }
            assert_eq!(send_pass(id, &[], false), None, "{id} with no chord");
            // A shortcut changed in PowerToys gets no pass: it is checked like any key, so a closed window refuses.
            for other in ["Alt+F4", "Ctrl+W", "Win+Shift+S", "Alt+Space, Enter", "F4"] {
                let steps = parse_chord(other).unwrap();
                assert_eq!(send_pass(id, &steps, true), None, "{id} as {other}");
                assert_eq!(plan_target_for(&set, &steps, Some(&notepad), &closed, None), Err(Refusal::Gone), "{id} as {other}");
            }
        }
        // The PowerToys keys that act on the window in front keep the check.
        for id in ["pt-top", "pt-plain"] {
            let (set, key) = resolve_library(id).unwrap();
            let KeyAction::Chord(steps) = key.action else { panic!("{id} is not a chord") };
            assert_eq!(send_pass(id, &steps, true), None, "{id}");
            assert_eq!(plan_target_for(&set, &steps, Some(&notepad), &Live { exists: false, ..Live::default() }, None), Err(Refusal::Gone), "{id}");
        }
        // An id that only looks like one gets nothing.
        let any = parse_chord("Win+Shift+T").unwrap();
        for id in ["", "pt-ocr ", "PT-OCR", "pt-ocr2", "pt", "pinned", "library", "../pt-ocr"] {
            assert_eq!(send_pass(id, &any, false), None, "{id:?}");
        }
    }

    #[test]
    fn only_the_library_command_can_grant_the_pass_and_only_after_the_window_check() {
        // The checkout may have Windows line ends.
        let src = include_str!("wall2_keys.rs").replace("\r\n", "\n");
        let live = &src[..src.find("#[cfg(test)]\nmod tests").expect("tests module")];
        // The native signal is read in exactly one place, and it is the library command.
        assert_eq!(live.matches("recording_now()").count(), 1);
        assert_eq!(live.matches("then_some(SendPass(()))").count(), 1, "the pass can be built in one place only");
        let at = live.find("pub async fn wall2_keys_send_library(").expect("command");
        let body = &live[at..];
        let end = body.find("\n}\n").expect("end");
        let body = &body[..end];
        let gate = body.find("require_wall2(window.label())?;").expect("gate");
        let signal = body.find("recording_now()").expect("signal read here");
        assert!(gate < signal, "the window is checked before the signal is read");
        // A key of a set never gets the pass, and the id the page sends is the only input.
        let at = live.find("pub async fn wall2_keys_send(").expect("command");
        let body = &live[at..live[at..].find("\n}\n").unwrap() + at];
        assert!(body.contains("run_key(set, key.action, None)") && !body.contains("send_pass"));
        assert!(live.contains("id: String) -> Result<Option<String>, String> {\n    require_wall2"), "the library command takes an id and nothing else from the page");
    }

    // Section: picking a window

    fn mail_set() -> AppDef {
        AppDef { id: "mail".into(), name: "Mail and calendar".into(), matcher: Matcher::Exe(vec!["outlook.exe".into(), "olk.exe".into()]), fallback: false, keys: Vec::new() }
    }

    fn cand(hwnd: isize, image: &str) -> Cand {
        Cand { hwnd, pid: hwnd as u32, image: image.to_string(), visible: true, owned: false, has_title: true, main: true, cloaked: false, calendar: false, call: false, area: 0 }
    }

    #[test]
    fn the_call_window_is_the_one_titled_meeting_else_the_largest_visible_window() {
        let teams = call_app("teams").expect("teams");
        let win = |hwnd: isize, area: i64, call: bool| Cand { area, call, ..cand(hwnd, r"C:\x\ms-teams.exe") };
        let hidden = Cand { visible: false, call: true, area: 9_000_000, ..cand(1, r"C:\x\ms-teams.exe") };
        let owned = Cand { owned: true, call: true, area: 9_000_000, ..cand(2, r"C:\x\ms-teams.exe") };
        let cloaked = Cand { cloaked: true, call: true, area: 9_000_000, ..cand(3, r"C:\x\ms-teams.exe") };
        let untitled = Cand { has_title: false, call: true, area: 9_000_000, ..cand(6, r"C:\x\ms-teams.exe") };
        let other = Cand { call: true, area: 9_000_000, ..cand(9, r"C:\x\code.exe") };
        // The main window is on top and big; the call window below it is titled Meeting: the call window wins.
        let cands = [other.clone(), hidden.clone(), owned.clone(), cloaked.clone(), untitled.clone(), win(4, 2_000_000, false), win(5, 500_000, true), win(7, 600_000, true)];
        assert_eq!(pick_call_window(&teams, &cands).map(|r| r.hwnd), Some(5), "topmost titled Meeting, whatever the sizes");
        // No window says Meeting: the largest visible one, the topmost of equals.
        let cands = [hidden, owned, cloaked, untitled, win(4, 800_000, false), win(5, 2_000_000, false), win(7, 2_000_000, false)];
        assert_eq!(pick_call_window(&teams, &cands).map(|r| r.hwnd), Some(5));
        assert_eq!(pick_call_window(&teams, &[other]), None);
        assert_eq!(pick_call_window(&teams, &[]), None);
        let zoom = Cand { call: true, area: 100, ..cand(8, r"C:\x\zoom.exe") };
        assert_eq!(pick_call_window(&call_app("zoom").expect("zoom"), &[Cand { area: 5_000_000, ..cand(7, r"C:\x\zoom.exe") }, zoom]).map(|r| r.hwnd), Some(8));
        assert!(call_app("browser").is_none());
    }

    #[test]
    fn the_remembered_window_is_kept_when_the_set_accepts_it() {
        let got = pick_target(&mail_set(), Some(&rem(r"C:\x\olk.exe")), &[cand(9, r"C:\x\olk.exe")]).expect("kept");
        assert_eq!(got, rem(r"C:\x\olk.exe"));
    }

    #[test]
    fn another_program_in_front_falls_back_to_the_topmost_window_of_the_sets_programs() {
        let cands = [cand(1, r"C:\x\code.exe"), cand(2, r"C:\x\olk.exe"), cand(3, r"C:\x\outlook.exe")];
        let got = pick_target(&mail_set(), Some(&rem(r"C:\x\code.exe")), &cands).expect("picked");
        assert_eq!(got.hwnd, 2);
        let got = pick_target(&mail_set(), None, &cands).expect("picked with nothing remembered");
        assert_eq!(got.hwnd, 2);
    }

    #[test]
    fn the_fallback_skips_hidden_owned_untitled_and_other_programs_windows() {
        let hidden = Cand { visible: false, ..cand(1, r"C:\x\olk.exe") };
        let owned = Cand { owned: true, ..cand(2, r"C:\x\olk.exe") };
        let untitled = Cand { has_title: false, ..cand(3, r"C:\x\olk.exe") };
        let other = cand(4, r"C:\x\olk.exe.bak\other.exe");
        let good = cand(5, r"C:\x\OLK.EXE");
        let got = pick_target(&mail_set(), None, &[hidden, owned, untitled, other, good]).expect("picked");
        assert_eq!(got.hwnd, 5);
    }

    #[test]
    fn a_compose_window_above_the_main_window_is_never_picked() {
        let compose = Cand { main: false, ..cand(1, r"C:\x\olk.exe") };
        let main = cand(2, r"C:\x\olk.exe");
        assert_eq!(pick_target(&mail_set(), None, &[compose.clone(), main.clone()]).map(|r| r.hwnd), Some(2));
        let compose_cal = Cand { calendar: true, ..compose };
        // The compose window is never raised; the main window below it is the one switched.
        assert_eq!(calendar_action(&mail_set(), &[compose_cal, main]).clone_hwnd(), Some(2));
    }

    #[test]
    fn only_a_compose_window_open_means_no_target() {
        let compose = Cand { main: false, ..cand(1, r"C:\x\olk.exe") };
        assert_eq!(pick_target(&mail_set(), None, &[compose.clone()]), None);
        let compose = Cand { calendar: true, ..compose };
        assert_eq!(calendar_action(&mail_set(), &[compose]), CalendarAction::Launch);
    }

    #[test]
    fn a_cloaked_window_is_never_picked() {
        let cloaked = Cand { cloaked: true, ..cand(1, r"C:\x\olk.exe") };
        assert_eq!(pick_target(&mail_set(), None, &[cloaked.clone()]), None);
        let cloaked = Cand { calendar: true, ..cloaked };
        let shown = Cand { calendar: true, ..cand(2, r"C:\x\olk.exe") };
        assert_eq!(calendar_action(&mail_set(), &[cloaked, shown]).clone_hwnd(), Some(2));
    }

    #[test]
    fn no_window_of_the_app_means_no_target() {
        assert_eq!(pick_target(&mail_set(), Some(&rem(r"C:\x\code.exe")), &[cand(1, r"C:\x\code.exe")]), None);
        assert_eq!(pick_target(&mail_set(), None, &[]), None);
    }

    #[test]
    fn the_general_set_never_falls_back() {
        let any = anywhere("any", "Any");
        assert_eq!(pick_target(&any, None, &[cand(1, r"C:\x\olk.exe")]), None);
        let calendar = Cand { calendar: true, ..cand(1, r"C:\x\olk.exe") };
        assert_eq!(calendar_action(&any, &[calendar]), CalendarAction::Launch);
    }

    impl CalendarAction {
        fn clone_hwnd(&self) -> Option<isize> {
            match self {
                CalendarAction::Raise(r) | CalendarAction::Switch(r) => Some(r.hwnd),
                CalendarAction::Launch => None,
            }
        }
    }

    #[test]
    fn a_calendar_titled_window_is_raised() {
        let calendar = Cand { calendar: true, ..cand(2, r"C:\x\olk.exe") };
        let cands = [cand(1, r"C:\x\olk.exe"), calendar];
        match calendar_action(&mail_set(), &cands) {
            CalendarAction::Raise(got) => assert_eq!(got.hwnd, 2),
            other => panic!("expected a raise, got {other:?}"),
        }
    }

    #[test]
    fn without_a_calendar_window_the_main_window_is_switched() {
        let cands = [cand(1, r"C:\x\code.exe"), cand(2, r"C:\x\olk.exe"), cand(3, r"C:\x\olk.exe")];
        assert_eq!(calendar_action(&mail_set(), &cands).clone_hwnd(), Some(2));
        assert!(matches!(calendar_action(&mail_set(), &cands), CalendarAction::Switch(_)));
        // A Calendar window still wins over a main window above it.
        let calendar = Cand { calendar: true, ..cand(3, r"C:\x\olk.exe") };
        assert!(matches!(calendar_action(&mail_set(), &[cand(2, r"C:\x\olk.exe"), calendar]), CalendarAction::Raise(r) if r.hwnd == 3));
    }

    #[test]
    fn with_no_usable_outlook_window_the_calendar_is_launched() {
        assert_eq!(calendar_action(&mail_set(), &[cand(1, r"C:\x\code.exe")]), CalendarAction::Launch);
        assert_eq!(calendar_action(&mail_set(), &[]), CalendarAction::Launch);
        let hidden = Cand { calendar: true, visible: false, ..cand(1, r"C:\x\olk.exe") };
        assert_eq!(calendar_action(&mail_set(), &[hidden]), CalendarAction::Launch);
        let foreign = Cand { calendar: true, ..cand(1, r"C:\x\code.exe") };
        assert_eq!(calendar_action(&mail_set(), &[foreign]), CalendarAction::Launch);
    }

    #[test]
    fn showing_the_calendar_invokes_first_then_probes_then_sends_only_ctrl_2() {
        // The checkout may have Windows line ends.
        let src = include_str!("wall2_keys.rs").replace("\r\n", "\n");
        let at = src.find("pub fn show_outlook_calendar(app: &AppDef)").expect("function");
        // The body ends at the next function (the next `fn` at this nesting depth).
        let body = &src[at..at + src[at..].find("\n    fn ").expect("end")];
        // Needles are built from parts so this test does not match itself.
        assert!(!body.contains(&["send", "_input"].concat()), "no raw input here");
        assert_eq!(body.matches(&["pla", "y("].concat()).count(), 1, "one send site");
        assert_eq!(body.matches(&["parse", "_chord("].concat()).count(), 1);
        assert!(body.contains(&["parse", "_chord(OUTLOOK_CALENDAR_CHORD)"].concat()));
        let switch = body.find("CalendarAction::Switch").expect("switch arm");
        let raise = body.find("CalendarAction::Raise").expect("raise arm");
        let send = body.find(&["pla", "y("].concat()).expect("send");
        let check = body[switch..].find("check_target").expect("check") + switch;
        let invoke = body[switch..].find("invoke_calendar_button(").expect("invoke") + switch;
        let raise_call = body[switch..].find("bring_forward(").expect("raise") + switch;
        assert!(check < raise_call && raise_call < invoke, "the window is brought forward before the tree is searched");
        let probe = body[switch..].find("probe_calendar_hotkey(").expect("probe") + switch;
        let route = body[switch..].find("calendar_route(").expect("route") + switch;
        let gate = body[switch..].find("may_send_calendar_key(").expect("gate") + switch;
        let busy = body.find(&["try_begin(&", "SENDING)"].concat()).expect("send guard");
        let handled = body.rfind("calendar_handled(").expect("result");
        assert!(busy < raise && raise < switch && switch < check && check < invoke && invoke < probe && probe < route && route < gate && gate < send && send < handled);
        assert_eq!(OUTLOOK_CALENDAR_CHORD, "Ctrl+2");
        assert!(parse_chord(OUTLOOK_CALENDAR_CHORD).is_some());
    }

    #[test]
    fn calendar_route_table() {
        for probe in [None, Some(Probe::Free), Some(Probe::Owned), Some(Probe::Error)] {
            assert_eq!(calendar_route(true, probe), Route::Done);
        }
        assert_eq!(calendar_route(false, Some(Probe::Free)), Route::SendKey);
        assert_eq!(calendar_route(false, Some(Probe::Owned)), Route::RaiseOnly);
        assert_eq!(calendar_route(false, Some(Probe::Error)), Route::RaiseOnly);
        assert_eq!(calendar_route(false, None), Route::RaiseOnly, "no probe is never a free chord");
    }

    #[test]
    fn a_found_window_is_always_handled_so_no_second_window_opens() {
        let routes = [None, Some(Route::Done), Some(Route::SendKey), Some(Route::RaiseOnly)];
        for route in routes {
            for raise_ok in [false, true] {
                assert!(calendar_handled(true, route, raise_ok), "found window, route {route:?}, raise {raise_ok}");
                assert!(!calendar_handled(false, route, raise_ok), "no window means the caller may start one");
            }
        }
    }

    #[test]
    fn probe_error_codes() {
        assert_eq!(probe_from_error(1409), Probe::Owned);
        assert_eq!(probe_from_error(0x8007_0581), Probe::Owned, "HRESULT form of 1409");
        assert_eq!(probe_from_error(5), Probe::Error);
        assert_eq!(probe_from_error(0x8007_0005), Probe::Error);
        assert_eq!(probe_from_error(0x8000_0581), Probe::Error, "low bits alone are not enough");
        assert_eq!(probe_from_error(0), Probe::Error);
    }

    #[test]
    fn calendar_element_picker() {
        let n = |t, name: &str, left| UiaNode { control_type: t, type_id: 50000, name: name.to_string(), left, width: 40, height: 40, visible: true };
        assert_eq!(pick_calendar_element(&[], 0), None);
        assert_eq!(pick_calendar_element(&[n(UiaControl::Button, "Calendar view", 2), n(UiaControl::Button, "Cal", 3)], 0), None, "wrong name");
        assert_eq!(pick_calendar_element(&[n(UiaControl::Other, "Calendar", 1)], 0), None, "wrong type");
        let two = [n(UiaControl::Button, "Calendar", 100), n(UiaControl::Other, "Calendar", 0), n(UiaControl::Button, "Calendar", 20)];
        assert_eq!(pick_calendar_element(&two, 0), Some(2), "leftmost accepted element");
        let offscreen = UiaNode { visible: false, ..n(UiaControl::Button, "Calendar", 0) };
        let zero_w = UiaNode { width: 0, ..n(UiaControl::Button, "Calendar", 0) };
        let zero_h = UiaNode { height: 0, ..n(UiaControl::Button, "Calendar", 0) };
        assert_eq!(pick_calendar_element(&[offscreen.clone(), zero_w.clone(), zero_h.clone()], 0), None, "unusable elements");
        let all = [offscreen, zero_w, zero_h, n(UiaControl::Button, "Calendar", 50)];
        assert_eq!(pick_calendar_element(&all, 0), Some(3), "skips offscreen and empty ones");
        let tie = [n(UiaControl::Button, "Calendar", 20), n(UiaControl::Button, "Calendar", 20)];
        assert_eq!(pick_calendar_element(&tie, 0), Some(0), "first listed wins a tie");
    }

    #[test]
    fn calendar_picker_accepts_every_rail_type_and_ignores_case_and_padding() {
        let n = |t, name: &str, left| UiaNode { control_type: t, type_id: 0, name: name.to_string(), left, width: 40, height: 40, visible: true };
        for t in [UiaControl::Button, UiaControl::TabItem, UiaControl::ListItem, UiaControl::Hyperlink, UiaControl::MenuItem] {
            assert_eq!(pick_calendar_element(&[n(t, "Calendar", 5)], 0), Some(0), "{t:?}");
        }
        assert_eq!(pick_calendar_element(&[n(UiaControl::TabItem, "  calendar ", 5)], 0), Some(0), "trimmed, case-insensitive");
        assert_eq!(pick_calendar_element(&[n(UiaControl::ListItem, "CALENDAR", 5)], 0), Some(0));
        assert_eq!(pick_calendar_element(&[n(UiaControl::ListItem, "Calendar 3 events", 5)], 0), None, "longer names stay out");
        let mixed = [n(UiaControl::Hyperlink, "Calendar", 90), n(UiaControl::TabItem, "calendar", 100)];
        assert_eq!(pick_calendar_element(&mixed, 0), Some(1), "Button and TabItem beat the other types, even when further right");
        let same = [n(UiaControl::Hyperlink, "Calendar", 90), n(UiaControl::ListItem, "calendar", 10)];
        assert_eq!(pick_calendar_element(&same, 0), Some(1), "leftmost within the same preference");
    }

    #[test]
    fn calendar_picker_rail_guard_refuses_an_item_away_from_the_window_edge() {
        let n = |left| UiaNode { control_type: UiaControl::Button, type_id: 0, name: "Calendar".to_string(), left, width: 40, height: 40, visible: true };
        // The window starts at x = 1000: the rail is just right of it.
        assert_eq!(pick_calendar_element(&[n(1000 + RAIL_MAX_OFFSET)], 1000), Some(0), "at the limit");
        assert_eq!(pick_calendar_element(&[n(1000 + RAIL_MAX_OFFSET + 1)], 1000), None, "an in-page control");
        assert_eq!(pick_calendar_element(&[n(400)], 1000), None, "left of the window");
        assert_eq!(pick_calendar_element(&[n(1400), n(1010)], 1000), Some(1), "the rail one wins, the in-page one is never a candidate");
        assert_eq!(pick_calendar_element(&[n(1400)], i32::MIN), None, "unknown window edge activates nothing");
    }

    #[test]
    fn control_type_ids_map_to_the_accepted_kinds() {
        assert_eq!(control_from_id(50000), UiaControl::Button);
        assert_eq!(control_from_id(50019), UiaControl::TabItem);
        assert_eq!(control_from_id(50007), UiaControl::ListItem);
        assert_eq!(control_from_id(50005), UiaControl::Hyperlink);
        assert_eq!(control_from_id(50011), UiaControl::MenuItem);
        assert_eq!(control_from_id(50020), UiaControl::Other, "Text");
        assert_eq!(control_from_id(0), UiaControl::Other);
    }

    #[test]
    fn the_switch_runs_raise_search_probe_front_in_order() {
        use std::cell::RefCell;
        let log = RefCell::new(Vec::new());
        let step = |name: &'static str| log.borrow_mut().push(name);
        let r = run_switch(
            || step("raise"),
            || {
                step("search");
                SearchEnd::Missed
            },
            || {
                step("probe");
                Probe::Free
            },
            || {
                step("front?");
                false
            },
            || {
                step("raise-again");
                true
            },
        );
        assert_eq!(*log.borrow(), ["raise", "search", "probe", "front?", "raise-again"]);
        assert_eq!(r, SwitchResult { end: SearchEnd::Missed, probe: Some(Probe::Free), front: true });
    }

    #[test]
    fn the_switch_probes_only_when_the_search_missed() {
        for (end, probed) in [(SearchEnd::Invoked, false), (SearchEnd::Busy, false), (SearchEnd::Missed, true)] {
            let mut probes = 0;
            let r = run_switch(|| {}, || end, || {
                probes += 1;
                Probe::Owned
            }, || true, || panic!("already in front"));
            assert_eq!(probes == 1, probed, "{end:?}");
            assert_eq!(r.probe.is_some(), probed);
            assert!(r.front);
        }
    }

    #[test]
    fn the_activation_gate_decides_a_race_once() {
        use std::sync::atomic::AtomicU8;
        // The caller gives up first: the thread can press nothing.
        let g = AtomicU8::new(GATE_IDLE);
        assert!(!abandon_search(&g));
        assert!(!claim_activation(&g), "no press after the caller gave up");
        // The thread claims first: the give-up reports a press under way.
        let g = AtomicU8::new(GATE_IDLE);
        assert!(claim_activation(&g));
        assert!(abandon_search(&g), "counts as invoked");
        // A failed press hands the claim back, and the search goes on.
        let g = AtomicU8::new(GATE_IDLE);
        assert!(claim_activation(&g));
        release_activation(&g);
        assert!(claim_activation(&g));
        // Giving up while a press is active closes the gate for the click phase too.
        let g = AtomicU8::new(GATE_IDLE);
        assert!(claim_activation(&g));
        assert!(abandon_search(&g));
        assert_eq!(g.load(std::sync::atomic::Ordering::SeqCst), GATE_ABANDONED);
        release_activation(&g);
        assert_eq!(g.load(std::sync::atomic::Ordering::SeqCst), GATE_ABANDONED, "a late release does not reopen it");
        // A finished click phase is DONE, never ACTIVE again.
        let g = AtomicU8::new(GATE_IDLE);
        assert!(claim_activation(&g));
        finish_activation(&g);
        assert_eq!(g.load(std::sync::atomic::Ordering::SeqCst), GATE_DONE);
        assert!(!claim_activation(&g));
        // A release never reopens an abandoned gate.
        let g = AtomicU8::new(GATE_IDLE);
        assert!(!abandon_search(&g));
        release_activation(&g);
        assert!(!claim_activation(&g));
    }

    #[test]
    fn the_calendar_key_is_sent_only_when_guard_check_and_front_all_hold() {
        for guard in [false, true] {
            for checked in [false, true] {
                for front in [false, true] {
                    assert_eq!(may_send_calendar_key(guard, checked, front), guard && checked && front);
                }
            }
        }
    }

    #[test]
    fn a_new_window_is_one_not_open_before_the_launch() {
        let cal = |h| Cand { calendar: true, ..cand(h, r"C:\x\olk.exe") };
        let cands = [cal(5), cal(7)];
        assert_eq!(new_window(&mail_set(), &[7], &cands), Some(5));
        assert_eq!(new_window(&mail_set(), &[5, 7], &cands), None);
        // A new window not titled Calendar (a second main Mail window) is not the one.
        assert_eq!(new_window(&mail_set(), &[7], &[cand(5, r"C:\x\olk.exe")]), None);
        // A window that existed before (even cloaked then) is never new once it is usable.
        assert_eq!(new_window(&mail_set(), &[5], &[cal(5)]), None);
        // The foreground moved to a window that existed before the launch: reused.
        assert!(launch_reused_window(7, 1, &[5, 7]));
        // A window that is not from before the launch: keep waiting.
        assert!(!launch_reused_window(9, 1, &[5, 7]));
        assert!(!launch_reused_window(0, 1, &[0]));
        // An old Outlook window already in front when the wait began proves nothing.
        assert!(!launch_reused_window(7, 7, &[5, 7]));
        let compose = Cand { main: false, ..cand(9, r"C:\x\olk.exe") };
        assert_eq!(new_window(&mail_set(), &[], &[compose]), None);
        assert_eq!(siblings(&mail_set(), 5, &cands), vec![7]);
    }

    fn r(left: i32, top: i32, right: i32, bottom: i32) -> Rect {
        Rect { left, top, right, bottom }
    }

    #[test]
    fn placement_follows_a_sibling_else_the_left_third_of_the_largest_screen() {
        let work = [r(0, 0, 1920, 1040), r(1920, 0, 6080, 1400)];
        assert_eq!(placement_target(Some(r(10, 20, 700, 900)), &work), Some(r(10, 20, 700, 900)));
        assert_eq!(placement_target(None, &work), Some(r(1920, 0, 1920 + 4160 / 3, 1400)));
        assert_eq!(placement_target(Some(r(5, 5, 5, 5)), &work), Some(r(1920, 0, 1920 + 4160 / 3, 1400)));
        assert_eq!(placement_target(None, &[]), None);
        assert_eq!(left_third(r(100, 50, 400, 350)), r(100, 50, 200, 350));
    }

    #[test]
    fn the_open_event_set_is_new_outlook_only() {
        let set = new_outlook_set();
        assert!(set.accepts(r"C:\x\olk.exe") && !set.accepts(r"C:\x\outlook.exe") && !set.is_general());
    }

    // Section: the real-click fallback

    #[test]
    fn a_title_showing_calendar_never_gets_a_click() {
        let item = Some((10, 100, 60, 150));
        let window = Some((0, 0, 1200, 800));
        assert_eq!(click_plan(true, true, item, window), ClickPlan::Verified);
        // Not even a bad rectangle or a late deadline changes that.
        assert_eq!(click_plan(true, false, None, None), ClickPlan::Verified);
    }

    #[test]
    fn a_click_is_planned_only_for_a_live_item_whose_click_point_is_in_the_rail() {
        let window = Some((100, 50, 1300, 850));
        // Centre of 110..160 x 200..250.
        assert_eq!(click_plan(false, true, Some((110, 200, 160, 250)), window), ClickPlan::At(135, 225));
        assert_eq!(click_plan(false, false, Some((110, 200, 160, 250)), window), ClickPlan::Skip("late"));
        assert_eq!(click_plan(false, true, None, window), ClickPlan::Skip("no-rect"));
        assert_eq!(click_plan(false, true, Some((110, 200, 110, 250)), window), ClickPlan::Skip("no-rect"));
        assert_eq!(click_plan(false, true, Some((110, 200, 160, 250)), None), ClickPlan::Skip("no-window"));
        // Centre outside the window (item on another screen).
        assert_eq!(click_plan(false, true, Some((1400, 200, 1450, 250)), window), ClickPlan::Skip("outside-window"));
        assert_eq!(click_plan(false, true, Some((10, 200, 60, 250)), window), ClickPlan::Skip("outside-window"));
        // The click point, not the left edge, must be within 120 px of the window's left edge.
        assert_eq!(click_plan(false, true, Some((195, 200, 245, 250)), window), ClickPlan::At(220, 225));
        assert_eq!(click_plan(false, true, Some((196, 200, 246, 250)), window), ClickPlan::Skip("outside-rail"));
        assert_eq!(click_plan(false, true, Some((500, 200, 550, 250)), window), ClickPlan::Skip("outside-rail"));
        // A wide item that starts in the rail but whose centre is past it is not clicked.
        assert_eq!(click_plan(false, true, Some((110, 200, 700, 250)), window), ClickPlan::Skip("outside-rail"));
    }

    #[test]
    fn the_live_checks_name_what_failed() {
        assert_eq!(click_ready(true, true), None);
        assert_eq!(click_ready(false, true), Some("not-foreground"));
        assert_eq!(click_ready(true, false), Some("other-window"));
        assert_eq!(click_ready(false, false), Some("not-foreground"));
    }

    #[test]
    fn a_key_is_down_when_the_high_bit_is_set() {
        assert!(key_is_down(i16::MIN) && key_is_down(-1) && !key_is_down(0) && !key_is_down(1));
    }

    #[test]
    fn the_pointer_is_normalised_over_the_virtual_screen() {
        // One 1920x1080 screen at the origin.
        assert_eq!(virtual_desk_coords(0, 0, 0, 0, 1920, 1080), Some((0, 0)));
        assert_eq!(virtual_desk_coords(1919, 1079, 0, 0, 1920, 1080), Some((65535, 65535)));
        // A second screen to the left makes the origin negative.
        assert_eq!(virtual_desk_coords(-1920, 0, -1920, 0, 3840, 1080), Some((0, 0)));
        assert_eq!(virtual_desk_coords(0, 0, -1920, 0, 3840, 1080), Some((32776, 0)));
        // Outside is clamped; a degenerate screen gives nothing.
        assert_eq!(virtual_desk_coords(-5000, 5000, 0, 0, 1920, 1080), Some((0, 65535)));
        assert_eq!(virtual_desk_coords(0, 0, 0, 0, 1, 1080), None);
    }

    #[test]
    fn every_skip_word_survives_the_log_filter() {
        // The log keeps only lowercase letters and hyphens.
        assert!(SKIP_WORDS.len() >= 18);
        for w in SKIP_WORDS {
            assert!(!w.is_empty() && w.chars().all(|c| c.is_ascii_lowercase() || c == '-'), "{w}");
        }
        let mut sorted = SKIP_WORDS.to_vec();
        sorted.sort_unstable();
        sorted.dedup();
        assert_eq!(sorted.len(), SKIP_WORDS.len(), "no repeats");
    }

    /// A scripted world for the click. `step` counts blocking reads; `trip_*` flip a condition
    /// when that many have happened, to model a change during a delay.
    struct Fake {
        gate: bool,
        in_time: bool,
        buttons: Vec<bool>,
        mods: Vec<bool>,
        dpi: bool,
        item: Option<ScreenRect>,
        window: Option<ScreenRect>,
        front: bool,
        root: bool,
        cursor: Vec<Option<(i32, i32)>>,
        inserted: usize,
        restore_ok: bool,
        // what happened
        reads: usize,
        deadline_after_reads: Option<usize>,
        gate_off_after_reads: Option<usize>,
        sent: Vec<(i32, i32)>,
        lifted: usize,
        restored: Vec<(i32, i32)>,
        calls: usize,
    }

    impl Fake {
        fn ok() -> Fake {
            Fake {
                gate: true,
                in_time: true,
                buttons: vec![false],
                mods: vec![false],
                dpi: true,
                item: Some((110, 200, 160, 250)),
                window: Some((100, 50, 1300, 850)),
                front: true,
                root: true,
                cursor: vec![Some((900, 500)), Some((135, 225))],
                inserted: 3,
                restore_ok: true,
                reads: 0,
                deadline_after_reads: None,
                gate_off_after_reads: None,
                sent: vec![],
                lifted: 0,
                restored: vec![],
                calls: 0,
            }
        }
        fn read(&mut self) {
            self.reads += 1;
        }
    }

    // Interior mutability is avoided by `&mut self` helpers; the trait's `&self` reads use Cells.
    struct World {
        f: std::cell::RefCell<Fake>,
    }

    impl ClickEnv for World {
        fn gate_active(&self) -> bool {
            let f = self.f.borrow();
            f.gate && f.gate_off_after_reads.map_or(true, |n| f.reads < n)
        }
        fn before_deadline(&self) -> bool {
            let f = self.f.borrow();
            f.in_time && f.deadline_after_reads.map_or(true, |n| f.reads < n)
        }
        fn buttons_held(&self) -> bool {
            let mut f = self.f.borrow_mut();
            f.calls += 1;
            let i = f.calls.min(f.buttons.len()) - 1;
            f.buttons[i]
        }
        fn modifiers_held(&self) -> bool {
            let f = self.f.borrow();
            *f.mods.get(f.calls.saturating_sub(1)).or(f.mods.last()).unwrap()
        }
        fn dpi_aware(&self) -> bool {
            self.f.borrow().dpi
        }
        fn item_rect(&self) -> Option<ScreenRect> {
            let mut f = self.f.borrow_mut();
            f.read();
            f.item
        }
        fn window_rect(&self) -> Option<ScreenRect> {
            let mut f = self.f.borrow_mut();
            f.read();
            f.window
        }
        fn virtual_screen(&self) -> (i32, i32, i32, i32) {
            (0, 0, 1920, 1080)
        }
        fn foreground(&self) -> bool {
            self.f.borrow().front
        }
        fn root_is_outlook(&self, _x: i32, _y: i32) -> bool {
            self.f.borrow().root
        }
        fn cursor(&self) -> Option<(i32, i32)> {
            let mut f = self.f.borrow_mut();
            if f.cursor.is_empty() {
                None
            } else if f.cursor.len() > 1 {
                f.cursor.remove(0)
            } else {
                f.cursor[0]
            }
        }
        fn send_click(&mut self, ax: i32, ay: i32) -> usize {
            let mut f = self.f.borrow_mut();
            f.sent.push((ax, ay));
            f.inserted
        }
        fn send_left_up(&mut self) -> bool {
            self.f.borrow_mut().lifted += 1;
            true
        }
        fn set_cursor(&mut self, x: i32, y: i32) -> bool {
            let mut f = self.f.borrow_mut();
            f.restored.push((x, y));
            f.restore_ok
        }
    }

    fn run(f: Fake) -> (ClickEnd, Fake) {
        let mut w = World { f: std::cell::RefCell::new(f) };
        let end = click_sequence(&mut w, false);
        (end, w.f.into_inner())
    }

    #[test]
    fn a_clean_click_is_one_batch_at_the_absolute_point_and_the_pointer_goes_back() {
        let (end, f) = run(Fake::ok());
        assert_eq!(end, ClickEnd::Clicked("none"));
        assert_eq!(f.sent.len(), 1, "one batch");
        assert_eq!(f.sent[0], virtual_desk_coords(135, 225, 0, 0, 1920, 1080).unwrap());
        assert_eq!(f.restored, vec![(900, 500)]);
        assert_eq!(f.lifted, 0);
    }

    #[test]
    fn a_title_already_showing_calendar_sends_nothing() {
        let mut w = World { f: std::cell::RefCell::new(Fake::ok()) };
        assert_eq!(click_sequence(&mut w, true), ClickEnd::Verified);
        assert!(w.f.borrow().sent.is_empty());
    }

    #[test]
    fn a_moved_pointer_changes_nothing_because_the_batch_carries_the_point() {
        // The pointer is nowhere near the target when the batch goes: still one absolute batch.
        let mut f = Fake::ok();
        f.cursor = vec![Some((1800, 1000)), Some((135, 225))];
        let (end, f) = run(f);
        assert_eq!(end, ClickEnd::Clicked("none"));
        assert_eq!(f.sent[0], virtual_desk_coords(135, 225, 0, 0, 1920, 1080).unwrap());
    }

    #[test]
    fn a_held_button_or_modifier_refuses_before_any_input() {
        let mut f = Fake::ok();
        f.buttons = vec![true];
        let (end, f) = run(f);
        assert_eq!(end, ClickEnd::Skip("button-held"));
        assert!(f.sent.is_empty());
        let mut f = Fake::ok();
        f.mods = vec![true];
        let (end, f) = run(f);
        assert_eq!(end, ClickEnd::Skip("modifier-held"));
        assert!(f.sent.is_empty());
    }

    #[test]
    fn a_button_pressed_during_the_reads_is_caught_by_the_last_look() {
        // First look clean, second (right before the batch) held.
        let mut f = Fake::ok();
        f.buttons = vec![false, true];
        let (end, f) = run(f);
        assert_eq!(end, ClickEnd::Skip("button-held"));
        assert!(f.sent.is_empty());
    }

    #[test]
    fn a_rect_read_that_runs_past_the_deadline_or_the_gate_closing_sends_nothing() {
        let mut f = Fake::ok();
        f.deadline_after_reads = Some(1);
        let (end, f2) = run(f);
        assert_eq!(end, ClickEnd::Skip("late"));
        assert!(f2.sent.is_empty());
        let mut f = Fake::ok();
        f.deadline_after_reads = Some(2);
        let (end, f2) = run(f);
        assert_eq!(end, ClickEnd::Skip("late"), "after the window read too");
        assert!(f2.sent.is_empty());
        let mut f = Fake::ok();
        f.gate_off_after_reads = Some(1);
        let (end, f2) = run(f);
        assert_eq!(end, ClickEnd::Skip("abandoned"));
        assert!(f2.sent.is_empty());
    }

    #[test]
    fn an_abandoned_gate_or_a_past_deadline_never_starts() {
        let mut f = Fake::ok();
        f.gate = false;
        assert_eq!(run(f).0, ClickEnd::Skip("abandoned"));
        let mut f = Fake::ok();
        f.in_time = false;
        assert_eq!(run(f).0, ClickEnd::Skip("late"));
    }

    #[test]
    fn a_partial_insertion_lets_the_button_up_and_a_nothing_inserted_is_a_plain_failure() {
        let mut f = Fake::ok();
        f.inserted = 2;
        let (end, f) = run(f);
        assert_eq!(end, ClickEnd::Skip("partial-send"));
        assert_eq!(f.lifted, 1, "a release is sent");
        assert_eq!(f.restored, vec![(900, 500)], "after the release the pointer goes back");
        let mut f = Fake::ok();
        f.inserted = 0;
        let (end, f) = run(f);
        assert_eq!(end, ClickEnd::Skip("send-failed"));
        assert_eq!(f.lifted, 0);
        assert!(f.restored.is_empty(), "nothing went in, nothing to restore");
    }

    #[test]
    fn a_failed_restore_is_logged_and_a_user_moved_pointer_is_left_alone() {
        let mut f = Fake::ok();
        f.restore_ok = false;
        assert_eq!(run(f).0, ClickEnd::Clicked("restore-failed"));
        // The user moved the pointer after the click: it is not yanked back.
        let mut f = Fake::ok();
        f.cursor = vec![Some((900, 500)), Some((1500, 700))];
        let (end, f) = run(f);
        assert_eq!(end, ClickEnd::Clicked("none"));
        assert!(f.restored.is_empty());
    }

    #[test]
    fn the_click_point_must_be_in_the_rail_and_other_live_checks_still_apply() {
        let mut f = Fake::ok();
        f.item = Some((110, 200, 700, 250));
        let (end, f) = run(f);
        assert_eq!(end, ClickEnd::Skip("outside-rail"));
        assert!(f.sent.is_empty());
        let mut f = Fake::ok();
        f.dpi = false;
        assert_eq!(run(f).0, ClickEnd::Skip("dpi-unaware"));
        let mut f = Fake::ok();
        f.front = false;
        assert_eq!(run(f).0, ClickEnd::Skip("not-foreground"));
        let mut f = Fake::ok();
        f.root = false;
        assert_eq!(run(f).0, ClickEnd::Skip("other-window"));
        let mut f = Fake::ok();
        f.cursor = vec![];
        assert_eq!(run(f).0, ClickEnd::Skip("no-cursor"));
    }

    #[test]
    fn a_mouse_click_is_built_and_sent_in_one_function_only() {
        let src = include_str!("wall2_keys.rs").replace("\r\n", "\n");
        let live = &src[..src.find("#[cfg(test)]\nmod tests").expect("tests module")];
        let at = live.find("unsafe fn inject_mouse(").expect("mouse function");
        let body = &live[at..at + live[at..].find("\n    }\n").expect("end")];
        // The only other mention is the import list.
        let import_at = live.find("use windows::Win32::UI::Input::KeyboardAndMouse::{").expect("import");
        let import_end = import_at + live[import_at..].find("};").expect("import end");
        let outside = format!("{}{}", &live[..import_at], &live[import_end..at]) + &live[at + body.len()..];
        for token in ["INPUT_MOUSE", "MOUSEINPUT {", "MOUSEEVENTF_LEFTDOWN", "MOUSEEVENTF_LEFTUP", "MOUSEEVENTF_MOVE"] {
            assert!(body.contains(token), "{token} in the one function");
            assert_eq!(outside.matches(token).count(), 0, "{token} outside the one function");
        }
        // One SendInput there; the other belongs to key delivery.
        assert_eq!(body.matches("SendInput(").count(), 1);
        assert_eq!(live.matches("SendInput(").count(), 2);
        assert_eq!(live.matches("inject_mouse(").count(), 3, "its definition and two callers in the click env");
        // The decision, not the env, orders the checks: the env's send is called only from `click_sequence`.
        assert_eq!(live.matches("click_sequence(&mut env").count(), 1);
    }

    // Section: check keys

    #[test]
    fn rust_accepts_any_runnable_library_id_so_the_check_gate_lives_in_the_page() {
        let check: Vec<&str> = wall2_keylib::LIBRARY.iter().filter(|e| e.kind == wall2_keylib::LibKind::Check).map(|e| e.id).collect();
        assert!(check.contains(&"rec-toggle") && check.contains(&"ff-private"));
        for id in check {
            let runnable = wall2_keylib::action_of(wall2_keylib::find(id).unwrap()).is_some();
            assert_eq!(resolve_library(id).is_ok(), runnable, "{id}");
        }
        // Still held to its group's programs.
        let (set, _) = resolve_library("ff-private").unwrap();
        assert!(set.accepts(r"C:\Apps\firefox.exe") && !set.accepts(r"C:\Apps\chrome.exe"));
    }
}
