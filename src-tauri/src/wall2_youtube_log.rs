//! Bounded fixed-word diagnostics for the YouTube sign-in. Only enum words and numbers are
//! accepted: no id, token, client value, title or query can reach the log by construction.

use std::io::Write;
use std::sync::mpsc::SyncSender;
use std::sync::OnceLock;

const LOG_CAP: usize = 64 * 1024;
static TX: OnceLock<SyncSender<String>> = OnceLock::new();

#[derive(Clone, Copy)]
pub enum Event { SignInStart, SignInOk, SignInFailed, SignOut, RevokeFailed, RefreshOk, RefreshRefused, RefreshFailed, ClientSaved, ClientForgotten, ReadOk, ReadFailed, SearchOk, SearchFailed, LiveOk, LiveFailed, ChatOk, ChatFailed, PostSignInStart, PostSignInOk, PostSignInFailed, PostSignOut, PostRefreshOk, PostRefreshRefused, PostRefreshFailed, PostClientSaved, PostClientForgotten, PostRollbackFailed, PostQueued, PostSent, PostFailed, PostCancelled, PostMismatch, PostBudgetFailed, FeedOk, FeedFailed, ResolveOk, ResolveFailed, MusicSearchOk, MusicSearchFailed, MusicCanaryOk, MusicCanaryFailed, MusicDown, MusicBack, MusicOff, MusicOn }
impl Event {
    fn word(self) -> &'static str {
        match self {
            Self::SignInStart => "sign-in-start",
            Self::SignInOk => "sign-in-ok",
            Self::SignInFailed => "sign-in-failed",
            Self::SignOut => "sign-out",
            Self::RevokeFailed => "revoke-failed",
            Self::RefreshOk => "refresh-ok",
            Self::RefreshRefused => "refresh-refused",
            Self::RefreshFailed => "refresh-failed",
            Self::ClientSaved => "client-saved",
            Self::ClientForgotten => "client-forgotten",
            Self::ReadOk => "read-ok",
            Self::ReadFailed => "read-failed",
            Self::SearchOk => "search-ok",
            Self::SearchFailed => "search-failed",
            Self::LiveOk => "live-ok",
            Self::LiveFailed => "live-failed",
            Self::ChatOk => "chat-ok",
            Self::ChatFailed => "chat-failed",
            Self::PostSignInStart => "post-sign-in-start",
            Self::PostSignInOk => "post-sign-in-ok",
            Self::PostSignInFailed => "post-sign-in-failed",
            Self::PostSignOut => "post-sign-out",
            Self::PostRefreshOk => "post-refresh-ok",
            Self::PostRefreshRefused => "post-refresh-refused",
            Self::PostRefreshFailed => "post-refresh-failed",
            Self::PostClientSaved => "post-client-saved",
            Self::PostClientForgotten => "post-client-forgotten",
            Self::PostRollbackFailed => "post-rollback-failed",
            Self::PostQueued => "post-queued",
            Self::PostSent => "post-sent",
            Self::PostFailed => "post-failed",
            Self::PostCancelled => "post-cancelled",
            Self::PostMismatch => "post-mismatch",
            Self::PostBudgetFailed => "post-budget-failed",
            Self::FeedOk => "feed-ok",
            Self::FeedFailed => "feed-failed",
            Self::ResolveOk => "resolve-ok",
            Self::ResolveFailed => "resolve-failed",
            Self::MusicSearchOk => "music-search-ok",
            Self::MusicSearchFailed => "music-search-failed",
            Self::MusicCanaryOk => "music-canary-ok",
            Self::MusicCanaryFailed => "music-canary-failed",
            Self::MusicDown => "music-down",
            Self::MusicBack => "music-back",
            Self::MusicOff => "music-off",
            Self::MusicOn => "music-on",
        }
    }
}

