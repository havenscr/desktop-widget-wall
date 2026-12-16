# Widget Wall Desktop - Project Instructions

## Overview
**Widget Wall Desktop** is a Tauri-based desktop application that displays a personal dashboard with multiple widgets. It's designed for ultra-wide monitors (32:9 aspect ratio) and stays always-on-top when fullscreen.

**Owner:** Havens Consulting Inc.
**Origin:** Migrated from monolithic `unified-dashboard.html` (~6000+ lines) into modular Tauri app.

---

## Architecture

### Tech Stack
- **Tauri 2** - Rust backend with WebView2 (Windows)
- **Vite** - Dev server and build tool
- **Plain HTML/CSS/JS** - No frontend framework (intentional for simplicity)
- **Runtime component loading** - JavaScript fetch() loads widget HTML partials

### Why No Framework?
The original dashboard was pure HTML/CSS/JS. To minimize migration effort and maintain easy lift/shift capability, we kept it framework-free. Components are loaded via fetch() at runtime.

---

## Directory Structure

```
widget-wall-desktop/
├── src/
│   ├── index.html              # Vite entry point (loads from public/)
│   ├── auth-callback.html      # OAuth callback page
│   └── public/                 # ALL runtime assets (copied to dist/)
│       ├── scripts/
│       │   ├── main.js         # Component loader
│       │   │                   #   also defines window.dlog + ASSET_VERSION
│       │   │                   #   (= window.WW_BUILD, stamped per build by vite.config.ts)
│       │   ├── lib/            # Vendored libraries: msal-browser.min.js,
│       │   │                   #   three.min.js, pixi.min.js, poweraudio.js
│       │   │                   #   (visualizer libs lazy-loaded per mode)
│       │   └── widgets/        # Widget JavaScript modules
│       │       ├── visibility-manager.js  # isVisible (page + lock/display) + managedInterval()
│       │       ├── theme.js        # Theme switching (6 color schemes)
│       │       ├── clock.js        # Flip clock (minute-aligned updates)
│       │       ├── weather.js      # Open-Meteo API + skyline
│       │       ├── now-playing.js  # Windows media session display
│       │       ├── visualizer.js   # PowerAudio/MilkDrop/Circular modes
│       │       ├── twitch.js       # Twitch embed (smart widget pages)
│       │       ├── twitch-chat.js  # IRC chat client
│       │       ├── smart-widget.js # Twitch/YouTube page switcher
│       │       ├── countdown.js    # Countdown + focus timer
│       │       ├── calendar.js     # Microsoft Graph calendar + drive time
│       │       ├── inbox.js        # Microsoft Graph email
│       │       ├── microsoft-auth.js # MSAL token handling (HC + AE)
│       │       ├── system-stats.js # CPU/GPU/RAM/HD arcs
│       │       ├── claude-stats.js # Claude usage stats (widget hidden)
│       │       └── ...             # radio, skylines, recent-files, etc.
│       ├── widgets/            # HTML partials (loaded by main.js)
│       │   ├── clock.html
│       │   ├── weather.html
│       │   ├── countdown.html
│       │   ├── recent-files.html
│       │   ├── now-playing.html
│       │   ├── visualizer.html
│       │   ├── twitch.html
│       │   ├── system-stats.html
│       │   ├── calculator.html
│       │   ├── audio-mixer.html
│       │   ├── calendar.html
│       │   ├── inbox.html
│       │   ├── claude-stats.html
│       │   ├── reminders.html
│       │   ├── modals.html
│       │   └── settings-panel.html
│       ├── styles/             # CSS stylesheets
│       │   ├── themes.css      # Theme variables + body[data-perf] modes
│       │   ├── base.css        # Reset, grid layout, widget base styles
│       │   └── widgets.css     # Individual widget styles
│       └── assets/             # Static assets
│           ├── backgrounds/    # SVG backgrounds (mountains.svg)
│           ├── fonts/          # Vendored ATC clock fonts (woff2)
│           └── Sounds/         # Audio files (alarm, etc.)
├── src-tauri/
│   ├── Cargo.toml              # Rust dependencies (Tauri 2)
│   ├── tauri.conf.json         # Tauri v2 config (window settings, etc.)
│   ├── capabilities/
│   │   └── default.json        # Tauri v2 permissions for the main window
│   └── src/
│       ├── lib.rs              # Rust backend (commands, tray, run())
│       └── main.rs             # Thin binary entry calling the lib's run()
├── package.json
├── vite.config.ts
└── CLAUDE.md                   # This file
```

