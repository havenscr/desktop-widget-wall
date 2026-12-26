# Developing Ridgeline

Ridgeline is a Tauri 2 desktop app for Windows 10 and 11 (x64) that shows a dashboard on a
wide strip display (design size 2560 by 720). The front end is Vite, React and strict
TypeScript in `wall/`; the native side is Rust in `src-tauri/`. This guide is for
contributors. Every connector to an outside service is optional and stays hidden or says
"Not set up" until its config exists.

## Prerequisites

- Node 22 or newer and npm. This is all the web side needs.
- For the native side: Rust (rustup, stable) and, to build installers, Windows with the
  usual MSVC toolchain and WebView2. CI does the Windows build, so you rarely need it locally.
- To run the Rust tests on Linux, the Tauri system libraries (Debian or Ubuntu names):
  webkit2gtk 4.1, GTK 3, libsoup 3, appindicator, librsvg, OpenSSL, D-Bus, libxdo, ALSA and
  pkg-config. Windows-only code is gated with `#[cfg(windows)]` and has plain stubs off
  Windows, so a Linux build exists only to run tests.
- Optional, for the screenshot scripts: a Chromium or chrome-headless-shell binary, named by
  the `WALL_CHROME` environment variable.

## Run

From the repository root:

```bash
npm ci                        # root: the Tauri CLI
npm --prefix wall ci          # front end dependencies
npm --prefix wall run dev     # browser dev server, http://localhost:1421
npm run dev                   # the full app: tauri dev (starts the same Vite server)
```

In a browser there is no Tauri. `wall/src/bridge/tauri.ts` answers `invoke` from a table of
mocks (`wall/src/bridge/devMocks/`); an unknown command rejects with a clear error. Inside
Tauri, `invoke` calls the real Rust command. Native features (audio capture, window
placement, Credential Manager, media sessions) only work in the Tauri app.

## Test

CI runs these on every pull request and every push to main
(`.github/workflows/build-windows.yml`). Run them before you push:

```bash
npm --prefix wall run typecheck                      # tsc --noEmit
npm --prefix wall test -- --maxWorkers=8 --testTimeout=90000    # unit tests (jsdom)
npm --prefix wall run build                          # type check, then vite build into wall/dist
npm --prefix wall run prod-check                     # fails if mock code is in the production bundle
cargo test --manifest-path src-tauri/Cargo.toml      # Rust tests
```

- The Rust tests need `wall/dist` to exist (the Tauri context macro reads `frontendDist`).
  Run the web build first, or create `wall/dist/index.html` as an empty stub.
- CI also fails a pull request that adds two file names differing only by case (Windows
  resolves paths without regard to case).
- Some Rust tests and front end tests read `src-tauri/src/lib.rs` as text and expect code to
  stay where it is (see `wall2_media.rs`, `wall2_lightsync/mod.rs`, and tests under
  `wall/src`). Do not move code out of `lib.rs` without running them.
- `python3 -m unittest discover -s scripts/tests` runs the privacy scanner's own tests.
- Tests sit next to the code as `*.test.ts(x)`; Rust tests are in each module.

## Build an installer

- In CI: every push to main (and a hand run of "Build Windows installer", Actions, Run
  workflow) builds the exe, MSI and NSIS installer and uploads them as the `ridgeline-windows`
  artifact (kept 14 days). Pull requests only validate.
- Locally on Windows: `npm run build` (that is `tauri build`). Outputs:
  - `src-tauri/target/release/widget-wall-desktop.exe`
  - `src-tauri/target/release/bundle/msi/Ridgeline_<version>_x64_en-US.msi`
  - `src-tauri/target/release/bundle/nsis/Ridgeline_<version>_x64-setup.exe`

## Make a release

`.github/workflows/release.yml` builds a version tag once on Windows and publishes it after an
approval. A release has two files, the setup file and `SHA256SUMS.txt`; there is no MSI.

1. Set the new version in `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, `package.json` and
   `wall/package.json`, and in the three lock files, and add a `## <version>` section to `CHANGELOG.md`.
   `node scripts/release-check.mjs` names what differs (a unit test runs it on every pull request).
2. After the merge, try it: Actions, Release, Run workflow. A run by hand is a dry run (check, build and
   scan). Its setup file is in the `release-files` artifact; nothing is signed, drafted or published.
   The repository is public, so anyone signed in to GitHub can download the files of a dry run, and
   of a tag run before the approval. The `discard` job deletes them when the scan does not pass; run
   all jobs again after that, not the scan alone.
3. Push the tag, `v<version>`, on that commit of `main`. The run checks, builds, scans, signs a build
   record and makes a draft release, then waits.
