# Ridgeline - Project Instructions

## Overview
**Ridgeline** is a Tauri v2 desktop app (Windows 10/11 x64) that shows a personal dashboard on a wide strip display. The front end is Vite, React and TypeScript in `wall/`; the native side is Rust in `src-tauri/`. The Cargo package and binary are still named `widget-wall-desktop`, and the identifier is `com.havens-consulting.widget-wall2`; both carry users' settings and upgrades, so do not rename them, nor any credential, localStorage key, config file or module.

**Owner:** Reid Havens (personal project, MIT)

Widget Wall 1, the first version, is retired and archived. This repository is only about Ridgeline.

---

## Tauri Integration

### Window Config (`tauri.conf.json`)
One config. Window label `wall2`, borderless, fixed size, not resizable, hidden at start, skipped in the taskbar, never always on top. Placement is done through Win32 (`wall2_window.rs`).

### Native Features (Rust backend)
Features requiring system access are implemented in Rust:
- **Recent files** - File system access (`wall2_recent.rs`, `read_recent_files` in `lib.rs`)
- **Audio mixer** - System audio sessions and volume (`get_audio_sessions`, `set_audio_session_volume`)
- **System stats** - CPU/GPU/RAM/disk. All user-mode, no kernel driver and no
  second process: `sysinfo` for CPU/RAM/disk, NVML (NVIDIA's user-mode library,
  ships with the driver) for GPU with the PDH `\GPU Engine(*engtype_3D)` counter
  as the vendor-agnostic fallback. This replaced a LibreHardwareMonitor HTTP
  poll on `localhost:8085`; LHM's ring-0 driver polls SMBus/EC sensors the
  widget never read, and that is a known cause of system-wide DPC latency
  spikes. Do not reintroduce it.
- **Focus Do Not Disturb** - the focus timer calls `enable_do_not_disturb` when
  the focus timer starts and `disable_do_not_disturb` on pause, reset, alarm and
  startup cleanup. At start it first calls `get_do_not_disturb` (reads the same
  WNF state; `null` when unreadable): if Do Not Disturb is already on, focus
  leaves it alone. A `focus-dnd-active` flag marks a Do Not Disturb
  that focus turned on, so a Do Not Disturb the user set is never undone. The
  commands run in order through one queue, and enable and disable return an
  error when the WNF write fails. The backend uses an undocumented WNF state
  that may do nothing on Windows 11 24H2.
- **Audio capture** - WASAPI loopback via `cpal`. Samples go into a lock-free
  SPSC ring (`AudioRing`), never a `Mutex`: the capture callback runs on the
  audio engine's MMCSS real-time thread, so it must not block or memmove.
  Levels are **pushed** to the frontend on the `audio-levels` event at 30Hz from
  the capture thread. Do not add a polling command back. All audio commands are
  `async` so Tauri keeps them off the main thread.
  `audio_analysis.rs` mixes to mono, applies a Hann window and runs a 1024-point
  real FFT (`realfft`, plan built once) to produce `bass` / `mid` / `high`
  (20-250 Hz, 250-4000 Hz, 4-16 kHz), `bands` (32 log-spaced, 0..255) and a
  128-point mono `waveform`. The push is skipped (ring still drained) while the
  WebView is hidden or the visualizer calls `set_audio_push(false)` (hidden or
  InfiniDream mode). During silence Rust sends one empty event, then a 1Hz
  heartbeat; the visualizer zeroes its levels after ~1/3 s of silence and drops
  to 8fps after 5 s, so its timers are time-based, never event-counted.
- **Sleep on lock / display off** - `display_watch.rs` subclasses the main
  window for `WM_WTSSESSION_CHANGE` and `GUID_CONSOLE_DISPLAY_STATE` (dimmed
  counts as on). Lock, display off, or the console no longer showing this
  session (`WTS_CONSOLE_DISCONNECT` for a fast user switch, `WTS_REMOTE_CONNECT`
  for remote desktop) hides the WebView and emits `display-state`
  `{ visible: false, reason: "lock" | "disconnected" | "display-off" }`;
  `WTS_CONSOLE_CONNECT` clears the disconnect (`WTS_REMOTE_DISCONNECT` is
  ignored, since the session then shows on no screen). Unlock or display on
  emits `{ visible: true }` and shows it again only if the user has not hidden
  the window to the tray or minimized it (`USER_HIDDEN`).
  The front end folds `display-state` into its visibility state and notifies
  only on a real change.