#[derive(Clone, Copy)]
pub enum Reason { None, Busy, Down, Failed, SignInAgain, SetupBroken, Denied, Cancelled, TimedOut, Quota, QuotaAll, NotFound, Invalid, Ended, Duplicate, Off, Mismatch, Unknown, Shape, Limited, TooBig, Refused }
impl Reason {
    fn word(self) -> &'static str {
        match self {
            Self::None => "none",
            Self::Busy => "busy",
            Self::Down => "down",
            Self::Failed => "failed",
            Self::SignInAgain => "sign-in-again",
            Self::SetupBroken => "setup-broken",
            Self::Denied => "denied",
            Self::Cancelled => "cancelled",
            Self::TimedOut => "timed-out",
            Self::Quota => "quota",
            Self::QuotaAll => "quota-all",
            Self::NotFound => "not-found",
            Self::Invalid => "invalid",
            Self::Ended => "ended",
            Self::Duplicate => "duplicate",
            Self::Off => "off",
            Self::Mismatch => "mismatch",
            Self::Unknown => "unknown",
            Self::Shape => "shape",
            Self::Limited => "limited",
            Self::TooBig => "too-big",
            Self::Refused => "refused",
        }
    }
}

pub fn line(event: Event, reason: Reason, status: u16, elapsed_ms: u128) -> String {
    format!("{} {} {} {}\n", event.word(), reason.word(), status, elapsed_ms.min(999_999))
}

/// Count lines: a fixed event word and fixed key words with small numbers, nothing else.
#[derive(Clone, Copy)]
pub enum CountEvent { LiveFindUploads, LiveFindActive, LiveFindUpcoming, LiveDetails, LiveOwner, ListInfo, PlaylistSearch, MusicAll, MusicFeatured, MusicAlbums, MusicCanary, MusicDiscover }
impl CountEvent {
    fn word(self) -> &'static str {
        match self {
            Self::LiveFindUploads => "live-find-uploads",
            Self::LiveFindActive => "live-find-active",
            Self::LiveFindUpcoming => "live-find-upcoming",
            Self::LiveDetails => "live-details",
            Self::LiveOwner => "live-owner",
            Self::ListInfo => "list-info",
            Self::PlaylistSearch => "playlist-search",
            Self::MusicAll => "music-all",
            Self::MusicFeatured => "music-featured",
            Self::MusicAlbums => "music-albums",
            Self::MusicCanary => "music-canary",
            Self::MusicDiscover => "music-discover",
        }
    }
}

#[derive(Clone, Copy)]
pub enum Key { Items, Ids, Kept, Found, Asked, Back, Live, Upcoming, Other, Foreign, Reader, Slot, Missing, ThumbVi, ThumbSp, ThumbGu, ThumbOther, MusicRaw, MusicKept, MusicDropped, MusicUnknown, MusicThumbDrop, Albums, Videos, Moods }
impl Key {
    fn word(self) -> &'static str {
        match self {
            Self::Items => "items",
            Self::Ids => "ids",
            Self::Kept => "kept",
            Self::Found => "found",
            Self::Asked => "asked",
            Self::Back => "back",
            Self::Live => "live",
            Self::Upcoming => "upcoming",
            Self::Other => "other",
            Self::Foreign => "foreign",
            Self::Reader => "reader",
            Self::Slot => "slot",
            Self::Missing => "none",
            Self::ThumbVi => "thumb-vi",
            Self::ThumbSp => "thumb-sp",
            Self::ThumbGu => "thumb-gu",
            Self::ThumbOther => "thumb-other",
            Self::MusicRaw => "raw",
            Self::MusicKept => "kept",
            Self::MusicDropped => "dropped",
            Self::MusicUnknown => "unknown",
            Self::MusicThumbDrop => "thumb-drop",
            Self::Albums => "albums",
            Self::Videos => "videos",
            Self::Moods => "moods",
        }
    }
}

pub fn count_line(event: CountEvent, counts: &[(Key, u32)]) -> String {
    let mut out = String::from(event.word());
    for (key, n) in counts { out.push_str(&format!(" {}={}", key.word(), (*n).min(999))); }
    out.push('\n');
    out
}

#[cfg(test)]
thread_local! {
    /// Kept per thread, because the test runner gives each test its own: a test that judges "every line since" must
    /// never meet a line of a test that runs beside it.
    static TEST_LINES: std::cell::RefCell<Vec<String>> = const { std::cell::RefCell::new(Vec::new()) };
}

#[cfg(test)]
fn keep_test_line(text: &str) { TEST_LINES.with(|lines| lines.borrow_mut().push(text.to_string())); }

/// Tests only: every line this thread has written so far, in order. A line written by a thread the test starts is not
/// in it: such a test reads `test_lines` on that thread.
#[cfg(test)]
pub fn test_lines() -> Vec<String> {
    TEST_LINES.with(|lines| lines.borrow().clone())
}