4. Look at the draft, then approve the `release` environment in the run. The last job downloads the
   draft's files, compares them with the build's checksums, checks that the tag still points at the
   same commit on `main`, and publishes with the notes from `CHANGELOG.md`: an edit of the draft's
   text is not kept. To make the draft again, delete it and run the `draft` job again.

To check a downloaded setup file: `gh attestation verify <file> --repo <owner>/<repository>`.

The repository needs these settings:

- An environment named `release`: the owner as the only required reviewer, "Allow administrators to
  bypass configured protection rules" off, "Prevent self-review" off (the owner also pushes the tag),
  deployment limited to tags `v*.*.*`. Without the reviewer, or with the bypass on, a tag run stops
  before the build; the last job also needs an approval by the owner's own account.
- A tag rule for `v*` that lets only the owner create a tag and lets nobody move or delete one.
- The secret `AE_LEAK_DENYLIST_B64` and the variable `AE_LEAK_DENYLIST_SHA256`
  ([PRIVACY-CHECKS.md](PRIVACY-CHECKS.md)). A tag run fails without them; a dry run only warns.
- Immutable releases on, so nobody can change the files or the tag of a published release.

**Upgrades.** `src-tauri/ridgeline-installer-hooks.nsh` makes an upgrade skip Tauri's "Already
Installed" page, whose default choice runs the old uninstaller; that would delete the start at
sign-in entry and offer to delete the app data. An upgrade into another folder installs there first
and removes the old copy only after that. It relies on the installer template of the Tauri
CLI in `package-lock.json`, so read the note at the top of the file when you update the CLI.

## Mock gallery, review knobs and fit checks

The dev server (and only the dev server; `prod-check` enforces it) registers mock data for
every native command, so any screen can be put in any state from the URL.

- **Review hook:** `http://localhost:1421/?hz=<place>&at=<ISO time with offset>` freezes the
  clock at that time, jumps to the place (`work`, `home` or `unwind`) and draws one still
  frame. Use `Z` or an offset such as `%2B01:00` (a bare time is read in local time).
- **URL knobs:** each mock module in `wall/src/bridge/devMocks/` documents its own query
  parameters in its header comment (for example `?agents=`, `?tasks=`, `?meet=`, `?home=`,
  `?weather=`, `?long=1` for the longest strings). `devMocks/gallery.ts` lists the
  general state knobs (`screen`, `tasks`, `meet`, `home`, `net`, `moods`, `media`, `box`,
  `pc`, `usage`, `weather`, `focus`, `clock`).
- **State gallery:** `WALL_CHROME=/path/to/chrome npm --prefix wall run gallery` renders
  every screen in sparse, typical, heavy and broken data states at 2560 by 720 and writes
  PNG stills, `index.html` and `manifest.json` into `wall/.gallery/` (ignored by git). It
  exits non-zero if a state fails to render or throws a page error. `-- --list` prints the
  states; `-- --only=<text>` renders matching ones.
- **Fit checks:** `WALL_CHROME=... npm --prefix wall run fit-check` builds a development
  bundle and measures layout in a real browser: nothing scrolls, sticks out of its
  container or overlaps, text meets its size and contrast floor. `-- --area=<name>` runs
  one area; `-- --self-test` runs deliberate breaks that must each fail. Other scripts:
  `fit:home`, `echo-calm`, `sky-proof`, `chrome-run-test`. jsdom has no layout, so unit tests
  cannot cover this, and CI does not run it.
- **Areas:** new gallery states, fit variants and rules go in one file under
  `wall/scripts/areas/`; both scripts discover files there. See
  `wall/scripts/areas/README.md` for the interface.
- **Page layout area:** `-- --area=page-layout` opens all eight tabs in their main states and
  holds them to one grid: outer edges at x 124 and 2540, columns from y 20 and cards from y 24,
  gaps from one list, card headings on one line, no words cut or run into words or icons, no
  corner, border or focus ring cut. `FIRST` names the first-row cards each state must have, and
  `signs` what only that state shows, so a card that is gone or a state that did not switch on
  fails. A new state needs a line in both. A fault that stands on purpose is a line with its
  reason in `STANDS`.
- **Shared sheet:** corners (`--r-*`), text sizes (`--fs-*`) and the white, cyan and ink shades
  come from `wall/src/styles/tokens.css`. `wall/src/styles/sheet.test.ts` fails on a plain number;
  an exception is a line with its reason in that file.
- **Browser time limit:** the one-shot browser runs stop after 45 s (90 s for `fit:home`,
  240 s for `echo-calm`) and retry; `WALL_CHROME_LIMIT_MS` replaces the limit.