These won't work in browser preview, only in the Tauri app.

---

## Development Commands

```bash
npm ci                  # root: the Tauri CLI
npm --prefix wall ci    # front end dependencies
npm run dev             # tauri dev (starts Vite from wall/ on port 1421)
npm run build           # tauri build (installers)
```

Build outputs:
- `src-tauri/target/release/widget-wall-desktop.exe`
- `src-tauri/target/release/bundle/msi/Ridgeline_<version>_x64_en-US.msi`
- `src-tauri/target/release/bundle/nsis/Ridgeline_<version>_x64-setup.exe`

CI: `.github/workflows/build-windows.yml` validates every pull request and every push to main (the `wall/` checks and `cargo test`). Installers are built only by running the workflow by hand (Run workflow); they upload as the `ridgeline-windows` artifact, kept 14 days.

Before pushing Rust changes, tests that read `lib.rs` as text (in `wall2_media.rs`, `wall2_lightsync/mod.rs`, and `wall/src`) expect code to stay where it is: do not move code out of `lib.rs` without checking them.

---

## Ridgeline front end and Rust

The front end (Vite, React, TypeScript) lives in `wall/` and is built as the Tauri app
(`src-tauri/tauri.conf.json`). "Wall 2" is its code name; the product is Ridgeline.
Its horizon (`wall/src/horizon/`) is a hand-tuned canvas renderer: keep its maths
and constants as they are. Run, test, build and review hook: `wall/README.md`.
Audio levels, the horizon sound ripple, the Unwind tab and Watt the sheep are front end only (`wall/src/audio`, `wall/src/buddy`).
The Zen place and Dream (`wall/src/zen`) are front end only too; Zen draws the horizon on the Unwind camera with the ridge following the breath, and Dream fades it to black. Zen has three modes, Breath, Sundown (a sky wind down, with an optional, default off, stepping of the Office lights) and Summit (the focus timer as a lantern climbing to The Brothers; leaving Zen never stops the timer).
The animated sky (`wall/src/backdrop`, a WebGL layer between the horizon's two canvases, set in Tools, Display, Sky) is front end only and can show on any page.
The install origin (`wall/src/settings/origin.ts`, imported first in `boot.tsx`) writes `wall2-install-origin` once, `legacy` when a `wall2-` or `wall.` key already existed, else `fresh`, then runs the named sync steps in its `STEPS` list, each with its own `wall2-migrated-<id>` done marker. A step decides only from the origin marker, never from "are there keys now": an install from before a new default keeps what it showed (`location-v1` writes the old place into `wall2-settings`), and only a fresh install gets the new default.
The Tools Location group (`wall/src/tools/LocationPanel.tsx`) searches towns through `wall2_place_search` (`src-tauri/src/wall2_place.rs`, Open-Meteo geocoding, the typed words only) and saves latitude, longitude and `placeLabel` through `choosePlace` (`wall/src/settings/place.ts`), which also points the horizon's sun (`setSunPlace`) and the weather at the new place. Until a place is saved the Work clock's weather line ends with the starting name (Seattle).
`lib.rs` finds the window with `app_window` (label `wall2`). The window is placed through Win32 in `src-tauri/src/wall2_window.rs` (not tao) and writes `wall2-placement.log`; see `wall/README.md`.
The Tasks place (`wall/src/screens/TasksPlace.tsx`, `wall/src/tasks/board/`) shows every open task in four quadrant lanes as two-line cards with a list dot (palette colour keyed on the list name; the lists read has no colour), an All lists chip that narrows the lanes to one list, a right-click, menu key or long press that opens a row menu (`TaskMenu.tsx`: Open, Complete, Quadrant with Clear, Snooze with its slot rows, Pick a date and Clear due, Estimate, Move to list, Turn into note, Copy title and Delete, the last two behind a confirm step and hidden on DevOps-mirrored rows; a row with a menu write running shows a saving cue), and a tap that opens the task editor over the board (Meet's `TaskEditor` through props; Save writes only changed fields; the checklist ticks in it write at once through `wall2_subtask_done`, outside Save). `wall2_tasks_board` (Rust, `tasksBaseUrl` in `feeds.json`) reads them all, and the wall writes done, add (`wall2_task_add`), move (`wall2_task_move`, which also takes `clear`), due (`wall2_task_due`), time (`wall2_task_time`), title (`wall2_task_title`), snooze (`wall2_task_snooze`, which asks before a due clear stops a repeat), estimate (`wall2_task_estimate`), list (`wall2_task_list`), kind (`wall2_task_kind`, to a note), delete (`wall2_task_delete`, to AE Tasks' Trash, guarded by `expect_updated_at` and no board parameter) and tags (`wall2_task_tags`) and subtask ticks (`wall2_subtask_done`) only, plus one notes checklist line at a time: a card whose notes start with an AE Tasks checklist shows a count pill that opens `ChecklistPop.tsx` beside the card; `wall2_task_checklist` and `wall2_task_check_line` (`src-tauri/src/wall2_checklist.rs`, a port of AE Tasks' checklist.js checked against `wall2_checklist_cases.json`) read fresh, check a line hash and a block hash, flip one bracket byte and PATCH with `expect_updated_at`; only the item text reaches the web view. See "The Tasks tab" in `wall/README.md`.
YouTube Music search (`src-tauri/src/wall2_youtube/music_search.rs`, `wall/src/unwind/ytmusic/ytmSearchStore.ts`) is an anonymous call (no cookie, token or key) for YouTube Music's own playlists and albums only, with its own budget (20 an hour, 60 a Pacific day), a daily check, a state file and an off switch in Tools, Health; when it breaks the Watch shelf and the Listen chips show a stated line, the Unwind status line an amber "YT Music search down" chip, and its logs carry fixed words only. See "YouTube Music search" in `wall/README.md`.
The songs page in the Watch card (`wall/src/unwind/watch/SongsPage.tsx`) has one way in, `openList(ref)` in `songsOpen.ts`; it reads page one once when opened, and the next page only on a scroll or while the rows do not fill the page, never on a timer. See "Songs page" in `wall/README.md`.
Discover (`src-tauri/src/wall2_youtube/discover.rs`, `wall/src/unwind/ytmusic/discoverStore.ts`) reads YouTube Music's public explore page without signing in, under the same rules, with its own budget (12 page reads a Pacific day, kept 6 hours), state file and off switch; a failed read keeps the last shelves under a stated line. See "Discover" in `wall/README.md`.
Meet tokens and Graph calls live in `wall2_meet` (Rust); the web view never sees tokens or join URLs. See the Meet section of `wall/README.md`.
Ask anything (`wall/src/ask/`, `wall2_ask` in `src-tauri/src/wall2_meet/ask.rs`) is one in-memory chat: the Today | Ask switch on Meet's right panel, on Meet only (no rail key), hidden while On Air is live. `wall2_ask` resolves the meeting key to the brief key the way `wall2_meet_brief_ask` does. The brief has no ask box of its own. See "Ask anything" in `wall/README.md`.
Sonos reads and commands live in `wall2_sonos` (Rust, `sonosBaseUrl` in `feeds.json`): every write is checked against the last good read (two minutes at most), anything that could leave a speaker above 40 needs `confirm`, and plays are unforced unless "Play anyway" follows a skip. See "Sound on Home" in `wall/README.md`.
Unwind's lower right is the Office moods row (`wall/src/studio/OfficeMoods.tsx`): the home app's moods read and writes through `wall2_studio.rs`, and an Off chip only while the home app offers it (`off.offered`); `wall2_office_off` is refused unless the last moods read offered Off. See "Office moods" under Studio lights in `wall/README.md`.
The Home tab's Office mood card for the mood that is on carries a brightness level bar (`wall2_office_mood_nudge`, one 10% step of the lit Hue office lights, never under the 45% floor); the native side refuses a step the last moods read says is out of range. See "Brightness nudge" under Moods: Condo or Office in `wall/README.md`.
The prompter box on On Air Live drives the Firefox stage pop-out add-on over a loopback WebSocket (`wall2_stagepop.rs`, `127.0.0.1:47231`, moz-extension origin pinned, pairing token in Credential Manager shown once in Tools). See "Stage pop-out" under On Air in `wall/README.md`.

