//! `wall2-outlook.log`: one line per click that switches an open new Outlook window to its
//! Calendar, in the app log directory.
//!
//! Same rules as `wall2-meet.log`: cleared at launch, size capped, write failures ignored, and
//! a writer thread so no caller waits on the disk. A line holds only fixed words and numbers:
//! phase timings in milliseconds, the attempt count, whether the search timed out, whether the
//! window was minimised, and for each element named exactly "Calendar" (any type) its control
//! type id, offscreen flag, width, height and left edge, then the one that was pressed, the pattern and the route. No
//! window title, mail subject, event subject or any name other than the word Calendar can reach
//! it: the only strings are the fixed words below.

use std::sync::mpsc::SyncSender;
use std::sync::OnceLock;

const LOG_CAP: usize = 64 * 1024;
/// Matches written per line; the rest are only counted.
const MAX_MATCHES: usize = 6;

static TX: OnceLock<SyncSender<String>> = OnceLock::new();

/// One element whose name was "Calendar", whatever its type.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub struct Match {
    pub type_id: i32,
    pub offscreen: bool,
    pub width: i32,
    pub height: i32,
    pub left: i32,
}

/// Everything one click records.
#[derive(Debug, Clone, PartialEq, Default)]
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub struct ClickLog {
    pub raise_ms: u128,
    pub uia_ms: u128,
    pub attempts: u32,
    pub timed_out: bool,
    pub iconic: bool,
    pub matches: Vec<Match>,
    /// The element that was activated, when one was.
    pub selected: Option<Match>,
    /// Fixed word: `invoke`, `toggle`, `select`, `default-action` or `none`.
    pub pattern: &'static str,
    /// Fixed word: `title` when the window title showed Calendar after the press or the click, else `none`.
    pub verify: &'static str,
    /// A real mouse click was sent.
    pub click: bool,
    /// Fixed word: why no click was sent (`title-ok`, `no-rect`, `not-foreground` and so on), `none` when one was.
    pub click_skip: &'static str,
    /// The title showed Calendar right after the pattern press.
    pub title_cal: bool,
    /// The title showed Calendar after the click; the same as `title_cal` when no click was sent.
    pub title_cal_click: bool,
    /// Fixed word: `done`, `send-key`, `raise-only` or `busy`.
    pub route: &'static str,
}

/// One clean line, for example
/// `t=1700000000 raise_ms=40 uia_ms=912 attempts=2 timed_out=0 iconic=0 matches=1 m0=50000,0,48,48,12 sel=50000,0,48,48,12 pattern=invoke verify=title click=0 click_skip=title-ok title_cal=1 title_cal_click=1 route=done\n`.
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub fn format_click(time_secs: u64, c: &ClickLog) -> String {
    let word = |s: &'static str| -> String { s.chars().filter(|ch| ch.is_ascii_lowercase() || *ch == '-').collect() };
    // The newer fields read `none` when nothing set them.
    let word_or_none = |s: &'static str| -> String {
        let w = word(s);
        if w.is_empty() { "none".to_string() } else { w }
    };
    let mut line = format!(
        "t={} raise_ms={} uia_ms={} attempts={} timed_out={} iconic={} matches={}",
        time_secs,
        c.raise_ms,
        c.uia_ms,
        c.attempts,
        c.timed_out as u8,
        c.iconic as u8,
        c.matches.len()
    );
    for (i, m) in c.matches.iter().take(MAX_MATCHES).enumerate() {
        line.push_str(&format!(" m{}={},{},{},{},{}", i, m.type_id, m.offscreen as u8, m.width, m.height, m.left));
    }
    if let Some(m) = c.selected {
        line.push_str(&format!(" sel={},{},{},{},{}", m.type_id, m.offscreen as u8, m.width, m.height, m.left));
    }
    line.push_str(&format!(
        " pattern={} verify={} click={} click_skip={} title_cal={} title_cal_click={} route={}\n",
        word(c.pattern),
        word_or_none(c.verify),
        c.click as u8,
        word_or_none(c.click_skip),
        c.title_cal as u8,
        c.title_cal_click as u8,
        word(c.route)
    ));
    line
}

