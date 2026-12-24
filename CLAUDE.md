# Ridgeline - Project Instructions

## Overview
**Ridgeline** is a Tauri 2 desktop app (Windows 10/11 x64) that shows a dashboard on a wide strip display (2560 by 720 design pixels). The front end is Vite, React and strict TypeScript in `wall/`; the native side is Rust in `src-tauri/`. Only Ridgeline lives in this repository. Developer guide (run, test, build, mock gallery, config files, privacy checks): `docs/DEVELOPING.md`. Read it before changing commands or config.

**Owner:** Reid Havens (personal project, MIT)

## Frozen names: never rename
The Cargo package and binary `widget-wall-desktop`, the identifier `com.havens-consulting.widget-wall2`, product name `Ridgeline`, window label `wall2`, Credential Manager targets under `WidgetWall2/`, storage keys starting `wall2-`, `wall2.`, `wall.` or `wall-`, every config, state and log file name the native code reads or writes (`docs/DEVELOPING.md` lists them), `bundle.windows.wix.upgradeCode`, `nsis.installerHooks`, `wall2_*` Rust commands and modules, the `wall/` folder, and the posting slot ids `ae`, `hc` and `personal` carry users' settings and sign-ins. "Wall 2" is the old code name; the product is Ridgeline.

## Privacy
This repository is public. Never commit a real address, token, tenant id, host name, device name, personal path or account. Use `example.com`, `192.0.2.x` and invented names in tests, mocks and docs. `scripts/leak-scan.py` gates every pull request (`docs/PRIVACY-CHECKS.md`). Do not edit the scanner, its allowlist, `scripts/tests/` or `.github/` unless asked. Connectors to outside services are optional: no default address, nothing hard-coded, hidden or "Not set up" until their config file exists.

## Commands
```bash
npm ci                                              # root: the Tauri CLI
npm --prefix wall ci                                # front end dependencies
npm --prefix wall run dev                           # browser dev server, port 1421
npm run dev                                         # tauri dev (full app)
npm --prefix wall run typecheck
npm --prefix wall test -- --maxWorkers=8 --testTimeout=90000
npm --prefix wall run build && npm --prefix wall run prod-check
cargo test --manifest-path src-tauri/Cargo.toml     # needs wall/dist to exist
npm run build                                       # tauri build (installers, Windows)
```

CI: `.github/workflows/build-windows.yml` validates every pull request and push to main (the `wall/` checks and `cargo test`). Installers are built on every push to main and on a hand run; they upload as the `ridgeline-windows` artifact, kept 14 days. `.github/workflows/release.yml` builds a `v*.*.*` tag into a draft release (setup file only) and publishes it after an approval; run by hand it is a dry run ("Make a release" in the guide). The version is in seven files that must agree (`node scripts/release-check.mjs`), with a `CHANGELOG.md` section. An upgrade must never run the old uninstaller: `src-tauri/ridgeline-installer-hooks.nsh` sees to it. Fit checks and the gallery (`WALL_CHROME`, `wall/.gallery/`) are not in CI; see the guide.

Tests that read `lib.rs` as text (in `wall2_media.rs`, `wall2_lightsync/mod.rs`, and `wall/src`) expect code to stay where it is: do not move code out of `lib.rs` without checking them.