### Vite public folder

All CSS, JS, widget partials, and assets live under `src/public/`. Vite copies `public/` to `dist/` without processing, and widgets are loaded at runtime via `loadScript()` and `fetch()`, so anything placed in `src/styles/`, `src/scripts/`, `src/assets/`, or `src/widgets/` is silently left out of the build. Edit `src/public/scripts/widgets/*.js` and `src/public/widgets/*.html`.

---

## Grid Layout (5 columns x 3 rows)

```
┌─────────────┬──────────────┬─────────────┬───────────────┬──────────────┐
│ Clock       │ Countdown /  │ Now Playing │    Twitch     │ Inbox / Chat │
│─────────────│ Focus Timer  │             │ (smart pages) │              │
│             │──────────────│─────────────│───────────────│──────────────│
│  Weather    │              │             │ Audio │ Stats │              │
│             │ Recent Files │ Visualizer  │ Mixer │───────│   Calendar   │
│             │              │             │       │ Calc  │              │
└─────────────┴──────────────┴─────────────┴───────────────┴──────────────┘
```

Grid areas defined in `base.css` (grid-template-areas v9):
- `clockweather` - Flex column: clock (32%), weather (68%)
- `cardstack` - Flex column: countdown/focus timer (32%), recent-files (rest)
- `nowplaying-visualizer` - Flex column: now-playing (50%), visualizer (50%)
- `twitchstats` - Flex column: twitch smart widget (50%), stats/calc row (50%)
  with audio-mixer on the left and system-stats + calculator stacked right
- `calendarinbox` - Grid: inbox (top), calendar (bottom). Nav dots switch the
  column between Inbox / full Twitch chat / half chat views. The claude-stats
  widget lives here too but is `display: none` ("hidden for now")

---

## Component Loading Pattern

The `src/public/scripts/main.js` loader:
1. Fetches all widget HTML partials in parallel
2. Injects them into container divs (e.g., `#clock-container`)
3. Container divs use `display: contents` to be transparent to flex layout
4. After HTML loads, JS modules are loaded sequentially
5. Dispatches `dashboard-ready` event when complete

```javascript
// Example widget loading
await loadWidget('clock-container', 'widgets/clock.html');
```

---

## Key CSS Patterns

### Container Transparency
Container divs must use `display: contents` so they don't break flex layout:
```css
#clock-container,
#weather-container,
/* ... all containers ... */
{
  display: contents;
}
```

### Theme System
6 themes controlled via `data-theme` attribute on `<body>`:
- `pink` (default), `teal`, `sunset`, `midnight`, `emerald`, `rose`

Theme variables in `src/public/styles/themes.css`, toggle logic in `src/public/scripts/widgets/theme.js`.

Each theme sets `--accent-text`, a lighter step of its accent for text and
small glyphs (emerald, midnight and rose accents measure under 3:1 on the
glass). Fills, borders and rings keep `--accent-primary`. `--text-muted` (0.68)
and `--text-secondary` (0.8) are sized to clear WCAG AA 4.5:1 on the top row.

### Background
SVG background (`mountains.svg`) uses CSS filters for theme reactivity:
```css
body::before {
  background-image: url('../assets/backgrounds/mountains.svg');
  filter: hue-rotate(var(--bg-hue-rotate)) saturate(...) brightness(...);
}
```

The sky in the top half of `mountains.svg` is near-white, which `hue-rotate`
cannot tint, so `body::after` carries the theme color there: an
`--accent-primary-rgb` gradient over a top-weighted dark gradient. Without it
every theme sampled the same grey behind the top row. `body.custom-bg::after`
keeps a much lighter version for custom images.

---

## Tauri Integration

