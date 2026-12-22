//! The Meet deck's invite keys: Copy join info, Open chat and Open in Teams.
//!
//! The page passes one meeting key and an action word. The join link, the dial-in number and the
//! conference ID stay in Rust: the copy happens here (like the person card's Copy email) and the
//! chat address is built here from the Teams thread id inside the join link. Nothing is logged
//! and no link, number or id is returned or put in an error. Error words are fixed: `gone` (no
//! such key), `unavailable` (no Teams chat for this meeting), `failed`.

use serde_json::Value;
use tauri_plugin_opener::OpenerExt;

const GONE: &str = "gone";
const UNAVAILABLE: &str = "unavailable";
const FAILED: &str = "failed";

/// The dial-in details an invite may carry: a number, a conference ID, or both. Kept in Rust only, never logged.
#[derive(Clone, PartialEq)]
pub struct Dial {
    pub number: Option<String>,
    pub conference_id: Option<String>,
}

impl std::fmt::Debug for Dial {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Dial(<redacted>)")
    }
}

fn clean_number(raw: &str) -> Option<String> {
    let t = raw.trim();
    let ok = !t.is_empty() && t.len() <= 32 && t.chars().all(|c| c.is_ascii_digit() || matches!(c, '+' | '-' | '(' | ')' | ' ' | '.')) && t.chars().any(|c| c.is_ascii_digit());
    ok.then(|| t.to_string())
}

fn clean_conference_id(raw: &str) -> Option<String> {
    let t = raw.trim();
    let ok = !t.is_empty() && t.len() <= 24 && t.chars().all(|c| c.is_ascii_digit() || matches!(c, ' ' | '#'));
    ok.then(|| t.to_string())
}

/// The first of Graph's `onlineMeetingInfo` numbers that passes the character check: `tollNumber`, else the first valid
/// `phones[].number`, else the first valid `tollFreeNumbers[]` entry.
fn dial_number(meeting: &Value) -> Option<String> {
    let text = |v: &Value| v.as_str().and_then(clean_number);
    meeting
        .get("tollNumber")
        .and_then(text)
        .or_else(|| meeting.get("phones").and_then(Value::as_array).and_then(|rows| rows.iter().find_map(|p| p.get("number").and_then(text))))
        .or_else(|| meeting.get("tollFreeNumbers").and_then(Value::as_array).and_then(|rows| rows.iter().find_map(text)))
}

/// The dial-in number and conference ID of an event's `onlineMeeting` object, each only when it passes a strict character
/// check. Either may stand alone (a conference ID with no number is still worth copying). None when the invite carries neither.
pub fn dial_in(event: &Value) -> Option<Dial> {
    let meeting = event.get("onlineMeeting")?;
    let number = dial_number(meeting);
    let conference_id = match meeting.get("conferenceId") {
        Some(Value::String(s)) => clean_conference_id(s),
        Some(Value::Number(n)) => clean_conference_id(&n.to_string()),
        _ => None,
    };
    (number.is_some() || conference_id.is_some()).then_some(Dial { number, conference_id })
}

/// The Teams meeting chat's thread id (`19:meeting_...@thread.v2`) from a join link, which holds
/// it percent-encoded as the segment after `/l/meetup-join/`. None for a link with no such
/// segment (the `/meet/` form) or a segment that is not a meeting thread id.
pub fn thread_id(join_url: &str) -> Option<String> {
    let url = tauri::Url::parse(join_url).ok()?;
    let mut segments = url.path_segments()?;
    if segments.next()? != "l" || segments.next()? != "meetup-join" {
        return None;
    }
    let decoded = urlencoding::decode(segments.next()?).ok()?.into_owned();
    let body = decoded.strip_prefix("19:meeting_")?.strip_suffix("@thread.v2")?;
    let ok = !body.is_empty() && body.len() <= 96 && body.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'));
    ok.then_some(decoded)
}

/// The two addresses of a meeting chat, from the documented chat deep link
/// `https://teams.microsoft.com/l/chat/<chatId>/conversations`: the `msteams://` form, which opens
/// the Teams desktop app directly, and the `https://` form, which is the fallback.
pub fn chat_links(thread: &str) -> (String, String) {
    let tail = format!("teams.microsoft.com/l/chat/{thread}/conversations");
    (format!("msteams://{tail}"), format!("https://{tail}"))
}

/// The two addresses of Teams' own new meeting form, from the documented deep link with nothing filled in:
/// the `msteams://` form for the desktop app, then the `https://` form as the fallback.
const NEW_MEETING: [&str; 2] = ["msteams://teams.microsoft.com/l/meeting/new", "https://teams.microsoft.com/l/meeting/new"];

