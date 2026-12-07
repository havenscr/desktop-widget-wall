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

/// The dial-in details an invite may carry. Kept in Rust only, never logged.
#[derive(Clone, PartialEq)]
pub struct Dial {
    pub number: String,
    pub conference_id: String,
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

/// The dial-in number and conference ID of an event's `onlineMeeting` object (`tollNumber`,
/// `conferenceId`), only when both pass a strict character check. None when the invite carries
/// neither or only one of them.
pub fn dial_in(event: &Value) -> Option<Dial> {
    let meeting = event.get("onlineMeeting")?;
    let number = clean_number(meeting.get("tollNumber")?.as_str()?)?;
    let id = match meeting.get("conferenceId")? {
        Value::String(s) => s.clone(),
        Value::Number(n) => n.to_string(),
        _ => return None,
    };
    Some(Dial { number, conference_id: clean_conference_id(&id)? })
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

/// What Copy join info puts on the clipboard: the join link, then the dial-in number and
/// conference ID when the invite carries them, as plain text.
pub fn join_info_text(join_url: &str, dial: Option<&Dial>) -> String {
    match dial {
        Some(d) => format!("Join: {join_url}\nDial-in: {}\nConference ID: {}", d.number, d.conference_id),
        None => format!("Join: {join_url}"),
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

/// Copy join info, Open chat or Open in Teams for the meeting behind `key` (a next-meetings key).
/// `action` is `copy`, `chat` or `teams`. Open in Teams opens the meeting's chat in the Teams app
/// (Microsoft documents no deep link to a meeting's details); with no chat to open it brings the Teams
/// window forward.
#[tauri::command]
pub async fn wall2_meet_invite_action(window: tauri::WebviewWindow, key: String, action: String) -> Result<(), String> {
    super::require_wall2(window.label())?;
    let action = action_of(&action).ok_or_else(|| FAILED.to_string())?;
    if !valid_meeting_key(&key) {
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
                    return crate::wall2_keys::front_call_window("teams").await.map_err(|_| FAILED.to_string());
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
    fn dial_in_needs_a_clean_number_and_id() {
        let ev = json!({ "onlineMeeting": { "joinUrl": JOIN, "tollNumber": "+1 555-010-0199", "conferenceId": "123 456 789#" } });
        assert_eq!(dial_in(&ev), Some(Dial { number: "+1 555-010-0199".into(), conference_id: "123 456 789#".into() }));
        let numeric = json!({ "onlineMeeting": { "tollNumber": "+15550100199", "conferenceId": 123456789 } });
        assert_eq!(dial_in(&numeric).map(|d| d.conference_id), Some("123456789".into()));
        for bad in [
            json!({ "onlineMeeting": { "joinUrl": JOIN } }),
            json!({ "onlineMeeting": { "tollNumber": "+1 555", "conferenceId": "" } }),
            json!({ "onlineMeeting": { "tollNumber": "call me", "conferenceId": "123" } }),
            json!({ "onlineMeeting": { "tollNumber": "+1 555", "conferenceId": "12\n3" } }),
            json!({}),
        ] {
            assert_eq!(dial_in(&bad), None, "{bad}");
        }
    }

    #[test]
    fn join_info_is_plain_text_with_or_without_dial_in() {
        let dial = Dial { number: "+1 555-010-0199".into(), conference_id: "123 456 789#".into() };
        assert_eq!(join_info_text("https://teams.microsoft.com/l/meetup-join/x", None), "Join: https://teams.microsoft.com/l/meetup-join/x");
        assert_eq!(
            join_info_text("https://teams.microsoft.com/l/meetup-join/x", Some(&dial)),
            "Join: https://teams.microsoft.com/l/meetup-join/x\nDial-in: +1 555-010-0199\nConference ID: 123 456 789#"
        );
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
        assert!(!body.contains("println!") && !body.contains("log"));
    }
}