### Window Config (`tauri.conf.json`)
- `alwaysOnTop: true` - Stays above other windows
- `transparent: false` - Solid background
- `fullscreen: false` - Can be toggled
- `decorations: true` - Has title bar

### Native Features (Rust backend)
Features requiring system access are implemented in Rust:
- **Recent files** - File system access
- **Audio mixer** - System audio control
- **System stats** - CPU/GPU/RAM/disk. All user-mode, no kernel driver and no
  second process: `sysinfo` for CPU/RAM/disk, NVML (NVIDIA's user-mode library,
  ships with the driver) for GPU with the PDH `\GPU Engine(*engtype_3D)` counter
  as the vendor-agnostic fallback. This replaced a LibreHardwareMonitor HTTP
  poll on `localhost:8085`; LHM's ring-0 driver polls SMBus/EC sensors the
  widget never read, and that is a known cause of system-wide DPC latency
  spikes. Do not reintroduce it.
- **Focus Do Not Disturb** - `countdown.js` calls `enable_do_not_disturb` when
  the focus timer starts and `disable_do_not_disturb` on pause, reset, alarm and
  startup cleanup. At start it first calls `get_do_not_disturb` (reads the same
  WNF state; `null` when unreadable): if Do Not Disturb is already on, focus
  leaves it alone. A `focus-dnd-active` localStorage flag marks a Do Not Disturb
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
  `visibility-manager.js` folds `display-state` into `isVisible()` and notifies
  only on a real change.

These won't work in browser preview - only in Tauri app.

---

## Development Commands

```bash
# Dev mode (browser preview only - no native features)
npm run dev

# Dev mode with Tauri (full app with native features)
npm run tauri dev

# Build production .exe
npm run tauri build
```

Build outputs:
- `src-tauri/target/release/widget-wall-desktop.exe`
- `src-tauri/target/release/bundle/msi/Widget Wall_<version>_x64_en-US.msi`
- `src-tauri/target/release/bundle/nsis/Widget Wall_<version>_x64-setup.exe`

CI: `.github/workflows/build-windows.yml` builds all of the above on a Windows
runner for every push and uploads them as the `widget-wall-windows` artifact
on the Actions run page - no local toolchain needed.

---

## Common Issues & Fixes

### Port 1420 already in use
Kill the process:
```bash
netstat -ano | findstr :1420
taskkill //PID <PID> //F
```

### Widgets not sized correctly
Check that container divs have `display: contents` in CSS.

### Background not showing
Verify path: `url('../assets/backgrounds/mountains.svg')` (not `../assets/mountains.svg`).

### Theme toggle not working
Ensure only ONE element has `id="theme-toggle"` (not duplicated in settings-panel.html).

---

## Widget Development

### Adding a New Widget

1. Create `src/public/widgets/new-widget.html` with structure:
```html
<div class="widget widget-newwidget">
  <div class="widget-header">WIDGET NAME</div>
  <div class="widget-content">
    <!-- content -->
  </div>
</div>
```

2. Add container to `index.html` in appropriate grid area:
```html
<div id="new-widget-container"></div>
```

3. Add container to `display: contents` list in `base.css`

4. Add styles to `widgets.css`

5. Create `src/public/scripts/widgets/new-widget.js` if JS logic needed

6. Register in `src/public/scripts/main.js`:
```javascript
// In widgetConfig array:
{ container: 'new-widget-container', path: 'widgets/new-widget.html' },

// In widgetScripts array (if JS needed):
'scripts/widgets/new-widget.js',
```

---

## Settings Panel

The settings panel (`settings-panel.html`) provides configuration for:
- HC account: Azure client ID, sign-in, connection status
- AE account: Azure client ID, sign-in, connection status (AE inbox)
- Twitch: default channel, show widget, video mode, HLS worker URL, chat mode, emote channels
- Media sources: additional YouTube videos
- Countdown: event title, target date
- Claude Stats: data source, show widget
- Visualizer: default mode
- Startup window: target monitor, width, height
- Background: image source, custom SVG upload
- Theme cycling: auto cycle, transition mode, interval
- Visualizer colors: `now-playing.js` publishes the album-art palette
  (`window.nowPlayingPalette` plus a `nowplaying-colors` event, null when there is
  no art, grey art or radio) and `visualizer.js` `getThemeColors` prefers it over
  the theme colors. No setting; it is always on.