/// A YouTube Music search line: the usual four fields with the kind word (a `CountEvent` word) after the reason.
pub fn music_line(event: Event, reason: Reason, kind: CountEvent, status: u16, elapsed_ms: u128) -> String {
    format!("{} {} {} {} {}\n", event.word(), reason.word(), kind.word(), status, elapsed_ms.min(999_999))
}

pub fn write_music(event: Event, reason: Reason, kind: CountEvent, status: u16, elapsed_ms: u128) {
    let text = music_line(event, reason, kind, status, elapsed_ms);
    #[cfg(test)]
    keep_test_line(&text);
    if let Some(tx) = TX.get() { let _ = tx.try_send(text); }
}

pub fn write(event: Event, reason: Reason, status: u16, elapsed_ms: u128) {
    let text = line(event, reason, status, elapsed_ms);
    #[cfg(test)]
    keep_test_line(&text);
    if let Some(tx) = TX.get() { let _ = tx.try_send(text); }
}

/// Google's reason token: kept only when it is 1 to 40 ASCII letters, else `other`.
pub fn why_token(raw: &str) -> String {
    if (1..=40).contains(&raw.len()) && raw.bytes().all(|b| b.is_ascii_alphabetic()) { raw.to_string() } else { "other".to_string() }
}

/// The only reasons a log line may carry: Google's documented tokens plus the ones mapped to blocked, members only and slow mode.
const LOGGABLE_WHY: [&str; 29] = [
    "forbidden", "liveChatForbidden", "liveChatDisabled", "liveChatEnded", "liveChatNotFound", "quotaExceeded", "dailyLimitExceeded",
    "rateLimitExceeded", "userRateLimitExceeded", "insufficientPermissions", "authError", "messageTextTooLong", "badRequest",
    "invalidValue", "required", "backendError", "userBanned", "authorBanned", "liveChatBlocked", "blocked", "membersOnly",
    "subscribersOnly", "liveChatMembersOnly", "liveChatSubscribersOnly", "slowMode", "liveChatSlowMode", "notFound", "other", "unauthorized",
];

/// The reason as the log may show it: an exact allow list entry, else `other`.
pub fn log_why(raw: &str) -> &'static str {
    LOGGABLE_WHY.iter().copied().find(|k| *k == raw).unwrap_or("other")
}

/// The usual line plus two fixed fields: `why=<token>` (allow list only) and the status already in it.
pub fn line_why(event: Event, reason: Reason, status: u16, elapsed_ms: u128, why: &str) -> String {
    let base = line(event, reason, status, elapsed_ms);
    format!("{} why={}\n", base.trim_end(), log_why(why))
}

pub fn write_why(event: Event, reason: Reason, status: u16, elapsed_ms: u128, why: &str) {
    let text = line_why(event, reason, status, elapsed_ms, why);
    #[cfg(test)]
    keep_test_line(&text);
    if let Some(tx) = TX.get() { let _ = tx.try_send(text); }
}

pub fn write_counts(event: CountEvent, counts: &[(Key, u32)]) {
    let text = count_line(event, counts);
    #[cfg(test)]
    keep_test_line(&text);
    if let Some(tx) = TX.get() { let _ = tx.try_send(text); }
}

/// The first path segments of a dropped picture address the log may name; any other is `long`.
const DROP_SEGS: [&str; 7] = ["vi", "vi_webp", "s_p", "pl_c", "an", "an_webp", "sb"];

/// The first path segment of a dropped picture address as the log may show it: one of `DROP_SEGS`, else `long`.
pub fn drop_seg(raw: &str) -> String {
    if DROP_SEGS.contains(&raw) { raw.to_string() } else { "long".to_string() }
}

/// One `thumb-drop host=<h> seg=<s>` line: the host is one of the fixed words, the segment passes `drop_seg` again here.
pub fn write_thumb_drop(host: &str, seg: &str) {
    const HOSTS: [&str; 6] = ["ytimg", "yt3.ggpht.com", "yt4.ggpht.com", "lh3.googleusercontent.com", "yt3.googleusercontent.com", "other"];
    let host = HOSTS.iter().copied().find(|h| *h == host).unwrap_or("other");
    let text = format!("thumb-drop host={host} seg={}\n", drop_seg(seg));
    #[cfg(test)]
    keep_test_line(&text);
    if let Some(tx) = TX.get() { let _ = tx.try_send(text); }
}