## Privacy checks

This repository is public and an automated gate scans every pull request and push to main
for secrets, personal paths, addresses, hosts and ids. Never commit a real address, token,
tenant id or hostname; use `example.com` and `192.0.2.x` in tests and docs. Details, the
pre-push hook and how to clear a false positive are in
[PRIVACY-CHECKS.md](PRIVACY-CHECKS.md).

## Architecture in brief

**Front end (`wall/src/`).** One fixed design surface, 2560 by 720 design pixels, scaled to
the window by `stage/fitScale.ts` and `stage/Stage.tsx` (lay everything out in design
pixels). The rail (`rail/Rail.tsx`, state in `state/places.ts`) switches between places:
Work, Home, Unwind, Meet, On Air, Shelf, Zen and Tools. Behind the content is the horizon
(`horizon/`), a hand-tuned canvas renderer: keep its maths and constants as they are. Other
folders hold one feature each (`tasks`, `meet`, `unwind`, `onair`, `shelf`, `focus`,
`audio`, `zen`, `backdrop`, `weather`, ...). State lives in small zustand stores next to
the feature. Fonts and tokens are in `styles/` and `assets/fonts/` (with their licences).

**Native bridge.** `wall/src/bridge/tauri.ts` is the only door to Rust: typed wrappers call
`invoke`, listen to events, and fall back to dev mocks in a browser. Rust commands are named
`wall2_*` and live in `src-tauri/src/wall2_*.rs` (and folders such as `wall2_meet/`,
`wall2_youtube/`), registered in `lib.rs`. Commands that touch accounts refuse any window
but `wall2`. The window gets a narrow capability, `src-tauri/capabilities/wall2.json`.

**Rust rules that matter.**
- Tokens and secrets live in Rust and Windows Credential Manager (targets under
  `WidgetWall2/`); the web view never sees a token, a join link or a key.
- Outside calls are made from Rust (the services refuse cross-origin web view calls), with
  short time limits and capped answer sizes. Logs carry fixed words, never content.
- Audio capture is WASAPI loopback via `cpal` into a lock-free ring (never a `Mutex`), and
  levels are pushed on the `audio-levels` event, not polled.
- System stats are user-mode only (`sysinfo`, NVML, a PDH counter). Do not add a kernel
  driver or a second process.
- `display_watch.rs` hides the web view on lock, display off or disconnect and emits
  `display-state`; the front end folds that into its visibility.

**Feature notes.** `wall/README.md` describes features whose behaviour spans several files (music lights on Home).

**Config and state files.** All optional. Ridgeline reads and writes these in the app config
directory for the identifier (`%APPDATA%\com.havens-consulting.widget-wall2\` on Windows),
re-read on use:

| File | Purpose |
|---|---|
| `feeds.json` | Service addresses: `tasksBaseUrl` (https), `homeBaseUrl`, `sonosBaseUrl`, `omniHelperUrl` (https), `briefHelperUrl`, `homeSecurityUrl` (https), `shareBaseUrl` (https; the share service for Shelf Share link, files go to `<base>/api/share` and a link is accepted only under `<base>/s/`; only a key saved before this setting, with `feeds.json` readable and no `shareBaseUrl` property at all, keeps the old address; a key saved while the setting is set gets a `share-key.json` marker beside `feeds.json` and never uses it, a new key cannot be saved without the setting, and any unreadable or invalid `feeds.json` refuses the upload). Each is scheme, host and optional port only (the last may have a path). Optional `homeScenes`: up to three `{"id": "movie_mode", "label": "Movie Mode"}` routine cards after the home moods (ids `a-z0-9_` with an underscore, so they never shadow a mood id; missing key: the three built-in scenes; not an array: none). |
| `meet.json` | Calendar accounts for the Meet place (see below). |
| `keys.json` | The key deck. |
| `keylights.json` | Key light and light sync settings. |
| `youtube.json`, `youtube-post.json` | YouTube client settings, and the client file for posting. |
| `onair-channel.json`, `onair-stagepop.json`, `onair-post-budget.json` | On Air channel choice, stage pop-out settings, and the daily post budget. |
| `spotify.json` | Spotify client settings (see below). |
| `meet-dnd.json` | Meeting Do Not Disturb state. |
| `yt-mood.json`, `yt-played.json` | Saved YouTube mood and played history. |
| `yt-music-search.json`, `yt-music-discover.json`, `yt-music-discover-last.json` | YouTube Music search and Discover budgets, state and last shelves. |

Not in that folder: `custom-layouts.json` and `applied-layouts.json` are PowerToys FancyZones
files that Ridgeline only reads, from `%LOCALAPPDATA%\Microsoft\PowerToys\FancyZones`
(`wall2_zones.rs`). Settings are not a file: they live in web view localStorage
(`wall/src/settings/settings.ts`, key `wall2-settings`).

**Logs** are written to Tauri's log folder (`app_log_dir()`, `%LOCALAPPDATA%\com.havens-consulting.widget-wall2\logs`),
not beside the config: `wall2-placement.log`, `wall2-meet.log`, `wall2-outlook.log`,
`wall2-spotify.log`, `wall2-youtube.log`, `wall2-signals.log`, `wall2-sonos.log`,
`wall2-media.log`, `wall2-weather.log`, `wall2-keylights.log`.

A missing file or key means that card shows "Not set up", quietly; a malformed address shows
the card as unavailable. Features that need an outside service stay hidden or inert until their
config exists, so a fresh install runs with nothing configured. Add new connectors the same
way: no default address, no secret in the repository.

## Keyboard lights

`keyboardLightsUrl` in `feeds.json` points at a light program on the same PC, loopback only (`http://127.0.0.1:<port>`,
port 1024 or higher; anything else counts as not set up, and the Keyboard chip stays hidden). The wall never talks to a
keyboard itself and ships no such program. What `src-tauri/src/wall2_keyboard.rs` expects of it:

- `GET /about`: `keys` (x, y, width of each key), `routines` and `music` (lists of id, name, one line).
- `GET /state`: `look`, `palette`, `music`, `speed`, `tone`, `eggs_on`, `playing`, `paused`, `problem`, `frame` (one hue,
  saturation, brightness triple per key, 0 to 255). Optional: `hits`, for each music effect a list of id, name, on (null
  when it has no switch) and sensitivity (0 to 100, 50 is the usual), and `hearing`, how strong each of those is in the
  sound now (0 to 1). Without `hits` the card shows no hit settings.
- For the Keyboard page in Tools, all optional (the page leaves out what is missing). `GET /about`: `palettes` (id, name,
  colors), `options` (for each look, music effect and key effect a list of id, name, kind (`color`, `range` or `switch`),
  usual value, and for a range its lowest, highest and step), `eggs` (the key effects: id, name, one line, whether it can
  be tried, and a few words for one without settings) and `eggs_note`. `GET /state`: `bright` and `depth` (0 to 1), `eggs`
  (on or off by id) and `options` (the values, by look or effect).
- `POST /set`: one changed choice as JSON. A hit setting is `{ "opt": [effect, setting, value] }`, where the setting is the
  hit's id for its switch, and that id with `_sens` for its sensitivity (`sens` for an effect with one slider). Any other
  setting goes the same way, a color as `#rrggbb`. A key effect goes as `{ "eggs": { id: true or false } }`.
- `POST /music`: `{ "bands": [32 numbers, 0 to 255, or none for silence], "beat": milliseconds since the beat, or null }`,
  once per audio frame (about 30 a second), and twice a second in silence. The program goes back to its normal look by
  itself when these stop, so the wall has nothing to undo after a lock or a crash.

The Keyboard switch starts a session of its own; Music sync starts one that ends with it (`follow`), unless the
`wall2-keyboard-with-sync` key is `off`. Mocks: `?kb=off`, `on`, `down`, `paused`, and
`?kbhits=none` for a program without hit settings and without what the Tools page needs. `?kblook=<id>` and
`?kbmusic=<id>` pick what it starts with, and `?tools=keyboard` opens the page. The program finds snare and highs in the bands itself; the beat is the kick.

## Calendar (meet.json)

`wall2_connections` (Rust, `wall2_feeds.rs`) reports nine booleans (tasks, home, agents, brief, calendar, sonos, keylights, share, stagepop) of what is set up, from the files above and the share key and pairing token credentials; never an address or a secret. Present means set up, not valid, and unknown (before the first read, a failed read, a failed credential read) means set up. The store is `wall/src/settings/connections.ts`; nothing hides on it yet.


`meet.json` sits next to `feeds.json`. It holds no secrets (tokens stay in Credential
Manager). The reader is `parse_config` in `src-tauri/src/wall2_meet/mod.rs`.