/// Queue one click line, stamped with the clock. Never blocks, never panics.
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub fn write_click(c: &ClickLog) {
    let Some(tx) = TX.get() else { return };
    let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let _ = tx.try_send(format_click(secs, c));
}

/// Create (truncate) the log in `dir` and start the writer thread. Any failure leaves it off.
pub fn start_log(dir: Option<std::path::PathBuf>) {
    use std::io::Write;
    let Some(dir) = dir else { return };
    let _ = std::fs::create_dir_all(&dir);
    let Ok(mut file) = std::fs::File::create(dir.join("wall2-outlook.log")) else {
        return;
    };
    let (tx, rx) = std::sync::mpsc::sync_channel::<String>(32);
    let spawned = std::thread::Builder::new().name("wall2-outlook-log".into()).spawn(move || {
        let mut bytes = 0usize;
        while let Ok(line) = rx.recv() {
            if bytes + line.len() > LOG_CAP {
                continue;
            }
            if file.write_all(line.as_bytes()).is_ok() {
                bytes += line.len();
            }
        }
    });
    if spawned.is_ok() {
        let _ = TX.set(tx);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn line_shape() {
        let c = ClickLog {
            raise_ms: 40,
            uia_ms: 912,
            attempts: 2,
            timed_out: false,
            iconic: true,
            matches: vec![Match { type_id: 50000, offscreen: false, width: 48, height: 48, left: 12 }],
            selected: Some(Match { type_id: 50000, offscreen: false, width: 48, height: 48, left: 12 }),
            pattern: "invoke",
            verify: "title",
            click: false,
            click_skip: "title-ok",
            title_cal: true,
            title_cal_click: true,
            route: "done",
        };
        assert_eq!(
            format_click(1_700_000_000, &c),
            "t=1700000000 raise_ms=40 uia_ms=912 attempts=2 timed_out=0 iconic=1 matches=1 m0=50000,0,48,48,12 sel=50000,0,48,48,12 pattern=invoke verify=title click=0 click_skip=title-ok title_cal=1 title_cal_click=1 route=done\n"
        );
        let clicked = ClickLog { pattern: "default-action", verify: "none", click: true, click_skip: "none", title_cal: false, title_cal_click: true, route: "done", ..Default::default() };
        assert!(format_click(1, &clicked).contains(" pattern=default-action verify=none click=1 click_skip=none title_cal=0 title_cal_click=1 route=done"));
        // Unset new fields read as none, never as an empty value.
        let bare = format_click(1, &ClickLog::default());
        assert!(bare.contains("verify=none click=0 click_skip=none title_cal=0"), "{bare}");
    }

    #[test]
    fn a_line_holds_only_fixed_words_and_numbers_and_is_capped() {
        let m = Match { type_id: 50019, offscreen: true, width: 0, height: -1, left: i32::MIN };
        let c = ClickLog { timed_out: true, matches: vec![m; 20], pattern: "none", verify: "none", click_skip: "not-foreground", route: "raise-only", ..Default::default() };
        let l = format_click(1, &c);
        assert_eq!(l.matches('\n').count(), 1);
        assert!(l.contains("matches=20"));
        assert!(l.contains("m5=") && !l.contains("m6="));
        // Every character is a lowercase letter, digit, space, or one of = , - _
        assert!(l.trim_end().chars().all(|ch| ch.is_ascii_lowercase() || ch.is_ascii_digit() || " =,-_".contains(ch)), "{l}");
        assert!(l.contains("click_skip=not-foreground"));
        assert!(!l.contains("Calendar"), "not even the one allowed name is written");
    }

    #[test]
    fn an_unexpected_word_is_stripped() {
        let c = ClickLog { pattern: "Inbox: Q3 Budget", route: "done", ..Default::default() };
        let l = format_click(1, &c);
        assert!(l.contains("pattern=nbox"), "{l}");
        assert!(!l.contains("Budget") && !l.contains(':'));
        let c = ClickLog { click_skip: "Inbox: Q3 Budget", verify: "Title 9", ..Default::default() };
        let l = format_click(1, &c);
        assert!(l.contains("verify=itle click=0 click_skip=nboxudget"), "{l}");
        assert!(!l.contains("Budget") && !l.contains(':') && !l.contains('9'));
    }
}