pub fn start(dir: Option<std::path::PathBuf>) {
    let Some(dir) = dir else { return };
    let _ = std::fs::create_dir_all(&dir);
    let Ok(mut file) = std::fs::File::create(dir.join("wall2-youtube.log")) else { return };
    let (tx, rx) = std::sync::mpsc::sync_channel::<String>(64);
    if std::thread::Builder::new().name("wall2-youtube-log".into()).spawn(move || {
        let mut bytes = 0usize;
        while let Ok(line) = rx.recv() {
            if bytes + line.len() <= LOG_CAP && file.write_all(line.as_bytes()).is_ok() { bytes += line.len(); }
        }
    }).is_ok() { let _ = TX.set(tx); }
}

#[cfg(test)]
mod tests {
    use super::*;
    const EVENTS: [Event; 38] = [Event::SignInStart, Event::SignInOk, Event::SignInFailed, Event::SignOut, Event::RevokeFailed, Event::RefreshOk, Event::RefreshRefused, Event::RefreshFailed, Event::ClientSaved, Event::ClientForgotten, Event::ReadOk, Event::ReadFailed, Event::SearchOk, Event::SearchFailed, Event::LiveOk, Event::LiveFailed, Event::ChatOk, Event::ChatFailed, Event::PostSignInStart, Event::PostSignInOk, Event::PostSignInFailed, Event::PostSignOut, Event::PostRefreshOk, Event::PostRefreshRefused, Event::PostRefreshFailed, Event::PostClientSaved, Event::PostClientForgotten, Event::PostRollbackFailed, Event::PostQueued, Event::PostSent, Event::PostFailed, Event::PostCancelled, Event::PostMismatch, Event::PostBudgetFailed, Event::FeedOk, Event::FeedFailed, Event::ResolveOk, Event::ResolveFailed];
    const REASONS: [Reason; 18] = [Reason::None, Reason::Busy, Reason::Down, Reason::Failed, Reason::SignInAgain, Reason::SetupBroken, Reason::Denied, Reason::Cancelled, Reason::TimedOut, Reason::Quota, Reason::QuotaAll, Reason::NotFound, Reason::Invalid, Reason::Ended, Reason::Duplicate, Reason::Off, Reason::Mismatch, Reason::Unknown];