When every calendar answered and nothing is in the next 24 hours, Meet asks `wall2_meet_ahead`
for the next day with meetings, up to 7 days ahead (`wall/src/meet/useNextDay.ts`). It follows
reads at the normal pace only, never the fast retry. An answer that is not complete, or a failed
read, leaves the plain empty page: never say a day is free for an account that did not answer.
The next-meetings answer carries `whole`, true only when every account gave its full list; the
ahead read is asked for only then, and a later read that is not whole, a sign-in or a sign-out
ends the held answer. "Nothing in the next 7 days" also ends when the local date changes. An
event of 24 hours or more never makes a meeting day, all-day flag or not.
The rows ask `wall2_meet_brief` with `preview: true`: a preview publishes no links, and the
native side keeps links per meeting, so one read never breaks another open brief.
On a clear day the right card opens on Follow-ups when some wait, else on Ask when nothing is
ahead. It goes away only with nothing ahead, no brief connector and no follow-up waiting; the
page marks that state with `.meet-no-right`, the one exception in the fit check's right edge rule.
With nothing for 7 days the card is as tall as what it holds (`data-bare` on `.meet-body`): Ask is
its tabs and its field until its thread has an entry (`data-talk`), then the full height. A tab
pressed, or words typed in Ask, count for the whole visit to Meet; leaving Meet drops the words.
Its keys start with `a`, apart from the next-meetings and day keys. `wall2_meet_new_meeting`
opens Teams on a new meeting and takes no arguments. Mocks: `?meet=ahead`, `ahead1`, `ahead9`,
`aheadnone`, `aheadfail`, `mixednone`, with `?brief=ahead` and `?followups=5`.

```json
{
  "openIn": "desktop",
  "accounts": [
    { "id": "work", "label": "Work", "clientId": "00000000-0000-0000-0000-000000000000" },
    { "id": "second", "label": "Second", "clientId": "00000000-0000-0000-0000-000000000000", "tenant": "common" }
  ]
}
```

- `accounts`: one or two entries (none means "Not set up"; more than two is invalid).
- `id`: 1 to 16 characters of `a-z` and `0-9`, unique. `label`: 1 to 16 printable characters,
  no leading or trailing space. `clientId`: the application (client) ID, a GUID, of your own
  app registration.
- `tenant` (optional): `common` (default), `organizations`, `consumers` or a tenant GUID.
- `teamsClientId` and `teamsTenant` (optional, per account): a second app registration used
  only for Teams actions. `teamsClientId` is a GUID different from `clientId`;
  `teamsTenant` takes the same values as `tenant` and follows the account's tenant when left out. Without `teamsClientId` there are
  no Teams actions.
- `openIn` (optional): `desktop` (default, classic Outlook when usable) or `browser`. An
  unknown value keeps the default and is reported in Tools.
- A missing file shows "Not set up". An invalid one shows "Not set up" with a note; the native
  side reports `invalid-config` and never echoes the file.

## Spotify (spotify.json)

`spotify.json` sits next to `feeds.json`. Make an app in the Spotify developer dashboard and add the redirect
address `http://127.0.0.1:8898/callback` to it. There is no client secret.

```json
{ "clientId": "<your client ID>" }
```

- `clientId`: the app's client ID, 32 hex characters.
- `redirectPort` (optional): 1024 to 65535, default 8898. The redirect address must use the same port.
- A missing or invalid file shows "Not set up". Sign in under Tools, Accounts.

## Frozen names: never rename

Renaming any of these strands users' saved settings and sign-ins, so they are fixed even
where they look out of date ("Wall 2" is the old code name; the product is Ridgeline).

- App identifier `com.havens-consulting.widget-wall2`, product name `Ridgeline`, Cargo
  package and binary `widget-wall-desktop`.
- Window label `wall2` (and capability `wall2.json`).
- Credential Manager targets starting `WidgetWall2/`.
- Storage keys starting `wall2-`, `wall2.`, `wall.` or `wall-` (localStorage and similar).
- Every file name the native code reads or writes in the config, data and log folders (the
  tables above). The FancyZones files are PowerToys' own names.
- Rust command and module names (`wall2_*`) and the front end folder `wall/`.
- Posting slot ids `ae`, `hc` and `personal` (their display names may change; the ids may not).
- `bundle.windows.wix.upgradeCode` and `bundle.windows.nsis.installerHooks`
  (`src-tauri/ridgeline-installer-hooks.nsh`) in `tauri.conf.json`. They make a new installer
  upgrade an existing install (and replace one made under the older app name) instead of adding
  a second app beside it. Changing either installs a duplicate.
- Loopback pairing for the stage pop-out add-on (`127.0.0.1:47231`, origin pinned).

## Conventions

- Keep changes small and in the style of the surrounding code; reuse existing helpers.
- Put new gallery and fit-check coverage in a new `wall/scripts/areas/` file.
- Update this guide when a command, config file or frozen name changes.
