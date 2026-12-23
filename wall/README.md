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

## The Library on Watch: one search box

The Watch card searches in its own width. The button beside its picture size switch opens the Library, the big panel, on the same
words and the same results; nothing is searched again. Closing the Library with results on show leaves the card on them.

**The box.** "Search your list and YouTube". Typed words narrow the saved items at once. Enter, or the "Search YouTube for" row
under them, runs the search the card runs (`runWatchSearch` in `searchStore.ts`; both show one shared result). A pasted link is saved,
never searched; its name field opens in the panel when its row is on show, never in the card behind. Other words take the old results away, and the emptied box shows the whole list again.

**The results.** One list that scrolls down (`LibraryResults.tsx`): SAVED with its first row and "Show all", then ON YOUTUBE with
videos, playlists, YouTube Music and the channel. A pill jumps to a section and shows only when that section is there. The sort at the
top is for the saved items, the one beside ON YOUTUBE for the videos. A pick in the rail narrows the saved items only. Large pictures
stand four across; the small and list views are two columns.

**The history.** A press on the empty box, or the Down key in it, opens Played and Searched under it (`HistoryPanel.tsx`). Focus
alone does not. It opens on Searched each time. Typing narrows Searched and closes Played. An offer or an error under the box
stays, and the history stands below it.

**The focus.** A control that leaves the page with the focus never drops it out of the panel (`useFocusInside.ts`), so Escape and
Tab keep working.

**Pages.** A channel and a playlist's songs open inside the panel; Back returns to the same place. Escape closes only what is on
top: a menu, the history, the words in a channel's box, a page, then the panel. A channel's page is described below.

**Scrolling.** Every list in the panel comes to rest with a whole row at its top, and its foot fades while more is below
(`useSettle.ts`).

**Dev mocks.** `?watch=mock&wlist=many&wsearch=7&whist=34`, with `wmix=`, `ytm=` and `ytlib=` for what the search answers. Gallery
states and fit checks are in `wall/scripts/areas/watch-library-search.mjs`.

## A channel's page on Watch

A channel opens in the small card (`ChannelPage.tsx`) or in the big panel (`ChannelPanel.tsx`). Both show the same videos from one
shared place, so going wide and back reads nothing twice.

**The reads.** `channelBrowse.ts` holds what was read for each channel. The feed's newest 15 show at once. Signed in, the channel's
uploads playlist then takes over in the same places, and its next page is read only when the last rows come near. A page costs
2 quota units, so nothing is read ahead, and reading stops at the newest 500. Private and removed videos are left out. A page that
fails keeps what is on show and puts a Retry at the end, the first page too, under the feed's 15. Signed out the page keeps the feed's
15. Signing out drops what the sign-in read, and signing in reads it afresh; the sign-in is asked for once as Tools closes.

**The order and the view.** Newest, Oldest, Most watched and Longest; list, small or large pictures. The card and the panel share
both, saved under `wall2-watch-channel-view` (`channelView.ts`), apart from the list's own. Any order but Newest needs the rest of
the videos: a quiet line counts them ("Reading 150 of 340"), and the reading stops when the page closes or Newest comes back. Past 500
the line says "Of the newest 500". Videos with no known views or length go last. Signed out there are no view counts, so Most watched
is not offered.

**The card.** The view switch and the expand button stand where they do on the list; the order stands at the end of the tabs. Expand
opens the panel on the same channel, tab, order and view, and closing the panel leaves the card where it was. The card and the panel
keep their pages apart (`page` and `libPage` in `searchStore.ts`), and under the open panel the card reads nothing on.

**The panel.** Back names where it goes ("Library" or "Results"). The box searches this channel's videos only, by name: typing
narrows them and starts reading the rest, Enter sends nothing to YouTube, and a pasted link is saved to the list with the channel left open. While there
are words, the line above the videos leads with the matches ("26 of all 338 videos", "4 found, reading 150 of 340"). The left side
has the channel, its video count and its playlists. A picked playlist shows its videos in the same views, with Play all and the menu
to save or pin it above them.

**Dev mocks.** `wchanpage=` (states listed at the top of `wall/src/bridge/devMocks/youtube.ts`; the videos are in `channelPage.ts`
beside it). Gallery states and fit checks are in `wall/scripts/areas/watch-channel-page.mjs` and `watch-channel-panel.mjs`.