/// What Copy join info puts on the clipboard: the join link, then the dial-in number and
/// conference ID when the invite carries them, as plain text.
pub fn join_info_text(join_url: &str, dial: Option<&Dial>) -> String {
    let mut text = format!("Join: {join_url}");
    if let Some(d) = dial {
        if let Some(n) = &d.number {
            text.push_str(&format!("\nDial-in: {n}"));
        }
        if let Some(c) = &d.conference_id {
            text.push_str(&format!("\nConference ID: {c}"));
        }
    }
    text
}

/// What Open in Teams does for a meeting with no chat link: `raised` is whether the Teams window came forward; when it did
/// not (Teams is not running), `start` launches Teams and the answer is whether that worked.
fn teams_without_chat(raised: bool, start: impl FnOnce() -> bool) -> Result<(), String> {
    if raised || start() {
        Ok(())
    } else {
        Err(FAILED.to_string())
    }
}

/// What a key does, from the action word the page sends.
#[derive(Debug, PartialEq)]
enum Action {
    Copy,
    Chat,
    Teams,
}

fn action_of(word: &str) -> Option<Action> {
    match word {
        "copy" => Some(Action::Copy),
        "chat" => Some(Action::Chat),
        "teams" => Some(Action::Teams),
        _ => None,
    }
}

/// True for exactly the shape of a next-meetings key: the generation (1 to 19 digits), `-`, the index (1 to 3 digits).
fn valid_meeting_key(key: &str) -> bool {
    let Some((generation, index)) = key.split_once('-') else { return false };
    let digits = |s: &str, max: usize| !s.is_empty() && s.len() <= max && s.bytes().all(|b| b.is_ascii_digit());
    digits(generation, 19) && digits(index, 3)
}

/// Keep (`Some(key)`) or let go (`None`) the invite of the call in progress, so Chat panel still works after the meeting leaves the
/// calendar window. The page calls it when a call starts on a meeting and when the call ends.
#[tauri::command]
pub fn wall2_meet_hold_invite(window: tauri::WebviewWindow, key: Option<String>) -> Result<(), String> {
    super::require_wall2(window.label())?;
    if key.as_deref().is_some_and(|k| !valid_meeting_key(k)) {
        return Err(GONE.to_string());
    }
    super::service::hold_invite(super::links(), key.as_deref());
    Ok(())
}

/// Open Teams on a new, empty meeting. It takes no words from the page: both addresses are fixed.
#[tauri::command]
pub async fn wall2_meet_new_meeting(window: tauri::WebviewWindow) -> Result<(), String> {
    super::require_wall2(window.label())?;
    let opener = window.opener();
    if NEW_MEETING.iter().any(|url| opener.open_url(*url, None::<&str>).is_ok()) {
        Ok(())
    } else {
        Err(FAILED.to_string())
    }
}