## Front end
Strict TypeScript, no UI framework beyond React, state in small zustand stores beside each feature, everything laid out in design pixels inside the stage (`wall/src/stage/`). The horizon (`wall/src/horizon/`) is a hand-tuned canvas renderer: keep its maths and constants as they are. The browser dev server and gallery use mocks from `wall/src/bridge/devMocks/`, which must never reach a production build (`prod-check`). Add gallery states and fit checks as a new file in `wall/scripts/areas/`.
Audio levels, the horizon sound ripple, the Unwind tab and Watt the sheep are front end only (`wall/src/audio`, `wall/src/buddy`). The Zen place and Dream (`wall/src/zen`) are front end only too. The animated sky (`wall/src/backdrop`, WebGL, between the horizon's two canvases) can show on any page.

## Native side
`lib.rs` finds the window with `app_window` (label `wall2`). The window is borderless, fixed size, hidden at start, skipped in the taskbar, never always on top, and placed through Win32 in `src-tauri/src/wall2_window.rs` (not tao); it writes `wall2-placement.log`. One Tauri config: `src-tauri/tauri.conf.json`; one capability, `capabilities/wall2.json`.
Outside services (calendar, tasks, home feeds, speakers, lights, uploads, the stage pop-out) are called from Rust only; the web view never sees a token, join link or key. Addresses come from `feeds.json` and the other config files in the app config directory, never from the repository. Every write is checked against the last good read where a stale read could do harm, and commands that touch accounts refuse any window but `wall2`.
Meet's clear page (nothing in the next 24 hours) reads `wall2_meet_ahead`: only after a normal-pace read every calendar answered in full (`whole`), keys `a<gen>-<n>`, and an incomplete answer shows nothing new. Its rows read briefs with `preview: true`, which publishes no links (`docs/DEVELOPING.md`).
Task writes (`wall2_task_*`) send `expect_updated_at` so a stale edit is refused; checklist edits flip one bracket byte (`wall2_checklist.rs`, checked against `wall2_checklist_cases.json`). Speaker writes that could exceed volume 40 need `confirm`. Light brightness steps never go under their floor, and the native side refuses a step the last read says is out of range.
Music lights on Home (`src-tauri/src/wall2_musiclights.rs`, `wall/README.md`) read and change the home app's `/api/desk/music-lights` only: three built-in levels, on, Auto; presets are edited in the home app, never on the wall. A change needs the desk token and a private address. Turning the office Music sync on while music lights hold the Hue stream asks first (`wall/src/studio/lightsync/store.ts`).
Keyboard lights (`src-tauri/src/wall2_keyboard.rs`, `wall/src/studio/keyboard/`) send loudness numbers and beats to a separate light program on this PC only: loopback address, never audio, never the keyboard itself (`docs/DEVELOPING.md`, Keyboard lights).
YouTube Music search and Discover (`src-tauri/src/wall2_youtube/`) are anonymous reads with their own budgets, state files and off switches; when they break, the UI shows a stated line, and logs carry fixed words only.
`wall2_connections` (`wall2_feeds.rs`) reports nine booleans of which connectors are set up (tasks, home, agents, brief, calendar, sonos, keylights, share, stagepop), never an address or secret; unknown or a failed read means set up (store `wall/src/settings/connections.ts`). What hides when a connector is off: Work drops the Agents header, the LLM row and Due today (the deck rises); Home drops Moods, the network ring, Chores and Sound; Shelf drops the list card; Meet drops the Ask tab without brief, the Follow-ups tab without tasks (the whole switch when both are gone) and the brief Connect line without briefHelperUrl; the Home, Meet and Tasks rail keys hide when every connector their place shows is off (an open place then falls back to Work, and the call auto-switch never opens a hidden Meet); On Air's studio block keeps only the key lights row when keylights and home are both off; the prompter hides without stagepop; the Shelf Share link hides without share, while Tools keeps the share key section with a one-line setup note so the Connections link always lands.
The prompter box on On Air Live drives a browser add-on over a loopback WebSocket (`wall2_stagepop.rs`, `127.0.0.1:47231`, extension origin pinned, pairing token in Credential Manager shown once in Tools).

## Native features (Rust backend)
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
- **Focus Do Not Disturb** - the front end (`wall/src/focus/dnd.ts`) calls `enable_do_not_disturb` when
  the focus timer starts and `disable_do_not_disturb` on pause, reset, alarm and
  startup cleanup. At start it first calls `get_do_not_disturb` (reads the same
  WNF state; `null` when unreadable): if Do Not Disturb is already on, focus
  leaves it alone. A `wall2-focus-dnd` storage flag (`wall/src/focus/dnd.ts`) marks a Do Not Disturb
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

## Install origin and Location
`wall/src/settings/origin.ts` (imported first in `boot.tsx`) writes `wall2-install-origin` once: `legacy` when a `wall2-` or `wall.` key already existed, else `fresh`. It then runs the named steps in its `STEPS` list, each with its own `wall2-migrated-<id>` done marker. A step decides only from the origin marker, never from "are there keys now": an install from before a new default keeps what it showed, and only a fresh install gets the new default.
The Tools Location group (`wall/src/tools/LocationPanel.tsx`) searches towns through `wall2_place_search` (`src-tauri/src/wall2_place.rs`, Open-Meteo geocoding, the typed words only) and saves the place through `choosePlace` (`wall/src/settings/place.ts`), which also points the horizon's sun and the weather at it.
The Tools Unofficial extras group (`wall/src/tools/ExtrasPanel.tsx`) holds the four features that use a service against its terms: Spotify public page reads, YouTube as sound only, YouTube Music search and Discover. An install from before the group keeps them as they were; a fresh install starts all four off (step `extras-v1` writes the two web view keys, then `wall/src/settings/extras.ts` turns the two native switches off, because the native state files still read a missing file as on). Every YouTube Music search, health and Discover call goes through `beforeYtmCall` in `wall/src/music/youtube.ts`, so a fresh install sends nothing before that apply succeeds.

## Documentation
When a command, config file, frozen name or native rule changes, update `docs/DEVELOPING.md` and this file.