- Meeting ring: `calendar.js` `scheduleMeetingRing` pulses the next-meeting card
  5 minutes before start and goes urgent (one sound) at 1 minute, using one-shot
  timeouts recomputed on every `updateCalendarInfo`. The card, ring and
  leave-by alerts skip declined meetings (`pickCardEvents`; the Graph `$select`
  includes `responseStatus`), while the month grid and day list still show
  them. Sign-out (`showPlaceholder`) resets the card and clears the ring timers. Styles sit after the
  `.leave-alert-*` rules in `widgets.css` and honor reduced motion and
  `body[data-perf="off"]`.
- Performance mode (Glass Blur: Full/Lite/Off) - sets `body[data-perf]`, which
  `themes.css` uses to scale back the always-on widget backdrop blur (the
  dashboard's biggest standing GPU cost). Full is 6px, Lite 3px, Off 0px.
  Defaults to Off: on the built-in background Full and Off differ by under 1
  level on average. `migratePerfModeDefault` in `main.js` moves a saved 'full'
  (or missing) value to 'off' once when the built-in background is in use
  (marker `wwd-perf-off-migrated`), so a later explicit Full sticks.
  "Off" also disables the infinite weather/indicator animations, the
  `filter: blur()` layers, and the hardcoded-radius backdrop filters, since
  `--glass-blur` alone never reached those. JS that sets `backdrop-filter`
  inline must clamp to the current mode (see `applyIrcBackground` in
  `inbox.js`); an inline `!important` otherwise outranks every stylesheet rule
  and silently opts that element out of the setting.
- Debug Logging (default off) - gates `window.dlog()`, which the per-poll
  widget status logs route through; errors/warnings always print
- Location services: Google Maps API key, home address, leave notifications

Settings are persisted to `localStorage`.

---

## Wall 2

A second front end, "Wall 2" (Vite, React, TypeScript), lives in `wall/`, built as
its own Tauri app (`src-tauri/tauri.wall2.conf.json`). Do not mix it with `src/`.
Its horizon (`wall/src/horizon/`) is a hand-tuned canvas renderer: keep its maths
and constants as they are. Run, test, build and review hook: `wall/README.md`.
Audio levels, the horizon sound ripple, the Unwind tab and Watt the sheep are front end only (`wall/src/audio`, `wall/src/buddy`).
The Zen place and Dream (`wall/src/zen`) are front end only too; Zen draws the horizon on the Unwind camera with the ridge following the breath, and Dream fades it to black. Zen has three modes, Breath, Sundown (a sky wind down, with an optional, default off, stepping of the Office lights) and Summit (the focus timer as a lantern climbing to The Brothers; leaving Zen never stops the timer).
The animated sky (`wall/src/backdrop`, a WebGL layer between the horizon's two canvases, set in Tools, Display, Sky) is front end only and can show on any page.
`lib.rs` finds the window with `app_window` (labels `main` and `wall2`); behaviour
only the old app has (fullscreen toggle, monitor 2 placement) must stay on `MAIN_LABEL`.
Wall 2 is placed through Win32 in `src-tauri/src/wall2_window.rs` (not tao) and writes `wall2-placement.log`; see `wall/README.md`.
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

## Fingerprinting

All HTML files should include Analytic Endeavors fingerprinting per parent project CLAUDE.md. Use code `WWD` (Widget Wall Desktop) for fingerprints.

---

## Important Reminders

1. **No frameworks** - Keep it plain HTML/CSS/JS for easy maintenance
2. **display: contents** - Always add to new container IDs
3. **Theme compatibility** - Test all 6 themes when making visual changes
4. **Mobile not supported** - This is a desktop-only 32:9 dashboard
5. **Browser vs Tauri** - Native features only work in Tauri app
6. **Update documentation** - When adding or changing features, update relevant documentation files (README.md, CLAUDE.md, inline code comments) to reflect the changes