/// Copy join info, Open chat or Open in Teams for the meeting behind `key` (a next-meetings or next-day key).
/// `action` is `copy`, `chat` or `teams`. Open in Teams opens the meeting's chat in the Teams app
/// (Microsoft documents no deep link to a meeting's details); with no chat to open it brings the Teams
/// window forward.
#[tauri::command]
pub async fn wall2_meet_invite_action(window: tauri::WebviewWindow, key: String, action: String) -> Result<(), String> {
    super::require_wall2(window.label())?;
    let action = action_of(&action).ok_or_else(|| FAILED.to_string())?;
    // A meeting picked from the next day card carries that read's own key.
    if !valid_meeting_key(&key) && !super::valid_ahead_key(&key) {
        return Err(GONE.to_string());
    }
    let (url, dial) = super::service::lookup_invite(super::links(), &key).ok_or_else(|| GONE.to_string())?;
    if !super::graph::join_allowed(&url) {
        return Err(GONE.to_string());
    }
    match action {
        Action::Copy => {
            let text = join_info_text(&url, dial.as_ref());
            #[cfg(windows)]
            let owner = window.hwnd().map(|h| h.0 as isize).map_err(|_| FAILED.to_string())?;
            #[cfg(not(windows))]
            let owner = 0isize;
            let done = tauri::async_runtime::spawn_blocking(move || super::people::write_clipboard(&text, owner)).await.map_err(|_| FAILED.to_string())?;
            if done {
                Ok(())
            } else {
                Err(FAILED.to_string())
            }
        }
        Action::Chat | Action::Teams => {
            let Some(thread) = thread_id(&url) else {
                if action == Action::Teams {
                    let raised = crate::wall2_keys::front_call_window("teams").await.is_ok();
                    return teams_without_chat(raised, || window.opener().open_url("msteams:", None::<&str>).is_ok());
                }
                return Err(UNAVAILABLE.to_string());
            };
            let (app, web) = chat_links(&thread);
            let opener = window.opener();
            if opener.open_url(app, None::<&str>).is_ok() || opener.open_url(web, None::<&str>).is_ok() {
                Ok(())
            } else {
                Err(FAILED.to_string())
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const JOIN: &str = "https://teams.microsoft.com/l/meetup-join/19%3ameeting_ZDk2Yz-A1b2C3%40thread.v2/0?context=%7b%22Tid%22%3a%22t%22%7d";

    #[test]
    fn thread_id_is_decoded_from_the_join_link() {
        assert_eq!(thread_id(JOIN).as_deref(), Some("19:meeting_ZDk2Yz-A1b2C3@thread.v2"));
        let upper = "https://teams.microsoft.com/l/meetup-join/19%3AMeeting_x%40thread.v2/0";
        assert_eq!(thread_id(upper), None, "only the documented lowercase meeting prefix");
        assert_eq!(thread_id("https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc%40thread.v2/0").as_deref(), Some("19:meeting_abc@thread.v2"));
    }

    #[test]
    fn thread_id_refuses_other_shapes() {
        assert_eq!(thread_id("https://teams.microsoft.com/meet/123456789?p=abc"), None);
        assert_eq!(thread_id("https://teams.microsoft.com/l/meetup-join/"), None);
        assert_eq!(thread_id("https://teams.microsoft.com/l/meetup-join/19%3achat_abc%40thread.v2/0"), None);
        assert_eq!(thread_id("https://teams.microsoft.com/l/meetup-join/19%3ameeting_a%2Fb%40thread.v2/0"), None);
        assert_eq!(thread_id("https://teams.microsoft.com/l/meetup-join/19%3ameeting_%40thread.v2/0"), None);
        assert_eq!(thread_id("not a url"), None);
    }

    #[test]
    fn chat_links_follow_the_documented_deep_link() {
        let (app, web) = chat_links("19:meeting_abc@thread.v2");
        assert_eq!(web, "https://teams.microsoft.com/l/chat/19:meeting_abc@thread.v2/conversations");
        assert_eq!(app, "msteams://teams.microsoft.com/l/chat/19:meeting_abc@thread.v2/conversations");
    }

    #[test]
    fn new_meeting_tries_the_app_then_the_web_and_fills_nothing_in() {
        assert!(NEW_MEETING[0].starts_with("msteams://"));
        assert!(NEW_MEETING[1].starts_with("https://"));
        for url in NEW_MEETING {
            assert_eq!(url.split_once("://").map(|x| x.1), Some("teams.microsoft.com/l/meeting/new"));
        }
    }

    #[test]
    fn dial_in_needs_a_clean_number_and_id() {
        let ev = json!({ "onlineMeeting": { "joinUrl": JOIN, "tollNumber": "+1 555-010-0199", "conferenceId": "123 456 789#" } });
        assert_eq!(dial_in(&ev), Some(Dial { number: Some("+1 555-010-0199".into()), conference_id: Some("123 456 789#".into()) }));
        let numeric = json!({ "onlineMeeting": { "tollNumber": "+15550100199", "conferenceId": 123456789 } });
        assert_eq!(dial_in(&numeric).and_then(|d| d.conference_id), Some("123456789".into()));
        for bad in [
            json!({ "onlineMeeting": { "joinUrl": JOIN } }),
            json!({ "onlineMeeting": { "tollNumber": "call me", "conferenceId": "" } }),
            json!({ "onlineMeeting": { "tollNumber": "call me", "conferenceId": "12\n3" } }),
            json!({ "onlineMeeting": { "phones": [{ "number": "x" }], "tollFreeNumbers": ["none"] } }),
            json!({}),
        ] {
            assert_eq!(dial_in(&bad), None, "{bad}");
        }
    }

    // Shaped like Graph's documented onlineMeetingInfo: conferenceId, joinUrl, phones[{ number, type }], quickDial, tollFreeNumbers, tollNumber.
    #[test]
    fn dial_in_falls_back_to_phones_then_toll_free_and_keeps_a_lone_conference_id() {
        let phones = json!({ "onlineMeeting": { "joinUrl": JOIN, "conferenceId": "987654321", "quickDial": "987654321,,,", "phones": [{ "number": "call us", "type": "mobile" }, { "number": "+44 20 7946 0000", "type": "business" }], "tollFreeNumbers": ["+1 800 555 0100"] } });
        assert_eq!(dial_in(&phones), Some(Dial { number: Some("+44 20 7946 0000".into()), conference_id: Some("987654321".into()) }));
        let toll_free = json!({ "onlineMeeting": { "conferenceId": "987654321", "phones": [], "tollFreeNumbers": ["bad!", "+1 800 555 0100"] } });
        assert_eq!(dial_in(&toll_free).and_then(|d| d.number), Some("+1 800 555 0100".into()));
        let toll_wins = json!({ "onlineMeeting": { "tollNumber": "+1 555 010 0199", "phones": [{ "number": "+44 20 7946 0000" }], "tollFreeNumbers": ["+1 800 555 0100"] } });
        assert_eq!(dial_in(&toll_wins), Some(Dial { number: Some("+1 555 010 0199".into()), conference_id: None }));
        let id_only = json!({ "onlineMeeting": { "joinUrl": JOIN, "conferenceId": "987 654 321#", "tollNumber": null, "phones": null } });
        assert_eq!(dial_in(&id_only), Some(Dial { number: None, conference_id: Some("987 654 321#".into()) }));
        let long = "9".repeat(33);
        assert_eq!(dial_in(&json!({ "onlineMeeting": { "tollNumber": long, "phones": [{ "number": "+1 555 010 0199" }] } })).and_then(|d| d.number), Some("+1 555 010 0199".into()), "over the limit falls through");
    }

    #[test]
    fn teams_without_a_chat_link_starts_teams_only_when_it_could_not_be_raised() {
        let mut started = 0;
        assert_eq!(teams_without_chat(true, || { started += 1; true }), Ok(()));
        assert_eq!(started, 0, "raised: nothing is started");
        assert_eq!(teams_without_chat(false, || { started += 1; true }), Ok(()));
        assert_eq!(started, 1);
        assert_eq!(teams_without_chat(false, || false), Err("failed".to_string()));
    }

    #[test]
    fn join_info_is_plain_text_with_or_without_dial_in() {
        let dial = Dial { number: Some("+1 555-010-0199".into()), conference_id: Some("123 456 789#".into()) };
        assert_eq!(join_info_text("https://teams.microsoft.com/l/meetup-join/x", None), "Join: https://teams.microsoft.com/l/meetup-join/x");
        assert_eq!(
            join_info_text("https://teams.microsoft.com/l/meetup-join/x", Some(&dial)),
            "Join: https://teams.microsoft.com/l/meetup-join/x\nDial-in: +1 555-010-0199\nConference ID: 123 456 789#"
        );
        let id_only = Dial { number: None, conference_id: Some("123 456 789#".into()) };
        assert_eq!(join_info_text("https://teams.microsoft.com/l/meetup-join/x", Some(&id_only)), "Join: https://teams.microsoft.com/l/meetup-join/x\nConference ID: 123 456 789#");
        assert_eq!(format!("{dial:?}"), "Dial(<redacted>)");
    }

    #[test]
    fn actions_and_keys_are_checked() {
        assert_eq!(action_of("copy"), Some(Action::Copy));
        assert_eq!(action_of("chat"), Some(Action::Chat));
        assert_eq!(action_of("teams"), Some(Action::Teams));
        assert_eq!(action_of("send"), None);
        assert!(valid_meeting_key("12-0"));
        assert!(!valid_meeting_key("d12-0"));
        assert!(!valid_meeting_key("12-"));
        assert!(!valid_meeting_key("p1-2x"));
    }

    #[test]
    fn the_command_checks_the_window_and_never_returns_the_link() {
        let src = include_str!("invite.rs").replace("\r\n", "\n");
        let start = src.find("pub async fn wall2_meet_invite_action(").expect("command");
        let body = &src[start..start + src[start..].find("\n}\n").expect("end")];
        assert!(body.contains("super::require_wall2(window.label())?;"));
        assert!(body.lines().next().unwrap().ends_with("-> Result<(), String> {"));
        // No log macro call anywhere in the file's code (the test module's own text is cut off first).
        let code = &src[..src.find("#[cfg(test)]").expect("tests")];
        for mac in ["println!", "eprintln!", "print!", "eprint!", "dbg!", "log::", "tracing::", "trace!", "debug!", "info!", "warn!", "error!", "meetlog"] {
            assert!(!code.contains(mac), "{mac}");
        }
    }
}
