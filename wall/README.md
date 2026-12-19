# Ridgeline front end

The web view of Ridgeline: Vite, React and strict TypeScript. How to run, test and build it is in `docs/DEVELOPING.md` at the
repository root. This file covers features whose behaviour is easier to read in one place than across their files.

## Music lights on Home

Music lights are the house Hue lights moving with what Music Assistant plays on Sonos. The home app runs the show; Ridgeline only
reads its state, flips it and links to its settings page.

**Where it shows.** A Lights pill at the end of the play row in Home's Sound card (beside play and pause, or Play Workday when
nothing plays). The pill has a switch; a click anywhere else on it opens the popup. It shows only when the home connector is set
up (`homeBaseUrl` in `feeds.json`) and the home app answers `GET /api/desk/music-lights`; an older home app without the route shows
nothing. While Home is on screen and the window is visible it reads every 5 seconds (`wall/src/home/musicLightsStore.ts`).

**The pill.** "Lights" with a bars icon while the show runs or the switch is off, "Waiting" with a dots icon while Auto waits for
music or for the Gaming Desk sync to end, and a warning icon when the music lights engine is down. The switch reads on whenever
music lights are on or Auto is armed.

**The switch.** On sends `{on: true}`: the show starts at once and takes the house Hue stream from the Gaming Desk sync if that was
running. Off sends `{on: false, auto: false}`: with Auto left on, the switch would still read on and the show would start again with
the next song.

**The popup.** The header switch (the same as the pill's), what the lights follow ("Following Night Drive, Neon Coast") or what they
wait for, the Ambient, Balanced and Spotlight levels with one line on each, "Start when Sonos plays" (Auto: turns on with the music,
off when it stops), More settings, and a note that the Gaming Desk sync pauses while this runs. The wall never edits presets: More
settings opens the home app's Music lights page (`{homeBaseUrl}/app/#/musiclights`) in the browser, and a custom preset chosen there
shows as "A custom preset from the home app is in use" with no level lit.

**Writes.** Every change goes through Rust (`wall2_music_lights_set` in `src-tauri/src/wall2_musiclights.rs`) as
`POST /api/desk/music-lights` with the desk token from Credential Manager, only to a loopback or tailnet address. Without a desk
token the switches stay visible but say "Add the desk token in Tools" instead of sending. Only the three built-in levels can be
sent from the wall. A read that started before a change finished never undoes it on screen.

**The Gaming Desk sync.** The house has one Hue entertainment stream. When music lights take it, the office Music sync chip shows
"Paused for house music lights" (a pause icon and its tip) instead of a failure. Turning Music sync on while music lights run asks
first; "Take it back" turns music lights off (Auto too) and then starts Music sync. Auto waiting for the desk never holds the
stream, so no question is asked then.

**Dev mocks.** `?mlights=absent|off|on|waiting|desk|down|outside|took|custom|notoken` and `?mlwrite=` (see
`wall/src/bridge/devMocks/musicLights.ts`); the default is `absent`, so other gallery states are unchanged. Gallery states and fit
checks are in `wall/scripts/areas/music-lights.mjs`.