    #[test]
    fn every_event_and_reason_renders_to_fixed_words_and_numbers_only() {
        let got = line(Event::RefreshRefused, Reason::SignInAgain, 400, 42);
        assert_eq!(got, "refresh-refused sign-in-again 400 42\n");
        assert_eq!(line(Event::SearchFailed, Reason::QuotaAll, 403, 7), "search-failed quota-all 403 7\n");
        assert_eq!(line(Event::ReadFailed, Reason::NotFound, 404, 7), "read-failed not-found 404 7\n");
        assert_eq!(line(Event::ReadOk, Reason::Invalid, 400, 1), "read-ok invalid 400 1\n");
        assert_eq!(line(Event::SearchOk, Reason::Quota, 200, 1), "search-ok quota 200 1\n");
        for event in EVENTS {
            for reason in REASONS {
                let text = line(event, reason, 503, 1_000_000_000);
                assert!(text.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'-' | b' ' | b'\n')), "{text}");
                let fields: Vec<_> = text.trim_end().split(' ').collect();
                assert_eq!(fields.len(), 4);
                assert!(fields[2].bytes().all(|b| b.is_ascii_digit()));
                assert_eq!(fields[3], "999999");
            }
        }
    }

    #[test]
    fn a_line_written_by_another_thread_never_reaches_this_tests_view() {
        let before = test_lines();
        let others = std::thread::spawn(|| {
            write(Event::ReadOk, Reason::None, 200, 1);
            write_why(Event::PostFailed, Reason::Denied, 403, 1, "forbidden");
            write_music(Event::MusicSearchOk, Reason::None, CountEvent::MusicAll, 200, 1);
            write_counts(CountEvent::MusicAll, &[(Key::MusicRaw, 0)]);
            write_thumb_drop("other", "an");
            test_lines()
        }).join().unwrap();
        assert_eq!(others.len(), 5, "each writer is kept for the thread that wrote: {others:?}");
        assert_eq!(test_lines(), before, "nothing of the other thread shows here");
        write(Event::PostSent, Reason::None, 200, 2);
        assert_eq!(test_lines()[before.len()..], ["post-sent none 200 2\n".to_string()]);
    }

    #[test]
    fn why_lines_keep_a_letters_only_token_else_other() {
        assert_eq!(line_why(Event::PostFailed, Reason::Denied, 403, 5, "forbidden"), "post-failed denied 403 5 why=forbidden\n");
        for bad in ["", "has space", "a1", "x-y", "caf\u{e9}", &"a".repeat(41), "line\nbreak"] {
            assert_eq!(line_why(Event::PostFailed, Reason::Denied, 403, 5, bad), "post-failed denied 403 5 why=other\n", "{bad:?}");
        }
        // letters only but not on the allow list: never logged
        for odd in ["secretWord", "someChannelName", &"a".repeat(40), "Forbidden"] {
            assert_eq!(line_why(Event::PostFailed, Reason::Denied, 403, 5, odd), "post-failed denied 403 5 why=other\n", "{odd:?}");
        }
        for ok in ["liveChatDisabled", "membersOnly", "slowMode", "userBanned", "quotaExceeded"] {
            assert_eq!(line_why(Event::PostFailed, Reason::Denied, 403, 5, ok), format!("post-failed denied 403 5 why={ok}\n"));
        }
    }

    #[test]
    fn count_lines_use_fixed_words_and_cap_values_at_999() {
        const COUNT_EVENTS: [CountEvent; 5] = [CountEvent::LiveFindUploads, CountEvent::LiveFindActive, CountEvent::LiveFindUpcoming, CountEvent::LiveDetails, CountEvent::LiveOwner];
        const KEYS: [Key; 12] = [Key::Items, Key::Ids, Key::Kept, Key::Found, Key::Asked, Key::Back, Key::Live, Key::Upcoming, Key::Other, Key::Foreign, Key::Reader, Key::Slot];
        for event in COUNT_EVENTS {
            let all: Vec<(Key, u32)> = KEYS.iter().map(|k| (*k, 5000)).collect();
            let text = count_line(event, &all);
            assert!(text.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'=' | b'-' | b' ' | b'\n')), "{text}");
            assert!(text.ends_with('\n'));
            assert!(text.contains("items=999") && text.contains("slot=999") && !text.contains("5000"));
        }
        assert_eq!(count_line(CountEvent::LiveFindActive, &[(Key::Found, 1)]), "live-find-active found=1\n");
    }

    #[test]
    fn music_lines_carry_the_kind_word_and_fixed_words_only() {
        assert_eq!(music_line(Event::MusicSearchOk, Reason::None, CountEvent::MusicFeatured, 200, 340), "music-search-ok none music-featured 200 340\n");
        assert_eq!(music_line(Event::MusicSearchFailed, Reason::TooBig, CountEvent::MusicAll, 598, 2_000_000), "music-search-failed too-big music-all 598 999999\n");
        const MUSIC: [Event; 8] = [Event::MusicSearchOk, Event::MusicSearchFailed, Event::MusicCanaryOk, Event::MusicCanaryFailed, Event::MusicDown, Event::MusicBack, Event::MusicOff, Event::MusicOn];
        const WHY: [Reason; 7] = [Reason::Shape, Reason::Limited, Reason::TooBig, Reason::Refused, Reason::Down, Reason::Off, Reason::Quota];
        for event in MUSIC {
            for reason in WHY {
                for kind in [CountEvent::MusicAll, CountEvent::MusicFeatured, CountEvent::MusicAlbums, CountEvent::MusicCanary, CountEvent::MusicDiscover] {
                    let text = music_line(event, reason, kind, 429, 5);
                    assert!(text.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'-' | b' ' | b'\n')), "{text}");
                    assert_eq!(text.trim_end().split(' ').count(), 5);
                }
            }
        }
        let counts = count_line(CountEvent::MusicAlbums, &[(Key::MusicRaw, 30), (Key::MusicKept, 19), (Key::MusicDropped, 11), (Key::MusicUnknown, 0), (Key::MusicThumbDrop, 1)]);
        assert_eq!(counts, "music-albums raw=30 kept=19 dropped=11 unknown=0 thumb-drop=1\n");
        let found = count_line(CountEvent::MusicDiscover, &[(Key::Albums, 24), (Key::Videos, 24), (Key::Moods, 5000), (Key::MusicThumbDrop, 0)]);
        assert_eq!(found, "music-discover albums=24 videos=24 moods=999 thumb-drop=0\n");
    }
}
