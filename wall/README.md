# Ridgeline

Ridgeline is the next front end for Widget Wall. It was called "Wall 2" while it
was built, and some file, folder and code names (`wall/`, `wall2_*.rs`, the window
label `wall2`, the app identifier) keep that name on purpose. It lives beside the
existing app (`src/`, untouched) and is built with Vite, React and TypeScript
(strict). It runs in a plain browser for development and inside Tauri as a second
app, "Ridgeline". So far: a scaled stage, the live horizon, a left rail with
Work, Home and Unwind and below them Meet, On air, Shelf, Zen, Tools, a clock, the Work tab basics (weather, music, focus timer), a task
card, a network tile and mood buttons on Home, the Unwind tab with Watt the sheep, a sound ripple
on the horizon, the Zen place with Dream, a small Tauri bridge and tests. Home has its moods, a Rooms row, Sonos controls and a network tile.

## Requirements

Node 22 or newer and npm. Nothing else is needed for the web side. The Tauri
build also needs Rust and the Windows toolchain; CI does that on a Windows
runner, so you rarely need it locally.

## Spotify

Right-clicking a playlist or album tile (or the ContextMenu key, or Shift+F10) opens a menu: Play, Shuffle, Songs, then "Pin to the left", which opens a chooser of the three pin places under the Listen and Watch switch. An opened playlist or album also has a Pin button after Shuffle that opens the same chooser.

Spotify support uses the Web API and a local `spotify.json` file in the same app config
folder as `feeds.json`. Sign in at the Spotify developer dashboard, create an app with
any name and description, add the redirect URI exactly
`http://127.0.0.1:8898/callback`, choose the Web API, and save. Copy the Client ID into:

```json
{ "clientId": "0123456789abcdef0123456789abcdef", "redirectPort": 8898 }
```

The port is optional and defaults to 8898. Press Sign in on the wall's Spotify card. Starting playback from the wall needs Spotify Premium. The integration
has not been verified against the live Spotify service.

The bounded `wall2-spotify.log` uses only the event words `sign-in-start`, `sign-in-ok`,
`sign-in-failed`, `sign-out`, `refresh-ok`, `refresh-refused`, `api-failed`, `cover-refused` and
`no-device`. The `cover-refused` line records only the number of refused cover addresses in that answer.

### Saving songs (the heart on the player row)

The sign-in asks for one more permission, `user-library-modify` (the scope Spotify's reference lists
for saving and removing library items, [Save Items to Library](https://developer.spotify.com/documentation/web-api/reference/save-library-items)
and [Remove Items from Library](https://developer.spotify.com/documentation/web-api/reference/remove-library-items);
the older Save Tracks page names the same scope). Nothing else was added to `SCOPE`: reading whether a song is saved needs
`user-library-read`, which the sign-in already had.

A sign-in made before this permission existed does not hold it, so saving is off until the owner signs in
once more (Tools, Spotify, Sign out, Sign in). Until then the heart is dim, and a click opens a note with an
Open Tools button. After the new sign-in the heart works with no restart. The Rust side keeps the `scope`
list of the last token answer in memory (the code exchange replaces it; a refresh answer replaces it only
when it names one), and `wall2_spotify_status` carries one more field, `canSave`, with three values: `yes`
(the list is known and holds the permission), `no` (it is known and does not) and `unknown`. After a restart only
a refresh token is stored, so the value is `unknown` until the first token refresh answers (and for good if no
answer ever names the scopes). Only `no` dims the heart and offers the note; on `unknown` the heart looks and
works as usual and a click tries the save. The heart reads the status again after its first read, which has
forced a refresh if one was due.

Two commands, both limited to the `wall2` window, with the module's fixed words:

- `wall2_spotify_saved(id)` answers whether the track is in Liked Songs (`GET /me/library/contains`).
- `wall2_spotify_save(id, on)` saves or removes it (`PUT` or `DELETE /me/library`). A 403 means a missing
  permission only when Spotify's own wording says so (the error object's message "Insufficient client scope",
  compared without regard to case, from a body of at most 4 KB) or when the kept list is known and lacks the
  permission: the answer is then `needs sign in` and `canSave` becomes `no`. Any other 403 answers `refused`
  and leaves the list alone. A 401 refreshes the token and tries the save once more.

Both take a Spotify track id, exactly 22 letters or digits, checked before anything is sent; the track URI is
built from it in Rust. Spotify's February 2026 changes removed the per-type `/me/tracks` calls in favour of the
library calls above, which take a `uris` query (at most 40; the wall sends one).

Whether the playing song is saved is read once per song, never on a timer. A click shows the change at once and
puts it back, with the line "Could not save this song" in a small note beside the heart that closes after four
seconds, if Spotify refuses. The first read's answer is kept as the baseline while a click is out, so a refused
write goes back to what Spotify said whichever answers first; one click operation (the status read included)
runs per song at a time, and an answer for a song no longer shown changes nothing on screen. A song with no id (a podcast episode,
a local file) and nothing playing have no heart. Dev mock: `spotifyheart=saved|unsaved|readfail|savefail|nopermission|unknown|unknownlacks|episode`.

Status treats a stored refresh token as signed in. If Spotify has expired that grant,
the status changes only after the first library or playback call tries to refresh it.
The panel must render every Spotify name as plain text, including playlist names from
other people in search, and must never render those names as markup.
Library items include bounded subtitles, counts and cover images selected near 300 and
64 pixels. Covers are accepted from any host under `scdn.co` or `spotifycdn.com` over `https`.
Track lists use 50 items per page and stop at page 39. Queue reads return at
most 20 upcoming tracks (Up next still shows 3). Playback reads return no value when Spotify has no active
session. The seek command (`wall2_spotify_seek`) takes a position in milliseconds, at most 24 hours, and returns the module's fixed words on failure. The volume command (`wall2_spotify_volume`) takes a level (cut to 0 to 100) and sets it on the active device only when that device is this computer; any other device is refused with `not this computer`. Playback carries `repeatState` (`off`, `context` or `track`; anything else Spotify sends reads as `off`), and the repeat command (`wall2_spotify_repeat`) takes one of those three and sends it to this computer's player, chosen the way the shuffle command chooses it. While Spotify plays and the account is connected, Listen's top player has shuffle left of Previous and repeat right of Next (`spotify/playModes.ts`, read from playback every 5 seconds while shown, hidden until a read names a song): repeat the whole list is `context` and this one is `track`; a press shows at once, a failed call flips it back, and the next read wins (dev: `spotifyshuffle=on`, `spotifyrepeat=context|track`). The YouTube Music action opens the fixed `https://music.youtube.com/` address.
Search sends no market value, so the signed-in user's country takes priority. Other track-producing reads send `market=from_token`. When Spotify refuses a read, the wall shows a fixed explanation when the answer identifies a permission, user-list, Premium or country restriction. The service's message text is never displayed or logged. A track is unplayable only when
`is_playable` is present and false, it is restricted or local, or the item is not a
track; a missing `is_playable` means playable. An unplayable row reaches the web view
with `playable: false` and `id: null`. Profile, devices and playback state answers are
capped at 64 KB. Liked, recent, search, queue, playlist and album pages, album metadata,
and the playlists list are capped at 512 KB. The saved albums list is capped at 8 MB: each
saved album comes with its songs (up to 50), so a page of 50 albums runs past 512 KB. The signed-in profile is cached
in memory until sign in or sign out so search and playlist paging reuse it safely.
When a play request includes a context, that context and its optional offset take
precedence over the top-level kind and id; the top-level values remain validated.

### Playlists the owner saved but did not make

Since Spotify's February 2026 rules for apps in development mode, the Web API returns a playlist's songs only
to the person who made the playlist or co-edits it. For any other playlist it answers with the name, cover,
owner and total only, and the wall maps that refusal to the word `not yours`. The playlist page works in this
order. Playlists the owner made or co-edits always read through the Web API and never touch anything below. For a
`not yours` playlist, the page asks the native public page reader for a list (when the switch below is on); if
that gives songs they show in the same rows, with a quiet "public page" note beside the playlist's facts; if not, the "while it plays" view shows.

**The owner chose this for his personal app knowing that reading Spotify's public web page for a playlist's
songs is against Spotify's developer terms, and that it can stop working at any time.** The wall does not sign
in to the page, sends no cookie, no Spotify credential and no referrer, does not use or keep the access token the
page carries, calls no other Spotify web address, reads public playlists only, and reads each playlist at most
once a minute and 20 pages an hour in all. The switch in Tools, Accounts, Spotify turns it off.

- **The public page reader** (`wall2_spotify_page.rs`, command `wall2_spotify_public_page`). One fixed address,
  `https://open.spotify.com/embed/playlist/` plus a playlist id that passed the 22 character check, with no
  query and no fragment. It has its own HTTP agent (never the Web API one, so no bearer token can reach it), no
  cookie store, no redirects (any 3xx is a failure), a 6 second limit, and sends only a plain `Ridgeline/1.0`
  user agent and `Accept: text/html`. The body is read to at most 512 KB after any decompression; one byte more is
  `page too big`. The reader finds the one `__NEXT_DATA__` script element (two of them, or none, is
  `page changed`), parses its JSON, and reads only the playlist at one fixed path: its type and uri must be this
  playlist, and its row list is shaped for the first 200 entries (the number of entries it held is counted). Each
  row's title and artists are cleaned and cut like Web API rows, its length is bounded, and its track id must pass
  the id check. The page's own `isPlayable` flag is never read (it describes a reader who is not signed in, not the
  owner): a row with a valid track id plays, and a song Spotify cannot play is skipped by Spotify. The access token in the same JSON is never read into
  anything that leaves the parsing function, and nothing else of the JSON is read. Answers are cached in memory for
  30 minutes (a failure for 60 seconds, which is the floor of one network read per playlist per minute), at most 20
  network reads an hour are made in all, a 429 pauses reads for its `Retry-After` (a minute when absent, an hour at
  most), and two calls for one playlist make one read. Failures leave as fixed words only: `not public`,
  `page changed`, `page too big`, `busy`, `no connection`, `invalid id`. The log (`wall2-spotify.log`) gets one fixed
  line per network read (`page-read` or `page-failed` with a fixed reason, the status and the milliseconds), never an
  id, a title or a count of rows. Nothing is stored on disk. The content policy is unchanged.
- **The public page note** sits beside the playlist's facts in its header (the same quiet meta text, `.sp-pnote`) and
  says "public page" (short, so the facts line keeps its room; when the rows returned are fewer than the playlist's total, the
  hover card adds "Only the first N of M songs are listed", so a 500 song page says 200 of 500; the total length shows only when every song is listed and every one has a
  length, and a song with no length draws an empty cell). Its hover card says the list was read from Spotify's public
  playlist page, not through the sign-in, that this is against Spotify's developer terms, and where the switch is. The
  page has no row of its own for it. A click on a row plays the playlist from that song (the same request as for any playlist).
- **The switch** is the "Public page reads: On / Off" icon button (a world, struck through when off; the name and a hover card of helper text say the state) in Spotify's own row in Tools, Accounts (shown while Spotify
  is connected), with a hover card of helper text; it sits in the existing 46 px row, so the drawer is no taller. The
  playlist page has no switch: while the reader is off, the page says so, says in plain words, without a hover, that
  reading the page is against Spotify's developer terms and may stop working, and points at Tools. A change in Tools
  takes effect on an open playlist page at once. The choice is kept in local storage under `wall2-spotify-public-page` (only the value `off` turns it off;
  blocked or unreadable storage means on). It is on by default. With it off the web view never calls the reader. After
  a failed read the wall keeps the failure for a minute, so the page says "Try again in a minute." and shows Retry
  only after that minute.
- **The "while it plays" view** shows when there is no list (the switch is off or the page failed, with a line that
  says which). While this playlist plays it keeps that line on top and shows "Playing now" (or "Paused"), "Up next in
  Spotify" (the first 8 of the queue, then one line, "N more in Up next", that opens the card's Up next tab in the tall
  card) and "Heard from this playlist" (Spotify's recently played list, filtered to plays whose context is this
  playlist, newest first, each song once, the song playing left out). A failed queue read drops the queue rows and says
  so until a read succeeds. The headings are real headings. The playback read carries `playlistId` (only from the plain
  `spotify:playlist:<id>` context form), and the heard list is the command `wall2_spotify_heard`. Playback and the
  queue are read when the page opens, when the song changes and every 20 seconds while it shows; the heard list when
  the page opens and when the playing song's id changes; nothing is read while the page is hidden and nothing is
  stored. A heard row plays the playlist from that song; a queued row skips forward once per row up to it (as Up next
  does, because a queued song may be one that is not in the playlist); the playing row does nothing. Spotify records
  a play after about half a minute, so the heard list lags.
- **Dev mocks.** `?spotify=notyours` refuses every playlist's songs. With it, `spotifypage=` (none means `private`) is
  `ok` (40 songs), `first` (100 of 520), `big` (200 rows of 500), `odd` (a few songs with no track id), `private`,
  `changed`, `toobig`, `busy`, `down` or `slow`; `spotifyctx=this` or `other` makes the player report this or another
  playlist as its context (and gives the heard list six songs); `spotifyload=heavy` gives a 20 song queue and 50 heard
  songs; `spotifypageoff=1` starts with the switch off.

## YouTube

Right-clicking a playlist tile opens Play, Shuffle, Videos and "Pin to the left". Play and Shuffle open the playlist and start it once its first page has loaded; if the page fails or nothing on it can play outside YouTube, nothing starts and the opened view shows its own line. A video row has its own menu (Play, Add to a playlist, Open in YouTube, Pin to the left); "Add to a playlist" closes it and opens the row's add menu at the row's right end. In an opened playlist Refresh is an icon (its last-read time is in its tip) and Pin keeps its word after Shuffle; in the tall view Pin is an icon.

The wall signs in to YouTube so that it can read the owner's own playlists and liked videos.
The sign-in and its row in Tools came first; the library came next, and a pick from it plays on the wall (see
"Playing a pick" below). It needs a Google Cloud OAuth client of the
"Desktop app" type, made in your own Google Cloud project.

- **Scope.** Only `https://www.googleapis.com/auth/youtube.readonly` (view the account). The
  wall cannot change, post or delete anything. A grant that comes back without that scope,
  or without a refresh token, is revoked at once and the sign-in ends as `denied`.
- **Setting the client.** Tools, Accounts, YouTube, Set up: paste the client id and the client
  secret and press Save. Rust checks both (the id as `<digits>-<name>.apps.googleusercontent.com`,
  the secret as 20 to 64 letters, digits, `_` or `-`) and keeps them together in Windows
  Credential Manager (`WidgetWall2/youtube/client/0`). Neither value is ever sent back to the
  page, written to a file or logged. The form refuses while signed in: sign out first.
- **File route.** Instead of the form, a `youtube.json` in the app config folder (beside
  `spotify.json` and `feeds.json`) is read, never written. It is either
  `{ "clientId": "...", "clientSecret": "..." }` or Google's own downloaded file (the
  `installed` shape; a `web` client is refused). Only the two named fields are read: any other
  field, endpoints included, is ignored, because the endpoints are fixed in Rust. A client
  saved through the form wins; the file is read only when none is saved. `youtube.json` and
  `client_secret*.json` are in `.gitignore`.
- **Sign-in.** Sign in opens the system browser on Google's page (PKCE, S256, a random state)
  and listens for the answer on `127.0.0.1` at a random free port, path `/callback`, for at
  most five minutes; Cancel ends it. The listener is closed as soon as the code arrives. The
  browser tab then says "Signed in. You can close this tab." While the app is in Google's
  "Testing" state the refresh token dies in seven days, so publish it as "In production"; as an
  app only the owner uses it stays unverified, and Google shows its warning page at each
  sign-in.
- **Where the tokens live.** The refresh token in Credential Manager
  (`WidgetWall2/youtube/refresh/<n>`), the access token in memory only. Only `invalid_grant`
  deletes the stored token (and only if it is still the one that was tried); a refused client
  (`invalid_client`) deletes nothing and the row reads "Setup broken".
- **Sign-out.** Revokes the grant at Google (five seconds; skipped while a posting slot made with
  this client is stored, see the posting accounts below), then always clears the stored
  token, the one in memory and the note; the client stays, so Sign in works again at once.
- **Status.** `wall2_youtube_status` answers only `{ setup, signedIn, reason, searchesLeft }`
  with `reason` one of `not set up`, `sign in again`, `setup broken` or `failed`;
  `searchesLeft` is the search budget of the day (15, see "The library"), a number only while
  signed in and empty otherwise.
- **Posting accounts.** Tools, Accounts, YouTube posting has three slots (`ae`, `hc`, `personal`), each its own
  Google sign in with the write scope (`youtube.force-ssl`) and its own refresh token in Credential Manager
  (`WidgetWall2/youtube-post/<slot>/<n>`). The slots use a client in this order: one saved for posting
  (`wall2_ytpost_set_client`, `WidgetWall2/youtube-post/client/0`), a `youtube-post.json` in the app config
  folder, else the read client above, read the same way the read sign in reads it and never copied into a
  posting target. The posting client no longer has to be its own Google Cloud client: it falls back to the read
  client, and the slots show "not set up" only when no client exists at all (the Tools line then says to set
  up the YouTube sign in above first). Google keeps one grant per account and client, so the rule has two sides.
  A slot made with a separate posting client is its own grant: its sign out revokes it. A slot made with the read
  client (marked by a flag in the slot's own credential, no client value) shares the reader's grant when both
  are the same Google account: its sign out only deletes the stored token and clears its caches, with no revoke
  request, and the hover says the grant can be removed on the Google account page. While any such slot is stored,
  the reader's own sign out also skips the revoke (same hover), and the read client cannot be changed or forgotten
  (Rust answers `sign posting out first`, the page says "Sign the posting accounts out first"). A shared slot keeps
  refreshing with the read client, even if a posting client or file is added later. Which source supplied the
  client is taken from the one lookup that chose it, never a second one; a saved but unreadable read client shows
  as "setup unreadable".
- **Live state and chat (native only).** The channel picker on the On Air Comments card is a small menu anchored above Change (above Name channel before a channel is named): one row per channel with its logo (the initials tile shows while it loads or if it fails), name and handle, a check on the current one. A row tap runs the channel check and the row spins while it asks; the error line sits at the menu foot. Escape or a tap outside closes it, arrow keys move between rows, and the card behind stays visible. Six Rust commands (the Comments card on On Air uses them):
  `wall2_ytlive_channel` reads whether a channel is set and its public title;
  `wall2_ytlive_set_channel(text)` resolves a checked handle, channel id or channel link;
  `wall2_ytlive_forget_channel` removes it; `wall2_ytlive_logos` (no arguments) answers the logo URL of each of the two fixed show channels (`@AnalyticEndeavors`, `@HavensConsulting`) or null, from one `channels.list` snippet read each with the existing sign-in, kept in memory for a day (ten minutes after a failed read) and passed on only when it is https on `yt3.ggpht.com`, `yt4.ggpht.com`, `lh3.googleusercontent.com` or `yt3.googleusercontent.com` (the Content-Security-Policy `img-src` names exactly those four); `wall2_ytlive_status(fresh?)` answers live, scheduled or
  neither with start time, viewer count, freshness and remaining budgets; and `wall2_ytlive_chat`
  answers up to 30 checked messages. The resolved id and public title are the only values written to
  `onair-channel.json` in the app config folder. Status reads have a 60 second floor (15 seconds for
  Check again), find candidates at most every five minutes (and on every status read for 15 minutes after a
  scheduled show's start time passes, so a show that goes live is found within a minute; Check again on
  the none or scheduled card also finds), and use at most
  2,000 API units per Pacific day (a whole day of minute reads is 1,728 on the uploads path, 1,824 on
  the owner path below). How the find works: the token is chosen on each find, in this order. (1) The
  first posting slot (`ae`, `hc`, `personal`) that is signed in as the named channel: its token makes
  one `liveBroadcasts.list` GET read and nothing else; every other read, and every other endpoint, uses
  the read sign in, and the code refuses a slot token anywhere but that one endpoint. This is the one
  exception to "the posting client never serves reads". (2) Else the read sign in, when it is the named
  channel (one `channels?mine=true` check with the read token per sign in, 1 unit, compared in Rust and
  never logged). (3) Else the uploads list, newest 15 (still 1 unit). On an owner path the find reads
  `liveBroadcasts.list` with `broadcastStatus=active` every five minutes and `upcoming` at most every 15
  minutes (the attempt time counts on any outcome, and on the first find of a sign in), 1 unit each, up to 50 broadcasts a page, so unlisted shows and shows buried or lagging
  in the uploads list are found; the uploads read is skipped. A slot that is refused or needs a new sign
  in, and a read sign in that is refused, is held off for an hour and that read falls back to the uploads list. A failed upcoming read that is not a refusal keeps the active ids found in the same find; a refused one holds the path off but the active ids are still used. Check again on the no broadcast
  card forces a find. The ids found, plus the known scheduled or live ones, go to one `videos.list` (at
  most 50 ids); only that read gives viewers and the chat id. A details item whose `snippet.channelId` is
  not the named channel never counts as live or scheduled and is never kept. A find keeps
  every known scheduled or live video in the read (at most 50 ids in one `videos.list`) until a details
  read shows it over, removed, or more than an hour past its start. Premieres are not live broadcasts and
  are found only through the uploads list; with no slot on the channel and a read sign in that is not the
  channel, unlisted shows stay invisible, and an unscheduled go-live can take up to five minutes without a
  Check again press. The start trigger is put down only by
  a successful candidate read, so a failed one is tried again on the next allowed read. Check again has
  its own cap of 40 units a day (inside the 2,000); a press is charged what its find can spend (3 to 5 units with the details read) and is refused when the units left cannot cover it, and the last 200 units of the day are kept for the
  scheduled minute reads; once the cap is used the button reads "Extra checks used up" and minute reads
  go on. A show that starts up to an hour late reads as "Starting late (scheduled HH:MM)" on the card and
  the Live chip; after an hour it reads as none. When the last status read failed (or a quota or busy stop from
  any read holds reads), the Comments card says why in one true sentence per fixed word: `down` (a transport
  failure only) "no network"; `answered-error` (a 5xx, an unreadable answer or any other status)
  "YouTube answered with an error"; `refused` (a 403 with no known reason) and `setup broken` "YouTube
  refused the read; check the channel's API access in Tools"; `quota` and `quota-all` "today's YouTube
  reads are used up"; `busy` "YouTube asked the wall to slow down; trying again in a minute"; `sign in again`
  "signed out of YouTube"; and the store's fallback `failed` "the wall could not run the check". Each comes
  with a Check again button, never "No YouTube broadcast found". Chat follows Google's polling hint with a
  10 to 60 second floor and uses at most 3,000 units per Pacific day. A unit is counted only for an outgoing GET attempt, including a
  retry after a 401. The floors run from the last attempt, and a concurrent read of the same kind gets
  the answer already in memory while the first read is held. Daily counts, the all-day quota stop and
  the 60 second busy stop survive channel, sign-in, sign-out and client clears; only the Pacific day
  turning resets the daily state. Chat ids,
  page tokens, author names and message text stay in memory; none is stored or logged. The commands
  never post, reply or delete.
- **YouTube quota budget.** Google's default is 10,000 units a day per project, and every local cap draws on it. The
  plan is also written beside `STATUS_DAILY_UNITS` in `live.rs`. Units a day, worst case:

  | Draw | Cap | Units |
  | --- | --- | --- |
  | On Air status (`videos.list`, `playlistItems.list`, `liveBroadcasts.list`, and `channels.list` once a sign in; Check again 40 of it, 200 kept in reserve) | 2,000 units | 2,000 |
  | On Air chat (5 units a read) | 3,000 units (was 4,000) | 3,000 |
  | Reply posting (50 units each) | 1,500 units | 1,500 |
  | Music and playlist search (`search.list`, 100 units each) | 20 a day (was 100) | 2,000 |
  | Own playlist details (`videos.list`) | 20 an hour (was 60) | 480 |
  | **Total** | | **8,980** |
  | Music list info (`playlists.list`, 1 unit for up to 50 ids) | 6 an hour, from the list-page reserve below | 144 |

  That leaves about 1,000 of the 10,000 for list pages (`playlists.list`, `playlistItems.list`, one unit
  a page, cached for 10 to 60 minutes, at most 40 pages of a list), which have no daily cap of their own.
  A Watch mixed search is one of the 20 searches plus up to three one-unit reads (`videos.list`,
  `channels.list`, `playlists.list`), so at most 60 a day come out of that 1,000. The Watch channel
  page's two reads (`channels.list` for its name and counts, `playlists.list` for its playlists) share
  12 an hour, at most 288 a day from it, which leaves about 650 for list pages. Music list info
  (`wall2_youtube_list_info`, at most 6 an hour) takes at most 144 a day from what is left, about 500 for
  list pages. Raise one cap only by lowering another.
- **Posting a new message.** While the card shows a live broadcast with chat open (also with no comments yet), the comment bar (account
  chips, text box, Send) is always visible under the list; there is no Comment button to press. In new-comment mode it has no header line, and
  Send carries a hover tip ("Pick an account first", then the posts-left note near the daily cap). Reply switches the same bar to reply mode
  with its "Replying to" header and X; the X or Esc returns it to new-comment mode, and Esc in new-comment mode only clears the text. `wall2_ytpost_queue` takes `replyTo` as null for it: native
  takes the chat id from the live state it already holds (the page never sees it) and refuses with `chat-ended` or `chat-off` when nothing
  is live to post into. Every other check is the reply path's own (sign-in slots, the daily cap, the 5 second hold and cancel, 200
  characters, fixed-word logs). Dev mock: `?yt=empty&ytpost=all`.
- **Account badges.** Each account chip's letter sits on its account's colour (`SLOT_FILL` in `ReplyBar.tsx`): Analytic Endeavors teal
  `#007777`, Havens Consulting blue `#204a95`, and copper `#a8501f` for the personal channel, each above 4.5:1 with the white letter on a signed-in chip (a signed-out chip is faded).
- **Links.** The row carries the two links YouTube API Services asks for, YouTube Terms and
  Google Privacy Policy. The page sends only the kind word (`youtube-terms`, `google-privacy`)
  to `wall2_open_link`; the addresses are fixed in Rust.
- **The log `wall2-youtube.log`** (app log folder, 64 KB cap) holds lines of four fields:
  an event (`sign-in-start`, `sign-in-ok`, `sign-in-failed`, `sign-out`, `revoke-failed`,
  `refresh-ok`, `refresh-refused`, `refresh-failed`, `client-saved`, `client-forgotten`,
  `read-ok`, `read-failed`, `search-ok`, `search-failed`, `live-ok`, `live-failed`, `chat-ok`,
  `chat-failed`), a
  reason (`none`, `busy`, `down`, `failed`, `sign-in-again`, `setup-broken`, `denied`,
  `cancelled`, `timed-out`, `quota`, `quota-all`, `not-found`, `invalid`, `ended`), an HTTP status and
  milliseconds. Never an id, page token, token, client value, title, channel or search words.
  Count lines (a fixed event word, then `key=n` pairs, each n capped at 999, written only when the
  numbers change): `live-find-uploads items ids kept` (items in the answer, valid ids, known ids added),
  `live-find-active found`, `live-find-upcoming found`, `live-details asked back live upcoming other foreign`
  (`foreign` counts items from another channel; `back` less than `asked` means ids the reader cannot see),
  and `live-owner reader slot` (reader 1 is the read sign in being the named channel, 0 not, 2 not checked;
  slot 1 is a posting slot signed in as the named channel). During a live show look for
  `live-owner ... slot=1` and `live-find-active found=1`; `slot=0 reader=0` means the AE posting slot
  needs a sign in under Tools.
- **Channel rows** (`src-tauri/src/wall2_youtube/channels.rs`, `wall/src/unwind/watch/channelStore.ts`, `ChannelRow.tsx`). A saved
  YouTube channel is a row of the Watch list: a picture or an initials tile, its name, "Newest: <title>, 2d ago" and a "2 new"
  badge. A click plays the newest upload as a video (the channel itself is never in the frame; a channel id never reaches a frame
  address) and counts the play for the channel. Two commands, both behind the wall window check and run on a blocking thread:
  - `wall2_youtube_channel_feeds(ids)` takes 1 to 50 channel ids (`UC` and 22 of `[A-Za-z0-9_-]`, else `invalid`) and reads each
    channel's public upload feed, with no sign-in and no quota. The address is the constant `FEED_URL`
    (`https://www.youtube.com/feeds/videos.xml?channel_id=`) plus the validated id, nothing else from the page; redirects are off
    (only a plain 200 is a feed), no token or cookie is sent, each read gives up after 6 seconds, and a call stops after 20
    seconds and returns what it has (the rest come next round). The feed is parsed outside the page by a strict streaming XML
    reader (`quick-xml`, pinned to the version `plist` already pulls, no serde feature): a body of 256 KiB or more, a DOCTYPE, any
    entity beyond the five and character references, nesting past 8 levels, a root that is not `feed` or a feed that does not end
    refuses the whole feed; at most 20 entries are read and 15 kept; each kept entry needs a valid video id and a time between
    2005 and a day ahead, else it is dropped alone; titles lose control and bidirectional characters and are cut to 200
    characters, the channel name to 100; the feed's own `yt:channelId` must equal the id asked (else `mismatch`). The answer is
    `[{ id, name, stale, uploads: [{ id, title, at }] }]` (`at` in seconds since 1970, newest first); a channel that failed and was
    never read is left out. Rust keeps the last good copy per channel for 30 minutes (at most 50 channels): inside that time it is
    served without a read; a failed read after it serves the old copy with `stale: true`. One refresh runs at a time (a second
    caller gets `busy`).
  - `wall2_youtube_channel_resolve(handle)` turns a pasted `@name` into `{ id, title, pic }`, signed in only (`channels.list` with
    `forHandle`, through the same sign-in, host constant and fields mask as the other reads; handle `[A-Za-z0-9._-]{3,30}`; at
    most 20 lookups an hour, then `quota`). `pic` is kept only when it is https on exactly `yt3.ggpht.com` or
    `yt3.googleusercontent.com` and at most 300 characters; the page checks the same again when it reads a saved channel.
  - **Log words** (`wall2-youtube.log`): `feed-ok`, `feed-failed`, `resolve-ok`, `resolve-failed`, each with a fixed reason word
    (`none`, `busy`, `down`, `invalid`, `mismatch`, ...), a status and milliseconds; never an id, handle, title or address.
  - **In the page.** The Watch card reads the feeds when it opens or a channel is added, then every 30 minutes, only while a
    channel is saved. The answers are kept in their own key `wall2-watch-channel-feeds` (read strictly, at most 50 channels of 15
    uploads), apart from the saved list, so the list and its v1 backup stay small. A channel item carries `seenAt` (set on save,
    reset when its row plays) and `pic`; "N new" counts uploads after `seenAt`. Shorts are left out of "N new" and are never the
    upload a row plays: signed in, the details read the list already has (`askDetails`, cached per id, 1 quota unit per 50 ids)
    gives each upload's length, and 180 seconds or less counts as a Short (a duration heuristic, not YouTube's own flag); signed
    out there are no lengths and every upload counts. A channel with no upload found is a disabled row saying "No uploads found".
    Channels are saved by a `/channel/UC...` link (with or without `/videos`, `/streams` or `/featured`) at once, or by a
    `/@handle` link, which is looked up first; signed out it is refused with "Sign in to YouTube to save a channel by its @name, or
    paste its /channel/ link". `/c/` and `/user/` links are refused. At most 50 channels are saved. A Channels chip and type group
    show only while one is saved, and Newest uploaded sorts a channel by its newest upload. A build older than this one drops
    channel rows on read; the raw-slot copy it keeps still holds the original text. Dev mock: `?watch=mock&wchan=two` (one channel
    with a long name and a long newest title, one with no uploads). Fit area: `scripts/areas/watch-channels.mjs`.
- **The library** (`wall2_youtube.rs`, the YouTube side of the music card). Five commands, each
  opening with the window check and running its read on a blocking thread:
  `wall2_youtube_playlists(page_token?, fresh?)`, `wall2_youtube_items(playlist_id, page_token?,
  fresh?)`, `wall2_youtube_liked(page_token?, fresh?)`, `wall2_youtube_search(query)` and
  `wall2_youtube_videos(ids)`. The last takes 1 to 50 checked ids for the own playlists, makes one
  `videos.list` call with the same fields mask, and answers `{ id, title, channel, seconds }` per
  answered id with absent fields as null. Private and unanswered ids are left out. They read
  YouTube's Data API v3 with the bearer token (`playlists.list mine=true`; `playlistItems.list`
  then `videos.list` for the page's ids; `videos.list myRating=like`; `search.list type=video
  videoCategoryId=<Music> videoEmbeddable=true maxResults=25` then `videos.list`; the Music category
  from one `videoCategories.list` a run, falling back to 10). Endpoints are constants
  (`https://www.googleapis.com/youtube/v3/` plus one of five names), every query value is
  URL-encoded, every call carries a `fields=` mask (titles, the channel's name, one length, the
  embed, privacy and region flags; never a description), the agent follows no redirect and gives up
  after 6 seconds, and a 401 forces one refresh and one retry. Pages are 50. Answers are shaped
  records and nothing else: `{ items, next }` with a playlist `{ id, title, count, thumb }` or a
  video `{ id, title, channel, seconds, thumb, playable }`, `playable` one of `yes`, `embed` (not
  embeddable), `private`, `removed` (deleted, or missing from the `videos.list` answer) and
  `region` (blocked in the constant region `US`). Everything from Google is checked before use: a
  video id is 11 of `A-Za-z0-9_-`, a playlist id 2 to 64, a page token 1 to 128 (the page checks the
  same patterns before it calls), a playlist item counts only when its kind is `youtube#video`,
  lengths come from `PT#H#M#S` only and stop at 7 days, titles lose control and bidirectional
  characters and stop at 200 (channels at 100), and a body over 512 KB (16 KB for an error) is
  `down`, never a partial parse. A video's picture is built by Rust from its checked id as
  `https://i.ytimg.com/vi/<id>/mqdefault.jpg`; a playlist's is taken from its snippet only when it
  is exactly that host and path shape (https, no port, no user, a checked id), then rebuilt the same
  way; otherwise `null`. No Google address crosses to the page, which draws a picture only from
  `https://i.ytimg.com/vi/` (a development build also draws the mocks' own `data:image/svg+xml`
  motifs), without a referrer, lazily, with a neutral tile as the fallback.
- **Errors, cache and the search budget.** Errors are fixed words taken from the status and the
  first error reason only: `not set up`, `sign in again`, `setup broken`, `busy` (429, or a 403
  `rateLimitExceeded`), `quota` (a 403 `quotaExceeded` on search), `quota-all` (the same elsewhere),
  `not found`, `invalid` and `down`. The cache is Rust memory only: playlists and a playlist's pages
  1 hour, liked 10 minutes, video details 24 hours by id, search answers 24 hours by the trimmed,
  lower-cased words; at most 200 lists, 5000 video details and 100 searches (the oldest goes first);
  `fresh` skips the cache for that one list (a search is never re-run by it); the page reads at most
  40 pages of one list (it then says "Showing the first 2,000"). Sign-out, a new client and a
  forgotten client clear every cache and the search count; a refused grant and every new sign-in clear the
  caches too (the day's count stays: it belongs to the client's quota, not to the account), and a read that
  started before a clear writes nothing back. Paging holds natively: a first page is always allowed, a later
  page only with a token a page of that list handed out (every token the list has handed out is kept, up to
  40, and a new first-page read keeps them, so the library and the queue can read the same list without making
  each other's token `invalid`), and at most 40 pages of one list; anything else answers `invalid`.
  `wall2_youtube_list_info(ids)` answers the Saved tab's names, counts and covers: 1 to 50 list ids (13 to 64
  of `A-Za-z0-9_-`), one `playlists.list` (`part=snippet,contentDetails`, a `fields` mask of the id, title,
  channel name, thumbnails and item count, 1 unit), kept 24 hours by id, at most 6 calls an hour (`busy` past
  that) and none after a `quota-all` until midnight Pacific. A list YouTube does not answer for is left out and not
  asked again for an hour; a count of 0 or none comes back as `null`. A cover is kept only as a checked `https://i.ytimg.com/vi/<id>/`
  picture. Each call writes one line of counts, never an id: `list-info found= none= thumb-vi= thumb-other=`. Rust counts `search.list` calls since the
  last midnight Pacific (a pure function from Unix seconds, with the US rule: daylight time from 2:00 on
  the second Sunday of March to 2:00 on the first Sunday of November, no extra crate); the status carries
  `searchesLeft` (15 minus the count) while signed in, a 403 `quotaExceeded` on search sets the count
  to 15 until midnight, and search words are trimmed, 1 to 100 characters, with no control or
  bidirectional character, and never logged. The day's budget is reserved before the call, atomically (two calls
  starting one under the cap spend one), and given back only when no request left the machine; the same words already in
  flight share one call; a search whose details read failed keeps its answer for ten minutes, so a retry reads
  the details only and spends no second search. `wall2_youtube_videos` shares the 24 hour details
  cache, makes at most 20 requests an hour (`busy` past that) and none after a `quota-all` until
  midnight Pacific; each request costs 1 unit of the daily quota.
- **The play record** (`src-tauri/src/wall2_youtube_played.rs`). `wall2_youtube_note_play(id)` writes a video
  id and Rust's own time to `yt-played.json` in the app's config folder (write beside, then rename): only ids
  and times, no id twice (its newest time stays), at most 200 entries, nothing older than 30 days, a time
  more than an hour ahead dropped; a file over 64 KB, junk or not an array reads as empty. The id must be a
  video id; anything else is refused and writes nothing. `wall2_youtube_played` answers the list newest first
  and `wall2_youtube_forget_played` removes the file (if it cannot be removed it is overwritten with an empty list); signing out does the same. If the clock cannot be read nothing is written and the record is left as it is. Only a video the wall itself
  started goes in it (the queue notes each entry it loads); a video played in the YouTube Music app or a
  browser never does. Titles come from `wall2_youtube_videos`, never from the file.
- **In the card** (`wall/src/unwind/ytmusic/`). Set up and signed in, the YouTube side is the library:
  one row with the tabs Discover, Saved, My playlists, Liked and Up next and the search field, and under it the playlists as 16:9
  tiles (four columns at rest, five tall) or the liked videos or a search answer as rows. Every tab opens
  with one plain line that says what it is (`.yt-tabline`, its words in `musicLists.ts`). A tile opens
  its videos (Back and Escape return; Refresh reads that playlist from YouTube again and the line
  under it says when it was read). **Discover** (`Discover.tsx`, see Discover below) is the first tab, though My playlists
  is still the one that opens first. Its last shelf is "Played on the wall" (`forYouStore.ts`, what the wall
  played): four tiles with how long ago (Today, Yesterday, N days ago, Last week, ...) and See all, which
  shows the whole record in the same grid (Back to the shelf returns). A tile plays that video, and the ones
  after it in the shelf, on the wall. The shelf is read each time the tab shows (a read under a minute old
  is kept, and a play the wall starts reads it again once it is written) with one `wall2_youtube_videos` call for the newest 24 and more only on See all; a video YouTube
  no longer answers for is left out. Search runs on Enter only, never on typing; the same words again
  make no call, the same words in flight share one call, and an older answer never replaces a newer one. Nothing
  is read while the page is hidden or after the side is gone; what is loaded stays across the tall view (Refresh
  re-reads). Retry repeats the read that failed (the first page or the next page). Each list of rows takes
  keyboard focus, so the arrow keys, Page Up, Page Down, Home and End scroll it. Under 20 searches left the field says how many; at none it says they are used up and stays live,
  because YT Music and Albums still search (see YouTube Music search below); My playlists and Liked keep working. A row that will not play outside YouTube is greyed and its
  length column says "Only on YouTube", "Private" or "Removed"; it is a plain row (no button, no click, no
  pointer cursor) with a hover card that says why. Not set up, signed out, a dead sign-in or a refused setup
  keep today's remote with one line and one button under it. `?youtube=in&ytlib=full|few|empty|slow|down|busy|again|gone|low|spent|long`
  picks the library's state (development mock only), and `?ytsearch=<words>` runs a search on open.
  `?ytdetails=ok|none|down|slow` picks the own-playlist details answer.
- **Saved** (`SavedTab.tsx`, `musicLists.ts`, the second tab). The YouTube Music lists the owner keeps on the wall,
  pasted or kept with the bookmark on a Discover cover (which can also be a single video):
  curated playlists, albums and personal mixes, at most 50, in local storage (`wall2-ytmusic-lists`: ids, names,
  counts, the album's channel, a cover video id and times; nothing else). The tiles are square (four columns at
  rest, five tall) with one line of name and one line under it, its kind first: "Playlist · 75 songs", "Album · " and
  the artist (the channel without " - Topic"), "Video · " and the maker, "Your mix", or "Opens in YouTube Music". The last tile is "Add a list": a click turns it
  into a field for a list's Share link (a `music.youtube.com` or `youtube.com` link with a `list=`; Watch later
  and Liked are refused) with Add and Cancel (Escape cancels); the error shows under the field ("Already in
  Saved", "Saved holds 50 lists. Remove one first."). A new list shows at once under its kind word and gets its
  name, count and cover from `wall2_youtube_list_info`; the details are asked again after a day, at most once an
  hour for every stale list together. Covers are official only: the Data API thumbnail, else the first playable
  song's picture once the list is read, else a drawn tile (the pin colours and two letters). The tab never
  reads `music.youtube.com` pages (Discover does, below). A list YouTube cannot read (a personal mix, `not found` on its first page)
  keeps its tile, marked "Opens in YouTube Music": a click opens it in the browser (`wall2_watch_open` kind
  `music`). A tile opens its songs with a square cover, the kicker "Music playlist", "Music album" or "Music
  mix", the song count, Back to Saved, and "Open in YouTube Music". The right-click menu has Play, Shuffle,
  Songs, Pin and Remove from Saved. Dev mock: `?ytmusic=none|few|full|long|mix` (with `youtube=in`). States,
  fit rules and deliberate breaks: `scripts/areas/youtube-music-lists.mjs` (`npm run fit-check -- --area=youtube-music-lists`).
- **Queue** (`queueList` in `queue.ts`). Every opened list has a Queue button (beside Refresh tall, an icon after
  Shuffle at rest): with nothing playing it plays the list; otherwise it lines the list up after the list now
  playing, in its order, and the button says "Queued" ("Already in Up next"). At most 10 lists wait ("Up next is
  full"). If the last song has already ended the queued list starts at once; if the queue was stopped it only
  lines it up. When the list now playing ends (or its last entry fails) the next queued list plays, and the
  queue's place, count, Previous and Next are that list's. A queued list none of whose songs plays is passed
  with "Skipped <list>: nothing in it plays here." Play on a new list keeps the queued lists after it and
  drops a queued copy of that list. **Up next** shows each queued list under a divider: its cover, "Then
  <list>", its song count and an X that takes it out; the rows under it are numbered from 1. Dev mock:
  `?ytqueue=two` (with `ytplay=on`) queues a second list.
- **The older mood search** (`wall2_youtube_mood` in `src-tauri/src/wall2_youtube/mood.rs`) ran the eight mood words through the signed-in search, at most 10 a week. No page calls it now: the mood chips on Discover use YouTube Music search (see Discover below).
- **Add to a playlist on a row** (`YtRows` in `YtParts.tsx`, styles in `ytmusic.css`). The row's right-click menu offers it too and hands over to this same menu. Every row that plays (Liked, an opened
  playlist, search results) has a 30 by 30 control at its right end, 8 px from the row's end and 6 px from its top and foot, in the
  length's place. It is a second button inside the row, never inside the play button, so a click on it never plays and a click
  anywhere else on the row still does. It shows while the pointer is on the row, on keyboard focus within the row (Tab reaches it
  after the play button) and while its menu is open, fading in over 200 ms (it just appears under reduced motion); the length of
  that one row fades out meanwhile, so no title, channel or number moves or changes width. Greyed rows and playlist tiles have none,
  and the row playing now has it like any other. The row stays lit while the pointer is on the control or its menu is open; its
  hover card stays away then, and the control has its own ("Add to a playlist"). It opens the Watch menu (`AddMenu`, reused, not
  copied): the owner's own playlists with their counts, then New playlist, with the same behaviour as on Watch (a check on a
  playlist that already holds the video, a click takes it out again, naming a new playlist, the refusal lines). The video is stored
  with the title, channel and length the row already carries (a length of 0, a live video, is left out), so adding asks YouTube for
  nothing when the row has them; it then shows in that playlist on Watch. The menu is 300 wide, its right edge on the control's,
  under the control or, when it would pass the foot of the rows plus 8 px, above it (`place()` takes the rows' box as an optional
  `limit`), so it never covers the foot player or the row it belongs to. It shows three playlist rows at rest and four in the tall
  view; more scroll inside the list with the app's one scrollbar look. It closes when the list scrolls, when the tab or the playlist
  changes, when its row leaves the list (Refresh, a new page), on a click outside and on Escape; Escape closes only the menu (the
  playlist stays open) and the focus returns to the control. Dev: `?watch=mock&wtab=listen&ytown=none|two|three|five|nine|in|full`
  makes the owner's playlists the menu offers (none, or two to nine invented ones; `in` holds some library videos already; `full`
  makes the first a full one) and `?ytscroll=<px>` scrolls the rows (`devMocks/watch.ts`, `devMocks/youtube.ts`). States, fit rules
  and their deliberate breaks are in `scripts/areas/library-add.mjs`.
- **Playing a pick** (`queue.ts`, `YtFoot.tsx`, `YtUpNext.tsx` and the rows in `YtParts.tsx`). A video that
  plays outside YouTube is a button: a click plays the list from that row, and an opened playlist has Play (from
  the first playable row) and Shuffle (every playable row once, in a random order). The pick plays on the wall
  as sound only, in the Watch stage's one player, parked out of sight, and keeps playing on every place.
  **The owner chose this for his personal app knowing that playing YouTube's embedded player out of sight, as
  sound without the video, is against YouTube's developer policies for embedded players.** Out of sight is
  exactly the park described under "The stage layer": the frame stays laid out in its parked box, painted
  at `opacity: 0` under the page, with no pointer, no focus and `aria-hidden`. Nothing is done to the frame's
  address, sandbox, allow or referrer attributes, no referrer or user agent is spoofed, no script goes into the
  frame, and page visibility and focus are not overridden. It plays as a guest and counts as YouTube plays.
  There is one player: a pick replaces a Watch video and a Watch play or a pin replaces the music; Spotify and the
  wall's player can still play together. It stops as a Watch video does (the page hidden, the display off or
  Windows locked, Screens off, a call, the sleep timer) and nothing starts it again. A pick is never saved as a list and
  never changes the tab (the wall only notes its video id and time in the play record, see above); a pick the owner starts (a row, Play, Shuffle, Play again) is heard even if a Watch video left the player muted, while an automatic advance never changes mute; on the Watch tab it shows as the single video it is, with its real title and channel.
  The queue is the list the pick came from, in memory only (never kept across a restart). Shuffle and repeat (session
  only) sit around the skip buttons on Listen's top player, the foot (not while it asks for the click that starts the sound) and the Watch row while the queue plays there:
  shuffle (only while the list now on holds more than one entry) mixes that list's entries after the one playing, and
  off puts that list back in its order with the one playing kept; repeat cycles off, the whole list, this one (off and
  this one for a single entry). The whole list wraps to the first entry at the end, by Next or by the end of the last,
  once the list can read no more; this one plays the entry again at its end (the frame replays it) and Next still moves
  on. A row click, Play and Shuffle start with repeat off, Shuffle with shuffle on. Dev: `ytpm=shuffle,all|one` (with
  `ytplay=on`) sets them after the pick; fit area `--area=music-play-modes`. While Watch plays a YouTube playlist, Listen
  knows the wall's own session by the current video's title the player reports (`watch/playlistNow.ts`; Windows titles the
  session with that video, never the playlist's name), says "Playing in Watch", and shows the Watch row's own shuffle and
  repeat (`watch/playModes.ts`, the same state and commands, so a press on either shows on both); a single Watch video has
  neither (dev: `media=watchlist` with `watch=mock&wown=lists&wplay=2&wmeta=title&wtab=listen`). The queue
  grows within 10 entries of its end, and up to 200 rows after Play, Shuffle or a click, counted in rows read
  of the list, however few of them can play. While that list is open it takes the rows the library store has
  read and asks the store for its next page, and keeps that list's last token in step. Once the list has left the
  store, a queued playlist that plays, and the playlist a play started while a list waits after it, read on with
  their own reader (`youtube.items` with the last token held, only while the page is visible); a playlist with
  nothing queued after it, and liked, search and Discover videos, end where their rows end. A queued list reads nothing until it plays, and new rows go in after
  that list's own rows. Loads are at least a second
  apart (a click inside that time waits and the last click wins), a video that ends advances once, and Previous
  restarts the video after 3 seconds. The player's `onError` code is read (a whole number from 0 to 999, nothing
  else of that message): 100 greys the row as "Removed" for the session, 101 and 150 as "Only on YouTube", and
  any code skips with one quiet line in the card ("Skipped Glass Harbor: it plays only on YouTube." and its
  two siblings); on the last entry the queue ends instead ("Glass Harbor would not play. That was the last one.", Play again offered); five in a row stop the queue ("Stopped after five videos in a row would not play."; the count starts again only when a video has played past 2 seconds or the owner asks for a play). The line goes
  after 8 seconds or at the next play. If YouTube does not start the sound, the foot (tall) and the note line (at
  rest) say so with one button, "Start it on Watch", which shows the video on Watch where one click starts it.
  Tall, the foot player (791 by 61) shows whatever the wall's player holds: the music with the queue's previous
  and next, a Watch video (previous and next only for a playlist) or a Twitch stream (its buttons off); its seek
  uses the frame's own once-a-second report and `seekTo`. Listen's top player draws the wall's music itself ("YouTube,
  on the wall", with Play again once it has stopped) and drives the queue, not the media keys, when Windows names
  the same video or offers no playing session; Home's Now Playing reads "YouTube Music" with its place in the queue;
  the rail's mark shows away from Unwind and goes to Listen; Up next on Listen lists the next entries.
  `?ytplay=on|paused|refused|skipped|five|ended|watch|liked|search` (development mock only, with `youtube=in` and
  `watch=mock`, which never loads a real player) starts a pick about 700 ms after the page is up.
- **No test talks to Google.** Every path runs against fake `Http` and `Creds` traits; the real
  sign-in, Google's warning page and whether its token exchange needs the secret are checked by
  hand.

### YouTube Music search

The official search (the Data API, above) never returns YouTube Music's own lists, so the wall also asks YouTube
Music's search directly, for two kinds only: its curated playlists (ids starting `RDCLAK5uy_`) and albums (`OLAK5uy_`).
Rust: `src-tauri/src/wall2_youtube/music_search.rs`; front end: `src/unwind/ytmusic/ytmSearchStore.ts`.

- **Anonymous.** One POST to `https://music.youtube.com/youtubei/v1/search?alt=json&prettyPrint=false` with a fixed
  `WEB_REMIX` client context: no cookie, no visitor id, no sign-in token and no API key, so no account is involved.
  Only three headers go out (Content-Type, Origin, User-Agent); no redirect is followed; the answer is capped at 2 MB
  and an oversize answer is never parsed.
- **Strict reading.** Only an allowlisted path through the answer is read (list items, the top result card).
  Every id must pass the existing found-list check plus its prefix; every picture must pass `thumb_kind`; every text
  goes through `clean_text`; at most 20 rows. Anything else is dropped and counted.
- **Its own budget.** 20 calls an hour, 60 a Pacific day, 2 seconds between calls, one in flight, answers kept 24
  hours. A call that never left the machine gives its place back. A 429 rests the search for an hour.
- **When it breaks.** An answer whose shape the wall does not know is `shape`; two in a row (a rest or a failure in
  between starts the count again) turn it `down`. One failed daily check (one fixed query, once a Pacific day, must
  return a curated playlist with a count and a picture) turns it `down` at once, also when YouTube gave no answer; a
  429 rests it instead. Three plain failures over at least 10 minutes turn it down too. While down it tries once an
  hour (a try that never left the machine gives that hour back); one good answer marks it back. A known shape with
  unknown parts is `degraded` (results kept). Rows that read well but are other people's lists (another id prefix)
  count as nothing found, never as a broken answer; the daily check still fails on them, so a changed prefix shows.
- **State file.** The state lives in `yt-music-search.json` in the app config folder. No file means the defaults
  (on). A file that is there but cannot be read, is over 4 KB or is not what the wall writes means off: no calls, no
  daily check, and Health says "Off: its saved settings could not be read. Press On to use it again." Either press of
  the switch writes the file again.
- **Where it shows.** Watch search: a "YouTube Music" shelf (tagged YT Music) above Playlists, up to two tiles,
  playlists first; Play, Save and Pin go through the same calls as a found playlist. Listen search: the chips read
  All, YT Music, Playlists, Albums, Songs. YT Music and Albums need neither the sign-in nor the Data API's day:
  with the day's searches used up the field stays live, asks the Data API nothing and new words land on YT Music
  (the same words again keep the chip he picked, with its stated line); signed
  out, the header keeps a search icon with All, YT Music and Albums, and a tile plays its list on the wall.
- **Its answers.** `ytmSearchStore.ts` keeps the last answer per place (Watch, Listen) and kind, so neither takes the
  other's. Words are compared trimmed and lower-cased everywhere (`wordsKey`). What is on screen without an answer
  for its words asks for it (`useYtmResult`), so a waiting line always has a call behind it.
- **Never an empty shelf.** Each state has its stated line: down ("YouTube Music search is down. Your YouTube results
  still work.", amber with the warning sign and Details in Tools), resting, used up, off, or nothing found.
- **Loud when down.** The Unwind status line shows an amber "YT Music search down" chip (the network alarm pattern)
  that opens Tools on Health. Tools, Health has a "YouTube Music search" row ("Down since 9:12 PM: YouTube changed
  its answer (daily check failed).", "Back since ...", "Reading normally. Last check ...") read straight from the
  shared store, which reads the health at boot and every 30 minutes while the wall shows. The row reads the store
  rather than `reportRead` because Rust owns the state and its own canary; there is no front end read to report.
- **Switch.** "Use YouTube Music search" (On, Off) under the row is stored in the state file; while off Rust refuses
  every call and the daily check. Off puts the stated off line in an open shelf or chip; On asks the words on show again.
- **Logs.** `wall2-youtube.log` gets fixed words and counts only (`music-search-ok`, `music-search-failed shape`, `music-canary-failed`, `music-down`,
  `music-back`, `music-off`, the kind word, the status and the time taken): never a query, id, title or address.
- **Terms.** This uses YouTube Music's own web endpoint outside the Data API (YouTube API policy III.D.7 and the Terms
  of Service); the owner accepted that. It carries no account, so no account is at risk.
- **Development.** `?ytm=ok|degraded|empty|down|shape|limited|spent|off|file` picks the mock's state; the review area is
  `scripts/areas/youtube-music-search.mjs` (gallery states and the Watch shelf fit rules).

### Discover

The first tab on Listen's YouTube side: a row of nine mood chips (See all shows every mood and genre the page names),
then New albums and singles, New music videos, and Played on the wall. Rust: `src-tauri/src/wall2_youtube/discover.rs`;
front end: `discoverStore.ts`, `Discover.tsx` and `CoverTile.tsx` in `src/unwind/ytmusic/`.

- **Anonymous.** One GET of the public `https://music.youtube.com/explore` page, and `/new_releases` only when a shelf is
  missing from it. No cookie, visitor id, sign-in or key, and no header the search does not send; no redirect is followed.
  The page is capped at 4 MiB and 12 seconds.
- **Strict reading.** Only the shelves found by their own page ids are read: at most 24 covers each (albums starting
  `OLAK5uy_`, videos with an 11 letter id) and 60 mood names. Ids, pictures and text pass the same checks as the search,
  and a video keeps only its own picture. The page comes in the language of the machine's address: when its small line is
  not in the English words the reader knows, the cover shows without the type and the artist, never with a wrong one.
- **Its own budget.** 12 page reads a Pacific day, an answer kept 6 hours (also on disk, so a restart asks nothing),
  30 minutes between tries after a failure, an hour's rest after a 429. The switch, the rest and the budget are looked at
  right before each page goes out, so Off also stops a second page that was waiting its turn. Turning Discover on reads
  at once when its tab is on screen.
- **Never an empty shelf.** When a read fails the last good shelves stay, with a stated line over them (down, the page has
  changed, resting, reads used up, off) and the day they are from. The Unwind status line shows "YT Music Discover down",
  and Tools, Health has a "YT Music Discover" row with a "Use YouTube Music Discover" switch.
- **Moods.** A chip runs YouTube Music search for playlists with the mood's name, on that search's own budget. A mood's
  own page is not read.
- **Covers.** An album or playlist on Discover opens through `openCover` (`openList.ts`) on the songs page of the Watch
  card (see "Songs page"), where nothing plays until Play, Shuffle or a song is pressed. Discover is on Unwind's Listen
  tab, so the press brings the Watch tab up; Listen keeps Discover open for the way back. A video plays at once with the
  ones after it. Play and Shuffle in a cover's menu still start it in Listen, and a tile on Saved still opens its songs
  inside Listen (`openList` in the same file). The bookmark on every cover, Played on the wall
  included, keeps it in Saved.
- **Logs.** `music-discover` lines carry fixed words and counts only.
- **Development.** `?ytdisc=ok|down|shape|downnew|limited|spent|off|slow` picks the mock's state; the review area is
  `scripts/areas/youtube-music-discover.mjs`.

## Run, test, build (web)

All commands run from the repository root (or `cd wall` and drop `--prefix wall`).

```bash
npm --prefix wall ci            # install exact dependencies
npm --prefix wall run dev       # dev server at http://localhost:1421
npm --prefix wall run typecheck # tsc --noEmit, strict
npm --prefix wall test          # vitest run (jsdom)
npm --prefix wall run build     # type check, then vite build into wall/dist
npm --prefix wall run preview   # serve wall/dist
```

In a browser there is no Tauri. `src/bridge/tauri.ts` then answers `invoke`
from a mock table (`mocks`); fill it from tests or dev code. An unknown command
rejects with a clear error. Inside Tauri, `invoke` calls the real command.

The Rust unit tests also run on Linux: `cargo test --manifest-path src-tauri/Cargo.toml` from the repository root, with `cargo` from rustup on your `PATH`. Install the Tauri system libraries first (the package names are for Debian or Ubuntu): webkit2gtk 4.1, GTK 3, libsoup 3, appindicator, librsvg, OpenSSL, D-Bus, libxdo, ALSA and pkg-config. The Windows-only parts (the `windows` crates, the Win32 and media-session commands, the Credential Manager store) are gated with `#[cfg(windows)]`, and the few that other modules call have plain stubs off Windows. A build off Windows exists only to run the tests; the app itself runs on Windows. The Windows CI build stays the final check.

## Home moods

Home follows the concept's `f_home` on the frame's zones (`screens/Home.tsx`,
`styles/home.css`): the left third (headline, day curve, weather and house, below) under the clock in the left wing; in the centre the
concept's smaller mood cards in one row, the Rooms row's place and the Sound block (see
"Sound on Home"); Around the house with the network card in the right wing. The Rooms
row (`home/Rooms.tsx`) and the House line render nothing until the home app reads them
(PRs 24 and 25): no placeholder card.

- **Left third** (`home/LeftWing.tsx`, `sunLine.ts`, `dayCurve.ts`, `SunCurve.tsx`, `OutsideRow.tsx`,
  `HouseLine.tsx`; rules under "Home left third" in `styles/home.css`): everything starts 23 px under the
  date (wall y 200, 458 px wide from x 136) and ends above y 470 (the room dots take up to two lines; the strip below, to y 510, is the Next line's). In order: the headline, the day as a
  low curve, one row for the weather outside, and the house row with its room dots. All of it redraws once
  a minute; nothing animates.
  - **Headline** (`sunHeadline`): from the horizon's own sun (`ribbon/sun.ts`), to the nearest minute. By day
    the daylight left; within 90 minutes before sunset "Sunset in N min" in amber; before sunrise the
    sunrise time; after sunset tomorrow's sunrise. A date with only a sunrise or only a sunset says that
    one time; a date with neither has no headline.
  - **Curve** (`dayCurve.ts` for the maths, `SunCurve.tsx` for the drawing): x is the time of day, midnight
    to midnight (458 px for 24 h); above the base line from sunrise to sunset, a dip below it at night. Only
    the two crossings and the sun's x are data; the hump's height (56 px) and the dip (13 px) are a drawing.
    The line is one smooth curve (`curveY`): four cubic segments (sunrise to noon, noon to sunset, sunset to
    the night low, the low to the next sunrise) that share their slope where they meet, so it passes through
    the horizon line exactly at the real sunrise and sunset with no corner, and never overshoots the 56 and 13
    px limits. A small soft dot marks each crossing on the line.
    The part of the day already travelled is at full strength, the rest at 38 percent; a disc on the hump
    by day, a ring on the dip at night. The two time labels sit 12 px outside their crossings; on a long day
    a label drops its glyph, then its AM or PM, so it always fits between its crossing and the box's edge.
    Hover card: both times and the day's length. Text alternative: "Sunrise 7:13 AM, sunset 4:33 PM, the sun is
    past its highest point". A date with no sunrise or no sunset draws no curve.
  - **Outside row** (`OutsideRow.tsx`): "50° outside, partly cloudy" and the day's high and low, from
    `useWeather()` (nothing is added under `weather/`). The hover card says when the reading was taken and,
    for the second source, which one. A reading more than a normal refresh old is dimmed and says "updated N
    min ago" in place of the high and low; with no usable reading the row is the one dim line the Unwind date
    line uses ("weather unavailable", its hover card says why); while the first read is out the row is left out.
  - **House row** (`HouseLine.tsx`): "68° inside. Lights on in two rooms." and a dot per room, as before. It
    stays hidden while the home app's desk routes are absent; not live, it is dimmed and says "as of" at the
    right end of the dots row. The dots take up to two lines of 424 px: when the rooms do not all fit in two,
    the lit ones come first and the rest are counted as "+N more" at the end of the second line, only when both
    lines are full (the hover card names them). Each dot's hover card (`RoomLightsCard.tsx`, 300 px wide, its
    left edge on the dot) lists the lights that are on and answering the bridge: the room name and "3 on", then
    an amber dot, the name and the brightness ("80%", or "on" for a plug) per light, sorted by name, six rows at
    most and then "+N more". An off room says "Lights off"; a lit room with no light listed says "Lights on,
    none listed"; a stale read ends with "as of 9:41 AM". The card reads the shared rooms feed itself, so it
    changes when a read lands. With an older home app, or when its lights read failed, the rooms carry no
    `lights` and the card is the one line "Office: lights on". Dev knob `?lights=none|fail` leaves the field out.
  - Review script rules, gallery states and deliberate breaks live in `scripts/areas/left-third.mjs`.
- **Columns** are fixed (`.home-wing` 1, `.home-centre` 2, `.home-right` 3), so a zone
  that renders nothing never shifts the others.
- **Mood cards** (`home/Moods.tsx`, `home/MoodArt.tsx`): one card per mood the home
  app defines, in its order (today Still Working, Day, Evening and Late Night). Each card
  has painted art drawn as one SVG (Still Working a lit bulb rising from the far ridge on
  a bright blue night, Day a sun, Evening a striped sunset, Late Night a moon and
  stars; Movie and Goodnight are drawn too for when they exist, and any other mood gets
  a lamp glow) and the concept's line under the name where it has one (Still Working:
  "bright and focused"). Nothing fakes a mood the home app lacks. The last mood tapped
  carries an "On now" tag and a cyan ring. The cards are 150 px tall in one row; up to
  four share its width (277 px each beside a More card, 312 px with no More card), and
  with more than four a narrow More card follows and a click or the wheel slides by four,
  so the Sound block keeps its room. When the home app sends a schedule (`nextAtMs` on a
  mood; it does not yet), a mood due within the hour says "In N min". With Sonos not
  set up, not reachable or loading the cards grow to 300 px into the room it leaves.

The Home tab shows one card per mood the home app already defines
(at most 12). Tapping
one sets the lights through the home app. Nothing is ever applied by itself: the
list loads when the tab opens and every 10 minutes while visible, and only a tap
changes the lights. A tapped card shows a spinner, then a check for 2 seconds; a
failure shows a short amber message on the Moods line for 5 seconds. The last mood
tapped is kept per device (`wall2-last-mood` in local storage). The last good list is
kept too (`wall2-moods-cache`), so the cards stay, with a quiet amber "Home app not
reachable" on the Moods line, when the home app is briefly away; with no list ever
read, that line is all the row shows. When the home app answers with no moods, one
compact card says "No moods set up in the home app yet". "On now" marks the last mood
tapped on this wall; a mood set from a phone or a routine shows only once the home feed
carries the active mood.

**Still Working, not saved yet.** The home app sends `saved: false` on a mood in `GET
/api/moods` until that mood has been saved from its Moods editor (Still Working until the
first save). The wall draws that card dashed and quiet, its art faded, with "Not set up
yet" in place of its line, and a tap sends nothing (the home app would answer 409). A mood
without the flag counts as saved. The flag rides with the list in `wall2-moods-cache`, so
the quiet card stays quiet while the home app is away. Applying Still Working takes about
6 to 7 seconds in the home app (it waits before the Lutron levels), so `wall2_apply_mood`
allows 20 seconds. A newer press that supersedes an older one makes the home app answer
`{ok:true, superseded:true}`: the command returns `{superseded:true}` (only the exact
boolean true counts) and the page then shows no check, no "On now" and does not save the
mood as the last one, because that press did not run; the newer press's own answer marks
its mood. The Unwind room chips skip their mark the same way, and a mood key says "A newer mood took over" instead of "Lights set". The "On now" and "In N min" tags are 16 px.

The Condo cards also carry three scenes after the home app's moods: Romantic Mode, Movie Mode
and Fireplace Cozy. `wall2_moods` reads the home app's routines (`GET /api/routines`, a list or
`{routines: [...]}`), keeps only the ids `romantic_mode`, `movie_mode` and `fireplace_cozy` in that fixed
order, labels each with the routine's name and puts its description under the name when there is one. A
routine the home app does not have is skipped, and if the routines cannot be read the moods still come
back without the scenes. A scene item carries `kind: "scene"`. Tapping one makes `wall2_apply_mood` send
`POST /api/routines/<id>/start` with no body (the route the home app's Scenes tab uses); the native side
starts only those three ids, so the page cannot start any other routine. The mood art draws Gaming (a
synthwave sun over a neon grid), Recording (an ON AIR sign over a sound meter), Romantic (a pink moon with
hearts), Fireplace (a campfire with sparks) and Movie (the screen drawn low so it shows whole) as small
scenes in the hills. The suggested music chip has no icon; its tooltip still says it is suggested.

The commands are `wall2_moods` and `wall2_apply_mood` in
`src-tauri/src/wall2_home.rs`. They read `homeBaseUrl` from `feeds.json` like the
network tile and call two home app routes: `GET /api/moods` (the keys of `moods`
are the ids) and `POST /api/moods/<id>/apply` with no body. Ids must match
`^[A-Za-z][A-Za-z0-9]{0,31}$` and are checked before any request. Errors are
short and never hold the address: 409 reads "Moods are not set up in the home app
yet", 404 "Unknown mood", anything else "Could not set the mood". The requests
use the same 8 second timeout, 1 MB cap and no redirects as the other feeds (the apply
request alone waits 20 seconds). With
no `homeBaseUrl` the row says "Not set up"; with no moods it shows the one compact card.

### Sound on Home

`home/Sound.tsx`, `home/NowBlock.tsx`, `home/wallVideo.ts`, `home/useSonos.ts`, `home/soundModel.ts`,
`src-tauri/src/wall2_sonos.rs` (its reads and the cover fetch: `wall2_sonos_read.rs`; its log: `wall2_sonos_log.rs`).
The owner's Sonos service on the home box, read every 30 seconds while the wall is
visible. Nothing on the wall plays or changes volume without a click, and one deliberate
click is one write: the second click of a double click and the repeats of a held key are
ignored, and each control stays latched for 800 ms after its write settles.

- **Quick play**: five buttons, in this order: Morning, Day, Evening, Late Night, Workday.
  Each is the music routine whose name carries that word as a whole word ("Workday" never
  reads as Day; "late night" may be one word or two; case is ignored). The button's label
  is exactly the word, whatever the routine is called; the tooltip has the routine's own
  name, favourite and volume. A word with no matching routine has no button, and when two
  routines carry the same word the first by name (case-insensitive, then by key) wins, and a routine used by an earlier tile is skipped. **More** holds only three mood tiles, Upbeat (orange, confetti),
  Romantic (rose, heart) and Reading (blue, book), the first routine by name that carries each word and is not a quick play
  (the favourite and volume are in the hover text); no other routine and no speaker control is listed. Under the tiles a closed
  "Choose a favorite" dropdown reads the Sonos favourites (`bridge/sonosFavorites.ts`) when first opened; a long name ends in
  an ellipsis, a pick plays it on the current group and asks first when the service answers `needs-confirm`. The card's
  hover text is the wall's own 18 px card (`tip`), not the browser's. Under the song line a play row (back, pause, next) of
  equal buttons fills the width, above Studio lights; Key lights and Panels are the same switch pills as on the other pages, of
  equal width, with a square Fine tune button, and the Panels word opens the panel effects list under it. The cover carries a
  small round speaker badge. The one of
  the five that fits the hour is tagged "Suggested" (from the tiles only; morning 5 to 9 AM, Workday then Day
  on weekdays to 5 PM, Day then Workday at weekends, evening to 9 PM, late night after).
- **Unforced plays**: a click triggers the routine without `force`, so its own skip
  conditions apply. Only a JSON `skipped: true` answer is a skip (a list of left-alone
  speakers means the routine ran); the service gives no reason, so a skip says "Skipped:
  this routine's own conditions say not now" beside the heading with a **Play anyway** button (tooltip "ignores this routine's own
  conditions") that sends the forced call; it stays on offer for a minute.
- **Started**: the service does not say which routine is playing, so "On now" is never
  claimed. The routine last started from this wall says "started N min ago" only while
  what plays is evidently what it started: the first read with music records its group;
  nothing playing, "Sonos Off", another group, or no group to tell by clears it for
  good; it never lasts past an hour (`wall2-sonos-last-play` in local storage).
- **Where**: three places, in this order: Office, All Speakers, Common Areas (title case,
  like the buttons around them). They are the service's group presets whose names start
  with those words; the label drops anything in parentheses ("Office (Work)" reads
  "Office"), and other presets are not shown. The three buttons share the row's width
  equally, up to the "Sonos Off" button, with their icon and label centred; the one in use
  keeps its look and its share and shows the same label as the others. The preset whose
  grouping matches the speakers' groups now is marked (Rust compares them).
- **Loading**: Home's centre draws at its final sizes from the first paint: the mood row at
  the height it has with Sound present, and a Sound skeleton of the real block's height
  (quiet shapes, no spinner, no text). The tall-mood layout is chosen only once Sonos has
  said "not set up", has failed, or has been silent for 2.5 seconds, and that change is
  one slow fade (600 ms height, instant under reduced motion); Sound arriving late after
  the fallback fades back the same way.
- **Volume**: one slider for the current group (the group with the most speakers
  playing music; a speaker on line-in carries the PC's sound and is left out). It moves
  each speaker by the same step from its own level (clamped); a speaker with no level
  reading is left out, the label and tooltip count only the ones that move, and the
  result says "3 of 4 speakers changed". It sends one change when
  the pointer lets go or the arrow keys settle (400 ms). It holds the pointer while
  dragging, so a release outside the window still finishes it; a cancelled pointer, a
  window blur or the slider turning off mid-drag puts it back. **Speakers** opens every
  speaker with its state and its own slider; a speaker on line-in says "PC audio" and
  offers "PC volume" (the Windows volume control) instead of a Sonos slider. The slider under the Unwind clock does
  not drive these speakers (see Unwind, Volume).
- **Asks first** in a bar over the card, naming what it would do: any volume above 40
  (whatever the last read said the speaker was at); a routine above 40 or at a volume it
  does not name; a preset that would leave a speaker above 40 or at an
  unknown level ("Studio is at 100. Apply anyway?"), unless the preset itself sets that
  speaker to 40 or less (a line-in group, the PC's own sound, does not count).
- **Play and pause**: "Sonos Off" pauses every speaker while music plays; with nothing
  playing the button names the suggestion ("Play Evening") and is off when no routine fits
  the hour. The service has no resume command, so there is no Play after a pause. Back and
  next on the music appear only when the sound service says it has them (see "Now Playing").
  **Sleep** offers 30, 60 or 90 minutes (5 minute fade); the soonest running timer shows
  its minutes left and cancels on a click.
- **Now Playing** (`home/NowBlock.tsx`, the rules in `styles/home.css`): the left of the
  card, one box of 390 by 226 at the default card (its rows give it its height; every layout
  is a layer that fills it, so a change of layout never moves the card), with three
  layouts and the quiet block. They cross-fade over 200 ms (none under reduced motion).

  - **Next line** (`HouseLine.tsx`, `nextView`): a third line under the room dots from the house read's `next`
    (`slot` day, evening or late-night; `at` an RFC 3339 time; `basis`). The home app learns it from when its
    Apple Home routines fired; the wall only reads it (`wall2_desk.rs` `shape_next`: slot, basis and time are
    checked strictly, the label comes from the slot, anything malformed is none). The slot's icon (sun, sunset,
    moon), the label in bold, then "in 42 min" within 60 minutes (rounded up) or "at 10:30 PM" beyond; amber in the
    last 15 minutes. Hover: "<Label> runs at <time> (Apple Home). Hidden while a mood is held, On Air is on, or
    nobody is home." Hidden when `next` is absent (older home app) or null, in the past, more than 26 hours off,
    or the house read is not live. It moves with the house read's minute poll. Dev knob `?next=far|soon|day|late|none|past`.
  - **Music alone**: a 136 px cover (the speaker glyph tile when there is no cover), the
    kicker "Now playing", the title on up to two lines, the artist, a time row with a 6 px
    bar when the track has a length (the position counts on each second from the read that
    carried it, never past the end, and stops while the read is not live; the one-second
    clock runs only while that bar is on screen; a station has no length and no bar, and
    the where line sits right under the artist), and the control row at the
    foot: back and next (40 px, only when the service has them), pause (44 px, cyan), then
    the where line. A Spotify track on a house speaker uses the same layout with its own
    cover and times. A TV or line-in room is not music: the quiet words stay.
  - **The wall's own video alone** (`home/wallVideo.ts` reads the Watch store and acts
    through its own actions and `playerLink`; no second player is mounted): the same block
    with a cyan tile, "On the wall", the title, "YouTube video", "YouTube live stream",
    "YouTube playlist, 4 of 24" or "Twitch stream", the time row when the player reports a
    length, and pause or play, stop and "Open Watch" (to the Unwind place's Watch tab);
    back and next only for a playlist the player reports with more than one item. A Twitch
    item takes only Stop and Open Watch. While autoplay was refused the line reads "Click
    the video on Watch to start it" and there is no pause. A video that has ended is no
    longer shown. The Watch frame lives in the stage layer mounted for every place, so it
    keeps playing and keeps answering `playerLink.send` while Home shows (proved in
    `home/wallVideo.test.tsx`). A pause or play pressed while the frame is still loading is
    sent once the frame loads (`PlayerFrame.tsx` tells a newly loaded frame the store's paused
    state). If a back or next message is not taken (no loaded frame), both buttons stop with
    the hover "Open Watch to control this" until another item is on (by identity, also the same
    title replayed), the player reports (it has started, or the frame has loaded and answers),
    or Home is shown again.
  - **Both at once**: two halves with a hairline, the video above the music; each half has
    a 92 px picture, kicker, one-line title, two small lines and its buttons at the right
    (pause and stop for the video, pause for the music). The split view has no time bar
    and no back or next.
  - **Cover art**: the page never loads a cover itself. Rust fetches it (`wall2_sonos_art`,
    which takes no address from the page): the `albumArtURI` the last good read held for the
    playing speaker, only when it is `http` to a literal private IPv4 address on port 1400
    (a speaker's own address) or `https` to `i.scdn.co` or `mzstatic.com` (or a name under
    them), rebuilt from checked parts (no user info, fragment, backslash or non-ASCII),
    never following a redirect, with a 3 second limit for everything, at most 400 KB, a
    status of 200 only, and bytes that begin as a JPEG, PNG or WebP (whatever type was
    declared). One fetch per distinct address (the last result, a failure too, is kept in
    memory only; a failed address is tried once more when asked for 30 seconds or more after
    the failure, never a third time, and an address that is not allowed never). The summary
    carries a short opaque key for the cover (a hash of the address, never the address), and
    the page fetches again when that key changes, whatever the title is; the previous cover
    stays while a new one is on its way for at most 2 seconds, and a track with no cover shows
    the glyph at once. Every failure answers nothing and writes one fixed word to the Sonos
    log (`failed art refused|too-big|not-image|timed-out|no-answer|bad-answer`), never the
    address. Without a cover the glyph tile shows.
  - **Back and next for Sonos**: `GET /api/capabilities` is one more optional read beside the
    others; `{ "skip": true }` (exactly) makes the summary's `canSkip` true, anything else
    (a 404, a failure) leaves it false and the two buttons are not drawn. The commands
    (`wall2_sonos_skip`, direction exactly `next` or `previous`) are refused unless the last
    read said `canSkip`, is under two minutes old and music plays; they send `POST
    /api/action/next` or `/api/action/previous` with `{}`; only a JSON answer whose `ok` is exactly `true` is
    done (any other successful answer is "Sonos could not do that"), and a 4xx with
    `{ "error": "cannot-skip" }` shows "This station cannot skip", `nothing-playing` shows
    "Nothing is playing". The page reads the summary again after it. The two buttons show busy while the
    write runs and through the 800 ms latch after it (a second click inside it sends nothing).
    Pause still pauses every speaker.
  - Dev mocks: `?np=` takes `station` (no length), `noart`, `skip` (back and next), `skipfail`
    (a skip refused as a station that cannot skip), `long` (long title and artist) and `tv`
    (the studio plays a TV input);
    the wall's video comes from the Watch mocks (`?watch=mock&wlist=three|many&wplay=<n>&wplace=home`,
    `wstate=refused` for the click wait). Review script: `scripts/areas/now-playing.mjs`
    (gallery states, and fit rules with a deliberate break for each).
- Every action shows a brief result beside the heading ("Playing Evening", "Could not
  reach Sonos", "Some speakers did not change", which reads again at once). A read that
  failed twice in a row, or one over two minutes old, dims the card, says what happened
  and turns every control off. Every read, from the 30 second cadence or by hand, is the
  first of a pair: when it fails the page reads once more 5 seconds later (one at a time,
  never while the wall is hidden, dropped when it is closed), and until that second read
  ends the card shows what it showed (a healthy card as it is, a dimmed one with its line
  and kind). Only the second read's failure changes what is shown (two different kinds in
  a row: the second), and any good read clears the line at once, so a dimmed card
  recovers within 5 seconds of the service answering. The amber line names the kind of
  failure, then the age of the last good read: "Sonos did not answer in time. Last good
  read 1 min ago" (the 4 second limit passed), "Sonos cannot be reached. Last good read
  1 min ago" (no connection, or it was reset) or "Sonos sent an answer the wall could not
  read. Last good read 1 min ago" (a status other than success, or a body that was
  unreadable, too large or not JSON). Under a minute the age reads "less than a minute
  ago"; with no good read yet the line is the first sentence alone. A card that is only
  old, with no failed read (for example just after the wall was hidden for hours), says
  "Checking Sonos. Last good read 3 h ago" and names a kind only after a read has failed.
  With no reading at all, the line and the card's body use the same first sentence
  ("Sonos cannot be reached. Checks again every 30 seconds."). The Tools drawer's
  Sound row says the same first sentence. The 30 second cadence, the two minute rule and
  the lock on writes are unchanged. Never reached shows one compact card; no
  `sonosBaseUrl` shows one line saying what to add. With the moods out as well, the
  centre shows one status card instead (`home/CentreStatus.tsx`, `home/centreSources.ts`):
  each source and its state in plain words, the age of its last good read, the key to
  add when not set up, and **Check again** for both.

Rust (`wall2_sonos`, every command answers the `wall2` window only): reads `GET
/api/status`, `/api/speakers` and `/api/routines` (all needed), `/api/groups`,
`/api/group-presets`, `/api/scenes`, `/api/sleep-timers` and `/api/capabilities` (each may fail alone), side by
side, with a 4 second timeout, no redirects and a 1 MB cap per answer. An answer with
more than 500 entries in a map or list is refused as malformed, and collecting stops at
each cap. The summary is bounded (24 speakers, 24 groups, 12 presets, 48 routines, 12
scenes, 6 timers, the soonest first, one that ended over a minute ago gone; an end time
may be an ISO time, a number or a number in a string), names are cleaned to one line of
at most 60 characters, a speaker whose name would not survive the round trip is left
out, and only enabled music routines and the pause, group and ungroup controls are kept
(TV volume profiles set volumes of their own and are left out; a music routine carrying
any other volume key has no known volume). Writes, each built in Rust and checked
against the last good read (at most two minutes old; a key, preset, speaker, group or
timer id not in it is refused), go out on an agent that never reuses a pooled
connection, so the client never re-sends one: `POST /api/trigger/<routine key>`
(unforced; its answer becomes "started" or "skipped" with one of three fixed reasons,
never the service's text), `POST /api/trigger/<key>?force=true` only with `force: true`
for the key whose last unforced call was skipped within a minute, `POST
/api/group-presets/<id>/apply`, `POST /api/action/volume` `{room, volume}` per speaker
(a group's per-speaker writes in parallel, line-in, offline and unknown-level speakers
left out; 0 to 100, clamped), `POST /api/action/pause-all`, `POST /api/sleep-timer`
`{minutes, fadeMinutes: 5}` (30, 60 or 90 only), `DELETE /api/sleep-timer/<id>` and the skip
described under "Now Playing". The track's `duration` and `position` (finite numbers, 0 to
86,400 seconds; a zero or missing length gives no time at all, a position past the length is
clamped to it) travel in `nowPlaying` with a flag for a cover address that may be fetched.
Each "asks first" case above answers `needs-confirm` without `confirm: true`. Errors are
fixed strings ("Could not reach Sonos", "Sonos could not do that", "Sonos status is out
of date", "Some speakers did not change"); a failed summary read answers one fixed word
for its kind instead: `timed-out`, `no-answer` or `bad-answer` (the page words them as
above). Writes keep their fixed strings and nothing else is logged. Dev mocks
(`bridge/devMocks/sonos.ts`) take `?sonos=off|down|sparse|heavy|quiet`, `?where=office|all|common|none`
(the place in use), and `?sonos=timeout|dropped|garbled` (a good first read, then a failed
read and a failed second try of that kind: the dimmed card with its line) or
`?sonos=pending` (the same, but the second try never answers: one failed read waiting,
nothing shown). A dev review frame (`?hz=&at=`) shortens the 5 second wait to a quarter of
a second, so these states show at once in the gallery and the fit check; the real timers
are proven by the unit tests;
`?moods=five|many|none|off|down|unsaved` sets the mood cards (Still Working always first;
`unsaved` sends it with `saved: false`).

**The Sonos log.** `wall2-sonos.log` and `wall2-sonos.log.1` in the app's log folder hold
one line per failed read and one per successful read that took over 2 seconds:
`<failed|slow> <read> <kind> <HTTP status or 0> <milliseconds>`, for example
`failed status timed-out 0 4003` or `slow status none 200 2310`. The read is one of
`status`, `speakers`, `routines`, `groups`, `presets`, `scenes`, `timers` or `lists` (an
answer with too many entries); the kind is `timed-out`, `no-answer`, `bad-answer` or
`none`. Every failed read is written, the optional ones too, so the file shows whether
everything failed at once or only the needed reads did. The file is opened for append and a
start never truncates it. At 64 KB it moves to `wall2-sonos.log.1` (replacing an older
one) and a new file starts, so the two together never pass about 128 KB and the newest
lines are always in `wall2-sonos.log`. A file that cannot be opened, moved or written
loses its lines and never blocks a read. Only fixed words and numbers are ever written: no
room, speaker, routine or track name, no address, no answer text. It exists to tell a slow
answer from no answer: lines with `timed-out` and a time near 4000 mean the service
answered too slowly; `no-answer` with a small time means nothing was listening. If the
amber line shows again, send both files.

### Around the house (Home, right wing)

`home/Chores.tsx` and `home/useChores.ts`: the next open tasks tagged `home` (a
tag, not a list; five rows in view, see "Home round two") from `wall2_tasks_summary({ tag: "home" })`, with "N more can wait"
for the rest. The pill shows the time for a task due later today at a set time, else
its estimate, in a fixed 62 px column; the row's tags sit before it (see "Tags on task rows"). Ticking the circle shows "Done." with the title struck through, an Undo
button and a thin bar for five seconds (`tasks/pendingTick.ts`); only then (or when the
place changes) is the chore saved with `wall2_task_done`, hidden after 2 seconds and the
list read again. Undo puts the row back and saves nothing. A failed save brings the row
back with "Could not complete." and Retry. Read on show and every 2 minutes while visible.
Each read takes a generation number (as in `tasks/useTasks.ts`), and only a read that
started after a tick's save settled may bring that row back, so an older read landing
late cannot restore a finished chore. A failed read after a good one keeps the rows,
dimmed with the count, and puts a quiet amber "Task app not reachable" by the heading.
With every shown chore ticked it says "Loading the next ones" until the refresh lands
("Could not load the next ones" if it fails). "Not set up", "Task app not reachable"
and "Nothing waiting around the house" are one line each. The tick's tap area is the
button itself, 52 by 44, inside its own row; titles stay on one line with an ellipsis.
Clicking a chore's title (not its tick) opens it in the task app with
`wall2_open_task` (see "Task card").

**Today only.** A small chip beside the heading (the Sound card's place-chip look, cyan when
on) filters the card. It is on by default and the choice is kept per viewer in local storage
(`wall2-chores-today-only`, `home/useChores.ts`). On, the read adds the task app's `due:
"today"` filter (see `wall2_tasks_summary`): tasks due today or overdue, overdue first, and a
task with no due date is left out, so the card only holds what needs doing now. Off, it reads
every `home` task as before. With the filter leaving nothing it says "Nothing for today".
Dev mocks: a `?chores=` state turns the chip off unless `?todayonly=on` is added, so the
older chore states keep their undated rows. Fit check: `--area=due-today` adds the Today only
state and a rule that the chip sits beside the heading inside the card (16 px text).

**Fit check** (not run by CI, it needs a Chromium binary):
`node scripts/home-fit-check.mjs /path/to/chrome [shot.png]` (or `CHROME=... npm run
fit:home`) builds a development bundle, opens Home at 16:36 in headless Chromium, gives
every chore a long title and checks that the right wing stays inside the 490 px band,
that titles stay on one line, that three alert rows show and that no two tick hit areas
overlap. It prints what it measured and exits 1 on any failure. `npm run fit-check`
checks the Home centre too (and `--area=still-working` the Still Working card, saved and
not set up yet): the mood row and every part of the Sound card inside the
band with Sound at its fullest (many moods, many speakers, long names, a sleep timer),
typical, sparse, not reachable and not set up, the one status card when both sources are
out, and the Speakers and More pop-outs open.

## Run and build inside Tauri

`src-tauri/tauri.wall2.conf.json` is a second Tauri config. It overrides only
the product name ("Ridgeline"), identifier, version, the `build` block
(dev URL `http://localhost:1421`, build commands, `frontendDist` at
`wall/dist`), one window (label `wall2`) and the `bundle` icons and installer
settings described below. Everything else comes from `src-tauri/tauri.conf.json`.

**Window.** The window is labelled `wall2` and gets its own narrow capability,
`src-tauri/capabilities/wall2.json` (`core:default` only; the old `default`
capability is not loaded). This limits core and plugin permissions only; the
app's own commands stay callable from Ridgeline until a later change adds a command
list in `build.rs`. It is borderless, not resizable, not always on top
and not in the taskbar; the tray icon shows it ("Show Window" or a left click)
and quits it, and its tray menu has no "Toggle Fullscreen". At startup Rust
sizes it to the monitor that is exactly 2560 by 720 physical pixels, else the
monitor with the smallest height, else the primary monitor. When a monitor is
added or removed it moves back onto an exact 2560 by 720 monitor if one is
present. If none is, it stays where it is, and the stored target is cleared so
a DPI change cannot push the window back to coordinates that are now off
screen; it re-places itself when the strip returns.

**Placement and its log.** `src-tauri/src/wall2_window.rs` lists monitors with
Win32 and places the window with `SetWindowPos` on its handle: move onto the
monitor, set the full rectangle, read it back, retry up to 3 times. A window
subclass (Ridgeline only) re-applies the target after every `WM_DPICHANGED`, since
a display scale change while crossing monitors can otherwise undo the move. At
startup it places hidden, shows, places again, then re-checks at about 250 ms,
1 s and 3 s. Every step is written to `wall2-placement.log` (truncated at each
launch, about 256 KB at most): Windows build, DPI awareness, each monitor
(name, position, size, work area, DPI, scale, primary), the chosen target and
why, the window rectangle, client size, DPI, scale and visibility after each
step, DPI changes, and Moved, Resized and ScaleFactorChanged events for the
first 30 seconds. It holds no user, host or token data. To find it, paste this
into the Explorer address bar:

```
%LOCALAPPDATA%\com.havens-consulting.widget-wall2\logs
```

```bash
npm ci                  # root install, provides the Tauri CLI
npm --prefix wall ci    # dev:wall2 starts Vite from wall/, so install it first
npm run dev:wall2       # tauri dev with the second config
npm run build:wall2     # tauri build with the second config (installers)
```

`build:wall2` runs `npm --prefix wall ci && npm --prefix wall run build` first.
The old app is unchanged: `npm run tauri build` still builds "Widget Wall".

**Installer files.** `build:wall2` writes `Ridgeline_<version>_x64-setup.exe` (NSIS)
and `Ridgeline_<version>_x64_en-US.msi` under `src-tauri/target/release/bundle/nsis/`
and `.../msi/`, next to `widget-wall-desktop.exe` (the executable keeps the crate's
name). CI uploads all three as the artifact `widget-wall-2-windows`; the artifact
name did not change with the product name.

**Icon.** The icon set is in `src-tauri/icons-ridgeline/` (`icon.svg` is the
source; `make_icons.py` redraws the PNGs and `icon.ico` from it, see its header).
`tauri.wall2.conf.json` points `bundle.icon` at it. The window icon and the tray
icon are the first frame of the first `.ico` in that list, taken as one bitmap
that Windows scales for every size it needs, so `icon.ico` stores its 32 px frame
first (then 16, 24, 48, 64 and 256); a 16 px first frame, which is what Tauri's
own icon command writes, would be stretched and blurry. The executable's own
icon is the same file, and Windows picks the best frame for each size there. The old app's `src-tauri/icons/` is not used by this build.

**Name, identifier and your data.** Renaming changes the name only. The app
identifier (`com.havens-consulting.widget-wall2`) is unchanged, and Tauri keys the
config folder (`feeds.json`, `meet.json`, the keys file), the local data folder
(web view storage, so saved settings and local storage), the cache and the logs
folder by the identifier, not by the product name. The Credential Manager entries
for Spotify and Microsoft sign-ins are named `WidgetWall2/<service>/...` by the
code, not by the product name. None of them move.

**Installing over an existing "Widget Wall 2".** The bundler derives the install
folder, the Installed apps entry and the Start menu and desktop shortcuts from the
product name, and the default MSI upgrade code from `<productName>.exe.app.x64`.
So a plain rename would install a second app beside the first. Two settings
prevent that:

- `bundle.windows.wix.upgradeCode` is set to the code the old name produced
  (`45c8f91e-8224-55fe-92ae-75e0e555cffa`), so the new MSI upgrades an old MSI
  install of Widget Wall 2.
- `bundle.windows.nsis.installerHooks` loads `src-tauri/ridgeline-installer-hooks.nsh`.
  Before installing, it finds an old setup.exe install through the old name's own
  registry keys and runs only that install's `uninstall.exe`, silently and in update
  mode (which skips deleting app data). Once the old uninstall entry is gone, it
  also removes the old Start menu and desktop shortcuts and the old install-folder
  key, which update mode leaves behind. Nothing is done if the old install is not
  there. The app itself creates no sign-in (Run) entry; the hook only moves an
  existing Run entry that pointed exactly at the old exe to the new name.

Only like for like replaces the old install: the new setup.exe replaces an old
setup.exe install, and the new MSI replaces an old MSI install. An MSI followed by
the setup.exe (or the reverse) leaves two entries; then remove the old one in
Installed apps.

If the old install cannot be removed (the uninstall fails, or its Installed apps
entry is still there afterwards), the installer shows one message and installs
Ridgeline beside it. It never aborts, and the installer itself removes nothing in
that case (the old uninstaller may already have partly run before it failed). Remove Widget Wall 2 afterwards in Windows Settings, Installed apps.

The silent old uninstall closes every running `widget-wall-desktop.exe` of the
current user, which includes the first app ("Widget Wall"), since both use that
file name; start it again afterwards.

After the first install, Installed apps should show one entry, "Ridgeline". If it
also shows "Widget Wall 2", uninstall that entry and leave the "delete the
application data" box unticked. A pin on the taskbar cannot be moved from the
installer: unpin the old icon if you had pinned it, and pin Ridgeline.

## Where things are

- Design surface: `wall/src/stage/fitScale.ts` holds `STAGE_WIDTH` (2560),
  `STAGE_HEIGHT` (720) and the pure `fitScale(windowWidth, windowHeight)`. The
  scale is `min(width / 2560, height / 720)`, exactly 1 at 2560 by 720.
  `wall/src/stage/Stage.tsx` applies it with a CSS transform and recomputes on
  resize. Lay out everything in design pixels inside the stage.
- Horizon: `wall/src/horizon/`. See "The horizon" below.
- Tokens and fonts: `wall/src/styles/tokens.css`, fonts and their licences in
  `wall/src/assets/fonts/`.
- Rail and places: `wall/src/rail/Rail.tsx`, store in `wall/src/state/places.ts`.
- Clock: `wall/src/clock/` (takes an injectable `now`).
- Tests sit next to the code as `*.test.ts(x)`.

## The horizon

A painted west view from across a lake: Olympic mountains, a small Seattle
skyline, the lake in front. It is drawn on one canvas by `HorizonCanvas.tsx`.

- **Renderer.** `renderer.ts` is the original hand-tuned drawing code ported to
  TypeScript. The maths and every constant are unchanged, so treat it as art, not
  as code to tidy. `draw(ctx, HorizonDrawOptions)` documents every option.
  The terrain (public elevation profiles) is one panorama, `terrain/pano.json`, from
  azimuth 128 (Rainier, to the south) round to 300 (the Olympics, to the west). The
  older single views `terrain/west.json` and `terrain/south.json` are imported only by
  `pano.parity.test.ts` (through `registerTerrain`), so they are not bundled; that test
  checks the panorama draws within 0.5 percent of the stage height of them for 99
  percent of the skyline (the worst sample is 4.1 px, on a cliff on Unwind).
- **Public API.** `index.ts` exports `drawHorizon(ctx, options)`, `HorizonOptions`,
  `sun`, `when`, `CAMERAS` and `blendCamera`.
- **Cameras.** `cameras.ts` holds one framing per place (`work`, `home`,
  `unwind`). Changing place glides the camera there over 1.6 seconds with a cubic
  ease (`blendCamera(from, to, t)`); the glide starts from wherever the camera is,
  so interrupting it is smooth.
- **Morning view.** On Home, from 5:00 AM up to 11:30 AM local time, the camera swings
  south to Mount Rainier (`HOME_MORNING` in `cameras.ts`: azimuth 132 at the left edge,
  42 px per degree, terrain exaggerated 1.9, horizon at y 582 like Home's west view,
  snow line 0.86 against 0.84 on the west presets, and no ripple). Every camera looks at
  the same panorama, so the turn is a camera move, never a fade. The first turn from a
  west camera to Rainier each local day (used up once it passes half-way, so tapping away
  sooner keeps it; kept in memory, so a restart may play it again)
  is the cinematic move (`cinematicCamera`): 4.6 s, every number on a sine ease
  `0.5 - 0.5 cos(pi k)`, plus a pull-back (`ppd - 10 sin(pi k)`) and a lower horizon
  (`hy + 14 sin(pi k)`), so it widens mid-turn and then pushes in on the mountain. It is
  clamped to the panorama (`az0` at least 128.3, right edge at most 299.8). Later turns
  that morning and the 11:30 AM turn back use the plain glide: any move of more than
  40 degrees (`SWING_DEGREES`) takes `SWING_SECONDS` (3.2 s, cubic ease) instead of 1.6.
  The length comes from the move's logical ends (the camera it was heading to and the new
  one), so a turn back that interrupts another move part-way still takes the full 3.2 s.
  Seattle slides out to the right on the way round and back in on the way back. The clouds
  turn too: `HorizonCanvas` passes the renderer `cloudShift = (221.5 - az0) * ppd * 0.35`
  (`cloudShiftFor`), so they slide the same way as the land at about a third of its speed
  and wrap round the stage; on the Work camera the shift is 0 and the clouds sit as before. The rest
  of the day Home keeps the west view. `homeCameraFor(date)`
  holds the rule and `cameraFor(place, ms)` applies it to Home only; Work and Unwind never
  change. `HorizonCanvas` looks again once a minute, so 5:00 AM and 11:30 AM take effect
  while Home is open.
- **One canvas, no cross-fade.** Every camera is on the one panorama, so every change of
  view, entering Home in the morning and 11:30 AM passing included, is a camera move on a
  single canvas. The ripple has a camera gate (`stepEchoGate` in `echo.ts`): a move to a
  camera with `ea` 0 (Rainier) ramps it out over its first 0.6 s, it stays off while Rainier is
  the view and while the turn away runs, and it ramps back in over 0.6 s once that turn
  settles. So the filled echo never crosses Rainier and never pops. Reduced motion and the review still
  switch instantly.
- **Real time.** The sun, sky and city lights come from `Date.now()`, passed in
  as the `now` prop of `HorizonCanvas` (inject one in tests). The hour is never
  taken from the place. The music ripple (`echo`) and the moon are
  passed in as options; see "Audio, ripple and moon" below.
- **Frame loop.** About 30 frames a second on `requestAnimationFrame`, none while
  `document.hidden` (`pacing.ts`). The backing store is stage scale times
  `devicePixelRatio`.
- **Sky layers** (`sky.ts`). A screen that puts a picture in the sky (Watch) holds a claim
  with `useSkyClaim(id, claim)`: `front` (an element), `boxes` (stage rectangles its picture
  covers), `clear` (stage rectangles of cards the moon keeps clear of) and `noMoon`. A card
  claims its own drawn box with `useSkyKeepClear(id, element)` (read again when its size
  changes). An element no longer in the page is no host: the main canvas then draws the whole
  picture that frame, and `useSkyClaim` replaces the claim without it as soon as it leaves the
  page. While a claim gives an element, `HorizonCanvas` mounts a second canvas
  in it (`.horizon-front`, fixed to the stage so it covers it whatever the element's box, taking
  no pointer) and each frame draws the sky on the main canvas (`draw` with `part: 'sky'`: the
  sky, stars, moon, sun and clouds) and the ground on the front one (`part: 'ground'`: the
  ranges and their lines, the ripple, the city, the shore, the haze at the horizon, the lake
  with its lights and reflection, the grid and the grain, on transparency). The two parts make
  exactly the whole picture's canvas calls (a test), so outside the picture nothing changes.
  Two page layers sit between the canvases: the place veil (`.veil`), which the front canvas
  lays on its own pixels (`veil.ts`, 'source-atop', stops checked against frame.css), and the
  rail, which the front canvas would cover: it is cut at the main area's left edge
  (`MAIN_LEFT`) and the main canvas takes the ground left of it, copied from the front one.
  The front canvas follows the same frame loop, resize and camera glide, rests with the main
  one and draws nothing while the page is hidden. With no claim there is one canvas and the
  calls are the golden ones (a test, and gallery stills of Work, Home, Meet and Unwind compared
  pixel for pixel). The pixel proof in `npm run fit-check` draws Unwind at night, at dusk and at
  noon on one canvas and with the front layer claimed by an empty host in the main area, nothing
  between the two, and compares the screenshots pixel for pixel over the whole stage: 0 pixels
  may differ. Per frame with the layer on nothing is allocated for it (one options object, its
  `part` set before each draw; the sky part makes no rim gradient or glitter) and the veil's
  strength is read only when the front canvas comes and through a place change's transition.
  Dev builds only: `?sky=front` mounts the front canvas everywhere, `?sky=flat` never,
  `?sky=empty` claims it with an empty host (the pixel proof), `?skymoon=x,y,r` puts the moon
  at one place only (fit-check breaks and cost measurement).
- **The animated sky** (`src/backdrop/`). A slow animated sky behind the ridge on any page. Two styles, Colour wash (default) and
  Aurora, chosen in Tools, Display, Sky, with a "Show on" chip per page (Zen on by default; every chip off is the off switch).
  Stored under `wall2-sky` (`settings.ts`, `validateSky` drops unknown styles and pages). While the sky is on for the active page
  and no screen claims the sky, `HorizonCanvas` splits the picture as the front layer does but mounts the ground canvas in place
  (`.horizon-ground`, under the veil and the rail, so it skips the veil pass, the rail strip copy and the left edge cut, and the
  weather's middle layer goes the one canvas way), and `Backdrop.tsx` sits between the two canvases (`.backdrop-canvas`, 2560 by 582,
  plain alpha, no blend mode or filter). One WebGL context for the app (`shader.ts`, premultiplied output, a soft brightness cap),
  made the first time a page asks and kept. Cost: a 640 by 128 buffer at about 16 frames a second on Zen and 320 by 64 at about 8
  elsewhere; a frame guard halves the buffer (and keeps it halved for the session) when 20 frames average over 1.5 times the wanted interval; the loop pauses on idle, display off and lock (not on Zen), and waits on a timer between frames so an 8 frame a second page is not woken at every vsync; it stops (no frame requested) while the page is
  hidden, a screen holds the sky (Watch), Dream has faded the picture out, or the page is not listed; reduced motion draws one still.
  A lost or missing context turns the sky off for the session and the Sky panel says so. The colours come from the hour (`palette.ts`,
  from the renderer's `sun` and `pal`); each page has a gain ceiling (Zen 1, Unwind 0.6, Home 0.45, the rest 0.35) and, off Zen, the
  gain is held so the muted text keeps 4.5 to 1 (`legibleGain`, a unit test over every page and hour). When the sky stops being wanted the
  layers stay 700 ms so the fade finishes before the horizon goes back to one canvas. Pixel proof: `npm run gallery -- --only="sky proof"`
  then `npm run sky-proof` (a manual gate: run it by hand, it is not run in CI) compares each page on one canvas (`?sky=flat`) with the in place split and an empty sky layer
  (`?sky=place`) by the fit check's own rule (no pixel over 8 levels, at most 1 in 1000 over 2). Dev knobs: `?skyon=work,home`,
  `?skystyle=aurora|wash`, `?skyt=40` (the moment a review still draws).
- **Reduced motion.** With `prefers-reduced-motion: reduce` the horizon is drawn
  once a minute and cameras switch without the glide.
- **Review hook (dev server only).** Open
  `http://localhost:1421/?hz=<place>&at=<ISO time>`. The clock freezes at that
  time, the camera jumps to the place and one still frame is drawn with
  animation time 0. `hz` is `work`, `home` or `unwind`. Give the time an offset,
  since a time without one is read in local time:
  - `?hz=home&at=2026-11-11T16:30:00Z` (UTC)
  - `?hz=home&at=2026-11-11T16:30:00%2B01:00` (a positive offset needs `%2B`; a
    bare `+` is also accepted, but `%2B` is the safe spelling. A negative offset
    such as `-08:00` needs nothing.)
  - `?hz=home` follows the morning rule for that time, read in the browser's local
    time zone (not the offset in the URL): `at=2026-11-11T07:12:00-08:00` shows
    Rainier on a Pacific-time machine and the west view on a UTC one. No fade.

  To match the original demo pixel for pixel, run the demo at the same hour and
  camera with its echo ripple off (the moon is on for `unwind`, which the review
  frame draws) and the same animation time, 0.

### The weather layer

When the forecast says rain, or says it is very windy, the horizon draws weather inside its own frame
(`weatherLayer.ts` holds the state and the two draw calls, `weatherFx.ts` the drawing, a port of the
voted recipe, one look only). There is no canvas, timer or React state of its own, so the horizon's
rules come with it: nothing is drawn while the page is hidden, and Zen and Dream draw none (the horizon
effect returns before any drawing).

- **Order in a frame.** The sky part, then the back layer, then the ground part, the music lines and the
  lake reflection, then the mid layer. The mountains and the lake hide the back layer; the mid layer lies
  over the ground, over the dancing lines (it never reads the audio) and over the place veil (the picked
  pictures drew the streaks above it), and under Watt and every card, the clock and the text, which are
  page elements. With one canvas the mid layer is drawn on `WeatherOverlay`, a canvas the page puts right
  after the veil (`App.tsx`; it is emptied while the weather is off; without it the mid layer falls back
  to the main canvas, under the veil). With the front canvas (Watch, `?sky=front`) the back layer goes on
  the main canvas after its sky and the mid layer on the front canvas after its own copy of the place veil. The ground part
  begins by clearing its canvas (it is made for the front canvas, which starts empty), which with one
  canvas would wipe the sky and the back layer; so while the layer is on, that one `clearRect` is switched
  off for the ground draw (and restored after it), and the ground goes over the sky with the very calls
  the whole picture makes (no scratch canvas or copy of the ground). With the layer off the single whole draw is
  exactly the horizon's own.
- **What it draws.** Rain: the sky a little darker (a cached veil), slow mist banks behind the ridge (a
  cached strip redrawn every 0.25 s and slid with one image between redraws), 80 to 220 long streaks
  (`level` 0 light to 1 heavy) falling in front of the mountains to the far shore, rings opening on the
  lake, and mist on the water in steady and heavy rain. Wind: the streaks lean from 12 to 34 degrees and
  fall a little faster, the mist moves along, five lanes of faint pale lines cross the sky, and wool
  tufts and clover leaves drift along the shore. The rain strength comes from the weather code
  (`rainLevel` in `weather/model.ts`); a raining reading with an unknown code counts as steady.
- **Strength and ramps.** After 9:30 PM and before 6:30 AM (Watt's sleep rule) rain is half strength.
  Rain and wind each fade in and out over 8 seconds (`RAMP_S`), and so does the Tools switch; nothing
  pops. The clocks that move the streaks and the mist are integrated, so the speed-up in wind never
  jumps a position. Every opacity also takes the horizon's idle fade, so the layer is gone within a
  second of the display going idle and nothing is drawn while idle.
- **What stops it.** Reduced motion draws none. A reading older than two hours, or none, gives none. With
  neither rain nor wind (both ramps at 0) no weather call is made and no cache exists.
- **Where nothing falls.** The layer keeps a flat list of every sky claim's picture boxes and Unwind's
  keep-clear cards, grown by 8 px; a streak whose end, or a ring or tuft whose centre, lies in one is
  skipped. So nothing falls over the Watch film or behind Unwind's near-opaque cards. Work and Home
  cards register no boxes, so the rain shows in their gaps.
- **Cost.** Nothing is allocated in a frame (`noAlloc.test.ts` guards the bodies; the wind lines make one
  gradient each, the one allowance). Measured with `?linecost` at 2560 by 720 in headless software
  Chromium: see the pull request for the numbers; `?weather=ok` costs what the horizon always did.
- **The wind and the code in the reading.** `WeatherReading` holds `code` (the WMO code of now, -1 when
  unknown), `wind` (`speed` and `gust` in miles per hour, each absent unless a finite number in range) and
  `windy`. The first source's wind fields are used only when their unit reads `mp/h`; the second source's
  `windSpeed` text ("15 mph", "10 to 20 mph" reads 20) is parsed with one anchored pattern. Very windy
  turns on at a gust of 30 or a speed of 20 and holds down to 24 and 16 (`isWindy`, set once where a
  reading is stored so the scene and Watt agree). Without the wind fields nothing is windy.
- **Review knobs (development builds only).** `?weather=rain|heavy|rainwind|wind|heavywind` (the code and
  the wind, in both sources), `?wxt=<seconds>` freezes the layer's moment in a review still (default 4.7),
  `?wxnoskip=1` empties the skip boxes (a fit-check break), `?wattwx=drip|shake1..shake4|fluffy|lean`
  forces one weather frame of Watt in a review still.

## The frame and the day ribbon

Every place sits on the concept's one grid (`wall/src/styles/frame.css`,
`wall/src/screens/Frame.tsx`). `Screens.tsx` only picks the place; each place has
its own component and stylesheet (`Work.tsx` with `work.css`, `Home.tsx` with
`home.css`, `Meet.tsx` with `meet.css`, `Unwind.tsx` with `unwind.css`), so a layout
change touches only that place's files. The shared glass panel, type and button classes
(`.panel`, `.k`, `.btn` and so on) still sit at the top of `work.css`.

- **Shell**: inset 20, columns `88px 1fr`, gap 16 (rail, then main).
- **Main**: rows `490px 54px 104px`, gap 16. The top band (`.top`, stage y 20 to
  510) holds the clock and the place's panels, placed inside it. The empty band (y 526
  to 580) shows the horizon and Watt. The ribbon sits at y 596 to 700, over the lake.
  Unwind and Zen use `.main.tall` (one row, no ribbon); Unwind keeps its Tomorrow block
  instead. The clock and ribbon are one tree for every place, so they stay mounted when
  the place changes.
- **Zones**: `.zones` holds the concept's top band columns (`470px 1290px 596px`, the
  in-call `620px 1140px 596px` as `.zones.call`, Unwind's `470px 1fr 540px` as
  `.zones.wide`). Places move into them in their own parity pull requests.
- **Shared numbers**: `screens/frameLayout.ts` holds the shell, row and zone values;
  `frameLayout.test.ts` reads `frame.css` as text and checks it uses the same ones. The
  top band has no padding, so the clock sits at the main area's corner (stage x 124,
  y 20) and the zones end exactly at its right edge (2416).
- **Veil**: one element over the horizon (`App.tsx`), dark behind the panels and 0.3
  of that from the band down. Work and Meet 0.52, Home 0.36, Unwind 0.1. It eases
  between places (no ease when motion is reduced).

The day ribbon (`wall/src/ribbon/`, `styles/ribbon.css`) is on Work, Home and Meet:

- **Hours**: 6 AM to 12 AM, `RX(h) = 72 + (h - 6) * 128` in a ribbon 2416 px wide, a
  tick every hour and a label every two hours. A label within 70 px of the needle hides.
- **Sun**: sunrise and sunset in amber, rounded to the minute, hidden within 90 px of the
  needle. `sun.ts` bisects the horizon renderer's `sun()` for an altitude of -0.833
  degrees (cached per day). For 2026-11-11 that is 7:09 AM and 4:37 PM, matching the
  almanac (the concept's "4:40" was a rounded label). The sky gradient behind the hours
  puts the concept's colour stops on the real sunrise and sunset.
- **Row icons**: the calendar icon and the row 2 icon carry a tooltip naming their row
  ("Today's calendar"; "Agent activity and tasks due today" on Work and Meet, "Home
  tasks due today" on Home). A row says it is empty, in quiet text beside its icon, only
  when that is known: "No meetings today" after a good calendar read with nothing today
  ("Calendar not available" when the read lists accounts and none could be read),
  "Nothing scheduled at home" after a good task read with nothing due, and "No agent
  activity yet" when the helper answered (fresh) with no span today and the task read was
  good with nothing due. Before a read, after a failed read, or when Meet, the task app or
  the helper is not set up, the row shows nothing.
- **Row 1**: today's calendar from `wall2_meet_day`, read when the ribbon shows and
  every 5 minutes while visible, clipped to 6 AM to 12 AM. On Work and Meet the row is the
  calm strip (below); what follows is Home's row. A chip is `past` once it
  has ended, `now` while the needle is inside it, and pink when the event is a
  livestream (`isLive`). Events that overlap in time (one that ends exactly when the next
  begins does not) form a group, and no chip is ever drawn over another: a group of one keeps
  the full row; two or three overlapping stack in lanes of reduced height (two lanes keep a
  13 px title, three are thin bars with the title in the hover); each event takes the first
  lane free at its start. When more than three overlap at once the group keeps two lanes and
  the rest go into one full-height "+N" chip (hover lists them; a click opens a small list to
  pick one to open in Outlook; a chip under it joins the list). All-day events (midnight to
  midnight, or a day or longer) fold into one "1 all day" chip at the start of the row (hover
  lists them, a click opens one in Outlook), so timed events keep the full lane. A chip
  narrower than 44 px shows no title (it keeps its
  hover card and an accessible name); its title is written beside it in the chip's own type
  when the row has room before the next chip (`chipLayout` in `ribbon/model.ts`). Hover on a chip shows its title, time and account;
  a chip whose event Rust holds a web link for (`canOpen`) is a button that opens the
  event in Outlook (`wall2_open_event`, see "Opening an event in Outlook" under Meet).
  Calendar chips are rounded and carry words; the agent bars below are thin and wordless.
  Meet "Not set up" leaves the row empty with no text; any other failed read keeps the
  last good list.
- **After 9 PM** local time the agent bars and the focus bar draw at 40 percent (`.rib.late`).
- **Focus bar** (Work and Meet): today's focus sessions up to now, from the focus store.
  Each start, pause, reset and finish updates `localStorage` key `wall2-focus-day`
  (`{ sessions: [{ start, end }] }`, epoch ms). A running session is saved with its
  planned end, so one that ends while the app is closed is still right; pausing or
  resetting moves the end back. Each write keeps only today's sessions, and the ribbon
  only draws today's, so the bar clears at midnight.
- **Row 2**: its icon (bolt on Work and Meet, house on Home) and a cyan diamond with a
  short title and the time ("Send the proposal, 3:00") for each of the next three tasks
  due at a time today, at that hour. The tasks come from `wall2_tasks_summary`: Work and
  Meet pass `notTag: "home"`, Home passes `tag: "home"`. They are read when the ribbon
  shows and every 2 minutes while visible. All-day and undated tasks get no mark. Not set
  up or a failed read shows no marks. A mark is a button that opens its task in the task
  app (`wall2_open_task`); hover shows the title and due time. Agent bars come with the
  lanes (see Agents), the house schedule with the rooms.
- **Needle**: a white pill with the time, moved on each whole minute while visible.
  Before 6 AM it stays at the left end and still shows the real time. Hover on it counts
  down to the next meeting today ("Next meeting in 1 h 36 m: Weekly planning"), names the
  one in progress when none follows, or says "No more meetings today" after a good read.
- **Hover cards** (`ui/HoverTip.tsx`): the wall's one tooltip, `tip(content)` on any control.
  One small card at a time, drawn inside the stage above what it explains (below when there
  is no room), never over it, with a pixel tail pointing at it; after a 250 ms rest of the
  pointer, gone at once when it leaves, on a press and on any scroll; keyboard focus shows it
  too, but not the focus that follows a click. Its look is Watt's speech bubble shape (square
  corners, a 2 px ring, the pixel tail) in the wall's dark with his lavender as the ring:
  titles 18 px Oxanium, detail 16 px, hints 14 px in cyan, so it reads on the strip at 100
  percent (nothing in a tooltip or in Watt's menu is under 16 px). A card goes when its anchor moves
  more than 4 px, and the focus a menu gives back after a choice opens none. Reduced motion drops
  its fade. Lavender filled bubbles stay Watt's own voice. A shown card is redrawn every 15 seconds (the needle's countdown
  stays right) and closes when its anchor leaves the page. A pinned card (the "+N" chip's
  list) takes the pointer and closes on a click elsewhere or Escape.
- **The calm strip** (Work and Meet; Home's strip is unchanged), still 104 px:
  - *Calendar*: a meeting alone keeps its chip. A run of meetings that overlap in time
    folds into one chip from the run's start to its end, "3 at 1:30" (how many, and the
    latest start in the run) and then as many titles as fit; the count is never cut (the
    chip is at least as wide as its count). Hover lists each meeting with its times; a click
    opens the Day drawer scrolled to that hour. All-day events are a thin bar over the row
    ("All day · Team offsite week"), with the all-day hover and click; the row's chips then
    sit 24 px tall under it (`calmLayout` in `ribbon/model.ts`).
  - *Agents*: a thin activity bar from 6 AM to now in 12 minute cells, each coloured by the
    most sessions working at once in it against the limit (mint 1, cyan 2, violet 3, amber at
    the limit, red over it; over the limit the cell is also 10 px tall instead of 6 and
    hatched, so it never rests on colour alone), with an amber underline where one waited on
    the owner; a cell where nobody worked (only a wait or a review span) is grey. With no known
    limit (an older helper sends none, or a zero) the cells keep their plain cyan look and say
    nothing about a limit. Each cell's hover says how many worked at once then and the limit;
    the row's own hover (the icon) carries a one line key to the colours and the amber
    underline. See "How many work at once" below. One line after the needle: "12 sessions: 2 need
    you, 5 working" ("need you" in amber), or with none waiting "3 sessions: 2 working (1
    through helpers), 1 idle". A chat whose own turn ended while its helpers continue counts as
    working. Review and other idle sessions count as idle. With under 360 px right of the needle it
    sits right-aligned before it. A click on the line or a cell opens Agents today. A stale
    answer is dimmed, its cells end at the last good answer, and the line adds "as of" that
    time. Task marks keep their labels off the bar and the line (diamond only, label in the
    hover). The cells are not controls (no role); the line is the keyboard path. The row is
    click-through (the sky behind it keeps its clicks); the line itself takes the pointer.
    Over the limit (more open sessions than the helper's limit, top level sessions only): the
    line opens with a red "7 of 4 open" marker in place of "7 sessions:", and a 3 px red line
    runs along the strip from when the limit was passed (the moment the open count reached the
    limit plus one, read from each open card's `elapsedS`) to the needle; a stretch that ended
    earlier today is drawn too, rebuilt from today's saved record (sessions that closed, by
    their first and last stage span), an estimate the wall cannot confirm without a helper
    series of the open count. The cells keep their meaning (how many worked at once). The
    line's hover card lists the idle sessions by title with how long each has been idle
    (`idleS`, else the wall's last sight of it working), then the working ones, then any that
    are waiting for a reply (names are given in that order, idle first, so a heading never shows
    with no name under it while a later section has names), at most eight names with "and N more", then "Over the limit since 3:48 PM".
    At or under the limit there is no marker and no red line and the card still names the idle
    sessions.
  - *Handle* (`ribbon/DayLip.tsx`): the strip's whole top edge. One button, 26 px tall and
    the strip's width less 24 px at each end, from 17 px above the strip (the empty gap over
    it) to 9 px inside it, so it ends above the hour and sun labels and the all-day bar; the
    needle's time pill draws over it. At rest: a hairline along the edge and one chevron (at
    the centre, or stepped aside in 40 px steps clear of the labels and the needle's pill).
    Once the pointer has rested in the band for 180 ms a full-width lip lights with the
    chevron and "Open the day" (crossing the edge on the way to a card never flashes it;
    leaving cancels at once; keyboard focus and the open state need no wait); a click anywhere
    on it opens the Day drawer. At rest the band never takes the pointer from anything that
    acts on a click (an agent card, a folded chip, a key, the buddy standing on the edge):
    while the pointer is over such a thing in the band the lip lets it through (`data-pass`)
    and does not light; only the chevron stays a target there. With the drawer open the same
    handle sits on the drawer's top edge (above the scrim, inside the drawer's layer) and
    reads "Close the day". Named "Open the day" or "Close the day"; Enter and Space work.
    Keyboard focus follows the drawer's own rule: into the drawer on open, back to the
    strip's handle on close (the drawer's lip carries `in-drawer`, the strip's does not).
- **Day drawer** (`ribbon/DayDrawer.tsx`): 532 px over the lower part of Work (main area y
  148 to 680), never over the rail or the clock. Left, an agenda from 8 AM to 6 PM (wider
  when a meeting starts earlier or ends later; it scrolls inside), overlapping meetings side
  by side, the now line; a meeting opens in Outlook, with Join (`wall2_meet_join`) where the
  calendar has a join link and the meeting has not ended (Enter or Space on a meeting opens it
  too). Right, one row per open session,
  those waiting on the owner first, then working (including work through helpers), then the
  rest: number, title (372 px, one line, the full title in the hover), the state once as a pill
  (working, helpers working, waiting on you, failed in rose, in review, idle), one quiet line,
  its day as a bar (420 px) and the time
  worked (runs, finished or not; waits and review spans not counted). The quiet line is built
  only from what the helper sends for an open session, joined with a middle dot: its line
  (unless that is only a state word such as "running"), else "Next: " and its next step; how
  long it has waited on the owner; its helpers ("3 helpers, 2 working"); its pull request
  ("PR 553, checks passing"). With none of these it is blank. The header counts what the
  pills say ("10 sessions, 1 need you, 4 working, 1 failed, 4 idle"). A row opens the session
  in OmniGent. "Agents today" in its header opens the panel. Escape, the handle on its top
  edge, Close or a click outside closes it.
  Behind the open drawer (`ribbon/DrawerScrim.tsx`) the page is dimmed (20 percent) and blurred
  slightly (4 px) by one stage-wide shield, and made `inert` (no hover, click or keyboard focus),
  also anything that mounts while it is open. A press anywhere outside closes it (any button) and
  the shield stays up for about a double click, so the rest of that click never reaches what was
  under the pointer. Window listeners that react to a press or Escape (the Tools drawer, the key
  picker, Watt's menu and his click noticing) do nothing while it is up (`overlayOwnsPointer`).
  Focus goes into the drawer and back to the handle on close. The leave banner and the recording
  chip stay above the shield, readable but not clickable. The blur is off under reduced
  transparency and where `backdrop-filter` is missing (the dim is then 30 percent); it was
  measured only in software rendering, not on a graphics card, and is one line to remove.
  The Agents today panel uses the same shield.
- **Agents today** (`ribbon/AgentsToday.tsx`, `ribbon/days.ts`): a panel over the horizon
  (1420 px wide, its bottom just above the strip, rows scroll inside past about eight). One
  row per session: number, title (cut, the full title on hover), stage coloured spans
  (`--st-*`), pull request marks ("PR 552") and an end word, then the time worked; a row
  opens its session. Rows are only ever sessions from the helper's `sessionsList` (parents and
  standalone sessions) or from a saved record (which holds only those, see "Saved records"
  under Agents); an id found only in the live day log or the names map (a child, a side chat)
  never becomes a row. Idle time is drawn as idle: where the helper sends a day log, the part of a
  stage span that none of the session's live runs covers is drawn in the plain idle grey and does not
  count as worked (with no log at all, stage spans stay worked as before). Today reads the live summary: waits are amber and only there, stage
  colours come from today's saved record when the helper has one (a session it does not know
  draws its runs cyan); the totals read "12 h 20 m of agent work across 8 sessions, 2 h 18 m
  waiting on you". The day picker (Today, Yesterday, and arrows through the recorded days,
  disabled at the ends, each naming its date on hover) reads the saved record: no wait spans
  and no wait total on a past day (hidden, never zero). The date is a 248 px button that opens a
  month calendar: only days with a saved record (and not after today) are bright and pickable, with a
  count bar centred under the number; every other day, today without a record included, is dim and
  disabled. Today has its own ring (`today`) and the shown day is cyan (`shown`), independent. Opening
  it focuses the shown day (or the first pickable one); Escape (a capture-phase listener that stops
  there, so only the calendar closes), a pick or an outside click returns focus to the date button. A
  quiet past day (6 sessions or fewer) fits its axis to run and working-stage spans only; idle, wait and
  pr spans never stretch it. The pink PR tick is drawn only from a real pr span. End words: merged
  (`pr.state` merged), carried over (the session's last span has no end on that day),
  pull request open or closed, finished; today also waiting on you, in review, working,
  helpers working, idle. A past day's hours run midnight to midnight in the record's own zone (`tz`). States:
  skeleton rows while loading; hidden button when the helper is not set up; a stale today
  with "As of" its time, never as live; a past read that fails keeps the last good one with
  "As of"; a day list or today's record that cannot be refreshed keeps the last good one with
  a quiet "saved days as of" or "stage colours as of" (the live summary stays live); with a
  good list held a reopen refreshes it in the background; an older helper whose day list
  answers 404 hides the picker and Today still works; an empty day says so. A refused open
  says "Could not open that session". Under the heading, **Busy at once**: the time at 1, at
  2, at 3, at 4 and over 4 sessions working at once, each with its colour swatch, and "Over
  your limit of 4 for 1 h 48 m today" (or "Never over your limit of 4"); the first row,
  "Sessions busy at once", draws the same as stepped bars on the panel's hour axis with a
  dashed line at the limit. With no known limit neither is drawn. On a past day the saved
  record cannot tell running from waiting, so the line reads "Open at once" ("Up to 2 open at
  once, from the saved record"): it counts every session with a recorded span and never says
  "over your limit", and the limit line is left out; its bars and swatches use plain steps
  (never the amber at-the-limit or the red hatched over-the-limit look). A past day's rows have no quiet line (the
  record has none of those fields): the title takes the room (520 px) and the track is 514 px.
- **How many work at once** (`ribbon/busy.ts`; one rule for the header's slot meter, the
  strip's cells and the panel's Busy at once line): a session counts while it is working, a
  `run` span in the helper's live day log (waits and review spans do not count), clipped to
  the day (a span that began before midnight counts from midnight; the spans are built
  straight from the log, not from the strip's layout), and only when it is a parent or
  standalone session the wall knows today (a card, or a session in today's saved record, read
  at once when the day log first shows a run of a session that is not on a card, and once per
  such id after that, never on a timer). A finished run counts for the time it ran; an open
  run is open only while its session's card says working: its own turn runs, or its own turn is
  idle while a background agent, background command or child session still runs. Waiting and
  failed sessions do not count. An idle-own-turn run is capped at 12 hours; an active own turn is not.
  When the card stops working with the run still open (or the session closes), the run is
  kept and ENDED where the session stopped, never dropped, so past work stays in the strip's
  cells, the Busy at once sums, the header's Today line and the panel and drawer rows, while
  the count for now stays the cards that say working. The end is, in order: the helper's own
  idle or waiting seconds counted back from its answer; else the last time this wall saw the
  card working (kept per session id for the day in local storage, ids and times only, so a
  reload keeps it); else the latest stamp the day log gives for that session; else the run's
  own start (a session the wall never saw working counts no time, not invented time). A child or a side chat never counts on its own, so a
  session and its helpers count once; two spans of one session at the same time count once. A
  cell takes the most at once inside its 12 minutes. The meter shows the count now: the
  server's own `busy` count when the helper sends one, then the older `working` count (by construction it equals the log's
  open runs of working cards), else the log's count, else `used`. The limit is the helper's
  `slots.limit`; a missing, zero or negative one is unknown: the meter shows the honest count
  ("N working"), and no pips, steps, limit line, "over" tag or count colours are drawn. A
  saved past day has stage spans only, no runs and no waits, so there a session counts while
  it has a recorded stage span, and the panel says so. Colours by step: 1 mint, 2 cyan, 3
  violet (any count from 3 up to one under the limit), at the limit amber, over it red and
  hatched (`--busy-*` in `styles/ribbon.css`).
- **Saved record commands** (`src-tauri/src/wall2_omni.rs`, the section at the end), both
  gated to the wall window, https only, read through the 64 KB cap, errors `not-configured`,
  `invalid-config`, `failed`, nothing logged:
  - `wall2_omni_days` reads `GET /wall/v1/days` and returns `[{ date, sessions }]`, at most
    400, any entry whose date is not a real calendar date dropped. A 404 (an older helper)
    is `absent`; any other failure is `failed`.
  - `wall2_omni_day(date)` refuses anything but a real `YYYY-MM-DD` date (`invalid-date`)
    before any request, reads `GET /wall/v1/day?date=`, and returns `{ date, tz, sessions:
    [{ id, title, spans: [{ stage, start, end }], pr: { number, state } | null }] }` or null
    for a 404. Ids follow the session id rule, titles at most 60 characters, stages
    `plan|build|review|pr|live`, stamps RFC 3339 and at most 30 characters, at most 200
    sessions and 200 spans each, pull request states `open|closed|merged`; anything else is
    dropped. A record of another date fails. Each read keeps that date's session ids (the
    last eight dates read), so answers landing out of order never authorise the wrong day;
    the day list never clears them.
  - `wall2_focus_day_session(id, date)` opens a session from the saved record of `date` and
    brings OmniGent forward as `wall2_focus_omnigent` does: the date must be a real date and
    the id must be in the last read of that date's record. The page still never supplies a
    URL.
- **Dev**: the calendar comes from `src/bridge/devMocks/meet.ts` (`?meet=overlap`: three
  meetings overlapping at 1:30 and an all-day event); the saved record from
  `src/bridge/devMocks/days.ts` (`?days=typical`, `empty`, `one`, `heavy`, `down`,
  `absent`). A review still
  (`?hz=<place>&at=<ISO time>`, dev builds only) opens on that place, freezes the clock
  and ribbon at that time, puts the meet and task mocks' days on the review's date, and
  `src/ribbon/devMock.ts` adds the concept's two focus sessions if none are saved for
  that day.

## The Work tab

`wall/src/screens/Work.tsx` lays Work out on the concept's zones (`f_work`): left
wing 470, centre 1290, right wing 596 design pixels, 30 apart, over the whole top
band. The clock and date stay the frame's (`Frame.tsx`); the left wing starts under
the date line. One weather read (`useWeather`) feeds both the line after the date and
the centre card; the date line takes it through the frame's `ClockSlot` portal.

- **Left wing** (`wall/src/work/LeftWing.tsx`), top to bottom:
  - the weather after the date: icon, temperature and a short condition ("58°,
    clearing"), `WeatherLine` in `weather/WeatherCard.tsx`, empty until a reading and
    hidden while the reading is stale (the line has no room for its age);
  - **Next**: the first meeting that has not ended, from `wall2_meet_next`
    (`work/useNextMeeting.ts`: read on mount and every 5 minutes while visible, the
    time ticks every 30 seconds), written as "12:00, in 1 h 36 m", "now, 12 m
    left", "tomorrow 9:30" or "Friday 9:30" (`work/next.ts`; whole hours read "1 h"). Hidden
    when Meet is not set up, when the first read fails, and when there is no meeting.
    When the feed marks the list `stale` or a refresh fails, the last list stays,
    dimmed, with no countdown (only the time: "12:00", or "10:00 to 10:36" once it has
    started) and a quiet "as of H:MM" (the last complete read; "may be out of date" if
    there has been none);
  - **Focus** (`FocusMini` in `focus/FocusTimer.tsx`), hidden while the centre shows the
    Focus card (no agent sessions; `useCentreShowsFocus`), when Next's title may take a
    second line instead: a 60 pixel ring with the
    minutes left, the task label (or "Ready to focus"), and one round button: start,
    pause or resume. Tapping the ring while no session runs opens a sheet with 25, 50,
    Custom and "Start N min"; a session started elsewhere closes the sheet;
  - **Now playing** (`MusicMini` in `music/MusicBar.tsx`): art, title, artist and
    Previous, Play or Pause, Next (always shown, all disabled when nothing plays; a long
    title is cut and carries its full text on hover), from the same app-wide poll as the
    music bar;
  - **Machines** (`wall/src/machines/`, owner vote A, "whisper bars"): a header row
    (CPU, GPU, RAM, TEMP) and two thin rows, PC and LLM (the second machine's name is the
    one constant `BOX_LABEL` in `machines/model.ts`), each with a temperature, from
    `wall2_machines` every 2 seconds while visible (one read at a time, nothing while
    hidden; a read that takes over 5 seconds counts as failed, only the read holding the
    busy flag clears it, and the answer of a superseded read is dropped). Grey by
    default. A number turns amber only after it stays over its limit
    for 30 seconds (RAM over 90, CPU or GPU over 95, either temperature over 90 degrees). The PC's temperature is the graphics card's, read
    through NVML in Rust (no processor temperature: that needs a kernel driver, which the
    repository forbids); no NVIDIA card or a failed read shows a dash and keeps the column;
    a dip back under starts the 30 seconds again, and a gap of more than 6 seconds
    between reads (hidden, slow) does too. Stale box numbers never count toward the
    hold. With no box numbers (null) the LLM row stays, dimmed, and says "no reading", so
    it is clear the row exists; it fills in when the helper answers. It is dimmed when
    `boxStale`. A column with no reading (often the box's GPU) shows a faint empty track
    and no number. Nothing shows when the command fails.
  - Round buttons in the wing (Focus and the three music buttons) share one 44 pixel look, with a round focus ring and no touch padding.
  - Next, Focus and Now playing stack from the top with even air (12 px, 22 px without
    Next); the machines sit on the band's foot. With no meeting to show the rows close up
    under the date and the machines grow (larger numbers and taller rows) into the room
    that leaves.
- **Centre** (`wall/src/agents/CentreSlot.tsx`, the one place that decides what it
  shows): the agent lanes while the helper answers (see "Agent lanes" under "Agents").
  Otherwise the full focus timer (640 px) and the weather card (now, today's range, the
  next six hours) fill it, so it is never an empty card. Each card starts right under its
  heading and fills its box: the focus ring takes the height between the heading and one
  row of 40 px controls at the foot (Start, Pause or Resume, Reset, and the 25, 50,
  Custom picker), the task's name wraps to two lines before an ellipsis, and the hour
  tiles stretch to the card's foot. When the helper cannot show, a quiet header row sits
  above the cards where the lanes' header goes: "Agents  not set up" when `feeds.json`
  has no helper address, or "Agents  not reachable" (amber) with a "Try again" link that
  reads once at once, when it has one but no answer has come yet. The zero-lane state
  shows the same cards, tighter. Before the first weather reading, or when the first
  fetch fails, the focus card takes the whole width with the weather status as one line
  inside it.
- **Fit check** (`wall/scripts/fit-check.mjs`, `npm --prefix wall run fit-check` with
  `WALL_CHROME` set to a Chromium or chrome-headless-shell binary): builds a development
  bundle, opens Work with the longest mock strings (`?long=1`) in a 2560 by 720 viewport
  and fails if a wing, the centre or anything checked inside it scrolls, sticks out of its
  container or the viewport on any side, or if the page itself scrolls. The centre is
  checked with three lanes with long titles, one lane, no lane, and the fill
  (`?agents=3`, `1`, `0`, `off`). `-- --overflow=left|right|top|bottom|page` breaks the
  layout on purpose and must fail; `-- --self-test` runs every such case and passes only
  if each one failed with the FAIL line for the side it broke. jsdom has no layout, so the unit tests cannot check this; CI does
  not run it either.
- **Jump back in** (Work): when nothing plays, the Now heading carries a mint Play button, labelled with the last playlist the wall's own player played, on every page (`resumeItem` and `useResumeOffer` in `src/work/forYou.ts`, the button in `Keys.tsx`). It is not a thing waiting on you, so it is kept out of `useForYou`: it is never a plate, never counts, never makes the For you chip, dot or page, never adds to "+N more" and Auto never jumps for it. It shrinks to a 40 by 32 Play icon (name in its tooltip) when the heading is tight: while the chip shows, beside "+N more", or when the measured heading overflows (the first thing to give way). The source is the record Listen already keeps (`lastOwn.ts`, through `useLastPlayed().own`): no new read, no new record. Play takes the playlist up where it stopped when the play history knows (see "A playlist resumes where it stopped"), else from the top; the tip says which. It shows only for a Watch playlist still in the saved list, once the first media read has answered with nothing playing and the wall's own player is idle. Play starts that playlist (`item.ref`) once. Mock knob `?wjump=playlist|video|none` (with `watch=mock`); states and a deliberate break in `scripts/areas/jump-back-in.mjs`.
- **Review script areas** (`wall/scripts/areas/`): new gallery states and fit-check
  variants, measurements, rules and deliberate breaks live in one area file. Both scripts
  discover the files in sorted order and reject duplicate state names, measurement keys,
  rule keys and break names. Use `-- --area=<name>` with either script to run only one area.
  See `wall/scripts/areas/README.md` for the complete interface and examples.
- **Browser time limit** (`wall/scripts/lib/chrome-run.mjs`): the one-shot browser runs of the fit check, `fit:home`
  and `echo-calm` stop after 45 s (90 s for `fit:home`, 240 s for `echo-calm`), kill only the browser they started (its own process group while it runs; afterwards, on Linux, any child left in that group, by its own pid), remove its temporary folder and try again, three tries in all; `WALL_CHROME_LIMIT_MS` replaces the limit of every one of them, those two included. The
  gallery restarts its browser once for a state that timed out and retries the states that were waiting on it. `npm --prefix wall run chrome-run-test` proves it (Linux; set `WALL_CHROME` to add a real page).
- **State gallery** (`wall/scripts/gallery.mjs`, `npm --prefix wall run gallery` with
  `WALL_CHROME` set to a Chromium binary): renders every screen (Work, Home, Unwind, Meet,
  Zen, Dream and the morning Home camera) in sparse, typical, heavy and broken data states and
  at four times of day, at 2560 by 720, in real time. Writes PNG stills, `index.html` (grouped
  by screen, with each state's name and URL) and `manifest.json` into `wall/.gallery/`
  (ignored by git). Exits non-zero if a state fails to render or throws a page error.
  `-- --list` prints the states; `-- --only=<text>` renders the states whose screen or name
  contains the text. States come from URL knobs in the development mocks: the older `?hz=`,
  `?at=`, `?agents=`, `?long=1`, `?audio=demo`, and the newer ones in
  `src/bridge/devMocks/gallery.ts` (`screen`, `tasks`, `meet`, `home`, `net`, `moods`, `media`,
  `box`, `pc`, `usage`, `weather`, `focus`, `clock`). None of it is in a production build.
- **Right wing**: Due today, a small scrolling list (see "Task card" below), then the key deck: Always
  here and Now (see "The key deck").

- **Focus timer** (`wall/src/focus/`). A ring with the minutes left in the
  middle (the full card in the centre, the small row in the left wing). Choose 25, 50 or custom (5 to 120 minutes, steps of 5). Start, pause,
  resume, reset. The state is stored in `localStorage` key `wall2-focus` as an
  end time, so a restart resumes and a timer that ended while the app was closed
  shows as finished. The state lives in an app-level store (`store.ts`) with its
  own end timer, so the timer finishes and releases Do Not Disturb on any screen
  and while hidden (a soft glow on the ring, no modal, no chime yet). Do Not
  Disturb follows the old app's rule (`dnd.ts`): read the state at start; if it
  is already on, leave it alone; otherwise turn it on and remember that focus did
  it (key `wall2-focus-dnd`); turn it off on pause, reset, finish and app start
  only if focus turned it on. Calls run one at a time through a queue.
- **Weather** (`wall/src/weather/`). Read natively: the web view never calls a weather
  service (its security policy no longer lists one). The command `wall2_weather(latitude,
  longitude, source)` (window `wall2` only; `source` is `open-meteo` or `nws`; the place must
  be finite and in range) lives in `src-tauri/src/wall2_weather.rs` on the shared HTTP agent and
  returns the reply text, or fails with `dns`, `connect`, `tls`, `timeout`, `read`, `input` or
  `http <status>`. The page parses it. Open-Meteo is the first source (same request as the old
  app: Fahrenheit, mph, `timezone=auto`). When it answers 429 or cannot be reached, the United
  States National Weather Service (`api.weather.gov`, no key, `points` once and cached, then the
  hourly forecast and the 12 hour forecast; the app and the public repository named in `User-Agent`)
  is asked: its short forecast words map to a weather code through one table (`NWS_TABLE` in
  `model.ts`, a test per row; haze and smoke read as fog, a wintry mix as sleet, frost as clear),
  "now" is the first hour, today's high is the 12 hour forecast's daytime period of today and the
  low its night period. Once today's daytime period has passed (the forecast starts at "Tonight") the
  high is the larger of the temperature now and the highest reading the wall has seen today (kept
  in memory with its date; after a restart in the evening that is the temperature now). Outside
  the United States it answers 404 and the first failure stays. A reading says which source it came
  from (`source`): the Tools Sources row and the Unwind date line's hover name the Weather Service
  when it is the one. Current temperature, condition with an icon, today's high and low, next six
  hours. Refreshes every 15 minutes while visible (one minute while there is no reading), and once
  when the page returns after 15 minutes or more. After a 429 Open-Meteo is left alone for 15
  minutes, then 30, then 60 at most (only a scheduled try that meets a 429 advances the wait; a success
  resets it; the Tools drawer's Retry tries at once and never lengthens a wait that is running),
  and the words say so ("Open-Meteo is refusing this address for now (too many requests). Next
  try at 3:15 PM."). On failure the last reading stays and shows its age in small text. The reason
  for a failed read with no reading is printed under "Weather unavailable" on the Work cards (16 px)
  and kept on hover elsewhere. The code to label and icon map is one pure function, `describeWeather`
  in `codes.ts`.

  **The weather log.** `wall2-weather.log` and `wall2-weather.log.1` in the app's log folder (same
  rotation as the Sonos log: append, 64 KB, one older file, shared code in `wall2_sonos_log.rs`) hold
  one line per failed try and one per recovery: `<UTC time> <open-meteo|nws> failed <kind> <status>
  [<reason>]` or `<UTC time> <source> recovered`. For an HTTP failure the first 120 characters of the
  reply's `reason` text are kept (Open-Meteo says which limit: minute, hour or day), as ASCII letters and
  single spaces only: every digit, sign and punctuation mark is dropped, so a place can never pass as
  numbers. The place is never logged.
- **Music** (`wall/src/music/`). One app-wide poll (`store.ts`) shared by Work's now
  playing row, the full music bar and the Unwind view: it polls `get_now_playing` every 2 seconds
  while visible (never while hidden); each call gives up after 5 seconds so a hung
  call cannot stall the loop, and a late answer is dropped. Art only from `album_art_base64` with an
  allowed mime (png, jpeg, webp, gif); `art_unchanged` keeps the current art. Each poll
  sends `artFor`, the `art_key` of the art it holds (empty when it holds none), and Rust
  skips the art only while that key matches the track, so a cover is never lost to a
  reload or a dropped answer; a track that came without art is asked again every 10
  seconds (players often add the cover late). A cover that arrived but was refused (a
  type outside the list, bad base64, or an image that fails to decode) is remembered by
  its `art_key` and never asked for again. Without `artFor` (the first wall) Rust
  keeps its shared last-sent key as before.
  Previous, play or pause, next call `media_previous`, `media_play_pause`,
  `media_next`; failures are swallowed. Stopped or unknown shows a quiet
  "Nothing playing".

  **Which session the player follows (Wall 2).** Windows names one media session "current", but
  that one can have ended while it still says it plays (a video at its end, a player that stopped
  sending updates) while another app plays. `get_now_playing` for the `wall2` window reads every
  session and `wall2_media.rs` picks: the current session when it plays and has not ended; else
  any other session that plays and has not ended, the most recently updated first; else the
  current session; else none. Which listed session is Windows' current one is decided by identity
  (the `windows` crate compares session objects by COM identity; when the manager hands out another
  wrapper the app id decides, and with several sessions of one app their title, timeline and status).
  Each listed session has a key, its app id and its place among the sessions with that id in list order
  (`Example.Browser#0`, `Example.Browser#1`: two tabs of one browser are two sessions), sent as
  `session_key`. A session has ended when it says playing, its end is known, and
  either its position plus the time since its last update is past the end by more than 3 seconds,
  or its position stayed within 1 second of the end on two reads at least 3 seconds apart (kept
  per session key, forgotten when its last observation is over 10 seconds old, such as after the page
  was hidden). An ended session that is shown anyway is reported paused with `ended: true`, so the
  player reads "Last played" with the play button, never a full bar with pause. The first wall
  (window `main`) still gets Windows' current session unchanged. The media commands take the
  shown session's key and app id (`sessionKey` and `sourceId`, sent by `sendMediaCommand` in
  `music/store.ts`, captured when a click starts) and, from the `wall2` window only, act on the session
  with that key, else the first with that id; an unresolved named target is refused, while a command with no target uses the current session. The Up next rows skip the way the
  player row's Next does: Spotify's own command when Spotify reports a player, else the media key to the
  session captured when the click began. In `Player.tsx` the session is the
  wall's own Watch video when its title is what Watch plays or last stopped and its id is the web
  view (`msedgewebview2`) or not a known player (`isKnownPlayer`). The log `wall2-media.log`
  (same rotation) holds one line when the set of sessions or the choice changes: `<UTC time>
  rule=<current-playing|other-playing|current-shown|none> chosen=<key> sessions=<key>:<status>;...`
  (keys cut to 80 characters, `:ended` for a session that plays but ended, `:current` for Windows'
  choice; no titles, no artists). Review knob `?media=ended` shows an ended session.
- **Settings** (`wall/src/settings/`). `localStorage` key `wall2-settings`, JSON
  with optional `latitude` and `longitude` (defaults 47.68, -122.21), `zenDimHour` (whole
  hour 18 to 23, default 22) and `zenDimWaitMin` (whole minutes 1 to 60, default 10). `zenMode` (`breath`, `sundown` or `summit`, default `breath`, the mode picked last) and `zenSundownLights` (true or false, default false). No settings
  screen yet; Zen shows the two Zen values as a quiet line in the evening. `shelfLists` is an optional override: an array of
  task app list names for the Shelf place (the Shelf reads the lists from the task app when it is empty) (at most 8; each trimmed, 1 to 60 characters, no control
  characters, the same rule as the native list check; duplicates dropped after trimming). With no
  settings screen, set it in the browser console or by editing the stored JSON, for example
  `localStorage.setItem('wall2-settings', JSON.stringify({ shelfLists: ['Tasks (To-Do)', 'House'] }))`.
- **Zen modes** (`zen/modes.ts`, `zen/Sundown.tsx`, `zen/lights.ts`). The start screen has a Breath, Sundown and Summit chip row (arrow keys move along it). Sundown is a
  10, 20 or 30 minute wind down: the sky clock (`stage.sky`, read by `HorizonCanvas` and the animated sky through `skyNow`) runs from 35 minutes before today's
  sunset to 60 minutes after it, whatever the real hour is (from the real time when that is already inside the window), gliding in over 1.6 s; Dream then
  opens from the night sky. Leaving early glides back to the real hour. Under reduced motion the sky steps five times with no glide. The ridge keeps the
  start screen's slow breath. A "Dim the office too" switch (setting `zenSundownLights`, off by default) steps the Office lights down at 25, 50 and 75
  percent through `nudgeMood('down')`: only while the last moods read shows an Office mood on, at most three steps, a refusal is silent and ends the
  stepping, leaving early steps back up by the steps taken, a full session leaves them down. Dev knob: `?sundownage=<seconds>` starts a Sundown session
  that far in, for stills.
  Summit (`zen/Summit.tsx`) is a focus session drawn as a climb, on the Unwind camera. It shows the wall's one focus timer (`focus/store.ts`): Start calls
  `startLabeled('Summit')` (25, 50 or 90 minutes, the Work timer's own length), so Do Not Disturb comes with it, and leaving Zen never stops the timer.
  Zen opens in Summit when the timer is already running (that is not saved as the mode). A lantern, one DOM element moved once a second with a 1 s CSS
  transition (no frame loop), walks the skyline from 520 px left of The Brothers to the peak (`climbPoint`); the peak's name fades in at 85 percent; each
  focus session finished today (at least 5 minutes) leaves a small light on the summit, at most eight. A click on the stage only closes Summit: the focus timer and Do Not Disturb keep running, and reopening Zen shows the session again. The End session button stops the focus timer. Dev knob:
  `?summit=<percent>&lights=<n>` runs a focus session that far in, with that many finished sessions today, for stills.

- **Shelf place** (`screens/ShelfPlace.tsx`, `styles/shelf.css`). A rail button between On air and Zen.
  Four parts: a Recent files card in the left wing under the clock (see Recent files below), a Captures card (see Captures below), a
  side card with six ShareX keys (Region, Screen, GIF, Record, Text (OCR), History; they use the same press
  path as a pinned key, and a keyboard press never fires a ShareX task) and the Lists chips, and the task
  column on the right showing the picked list with the Always here deck under it. The chips come from the
  task app (`wall2_tasks_lists` reads its list names; "Loading lists", "Lists unavailable" and "No lists in the task app" are the
  other states), and the first list is picked until a pick is remembered. A non-empty `shelfLists` setting overrides them; a chip never grows past the side card and long
  names end in an ellipsis. The picked list is remembered per viewer under `wall2-shelf-list`. Dev knobs:
  `?screen=shelf` opens the place and `?shelflists=Tasks (To-Do);House, garden` seeds the override list names (without it the mock task app's three lists show).
  Check: `npm run fit-check -- --area=shelf`.
- **Recent files** (`shelf/RecentCard.tsx`, `shelf/recent.ts`, `src-tauri/src/wall2_recent.rs`). The card in the Shelf's left wing, under the
  clock and date line: the last five files the user opened, newest first, each a file name (ellipsis) and a time ("9:40 AM" today,
  "Yesterday", a weekday within the week, then "Nov 3"), with a small Folder button. A row click opens the file in its default app; Folder
  shows it selected in File Explorer; a failed action says so in the card's heading line ("File moved or deleted", "Could not do that").
  Rust reuses the old app's Windows Recent reader (`read_recent_files`); the time is when the file was last opened. `wall2_recent_files`
  returns `{ id, name, modified, kind }` (id: an opaque hash of path, time and size; Rust keeps the last 64 ids), and `wall2_recent_open` and
  `wall2_recent_folder` take only an id. Every call is refused unless it comes from the Wall 2 window. Rust acts only on an absolute
  local path that is a regular file and is not a program or script (exe, bat, cmd, lnk, ps1, js, msi and the like are never listed or
  opened); an unknown id or a file that is gone answers `missing`. The page never sees a path. Read every 60 seconds while the page is
  visible and when the window gets focus. Empty: "No recent files"; a failed read: "Recent files unavailable". Dev knobs:
  `?recent=empty|down|long`. Check: `npm run fit-check -- --area=shelf`.
- **Dictations** (`shelf/Dictations.tsx`, `bridge/dictations.ts`, `src-tauri/src/wall2_dictations.rs`). The Recent files card has a two-way switch at its top,
  Recent files or Dictations; the choice is kept per viewer under `wall.shelf.recent` and defaults to Recent files. Dictations lists the newest 30 dictations
  from Wispr Flow's own history: the text on one line (ellipsis), the time and app under it, and two buttons, Copy (the cleaned text, or the user's own edit) and
  Raw (what was said, before the AI pass). Resting 0.5 s on a row opens a hover card right of the card with both versions in full and Copy cleaned and Copy raw;
  it closes when the pointer leaves, the list scrolls or the entry goes. Rust opens `%APPDATA%\Wispr Flow\flow.sqlite` read only (never `immutable`, so rows
  still in Flow's write-ahead log show; the wall never changes Flow's history, though SQLite may create `flow.sqlite-shm` beside it while reading, as any reader does; a file it cannot open or read right now answers `busy`), waits at most 1 s, checks the History table has the columns it needs, and reads only the entry id, time, app, the
  three text columns and the word count from the newest 200 rows by row number, skipping archived entries, entries with no text and ids outside letters, digits, `_` and `-` (an id seen twice keeps its newest row),
  then sorts them by time and keeps 30. Text has control and
  direction characters stripped and is cut to 2000 characters in the list; a copy takes the whole text (a 200,000 character safety cap). Impossible dates and zones read as no time and sort last. `wall2_dictations` also sends `hasRaw`; with none, Raw is disabled and says "Wispr Flow kept no raw text for this one." `wall2_dictations` returns `{ id, at, app, clean, raw, hasRaw, words }`; `wall2_dictation_copy` takes only
  an id and `clean` or `raw`, re-reads that row and puts the text on the clipboard (the page never sends text). Both are refused unless they come from the
  Wall 2 window. Errors are fixed words shown as plain lines: `not-installed`, `no-history`, `changed` (a column is missing), `busy` and `failed` (with
  Try again). Read when shown and every 30 s while the page is visible. Dev knobs: `?dict=not-installed|no-history|changed|busy|failed|empty` and
  `?shelfmode=dictations|files`. Check: `npm run fit-check -- --area=shelf`.
- **Captures** (`shelf/CapturesCard.tsx`, `shelf/captures.ts`, `src-tauri/src/wall2_captures.rs`). The card on the left of the Shelf
  shows the newest ShareX captures, newest first: the newest large (a 392 by 220 picture, its window title, "app, time, size", and
  Copy, Open and Folder), the five before it as rows (a 96 by 54 picture, the app, the time, and " · GIF" or " · Video"). A row click
  shows that capture large instead; a click on the large picture opens it. Rust reads ShareX's `History.json` (by default in
  Documents\ShareX, or the personal folder a `PersonalPath.cfg` names), tolerates a file that is still being written or has no
  brackets, reads at most the newest 8 MB and returns at most 12 captures. The page never sees a path or a folder: each capture
  has an opaque id, and thumbnails, Open, Copy and Folder take only that id. Rust acts only on a path from the history that is an
  absolute local path (no network path, no `\\?\` path, no URL), a regular file, with an image, GIF, mp4, webm, mkv or mov
  extension. Pictures and GIFs up to 6 MB get a thumbnail (the file type is checked by extension and by its first bytes); a video
  gets a tile, except an mp4, webm or mov, which plays in the large preview (below). Copy puts the file itself on the clipboard (the same file copy as Explorer's), so it pastes into chats, mail and
  folders. A file that is gone shows a dimmed row, "File moved or deleted", and no buttons; no history file says "ShareX history not
  found on this PC"; an empty history says to use the keys beside the card. The list is read every 10 seconds while the page is
  visible and when the window gets focus. Dev knobs: `?captures=empty|nohistory|gone|gonebig|video|long|big`. Check:
  `npm run fit-check -- --area=captures`.
  **Playing a recording.** The large preview of an mp4, webm or mov shows its first frame, with a round Play and a round Sound button
  over the bottom left corner. Nothing autoplays, and it starts muted. A click on the picture still copies the file; the two buttons
  sit beside the Copy button, not inside it, so they never copy. Play and Pause control it, Sound toggles the audio, and it loops.
  It plays only while the page is visible, the display is on and at least a tenth of it is on screen; picking another capture
  removes the element and frees its buffer, and only one `<video>` exists at a time. If the file will not play (HEVC and some x264
  recordings do not in WebView2) the preview says "Can't play here. Open it". mkv and avi get that tile too. The video's address is
  `https://wallcap.localhost/<id>`, served by `src-tauri/src/wall2_captures_media.rs` on the `wallcap` scheme: the Wall 2 window only,
  GET and HEAD only, a held video id only (ids are an HMAC under a key made fresh each run), the app page as Referer, a file that
  still matches its id and starts with the right container bytes, one `bytes=` range per request, at most 1 MiB per reply, every
  refusal an empty 404. No path ever reaches the page. Dev knobs: `?captures=video` plays a short clip the mock records in the page, `?captures=videobad`
  makes the newest recording fail. Not proved here: seeking and the Referer and `Sec-Fetch-Dest` checks on the real PC.
  **Share link** (`src-tauri/src/wall2_share.rs`, `bridge/share.ts`, `tools/ShareKey.tsx`). Right-click a capture and choose "Share link":
  the menu turns into a second step ("Anyone with the link can see this." and "Uploads to go-ae.org and copies the link.") with a
  Share link button and Back. Enter confirms, Escape or Back returns to the first step. Nothing is sent before the confirm. Rust takes
  only the capture id, resolves it with the same checks as Open and Copy, refuses a file over 100 MB from its size before reading it,
  and sends the file's bytes in one POST to `https://go-ae.org/api/share` (the key as a bearer token, the file name only with safe
  characters in `X-Filename`, `X-Share-Source: wall`; 10 s to connect, 300 s overall, no redirects). Only a 201 whose link is exactly
  `https://go-ae.org/s/` and a short URL-safe code is accepted; the link goes on the clipboard and the card says "Link copied" for
  a few seconds ("Sharing..." while it uploads, and the row is off so a second send cannot start). Failures are plain lines: no key
  ("Add the share key in Tools first."), key refused ("go-ae.org refused the share key. Check it in Tools."), over 100 MB, capture gone,
  and a general "Could not share. Try again." **The share key** is typed once in Tools, Lights and home, under the desk token ("Share
  key", Set up, Change, Forget) and kept in Windows Credential Manager (`WidgetWall2/share/upload/0`) with the desk token's rules; the
  page learns only whether one is set or unreadable. The key, the path, the file name and the link are never logged or put in an error.
  Dev knobs: `?share=nokey|badkey|toobig|missing|failed|slow`, `?sharekey=none|unreadable`.
- **Browser dev.** `npm run dev` registers mocks for the commands Work calls
  (`src/bridge/devMocks/`, dev server only); in a review still (`?hz=&at=`) the
  meeting and task mocks follow the review's time. Review knobs: `?meet=none` (no
  meetings), `?box=none` (no box numbers), `?net=alarms` (the network feed with only
  its alarm count). The weather command is mocked (`devMocks/weather.ts`); review knobs
  `?weather=ok|stale|down|cold|dns|refused|second` and `?weather=rain|heavy|rainwind|wind|heavywind` (see `devMocks/gallery.ts`).

## The Tasks tab

The Tasks place (`screens/TasksPlace.tsx`, model and cards in `src/tasks/board/`) shows every open task of the task app in four quadrant lanes. It reads, ticks done, opens a task in the app, adds a task (quick add), edits a task in the editor over the board (title, quadrant, due date and time, estimate, list and tags), and writes a few of the same fields from the row menu. Nothing else is written. It sits after Shelf in the rail (`?screen=tasks` or `?go=tasks` opens it in dev).

- **Frame.** The house frame: the clock and the day line stay at the top left; under them a left column 382 px wide (the Overdue and Due today count cards, the time bar card, Create a Task), 30 px from the board, which takes the rest (2004 by 490 px). Four lanes, 16 px apart, one height: Urgent + Important (`q1`), Urgent (`q2`), Important (`q3`), Neither (`q4`). Each header shows the count and the time total (estimates; `60+ m` counts 60). The bottom is Unwind's thin day line (see Day line below), not the full ribbon.
- **Quadrant values.** The store derives `quadrant` as `q1` to `q4` from its urgent and important flags (`null` when unrated). One table, `LANE_OF` in `tasks/board/model.ts`, maps them; an unrated task, or a value the table does not know, lands in Neither.
- **Control row.** Today (opens first: overdue and due today), Week (overdue through six days ahead), All; Find (title or tag name, every word); the list chip (see List menu below); a summary such as "24 shown, 12h 15m", or "6 shown in Home, 2h 30m" with a list picked. Each lane is sorted by due date, overdue first, no due date last.
- **Cards (v4-a).** Every closed card is exactly two lines tall (66 px and its 1 px rule), whatever it holds: no card is taller and short ones are not shorter. Left to right: the check circle, the list dot, the title at one size (17 px; two lines at most, a longer title fades out at the end of line two, a mask and never dots), and the right column (vote 1A): the due chip (overdue or due today) and the estimate on its first line, the first tag's tile and the small marks (subtask count and bar, notes, link, file) on a second line under them, right aligned; with no chip or estimate the marks take the first line. The title keeps 55% of the row after the dot; when the marks would take more they give way (the subtask bar goes, then notes, links and files become one count). The card clips below only, so the dot, which hangs 8 px into the gap after the check circle, is drawn whole. The list dot (`tasks/board/listColor.ts`) is the list's colour; the lists read (`/api/buckets`) carries no colour, so it comes from a fixed palette of eight keyed on the list name (the same name always gets the same colour), and a task with no list shows a hollow ring. The dot is hidden from a screen reader; the card's description says "List Home." or "No list." before its chips. A tap on a card opens the editor (below). The check circle ticks done with the usual five second undo, then `wall2_task_done`; a ticked card keeps the card height.
- **Now (removed).** The Now slots and the old open row's Now button are gone; the store, the slots and their tests are deleted. An old `wall2.tasks.now` value in storage is never read.
- **List menu (v3-a).** One chip after Find (`tasks/board/ListMenu.tsx`), reading "All lists" or the picked list's name (accessible name "List: Home"). It opens a menu drawn on the stage (`role="menu"`, `menuitemradio` items, placed like the other menus): All lists, then every list with its dot and its open task count under the current view and Find. The names come from the lists read first (`useKnownSets`, the same read Meet's editor uses, read again with each good board read, so a list deleted in the task app leaves the menu), then any list a task carries that the read did not name; a long name wraps to two lines at most and past them fades out at the end of line two, as a card title does (the item's accessible name, "Home, 6", and its title carry the whole name). A pick narrows every lane to that list (name compared ignoring case and spaces), and the lane counts, the time totals and the summary follow. The pick is kept while the page is open, as the view chips are (not stored). Arrow keys, Home and End walk the items; Escape, Tab or a press elsewhere closes it and focus goes back to the chip. When the picked list is gone from both the lists read and the board, the chip falls back to All lists.
- **Editor over the board (v2-c).** A tap on a card opens `tasks/board/BoardEditor.tsx`: Meet's task editor (`meet/TaskEditor.tsx`, reused through props only, so Meet's layout is unchanged) in a card centred on a veil over the stage, `role="dialog"`, `aria-modal`, headed "Edit task". The card draws the editor about 1.36 times its Meet size (the owner's vote, option C, "Today's shape, zoomed"): fonts, controls and spacing are set as real sizes under `.tb-ed-card` in `styles/tasks.css`, not CSS `zoom`, so measuring and focus see the drawn pixels. It holds the title, due date with quick picks, time with quick picks and All day, quadrant, estimate, list and tags in Meet's two columns, in a 1034 px card. A task with subtasks widens the card to 1537 px (`tb-ed-wide`) and adds its checklist as a third, 462 px column right of the fields, the title row, the name and the foot spanning the card: a small "Checklist N of M" label with the hint "Each tick saves now; Cancel does not undo it", and each subtask as a 30 px round tick and its title, done ones struck through. The column is as tall as the fields (size containment keeps the list from setting the row height) and a long list scrolls inside it. The card is capped to the stage (6 px clear) and is 700 px with two rows of tag chips; only fields that cannot fit at all (five long tag names) scroll inside the card. Tag chips and the Add-tag menu show each tag's own glyph in its colour (`TagGlyph`, as the board cards draw it; Meet's editor too), and a tag with no icon keeps the dot. Each tick writes at once through the board's subtask path (`setSubtask` in `useTasksBoard`, `wall2_subtask_done`): the tick shows at once and is disabled while it is written, the board is read again after, a failed tick flips back with "Could not save the tick: <reason>" (role alert) under the list, and closing the editor clears that reason. A tick is never part of Save and Cancel does not undo it; a tick leaves the form's edits alone. A task with no subtasks has no checklist section. The foot holds "Open in AE Tasks" (`wall2_open_task`). Save writes only the fields that changed, one command each, in order (`editWrites` in `tasks/board/boardEdit.ts`): `wall2_task_title`, `wall2_task_move`, `wall2_task_due` (a new day with no time, or clear), `wall2_task_time` (a time, a new day that has a time, or All day after a time), `wall2_task_estimate`, `wall2_task_list` and `wall2_task_tags`. Nothing changed closes it with no write. A field left as it was never blocks Save (an overdue date, a list the lists read does not name, a tag the tag list lacks); a changed one is checked the way Meet checks it. An overdue task can take a time, change it or lose it on the day it already has; a new day that has passed is still refused ("That date has passed"). No command moves a task back to the default list, so "Default list" is offered only to a task already in it; a task in a list shows the hint "To put it back in the default list, use AE Tasks" under the picker, and `boardProblem` blocks a Save that would drop the change silently. Tapping the chosen estimate again clears it (its tooltip reads "Tap again to clear"; Save sends `clear`); Meet's editor keeps its own estimate behaviour. Each write that goes through is folded into the editor's baseline (`foldWrite`), so after a partial failure the next Save compares against what the task app holds (typing the old title back is a change). While it saves the button reads "Saving". The first write that fails stops the rest and keeps the editor open with "Could not save: <reason>" (role alert); the board is read again either way, and after a good save the editor closes. Escape, Cancel and the X close it with nothing written; a press that starts and ends on the veil outside the card does what Cancel does (pointerdown and pointerup both on the veil itself; a drag between the card and the veil, either way, does not close it). The board behind is `inert` while the editor is open, so a tick or a card behind takes no click or focus. Focus starts in the title, Tab stays inside, and closing puts focus back on the card. After a good Save focus goes to the saved task's card once the board read after the save has landed, found by task id, so it follows a task that moved lane; a task no longer on the board leaves focus on the lane it was in. It replaces the old open row: the row no longer opens in place, and its Move, Due, Estimate and Tags menus are gone; the subtask ticks moved into the editor. Dev: `?editfail=1` fails title and time writes; the other knobs below still fail their own writes.
- **Create a Task (quick add, phase 4; moved in the layout round, vote 6A).** The always-open box at the foot of the left column (`tasks/board/AddBar.tsx`); Add left the top row, which now holds the view chips, Find and the summary. A text field (placeholder "Create a Task", accessible name "Add a task", 18 px), four lane chips (Both, Urgent, Important, Neither, named Urgent + Important, Urgent, Important, Neither; Neither to start; the picked one keeps the dark fill and its coloured dot and gets a 2 px outline in that lane's colour with a faint tint, so it does not read like the teal day chips), due chips (None, Today, Tomorrow) and an Add button on one row (the box is about 138 px tall: field 38 px, chips 34 px, 6 px between chips); Enter adds, Escape clears the field. The due follows the view while the draft is empty (Today on the Today view, else None). A failed add keeps the text and shows its reason under the box. Behaviour, validation and the write are as in phase 4: While sending the button reads "Adding" and the controls are off. A good add clears the field, keeps the bar open for the next task, says "Added to <lane>" in a polite live region and re-reads the board at once; a failed one keeps the text and shows the plain reason in the control row (amber, role alert) until the next edit. `tasks/board/addTask.ts` checks the title, lane and due before `invoke`. Dev: `?addfail=1` makes every add fail; the mock appends to the board.
- **`wall2_task_add` (phase 4).** Arguments: `title` (trimmed, 1 to 200 characters, no control or invisible format character such as bidi marks and zero width characters), `lane` (`q1` to `q4`, sent as urgent and important: q1 1/1, q2 1/0, q3 0/1, q4 0/0) and `due` (none, `"today"` or `"tomorrow"`; Rust takes the local day and sends `due_at` as `YYYY-MM-DDT00:00:00Z` with `due_is_all_day` 1). Wall2 window only. The body is built in Rust from those fields alone and sent as `POST {tasksBaseUrl}/api/tasks` with no Origin header and the same timeout as the other writes; 200 or 201 is success, anything else is an error ("The service answered N", "Could not reach the service", "The answer was not JSON"). It returns the new task id only (checked like every id). It logs fixed words only ("added", "refused or failed"), never the title.
- **Row menu (plan PR 1, mockup m-a).** A card opens a menu drawn on the stage (`tasks/board/TaskMenu.tsx`, `role="menu"`, 340 px wide, items 44 px) by a right-click (at the pointer), the ContextMenu key or Shift+F10 (under the card), or a press held 500 ms that moves no more than 12 px (at the press; its click opens nothing). `tasks/board/useRowMenu.ts` holds the inputs; a row waiting out its undo, the editor and the sweep open none. Items, in AE Tasks order (`taskMenuItems.ts`, pure): Open (the editor over the board), Complete (the check circle's path: the same undo, then `wall2_task_done`), Quadrant (Q1 to Q4, then Clear), Snooze, Estimate (15m, 30m, 45m, 60m+, Clear), Move to list (the other lists of the lists read; left out when there is none), Turn into note, Copy title, Delete. Snooze opens its flyout (below); Turn into note and Delete ask first (below). A row the board read marks `devops` (mirrored on the DevOps board) has no Turn into note or Delete. The current quadrant and estimate are marked (`menuitemradio`); picking one only closes the menu. Keys: Up, Down, Home and End move (disabled items included), Right or Enter opens a flyout, Left or Escape goes back, Escape or Tab closes, and focus returns to the card (to the card in its new lane after a move). A press elsewhere, the wheel or a scroll closes it; a press away swallows the click it ends in (once, dropped by the next press or after 500 ms), so it does not also open the card under it. A held ContextMenu key, or the contextmenu it sends late, does not open the menu again or move it. Placement (`placeAtPoint`, `placeFlyout` in `MoveMenu.tsx`): inside the 2560 by 720 stage and above the menu floor, flipped left at the right edge, above the point near the floor or shifted up onto it; a flyout sits beside its item and flips to the menu's left near the right edge, and is capped to the room above the floor (the floor less 8 px top and bottom), scrolling past it with the focused item kept in view. Writes go through the board's own paths (`move`, `setEstimate`, `setTaskList` then a read), so the ids are board ids and the Rust checks are the same as the editor's; `useTaskMenu.ts` holds a per-task lock, so while one write for a task runs, its write items read "Saving" and send nothing, and the board editor's Save for that task reads "Saving" and sends nothing until it lands (so a menu write can never land after an editor save and undo it). While a menu write (snooze, move, estimate, list, note, delete) runs, its row carries `aria-busy` and the `.saving` class (the card dimmed, no animation), so the cue shows without the menu open again (for note and delete it holds, with the lock, until the board read after the write lands and the row is gone); the checklist's ticks and a done do not set it. Complete ticks through the card's own check circle path, so the row keeps its height for the undo window. A failure, or "Title copied", shows in a pill in the control row (`.tb-mnote`, tap to clear; the copy note clears after 4 s). Fit area: `--area=task-row-menu` (the menu near the left, right and bottom edges, a flipped flyout, Move to list with 4 and with 24 lists, the long press through the fit check's `down:` step, Snooze from the last row of a full lane, its date panel and its repeat question, and the Delete and Turn into note steps).
- **Snooze (plan PR 2, mockup m-a).** The row menu's Snooze flyout (`snoozeItems` in `taskMenuItems.ts`, rows from `snoozeRows` in `tasks/board/snooze.ts`): Later today and Tonight (only for a task with no due or due today or earlier, and only for 1 PM or 6 PM when that is two hours or more ahead, compared with `>=`; the hint shows the hour), Tomorrow morning (9 AM), Tomorrow afternoon (1 PM), This weekend (Sat 9 AM, Monday to Thursday only), Next Monday and Next Tuesday (9 AM; a week on when Monday is tomorrow), a rule, Pick a date and Clear due. The rows are worked out from the moment the menu opened; Rust checks the same rules again on a pick. The two reminder rows send the hour they show (`later:13` or `later:18`), so a row shown at 10:59 and picked after 11:00 is refused with "That time has passed", never moved to 6 PM. Pick a date puts a small panel in the flyout's place: the native date (today to 731 days ahead, tomorrow to start) and an optional time, Back and Snooze; a date alone is all day with no alarm, a date and time sets the due and the alarm to that moment. Escape or Back returns to the list. A slot closes the menu, writes through `wall2_task_snooze` under the menu's per-task lock, reads the board again and says "Snoozed" in the control row. Clear due keeps the menu open while Rust reads the task: on a repeating task nothing is written and the flyout puts "Clear due and stop repeating?" in Clear due's place, with Stop repeating (clears the due, the alarm and the repeat, then says "Repeat cleared: a repeating task needs a due date") and Keep it (writes nothing). The board read does not carry the repeat, so the question is driven by the native answer `{needsConfirm, updatedAt}`; Stop repeating sends that `updatedAt` back, so a task changed after the question is refused ("The task changed; open it again") rather than losing a newer schedule. The rows and the write bodies are pinned in `tasks/board/snoozeCases.json`, read by both the Vitest and the Rust tests. Dev: `?snoozefail=1|2|wait`, `?repeat=1` (every mock task repeats, so a clear asks first, in the menu and in the editor), `?clock=YYYY-MM-DDTHH:MM` (the clock starts at that local time and runs).
- **Turn into note and Delete (plan PR 3, mockup m-a).** Picking either turns the root menu into its question (`stepItems`): "Moves to Notes in AE Tasks. Turning it back is done there." or "Goes to AE Tasks' Trash for 30 days", the item again (focused; picking it writes) and Back. Escape, Left or Back returns to the full menu with focus on the item. The write closes the menu, runs under the per-task lock (the step cannot open while the task is busy), reads the board again, and says "Turned into a note" or "Deleted" (or "Already a note", "Already deleted" when a retry found it done); a refusal stays in the control row. Dev: `?notefail=1|2|wait`, `?delfail=1|2|wait`, `?devops=<id>` (that row is mirrored: no Turn into note or Delete, and the mock refuses both).
- **`wall2_task_kind` and `wall2_task_delete`.** Argument: `id`. Wall2 window only; the id must be listed by the last good board read (or added this session), never one of the small reads. Both read the task fresh (`GET /api/tasks/{id}`): every key the guard decides on (`devops`, `recurrence`, `kind`, `status`, `floating`, `updated_at`) must be present (null or a value) and `updated_at` a string, else "The task app's answer was incomplete"; a `devops` that is not null is refused ("On the DevOps board: change it in AE Tasks" or "... delete it in AE Tasks"); anything but an open task gives "The task changed; open it again". Kind sends exactly `PATCH {"kind":"note","expect_updated_at":...}` (a 409 gives "The task changed; open it again"); a read that finds `kind:"note"` writes nothing and answers `{already:true}`. Delete sends `DELETE /api/tasks/{id}?expect_updated_at=<the fresh read's updated_at, percent-encoded>`: no board parameter (a `?board=` would reach the DevOps card), only expect_updated_at. A 409 (the task changed after the read; nothing is deleted) gives "The task changed; open it again"; any 2xx is success, and a 404 on the read or the delete answers `{already:true}`. At most one delete every 3000 ms ("Wait a moment before deleting another task"), taken only once the read and the guard pass, so a refused or unreachable delete never holds the next one back. The answer is `{already}`. They log fixed words only. The board read sends `devops: true` for a mirrored task (never the card's id or address).
- **`wall2_task_snooze`.** Arguments: `id`, `slot` (`later:13`, `later:18`, `tomorrow_am`, `tomorrow_pm`, `weekend`, `next_mon`, `next_tue`, `clear`, `date:YYYY-MM-DD` or `date:YYYY-MM-DDTHH:MM`; anything else is "Invalid snooze") and `stopRepeatAt` (optional: the `updatedAt` a `needsConfirm` answer gave). Wall2 window only; the id must be listed by the last good board read. It reads the task fresh (`GET /api/tasks/{id}`); a task that is not an open task gives "The task changed; open it again", and a read missing a field (or whose `updated_at` is not a string) gives "The task app's answer was incomplete". Bodies, on the PC clock: `later:13` and `later:18` `{"reminder_at"}` at that hour only (refused with "That time has passed" when the task is now due after today or that hour is less than two hours ahead); the day rows `{"due_at":"D T00:00:00Z","due_is_all_day":1,"reminder_at"}` at 9 AM or 1 PM; a date alone all day with `reminder_at:null`; a date and time both fields at that moment ("That date has passed", "That date is too far ahead" past 731 days); `clear` `{"due_at":null,"due_is_all_day":0,"reminder_at":null}`, plus `recurrence:null` when the fresh read shows a repeat and `stopRepeatAt` is given; without it nothing is written and the answer is `{"needsConfirm":true,"updatedAt":"<the read's updated_at>"}`. A `stopRepeatAt` that differs from the fresh read's `updated_at` is refused with "The task changed; open it again" and nothing is written. A floating task's alarm is refused with "Snooze this one in AE Tasks" unless the PC is on Pacific time now and at the target and the task app's `home_tz` is `America/Los_Angeles` (read only then, from the smallest list read). The PATCH carries the read's `updated_at` as `expect_updated_at`; a 409 gives "The task changed; open it again". The answer is `{needsConfirm, repeatCleared}`, plus `updatedAt` with a question. It logs fixed words only.
- **`wall2_task_move` (phase 5).** Arguments: `id` and `lane` (`q1` to `q4`, or `clear` from the row menu; anything else is "Invalid lane"). Wall2 window only. The id must pass the same check as opening a task from the board: well formed and listed by the last good board read (`check_open_any` with no small-read ids), else "Unknown task". The body is built in Rust from the lane alone, exactly `{"urgent":u,"important":i}` (q1 1/1, q2 1/0, q3 0/1, q4 0/0; `clear` sends both as null, so the task is unrated), and sent as `PATCH {tasksBaseUrl}/api/tasks/{id}` (the validated id is the only path input) with no Origin header, redirects off and the same timeout as the other writes; only a 200 is success, anything else is an error ("The service answered N", "Could not reach the service"). It logs fixed words only ("moved", "refused or failed"), never a title or an id.
- **`wall2_task_due` (phase 6).** Arguments: `id` and `due`, a typed choice only: `today`, `tomorrow`, `next_week` (the coming Monday; seven days on when today is Monday), `clear`, or `date:YYYY-MM-DD` (a real calendar date from today to 731 days ahead; Feb 30, past dates, other shapes and anything else are refused: "Invalid due", "That date has passed", "That date is too far ahead"). Wall2 window only. The id gets the same check as `wall2_task_move` (well formed and listed by the last good board read, else "Unknown task"). Rust works out the local day the way `wall2_task_add` does and builds the body from it alone: exactly `{"due_at":"YYYY-MM-DDT00:00:00Z","due_is_all_day":1}` (the local day at midnight UTC, all day). `clear` goes through the snooze path: a fresh read, then `{"due_at":null,"due_is_all_day":0,"reminder_at":null}` with the read's `expect_updated_at`, and on a repeating task `{needsConfirm:true, updatedAt}` with nothing written unless `stopRepeatAt` carries that `updatedAt` (and the task is still that version), which adds `recurrence:null`. The editor shows that question in its foot ("Clear due and stop repeating?", Stop repeating or Keep it); the writes before the due stand, and Keep it sets only the saved due (with its time and all day) back in the current form, without redrawing it, so every other edit stays, including one typed while the question showed and an open tag menu, with focus on Due. The board's own due path (`setDue` in `useTasksBoard.ts`, the sweep) has no question, so a `needsConfirm` there puts the row back and says "This task repeats; clear its due from Snooze to choose". The answer is `{needsConfirm, repeatCleared}`. It is sent with the same `PATCH {tasksBaseUrl}/api/tasks/{id}` as a move (no Origin header, redirects off, only a 200 is success). It logs fixed words only ("changed", "refused or failed"), never a title or an id.
- **`wall2_task_title` and `wall2_task_time` (the editor).** Wall2 window only; the id gets the same check as `wall2_task_move` (well formed and listed by the last good board read, else "Unknown task"). `wall2_task_title(id, title)`: the title is trimmed and checked as `wall2_task_add` checks it (1 to 200 characters, matching the editor's limit, no control or invisible format character); the body is exactly `{"title":"..."}`. `wall2_task_time(id, due, time)`: `due` is a day `YYYY-MM-DD` (today to 731 days ahead, refused as `wall2_task_due` refuses a date) and `time` is `HH:MM` (24 hour) or null. A past day is accepted only when it is the day the task already has in the last good board read (its local day, kept per task with the read), so an overdue task can take or lose a time; any other past day is refused. With a time the body is exactly `{"due_at":"YYYY-MM-DDTHH:MM:00Z","due_is_all_day":0,"reminder_at":"YYYY-MM-DDTHH:MM:00Z"}` (the alarm at the due, as AE Tasks sets it), that local moment in UTC (the PC's clock, in the home zone, as for the other day choices; a time the clock change skips is refused with "That time is skipped by the clock change", and in the repeated hour the first one is taken; quick add's timed due uses the same conversion); with null it goes back to all day, `{"due_at":"YYYY-MM-DDT00:00:00Z","due_is_all_day":1,"reminder_at":null}`. Both use the same `PATCH {tasksBaseUrl}/api/tasks/{id}` as a move (no Origin header, redirects off, only a 200 is success) and log fixed words only ("changed", "refused or failed"), never a title or an id.
- **`wall2_task_list` (the editor).** The list write Meet's editor already used, now also sent by the board's editor: the list is named as the lists read gave it, Rust reads `/api/buckets`, finds it and PATCHes `{"bucket_id":...}`; an unknown name writes nothing ("Unknown list"). Wall2 window only, the id checked like a move.
- **`wall2_task_estimate` (phase 7, now sent by the editor).** Arguments: `id` and `estimate`, a typed choice only: `15`, `30`, `45`, `60plus` or `clear` (null); anything else (`20`, `60`, an empty string, lookalike digits, other case) is refused with "Invalid estimate". Wall2 window only. The id gets the same check as `wall2_task_move` (well formed and listed by the last good board read, else "Unknown task"). Rust builds the body from the choice alone: exactly `{"estimate":"15"}` (or `30`, `45`, `60plus`), or `{"estimate":null}` for `clear`. It is sent with the same `PATCH {tasksBaseUrl}/api/tasks/{id}` as a move (no Origin header, redirects off, only a 200 is success). It logs fixed words only ("changed", "refused or failed"), never a title or an id.
- **`wall2_task_tags` and `wall2_task_tag_list` (phase 8, now sent by the editor).** `wall2_task_tags(id, tags)`: wall2 window only. `tags` are stored keys: every tag the board read and the tag list sends carries its `key` (the tag exactly as the task app stores it) beside its display `label` (Title Case, not reversible), and a write sends keys exactly as given, never one rebuilt from a label. Each key is checked as 1 to 40 characters with no control or invisible characters, repeats dropped ignoring case (a bad one is refused with "Invalid tag"; an empty list clears the tags the wall shows). The tags the board read hides (not text, empty, over 40 characters, or with a control or invisible character) are kept per task from that read and appended unchanged to every PATCH, so a toggle never drops a tag the wall cannot show. A task holds at most 8 tags in all, hidden ones included: a write is refused ("A task holds 8 tags at most. Remove one before adding another") only when it would take the list past 8 and past its current count, so a task already over 8 can always remove tags. A tag write replaces the task's whole list from the board's last read: a tag added in the task app since that read is replaced by the write until the board reads again. The id gets the same check as a move. One `PATCH {tasksBaseUrl}/api/tasks/{id}` with exactly `{"tags":[...]}` (no Origin header, redirects off, any 2xx is success), then it returns the tags the store kept, read from the PATCH answer (`tags`, or `task.tags`) or, when the answer has none, from a fresh `GET /api/tasks/{id}`; each comes back with its icon and colour from `GET /api/tags` (a failed tag list read leaves plain labels). It logs a count only (`task-tags ok n=3`, or `task-tags failed`), never a tag or an id. `wall2_task_tag_list()` returns every tag the task app has, in its order, with icon and colour (at most 200, unusable names and repeats dropped); wall2 window only.
- **`wall2_subtask_done` (phase 9; sent by the checklist in the board's editor).** Arguments: `task_id`, `sub_id` and `done` (a bool). Wall2 window only. The task id gets the same check as `wall2_task_move`; the subtask id must be well formed and listed under that task by the board's last good read (kept per task from that read), else "Unknown subtask", so a subtask of another task or a made up one is refused. One `PATCH {tasksBaseUrl}/api/subtasks/{sub_id}` with exactly `{"done":1}` or `{"done":0}` (no Origin header, redirects off, only a 200 is success; anything else is "The service answered N" or "Could not reach the service"). It returns the `done` the store kept, read from the answer (`done`, or `subtask.done`); an answer that does not say leaves the value asked. It logs `subtask-done ok` or `subtask-done` and one fixed word (`unknown`, `refused`, `unreachable`, `failed`), never a title or an id.
- **Checklist pop-out (plan PR 4; votes cl-b, d-c, l-b).** The checklist is the leading run of checkbox lines at the top of a task's notes, read with AE Tasks' own grammar (`webapp/static/checklist.js`: `- [ ]` and `* [x]` items, `## Group` headings inside the run, a trailing `(due ... · 30m)` taken off the text, CRLF lines not items, exactly as there). A card whose notes hold one shows a count pill (`2/5`) in its marks (`.tb-clp`; the card is one button, so the pill's own button `.tb-cl` is laid over it). A tap opens `tasks/board/ChecklistPop.tsx` beside the card (`placeChecklist`: 8 px right of the card, flipped to its left at the stage's right edge, moved up above the menu floor; a list with no groups may run to the stage's foot and scrolls). It reads the checklist fresh, then shows only the open items with a "N done, hidden · Show" row (Open | All in the header, kept per task in `wall2-checklist-all`, 300 tasks at most; All strikes ticked items through). `## Group` sections fold to one line with done/total; the first group with an open item opens, the others shut; "Open all groups" in the footer. An item ticked here stays in view until the pop-out closes. Each tick runs under the per-task lock of `useTaskMenu` (`hold`), so the editor's Save and the menu's writes for that task wait, and the pop-out waits for theirs. The card's pill takes the counts the pop-out saw until the next board read. It is a dialog: Tab and Shift+Tab wrap inside it, and Escape from anything in it, the close button, a press away (its click swallowed), the wheel or a lane scroll closes it; "Open task" opens the editor. A second click on an item while its tick is in flight is dropped quietly. The menu, the editor and the sweep close it.
- **`wall2_task_checklist` and `wall2_task_check_line` (`src-tauri/src/wall2_checklist.rs`).** Wall2 window first, then the id: well formed and in `board_ids()`, else "Unknown task". Both read `GET /api/tasks/{id}` fresh (8 s), which must hold `kind: "task"`, `status: "open"`, `notes` (a string or null) and `updated_at` (a string), with notes of 32768 characters at most (`MAX_NOTES_CHARS`). `wall2_task_checklist(id)` returns `{items: [{index, text, done, depth, group, fold, line_hash}], block_hash, done, total}` (`fold` counts the `## Group` headings before the item, so two groups of one name fold apart; the pop-out keys a fold by name and occurrence): the item text only (meta stripped, no control or invisible character, 200 characters; group names 60), 200 items at most (`total` counts them all); never any other notes text. `wall2_task_check_line(id, index, line_hash, block_hash, done)` re-splits the fresh notes and refuses with "The checklist changed; open it again" unless the block hash (every line of the run, every checkbox masked) and the line hash (that line, its checkbox masked) still match; an item already in that state writes nothing; otherwise it flips the one bracket byte (`x` or a space, every other byte as read) and sends `PATCH {"notes", "expect_updated_at"}` with the exact `updated_at` of that read, so the task app answers 409, writing nothing, when the task changed in between (409 says the same "changed" words). It returns the checklist as saved (new hashes, so the next tick needs no read), with `warning: "Saved, but the notes changed too"` when the notes in the answer are not the notes sent. An answer with no notes string (null, no key, not JSON) is saved only if one more fresh read shows that line in its new state under the same hashes; else "Saved, but could not confirm; open it again". The task app stores notes verbatim and its `updated_at` strictly increases per task, which is what the byte compare and `expect_updated_at` rely on. A tick's outcome is settled outside the pop-out (`saveTick`): its counts reach the card even after the pop-out closed, and a failure or warning that comes back after it closed shows in the control row's note (`.tb-mnote`). Logs fixed words only. The board read carries `checklist: {done, total}` from the same parser (absent when there is none). The parser is checked against `src-tauri/src/wall2_checklist_cases.json`, which `node wall/scripts/checklist-cases.mjs <path to checklist.js>` writes by running AE Tasks' real `splitChecklist` on 54 cases (CRLF, odd whitespace, closed headings, meta, depth); run it again when checklist.js changes.
- **Lane foot (layout round, vote 4A).** There is no "plus N more" row. A lane with more rows than fit scrolls under the wall's shared cyan-on-hover bar (`ui/scrollbar.css`; the lanes set no scrollbar rules of their own) and fades along its foot with the shared 64 px fade (`useListEdge`, `.sb-fade-bottom`), shown only while more rows are below.
- **Left column (cards round, votes 1A and 2A).** Top to bottom: two short count cards, the time bar card and Create a Task, 16 px apart. The cards (`tasks/board/CountTiles.tsx`) sit side by side, equal width, 56 px tall: the number (38 px) and the uppercase 16 px label on one line, no empty space; left "Overdue" (open tasks due before today, amber), right "Due today" (open tasks due today, not overdue, cyan). The counts come from the board's own task list (`dueCounts` in `tasks/board/model.ts`, the same rows the lanes use, a ticked task still counts through its undo window and leaves the counts when that window ends), not from the Work page feed, and not from the view or Find. While the board has not been read yet (or never could be) each card shows a dash, not 0. The time bar card (`tasks/board/FreeBar.tsx`, the card takes the height the others leave) has three parts. Words: "2h 15m free, 3h 30m on the board", where free is the working day (9:00 to 17:00 local, from now once it has started) less the day's meetings from the same calendar read the day line uses (`freeToday.ts`; overlapping meetings count once, all-day entries are not meetings), against the summed estimates of the Today board (overdue and due today), whatever view is showing; when the board's time is more than the free time the card is marked over: the board's time is red and underlined (not a lane colour). The bar (each segment is its true share of the bar, the 2 px gap is padding inside the segment, no flex shrink): split by lane (Both pink, Urgent amber, Important cyan, Neither grey) from the Today board's lane totals, as a share of the free time (or of the board's time when that is more). The facts line: "N due tomorrow" (the board's full list) and "N with no estimate" (tasks on today's board, the set the bar's minutes come from, so it explains a short bar; `factCounts` in `tasks/board/model.ts`; a dash while the board is unread, 0 for none). After the working day the card stays and reads "Day over, 2h 45m on the board"; while the calendar cannot be read it reads "Calendar not read, 2h 45m on the board"; either way the lane split fills the bar. A Create a Task reason is a short fixed line (`addReason` in `tasks/board/addTask.ts`: "Type a title first", "Not added: error 500", "No answer: check the board", "Could not add the task"; a raw message is never shown) in an amber button over the due chips only, so the box stays 138 px, the facts line and the cards above never move, and the lane chips and Add stay usable. A tap on it or Escape dismisses it (the text stays) and brings the due chips back; while it shows they are out of the tab order. Three-digit counts step the number down to 30 px so number and label keep 12 px from the card's edge. The old Due today list card and its `twoLine` mode in `tasks/TaskCard.tsx` are gone; Work's card is unchanged.
- **Day line (layout round, vote 3A).** On the Tasks tab the bottom is the thin line Unwind uses (`RibbonLine`); the full ribbon and the agents row are not here. With the pointer at the bottom edge (`.t-day`, 150 ms wait, 500 ms hold) the short calendar (the compact ribbon, 104 px, `DayLayer` shared with Unwind in `unwind/work/UnwindTimeline.tsx`) slides up over the horizon below the lanes; a click on the line or the calendar (an Open Work button) goes to the Work tab, never full screen.
- **Data.** `wall2_tasks_board` (`src-tauri/src/wall2_feeds.rs`) reads `GET /api/tasks?status=open` and returns every open task with every tag (the small reads keep three), tag icons and colours joined from the tag list. Same window gate and address as the other reads; its ids are remembered separately so `wall2_open_task` accepts them. Only fixed words are logged, never titles. Refreshes every 2 minutes while shown (`useTasksBoard`).
- **Dev mock.** `devMocks/tasks.ts` serves 27 tasks across the lanes (some overdue, tags, estimates, two unrated). `?board=long` lengthens titles, `?board=empty` leaves lanes empty, `?board=many` overflows Important, `?board=big` makes 128 overdue and 128 due today, `?board=none` has no task at all, `?board=rows` is the four row shapes the marks must fit. For the row menu: `?lists=one` makes the lists read return one list (no Move to list), `?lists=many` returns 24 (the most the read keeps), `?listfail=1|2|wait` fails or holds the list write, and `?movefail=` and `?estfail=` serve Quadrant and Estimate. Checklists: b2 a short list in two groups, b12 forty items in four groups, b19 an ungrouped long list (right lane), b20 and b3 short ones, b16 six items low in its lane; b10's notes are CRLF, so it has notes and no pill. `?checkfail=1` makes every tick fail with a plain reason, `?checkfail=2` is a timeout, `?checkfail=stale` answers "The checklist changed".
- **Friday sweep (phase 10, votes 2A and 3A).** A stale task is overdue or not updated in 21 days (`updated_at` of the board read; `isStale` in `tasks/board/sweepQueue.ts`, pure, with a fake clock in its tests). On a Friday (local time), when at least one stale task is neither kept this week nor swept since the page opened, a "Friday sweep" chip with the count sits after Find in the control row. It opens `tasks/board/Sweep.tsx` in the board's place: a header ("Weekly sweep", the count, "Done for now"), a left panel with the progress line ("3 of 8") and a tally, one card (the task's lane, title, overdue and untouched facts, estimate, tags, list, subtask and note facts, when it was added) with four keys, and an "Up next" list. The order is fixed when the sweep opens: most overdue first, then longest untouched. Keep writes nothing; `wall2.tasks.sweep` in local storage holds the kept ids with the week's Monday and is read only in that week, so a kept task is not asked again until next week. Next week is `wall2_task_due` with `next_week` (the coming Monday, all day). Move opens the Move menu (`tasks/board/MoveMenu.tsx`, `wall2_task_move`). Close is `wall2_task_done`. No new native command. Each write is optimistic through the board's own hooks: the card moves on at once; a write that fails brings its task back with "Could not ...: reason" and Try again and Skip. Escape and Done for now leave; the done screen shows the tally and "Back to the board". There are no 1 to 4 shortcuts (the mock shows none) and no Undo last (a done write and an overdue date cannot be taken back with the existing writes). Dev knobs: `?sweep=on` shows the chip on any day, `?sweepn=N` keeps the first N stale tasks, `?sweepfail=1` fails the four writes (Next week, Move, Close and Snooze).
- **Sweep snooze keys, Skip for now and Expand (votes 1B, 2B, 3A).** Above the four keys, under an "Or snooze to" caption, a row of equal keys (66 px, cyan borders, edge to edge with the four keys) holds the board's Snooze days from `snoozeRows()` (`tasks/board/snooze.ts`, the same show rules) without Next Monday (Next week is that), at most five, in short words (`sweepSnoozeKeys` in `Sweep.tsx`: "Tomorrow", "Sat 9 AM"; "Next Tuesday", "Dec 15"), then Pick a day. A day key sends `wall2_task_snooze` with its slot through `useTaskMenu`'s `snooze`, under the same per-task lock as the row menu's writes; no new native command. Pick a day opens the board's date panel (`tasks/board/DatePanel.tsx`, shared with the row menu) in the row's place: a date alone is all day, a date and time sets the due and the alarm; Back and Escape return to the row, and Tab stays inside it while it is open. A snooze counts in a Snoozed tally row and the done line once its write succeeds, and is stored for the week like Keep; a failed snooze keeps its place with the reason, Try again and Skip. "Skip for now" in the card's top right corner writes nothing: the first Skip sends the task to the end of the pass (`laterOrder` in `sweepQueue.ts`), a second leaves it skipped (the Skipped tally row); a skip is never stored, so next Friday asks again. Expand beside Done for now runs the sweep to the bottom of the wall over the empty band and the ribbon (`.tasks-place.sweep-big`), with the clock column kept; it then reads Shrink, and Done for now or the end of the pass returns it to normal.
- **Fit area.** `node scripts/fit-check.mjs --area=tasks-tab` (add `--self-test` for the deliberate breaks); `--area=rail` covers the eighth button. The area checks the count cards (two, 56 px tall, one width, 16 px apart, number and label on one line inside the card; variants with big counts and zero counts), the time bar card (words, lane colours, facts line on one line; variants for the day over and for a calendar that cannot be read, each checked for its words), Create a Task (about 138 px, chips 34 px and 6 px apart), the fade, the two-line title clamp, the left column's order and bounds, and the sliver at rest and up; `scroll:<selector>=<px>` is the harness step that scrolls a lane. It checks the cards (every closed card one height, 67 px with its rule; each with a list dot between the check circle and the title, filled or hollow as its list says, drawn whole, and named to a screen reader) and the right column (marks and chips inside it, right aligned, nothing overlapping, the title at least 55% of the row after the dot; the `board=rows` variant has a short title with marks, a two line title with Overdue and 60+ m, a four line title and a row with no due and no estimate). The list menu variants check the menu (All lists first, a dot and a count per list, items 40 px, names two lines at most and inside their item, a cut name faded and named in full in the item's title and accessible name, All lists counting the cards shown) and a pick (every card shown in that list, lane counts matching the cards, the chip and the summary naming it). The editor variants check it opens on a tap (1034 px, 1537 with a checklist, inside the screen and the stage, a veil over the stage, focus in the title, no scrolling with b5's four tags), tag chips show a 19 px glyph, Save moves the card and closes it, Cancel closes it with the card where it was, a failed save stays open with its reason whole, the board behind is inert, the list hint is whole and 16 px or more, and with a 10-item checklist (`?subs=10`) the checklist is a column right of the fields, level with them top and bottom, its ticks 30 px, the list scrolling inside it and the card still inside the stage. The checklist pop-out has its own: `--area=task-checklist` (left lane, right lane flipped, a low row, long grouped, long ungrouped, All mode; `--self-test` for its breaks).

## Audio, ripple and moon

- **Audio** (`wall/src/audio/`). At app start inside Tauri, `capture.ts` asks Rust for the
  default loopback device, starts capture and listens to the `audio-levels` event (never
  `window.__TAURI__`). `store.ts` keeps smoothed `bass`, `mid`, `high` (0 to 1) and
  `playing`, which is true while sound arrived in the last 0.35 seconds; levels fall away
  once it is not. Silence is decided by the clock, never by counting events. The push is
  turned off with `set_audio_push(false)` while the page is hidden and on again when it
  shows. If the first start fails it stays silent and retries once after 30 seconds; if no
  event arrives for 5 seconds while visible it restarts capture once (once per app run, by design).
  The capture follows the Windows default output: every 3 seconds while the page is visible (and once when it becomes visible again) it asks `get_default_loopback_device` and, when the answer is another device than the one capture runs on, starts capture again on it through the same start path (one restart at a time, a failed one tried again on the next tick, nothing on a null answer); Rust has no device-change event, so it is polled.
  It also keeps the newest 32 `bands`, normalised 0 to 1 from the event's 0 to 255 bytes
  (`audioBands()`, a fixed array written in place), and feeds them to the beat detector on
  each frame's source time (`sourceTime.ts`). The event carries no capture time, and frames
  that queue behind a stalled web view arrive in a burst: a frame less than 16 ms after the
  previous one is stamped 33 ms after it; otherwise it takes its arrival time (or, while still
  ahead after a burst, the previous stamp plus the real interval, capped at 33 ms, so time never
  runs backwards); a frame more than 200 ms ahead of the clock is dropped. Silence is still
  judged on arrival times.
- **The dance** (`audio/dance.ts`, `danceHistory()`, `danceKick()`). The smoothed band level stays
  nearly flat on finished music, so the lines do not follow it alone. A second history in step
  with the first (one row per row) holds line heights shaped from the raw bands: per band a
  smoothed level (0.06 s up, 0.35 s down), a fast follower (0.025 s up, 0.2 s down) and a slow
  average (1.2 s); a transient is the fast follower over the slow one by more than 0.03; half the
  mean transient of all bands is taken off each (so a bar where everything rises adds little);
  that is divided by a running peak of the largest such transient (falls with a 4 s time constant,
  never under 0.07), so quiet music still reaches the top on its hits. Height is
  `soft(level * 0.32 + hit * 1.35, 1.8)` with `soft(x, L) = L * tanh(x / L)`, where `level` is the
  band lifted off `BAND_FLOOR` and scaled to 1.3 as above. The kick is the largest raw transient
  among the six lowest bands against its own running peak, raised to 1.5, zero under 0.04, then a
  follower (0.02 s up, 0.26 s down): one number, 0 to 1. The settle and lift rules
  (`musicDriving`, `BAND_FLOOR`, `REST_RESUME`) still read the raw bands. Silence, a pause
  (`pauseDanceHistory`), a hidden page and a whole ring of silence clear the shaped state, so no
  stale peak or follower is left for the first hit after. `sampleDance(u, age)` reads it with the
  same place and row mapping as `sampleBands` and a smoothstep between neighbouring bands. The
  echo's sampler reads it on every camera, so Work and Home's small ripple follows the hits too.
- **Beats** (`beat.ts`, read with `audioBeats()`). The detector sums the power of bands 0 to 11
  (about 20 to 245 Hz) into one level in dB. An onset is a rising frame at least 9 dB above the
  median level of the last second; it counts as a beat only if the next two frames stay 4 dB
  above that median (a kick holds up while it decays, a noisy frame drops straight back). Beats
  are about 340 ms apart, with two frames of slack (274 ms: onsets sit on the 33 ms frame grid,
  and arrival times jitter, so a steady 170 BPM kick keeps every beat), and never more than three
  in any second (the calm limit): a beat that would be the fourth in a second is refused. Both
  rules hold on both clocks: onsets in source time, and the frame that confirms a beat on the
  arrival clock (source time can run up to 200 ms ahead after a stall, so rules kept in source
  time alone once gave four beats in a real second). Beats are timestamped at the onset, and the history starts afresh after a
  0.5 s gap in events. It exposes `count`, `lastBeatAt`, `lag` (onset to confirmation, about
  66 ms), `beats()` and `bass` (the mean of bands 0 to 5). Bands 0 to 5 alone are not enough: at
  48 kHz they all read the same 47 Hz FFT bin, which swings by 10 dB from frame to frame on
  noise. Tested on a port of the Rust band maths at 44.1 and 48 kHz: a 120 BPM synthetic kick gives a
  beat per kick 0.5 s apart (within 35 ms; the 9 dB margin may miss one kick under a noise
  bed); two fixed pink noise seeds per level give none. In longer simulated runs of pure pink
  noise (54 minutes per rate) it fired 0 times at 44.1 kHz and 3 times at 48 kHz, so expect a
  rare stray glow on noise-like audio.
- **Browser dev.** Silent by default. In a development build (`npm run dev`) add `?audio=demo`
  to the URL for gentle fake levels: 32 bands shaped like the concept demo's spectrum (a kick
  at 105 BPM in bands 0 to 11, three slow melody bumps in the middle bands, a hat on the
  off-beat), so the grid pulse and the Unwind echo show in a browser. With a review URL
  (`?hz=unwind&at=...&audio=demo`) the camera and sky stay frozen but the frame loop runs, so
  the echo and the pulse can be captured. A production bundle ignores the query.
- **Ripple** (`echo.ts`). The echo lines of the range, drawn by the renderer's `echo` option.
  - **Line settings** (`linesSettings.ts`, local storage key `wall2-lines`, validated on read; a
    broken or unknown field falls back to its default). One setting for the lines everywhere music
    plays, read by the frame with `lineSettings()` (no render per frame). With every value at its
    default the wall draws exactly what it drew before.
    - Type: Mountains (default), Bars, Ribbon, Sparks or Skyline.
    - How lively, 0 to 100 (usual 50), x = (v - 50) / 50: the line amplitude times 2^(0.8x), the
      dance hit times 2^x, the dance limit times 2^(0.75x) (`setDanceParams` in `audio/dance.ts`).
    - Smoothness, 0 to 100 (usual 50), y = (v - 50) / 50: both dance releases times 4^y; the new
      types' fall gravity 520 / (2^y)^2 px/s2.
    - Height, 20 to 220 px (usual 104): a soft cap `H * tanh(v / H)` on how far a hit throws a
      line. The new types always go through it; on Mountains it caps the sampled height at
      `H / amp` and is off while that is within 0.02 of the dance limit (the usual setting).
    - Colours: From the look (the playing cover's tint, default), Floor light, Sunset, Ice or Mint,
      for every type.
    - Reflection on (default) or off. At rest: Ridge and levels (default) or Flat (resting opacity
      0.6; the new types lie down to one calm line on the horizon).
    - Presets: Calm 22, 72, 60 px; Dancing 50, 50, 104 px (the usual); Wild 88, 28, 180 px.
  - **New line types** (`lineTypes.ts`, a port of the lines playground the owner chose). They read
    the dance history by age (0 is now) with a short hold (the largest of now, 0.8 times 0.1 s ago
    and 0.6 times 0.2 s ago) and a gain of 1.7, are drawn after the picture above the horizon only,
    across the full width in every look (no picture box is cut out), at the live opacity the camera
    gives the lines (calm on Work and Home). Where they are drawn: with a video behind the mountains
    (Whole sky, and The sun once it plays) the type is drawn on the front canvas
    with the land, in front of the picture's lower part, with the same weight and reflection as
    elsewhere; with a video in front (Feathered, Drive-in, Hologram, and The sun while it waits for a click) it is
    drawn on the main canvas, and the screen, its frame and the hologram's pane stand above that
    canvas, so the part that passes behind them is hidden; on Listen and everywhere else with no
    picture it is drawn on the main canvas as before. A plain above-the-horizon clip is the only clip. While one plays
    the ridgelines are not drawn; when the music stops the resting look fades in. Bars: 64 columns
    18 px wide with a floating marker. Ribbon: one line, two trails, a faint fill and a glow wider
    on the kick. Sparks: 64 dots thrown up and falling under gravity, two trail dots along the
    throw. Skyline: 32 blocks of 12 px floors. State and colour gradients are made once (again only
    when the palette, the centre or the canvas changes). Dev knobs (`bridge/devMocks/lines.ts`):
    `lines=<type>`, `lively`, `smooth`, `lheight`, `lcol`, `lrest`, `lrefl=0`, `ltab=listen`;
    `lineprobe=front|behind` (with `lover=1` or `ltarget=main` for the two breaks) is the fit check's
    stacking probe: of the type's pixels inside the picture's box, none may have its canvas above a
    picture in front of the land, and for a picture behind the land all must (across 24 of 32
    columns of its width), and nothing may rise past the Height setting plus 48 px.
    The probe reads which layer is above which; it cannot see a mask or a blend. In Feathered (its
    edges and lower part are masked) and Hologram (the pane is blended over a dark plate) lines that
    pass behind the picture can show faintly through it, as the Mountains type already does there;
    the rule still reports them as covered.
  - Work and Home (3 lines): while music drives them, opacity `ea` times a smoothed loudness (bass
    weighted), `n`, `amp`, `cx` from the camera (`en`, `eamp`, `ecx`), `hs` 900.
  - Unwind (11 lines, the visualizer): while music drives them, opacity `ea` (0.9) raised to full,
    with no loudness scaling, and the lines follow the real bands (`sample`, below). The playing
    look matches the concept: the lines are tinted bright teal through the centre shifting to pink
    at the far right (the renderer's `tint` option, blended over the palette's rim colour), 1.5 px
    wide instead of 1.4, and the newest line fades in at the front instead of popping in. Work and
    Home keep the palette's colour.
  - **Rest.** Whenever music is not driving the lines they settle into a still resting look
    instead of vanishing. `musicDriving` decides, with hysteresis so the lines never pump on a
    quiet intro, a gap between tracks or a single blip: a pause, stop or the volume off settles them
    at once; while driving, every band under the floor (`BAND_FLOOR`) for 1.5 s settles them, and
    that quiet settle then holds at least 4 s (`REST_DWELL_S`); from rest they lift only once the
    loudest band has stayed at or over `REST_RESUME` (the floor plus 0.05, 0.35: band levels are
    absolute, with no auto gain, so soft music or a low volume sits only a little over the floor)
    for a third of a second. This holds on
    every camera with a ripple. `stepEchoMotion` runs
    `rest` from 0 to 1 over 2.5 s (and back over 1.5 s when music returns) and eases the drift
    phase to a stop exactly on the resting phase (line j at `(j + 0.5) / n`), starting from the
    playing speed, so the lines slow down and land rather than freeze. The renderer eases each line
    from `rest` (ease out, the far lines a touch later), blending its shape, opacity and width;
    at rest the spectrum is not read at all and the lines hold perfectly still. The resting look is
    one setting, `REST_LOOK`, with the resting opacity (default `ridgelevels`, the owner's pick on
    the demo page, at 0.28 on Unwind, `REST_OPACITY_VISUALIZER`, and 0.22 on Work and Home,
    `REST_OPACITY`, blended by `visualizerWeight`): `ridgelevels` (the top line follows the ridge
    with the soft glow of the `ridge` look; every other line is a straight level cut off by the
    mountain at 0.9 of its peak times `(k + 1) / (n - 1)`; opacity shares 2.2 for the ridge line
    and 0.75 for the levels; fills kept; a line drifting between the top two blends its level,
    share and glow into the ridge's by its place, so it never jumps, and at rest the places are
    whole), `contours` (each line a smaller copy of the range's outline, evenly spaced
    from the foot to the ridge), `levels` (flat, slightly bowed level lines inside the mountain,
    the top one on the ridge), `haze` (softened outlines of farther ranges rising behind the main
    one, each fainter; no fills) and `ridge` (one glowing line on the ridge, two faint lines under
    it; no fills). Without `rest` (or at 0) and `drift` the renderer draws exactly as before
    (golden call log test); the rest frame has a golden log of its own.
  - **The dance on the camera** (`dance` and `swell` on the echo, `echoOptions`). `dance` is
    `visualizerWeight` (0 on Work and Home, 1 on Unwind), `swell` the kick. With both absent or 0
    the renderer draws exactly as before (golden call log test). With them: the line's base height
    is multiplied by `1 + 0.2 * swell * dance * (1 - 0.45 * a)` (`a` is the line's place from the
    front), and the displacement mask blends, by `dance`, from `min(1, cr / (cmax * 0.5))` to
    `min(1, 0.2 + cr / (cmax * 0.5)) * (0.25 + 0.75 * edge)`, where `edge` is 1 within 62 percent
    of the half span from the echo's centre and eases to 0 at the half span, so the ripple reaches
    the foot of the range and thins toward the echo's edges. The amplitude passed is
    `eamp * (1 + 0.7 * dance)` (`DANCE_AMP`). Opacity and colour are not touched: only the shape
    dances.
  - **Lake reflection** (`reflection.ts`, `REFLECT`, on). After the frame is drawn on a camera with
    `dance` above 0 and lines on screen, the band 190 design pixels above the horizon line is
    copied to one scratch canvas (made once, resized only when the canvas size changes), faded by a
    vertical gradient (clear at the top, solid at the horizon) and drawn flipped under the line at
    0.62 of its height, 3 design pixels below it, additively, at `0.8 * dance * gate` opacity, with
    an explicit transform (`setTransform`, restored after). Not drawn on Work and Home, with no
    lines (an idle display, Rainier in the morning) or while Zen is open.
  - `sample`: while any line still follows the music (`rest` under 1), `HorizonCanvas` hands the
    renderer a sampler (`createEchoSampler`): each line reads the shaped heights (`sampleDance`) at
    its own age (the 7 seconds spread across the lines). Without `sample` the renderer uses its made-up `spec()`.
  - **Glides.** A camera glide blends the line count (`en`, 11 on Unwind, 3 on Work and Home).
    `HorizonCanvas` keeps a drawn count that follows it at no more than 4 counts a second
    (`stepLineCount`; the glide's eased peak moves `en` at about 15) and lands on it exactly. The
    renderer draws a fractional count as the two whole sets either side, crossfaded by the
    fraction, each on its own levels, so no line appears, vanishes or jumps level during a glide,
    at rest, mid-settle or mid-lift, and each line fades over a quarter of a second or more. Under
    reduced motion the count switches with the place's cross-dissolve.
  - Never on the morning Rainier camera. On a turn toward it the echo fades out within about half
    a second of the turn starting (the camera gate: its opacity only falls from the first frame of
    the turn and is exactly 0 by 0.6 s), and it stays off, through any turn back, until the camera
    has settled on a place whose echo is on; then it fades in over 0.6 s. Under reduced motion and
    in the review still every place with a ripple shows its lines at rest.
  - When the display is idle or off (`useIdle`: no input for 4 minutes, screens off, locked)
    the echo fades out over a second and is then not drawn, and the band history stops; both
    start afresh on return. A hidden page returns with the lines at rest.
- **Echo calm check** (`npm run echo-calm`, by hand; CI does not run it). Builds
  `scripts/echo-calm/` (the real renderer, echo and audio store) into one HTML file and draws 600
  frames of the Unwind camera in headless Chromium with the echo and without it, for the
  `?audio=demo` levels, for every band pumping fully on and off 6 times a second, and for the
  settle (`mode=settle`: the demo levels for 10 s, then silence, stepped as the canvas steps
  them). It takes what the echo adds to the picture's mean relative luminance over every pixel
  and fails if that moves by 1 percent of the picture's mean, up or down, more than a limit's
  number of times in any second, or if any echo line moves more than a limit's number of design
  pixels between two frames; the limits are per input (`LIMITS` in the script). They were three
  swings a second before the dance; the lines now follow every hit, so each sits a little over
  what the chosen look measures (demo 62 swings, at most 6 in a second, 52.4 px; every band
  pumping 194, 12, 23.5 px; settle 33, 6, 52.4 px; before the dance 11, 1, 22.3 px; 12, 1, 14.1 px;
  7, 1, 19.8 px). For the settle also if any frame after the music stops changes it by more than
  2 percent, or any frame from 3.5 s after changes it by more than 0.05 percent (unchanged). Set
  `WALL_CHROME` to a Chromium binary.
- **Grid pulse** (`pulse.ts`). While `playing`, `HorizonCanvas` passes `grid` to the renderer.
  Each beat starts a soft glow band at the horizon that rolls across the lake grid to the bottom
  edge in 1.2 s (depth `p` 0 to 1 on the grid's own `pow(p, 2.1)` spacing, eased out over its
  life so it leaves the horizon briskly; drawn additively after the lake's fog, growing with
  depth), fading in over its first 12 percent and out over its last 30; it starts already as
  old as the detector's lag, so it lines up with the kick. Peak opacity 0.42 at full strength. The grid lines
  brighten from 0.3 up to 0.55 opacity with `0.65 * kick + 0.35 * bass`, where the kick part
  eases up to 1 over 80 ms on a beat (never a jump) and falls away over about 0.3 s, and the
  bass part is smoothed over about 0.6 s so frame-to-frame jitter never flickers the lines.
  With never more than three beats in a second the lines rise at most three times a second. Both scale by the camera's `gp`: 0.5 on Work, Home and the
  morning Rainier view (subtle, and seen through the ribbon's glass), 1 on Unwind. Four fixed
  band slots, reused every frame. No grid when silent, under reduced motion or in the review
  still; without `grid` the renderer makes exactly the canvas calls it made before (a golden
  call log test).
- **Moon.** The Unwind camera draws the moon, radius 44, at the first of three places
  (`MOON_PLACES`) whose disc is 40 px or more from every picture box and every card's keep-clear
  box that a screen claims (`moonFor` in `sky.ts`): (1890, 260) right of Listen's player, the
  place it always had; (760, 352) low under the player's left half, right of Up next, for a
  layout whose right side a wide card takes (43 px under the player at its tallest, with nothing
  playing, and just above the ranges, where they are lowest); (1450, 150) high in the middle of the sky. Each is
  wholly above the Unwind ridgeline and clear of the clock (a test). With none clear, or a claim
  that says `noMoon`, there is no moon, and its light on the lake goes with it. On Listen the
  Spotify card (`SpotifyCard.tsx`) and the player (`Player.tsx`) claim their drawn boxes, so the
  moon sits at (760, 352) there, whatever the player shows; on Watch the list card and the left block do. The same claims
  always give the same place, so it changes only when a box does, and it is simply drawn at its
  new place on the next frame (a resting still frame is drawn again once for each change; a claim
  made again with the same boxes changes nothing). It shows once the glide to Unwind has finished (it goes as
  soon as a glide away starts); no other place does. The review still `?hz=unwind` draws it, since that camera jumps straight there. The drawn
  moon is published on the canvas as `data-moon` for the fit check.

## Unwind and Watt

`wall/src/screens/Unwind.tsx` lays the place out as the concept's `f_unwind`: the tall
frame (no ribbon) in the wide zones `470px 1fr 540px`. The parts are in `wall/src/unwind/`.

- **Left wing.** The frame's clock, then "Wednesday night, 49° and clear" (`DateLine.tsx`:
  the day part, morning, afternoon, evening or night, with the reading from the weather
  hook; before 5 AM the night still belongs to the day before; without a reading under an
  hour old the weather part is left out). At the bottom, Tomorrow (`Tomorrow.tsx`): "First
  thing: AE sync at 9:00", the first event on the calendar day feed (`wall2_meet_day`)
  tomorrow by local calendar date (between midnight and 5 AM, the day that has just
  begun, from now), or nothing when there is none or Meet is not set up. After a failed
  refresh it adds "as of 9:40 PM" (the last good read) and hides once that read is more
  than 30 minutes old. Under it the status marks (`StatusLine.tsx`), which stand in for a sentence and
  say the same things (the focus timer once it has loaded, and the helper summary
  `wall2_omni_summary` every minute while visible). One small capsule holds the
  "work is put away" mark (a briefcase crossed out) and one soft cyan dot for each running
  agent, six at most and then "+N" (nothing running: the mark alone). A focus session that is
  on or paused swaps the mark for a cyan target and the card's title for "Focus is still on".
  Network alerts, only from a current good read, are a shield and a count inside the capsule
  after a thin divider. The three controls' hover cards start at the control's left edge
  (`tip(content, { align: 'start' })` in `ui/HoverTip.tsx`; every other card keeps the
  centred default) so they never cover the rail, and an open card redraws from the latest
  answer. Resting the pointer on the capsule (or tabbing to it) shows the
  sentences the old line said: "Work is put away", "2 agents still running. No agent needs
  you.", "Click to see the agents on Work"; a click goes to Work, and the alerts button goes
  to Home. When an agent needs the owner, a separate amber pill 10 px to its right says "One
  thing needs you" or "N things need you"; its card reads "One chat is waiting for you" (or
  "N chats are waiting for you"), and a click opens the first waiting chat with
  `wall2_open_session` (the summary's first your-move session, else the first lane that
  waits; when links are not available it switches to Work instead). A chat quietened with
  "Later" on Work raises no pill and the card leaves the needs sentence out. A helper that is
  failing or whose answer is stale (never a helper that is not set up, which shows the mark
  alone) gets one hollow grey ring in place of the dots and the card says "Agents: no fresh
  answer": never an all-clear. Everything is a button in the tab order with a 3 px cyan
  focus ring, 36 px tall. Nothing blinks: a dot, the ring or the pill fades in once over 400
  ms and holds (under reduced motion it just appears). The capsule grows 18 px per dot, so
  Tomorrow and the rest of the foot never move; the whole row is 71 px with one dot and at
  most about 490 px (six dots, "+N", a two-digit alert count and "N things need you" with
  two digits). With nothing to say and no alarm nothing is drawn. Counting is the same as
  Work's (top-level sessions only; a waiting session is not running), and the line never
  lists, counts or opens a child session or a side chat. `statusMarks` in `unwind/model.ts`
  gives the numbers; the old sentence builder lives on only in `unwind/statusTestUtil.ts`,
  frozen as the reference the table test holds the marks to (nothing in the app calls it). Dev knobs: `?agents=runN` (N sessions, all running), `run2ask2` (two
  running, two waiting), `?alarmcount=N` (open alarm count), `?focus=run`. The area file
  `scripts/areas/status-marks.mjs` holds its gallery states and fit rules. When
  the calendar cannot be read (no account answers, or the cached read is over 30 minutes
  old) the Tomorrow spot says "Calendar not available"; when weather is missing the date
  line ends with "weather unavailable" in dim text. The Room chips mark the mood that is on
  now (the shared last mood, for three hours), give each a tooltip (with the home feed's
  description when it sends one), and sit in a fixed grid of three columns and two rows; past six moods the sixth cell is a "More" chip and the mood that is on takes the place of an ordinary one (never an extra chip). The volume
  slider shows its number on hover and while dragging. Hide screen is on every place now, see
  "Hide screen, on every place".
  The wind down ring (PR 10) goes between the date line and Tomorrow.
- **Centre.** The toggles (`Tabs.tsx`, under the date line): Listen is this view (its toggle controls the player
  panel); Watch switches the centre to video (see "Watch" below). There is no Dream toggle: Zen dims by itself. The player (`Player.tsx`): 224 px art, the source
  app in pink capitals (the player's name, see below), a 64 px title, the artist, and under them one row of the buttons, a 360 px position with times
  (advanced locally twice a second between polls while playing and visible, never past
  the duration), then previous, play or pause and next with the playing app's volume
  (`Volume.tsx`). `get_now_playing` sends the media session's own app id as
  `source_app_id` (a Windows AppUserModelId such as
  `SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify`, or a process name such as
  `Spotify.exe`). `music/players.ts` maps known players from that id to a display name
  ("Spotify", "Edge", "Chrome", "Firefox", "Apple Music", "Media Player" and others) and
  to the process names of their audio sessions. A packaged id is a known player only when
  its package family name is one of that player's exact family names (the store Spotify
  is `SpotifyAB.SpotifyMusic`); a process id only when its file name, lower-cased with
  `.exe` dropped and nothing else stripped, is one of its process names. An unknown player
  shows its own cleaned app name (the package name when the id ends in the bare word
  `App`; never "App", and never a name that reads as a known player's, so
  `Evil.Spotify_x!App` shows "Evil.Spotify") and never gets a known player's process: a
  process id gets only the session with exactly its own file name, a packaged one none.
  The slider shows only when `get_audio_sessions` has such a session; otherwise the row
  closes up. `Music.UI.exe` is Groove Music's own executable, so that process id names
  Groove; the ZuneMusic package names Media Player. A remembered cover on the idle view
  that fails to decode falls back to the placeholder tile. The session
  is tied to the source it was found for, so after a source change the slider hides until
  the new app's session is read and a move never reaches the previous app. Moves are
  clamped to 0 to 1 and sent with `set_audio_session_volume` at most every 100 ms, always
  ending on the last value (also on unmount); a move pending when the session goes away is
  dropped.
- **Nothing playing.** The player keeps its footprint: the last track this wall saw
  playing (`lastPlayed.ts` follows the shared now playing store; title, artist and source
  are kept in `wall2-last-played`, the art in memory only) with "Play again" when a media
  session exists, or "Open Spotify to play again" as plain text when none does, or before
  anything has played, "Nothing playing" with a calm line over the transport. Never a
  large empty tile.
- **Listen, as the owner chose it (7A, 8B, 6A, 9A, 10B).** Unwind is music on this computer
  and never controls the house: the house-wide lights row is gone, and **Unwind never
  controls any room other than the office**. Listen and Watch are
  toggles under the date line, not a pill over the centre. The cover (the real art from
  now playing; a neutral tile only when there is none) and the title sit at the top of the
  centre, and previous, play, next, the position with its times and the volume sit in one
  row right under the title, so everything ends above y 300 and the dancing lines stay
  clear. The lines take the cover's colours (`music/coverTint.ts`: three colours, left,
  centre and right, read once per cover on a 24 px canvas, held between 55 and 80 percent
  lightness so a black or white cover still shows; `useCoverTintFollow.ts` hands them to
  the horizon's `tint` through `echoOptions`, cross-fading over 2 seconds, at once with
  reduced motion; the default teal and pink when no cover is known).
- **Up next** (`unwind/spotify/UpNext.tsx`), in the left wing under the toggles: the next
  three tracks of the Spotify queue (`wall2_spotify_queue`, every 20 seconds while shown and
  on every track change) with 48 px covers, the title and the artist; hover gives the album
  and length. A click only skips: the n-th row sends n skips (never more than the queue holds), through Spotify's
  own Next when Spotify reports a player, else through the media key to the session the player showed
  when the click began, and only when Spotify is the player, else it sends nothing and says
  "Open its list to play it". Every skip of one click goes the same way. It never plays a list, so it never replaces the queue. Hidden with YouTube
  Music chosen, with Spotify not set up, and when nothing is queued; signed out it reads
  "Sign in to Spotify in Tools to see what is next" (a click opens Tools).
- **The Spotify card** (`unwind/spotify/SpotifyCard.tsx`), the upper right (stage x 1740 to
  2540, y 24 to 486). On top, the switch Spotify or YouTube Music ("Which player the wall
  follows", kept per display in `wall2-unwind-source`). Spotify: a search field (on Enter,
  or 400 ms after the last key, two characters at least; only the newest search may change the
  list, and a failed one keeps the last good results under a note with Retry), then the tabs
  Search, Playlists, Albums, Liked and Recent in a pill. Playlists and Albums are a grid of large
  cover tiles (Albums shows the saved albums; while the field holds the words of the last search,
  it shows the albums that search found, up to ten, or "No albums found. Try other words."; the saved albums list and its paging are hidden while the field holds searched words), five across, the name and the song count under each (`imageUrl`; a neutral tile
  with a music note when there is none or it fails to load, never a colour gradient). Resting on
  a tile rings it and opens its details card (the shared tip, pinned): the kind with its owner
  or artist said once, the song count when the bridge gives it, and Play, Shuffle and Songs.
  Liked and Recent are songs, as rows. A click on a tile opens its songs
  (`wall2_spotify_tracks`, 50 at a time as the list scrolls; Back or Escape returns, Play and
  Shuffle play it whole, the song now playing is marked by track id or by title and artist, a
  song that cannot be played is dimmed with the reason in its tooltip, and the total length
  shows once every song is read); a click on a song plays from it in its list. A click on a song
  in Liked, Recent or Search plays it. Lists scroll inside the card with the wheel and
  never grow it. States: not set up, signed out (both point to Tools, where Spotify signs
  in), not answering (with Retry), busy (the list stays, "Spotify is busy, try in a
  minute"), no device after a play ("Open Spotify on this PC first, then try again"), an
  empty library. YouTube Music chosen: what Windows says is playing, previous, play and
  next through Windows, and "Open YouTube Music" (`wall2_open_link`). Signed in to YouTube, this side is the library instead (see "YouTube" above).
  At the right end of the top row, where the hint "Which player the wall follows" used to
  stand on the Spotify side (the hint stays on the YouTube Music side until the library shows, and where Spotify cannot
  be browsed), sit the "Play on" chip and one round button (below).
- **The tall view and "Play on"** (`SpotifyCard.tsx`, `PlayOn.tsx`, `PlayerRow.tsx`,
  `TallViews.tsx`, `Tile.tsx`). The round button at the card's top right (or a click on the
  empty part of its top row) opens the card into the right third of the wall: 833 by 624 at
  wall 1707, 24, ending at y 648 so the Hide screen control and the office lights slot stay free. The
  page behind stays live (no scrim); the sky keeps clear of the bigger box through the same
  keep-clear claim, so the moon does not move. Opening takes 240 ms and closing 400 ms (none
  under reduced motion); the state is not stored, so the wall starts closed. It closes on the
  same button, on Escape (the "Play on" list first, then a playlist's Back, then the view; focus
  returns to the button), on a press anywhere outside it (that press is swallowed together with the
  mouse events that follow it, until its own click has gone by or the press is cancelled or ends
  (the pointer going up lets go just after the click would have come; so do the card being taken away and
  the page being hidden), however long it is held, so it does not also press what lies under it; a tile's details card counts as
  inside), and by itself 15 seconds after the pointer has left it and the keyboard focus is outside
  it too (opened by keyboard it stays while the focus is inside; opened with neither there, the 15
  seconds start at once), never while the pointer or the focus, the search field included, is on it. Inside: the tab row
  (Playlists, Albums, Liked, Recent, Up next; left and right move along it) and the search field
  in one row, with the field as the search (results in groups: songs, then at most three albums
  and three playlists; emptying it returns to the library); two full rows of covers, more
  scrolling (the arrow keys walk the tiles by the rendered column count, the edges stay, Down from a
  column a short last row lacks reaches its last tile, the focused tile scrolls into view); a playlist or album opened as its cover, kind, name, count, Play and Shuffle on the
  left and its songs on the right; Up next (what plays now and what follows, at most ten, from
  `wall2_spotify_queue`; a click skips ahead with Spotify's own next command, once per row, on the player
  Spotify reports); and the player row (cover, title, artist, previous, play or pause, next, and a time
  bar). While Spotify reports a player (this PC, a phone, a speaker) the three buttons act on it through
  `wall2_spotify_previous`, `_pause`, `_resume` and `_next` (the player Spotify says is active, no device
  named; they need only `user-modify-playback-state`, which the sign-in already asks for), whichever program
  is Windows' media session, and the state is read again after each press. Windows' media keys serve only
  when Spotify reports no player and the Windows session is Spotify on this PC; otherwise the buttons are
  marked unavailable with the reason. The time bar can be dragged, or moved five seconds with the arrow
  keys (a held key sends at most one seek per 300 ms and the final position on release), and seeks through
  `wall2_spotify_seek`; the local clock reads the state again when the song's length is reached.
  The heart at the right end of the row is Save to Liked (see "Saving songs" under Spotify above). Every list shows loading words (never blank) on its first read, and keeps what is on screen while it reads again, then its empty or error words. A playlist the owner does not make or co-edit cannot have its songs listed (Spotify's rule), so
  opening one says "Spotify shows the songs only for playlists you made. To see these, copy it into a playlist
  of your own in Spotify. Play and Shuffle still work." with no Retry (it could never help); in the tall view a
  dim second line adds "While it plays, Up next shows what is coming." where "Up next" is a button that opens
  that tab. A song in a search answer shows its length at the row's right edge (`durationMs`, sent only for search songs). On the YouTube Music side
  the tall view holds today's content in the larger box.
  "Play on" is a chip showing where the music plays (the owner's pick, else the active Spotify
  player, else "This PC"; "This PC" also while the wall starts Spotify), and a click opens the
  list of the owner's Spotify players from `wall2_spotify_devices` (name and kind, a tick on the one
  in use, "This PC" first with "Spotify is closed. The wall starts it." when no computer is awake, and
  the note that a phone or speaker shows only while its Spotify is awake). Choosing one while music
  plays moves it with `wall2_spotify_transfer`; with nothing playing it only makes that player the
  target of the next Play, which then sends its `deviceId` (the play command honours a chosen phone
  or speaker as well as a computer). A chosen player that is no longer listed (asleep) or does not allow
  control is never swapped for another: Rust answers `device gone` or `restricted` and plays nothing, the
  card says "That player is not awake. Choose where to play." (or that it does not allow control) and
  clears the pick; the list is read again when the chooser opens and before a Play that names a player
  (a computer in the list that is gone is refused like any other player; only the pick "This PC", which has no player id, is started by Play); after a failed read the old rows stay
  marked "Could not refresh, these may be out of date." and not as live. Music on a player that does not
  allow control shows that player's name with a lock on the chip, and the words in its tip. Device names
  are shown as text only. While Spotify
  starts the card shows a calm status line (the Spotify mark, "Starting Spotify on this PC", what plays
  once ready, a thin line that fills once).
- **The office lights slot.** Where 7A drew the quiet row at the foot (right edge at wall x 2364,
  176 px from the stage's right edge, top 662, 34 px tall) Unwind keeps one box,
  `data-slot="office-lights"`. It is empty (420 px wide, no content, border or pointer)
  until the home app lists office moods; then it is the Office moods row, up to 1124 px
  wide (see "Office moods" under Studio lights). The fit check fails when anything else
  that draws enters it. The Room card (`RoomCard.tsx`) is no longer on Unwind;
  the file stays because Zen reads its mood mark.
- **Right wing on Watch.** The Watch list card (see "Watch" below).

Watt (`wall/src/buddy/`) is the electric sheep on the horizon band of every place that has
one: Work, Home, Meet (hidden during a call, once the in-call pull request detects one) and
Unwind. Not on Zen (Dream draws its own sleeping Watt). `App.tsx` mounts it once, over the
horizon canvas and the veil and under the panels; its styles are `buddy/watt.css`.

- Walk table (`WALKS` in `buddy/model.ts`, left edge range and sprite pixel size): Work and
  Meet 880 to 1090 at 4 px, Home 1506 to 1726 at 5 px, Unwind 430 to 470 at 6 px (the body
  between about x 430 and 580, the concept's spot in `f_unwind`, below the wind down block and
  left of the transport row). That is where he stands until he is set down somewhere else.
  The feet stand on the camera's `hy` (582 on Work, Home and Meet, 505 on Unwind).
- Ground (`buddy/ground.ts`): where he may be set down, as spans of his left edge, measured
  with every control and line of text of the place. Work and Meet 140 to 2420, Home 140 to
  2400 (the whole band between the top row and the ribbon); Unwind on Listen 140 to 494 (left
  of the transport row) and 1416 to 1870 (between the row and the Room card); Unwind on Watch
  140 to 1870, the whole floor between the wings (`WATCH_OPEN_GROUND`), so he walks under a
  video that sits behind the mountains (Whole sky, The sun), and 140 to 1020 while the video is
  Feathered, on the drive-in screen or the Hologram, so he never walks over a picture
  (`videoInFront` in the Watch store; the empty drive-in screen counts, nothing else does). While the leave banner shows in the band above the
  ribbon (Home and Meet, x 624 to 1914), his ground there goes round it: Home 140 to 516 and 1932
  to 2400, Meet 140 to 536 and 1930 to 2420; he fades over to the nearest free spot and his stored
  spot is kept for when it goes. His spot on each place is kept in his stored record
  (`spots`), and he wanders around it: up to 105 px either side on Work and Meet, 110 on Home,
  60 on Unwind, centred on the spot and kept in its span. `model.test.ts` builds the rail, zone
  and ribbon rectangles from `screens/frameLayout.ts` (plus Unwind's transport row,
  `UNWIND_ROW`, and the Watch tab's video) and checks that no span (every pose, prop, notes,
  z's, the mark, the clover and every line's bubble) reaches one at 2560 by 720. On Unwind's
  narrow left stretch a long line can fit on neither side of him at some spots; there it waits
  unseen rather than cover him. When Unwind's tab changes and his spot is not on the new
  ground, he fades over to it (his stored spot is kept for the other tab).
- Pace: it stands 20 to 40 seconds at each stop, then walks slowly (14 px a second) to the
  next; it starts standing in the middle of the range.
- The idle life on his stands (not under reduced motion): a blink (one 120 ms frame with his
  eyes shut every 3 to 7 seconds), grazing at one stop (the head lowered, nibbling, for six
  seconds), and settling in on the longest stop (40 s: he sits after six seconds and stands up
  three seconds before he walks on). So, blink aside, one idle behaviour every two to two and a
  half minutes: one graze and one settle in each loop of his wander (about 4.5 minutes on
  Unwind, 5 on Work, Meet and Home). `model.test.ts` holds that cadence.
- The frame loop draws only while something moves on every frame (a walk, a carry, a fall, a
  reaction, a fade, music notes, sleeping z's, the dusk firefly, the beat). While he stands it
  sleeps on one timer until the next planned change (`restFor` in `petFrame.ts`, `carryRestFor`
  in `carry.ts`: the end of a stand, a blink, a graze nibble, sitting down or standing up, the
  pointer notice ending), paints that change once and sleeps again, so a standing Watt requests
  no animation frames at all. A pointer near him wakes him for one step. A hidden page schedules
  nothing; its return picks up.
- It is up only while the horizon's camera is settled on its place. `horizon/signal.ts` is a
  small read-only signal the horizon publishes (the camera it is on or heading to, and whether
  it is moving); Watt hides whenever the camera moves or points somewhere other than the camera
  Watt expects for its place and hour. So a place change, a quick reversal, the 5:00 AM
  cinematic turn to Rainier and the 11:30 AM swing back all fade it out where it stands, and it
  fades in at the new spot once the camera has settled. It never walks across the screen.
- It sleeps in the middle of its range with drifting z's between 9:30 PM and 6:30 AM local
  time (fading out and back in at both changes), and shows little notes beside its head while
  music plays (awake only). Night and Home's camera are worked out once a minute. The frame
  loop reuses its records, pauses while hidden, and does not run on Zen or in a call. Under
  reduced motion (and in a dev review still) it is a still pose in the middle of the range
  with nothing drifting, and it jumps on a place change. The idle and sleep pixel maps in
  `sprites.ts` are the concept's own; the other poses and the props are drawn to match.

Watt is also a small pet ("he"), calm and silent (no sound at all):

- **Speech bubbles** (`buddy/chatter.ts`, `buddy/lines.ts`): one short bundled line at a time,
  no model calls and no network. At most one every six minutes by default (three when set to
  Chatty, none when Off), never in a call or a meeting in progress, never in the first minute of
  a focus session, never while the display is idle, never asleep, never the same line twice in a
  row. A fresh event (focus done, an agent finished or waiting, a call soon or just ended, music
  stopping, a clover) wins; otherwise what is true now (agents, music, weather, time of day) wins
  over plain sheep thoughts. A showing bubble goes the moment any quiet time starts. His lines
  observe himself, the sky and the wall; none gives advice, nags or asks anything of the owner. The
  bubble is his own lavender with his dark face colour for the text; its box is sized from
  measured Oxanium widths (`petFrame.ts`), placed beside him within the band, and
  `model.test.ts` checks every line.
- **Reactions** (`buddy/petFrame.ts`): a hop when a focus session completes or an agent
  finishes; he looks up toward the agent cards and shows an amber mark while something waits
  (click it: it opens the waiting session through `wall2_open_session` when the helper gives a
  link; elsewhere it goes to Work, and on Work with no link it only tells, as the agent cards
  above already show what waits; its tooltip names what waits); he looks at the clock five
  minutes before a meeting; he bobs (a soft squash) on the beat at most once every 1.2 seconds.
- **Motion** (`petFrame.ts` `shape`, `lieDown`, `noticeClick`; `carry.ts`): every move has its
  in-between frames at pixel-art counts (poses step at about 10 a second, positions move
  smoothly), with squash and stretch that keeps his volume (`sx` wider when `squash` is
  flatter). The hop: a crouch, a stretch, about 5 sprite pixels up with the legs tucked, a
  squash with dust, a settle. The spin: a crouch, then a true turn (side, front, the other side,
  back, side) a little off the ground. The happy hop: two stiff-legged bounces, the second with a
  turn, hearts as he lands. Every lift is capped by the room under the walk's ceiling. The nap:
  he turns round, sits, lies down and breathes slowly with z's; he gets up with a yawn and a
  stretch.
- **The pointer on him** (`Watt.tsx`, `buddy/carry.ts`). Hovering opens nothing: the cursor is a
  grab hand and the wall's tooltip reads "Click to pet. Drag to carry. Right-click for his menu."
  (never the browser's own; a press takes it down).
  - **Click pets.** A press and release with under 6 px of movement and under half a second is a
    pet: hearts and a wiggle, and a spoken reply only outside every quiet time, at least 20
    seconds after any bubble and at most once a minute (a second click within three seconds adds
    nothing). It never opens the menu. Petting him while he naps gets him up instead of a wiggle.
    Keyboard: he is one tab stop; Enter or Space pets.
  - **Right-click opens his menu** (`buddy/Menu.tsx`; `contextmenu` on him, and only on him; the
    browser's own menu is prevented by a listener on his element, which runs before the page's
    other handlers, and WebView2 shows no menu when the event is prevented). The ContextMenu key,
    Shift+F10 or the letter M opens it too and moves focus to its first item; Up, Down, Home and
    End move between items. It is his own speech bubble above him (lavender, square corners, a 2
    px dark ring, its tail pointing down at him; `placeMenu` keeps it in the main area and never
    over him; it may sit over the cards above him while it is open, as a pop-up does): his name,
    his mood in one word, days together, a line about today, then Tricks (Hop, Spin, Nap), Where
    (Come here, Stay here) and Together (Read with me), each with a small pixel icon, and a quiet
    footer for how chatty he is (Off, Some, Chatty) and what he wears (those unlocked and the
    next one, "Star in 2 days"). Every item is 38 px tall (the footer's 34 px) with the wall's
    tooltip. Choosing something he does closes it (focus returns to him when it was in the
    menu), and he answers after the move, never under the menu; the footer's choices keep it
    open. It also closes on Escape, a click or right-click outside it, a right-click on him
    again, a place change, keyboard focus moving on past it and when he goes away. While it is
    open he stands still and looks up at it. His click area is his body and head, not the
    sprite's empty corners.
  - **Pick him up and set him down.** Press on him and move 6 px or more (mouse, pen or touch;
    pointer capture, so nothing under him sees the pointer) and he is lifted by the wool on his
    back: one surprised frame (ears up), a stretch as the wool takes his weight, the tuft he is
    held by drawn above his back, then a dangle that swings like a pendulum (a damped spring
    driven by the pointer's speed, so it carries past upright when the pointer stops). He turns
    to face the way he is carried once the pointer has moved steadily for 0.15 seconds, his legs
    pedal faster the faster he goes, and a shadow on the ground shows where he will land. He is
    drawn above the cards and kept on the screen. Letting go drops him straight down under
    gravity onto the ground line at the nearest free spot of the place's ground (drifting
    sideways over a quarter second only when the spot below is not free), stretched as he
    falls; he lands with a deep squash and dust, a rebound, and a shake of his wool, stands a
    moment, sits, and after a few seconds wanders around his new spot. The spot is kept per
    place (`spots` in his stored record; Unwind keeps one per tab, `unwind` for Listen and
    `unwindWatch` for Watch) until he is set down elsewhere or called to the middle. Under reduced motion he is simply there. A carry is never a pet. Pointer cancel, a
    lost capture, the window losing focus, the page hiding, a call starting or the display going
    idle put him down from where he is (no fall when the page is hidden, and no landing line); a
    place change sets him down at once on the new place's ground at his x. Letting go within 24
    px of a clover feeds it to him. Shaking him (three fast direction changes inside a second)
    gives swirly eyes for three seconds after landing. While carried the amber mark and the
    clover are hidden. He says at most one "held" line (a "fast" one when he is carried quickly,
    none once shaken), one "landed" line only once he is down and his wool is shaken out, and a
    "dizzy" line at most once a minute, all obeying every quiet time and the chattiness setting;
    carry lines come at most every 20 seconds across carries. His held line shows only over open
    ground: carried over a control, a line of text or a card of the wall it is hidden, so it never
    covers information (his body stays above everything, to show where he will land).
  - **He notices the pointer.** Within about 260 px, and not busy (reading in focus, walking, a
    clover on the ground, asleep, a reaction running, his menu open), he turns to face a pointer
    that moved in the last 6 seconds, with his ears up (the "alert" pose); after 6 still seconds
    he loses interest. Not under reduced motion.
  - **While the wall records** (`isQuietForRecording()` in `signals/store.ts`) he sits quietly where
    he is: no wander and no idle life, no line of his own, no click noticing, no hop or look he
    starts himself, no notes or beat; the owner can still pet him, open his menu and carry him.
  - **At the drive-in** (`buddy/audience.ts`): while a show is on (the video playing or paused in the drive-in look, with its stage in sight on Unwind's Watch tab: a video playing out of sight is parked and is not a show), he walks to a seat just left of the screen rectangle the selector gives (`driveInAudience`): his seated sprite (108 px, props put away) keeps at least 30 px from the screen's left edge and at least 22 px from the nearest control at his height on either side, and the seat is the rightmost point that does (the screen at x 1244 and nothing of the left block at his height give a left edge of 1106). The controls are measured from the layout boxes (a faded control still takes its place) once for the screen and layout, and again only when the window resizes or something appears in or goes from the page; the answer, a seat or none, is kept. The seat has its own ground (`seatGround`); `WATCH_GROUND`, which bounds his wander, stays at x 1020. With no seat within 300 px of the screen he does not walk: he sits down where he stands, turned to it. Reduced motion: simply there. He sits with one sign of life every 20 to 40 seconds (a blink, an ear, a head dip) and looks round once on a pause; no bubble, no click notice, no headphones; the show keeps him up past bedtime, and his frame loop rests on one timer. He may stand up to 24 px into the tower's left foot and stay (the chosen picture has him 19 px in). Nothing depends on the controls under the left block: there are none.
  - While the drive-in's marquee waits (loading, a refused autoplay's click, a Twitch start hint) there is no show: he does not walk to the seat; a show he is already at keeps him seated through a wait inside it (the next item of a playlist), and a video that ended sends him home. When a show ends he walks back to his Watch spot. Order, first match wins (`showRole`, one table in `audience.test.ts`): no show, a video that ended or has not started (off); a call, reading with him (both send him back); the wall recording (he sits where he is, no walk); his menu open (he stays put while it is open); a nap he was sent to (he finishes it lying where he is, then goes to the show if it is still on); the owner's hand in this show (set down, picked up, Come here, Stay: he watches from where he was put); then watching. The leave banner acts through his ground, and on Unwind it takes none; bedtime does not apply while a show is on. The owner's hand is tied to one show (`ShowTrack`): it survives a call, reading and recording inside that show and is cleared when the selector leaves it (the video stops or ends, the owner leaves the tab or Unwind), so the next show starts free.
  - The fit check holds his seat 30 px clear of the screen, 22 px clear of every control at his height (every `.w-ctl`, the list, the Now block, the banner), within 40 px of the seat the rule gives (a left edge of 1106 with the screen at 1244 and nothing of the block at his height), on the ground line, and no more than 24 px into the tower's painted parts at his height; its self-test breaks (`watt-seat`, `watt-spot`, `watt-seat1106`, `watt-tower`, `watt-ground`) each fail for their own reason. The gallery's `drag:` step sets him down during a show.
  - **He notices clicks.** One passive `pointerdown` listener on the window (capture, so it sees
    clicks a control stops; it never prevents or stops anything, and does a few comparisons and
    starts a reaction; no polling, no timer while idle). A click anywhere on the wall that is not
    on him or anything of his turns him toward it: within 320 px of his head, ears up, a squash
    then a flick of his wool and a 1.6 second look (up at it when it was above him); to 1000 px,
    ears up and a 1.1 second look; farther, one ear frame and a 0.7 second glance. A burst of
    clicks is one reaction (nothing for 1.5 seconds after one). He never moves for it. One near
    reaction in three may get a line ("Ooh. A click."), at most once every three minutes and only
    through the usual quiet and chattiness rules, never over another bubble. Never while he is
    carried, falling or walking back, in a trick or a nap, reading, with his menu open, asleep,
    away, in a call the wall knows of, while the wall records or while the page is hidden
    (`noticeBlocked` in `Watt.tsx` holds the list). Under reduced motion he only turns.
  - **His menu always works.** Tricks, Where and Read with me are refused only when the wall knows of a
    call (the signals call state) with "Not during a call.", or is on air or recording with "Not while
    on air."; the amber line shows only then. A calendar entry never refuses a click. A calendar entry
    with an online join link in progress, a known call and recording only stop what he starts himself:
    no speech, no wander, no hop or look of his own, no firefly. A plain calendar block changes nothing
    about him; the first meeting of the feed with a join link that has not ended is the one that counts,
    even when a plain block overlaps it.
  - **Happy hop and a milestone.** Three clicks within 4 seconds (the second and third add nothing
    to the pet count) give one happy hop, at most once every 20 seconds. The tenth pet of a day
    gives a one-off sparkle and a "milestone" line.
- **Tricks and commands in his menu.** "Hop" and "Spin" are small reactions; "Nap" lies him down
  asleep for a minute or until he is petted, with its own line; "Come here" sends him back to the
  middle of the place and forgets his spot there (he trots at three times his pace when it is on
  the same stretch of ground and near, and fades over when it is not, as across Unwind's
  transport row); "Stay here" is a switch that keeps him sitting where he was last set down (or
  where he stands) until it is switched off, the place changes or the day ends. Stay is kept in
  the stored record (`stay`: place, x, local date) and checked whole on read (a known place, an x
  on the stage, today's date; anything else is dropped). The tricks are refused quietly, not
  hidden: in a call or a meeting, in the first minute of focus, while he sleeps at night and while
  he is away, the items are marked off, the menu says why in a line, and their tooltip and
  accessible description say why too. "Read with me, 25 min" starts the existing focus timer
  through the focus store at its default length (no new timer logic) and is off while a session
  runs. Tricks add a line from the "tricks", "nap" or "stay" group once he has done them, on the
  same quiet and chattiness rules, at most every 20 seconds.
- **A firefly at dusk.** Between sunset (`ribbon/sun.ts`) and his bedtime (9:30 PM) one small
  firefly drifts in a slow loop near him and blinks softly (never brighter than his wool); he
  turns to watch it. Not under reduced motion, never in a call.
- **A little life**: he reads a tiny book during focus, wears headphones on Unwind while music
  plays, sunglasses at a clear midday, a scarf when it is cold, a nightcap
  asleep; he looks up at the moon in the evening, yawns and stretches when he wakes at 6:30,
  and naps where he stands while the display is idle. His mood (content, happy, sleepy,
  curious) only changes which lines and idle poses he picks; it never goes below content. Twice
  a day a clover grows on his walk; he eats it when he reaches it, or click it to give it to
  him. Cosmetics (bow, star, cape) unlock with days together.
- **What he wears and where** (`buddy/sprites.ts`, drawn by `PropSvg` over the sheep, so every
  piece flips with him). The headphones are one big cup on his ear with the band over the top of
  his head, placed from his ear pixel (`EAR`); they are worn on every pose seen from the side, and
  not on the spin and the front view (`NO_HEADPHONES`), where a cup on one ear cannot be drawn.
  The star is a five-point patch on his wool, drawn on every pose and never dropped (it does not
  rise above him, so the rise limit `PROP_RISE_MAX` never applies to it, and it is on him while his
  menu is open and he looks up). Its place is a table, `STAR_AT`, one entry per pose: (5, 3) when
  he stands, one row higher on the shorter bodies (sleeping, lying, landing, hopping), and left of
  the face on the front and back views, which show no flank. A unit test checks, for every pose,
  that all 14 of its pixels are on wool and not under the headphones, scarf, sunglasses, nightcap
  or book. The little plus that glitters after a happy click (`SPARKLE`) is a separate sprite.
  With the headphones on, the cup and the band are drawn over the bow and the bow sits further
  back on his head (`BOW_WITH_HEADPHONES`: three pixels back, five back and one down on the raised
  head), so all of it shows; alone it is where it always was. The review states and rules for all of
  this are one area file, `scripts/areas/watt-wear.mjs` (the `Watt wears` gallery states, the
  `watt wear` fit-check rules and their `watt-star`, `watt-star-menu`, `watt-cup` and `watt-bow` breaks).
- **Stored locally** (`localStorage` key `wall2.watt`, `buddy/pet.ts`): how chatty he is, the
  cosmetic, days together, today's counts, his Stay and his spot on each place (each spot is
  kept only when it is a known place and an x on the stage). His click area, mark and clover sit above the
  shell (`z-index: 1`) and take the pointer only while he is up; carried, he is at `z-index: 40`.
- What he knows comes from existing hooks (`useAgentStatusLine`, `useAgentsWaiting`, the
  agents store, `useWeather`, `useNextMeeting`, the focus store, the audio store and beat
  detector, now playing, `useIdle`); a missing or stale source means he does not mention it.
  `useWeather` and `useNextMeeting` are shared stores (as the agents poll is): one request per
  interval however many components use them.

### Watt in rain and wind

Watt carries no umbrella. While the forecast shows rain (the same fresh reading the scene uses) his wool is
one step darker than dry with a few darker strands (`pixelColorWet`, `STRANDS` in `sprites.ts`), on every
pose and also asleep and under reduced motion. The rest is in `wetWatt.ts`, pure functions of the loop clock:

- **A drip.** One drip at a time, a new one every 1.7 s from six places in turn (the fourth under the chin):
  it hangs half a second, falls a small pixel every 70 ms to the ground row, then two small pixels spread
  either side for 140 ms. Only the standing poses drip, never while he naps, in a call or a meeting.
- **A shake.** About once a minute (45 to 75 s from a fixed hash) while he stands in the idle pose with
  nothing else going on: four frames of 80 ms (the upper and lower wool one pixel apart, legs still), seven
  droplets fly for 640 ms, then five seconds of fluffy wool (the dry colours, no strands), then damp again.
  A shake that falls due while he is busy waits for the next calm moment. Props on his head move with it.
- **Wind.** When it is very windy his top two wool rows lean one pixel downwind (the wind blows to the
  screen's right), and while he faces left a loose wool strand trails at his tail. His walk is unchanged.
- **His loop.** In rain it wakes only for the drip steps, the shake frames, the end of the fluffy spell and
  the next shake due; dry, it sleeps as before. Under reduced motion only the damp colours show.
- **The switch.** Tools, "Weather in the scene", turns the scene and Watt's damp look off together (his
  remarks still talk about rain, and "Rain. Rings all over the lake." and "Damp wool. Still cozy." replace
  the two remarks that read as if he were indoors).

### Watch (Unwind's second tab)

`wall/src/unwind/watch/`. Which view Unwind shows (Listen or Watch) is one value, `tab`, in
the Watch store (`store.ts`); the tabs set it and nothing in Watch depends on where that
switch sits. Leaving Watch (or Unwind) does not stop a video: it plays on out of sight and is
there, still playing, when the owner comes back (see "The stage layer" below).

- **The list** (`WatchCard.tsx`, right wing above Room): saved items and one field, "Paste a
  YouTube or Twitch link". `links.ts` parses strictly: `youtu.be/<id>`,
  `youtube.com/watch?v=<id>`, `youtube.com/shorts/<id>`, `youtube.com/live/<id>`,
  `youtube.com/playlist?list=<id>`, `youtube.com/channel/UC...` and `youtube.com/@handle` (a channel row, see "Channel rows" under
  YouTube), `music.youtube.com/watch?v=<id>` and
  `music.youtube.com/playlist?list=<id>` (that host exactly, nothing else under it) and
  `twitch.tv/<login>`, with or without the scheme, `www.` or `m.` (YouTube and Twitch only).
  **A link that names a video is saved as that video**, even when it also carries a `list=`
  (what the address bar shows for a video opened from a playlist, a Mix or an album); a
  `watch` link with only a valid list, or a `playlist` link, is saved as the playlist. The list
  a video link also names is never taken silently: after the video is saved, one status line
  under the field reads "Saved the video. The link also names a playlist." with a "Save the
  playlist too" button (the same save path, so "already in the list" and "list is full" read as
  for any link; the focus then returns to the field). No offer is made for a Mix or radio list
  (`list=RD...`) or `WL` and `LL`: those lists are made per viewer or need a sign-in, so a saved
  entry would often play nothing, and the video alone is saved. A video that is already in the list
  keeps its "already in the list" answer, and the offer still follows it, worded "That video is
  already saved. The link also names a playlist.", when that playlist is not saved yet. The line
  goes on the next paste, when the field is typed in, or after 20 seconds; it is state of the card
  and is never saved. An entry saved earlier as a playlist
  from such a link kept no video id (the store writes only kind, id and label), so it is left
  as it is: remove it and paste the link again. Video ids are exactly 11 of `[A-Za-z0-9_-]`, playlist ids
  13 to 64, Twitch logins 3 to 25 of `[a-z0-9_]` (lower-cased; site pages such as
  `directory` are refused). Anything else, a user name, a port, another scheme or a look-alike
  host, gets one plain line. Saved items (kind, id, label, at most 200) are in local storage
  (`wall2-watch-list`), checked whole on every read (`saved.ts`). Each item may also carry `addedAt`, `lastPlayedAt`, `plays`, `seconds`, `views` and up to 8 `tags`, each checked on its own (a bad one is dropped, the record stays); a play from a row or pin counts a play, and a save from search keeps the video's length and views. Rolling back: a build older than this reads only kind, id and label, refuses stored text over 32000 characters (it then reads an empty list), and cuts a list to 24 on its next save. So every save of a list longer than 24 also refreshes `wall2-watch-list-backup`, the list in that old shape, written after the list itself and in its own try so a full disk costs the copy and never the list. It holds only as many of the first entries as stay within 32000 characters (all 200 when the labels are short), in the same order, and no stats or tags. It holds the last long list saved and the app never removes it: it is refreshed only by a save of a list longer than 24 whose stored text read back whole, and every other save (a short list, or stored text that was broken or empty) leaves it as it is, so it can still hold the only good copy of a long list. Nothing reads it back automatically; after a rollback it is copied into `wall2-watch-list` by hand. Separately, before a save replaces stored text that did not read back whole (broken JSON, text over 256000 characters, a non-list, entries dropped as invalid or past 200), the original text is kept in `wall2-watch-list-raw`, or `-raw-2` to `-raw-4` for further distinct originals; a slot is never overwritten, an original already held is not copied again, and if no slot is free or a copy cannot be written, the save is skipped and storage is left as found. A saved video that has a name is not asked for its length and views at load (that would spend YouTube quota on up to 200 videos); they fill when it is saved from a search or when its name is asked for anyway. A new item opens its name
  field; each row plays on click and has rename and remove buttons (32 px, with tooltips).
  Empty, the card explains itself. It shows five whole rows; past five the list scrolls a row
  at a time inside the card, with a visible scrollbar and a fade along the bottom while more
  rows are below.
- **The player** (`PlayerFrame.tsx`, `urls.ts`): one `<iframe>` whose address `embedUrl`
  builds only from a kind and id that pass the checks again: YouTube on
  `https://www.youtube-nocookie.com/embed/<id>` (playlists `/embed/videoseries?list=<id>`)
  with `autoplay=1&controls=0&disablekb=1&fs=0&iv_load_policy=3&playsinline=1&rel=0&enablejsapi=1&origin=<page origin>`
  (the player's own controls, keyboard, fullscreen button and annotations off; `modestbranding`
  is deprecated and not used), Twitch on
  `https://player.twitch.tv/?channel=<login>&parent=<page host>`; `allow="autoplay;
  encrypted-media; picture-in-picture"`, `referrerpolicy="strict-origin-when-cross-origin"`,
  `sandbox="allow-scripts allow-same-origin"`. No third-party script loads.
  The frame takes no pointer (`pointer-events: none` on the frame itself, nothing drawn over
  it), so the players' hover overlays never show. If a play request has not started within 6
  seconds (autoplay refused), the control row says "Click the video to start" and the pointer
  is let through until it plays (over the whole sky, the frame's and Unwind's own boxes let
  the pointer through meanwhile, so a click lands on the picture wherever the wall draws
  nothing). Twitch never says it started: its status stays "Live on the wall", and after the
  same wait one quiet line, "Not started? Click the video", lets the pointer through for one
  click (noticed as the window losing focus to the frame) or 10 seconds; a small "Not
  started?" button asks for it again.
  The end of a playlist item sends nothing (the playlist moves on by itself); the end of a
  single video, a stream or the last item shows "Ended". A state the player reports is never
  sent back to it as a command.
  The wall's own controls drive YouTube through the frame messages, and post nothing before
  the frame's `load` event: the "listening" handshake (once a second until the player answers,
  ten tries at most, never while the page is hidden, cleared on unmount), then `command` messages
  (`playVideo`, `pauseVideo`, `mute`, `unMute`, `setVolume`, `previousVideo`, `nextVideo`,
  `seekTo`) sent only to the exact embed origin. The volume inside the player is set to the stored
  Watch level (`wall2-watch-volume`, default 100) and unmuted when playback starts and on Sound on; the slider under the
  clock moves it from there.
  Every message from a frame is outside input and passes `readPlayerMessage`: the exact
  YouTube embed origin AND this frame's own window, a JSON string under 20,000 characters,
  one of `onReady`, `initialDelivery`, `infoDelivery` or `onStateChange`, and only the play
  state, position, length and playlist size and index read, each number finite and clamped.
  The position is taken at most once a second and not while the page is hidden; nothing polls.
  Twitch's frame has no message interface, so it has only Stop (which removes the frame) and
  Open on Twitch. An auto-mix playlist (an id starting `RD`) passes the id check but may not
  play in the embed; Open in YouTube is the way out. Video quality cannot be set from the wall:
  an embedded player picks it from its size.
- **The left block** (`.w-now` in `Watch.tsx`): starts at wall y 30, the line Listen's player
  starts at, so nothing jumps between the two tabs; wall x 624 to 1084. Kind line (y 30), the
  title (up to two lines), for a single video or live stream the channel (one line), "Playing on the wall", the control row, the time bar. The title and
  channel are the player's own (`videoData` in the YouTube embed's `infoDelivery` and
  `initialDelivery` messages, read through the same gate `readPlayerMessage`; no request of
  its own): taken only from the exact embed origin, only when its `video_id` is the id playing,
  cleaned (control, direction and zero-width characters dropped, 200 and 100 characters at
  most) and shown as plain text. Until they arrive the block shows the saved label. A video or
  live item that still has its default label ("YouTube video", "YouTube live stream") takes the
  title as its label once, unless its name field is open; a label the owner typed is never
  changed. A playlist keeps its label and shows no channel; Twitch is unchanged. At rest the
  channel line fades with the kind and status lines.
  The channel line is a link (a button with the name, underlined, and a chevron, in the same 32 px
  FitTitle box) when the playing video's id is known (a video, a live stream, or a video of an own
  playlist) and YouTube is signed in or this session already knows its channel (`channelOf.ts`: pairs
  from Watch search answers and channel uploads played from the list, never stored). A tap opens
  the channel's page in the Watch card (see "Channel page"): a known pair costs no YouTube call, else one
  `wall2_youtube_videos` read (1 unit, cached for the session and 24 hours in Rust, counted against the
  hourly details cap); playing never calls. A failed lookup shows "Could not find the channel"; an answer that lands after the
  video changed is dropped, and a change of video takes the line down. The status is read again when
  the Tools drawer closes. Signed out with no known pair it is plain text. It has no tip. There is no
  Look switch under it and no row of its own for the gear: the looks are chosen in the gear's
  sheet (five picture tiles, or one choice per kind) and in the Tools drawer's Video look.
- **The control row** (`Watch.tsx`, in the left block under the title, the left wing's small
  round `.rd` controls, 40 px): Previous and Next (on only for a playlist the player reports),
  Play or Pause, Mute, Stop, Open in YouTube (or Open on Twitch; a round icon button with the site's logo and no word), and the gear, the row's last
  button (40 px, flush with the end of the time bar): "How video is shown", which opens the sheet
  on its Looks side. The gear fades and returns with the row. With nothing on, the row is the
  Play button for the first saved item and the gear. Under the row the elapsed time, a thin
  bar (a click or the arrow keys seek) and the length, or "Live" for a stream. Closing the sheet
  with Escape or its cross puts the focus back on the gear.
- **For the buddy**: `driveInAudience(state)` in `store.ts` (usable as a store selector) is
  null, or, while something is on in the drive-in look, the screen's rectangle in wall pixels
  (`DRIVE_IN_SCREEN` in `looks.ts`), so the sheep can sit in front of it and watch. The fit
  check compares it with the drawn screen.
- **Open in YouTube** (or Open on Twitch): always in the control row, a round icon button (`openInBrowser.ts` holds the call, shared with the library's playlist header). It calls
  `wall2_watch_open` (`src-tauri/src/wall2_watch.rs`, `wall2` window only) with the kind and
  id; Rust checks them again with the same rules and builds
  `https://www.youtube.com/watch?v=<id>`, `https://www.youtube.com/playlist?list=<id>`,
  `https://www.youtube.com/channel/<id>` (the channel link; `UC` and 22 more) or
  `https://www.twitch.tv/<login>` itself. The page never passes an address.
- **Looks** (`looks.ts`, `Watch.tsx`): `feather` (the video in the sky left of the list, its
  edges masked soft, the picture fully visible, in front of the mountains (the owner's choice),
  its lower edge fading out before the horizon line so the ridgelines there show), `sky` (the whole 16:9 picture, never cropped,
  889 by 500 at wall 1106, 16: its top 16 px under the top of the strip, its foot under the
  horizon line BEHIND the ranges and the land, so only the land hides its lower edge, between the
  left block and the cards; its top, left and right edges fade softly into the sky over 120 px
  (`SKY_SOFT_EDGE` in `looks.ts`, carried by the stage as the custom property `--w-sky-soft`; one
  still CSS mask on `.w-sky .w-screen` with smoothstep stops, no filter or blur; the foot is not
  faded, the land hides it; no setting yet). The fade is taken from the picture's own edge and the
  picture keeps its box, size and place, so something very close to an edge fades with it: nothing is
  cut off, a point d px from an edge shows at smoothstep(d / 120), half strength at 60 px, and the
  middle 649 by 380 of the picture is untouched; the embedded player cannot report its video's
  shape, so the frame is fitted as 16:9; it lies under every control and takes no pointer;
  nothing of the wall's is drawn on it: the left block stands beside it on the sky with no plate,
  and the cards turn nearly opaque), `sun` (a 461 px disc at the approved page's place,
  centred at wall x 1331 with its foot 29 px over the horizon, the ranges in front of its lower part,
  a clean circle with no bands across the video (the owner's later words replace the approved
  page's bands), a warm halo and a streak on the floor; it
  shows the middle 56 percent of a 16:9 picture's width) and `drivein` (the Screen tower: the
  video's box is exactly 16:9, 672 by 378 at wall 1244, 54 (`DRIVE_IN_SCREEN`), with no border of its own;
  the frame is one SVG over the whole scene, `DriveInFrame.tsx` with its drawing in `towerFrame.ts`, the first
  child of the stage under the floor light and the screen, taking no pointer: a steel surround with a
  coping and one neon edge line, a Warren truss, two lattice towers and raking stays on footings on the horizon,
  a marquee board, a ground shadow and the legs mirrored in the floor. Every fill round the picture is a
  ring with the box cut out (even-odd) and the neon's glow is clipped to the same ring, so nothing of
  it can cover the picture; a test checks that from the component's own geometry and the fit check
  checks it in the browser. The marquee reads WATT'S DRIVE-IN, NOW SHOWING while playing and
  INTERMISSION while paused (a cross-fade of about a second, at once under reduced motion); with nothing
  on, the empty screen is dark and the marquee reads the name only; the stage light's colours are washed
  on the floor under it, re-centred under the new box and still starting on the horizon) and `holo` (the
  Hologram: the whole 16:9 picture, 736 by 414 at wall 1210, 42, on a pane tilted in 3D
  (`perspective(2400px) rotateY(-7deg) rotateX(1.2deg)`) with `mix-blend-mode: screen` over a dark glass
  plate in the same box and tilt (`HologramPlate`, before the stage), two cyan hairlines and four corner
  ticks outside the picture, and a small emitter on the floor with its beam fan and floor glow
  (`HologramEmitter`, after the stage). It stands in front of the land, claims no front layer, and the
  moon keeps clear of its box; the pointer never reaches the player, but a refused autoplay's click lands
  on the tilted frame's real area. The blend needs the stage and the sky in one layer group: where the
  layering cannot blend (no `mix-blend-mode`, or the main area isolated by a look behind the land) the
  blend is dropped and the plate and the tilt stay). Sky layers: each look claims the horizon's sky
  (`useWatchSky`, `horizon/sky.ts`) with its picture's box (`LOOK_BOXES`, so the moon keeps 40 px
  clear of it: another of its places, or none); the sun and the drive-in own that sky (no moon at
  all); the whole sky and the sun (`behindTheLand`) also give `.w-front`, after the picture, where the
  horizon mounts its front canvas, and their stage sits at z-index -1 in the main area's own
  layer group (`.w-layered`), under every control and line of text. While the player waits for a
  click both stay there (`layeredNow`): the ranges and the floor still cover the sun's lower part,
  the front canvas takes no pointer, and the wall's own boxes let the pointer through to the picture
  (`.top:has(:is(.w-sky, .w-sun) .w-take)` in `unwind.css`), so the click reaches it wherever it
  shows. The left block and the Watch list
  card claim their own boxes as keep-clear (`useSkyKeepClear`). The look's claim is held only while
  the stage is in sight; the keep-clear claims go with the Watch panel (Listen, nothing on, another
  place, Zen). The gear on Watch opens a sheet over the right wing on its Looks side; the gear on
  Listen (`LinesGear`, "How the lines move") opens it on its Lines side. A "Looks | Lines" switch
  in its heading row changes the side, and the heading follows it. On the Looks side the heading row
  is as tall as the switch, so the choice under it starts below the switch. The Lines side
  (`LinesPanel.tsx`) has one control per 40 px row with its value read back in words, and sizes
  the sheet to its content. The Looks side:
  "Same for all" (one look, five picture tiles), or "Each source its own" (one each for videos and
  playlists, live streams and Twitch, five choices a row), at 540 px (`wall2-watch-look`, checked on read;
  values stored before the newer looks still read the same).
- **Settings for each look** (`lookSettings.ts`, `LookTunePanel.tsx`, key `wall2-watch-look-tune`):
  under the tiles the sheet shows the chosen look's own sliders and switches in the Lines side's
  rows (the value read back in words, a tick at "your usual", "Reset to my usual" for that look
  only, a tooltip on every control, and the foot line "Each look keeps its own settings. Changes
  show at once."). With a look per kind a chooser says which look is adjusted; the settings belong
  to the look, never to the kind of video. Every default is today's number: with nothing moved the
  stage carries no setting at all (the whole sky's soft edge always was carried) and every rule in
  `unwind.css` falls back to today's value, so the wall draws what it always drew. A slider changes
  custom properties on the stage and nothing else. `lookBox(look, settings)` is the one source of
  the picture's box: the stage's place, the sky claim (the moon keeps clear), the edge band, the
  buddy's drive-in audience and fit-check all read it. On load a value outside its range, of the wrong type or not finite is discarded and that one
  field takes its usual value (the rest of the look is kept); a change from the sheet is bounded by
  its control. A limit that depends on another setting (Soft edge by Size, Sun Height by Size) is
  applied where the value is drawn (`resolveTune`), never to what is stored. A slider step updates
  the stage at once and is written to storage at most every 300 ms, and on release, blur, key up
  and when the page is hidden. Dev bundles take `?wtune=sky.size=80,sun.up=-100` (a switch as 0 or 1).

  | Look | Setting | Range | Usual | Limit and why |
  |---|---|---|---|---|
  | Whole sky | Size | 60 to 100 % | 100 | about the foot centre (wall 1550, 516), so smaller only: 100 is as tall as the sky allows |
  | | Soft edge | 0 to 200 px, steps of 1 | 120 | at most 40 % of the picture's smaller side (120 px at 60 %), so the ramps never cross; the stored value is kept when Size takes the limit down, and the sheet says so |
  | | Brightness | 50 to 100 | 90 | |
  | | Floor light | on or off | on | |
  | The sun | Size | 280 to 461 px | 461 | 461 is the largest that fits the sky at the usual height; centre kept at x 1331 |
  | | Height | 100 px sunk to 60 px up | 29 up | the disc's top stays 8 px under the strip's top (at most 497 less the size) |
  | | Glow | 0 to 100, steps of 1 | 50 | halo and rim |
  | | Floor streak | on or off | on | |
  | Feathered | Size | 60 to 108 % | 100 | about the foot centre (1555, 505); at 110 the box would be 1110, 5, 891 by 501 and its right edge (2001) would run 1 px under the list card (x 2000), so it ends at 108 |
  | | Soft edge | 10 to 30 % | 20 | the top and foot fades keep their proportion (17 and 26 percent at 20) |
  | | Glow | 0 to 100 | 50 | |
  | Drive-in | Size | 80 to 105 % | 100 | the screen, the tower and the floor light scale together about the footings (1580, 505); at 110 the tower would reach x 1157 to 2004 (4 px under the list card) and its coping would stand 13 px above the strip, so it ends at 105. The buddy's seat follows the screen |
  | | Floor light | 0 to 100 | 42 | |
  | | Sign under the video | on or off | on | the marquee board and its words; nothing else moves |
  | | Neon line | on or off | on | the neon line and its glow; the steel surround stays |
  | | Travelling light | on or off | off | new, off unless asked for: one soft light (a tenth of the line, a brighter core, a fading tail) travels once round the neon line in 12 s, only while the drive-in shows a playing video; needs the neon line; not drawn while paused, while waiting for a click, with the page hidden, or under reduced motion (the line is simply lit). A CSS dash-offset animation on its own small svg: no script, no layout, no repaint of the stage; it repaints only while a drive-in video plays and never under reduced motion. Its path and bounds are `NEON_PATH` and `NEON_BOUNDS` in `towerFrame.ts`, the same path as the frame's neon |
  | Hologram | Tilt | 0 to 12 degrees | 7 | the pane's reach stays clear of the left block and the cards |
  | | See-through | 10 to 60 | 26 | how much of the wall shows through the glass plate: 100 less the plate's alpha, so 26 is today's 0.74; more shows more |
  | | Beam | on or off | on | the emitter's fan and rays |

  Fit-check (`--area=watchlooks`, the area file `scripts/areas/watchlooks.mjs`) measures every look at both ends of each range (the picture
  is the box the code uses, uncropped 16:9, clear of the left block, clock, tabs and list card,
  nothing painted on it, the whole tower and the travelling light clear of it, hiding the sign
  moves nothing else) and the Looks sheet with its longest section (inside the stage, clear of the
  office slot, controls 32 px at least, text 16 px at least).
- **The stage layer** (`StageLayer.tsx`, watch behaviour): the video's stage (the frame in its
  look, with the player's message bridge) is not part of Unwind. The screens frame
  (`screens/Frame.tsx`) mounts `WatchStageLayer` once in `.top`, Unwind's own box, for every
  place, so the frame element is created once per video and never removed or moved to another
  parent while it lives (an embedded player reloads when it is). On Unwind's Watch tab the stage
  shows in its look exactly as before. Anywhere else (Listen, Work, Home, Meet, Zen) the stage
  is parked: its look's markup goes (a plain 16:9 box, `w-parked`), the layer is `opacity: 0`
  with no pointer (never `display: none` or `visibility: hidden`, which a browser may treat as
  a reason to pause or throttle the frame), and it claims nothing from the sky. The look markup
  lives in `VideoStage` in `StageLayer.tsx`, one block per look before and after the picture;
  every child keeps its slot (null where a look has none), so a look change never re-creates the
  frame either. On the Watch tab Unwind's own boxes let the pointer through to the layer (only
  the wall's blocks take it), so the click to start a refused autoplay and the band over the
  video's lower edge still work; the frame itself takes the pointer only in that click case and
  never while parked. While a video plays out of sight, the rail's Unwind button carries a small
  cyan play mark; its tooltip says "<title> is playing. Click to go to it." and a click goes to
  Unwind's Watch tab. A video that is paused, or waiting for a click, shows a dimmer pause mark
  and "<title> is paused. Click to go to it."; an ended video shows no mark. When the stage is
  parked, focus inside the player frame is dropped, so no key reaches the invisible player. The
  Tools drawer is a drawer over the same place: the video stays where it is under it, and the
  drawer stacks above the layer and its pointer band. Spotify and the wall's player can play together (nothing mixes or ducks); the wall's music (a pick from the YouTube library) and a Watch video cannot: they share this one frame, so each replaces the other. The music is parked here exactly as a Watch video is, and the stage shows only on Unwind's Watch tab.
- **The controls fade** (5A, `useControlsFade` in `Watch.tsx`): while a video plays, 3 seconds
  (`CTL_REST_MS`) after the pointer leaves the left block and a 72 px band over the
  video's lower edge (`EdgeBand`, the wall's own transparent box beside the frame, never over
  it), and keyboard focus leaves the controls (a click leaves the clicked button without focus once the pointer is gone), the kind line, the "Playing on the wall" line, the play
  row (the gear is its last button) and the time bar fade to nothing (250 ms; at once under reduced motion)
  and take no pointer; the title stays at half strength with no glow. Pointer, focus or Tab
  brings them back at once. They never fade while paused or ended, with nothing on, or while a
  notice shows ("Click the video to start", "Not started? Click the video", "Could not open the
  browser"). One timer, only while they may fade, cleared on unmount.
  Keys on the Watch tab: Tab shows them and moves through them; Space plays or pauses when the
  focus is on the page, the stage or the left block outside a button (a focused button keeps
  its own Space press; never in a field); Escape stops the video (and that press does not also
  leave fullscreen; a second one does) unless the focus is in a field, a button or a link, or the
  sheet, the tools drawer, a dialog or a menu is open. Elsewhere neither key touches it.
- **When video stops** (`stops.ts`, `useStopRules.ts`, run by the stage layer on every place):
  the page hidden, the display off or Windows locked (`ui/useDisplayDark.ts`, the
  `display-state` half of `useIdle`; input idle never stops a video, since nobody touches the
  mouse while watching), Screens off mode (`monitors-off-mode`), and a call (the signals
  store's `call`), wherever the owner is. The frame is removed, never hidden, and nothing restarts
  it; the left block says why it stopped. Play is off during a call. No wake lock is held.
- **A playlist's own look** (`rowLook.ts`, `LookPicker.tsx`, `LookCover` in `PlaylistCover.tsx`, `PinArt.tsx`): the pencil of a saved
  YouTube playlist or own playlist opens a popover beside its row (approved mockup C1): the name field, 16 Tabler icons in two rows of
  8, 8 gradients, "Reset to default" and Done. An icon or a colour applies at once (a first pick takes headphones or Synth for the
  other half); Reset to default takes the look away so the mosaic or list cover comes back. Done, Enter in the name field and a press
  outside keep the typed name, Escape closes without it, and focus goes back to the pencil. An own playlist's popover also has "Edit
  videos", the editor its pencil used to open. Videos, live streams, Twitch and channels keep the pencil as rename only. The look
  (one icon on its gradient) replaces the cover on the row in the small and large views (the list view keeps the kind's glyph), on
  the library's rows, and on the pin chip of that playlist (`displayPins` carries `look` for a Watch list pin and for a library pin
  whose key is a saved playlist; own playlists are never pinned). Every control is 44 px with a tooltip.
  - **Storage**: `look: { icon, bg }` on the item in `wall2-watch-list`, both ids from the fixed lists in `rowLook.ts`
    (`LOOK_ICON_IDS`, `LOOK_BG_IDS`; gradients are mapped to CSS in code, never stored as CSS; `LOOK_ICONS` and `LOOK_BGS` are
    also the first icons and colours of the curated tags, see "Tags" below; the look picker itself keeps its 16 and 8). Read like the other optional fields: kept only on a `playlist` or `own`
    item with two known ids, otherwise the look alone is dropped and the record stays. About 30 characters an item, inside the
    list's 256000 character cap; pin storage is unchanged (the look is read from the list at display time). Rolling back: an
    older build ignores the field, and `wall2-watch-list-backup` keeps its v1 shape (kind, id, label, named), so no look is in it.
  - **Dev and review**: `?watch=mock&wplook=on|pin` gives the first YouTube playlist (one is added when the list has none) the
    headphones look on Synth and the first own playlist a moon on Ocean; `pin` also pins that playlist in place 1. Gallery states,
    fit variants (`lookcheck=pop`: the popover inside the stage, beside and not over its row, 16 icons and 8 colours, every control
    44 px, text 16 px or more) and two deliberate breaks are in `scripts/areas/watch-row-look.mjs`.
- **Your own playlists** (`ownLists.ts`, `ownPlay.ts`, `OwnEditor.tsx`, `OwnFollow.tsx`, `AddToPlaylist.tsx`, `OwnParts.tsx`,
  `styles/ownlists.css`). A playlist is made on this wall and lives on this PC only: the Google sign-in is read only and nothing is
  created on YouTube. It holds YouTube videos only (no Twitch, no live stream, no connected playlist), at most 50, and it counts as
  one of the 200 list entries. In the saved list (`wall2-watch-list`) it is an ordinary entry of kind `own`: an id of 12 characters
  `[a-z0-9]` made on the wall (`OWN_ID`, random, never a YouTube shape) and its name. Its videos are in a second local storage key,
  `wall2-watch-playlists`: `{ v: 1, lists: { <id>: { items: [{ id, title?, channel?, seconds? }], shuffle, repeat } } }`. It is read
  tolerantly (`parseOwn`: a value over 600,000 characters, bad JSON or another `v` is an empty store; each list is read on its own and
  a bad list is dropped, not the whole value; every field is cleaned and bounded; the lists are made without a prototype). A record
  with no entry in the saved list is ignored and kept as stored, so a damaged saved list never takes the videos with it; at most 48
  records are written, those with an entry first. Titles, channels and lengths are learned when a video plays on the wall, and, while
  the YouTube sign-in is in place, read at once from YouTube for a video that is added (and, when a playlist opens in the editor, for
  its rows still missing them; once a session per video). Until then a row reads "YouTube video". A field already stored, such as a
  name the owner gave, is never replaced. Pictures come from `ownThumb.url(id)`, only for a checked id, with no referrer.
  - **New playlist** (the button in the list's head) opens a name row holding "My playlist"; Enter makes it and opens the editor,
    Escape or a click on another row drops it. The pencil on a playlist's row opens its look popover (below), whose "Edit videos" opens the editor; the cross asks once ("Delete <name> and
    its 12 videos?"). Rows show a tile and a count ("12 videos"), a connected YouTube playlist shows the word "YouTube", and the
    playing playlist's row shows a pill ("3 of 12").
  - **The editor** grows the card to 540 by 630 while it is open. Videos are put in order by dragging the grip (pointer events with
    pointer capture, never HTML drag and drop) or with Alt and the arrow keys; Delete removes the focused row. They are added with
    "What is playing", with "From the Watch list" (the saved single videos) or by pasting a link to one video. Everything is written at
    once, so Done, the back arrow, Escape and leaving the Watch tab close it with nothing to save.
  - **Add to a playlist** is the round button in the play row (only for a single video in the frame; the open button then reads
    "YouTube") and a button on a saved video's row. Both open the same `role="menu"` (`AddMenu`, reusable for any
    `{ id, title?, channel?, seconds? }`; the rows of the YouTube library use it too, see "YouTube"). A playlist that is full (50)
    reads "Full" in plain text instead of a faded count, is not a pick, and fades only its tile.
  - **Playing through** (`ownPlay.ts`) is one video embed at a time, in memory only. A kind `own` never reaches `embedUrl` or the frame:
    each video is checked again right before `playOwnVideo`, a source `own` in the Watch store. Loads are at least one second apart
    (the last request wins). A video that ends advances once; an error skips it (100, 101 and 150 also grey it for the session through
    the library queue's `markFailed`) with a note in the left block for 6 seconds ("Skipped one: it plays only on YouTube", "Skipped 3:
    they play only on YouTube", and the other lines). After the last video, repeat on starts a new round (a fresh mix with shuffle),
    repeat off stops the player and shows the end block ("Play again", "Edit the playlist"); a round in which no video played ends
    the playlist with "None of these can play here". Shuffle is the wall's own mixed order for that run and never changes the saved
    order; shuffle and repeat are kept per playlist. The card follows the playing playlist (back arrow to the list; the playback goes on),
    the left block shows "Your playlist · 3 of 12" with a Next line, and Home reads "Your playlist, 3 of 12". Edits made while it
    plays are read at once; deleting the playlist stops it.
  - **The `fromPlayer` fix** (`PlayerFrame.tsx`): when a queue restarts the same video the moment it ends, the paused state the frame
    had set is gone before it renders, so the frame clears its own flag instead of swallowing the owner's next pause.
  - **Dev**: `?watch=mock&wown=lists|draft|edit|drag|menu|playing|pill|repeat|skip|end|none` (see `devMocks/watch.ts`; invented names,
    drawn pictures). Review states, fit rules and their deliberate breaks are in `scripts/areas/own-playlists.mjs`.
- **Listen**: when the shown track is known to have a video, the album art has a 36 px dark round chip with a white
  video camera icon (named "Watch the video") in its bottom right that switches to Watch; plain audio has none. Known means
  the wall's own Watch item (playing, or the idle card's playable own item; matched by title only when the session is the wall's
  own web view, never an unknown player, and for a wall playlist on the current video's title, not the playlist's name), the wall's
  own YouTube pick while its video is in Watch's frame (stopped, there is no icon, since Watch would be empty), or a saved Watch
  video or live stream with a name of the owner's whose text equals the track's title while YouTube Music has it, or a browser tab
  whose title ends with " - YouTube" (`unwind/videoMatch.ts`). Never by a Spotify or other audio-app title. The chip stays at full
  strength on the dimmed idle card. Dev: `media=ytvideo|spotifysame|watchstopped`; review states and
  rules in `scripts/areas/video-icon.mjs`. Nothing else on Listen changes.
- **Dev**: `?watch=mock` draws a poster where the frame goes (headless Chromium shows an empty
  frame) and opens Watch; `?wlist=none|three|many`, `?wlook=feather|sky|sun|drivein|holo`, `?wposter=bright` (a pale test picture, the worst case for
  text over video), `?wplay=<n>`,
  `?wsheet=one|kind`, `?wtab=listen`, and a mock player with `?wstate=paused|refused|silent`
  (default: playing at 12:34 of 45:10; a playlist reports item 4 of 24). The stills hold the
  controls shown unless `?wctl=rest` (they fade after 200 ms); `?wplace=work|home|meet` goes
  to that place once the video starts. The gallery and the fit check have Watch states.
- **Where the search box sits** (`WatchCard.tsx`): the search row (the box and Save) is right under the card head in
  every view: the list at rest and grown, the Played and Searched history, search results and a channel page. It is
  one node, kept by its key, so it keeps its focus when the view changes, and opening the history or the results never
  moves it: the card grows only downward. The box is 40 px tall (a list row), 8 px under the head's buttons and 8 px
  over the next row; at rest the card keeps its height and shows four whole rows, its bottom padding 11.5 px.
  An error line and the paste offer sit under the box. With the box on top, the 630 px views (grown, history, results,
  channel page) end in their list, so the card's fill turns solid over its last 60 px (`--w-solid-foot` in
  `ownlists.css`) to hide the timeline's labels under it, and the bottom padding eases between 11.5 and 14 with the
  height. A row's menu (`RowMenu.tsx`, `place` in `AddToPlaylist.tsx`) keeps above the list's foot and opens upward, but
  never over the box or the head (its `ceiling`): a row too near the top for that opens downward, slid up to end inside
  the card where it can, never over its own row. Fit check: `scripts/lib/watch-box.mjs`, registered by the
  `watch-list-v2` (rest), `watch-history`, `watch-search-history` and `watch-search` areas, with deliberate breaks;
  `watch-list-v2` also opens the row menu on rows 1 and 4, at rest and grown, and the places to pin row 4 at rest.
  The row menu ends, below a line, with "Pin to the left" for a video, live stream, playlist or Twitch channel (never
  an own playlist or a channel): it swaps in the three places (`PinPlaceRows` in `PinPlaces.tsx`, shared with the
  library menu), and a pick replaces that place and closes; an item already pinned shows "Pinned in Pin N", disabled.
  With that row the menu fits beside no row of the resting card, so the card grows for any row's menu. "Tags" swaps the
  menu for the tick list (see "Tags").
- **Search results** (`WatchSearch.tsx`, `searchStore.ts`, `wall2_youtube_search_mixed` in `wall2_youtube.rs`):
  words in the paste box run one mixed search, and the tall card shows "Results for “words”" with ‹ Watch list, then
  the first channel found (face, name, "Channel · 1.2M subscribers · 340 videos" with a hidden count left out, and a
  Follow toggle that saves the channel to the Watch list with its name and reads Following with a check; a second tap
  stops following), PLAYLISTS (two tiles with the cover, "84 videos", the title and the channel; a tap plays the
  playlist on the wall, waiting while a call is on), and VIDEOS, whose heading row carries the sort and the grid or
  list switch (a click on the sort first scrolls that row to the top so its menu shows). A section with nothing found
  is hidden; "Nothing found" shows only when all three are empty. Rust makes one `search.list` with
  `type=video,channel,playlist` and `maxResults=50` (no category or embeddable filter), then `videos.list` for the
  videos (YouTube-only ones dropped), `channels.list` for the first channel and `playlists.list` for the first four
  playlists: 103 units and one of the 20 searches a day; the same words within 24 hours cost nothing, the same words
  in flight share one search, and the found ids are kept for 24 hours so a failed follow-up read never spends a
  second search. A failed channel or playlist read answers without that section, and the next search for the same
  words reads only that piece again (1 unit). The Searched history counts the channel and playlists with the videos.
  The tips of Follow and the playlist tiles open beside the card (`tip(..., { beside: '.w-card' })`). Channel facts
  are cached 24 hours. Every id is checked in Rust (a channel is UC plus 22 characters, a playlist 13 to 64) and again
  in `keepMixed` before it is drawn; all text from YouTube is display text only. Sign out clears every cache. Dev:
  `?wmix=full|nochannel|noplaylists|nothing` (nothing: videos only). Fit areas `watch-mixed-search` and `watch-search`.
- **Channel page** (`ChannelPage.tsx`, `searchStore.ts` `openChannelPage`, `wall2_youtube_channel_info` and
  `wall2_youtube_channel_playlists` in `wall2_youtube/channels.rs`): a channel's page inside the Watch card, opened
  from the chevron on the found channel's card, from a channel name on a found video (its own button beside the
  row's play button, never inside it; only when the video names a valid channel id) or from the now-playing channel
  line. One head row holds Back (a 40 px chevron, named and tipped with where it goes), the face, the name over
  "1.2M subscribers · 340 videos" (cut with an ellipsis, never wrapped) and Follow (the same toggle as the card, never
  cut); then two tabs of picture tiles, two in a row, four whole ones in view. A tile is the picture (128 px high, cropped
  to fill) with a chip in its lower right corner, then the name on up to two lines (the age
  follows it at once, so a short name leaves no hole). A name that is cut shows whole in its hover tip. Uploads
  is the channel's public feed (no sign-in, no search spent; a busy answer, since Rust reads one feed at a time, is
  asked once more after 1.5 seconds), each tile with its age ("2 days ago") and its length as the chip, from one details
  read when signed in (no chip while the length is unknown). Playlists N is read when the page opens (signed in; signed out the tab asks for a sign-in) and lists
  the public playlists with at least one video, the count ("41 videos") as the chip and the songs button and the plus over
  the cover's top right corner; N counts those tiles. A tap on a tile plays it on the wall (waiting
  while a call is on). The page takes the focus as it opens, and the card stays tall while it shows (also over an
  empty list), never growing on hover. Back or Escape goes back to the results scrolled where they were with
  the focus on the control that opened the page (a page opened over another page keeps the first one's way back);
  opened from the now-playing line it goes back to the list, or to the results it covered, with the focus on that
  line. The playlist editor or follow view starting closes the page and drops its way back; a tap on the
  now-playing line while either is open leaves it (the editor's changes are already kept, the playlist plays on)
  once the channel is found, and opens the page. Rust
  refuses a bad id or a signed-out state before sending; `channel_info` answers from the 24 hour channel cache the
  mixed search fills (a found channel costs nothing), `channel_playlists` reads `playlists.list` (`channelId`,
  `maxResults=50`, kept an hour, ids 13 to 64 with a count above 0), and the two share a cap of 12 reads an hour
  (`busy` past it). Every id and picture is checked again before it is drawn; all text is display text only. Sign
  out clears both caches. Dev: `?wchanpage=ok|slow|busy|noplaylists|emptylist|longname` (longname: a very long channel name and upload name; busy: the feed reads in the page's first second answer
  busy; emptylist: with `wplay`, the saved list is emptied while the video plays; any value draws the upload pictures). Fit
  area `watch-channel-page`.
- **A YouTube Music list's own cover** (`saved.ts` `goodCover` and `noteCovers`, `YtCoverLead` in `PlaylistCover.tsx`, `PinArt.tsx`):
  a playlist (`RDCLAK5uy_...`) or album (`OLAK5uy_...`) saved or pinned from a result keeps the square cover that result showed. The
  row (small and large views), the library's rows and the pin draw, in this order: the owner's look, the kept cover, then what they
  drew before (the mosaic for a row, the first video's picture for a pin, the glyph). "Reset to default" in the look popover goes back
  to the cover. The row's picture is 16:9, so the cover shows whole and centred with the sides filled by a dark, blurred copy of it.
  A cover that does not load falls back to the mosaic or the pin's old picture and is not tried again this session. With a cover the
  small view and the pin do not read the list's first page; the large view still does, for its "N videos" badge. Other playlists
  (`PL...`) keep the mosaic. A list saved without a cover takes one when a search answer (Watch or Listen) shows it: no request of its
  own, one write for the whole answer and none when nothing changes (`fillCovers`).
  - **Storage**: `cover` on the item in `wall2-watch-list`, an address that passes `checkedArt` unchanged and only on those two id
    kinds, checked on every write and read; a bad one is dropped and the item stays. A video frame is not a list's cover and is never
    kept. It stays through a rename, tags, a look and plays; "Edit link" to another list drops it. An older build ignores it. If
    covers would take a list of 24 or fewer past the 32000 characters an older build reads (or a longer one past 256000), that save
    leaves the covers out and keeps everything else. `wall2-watch-list-backup` and the pins' storage do not hold it.
  - **Dev and review**: `?watch=mock&wkeep=on|look|pin|broken` (needs `youtube=in` for the mosaics). Gallery states, fit variants and
    breaks: `scripts/areas/watch-list-cover.mjs`.
- **Found playlist menu** (`PlaylistMenu.tsx`, `searchPin.ts` `pinRef` and `savePlaylist`): each playlist tile in the
  results and on a channel page's Playlists tab has a plus over its cover's corner (its
  own button, never inside the play button; named "Save or pin the playlist" and the title). It opens a menu across the
  card under the plus (above it when there is no room, and over the search row when neither side has room inside the
  scroll) with three rows: Save to Watch list (the whole playlist as one row, named with its title as a found name, so a
  typed name still wins; a check shows when it is saved and a second tap takes it out, with its pin if it has one), Pin
  under the clock (saves it, then pins it to the first empty place; with all three taken it shows the three pins to pick
  the one to replace; the menu stays open on the check "In Pin N", and a tap then unpins it, the saved row stays; a full
  Watch list pins it as a library playlist pin with its cover anyway and says "Pinned only." as a status line) and Open
  in Firefox (the playlist page on YouTube). Whether it is pinned is read from what the pins draw, so a pin left without
  its saved item does not count. The focus goes to the first row (the first pin while choosing, the Pin row after);
  arrows move, Enter is the buttons' own, Escape backs out of the choice and then closes with the focus on the plus,
  Tab or a click outside closes, and scrolling, changing tabs, a new search answer or the playlists read again close it. It reads nothing from YouTube (no quota); the id is checked in the
  Watch list's shape and the title is display text only. Fit area `watch-playlist-menu`.
- **Songs page** (`SongsPage.tsx`, `songsOpen.ts`, `SongsButton.tsx`, `songJump.ts`, styles in `songspage.css`): the songs
  of a YouTube playlist or album, or of a playlist made on the wall, inside the Watch card. The card widens to the left
  from 540 to 833 px, the width of Listen's tall card; its right edge, top and 630 px height stay, and the video goes on
  beside it. Like Listen's tall card it hides the work layer and drops the bottom row back. Left: the way back (Watch
  list, Results or Channel), the cover (the owner's own look first; a square cover for YouTube Music's own lists; a
  picture or four for others), Playlist or Album, the name, the count, Play, Shuffle and Pin, then Refresh and Open in
  YouTube (YouTube Music for its own lists). Right: number, title, artist and length, 50 rows at a time as they scroll,
  up to Listen's page limit. A row that cannot play is greyed with Listen's words; the row that plays has the moving bars.
  - **One way in:** `openList(ref)` in `songsOpen.ts`, from any tab or place. `ref` is `{ kind: 'playlist' | 'own', id, name?,
    cover?, count?, opener? }`; `opener` is the `data-opener` of the control that gets the focus back on Back or Escape.
    It answers false, and does nothing, for an id that is not valid. Openers: the chevron (`SongsButton`, 40 px) on
    playlist rows in the three views and in the Library, on playlist and album results and on a channel page's playlists;
    "Songs" first in a playlist row's menu and in a pinned YouTube playlist's menu; the playlist's name at the top while it plays;
    and the album and playlist covers of Listen's Discover tab.
  - **Reads:** page one once when it opens (`wall2_youtube_items`), the next page near the end of the rows, and Refresh.
    Rows that do not fill the page cannot be scrolled (a list that repeats its songs shows each once), so there the next
    page is read by itself, one at a time, until the rows can scroll, the list ends or the page limit is reached. The same
    goes for a first page with no rows, and it is looked at again when the size of the rows' box changes.
    Otherwise it never reads ahead or on a timer, and a playlist made on the wall is never read at all. The count is the one
    the opener knew or Listen keeps; with neither it is the rows read so far ("50+ videos" while more wait).
  - **Playing:** Play is the row's own press, Shuffle the same with Watch's shuffle turned on once the player runs. A
    pressed song is found by its id in the ids the player reports, the one nearest the row's place when it is there more than
    once, and `playVideoAt` goes to it: at once when the playlist is already in the frame, else once it has started
    (silent for at most 4 s, the owner's mute and level untouched). The jump is over when the player names that song (and
    is at its row, where the list holds it more than once); its index alone counts only when no id comes, after 2 seconds of
    playing there. Until then nothing is saved as the playlist's place and shuffle waits; after 4 s, or on Next or
    Previous, it is let go. It wins over a resume, also one asked for in the same moment, and lets go of a held saved
    place. A stop, another play, a reload or a second press drops it. A song the player does not hold says "Not in the
    player" for a few seconds and what plays goes on. During a call nothing starts ("Video waits until the call ends").
    A playlist made on the wall keeps its shuffle switch: Shuffle turns it on, the count line then says "Shuffle is on"
    and Play's card says that the order is mixed.
  - Escape on the page goes back and never stops the video; only a menu of the Watch card itself closes first. Opened from a channel page, that page waits under it.
  - Dev mock: `?wsongs=music|yt|one|many|own|on|lost` (with `youtube=in`, and `wown=lists` for `own`). States, fit rules and
    deliberate breaks: `scripts/areas/watch-songs-page.mjs`.
- **A playlist resumes where it stopped** (`history.ts` `placeOf`, `lastOwn.ts` `lastPlace`, `PlayerFrame.tsx`): the
  playlist's entry in the play history (`wall2-play-history`, 30 days, 200 entries) also holds the id of the video that
  was on (`video`), the whole seconds into it (`at`) and `shuffle` when it was on; an entry without them starts from the
  top. It is written when the song changes, on a shuffle press, a pause, a stop and as the page closes, and every 15
  seconds between, so a power cut loses at most that. There is no setting: it is the Resume that single videos have, on a
  press and never by itself after a restart (Resume on Watch and Listen, a row of Played, Jump back in on Work); playing
  the playlist from the list, a pin or Replay starts from the top. The frame loads the playlist as usual, muted, finds
  the saved video by its id in the ids the player reports (shuffle changes the rows), then sends `playVideoAt`, `seekTo`
  and, last, `setShuffle` (the mix after it is a new one). A video the list no longer holds or the player refuses leaves
  an ordinary start with no error. The wait for it is 8 seconds of playing, counted again in full from the jump and
  standing still while paused or while the video buffers; after it, or 30 seconds after the player's first report
  (pauses and stalls count there), the sound comes on all the same, and shuffle too if the saved video is on. The seek waits
  for the player to name that video (its index alone counts only when no id comes at all, after 2 seconds of playing) and to give
  its length; within 5 seconds of the end or past it there is no seek. Times from before the seek are not kept: the
  seconds are followed again once one is near the target, or after 5 seconds. A video becomes the place only when the
  player names it at the index it is on, so a late report for the one before changes nothing. The player names only about
  the first 200 videos: in a longer list a saved video beyond them starts from the top, and its place is kept until it
  comes on or Next or Previous is pressed (on the wall; a media key on a keyboard is not seen). The first
  song never overwrites the place while a resume goes on, nor does a call that stops the start. The end of the last song
  clears it. One refused song in a playlist that has played leaves its entry, place and Resume alone; a playlist that
  never plays is dropped from the history as before. Repeat is not kept. Not covered: playlists made on the wall and the YouTube library's queue, which play one
  video at a time from an order held in memory only.
- **A playlist's row in Played** (`PlayedPic.tsx`, `HistoryPanel.tsx`): the title, "Stopped on song 67 of 102" under it, and the day over
  the clock time on the right (Today, Yesterday, the weekday for the five days before, then the date). With no place it says "No place
  saved, starts from the top"; on its last song with no place, "Played to the end". The hover tip has the song and the full time. The history keeps no picture for a playlist, so the row
  finds one as it is drawn: the saved list's cover, else the picture of the song it stopped on, else the saved list's look, else the
  music note. One that does not load, or is YouTube's grey stand-in (120 by 90), gives way to the next, is not tried again until the wall
  restarts (shared with the pins), and nothing is stored for it. Videos and live streams keep their rows.
  Dev: `?whist=lists|fallback`. Fit area `watch-played-lists`.
- **Search history** (`searchHistory.ts`, `SearchedTab.tsx`, `HistoryPanel.tsx`): the panel the empty search box
  opens has a Played | Searched tab switch (tab roles; Left, Right, Home and End move between them) beside the Watch
  list button. It opens on Played, which is the play history as before; the last tab used is kept for the session only
  (`historyTab` in `searchStore.ts`, never stored). Searched lists the word searches run from the box, newest first:
  the words, "Today, 7:52 PM · 18 results", a remove (x) and a search again chevron. A row, its chevron or Enter on it
  fills the box and runs that search again (the entry moves to the top). The foot reads "Last 30 days, newest first"
  with Clear search history, which asks once inline (Clear / Keep). While words are typed on Searched the panel stays,
  narrows to the past searches that hold them (the match lit) and says Enter searches YouTube for the typed words;
  Enter does exactly that, and Down moves into the rows. Typing on Played, or a pasted link, closes the panel as before.
  The history is kept in localStorage on this wall only (`wall2-search-history`): 30 days, at most 50, a repeat of
  the same words (case and spaces ignored) moves to the top, and links are never kept (`isLinkText`, now in
  `links.ts`). An entry is recorded when the search runs and its result count follows the answer. Dev:
  `?wsearch=7|0|long` (invented searches). Fit area `watch-search-history`.

- **Tags** (`tagSet.ts`, `TagDots.tsx`, `TagTicks.tsx`, `TagEditor.tsx`): a curated set of at most 16 tags, each with a name, a
  colour and an icon. It starts with eight: Synthwave, Lofi, Focus, Sleep, Gaming, Long mix, Live, Chill.
  - **On a row** the tags are 22 px dots (the icon in the tag's colour) after the line under the title, in the set's order, three
    at most and then "+2"; fewer when the line has no room. The list view has no such line, so they end the row and give
    way to its actions. Their hover tip names all of the row's tags.
  - **Tick list**: right-click a row, Tags. Every tag of the set with a tick box; a tick applies at once and the list stays open.
    It opens beside the card, level with the row (`placeBeside`), so the row's dots stay in view; in the Library it opens under
    the row. More than eight tags take two columns. An item takes eight tags. "Edit tags..." at its foot opens the sheet.
  - **Edit tags** (also at the foot of the sort menu): the set on the left (drag a grip, or the arrow keys on it, to reorder;
    "New tag"), the chosen tag on the right (name, 23 icons, 8 colours, Delete, Done). Changes apply at once. A rename
    changes every item that has the tag, and the chip in use follows it. Deleting a tag that items have asks with a second
    press on the same button, which says how many it takes the tag off; any other action lets go of it. Tags on items that the
    set does not hold are listed under "Not in the set", with Add and "Remove from all" (which asks the same way). A name
    in use there is refused for a rename or a new tag, since it would merge the two; Add brings it in.
  - **Leaving the sheet**: every way out keeps a valid typed name, the library closing under it too; only Escape drops it.
    Tab goes round inside the sheet while it is open.
  - **Elsewhere**: the filter chips, the Library rail and the Group by Tag headers wear the tag's colour and icon, in the set's
    order. A tag outside the set is grey with the plain tag icon and comes last.
  - **One icon list and one palette** with the playlist look: `TAG_ICONS` and `TAG_COLORS` in `rowLook.ts` start from its lists.
  - **Storage**: the set is in `wall2-watch-tags` as `{ v: 1, tags: [{ name, icon, color }] }`, icon and colour as ids. Items keep
    their tags as plain names in `wall2-watch-list`, as before.
  - **Migration**: with no `wall2-watch-tags` yet, the set is the eight starters and then every tag already on an item that
    matches none of them (any case), the most used first, up to 16. It is written once, and only when the stored list read back
    whole. Items are not touched. A broken key reads as the eight starters and is left as it is until the set is next changed; it
    never changes a tag on an item.
  - **Refused writes**: a rename or a delete writes the items and the set together (`saveTagChange`), both or neither. When storage
    refuses one, nothing changes and the sheet says so.
  - **A newer build's set** (`v` above 1) is read as far as it can be and never written over; the sheet says so and its controls
    are off. Tags still go on and off items.
  - **Rolling back**: an older build ignores the key and shows the items' tags as words, as it did.
  - **Dev and review**: `?watch=mock&wtags=set` tags the first four rows, `wtags=full` fills the set and leaves tags outside it, `wtags=newer` stores the set as a newer build would,
    `wtags=long` gives two long tags outside the set. Gallery states, fit variants (`tagcheck=rows|ticks|sheet`) and breaks are in
    `scripts/areas/watch-tags.mjs`; `watch-list-v2` checks that dots never change a row's title.

- **A view per size** (`unwind/watch/listViewStore.ts`): the card at rest (`rest`, list or small pictures, chosen under "When not hovering" in the sort menu), the hovered card (`hover`, small pictures at first) and the Library (`library`, large pictures at first) each keep their own view in `wall2-watch-listview`; sort, chip and group are shared. A row's name is one line everywhere (`RowName` in `ListRows.tsx`), and at rest a row shows no date or count. The Library's list and small views use two 456 px columns when everything fits in them, else three of 296 px (`columnFlow`). A chevron in the Library opens the songs page inside it (`openList` with `from: 'library'`); Back and the first Escape return to the Library as it was.
- **Library** (`unwind/watch/WatchLibrary.tsx`, `LibraryRail.tsx`, `libraryModel.ts`): the grown card's expand button (in the header, after the view switch) opens a 1220 x 630 panel at wall (1319, 20) that covers the card. Header: LIBRARY, a filter field (500 x 44), the sort and the view switch the card shares (`listViewStore`), the count and a 44 x 44 close button. The 220 px rail picks All, Recently played (has a `lastPlayedAt`), Never played, a type, a tag or one of your own playlists, each with its count. The body is three 296 px columns of rows in column flow (list 13 rows of 40, small 8 rows of 64; a wheel scrolls sideways and a foot line says "Showing 39 of 62") or four 222 px tiles (large, scrolls down). A playlist picked in the rail shows its title, "14 videos, 13 h 4 min in all" and its videos (play only). Rows keep the card's actions: play, rename, tags and link (right-click menu), add to a playlist, remove. Escape and the close button hand focus back to the open button (the card grows again if it had shrunk). The rail pick is the panel's own and is not kept. Fit area `watch-list-v2` has the library variants and rules.

### Under the clock (Listen and Watch)

Two rows sit under the Listen and Watch toggles on both tabs (`unwind/UnderClock.tsx`, in the left wing from the
clock's date line to the last row). The second row is the sound button, the slider, a Snooze pill and an Office
speaker pill.

- **Pins.** Three places, each a Watch list item or an empty dashed "Add a pin". A click plays the item with the
  Watch store's `play` (which also switches to Watch, so a pin works from Listen); the pin that plays is lit and a
  click on it does nothing new. The name and kind always come from the Watch list, so a rename shows on the pin, and
  an item that left the list leaves an empty place. A word too long for a pin ends in an ellipsis on its line (the full label is in the hover tip). Right-click (or the menu key, or Shift+F10) opens a small menu:
  Replace and Remove on a pin, and the list ("Pin from the Watch list") on an empty place; with an empty Watch list it
  says to add a video first and has an Open Watch button. The pins are kept as three keys under `wall2-watch-pins`
  and read strictly on every load (`watch/pins.ts`). A Watch list row's own menu pins it too ("Pin to the left", then
  a place; the same key is written, replacing what the place held).
  A place can also hold an item pinned from a library panel: a Spotify playlist or album, a YouTube playlist, video or
  live stream, stored as an object `{ kind, id, name, art? }` in the same array (old string places read unchanged; an
  older build reads the object places as empty, so the change is one way). Ids are checked by kind (Spotify: 22 letters
  or digits; YouTube: the Watch list rules). `art` is kept only for Spotify kinds (a `https` address on `.scdn.co` or
  `.spotifycdn.com`, no port, no credentials, at most 200 characters, the rules `wall2_spotify.rs` applies) and
  YouTube playlists (the exact `i.ytimg.com/vi/<id>/mqdefault.jpg` shape); videos and live streams build their
  picture from the id. A bad cover drops only the cover. The art square shows the real cover with a 20 px service
  badge (Spotify or YouTube); a saved YouTube Music list's pin shows the cover kept with it, any other Watch list playlist pin takes the first picture of the cover its list row shows (the shared
  `useYtCovers` read, signed in and only once the pin has been seen, so a hidden pin spends no quota); with no cover
  (Twitch, a Watch list playlist not yet read or signed out, a failed load) it is the gradient and the kind's glyph, no badge. A click plays a YouTube pin on Watch (`playPinned`) and a Spotify pin on Listen with the
  card's own play path and notes; a Spotify pin is never lit. Right-click (or the menu key, or Shift+F10) on a Spotify
  playlist or album tile, a YouTube playlist tile or a playing YouTube row opens the item's actions, then "Pin to the
  left", which opens a chooser of the three places (art and name, or Empty); one click writes it. An opened Spotify
  playlist or album, and an opened YouTube playlist, also have a Pin button that
  opens the same chooser: a word after Shuffle at rest; in the tall YouTube view an icon in the header, and in the tall
  Spotify view a 40 px round icon at the end of the back row (Back, the tab name, Pin). A pinned item's Pin row and button are off and name its place. The small "Add a pin" places
  work as before.
- **Volume.** The slider and sound button control only music inside the wall. They never move a Sonos speaker and never
  set a system or per-app Windows volume (`set_audio_session_volume` matches names by "contains", and every web view app
  shares `msedgewebview2.exe`, so it would also move the browser). A Sonos speaker is set on Home (Sound on Home) or
  from the Office pill below, never from this slider. Which source the slider drives: (1) a wall video that plays, or the Watch
  tab: the video's level, kept in the Watch store under `wall2-watch-volume` (default 100) and sent to the YouTube
  player's `setVolume` as the slider moves (at most every `LEVEL_EVERY_MS`, always ending on the last value; the player
  is also set to the stored level when playback starts and on Sound on). Twitch keeps its own volume, so the row shows
  dim and disabled for it. (2) Listen with Spotify playing on this computer: Spotify's own playback volume, through
  `wall2_spotify_volume(level)` (`PUT /me/player/volume` on the active device; refused unless that device is a computer
  and, where `COMPUTERNAME` can be read, this PC; level cut to 0 to 100). The level shown is the active device's
  `volume_percent`; a move is sent about 300 ms after the last change, always the final value, and reads do not pull
  the slider back for 3 seconds after a send. (3) Spotify playing on another device (a speaker, a phone, another
  computer), or on a player that reports `supports_volume: false`: the slider is disabled and the tip says why. (4)
  Anything else, including nothing playing: the video level (the next video starts there). The video level and
  Spotify's level are separate values.
- **One source at a time** (`unwind/oneSource.ts`). Starting a wall video (`play`, `playPinned`, `playQueued`) pauses
  Spotify when it is playing on this computer (fire and forget; a video never waits for Spotify). Starting Spotify
  (`playWhole`, a Spotify pin, the player row's play) pauses a wall video that is playing. Spotify playing on another
  device is never paused, so the wall never stops someone else's music.
  "This PC" is Rust's call (`thisPc`): a Computer device named like this PC (NetBIOS or full host name) or one the wall itself
  played on or paused as this PC. Spotify's Edge app ("Web Player (Microsoft Edge)") counts too when any Windows media session
  that plays (`wall2_media_playing` lists them all, so the wall's own video, current once it starts, does not hide Spotify)
  has the same title and artist; only that device is paused (`wall2_spotify_pause` takes a device id).
  A video start also cancels a Spotify cold start under way, and a queue pick or Play on a paused Spotify session asks first too;
  an auto-advance does not.
- **Snooze** (`unwind/SnoozePill.tsx`, `watch/sleep.ts`). A pill, 104 px wide: a Z and the word "Snooze" while off. A tap
  opens a small popover (a card 300 px wide with a caret, hanging under the pill) with 30, 60 and 90 min chips; one tap
  calls `startSleep(minutes)`, which counts from the tap (a pick while one runs restarts it), and the popover closes with
  focus back on the pill. While a timer runs the pill is cyan and reads the minutes left ("24 min") with a thin cyan bar
  along its foot that drains; the popover then also says "Stops at 11:04 PM", marks the running choice and has Turn off.
  It lives at module level (it runs while Unwind is not shown) and is not kept across a restart. At the end it takes one observation (a one-shot `get_now_playing` that also works while the page is hidden,
  three seconds at most; a failed or silent read is "unknown", never an answer cached earlier), then, in order:
  Spotify by its own state (signed in and its own playback says playing: one `spotify.pause()`, whatever session the
  observation names and whether or not a wall video is on; paused or unreadable: nothing); the play and pause key, at
  most once, only when the observation names a known outside app (not the wall's own web view, not an unknown or
  missing source, not Spotify when it is signed in) that says playing, aimed at that session and sent before the video
  stops; then the wall's video is stopped with the reason `sleep` ("Stopped by the sleep timer."), always. A toggle
  never starts music. It cannot stop an app the wall does not follow, and an app Windows cannot name is left alone. The
  end is also checked when the page shows again, so a PC that slept past the end stops on wake; the pill's words and bar
  update every ten seconds only while the page shows.
- **Office speaker** (`unwind/OfficeSpeaker.tsx`). A pill, 108 px wide, with a speaker icon and "Office", right of Snooze.
  It aims at the Sonos speaker found by name in the front end: the first speaker in the `wall2_sonos_summary` read whose
  name starts with "Office" (`officeSpeaker` in `home/pcSpeaker.ts`; the read comes from `useSonos`, the same poll Home
  uses). With no such speaker the pill is not drawn and the slider takes its room. A tap opens an anchored popover (428 px,
  caret over the pill): what plays (the track and artist, "PC audio" on line in, or "Nothing playing"), the speaker's own
  volume slider (a level above 40 asks first, `wall2_sonos_volume` with `{ target: { kind: 'speaker', id: <name> }, level }`
  and `confirm: true` only after the yes), Pause all (`wall2_sonos_pause_all`), back and next only when the service has
  them (`wall2_sonos_skip`), Where (`wall2_sonos_preset`, loud presets ask first) and Favorites (`wall2_sonos_favorites`
  read when the list opens, `wall2_sonos_favorite_play`). No native command is new, and nothing is sent without a tap.
  The popover reads once when it opens (a skeleton until the read answers) and shows "Offline" with Try now when the read
  has failed. Escape closes only the popover (or first an open favorites list), a press outside closes it, and focus goes
  back to the pill; the same for Snooze. `home/soundParts.tsx` holds the volume slider, the favorites picker and `once`,
  shared with Home's Sound block.
- **Rest and shown.** At rest the rows are quiet (dim text, 42 percent fills, faint borders) but never gone; the
  pointer anywhere on the column from the date line to the last row, an open pin menu, or keyboard focus inside brings
  them to full strength, and they go quiet `CTL_REST_MS` after the last of those leaves.
- **Up next** on Listen moves under the rows and keeps one song (`UpNext` takes a `rows` prop).
- **Dev**: `?wpins=none|one|three|long|gone|mixed|mixedfull|mixedbroken|lib1|liblong` (the last five are library pins with drawn covers), `?wvol=<0..100>`, `?wsleep=<minutes left>|end` and `?wrows=shown`
  (all with `?watch=mock`), and `?officespk=playing|pc|idle|loading|offline` (an Office speaker in the mocked Sonos read). The gallery and the fit check have states in `scripts/areas/under-clock.mjs`.

## Home feeds (task card and network tile)

Two cards read your home services. The web view cannot call them (the task
app refuses a request from another origin and the home app sends no CORS
headers), so Rust makes the calls: `src-tauri/src/wall2_feeds.rs`, three async
commands, one shared `ureq` agent with an 8 second timeout, answers capped at
1 MB. No secret is stored anywhere and the two addresses are not in the repository.

### Setting it up: `feeds.json`

Create `feeds.json` in Ridgeline's app config directory, the folder Tauri calls
`app_config_dir` for the identifier `com.havens-consulting.widget-wall2`. On
Windows that is `%APPDATA%\com.havens-consulting.widget-wall2\feeds.json`. The
file is read on every call, so a change applies on the next refresh.

```json
{ "tasksBaseUrl": "https://example.invalid:8443", "homeBaseUrl": "http://192.0.2.10:8080" }
```

- `tasksBaseUrl` must be `https`. `homeBaseUrl` may be `http` or `https`.
- Each is a scheme, host and optional port only. A path (a trailing `/` too), a
  query, a fragment or a user name is refused.
- Prefer a `homeBaseUrl` that is encrypted: the home box's tailnet address (encrypted
  even over `http`) or an `https` front. Plain `http` on the LAN can be spoofed by
  another device on the same network, which could fake a green tile.
- `omniHelperUrl` is optional and `https` only; see "Agents".
- `sonosBaseUrl` is optional: the Sonos service on the home box, scheme, host and port
  only, `http` or `https` (plain `http` to a private address is allowed, as for
  `homeBaseUrl`, with the same spoofing caveat). See "Sound on Home".
- A missing file or key shows "Not set up" on that card, quietly. A malformed
  address shows the card as unavailable.
- `homeSecurityUrl` is optional: the full address of the home app's Security page,
  for example `"homeSecurityUrl": "https://example.invalid/app/#/security"`. It must
  be `https`, may have any path, query or fragment, and may not carry a user name.
  Missing or invalid means the Alarms button stays hidden.

### Task card (Work tab, top right)

The right wing of Work, as the concept's rows (`.tk3`), 70 pixels tall with a 1 pixel rule.

`wall/src/tasks/`. **Due today** is a small list of every open task without the home tag
that is due today or overdue, a mini version of the task app. Work reads
`wall2_tasks_summary({ notTag: "home", due: "today", limit: 60 })`. The block keeps the
height of three rows in every state (one row, two, none, loading, not set up, unavailable):
the heading is at least 24.7 px and the body under it is always 213 px, rows at the top, so
"Always here" below never moves (the fit check asserts the same block box as before in every
state). Three rows are in view and the rest are a scroll away: the mouse wheel with the pointer over the list, a calm 6 px bar at the
right (shown whenever there are more than three rows), a soft fade at the foot while more
rows wait below and at the head once scrolled, and the arrow keys and Page Up and Down when a
row has focus (a key step scrolls smoothly and a held key keeps adding rows to where the last
step was heading; with reduced motion it jumps). The page itself never scrolls with it. A refresh,
or a ticked row leaving the list, keeps the first row in view where it was, instantly. The heading reads "Due today" with the count at
its right ("7", or "7, 2 overdue"); there is no "N more can wait" line on Work. Overdue rows
come first (Rust puts them first, each group in the task app's own order), and each carries one
small amber mark, the Tabler `clock-exclamation` glyph at 18 px, in an 18 px slot just left of the
time column (every row keeps the slot so the tags line up; only an overdue row fills it). Its hover
card says how late in plain words: "Due yesterday", "Due Monday, 2 days ago" (up to six days back),
"Due 12 days ago". Each row: a check circle, the title, the row's tags (see "Tags on task rows"), the
mark slot, and the estimate chip ("15 m", "45 m", "60+ m") in a fixed 78 px column. The chip's hover
card says "Estimate", with the due line for a task that is not overdue.

When nothing is due today the block reads **Next up**, shows the next three tasks (the
read without `due`, as the old "Next three" did, so it is never an empty box) and says "Nothing
due today" in dim text at the heading's right. An account with no open task at all keeps the
heading "Due today" and the body reads "Nothing due today". A failing refresh puts "updated N min ago" in
that slot. Refreshes every 2 minutes while visible and after each completion.
(`useTasks()` with no filter still reads `wall2_tasks_next`; Zen uses that.)

- **Check**: the row shows "Done." with the title struck through, an Undo button and a
  thin bar that runs down over five seconds (no animation with reduced motion); one tick
  waits per row. Undo puts the row back and calls nothing. When the five seconds pass (or
  the place changes) the row is struck through and fades out after 2 seconds;
  `wall2_task_done` sends `PATCH /api/tasks/{id}` with `{"status":"done"}`, only for an id
  that the last good board read or one of the small task reads (Work's list, Home's chores, the
  next three) showed, or one the wall added this session; any other id is "Unknown task". The small
  reads keep eight kinds, the oldest dropped first, but Home's chores read is never the one dropped
  (Work's list chips each make a kind of read). If that
  fails the row comes back with "Could not complete." and a Retry button.
- **Open**: a click on a task's title opens it in the task app. `wall2_open_task(id)`
  accepts only an id that one of the last good task reads showed (Work's list, Home's
  chores and the plain next three are kept apart, so one never replaces another), builds
  the address from `tasksBaseUrl`, and opens it with the system's default handler as
  `wall2_open_link` does. The task app has no page for a single task (only the JSON
  `/api/tasks/{id}`), so the address is the app's own page, `tasksBaseUrl` with a
  trailing slash; `task_link` in `wall2_feeds.rs` is the one place to change when it
  gets one. Any other id is refused and nothing happens on the wall.
- **Focus**: hold a row for half a second to start the focus timer with the length
  chosen on the focus card (25 minutes unless changed), named after the task; that
  press opens nothing. A cancelled press or a finger that moves more than 12 pixels
  does neither; with a keyboard, Enter starts focus. Ignored while a session is running
  or paused (a click still opens the task).
- A summary answer without a `next` list counts as a failed read. The label is saved with the session and
  cleared on reset and when the session finishes.
- **States**: "Not set up" (no address), "Nothing due" (empty list), "Tasks
  unavailable" (first read failed), and after a failed refresh the last good list
  with a small "updated N min ago".
- **Estimate and summary**: each task
  carries `est` (`"15"`, `"30"`, `"45"`, `"60plus"` or null), read from the row's
  `estimate` field. `wall2_tasks_summary({ tag?, notTag?, list?, limit?, due? })` returns
  `{ next, remaining, dueTomorrow }` (and `dueToday` with `due`): the first three open tasks, how many more are
  open, and the count and summed minutes (`60plus` counts as 60, no estimate counts
  as 0) of tasks due on the next local day. The filters are all optional and
  combine:
  - `tag` keeps tasks whose `tags` contains it; `notTag` drops tasks whose `tags`
    contains it. Both ignore case. Each is trimmed, then must match
    `^[A-Za-z0-9][A-Za-z0-9 &/_-]{0,39}$`.
  - `list` is a list name, 1 to 60 characters after trimming, no control
    characters. Rust reads `GET /api/buckets` once for the call, finds the bucket
    whose `name` equals it (case and outer spaces ignored) and keeps tasks with that
    `bucket_id`. An unknown name gives an empty summary, not an error.
  - A bad value is refused before any request. None of the three ever goes into a URL.
  - `due` has one allowed value, `"today"` (anything else is refused before any request): it
    keeps the tasks whose due date, in the PC's local time, is today or earlier (overdue). A
    timed task is compared by its instant, an all-day task (or a bare date) by its date text;
    a task with no due date, or one that cannot be read, is never in it. With `due`, `limit`
    may go up to 60 (20 without it) and the answer gains `dueToday`, the count before the
    limit. The task app's list order is not by due date, so overdue tasks are put first; each
    group keeps the app's order. Every row the page can show can be ticked or opened.
  - "Around the house" is `tag: "home"`. Work is `notTag: "home"` with `due: "today"`.

  The existing `wall2_tasks_next` is unchanged.

### Tags on task rows (Work and Home)

Every task row on Work's Due today and Home's Around the house shows each tag as its icon alone
in a round pill: 26 px across, a 16 px glyph in the tag's colour on a 20 percent tint of it, no
outline and no words, 4 px apart. Pointing at the tags opens one hover card that lists every tag
of the row (its glyph and full name in the tag's colour); tags are not buttons, and a click goes
through to the row. A tag with no colour is the wall's dim grey, and one whose icon is missing
draws the plain tag glyph. The title takes the room the words used to have. A row with no tags
looks as it did. On Home the tags sit after the title against the pill column, which is as wide
as the widest pill in the list (never under 62 px; a timed chore's "4:30 PM" needs about 88 px),
the same on every row so the tags still line up, and a row with no pill keeps the room. The list
measures its pills and sets `--pill-w`; the pill text never wraps or clips.

Where it comes from: `open_tasks` in `wall2_feeds.rs` keeps up to three tags per row, from the
task's own `tags` strings: trimmed, empty ones dropped, duplicates dropped after lower-casing,
the tag the read filtered by (`home` on Home) dropped, and a tag over 40 characters or with a
control character or invisible format character (direction marks and overrides, isolates, zero width characters) dropped.
This display rule is looser than the filter rule above, so tags with
accents or dots show. `wall2_tasks_summary` also reads the task app's tag list (`GET /api/tags`,
the same timeout and size cap), keeps at most 200 entries as name (lower-cased), icon (only a
plain Tabler name, `^[a-z0-9-]{1,64}$`) and colour (only one of the eleven names `teal blue
green pink magenta lime brown slate khaki orange red`), and joins them to the row tags by
lower-cased name. The list is kept in memory for ten minutes, so the two minute task read does
not fetch it again, and a failed read of it (retried after a minute) never fails the tasks read:
the last good list keeps serving for at most an hour from when it was read, after which rows carry
their tags with no icon and no colour until a read works. Nothing else of the tag list reaches the
page; the page only ever gets names, never markup or CSS.

- **Label**: the tag as the owner typed it when it has any capital letter; otherwise title case
  (a capital for the first letter after the start, a space, a slash, a hyphen or an ampersand, so
  "r&d" is "R&D") with two generic acronym rules: a word of exactly two letters is written in
  capitals ("hr" is "HR") unless it is a common word (am an as at be by do go he if in is it me my no
  of oh ok on or so to up us we), which keeps ordinary title case ("to do" is "To Do"), and a word of
  up to five letters with no vowel (a, e, i, o, u, y; "dbx" is "DBX") is written in capitals. There is no table
  of tag names. A tag that reads wrong (a two letter word that is not an acronym, say) can be
  given an exception in `tag_label` later.
- **Colours** (`tagStyle.ts`): the eleven names map to eight hues as the task app does: teal
  `#6cb6e8`, blue `#7f9cff`, green `#5fc98b`, lime and khaki `#b4cc5c`, pink and red `#f08ac0`,
  magenta `#d389e6`, brown and orange `#c49a74`, slate `#9fb0c6`; no colour is the wall's dim
  text. Each is 4.5 or more as 16 px text on its wash (a test holds it); none needed lightening.
- **Icons**: the owner can pick any Tabler outline icon, so the wall carries the whole set as
  data. `vite-plugin-tabler-icons.mjs` turns `@tabler/icons`' `tabler-nodes-outline.json` (a dev
  dependency) into the virtual module `virtual:tabler-icon-data`, a map from icon name to its
  paths, which only `tasks/tagIcons.tsx` imports, only through `import()`. A production build
  therefore emits it as its own chunk, fetched the first time a tag with an icon name is drawn,
  never on the first load (`npm run prod-check` proves the entry chunk does not hold it). The
  glyph is drawn as an inline SVG from React elements (24 by 24 view box, `currentColor`, 2 px,
  round caps and joins); until the chunk has loaded, and for a name it does not hold, the plain
  `tag` glyph shows.

### Network alarm on every place

The rail's Home icon carries a small amber dot, on every place, while the home security
source reports open alerts; Work's agents header (after the slot meter) and Unwind's status
line carry one quiet chip, "1 network alert" or "N network alerts", whose click goes to Home
(`home/AlarmChip.tsx`). Nothing shows while the source is loading, not set up, down after a
good read, or says its scan is stale. Everything reads one shared security poll
(`useSecurityFeed` in `home/useSecurity.ts`): the rail, the chips, Home's network card and
For you, so there is one read every 5 minutes however many are on screen.

### Home round two (shield, house line, mood pages, chores, now playing)

The home app's desk routes (`src-tauri/src/wall2_desk.rs`, base `homeBaseUrl` in
`feeds.json`, answers capped at 64 KB, nothing logged) feed four commands, all limited to
the `wall2` window and run off the main thread: `wall2_desk_house`
(`GET /api/desk/house`: inside temperature from -40 to 140 F, lit rooms, rooms, stale),
`wall2_desk_rooms` (`GET /api/desk/rooms`: at most 24 rooms, ids of 1 to 16 safe
characters, names of 40, and each room's optional `lights` list: at most 32 lights with a safe id, a name of 40, `on`, a whole-percent `brightness` or none and `reachable`, kept only when the field is an array), `wall2_desk_security` (`GET /api/desk/security`: alerts with
id, severity mapped to high, medium or low, text capped at 120, time and age; devices,
blocked, unseen, available, stale) and `wall2_desk_clear_alerts`
(`POST /api/desk/security/alerts/clear`, body exactly `{}`, header `X-Desk-Token`; a
success needs `ok: true` and a whole `cleared` count). The token is typed once in Tools,
Home app, and kept in Windows Credential Manager (`WidgetWall2/home/desk/0`, `src-tauri/src/wall2_desk_token.rs`);
`homeDeskToken` in `feeds.json` is no longer read. Only Rust reads it; it never reaches the page, a log or an error. The page
has no other way to it: the old app's `save_widget_config` and `load_widget_config`
refuse the `wall2` window (only the old app's `main` window calls them) and any key that
is not 1 to 64 letters, digits, `_` or `-`, so no key can name `feeds.json`. The token is
sent only to a loopback address or a tailnet address (`100.64.0.0/10` or a `*.ts.net`
name), over `https` or `http`; with any other base, `https` included, the clear is not
tried and the drawer says "Clear all needs a tailnet or local address". Errors are fixed
words: `not-configured`, `absent` (404, the route is not live yet), `failed`, `stale`,
`not-set-up` (no token), `nothing-to-clear` (409), `forbidden` (403) and
`needs-private-address`. Every part that reads a desk route hides while it answers `absent`.

- **Shield card** (`home/NetworkTile.tsx`, `home/shieldModel.ts`): a ring with one arc
  per open alert (twelve at most, "12+" inside past that), the count inside, the newest
  alert in one line with its shape (amber triangle high, violet diamond medium, open ring
  low). Quiet is a whole mint ring with a check, "All quiet", two fact lines and two doors
  at the right (see "Network and Security card" below). Stale is a grey ring and "as of"
  a time, never mint. Show all (or the newest alert's line, or a click on the card's face) opens the drawer
  (`home/ShieldDrawer.tsx`) with every alert, Open on each and one
  Clear all, which marks every current alert seen in the home app (it has no clear for
  one alert). Clear all clears every alert the home app holds at that moment, including
  any raised after the wall's last read, which the drawer never showed. After it the list
  empties, the drawer closes, the card's heading says "Cleared N alerts" for a few
  seconds and a fresh read follows (a read already out is dropped). While the read is
  stale the drawer's title carries "as of" a time and Clear all says it waits for a fresh
  read. Without a desk token it reads "Clear all: not set up". While the desk route
  is absent the card reads today's `wall2_home_security` and Clear all is hidden.
- **House line** (`home/HouseLine.tsx`): "68° inside. Lights on in two rooms." and a dot
  per room (lit when its lights are on; the name and state on hover), under the weather
  row in the left third (see "Left third" above). Hidden while the routes are absent. The
  "Next" automation line is not built: the home app has no routine schedule yet.
- **Moods** (`home/Moods.tsx`): four large cards; with more, a narrow More card shows
  the next mood peeking, "N more" and dots, and a click or the wheel slides by four.
  Later pages carry a Back arrow, and the last page's More card reads Back. The last
  page shows the last four (the row stops at its end), so no card slot is left empty.
- **Chores** (`home/Chores.tsx`): up to twenty tagged chores, five rows in view (three
  while alerts are open, since the shield card is taller then), a slim scrollbar and the
  wheel with the pointer over the list, and "N more can wait" under it.
- **Sound** (`home/Sound.tsx`): the five plays carry line icons on a colour wash
  (cup, headphones, lamp, moon, laptop). Where reads exactly Office, All Speakers and
  Common Areas, whatever the matching preset is called. Now playing sits at the left: with a Spotify
  track on a house speaker (its device name matches a Sonos speaker or group the Sonos
  read shows playing) the cover, title, artist, where it plays, pause and progress; a
  track on this PC is never shown as the house playing. The position counts on from the
  Spotify read that carries it. Otherwise the play's name or the
  Sonos track, where it plays and pause; with nothing playing, the hour's suggestion. The
  block's layouts (music, the wall's video, both) are described under "Sound on Home".
  Back and next show only when the sound service says it has them.

Dev mocks: `?desk=absent|typical|stale|down` (absent by default), `?alerts=0|1|6|20`,
`?rooms=0|2|4|8`, `?moods=3|7|12`, `?desktoken=none|lan`, and `?spotifyplay=speaker` pairs a
Spotify track with a Sonos speaker. `npm --prefix wall run fit:home` checks the right
column, the drawer, the house area and the mood card widths (`--self-test` breaks each).

### Network and Security card (Home tab, right)

`home/NetworkTile.tsx`, `home/shieldModel.ts` (`shieldFacts`, `severityCounts`, `alertHint`), the card's rules in `styles/home.css`. The card keeps its sizes: 596 by 166 when quiet, not live or not set up, 596 by 250 with alerts open (so Around the house keeps five rows, and three with alerts).

- **Quiet.** The ring (112), the title, "Nothing is open." and two fact lines (16 px, a glyph each) at the left; at the right two doors, 206 wide and 61 high with 12 between: Home security (opens the home app's alarms page; its second line is "N alarms in 24 h" when the live read has one or more, else "Network alarms") and Firewalla (opens its portal; "Devices and rules"). A count that is not live is never shown: the plain words stand then. The busy card's buttons say Security (the shield icon carries the rest, so the label keeps clear of the button's edges) and Firewalla. Each door shows only when the wall has its address (`wall2_links`), the same rule and the same click as before; one door takes the full height. With no door and at least one fact, the facts move to a quiet box at the right, one row each (scan, devices, blocked, alarms); with no door and no fact the text takes the whole width.
- **The fact lines** are drawn only from numbers the home app sent: line one is "Scan 10:24 AM"; line two is "31 devices, 412 blocked" (or whichever of the two exists), or, when it sent neither, "3 alarms in 24 h"; with none of them there is no second line. A fact with no number is never drawn. Hovering a fact says what it is, and "Not live, as of ..." while stale.
- **Alerts open.** The ring (140) with one arc per alert and the count, the title, "3 alerts open, 31 devices at home", the newest alert on one line (its line opens the drawer; long text ends in an ellipsis, the full text and "Show all N open alerts" on hover), the age and the counts by severity ("12 min ago. 1 high, 2 medium."; the age reads "just now", "12 min ago", "3 h ago" or "2 days ago", while the drawer keeps its short "12m"; the counts show only when every open alert is listed and has a severity, so no count is ever short), and a row of equal 50 px buttons: Show all N (filled), Security, Firewalla (the last two only with an address; with neither, Show all stands alone).
- **The title** is one line at 27 px; when it does not fit its column ("Firewall box offline", "Firewall status unknown", "Home app not reachable") it takes two lines at 22 px, the card's box unchanged, and the full title is on hover. The ring's arcs take the alert's severity colour (amber high, violet medium, grey low); an alert whose severity the wall was never told, and every alert past the three the read lists, is a neutral grey, never amber.
- **Not live.** A grey ring, "Nothing was open." (or the alerts as before), the facts dimmed, and the heading's "as of 9:41 AM" (hover: "The home app's last answer"). The scan line is the firewall's own clock (hover: "The firewall's own last scan"), so it can differ from the heading's time. The wall never shows a stale read as live.
- **Not set up, loading, down.** The grey ring and the title (with "Checks again every 5 minutes." when down); no facts, no doors.
- **Could not open** (a door that fails) shows in amber on the heading's right for three seconds.
- Dev stills: `?net=calmbare` (quiet, the home app sent no scan time and no number), `?fw=offline|unknown|unreachable` (the long status titles with doors), `?home=loading`, `?links=security|portal|none` (which doors have an address), `?desk=typical&alerts=0|1|2|3`, `?desk=stale`, `?home=off`. The gallery states and the fit rules (the card's size in each state, 16 px from the card's edge, nothing overlapping, the right side within 24 px of the edge, text 16 px or more, long text ending in an ellipsis; each rule has a break in `--self-test`) are in `wall/scripts/areas/network-card.mjs`.

**Where the alerts come from.** The card reads `GET /api/security?lite=1` every 5 minutes while visible (and the desk route when it answers). The open count follows the home app's own page: an alert whose reviewed request is waiting is hidden; a done request hides it until a newer summary arrives; a failed request hides nothing. The alert rows come from Rust (`top_alerts` in `wall2_feeds.rs`): the visible alerts,
newest first, reading the text from `title`, `message`, `text`, `summary`, `reason` or
`type` (a type slug is turned into words: `abnormal_upload` reads "Abnormal upload"),
the severity from `severity`, `level` or `priority` (mapped to high, medium or
low; amber dot only for high), and the time from an ISO string or epoch seconds or
milliseconds in `ts`, `at`, `time`, `createdAt`, `detectedAt`, `firstSeen` or
`lastSeen`. Text is cleaned of control characters and capped at 120 characters. When
the alerts carry no readable text, the card shows "N open alerts" instead.

- **Green**: "All quiet", or "Up, box online" while alerts are open.
- **Amber**: the scan is stale, the firewall API state is unknown, or the home app
  cannot be reached (a quiet amber line inside the card, never a screen-wide message;
  after a good read the last numbers and rows stay, dimmed).
- **Red**: only when the firewall API is down or the box is offline.
- "Not set up" when there is no address.

Two buttons share the bottom of the card, each half its width and 52 design pixels
tall (see "Pointer and touch" below), shown only when available. **Alarms** opens `homeSecurityUrl` from `feeds.json`.
**Open Firewalla** opens the `portalUrl` from the most recent good security read, and
only when it is `https` on `firewalla.net` or a subdomain. Both open in the default
browser, and Rust does the opening (`wall2_open_link`, kinds `security` and
`portal`); the web view only names the kind and never supplies a URL, and
`capabilities/wall2.json` grants no opener permission. `wall2_links` tells the tile
which buttons to show. A failed open shows "Could not open" for 3 seconds.

Browser dev (`npm run dev`) shows both cards from mocks in `bridge/devMocks/`; the Home
mock also carries the numbers PR 24 will add, so the dev view shows the full card.

## Meet

The Meet tab shows the next meetings from up to two Microsoft 365 calendars for the next 24 hours, a calm countdown to the next one ("In 42 min", "Now, 12 min left", "At 3:30 PM"), and a Join button for Teams links. It makes no sound and flashes nothing; red marks only a call in progress and the Leave key, and the ring turns amber only in the last ten minutes. Cancelled, declined and all-day events are left out, and the same invite on both accounts shows once.

All token and Graph work happens in Rust (`src-tauri/src/wall2_meet/`). The web view sees account states, titles, times, opaque keys and, for the next meetings, names and a cleaned invite text. It never sees a token, an authorization code or a join link: join links stay in Rust behind keys, and the invite text and names, which are outside input, have links, meeting ids, passcodes, phone numbers and addresses removed by fixed rules (see "The wider read, and what it never passes"), a best effort on text that anyone who can send an invitation controls. The content security policy does not change (Graph and login hosts are not allowed in `connect-src`). Every Meet command refuses any window but `wall2`.

### The layout

Meet is one picture, drawn at the stage's own pixels inside `.top` (stage x minus 124, y minus 20), and the frame clock is hidden here because the hero draws the time:

- **The hero** (stage x 124 to 944, `Hero.tsx`; the voted "call key deck"): a status row ("In call, Teams" with a red dot; "Now" with a cyan dot when the meeting has started and no call is sensed; "Next, in 20 min" before it) with the time of day at the right. Under it a left column 300 px wide: the title (40 px on three lines; 32 px on four lines over 50 characters, then an ellipsis), "Called by <person> · <account>" (no company, no address), the amber line about a signed out account (it pushes the ring down), and a 120 px ring (minutes to go with the time range beside it, filling for the last 30 minutes; minutes left as a share of the meeting, "ends 11:30 AM" beside it; past the end, the minutes over in amber under "MIN OVER" and "ended 11:00 AM"; cyan before or with no call sensed, violet in a call, also when joined early, amber with 10 minutes or less left). Before a call the left column ends with "The wall switches to the call by itself when it starts." The invite's words are in the island only. At the right of the hero is a 2 by 4 grid of keys (116 by 112 px, 10 px apart, at stage x 450) with the same eight places before and in a call, so Leave and Mute stay where the hand expects them. Before or between calls the order is Join, Open invite, Copy join info, Open chat, Running late, Do Not Disturb, Camera check, Open in Teams; in a Teams or Zoom call it is Mute, Camera, Share, Leave, Raise hand, Reactions, Chat panel, Open in Teams (Open in Zoom in a Zoom call, Open in browser in a browser call). Join is filled cyan whenever the meeting can be joined (a meeting that is live or within 15 minutes adds a glow) and Open invite shows only when exactly one day event has the same account, start, end and title and Outlook can open it; a key that does not apply leaves its place empty, and a meeting with neither shows "No join link on this meeting" across places 1 and 2. In a call the first four are read from the key library (`teams-mute`, `zoom-leave` and so on) and pressed the way the key deck presses them. Mute never claims a state, because the wall cannot see mute; Camera reads "Camera on" or "Camera off" from the camera signal; Leave is the red key. A call in the browser draws the first four dashed and disabled. Camera check (position 7 before a call, amber) is a working key: it calls `wall2_open_camera`, which opens the Windows Camera app so you can check framing and light before the call. The command takes no arguments, is for the Wall 2 window only (`forbidden` otherwise) and opens only the fixed address `microsoft.windows.camera:` through the opener plugin, so nothing from the page reaches it; any failure answers `failed` and the key says "Camera app not found" for 5 seconds, then shows its label again (dev mock: `?camcheck=missing`). Copy join info, Open chat and Open in Teams (before a call) and Raise hand, Chat panel and Open in Teams or Zoom (in a Teams or Zoom call) are working keys. The three before a call call `wall2_meet_invite_action(key, "copy" | "chat" | "teams")`; the join link, the dial-in number and the conference ID never reach the page and nothing is logged with them. Copy join info puts `Join: <link>` on the clipboard in plain text, then `Dial-in: <number>` and `Conference ID: <id>` when the invite's online meeting carries them (the number is Graph's `tollNumber`, else the first valid `phones[].number`, else the first valid `tollFreeNumbers` entry; either line is copied alone when the other is missing; both strictly checked), and the key says "Copied" for 4 seconds (or "Could not copy"). Open chat builds Microsoft's documented chat deep link `https://teams.microsoft.com/l/chat/<chatId>/conversations` from the Teams thread id inside the join link (`19:meeting_...@thread.v2`, percent encoded after `/l/meetup-join/`) and opens its `msteams://` form, which goes straight to the Teams app, falling back to the `https://` form; a join link without a thread id (the `/meet/` form) answers `unavailable` and the key says "No Teams chat" (any other failure says "Could not open Teams"). Microsoft documents no deep link to a meeting's details, so Open in Teams opens the same meeting chat in the Teams app (the tooltip says so; Join still opens the join screen), and with no chat link brings the Teams window forward, starting Teams (`msteams:`) when no window exists. A meeting with no join link keeps these three dim: Copy join info says the calendar gave no link, the others say they are for Teams meetings. In a call, Raise hand sends the key library's `teams-hand` (Ctrl+Shift+K) or `zoom-hand` (Alt+Y) the way Mute is sent, and says it cannot see whether your hand is up. Chat panel sends `zoom-chat` (Alt+H) in a Zoom call; Teams has no documented shortcut that opens the chat panel (Ctrl+Shift+R only opens the meeting chat from a meeting notification), so in a Teams call it opens the meeting's Teams chat by the same deep link (dim, with a tooltip, in a plain call that has no calendar meeting). While a call is on a joinable meeting the page asks Rust (`wall2_meet_hold_invite`) to keep that meeting's invite, so Chat panel keeps working when an overrunning meeting drops out of the calendar read; Rust lets go when the call ends and at sign-out. Open in Teams and Open in Zoom call `wall2_call_front("teams" | "zoom")`, which brings the app's call window to the front (restored if minimised): the topmost visible window whose title says Meeting (Zoom's is "Zoom Meeting"), else the largest visible window and says "Teams not found" or "Zoom not found" for 4 seconds when there is none. Reactions stays dashed, and in a Teams call its tooltip says Teams has no keyboard shortcut for reactions. Running late and Do Not Disturb are live keys (see Teams actions); when dim they carry `aria-disabled` and `tabIndex` -1 (Tab skips them, a click, Enter or Space does nothing) and their tooltip says why. A call in the browser keeps all four of its later keys dashed too. Dev mocks: `?invite=nochat`, `?invite=fail`, `?front=missing`. None of these keys sends a message, a mail, a reply or a calendar change. While a call is sensed the hero is the call: the meeting that was current when it started (or that began within 10 minutes after), kept until the call ends even when the calendar's end passes and the next read no longer lists it, never a later meeting. With no such meeting (an ad hoc call, or the calendar cannot be read) it is a plain call: "In call, Teams", the time, the keys, the title "Call in progress" and no ring. Under the grid are the people: up to five round initials (four and a "+N" when there are more) with a reply mark (a tick for yes and organizer, "?" for maybe, a dash for no reply), then "N invited" and "4 said yes, 1 maybe"; a person who declined is not drawn. A click on initials opens the person card (`PersonCard.tsx`, the voted P1): a popover anchored at the initials with the name, the reply and, for a person whose `key` is not null, Copy email, Email and Message on Teams, which call `wall2_meet_person_action(key, "copy" | "email" | "teams")` through `bridge/meetBrief.ts` (nothing is sent: they copy, or open a draft or a chat for you to finish). It never shows the address and has no contact card action; a person with no key gets the name, the reply and "No address on the invite". It closes on Escape (the listener exists only while the card is open and does not stop other Escape handlers; focus returns to the initials that opened it), on a click outside, on a second click on the same initials, when the meeting changes and after Email or Message on Teams; the "Copied" line clears when the card closes; a failed action shows one quiet line ("Could not copy", "Could not open email", "Could not open Teams"). Under the people are the Recording chip while a recorder runs and, in a call, the Lights chip (the same chip as on Work, 32 px; a click opens the Studio lights sheet over Meet); before a call a dashed "Lights: later" chip stands in. The key press line and the calendar notice sit under the chips and keep their ellipsis. Every kind of hero shows the recording chip while a recorder runs.
- **The island** (stage x 984 to 1914, `Island.tsx`, `islandModel.ts`): the Sections card. The header is the kind icon, `BRIEF` and a strip (CRM person, company, deal and stage, or the team or group label, or the meeting's own name when the brief has no match). The body is two columns with a divider: at the left **Agenda** (the cleaned invite text, "from the invite") and **Last time** (the newest Krisp note, its preview as up to four bullets, its actions as amber lines and a done one in mint; the date and source at the right; a CRM note is the fallback, marked CRM); at the right **Open threads** (newest mail and chat items), **Files** and **Coming** (people with their reply mark), or **New to you** when no brief item matches them. A done action is one written `[x]`, `Done:`, `(sent ...)` or `(done ...)`. A section with nothing is not drawn; when only one column has content it spans the card with larger agenda text, and when only people exist the people grid fills the card with one quiet line naming what is missing. A source the brief reports as `failed` puts an amber line with Retry in its section; `not-set-up` sources stay quiet. A row with an open key still opens its detail over the card (Back or Escape returns). **Up next:** when the selected meeting has nothing on file (no invite text, nobody else invited, and an empty or not connected brief), the header names the meeting with its time range and `nothing on file`, and the body shows the next meeting today or tomorrow that has anything on file, with its time, people count and its people or Last time. When no later meeting has anything, the **quiet card** shows the title, time, calendar name and `Nothing on file for this one.`. The wall has no event location, so the time range and the calendar name stand in for it. The old invite, people and checklist carousel and the `meet-checklist.txt` first meeting list are gone from the wall (the file on the PC is left alone). Dev knobs: `?meet=blocked|evening|group` and `?brief=team|new|mixed|mailfail|blocked`.
- **The Next card** (stage x 1944 to 2540, y 24 to 510, the one panel at the right edge, as tall as the hero and the island, class `meet-later`): "Next" in a call, "After this" before the hero starts, "Next, back to back" in amber when the meeting after the hero starts from 2 minutes before to 2 minutes after its end, "Next, overlaps" in amber ("Starts before this one ends") when it starts earlier; the meeting after the hero (title, time range and account, then ONE row: "Leave by 11:40 AM" (in a call ", 10 min after this", or amber ", before this ends") when the leave signal is for it, otherwise Join with the amber line when it applies), then "Later" with at most two one-liners and "+5 more today, the last ends 7:00 PM". "N more today" and the latest end count today's meetings only, from the day feed the hero reads (the larger of it and the next read), with no cap; a meeting tomorrow is never called today (its one-liner reads "Tomorrow 9 AM"). With nothing after the hero it says "Nothing else today" and keeps its place.

Every state keeps its words and fills its place: not set up, loading, a failed read, no calendar readable (the last known meeting dimmed with "as of", or "Calendar not available" with Read again), and nothing scheduled ("Nothing scheduled in the next 24 hours").

### The wider read, and what it never passes

The next-meetings read (not the day read) also selects `organizer`, `attendees` and `bodyPreview`, and `MeetingOut` gains `details: { calledBy, people: [{ name, reply }], peopleMore, invite } | null`. The rules are in `graph.rs` (`shape_details`, `clean_name`, `clean_invite`), each with a unit test on invented data:

- Names only: an address leaves Rust only through `wall2_meet_person_address` (see "Person actions"). A name that holds `@`, `://` or `www.`, or is one bare host or domain, is treated as no name, and a trailing bracketed part (a company in brackets) is removed. Control and invisible format characters are dealt with first, whitespace is collapsed, and names stop at 60 characters. The organizer is matched to the attendee list by identity (the address, in Rust, never sent) before the 20 cap, so they are listed once. At most 20 people are listed; the rest, and every person with no usable name, are counted in `peopleMore`. A reply is `yes`, `maybe`, `no`, `none` or `organizer`.
- `invite` is `bodyPreview` cleaned as a best effort on text that anyone who can send an invitation controls; it removes join links, meeting ids, passcodes, phone numbers and addresses by these fixed rules, and a service or wording they do not know could still let something through. Each line is normalized first (control and invisible format characters, whitespace collapsed), then the text is cut before the first line that holds a run of 8 or more underscores or one of: "microsoft teams", "join on your computer", "join zoom", "google meet", "webex", "meeting id", "meeting-id", "meeting number", "conference id", "access code", "kenncode", "code secret", "passcode", "password", "pin:", "join by phone", "dial in", "dial-in" and the Google divider (not case sensitive); and before the first line or sentence with 9 or more digits once spaces, hyphens and round brackets are taken out. Then every word that holds `://`, `www.` or `@`, starts `tel:`, `sip:`, `mailto:` or `callto:`, is shaped like a host or a host with a path (a dot followed by two letters), or has 5 or more digits is removed; whitespace is collapsed and the text stops at 400 characters. Nothing left is `null`. Tests on invented Teams, Zoom (also German), Google Meet and Webex invites, scheme-less links, hidden characters inside `://` and `www.`, and tab-split markers check the final serialized `details`.
- `Candidate`'s debug output hides the details, and nothing about them is logged.
- If Graph refuses the wider fields (403), the same read is asked again once with the plain fields and `details` is `null` for every meeting; the hero and island then show what the calendar gives.

### Switching by itself

`meet/autoSwitch.ts`, started from `App.tsx`: when a call goes from none to a call and the place is Work, Home, Unwind, Shelf or Meet and the page is visible, the wall opens Meet once for that call. It never switches from On Air (a show is running) or Zen, never twice for one call, and never switches back when the call ends. A call that starts while the page is hidden opens Meet once, when the page becomes visible while that call is still on (the same place rules apply then).

### Dev knobs

`?meet=before|known|new|bare|stale|over|clash|heavy|signin-fault` (`devMocks/meet.ts`; the mock people carry opaque person keys, except one invented guest with none, so the person card shows both cases; `heavy` is in `gallery.ts` with its details from `meet.ts`): `before` has the next meeting 20 minutes away, `known` and `new` a meeting under way with details, `bare` a live meeting with no details, `stale` reads once and then no account answers, `heavy` is the busy day with a long title and 14 people. `over` is a meeting that ended 12 minutes ago (with `call=teams&callsince=-70`, a call that began 70 minutes ago); `clash` has the next meeting start 10 minutes before the hero ends. `?mtitle=long` gives the hero meeting a 206 character title. Use them with `call=teams|zoom|browser`, `camera=1`, `rec=1` and `leave=100` (before) or `leave=60` (known, new) for the "Leave by" line. The gallery states and fit rules of this layout are in `scripts/areas/meet-layout.mjs`: the hero's grid must sit inside the hero with nothing overlapping, text 16 px or more, keys 112 px tall and at least 96 wide, the ring 120 px. Gallery states cover before a call, in a call, a browser call, a plain call, a Zoom call, the amber signed-out line, and the person card open (with an address, and with none).

### Setting it up: `meet.json`

Create `meet.json` next to `feeds.json` in Ridgeline's app config directory (`%APPDATA%\com.havens-consulting.widget-wall2\`). It holds no secrets:

```json
{
  "openIn": "desktop",
  "accounts": [
    { "id": "work", "label": "Work", "clientId": "00000000-0000-0000-0000-000000000000" },
    { "id": "second", "label": "Second", "clientId": "00000000-0000-0000-0000-000000000000", "tenant": "common" }
  ]
}
```

- At most two accounts. `id` is 1 to 16 characters of `a-z` and `0-9`, unique. `label` is 1 to 16 printable characters. `clientId` is the application (client) ID of an app registration. `tenant` is optional: `common` (default), `organizations`, `consumers` or a tenant GUID.
- `openIn` is optional. `desktop` is the default and uses classic Outlook when it is usable. `browser` always uses the event's web link. An unknown value keeps the desktop default and is reported in the Tools drawer.
- A missing file shows "Not set up". A file that fails these rules also shows "Not set up" with a note; the native side reports `invalid-config` and never echoes the file.

### Sign in and sign out

Open Tools (the rail button at the bottom, on any place), then "Sign in" on an account under Accounts. Ridgeline opens the system browser at the Microsoft sign-in page and waits up to 5 minutes on a loopback listener (`127.0.0.1`, a random port). The sign-in uses PKCE (S256) and a random `state`; the listener answers 404 to any other path and 400 to a callback whose `state` is wrong or missing (and keeps waiting), and it closes after the first valid callback, a failed or denied answer, a cancel, or the 5 minute limit. The redirect is `http://localhost:<port>/auth-callback.html`; Microsoft ignores the port for `localhost` redirects, so the registrations the old app already uses accept it. If the browser shows AADSTS50011 (reply URL mismatch), add `http://localhost/auth-callback.html` under "Mobile and desktop applications" in that app registration.

The sign-in asks for `offline_access`, `Calendars.Read`, `Contacts.Read` and `MailboxSettings.Read` (all read-only; `Contacts.Read` only for the saved-contact lookup under "Person actions", `MailboxSettings.Read` only so the wall can read the list of Outlook categories and the colour picked for each, see "Outlook category colours"). The silent calendar refresh asks for `offline_access` and `Calendars.Read` alone (plus `MailboxSettings.Read` once that sign-in granted it), so a sign-in made before the newer permissions were added keeps its calendar working; it simply shows no contact action and no colours until signed in again. After the first sign-in Ridgeline refreshes silently. "Sign out" deletes the stored token and the cached access token on this machine; it does not call Microsoft. "Cancel" ends a waiting sign-in. A sign-in that Microsoft rejects later (`invalid_grant`, or another refusal such as `consent_required`) shows "Sign in needed". Closing Tools during a sign-in cancels it. If one account is unavailable, its last meetings and Join buttons stay (with "updated N min ago") until it answers again.


### Outlook category colours

An event that has an Outlook category is drawn in that category's colour, on the ribbon chips and the Day drawer tiles; an event with no category, or one whose category has no colour (`none`), stays purple, and a livestream stays pink. The wall never writes to Outlook and never edits a category.

- **The look.** A coloured chip or tile has a 6 px bar in the full colour on the left and a light tint behind the words (16 percent upcoming, 30 percent under way; the edge at 34 and 70 percent). A past event, coloured or plain, is a grey wash (`PAST` in `tones.ts`, matched in `ribbon.css`) that keeps its colour only on the bar, at 80 percent; a past chip is never faded as a whole. A livestream with a category stays pink and carries a 10 px dot in the category colour (`--tone-dot`; not on a chip too narrow for its title), and its hover card names the category. The Join button on a tile keeps its dark wash. Day drawer tile text is 16 px (title, time line and Join); no tile is drawn under 24 px high, and a short event takes its lane for as long as it is drawn, so it sits beside the tile that follows, never under it. The now line stops short of a tile whose title and time it would cross (the first 30 px of an event under way) and starts again after it.

- **What it reads.** The `categories` of each event (names; part of `Calendars.Read`) and, once per account, the master category list from `GET /me/outlook/masterCategories` (display name and preset colour, `preset0` to `preset24`; needs `MailboxSettings.Read`). The preset to colour names are the ones in the Graph "outlookCategory resource type" table. The list is read again every 30 minutes and after a sign-in; a failed read keeps the last good list, waits 5 minutes, and never fails the calendar read. At most 100 categories are kept, names are cut at 64 characters with control and direction characters removed, and no category name is written to the log.
- **What the web view gets.** Per event, at most one category: its cleaned name and one of the 25 fixed tokens. Never a colour string from Microsoft. The hover card and the accessible name add "Category: name", so colour is never the only signal. Every text on a chip or tile, coloured or plain, keeps at least 4.5 to 1 against its own fill, in the upcoming, under-the-needle and past states and at the hover lift (`wall/src/ribbon/tones.ts`; `fit-check` measures it in the page, with self-test breaks for the bar, the dot, plain past chips, overlapping tiles, small text, the now line and the Tools line).
- **The one new sign-in.** Accounts signed in before this version keep working with no action: a refresh asks only for the scopes that sign-in was granted (the identity platform allows a refresh only for scopes already consented to), recorded per account at sign-in from the token reply. Such an account shows "No colours yet" in Tools (the line has 125 px, and fit-check holds it whole) with the hover "Sign in again to show Outlook colours"; its events stay purple until you sign out and sign in once more and accept the extra read-only permission. If the person declines the extra permission, or the sign-in answers with a consent error, the wall offers the same sign-in once more without `MailboxSettings.Read` (calendar and contacts only), so the calendar still works (without colours). A plain cancel, a time-out or any other failure opens nothing more. If an admin withdraws the permission later, a refresh or a colour read that is refused drops the account to calendar-only (Tools says so) instead of signing it out.
- **Where the record lives.** Next to the refresh token, in Credential Manager, target `WidgetWall2/meet/<id>.scope/<n>`; sign-out removes it.

### Where the token lives

The refresh token is kept in Windows Credential Manager (Windows Credentials, Generic), target `WidgetWall2/meet/<id>/<n>`, user name `wall2`. A generic credential holds at most 2560 bytes, so a long token is split over up to four entries (`/0`, `/1`, and so on). Credential Manager protects them per Windows user. Access tokens are kept in memory only and are never written anywhere.

### Day feed

`wall2_meet_day` returns today's and tomorrow's events for the day ribbon and Unwind's
Tomorrow: from local midnight to the local midnight that ends tomorrow (found by local
date, so a 23 or 25 hour day on a clock change is right), past events included, up to 40
merged across both accounts, earliest first. The ribbon draws only today's. Each event has `key`, `accountId`, `title`, `start`, `end`, `canJoin`, `canOpen` and
`isLive`, with the same rules as the next-meetings read (no people and no invite text:
the day read keeps the plain `$select`; cancelled, declined and all-day events left out; the same invite on both
accounts once; join links behind keys). `isLive` is true when the subject starts with
"Livestream". Day keys start with `d` and live in their own map, so a day read never
invalidates a Join key from the next-meetings read. An unavailable account adds no
events to the day view (there is no "updated N min ago" copy here).

### Join links

Join opens only a Teams meeting link: `https` with no user name, password or port other than 443, host exactly `teams.microsoft.com` or `teams.live.com`, a path starting `/l/meetup-join/` or `/meet/`, and at most 2048 characters. Anything else (Zoom, Google Meet, a Safe Links wrapper, an unknown Teams format) shows no Join button. The link stays in Rust behind a key like `3-1`; the web view passes only the key, and Rust checks the rules again before opening it in the system browser. The Ridgeline capability has no opener permission.

### Opening an event in Outlook

The day read selects Graph's `webLink` and asks for the `Binary 0x0FFF` legacy extended property for each event. That property is decoded only when it is standard base64 containing 20 to 512 bytes, then kept as uppercase hex in Rust. Both values stay behind the same day key, are cleared with the day keys on every day read, and are dropped for an account at sign-out. The web view gets only `canOpen: true`. If Graph refuses the extended property request with status 400 or 501, Ridgeline retries once without it so the calendar still works.

With `openIn` set to `desktop` or omitted, `wall2_open_event(key)` first looks for classic Outlook in its registered Windows application path. The path must be absolute, no longer than 260 characters, name `OUTLOOK.EXE`, contain no quote or control character, and exist as a file. When Windows says the new Outlook is selected, classic Outlook is not used. An event with a valid entry id starts that fixed executable directly with the two arguments `/select` and `outlook:<HEX>`. An event without an entry id starts it with `/select` and `outlook:calendar`. No shell or joined command line is used. If Outlook is unavailable, process start fails, or `openIn` is `browser`, Ridgeline checks the stored web link again (`https`, no user name or password, no port other than 443, at most 4096 characters, and an exact allowed Outlook host) and opens it with the default handler. The page supplies only the opaque day key, and nothing about the entry id is sent to the page or logged.

A meeting click (Day drawer tile, ribbon chip, `event:open-next`) opens the new Outlook app on its Calendar when the new Outlook is in use (checked in this order, stopping at the first yes, only when desktop opening is on, and cached for 60 seconds: the mailto default app ProgId is the new Outlook, the `UseNewOutlook` toggle is 1, or an `olk.exe` process is running by name; the process alone is enough, because new Outlook started directly sets neither registry value), by bringing its open window forward instead of starting a new one (a window titled Calendar is only raised; otherwise the topmost `olk.exe` window is brought forward first (restored if minimised, because a covered or minimised Chromium window reports its items offscreen), then its visible item named Calendar (found with one search of the Outlook window for that name, ignoring case, then compared again trimmed; a Button, TabItem, ListItem, Hyperlink or MenuItem whose left edge is within 120 px of the window's left edge, so only the navigation rail qualifies and a Calendar control inside a page is never pressed; a Button or TabItem is preferred, then the leftmost; when none passes nothing is pressed) is pressed through UI Automation (no key; the first of these that works: Invoke, Toggle, SelectionItem Select, the legacy default action. Outlook's web content can ignore a synthetic press, so the window title is then watched for up to 400 ms for the word Calendar. If it shows, nothing more is sent. If it does not (the title must start with `Calendar - `, the module name then a separator, not a bare `Calendar`), Ridgeline makes one real mouse click on the centre of the item, only when all of these hold: the search gate is still active and the click deadline (about 4.6 seconds after the search started, so the caller's 5 second wait is not outrun) has not passed, no mouse button (left, right, middle) and no Ctrl, Shift, Alt or Windows key is held, the process is per-monitor DPI aware, the item's rectangle and the window's rectangle are known, the click point (the item's centre) lies inside the Outlook window and inside the item, its x is within 120 px of the window's left edge (so a wide item whose centre is past the rail is never clicked), Outlook is the foreground window, and the window under that point has the Outlook window as its root. The gate and the clock are checked again after each rectangle read and again immediately before the click; the button and key checks run again then too, and nothing is clicked if any one fails. The click is one `SendInput` batch (absolute move, button down, button up, each carrying the point), so the pointer cannot be elsewhere when the button goes down. If only the down went in, a release is sent. The pointer is then put back where it was, but only if it is still at the clicked point (a pointer the person moved is left alone). When the caller gives up, the gate is closed even if a press had started, so no click follows. Coordinates are physical pixels; Ridgeline runs per-monitor DPI aware, so UI Automation, the window rectangle and the mouse input agree. A Toggle press is used only on an item that reads Off; otherwise the SelectionItem Select is tried. The title is watched again for 400 ms after the click. The foreground is checked again afterwards and the raise repeated if Outlook is not in front), on its own thread with a 4 second cap and retries; when the cap passes, the search thread can press nothing more, except a press that had already started, which is treated as done (no Ctrl+2 follows), and only one search thread runs at a time: a click that arrives while an earlier one is still alive only raises the window (route `busy` in the log); each click writes one line of fixed words and numbers to `%LOCALAPPDATA%\com.havens-consulting.widget-wall2\logs\wall2-outlook.log` (phase milliseconds, attempts, timed out, minimised, and per element named Calendar its control type id, offscreen, width, height and left, then the same five for the element that was pressed, the pattern (`invoke`, `toggle`, `select`, `default-action` or `none`), `verify` (`title` when the title showed Calendar, else `none`), `click` (0 or 1, a real click was sent), `click_skip` (why none was sent: `title-ok`, `late`, `abandoned`, `no-rect`, `no-window`, `outside-window`, `outside-rail`, `not-foreground`, `other-window`, `no-screen`, `no-cursor`, `send-failed`, `partial-send`, `button-held`, `modifier-held`, `dpi-unaware`; `none` when a click went in, or `restore-failed` when it did but the pointer could not be put back), `title_cal` and `title_cal_click` (0 or 1, the title showed Calendar after the press and after the click), and the route; never a title or subject); if that fails, Ctrl+2 is probed with `RegisterHotKey` and sent, through the same checks and send guard as a key, only when no other program holds it, else the window is only raised and no key is sent, because a global hotkey such as a screen annotation tool can take Ctrl+2; the probe cannot see hotkeys made with a keyboard hook, and a failed release of the probe counts as held), and by opening the fixed `outlookcal:` scheme only when no `olk.exe` main window exists. Once a window was found a click never falls through to `outlookcal:` (that would open a second Outlook window), even when a check refuses or the window cannot be brought forward: then no key is sent and raising is best effort. The Ctrl+2 goes only to the main window, only after it passes the same target checks and send guard and is confirmed in front. A window that `outlookcal:` opens is waited for (up to about 6 seconds) and moved to where Outlook normally sits: the frame of another open, non-maximised `olk.exe` window, else the left third of the work area of the largest monitor (a maximised window is restored first, and the DWM frame bounds are honoured, as in Arrange). Outlook's zone from the Arrange feature is not consulted. If that fails it falls through to classic Outlook, then the web link. Classic Outlook keeps the `/select` behavior when it is the one in use. The new Outlook ProgId value (`AppXbx2ce4vcxjdhff3d1ms66qqzk12zn827`) and the `outlookcal:` scheme are unverified until tested on the PC.

New Outlook has no documented way to open one existing meeting, so the meeting itself is not selected, only the Calendar is shown. The window title is read in Rust only to compare it with the word Calendar (an English UI is assumed; any other title takes the button path), and the Ctrl+2 fallback assumes New Outlook's default shortcut set. The Tools drawer reports where clicks go: "new Outlook, on Calendar" (`new-outlook-calendar`, checked first, the same decision the click uses), "Outlook on this PC" (classic), or the browser. These behaviors have not been verified against live Graph and Outlook: whether the calendar read returns the item id, what item id it returns for one occurrence of a recurring meeting, whether a second account's mailbox opens from the same Outlook profile, whether current classic Outlook builds honor `/select outlook:<HEX>`, registry discovery across 64-bit and 32-bit views, new Outlook detection, process launch, and fallback behavior. Outlook shows its own error box when it cannot find an item, and Ridgeline cannot detect that result. Use `"openIn": "browser"` to opt out.

### Teams actions (Running late)

The Running late key on a meeting card posts one fixed sentence, "Running about 5, 10 or 15 minutes late.", into that
meeting's own Teams chat, as the signed-in user.

- **Config.** The Work account in `meet.json` gets two more keys: `teamsClientId` (a second Microsoft app, never the
  calendar app) and `teamsTenant` (`organizations`, a tenant id or a domain; it follows the account's own tenant when
  left out). The calendar app never gets a write permission. No account with a `teamsClientId` means no Teams actions.
- **Consent.** Tools shows a "Teams actions, <account label>" row: Allow opens one Microsoft consent page in the
  browser, Remove deletes the saved permission. The refresh token lives in its own Credential Manager entry
  (`WidgetWall2/teams/<account id>/<n>`). Signing out of the account removes it too.
- **Same person.** After the code is redeemed, the Teams token's tenant and user (object id, else sign-in name) must
  match the calendar account's. A different account stores nothing and the row says "Signed in as a different
  account". The same check runs before every post.
- **Remove wins.** Remove and sign-out move a per-account counter; a refresh or consent that started earlier saves
  nothing, and a post checks the counter right before it is sent.
- **What it posts, and when.** Only the three fixed sentences, only into a Teams meeting you organised or accepted,
  once per press with no retry, and at most once a minute per chat (a short and a classic link to one chat share the
  guard). Rust builds the text, finds the chat and owns every link and id; the page sends the meeting key and the minutes.
- **Finding the chat.** A classic join link holds the chat's thread id. A short link (`teams.microsoft.com/meet/...`) is
  looked up by meeting id, and only when that answer is empty, once more by the rebuilt link. Anything else (several
  meetings, a link that does not check out or names another host, a meeting that contradicts the link, a 403) is refused
  with "Can't post here" and no Open chat button. A 401 says "Could not post". Short links to meetings you did not
  organise cannot be looked up, so the key refuses them; this is a known limit.
- **Dim states.** The key is dashed with a tooltip that says why: not a Teams meeting, not a Work account, invite not
  accepted, or Teams actions not allowed yet.
- **Accepted risk.** A classic join link's thread id comes from the invite and the lookup does not confirm it (the lookup
  only returns meetings you organised). A sender could therefore aim the fixed sentence at another meeting chat you are
  in. The text is fixed and one of three, so nothing but a lateness note can be sent. This is accepted.
- **Logs.** Only fixed words and numbers (`late sent 10`, `late cant-post 403`, `token save-failed`). Never an address,
  a link, a thread id, a token or the message.
- **Do Not Disturb.** The Do Not Disturb key uses the same Teams app and the same consent (the Presence permission is
  granted with the rest). A press sets your Teams status to Do Not Disturb until the meeting's scheduled end (Rust reads
  the end from its own meeting data, rounds up to whole minutes, and clamps to 5 to 1440 minutes); a second press clears
  it (`clearUserPreferredPresence`). Only `/me/presence` is used; a refusal is "Could not change DND", never a retry or a
  `/users/{id}` call. The wall clears only a Do Not Disturb it set, as the person signed in now: it keeps one record per
  account, `{account, until, a one-way hash of the Teams token's tenant and user}`, in memory and in `meet-dnd.json` in
  the app config folder (no secret, no raw id, no address; the file is written through a temp file and a rename). It
  clears only while the record is in the future, its hash matches the identity signed in now, and presence still reads
  Do Not Disturb. Sign-out and Remove Teams actions delete that account's record, so a different person who signs in
  under the same account never inherits it; a record set as someone else is dropped. Otherwise the key reads "DND on
  (set in Teams)", is dim and does nothing. Pressing Off when presence is not Do Not Disturb answers off and drops the
  record; a stale record is dropped. The same identity check, per-account counter (Remove wins) and no-retry post
  as Running late apply, and a second press while one runs is `busy`. The page sees one word per meeting
  (`teams.dnd`: `off`, `on-wall` with `dndUntil`, `on-elsewhere`, `not-work`, `not-allowed`) and the key reads presence
  once per meeting key (`wall2_meet_dnd_read`, sends nothing). The pressed key lights and says "DND until 3:30 PM". Dim
  tooltips: "Work account meetings only", "Allow Teams actions in Tools". Dev mocks: `?dnd=off|wall|elsewhere|notallowed|notwork`,
  `?dndpost=failed|slow`. Logs: `teams dnd <word> <status>` only.

### Refresh

The list is read when Meet opens and every 5 minutes while Meet is the active place and the window is visible. The countdown ticks every 30 seconds from the last list. A failed read keeps the last list and shows "updated N min ago". When a read leaves an account unavailable, Meet reads again after 30 seconds, then after 60 seconds, then goes back to the 5 minute cadence; the fast retries stop when Meet is hidden, and Try again does not use them up. The calendar read asks for at most 50 events in the next 24 hours and ignores paging (50 is plenty for a day). It selects only the subject, times, response, join link, invite id, web link and the `Binary 0x0FFF` extended property, the next-meetings read also asks for the organizer, the attendees and `bodyPreview` (see "The wider read" below), and the day read never does.

### Why an account is unavailable

An account row in Tools shows one plain line ("Microsoft is not answering", "Network problem", "Signed out", "Sign-in expired") and, for a failing account, when it checks next as a relative time ("checking again in 2 min"). The code (one of the fixed shapes below, with a plain reading) and the exact time of the last try are in the row's tooltip, never on its face. A failing row has Try again; a signed-out or expired account has the cyan Sign in. Meet itself shows only one amber line under the hero's title ("Second calendar signed out. Open Tools"), whose link opens Tools with Accounts ringed for 2 seconds. When one account is read and another is not, the Next card (when nothing follows the hero) says "Nothing else on <account>" with a dim line for the other ("<account> not read since 9:40 AM", "is signed out", "is being checked" while it is still being read), and the hero says "may be out of date" whenever any account is not read yet or not fresh. The Next card says "Nothing else today" only when every account was read fresh. "checking again in N min" counts to the real next read: the earlier of the next fast retry and the next 5 minute poll. The last known meetings are kept per account and only for an account whose read failed; signing an account out (or its sign-in expiring) drops its meetings at once. When every account fails, the last known meeting stays as the hero, dimmed, with its time range and "as of <time>" (no countdown, no ring, no keys); a "Calendar not available" block (with the last good read and the link to Tools) shows only when there is no last known meeting. Join is filled only for a meeting that is live or starts within 15 minutes; every other Join is quiet and outlined. When Meet is not set up it says "Calendar is not connected yet." with "Setup steps are in the Ridgeline README, section Meet." under it. A code has one of these fixed shapes and nothing else:

| Code | Meaning | Shown as |
| --- | --- | --- |
| `graph-<status>` | Graph answered with that HTTP status and a JSON body with no usable error code | 403 "Calendar refused the request", 400 "Calendar did not understand the request", 429 and 5xx "Microsoft is busy", 401 "Calendar did not accept the sign-in", other "Calendar could not be read" |
| `graph-<status>-<code>` | The same, plus Graph's `error.code` when it matches `^[A-Za-z][A-Za-z0-9_]{0,39}$` | the same words as its status |
| `graph-network` | Transport error (no connection, refused, a read that timed out) | "No connection to Microsoft" |
| `graph-timeout` | The read's 12 second budget ran out before Graph could be asked or asked again | "Microsoft did not answer in time" |
| `graph-body` | A reply that could not be read: a 2xx body too large or not JSON, or an error body over 16 KB, not JSON or cut short | "Calendar sent a reply that could not be read" |
| `token-<status>` | HTTP status of the token endpoint, on a refresh or on the first redemption after the browser callback | "Sign-in was not accepted" |
| `token-<status>-<n>` | The same, plus the first number of `error_codes` (digits only, at most seven), for example `token-400-9002327` | "Sign-in was not accepted" |
| `token-network` | The token endpoint could not be reached (the log line says `host=login` and the class) | "No connection to Microsoft" |
| `store-write` | Credential Manager refused to save the sign-in | "Could not save the sign-in on this PC" |
| `store-read` | Credential Manager could not be read (anything but "not found"); nothing is deleted or overwritten | "Could not save the sign-in on this PC" |

An error body is read up to 16 KB (one more byte is read to tell that it was too big), and only to find `error.code` or `error_codes`. A code that fails the check is dropped and only the status stays. A failed first redemption (the browser said "Signed in" but the token step failed) shows the same kind of code in the notice under Accounts.

### Reading Meet: limits, retries, parallel accounts

- **Timeouts.** Every token and Graph request connects within 2 seconds per address (the client tries a host's addresses one after another, each with the whole connect timeout, so a dead IPv6 route used to eat 5 seconds before IPv4 was tried), waits at most 10 seconds for a read and stops at 12 seconds in all. One read has one absolute 12 second deadline that covers everything in it: the wait for the account's turn, the token request (its timeout is what remains), each Graph attempt, the retry waits and the refresh after a 401. A read that reaches the deadline while waiting for its turn answers `graph-timeout` and starts no token request. Only one read per account runs at a time; a second one for the same account waits for the first or gives up at its own deadline.
- **Retries.** A Graph 429, 503 or 504 is tried again, up to twice more (three attempts), after 0.5 s then 1 s, or after the `Retry-After` header (whole seconds or an HTTP date, never negative, at most 5 seconds), and only when the wait still fits in the budget. Nothing else is retried: not a 500, 502, 4xx, a network failure or a reply that cannot be read. A 401 refreshes the token once and asks once more, as before.
- **Accounts do not wait for each other.** The accounts are read at the same time. The Meet screen asks `wall2_meet_next` three ways: `{ peek: true }` (no network: the accounts and their last known state, "checking" before the first read), then `{ only: "<id>" }` once per account, in parallel; each answer is shown the moment it arrives, and an answer with a lower `seq` than one already shown is dropped. With no arguments (the Work Next block) every account is read in parallel and the newest answer is returned. `wall2_meet_day` reads its accounts in parallel the same way.
- **The screen's limit.** Meet leaves "Loading meetings" as soon as the peek answers, and an account that has not answered within 12 seconds shows "Microsoft is not answering" with Try again and the time of the try.
- **Quiet lines.** When no account can be read (all signed out, needing sign in or not answering) the Work Next block and the day ribbon's calendar row say "Calendar not available" instead of showing nothing, and Meet says it in its main card.

### The calendarView request

One request per account per read, `GET https://graph.microsoft.com/v1.0/me/calendarView` with these query options and no others:

| Option | Value |
| --- | --- |
| `startDateTime` | UTC with a `Z`, for example `2026-11-12T17:00:00Z` (URL encoded) |
| `endDateTime` | UTC with a `Z`: 24 hours later for the next-meetings read; the end of tomorrow for the day read (at most 49 hours) |
| `$select` | `subject,start,end,isAllDay,isCancelled,responseStatus,onlineMeeting,onlineMeetingUrl,iCalUId,webLink` for the day read; the next-meetings read adds `organizer,attendees,bodyPreview` (`SELECT_DETAILS` in `graph.rs`) |
| `$orderby` | `start/dateTime` |
| `$top` | `50` |

Headers: `Authorization: Bearer <token>`, `Prefer: outlook.timezone="UTC"`, `Accept: application/json`, `client-request-id: <a fresh GUID per attempt>` and `return-client-request-id: true`. There is no `$filter`, no `$skip`, no `$expand`, and cancelled, declined and all-day events are dropped in Rust. A unit test pins the exact URL and the option names.

### The Meet log: `wall2-meet.log`

Ridgeline writes `wall2-meet.log` in the app log directory (Tauri's `app_log_dir`, `%LOCALAPPDATA%\com.havens-consulting.widget-wall2\logs\`, the same folder as `wall2-placement.log`). It is cleared at every launch and capped at 64 KB, and a write failure is ignored. A line is written each time an account's state or reason changes, and also for every failed Graph call (so a repeat failure can be traced):

```
2026-11-12T17:00:00Z hc start ok none
2026-11-12T17:05:00Z hc ok unavailable graph-403-ErrorAccessDenied req=next host=graph status=403 net=none af=unknown code=ErrorAccessDenied inner=none request-id=<guid> client-request-id=<guid> attempt=1 ms=412 phase=none resolved=0 dns-ms=none v4=none v6=none
```

The first five fields are the UTC time, the account `id` from `meet.json`, the old state, the new state and the reason code (`none` when there is none). A Graph failure adds, in this order: `req` (`next` or `day`), `host` (`graph`, or `login` for the token request), `status` (the HTTP status, or `network` when no reply came), `net` (for a network failure its class: `dns`, `connect`, `timeout`, `reset` or `other`, taken from the error kinds and never from error text; `none` otherwise), `af` (the address families the lookup returned: `v4`, `v6`, `both`, or `unknown` when no lookup was seen), `code` and `inner` (Graph's error code and inner error code, `none` when absent or not a plain name), `request-id` and `client-request-id` (Graph's response headers, `none` when absent or not a plain id), `attempt` (which try, 1 to 3) and `ms` (milliseconds since the read began, not counting the probe below). A failed call ends with five more fixed fields: `phase` (`dns`, `connect`, `tls`, `post-connect`, `headers`, `body`, `body-size` or `none`), `resolved` (how many addresses the lookup returned, not how many were tried), `dns-ms` (the lookup's time, or `none`), and `v4` and `v6` (`none`, `skip`, `ok<ms>` or `fail<ms>`: a one second raw TCP connect to the first address of each family, run after a failure and not repeated for that host until a call to it has succeeded or ten minutes have passed, shown as `skip` in between). `post-connect` means the connection was made but the TLS handshake, the request send or the wait for headers failed; the client cannot tell these apart, and a finer probe is the next step only if the owner's log shows it. `body-size` is a reply over the size cap, not a network fault. A line is cut at 400 characters. The states are `start`, `ok`, `signed-out`, `needs-sign-in`, `unavailable`, `signed-in` and `sign-in-failed`.

### What is never logged

The Meet module has no `println!`, `eprintln!` or `dbg!`, and the only file it writes is `wall2-meet.log` above. Tokens, codes, `state`, the verifier, query strings, URLs, email addresses, names, meeting subjects and HTTP bodies never reach a log (a failed Graph call adds only the status, Graph's error code names, the two request ids, the attempt number and the elapsed time, each checked against a plain character set), a reason code or an error text. Every failure maps to a fixed string (`not-configured`, `invalid-config`, `busy`, `cancelled`, `timed-out`, `denied`, `failed`, `gone`, `forbidden`) or to one of the reason codes above, which are built only from numbers and a checked `error.code`.

### The brief (plumbing)

The meeting brief is shown on the Meet island: the Sections card (`wall/src/meet/Island.tsx`) draws what the brief found for the meeting, and the key is saved with Connect on the island's "Meeting brief not connected" line (see "Where it is typed" below). The card has no ask field of its own: questions go to Ask anything in the right panel (see "Ask anything" below). The Rust side's files: `src-tauri/src/wall2_meet/brief.rs` and `brief_token.rs`; the typed wrappers are in `wall/src/bridge/meetBrief.ts`, with invented answers in `wall/src/bridge/devMocks/meetBrief.ts`. The guarantees above hold: no token or URL ever reaches the web view and no brief answer carries an address, every command refuses any window but `wall2`, and nothing is logged.

- **Config keys** (in `feeds.json`, the file `omniHelperUrl` is in). `briefHelperUrl` is required for the brief; a missing one answers `not-configured`, a bad one `invalid-config`. It must be `https`, with a host that ends in `.ts.net` and has at least one label before it, an explicit port from 1 to 65535, and nothing after that but an optional `/`: no other path, query, fragment or user name. This is its own check, not `token_may_go_to`, which lets a token go to any https host. `hubspotPortalId` (optional) is digits, as a string or a number. `briefFileHosts` (optional) is a list of exact hostnames (at most 20); a bad entry is `invalid-config`. Without a portal id there are no HubSpot links; without file hosts there are no file links.
- **The token.** Typed once and kept in Credential Manager at `WidgetWall2/brief/token/0`. The Meet accounts live at `WidgetWall2/meet/<id>/<n>`, so this target can never be one of them, whatever an account is called. The value rule is the desk token's: trimmed, 1 to 256 visible ASCII characters. `wall2_meet_brief_token_set(value)` (`invalid` or `failed` on error), `wall2_meet_brief_token_clear()` and `wall2_meet_brief_token_status()`, which answers `{ set, unreadable }` and nothing else. The value is never logged, returned, put in an error or shown in Debug output.
- **Where it is typed.** Connect on the island's "Meeting brief not connected" line when a meeting is up, and the same Connect under "Nothing scheduled in the next 24 hours" when none is, so the key can be saved with an empty calendar. Once a key is saved the empty hero shows nothing there, and Meet never shows Connected or Forget. The key is replaced or forgotten in Tools, Accounts, under Meeting brief (Windows Credential Manager, this PC only). Nothing shows under the hero until the status is read, or when it cannot be read.
- **The key.** `th` is the SHA-256 of the token's bytes. `k` is the first 32 characters of the lowercase hex of HMAC-SHA256 with key `th` over the meeting's iCalUId (UTF-8). Only `k` leaves the PC: no title, name, address or domain. Someone who knows an iCalUId cannot compute `k` without the token, and one meeting does not show as the same value across logs. Pinned test vector: token `example-token-1234` and the iCalUId in the unit test give `th` `7a8aac8d...ebc0` and `k` `8dd14b58bf7a23119e366045ddb77df0`.
- **The route.** `wall2_meet_brief(key)`: `key` is the meeting key the page already has from the next-meetings read, or the day key of a meeting picked from today's list (so the brief and Ask follow a Today pick). Rust looks up that meeting's iCalUId (held behind the join keys and the day keys, renewed on each next or day read, dropped for an account at sign-out, never sent to the page), computes `k` and calls `GET <briefHelperUrl>/wall/v1/brief?k=<k>` with `Authorization: Bearer <token>` and `Accept: application/json`, off the main thread: connect 2 seconds, 10 seconds in all, no redirects, and the answer is read up to 64 KB and fails as soon as it is over. Errors are fixed words: `not-configured`, `invalid-config`, `not-set-up` (no token), `forbidden` (401 or 403), `gone` (a key from an older read, or a meeting with no iCalUId) and `failed` (anything else). The answer's own `k` is required: an answer with no `k`, a `k` that is not a string, or a `k` other than the one asked for is a normal answer with state `none` and nothing else (no items, people, links or company), not an error. While On Air is live, or its state cannot be read, today's list shows its heading, the count and "Hidden while On Air is live", with no titles and no pick.
- **Item group.** An item's `group` is optional: a company label or "Contact N" from the helper, never an address. Rust cleans it like other item text and caps it at 60 characters; empty after cleaning is null. The Sections card does not draw group headers; it reads the items by source and kind, and nothing is drawn while On Air is live.
- **The answer.** `BriefOut` (types in `meetBrief.ts`): `state` (`ready`, `building`, `none`), `builtAt`, `start`, `stale`, `match` (`kind`: `client`, `internal`, `unknown`, `mixed`, `none`; `label`), `sources` (`crm`, `mail`, `chats`, `notes`, `files`, each `ok`, `empty`, `not-set-up` or `failed`), `company`, `people`, `deals` and `items`. Rust types every field strictly and drops a malformed entry. Caps: 8 people, 5 deals, 40 items, title 120, preview 200, 5 actions of 120 characters. Text loses control characters and bidi or other invisible format characters, whitespace collapses, and any word with `://`, `www.` or `@` is dropped. A time that is not RFC 3339 becomes null. A source state Rust does not know becomes `failed`; an unknown `state` or `match.kind` becomes `none`.
- **Links.** The helper sends each item's `open` as `{ type, id, object? }`; it never reaches the page. Rust builds the URL and keeps it behind `openKey`, `b<read>-<n>`, in a map that a successful brief read replaces (the read number is in the key, so after a successful read a key from an older read finds nothing). A read that fails, and an answer for another key (or with no `k`), keep the previous map, so keys that already worked still work, and a read that finishes after a newer one cannot overwrite the newer map. The page gets `openKey` or null, and `wall2_meet_brief_open(openKey)` checks the URL once more and opens it. Mail: `https://outlook.office.com/mail/deeplink/read/<encoded id>` for an id of `A-Za-z0-9+/=_-`, at most 512 (the format is unverified). Chat: `https://teams.microsoft.com/l/chat/<encoded id>/conversations` for an id that starts `19:`, at most 256. HubSpot: `https://app.hubspot.com/contacts/<portal>/record/<type>/<digits>` with type `0-1` for a contact, `0-2` for a company and `0-3` for a deal (unverified), and only when `hubspotPortalId` is set. File or folder: the id is an https URL, accepted only when its host exactly equals one of `briefFileHosts`, with no user name, port 443 or none, at most 2048 characters, and a path that starts `/sites/`, `/personal/` or `/:`. Each path segment is percent-decoded first (a `%` without two hex digits is refused), and a segment that decodes to `.` or `..`, or contains `/`, `\` or `%` (double encoding), is refused. Redirector pages (`redir.aspx`, `redirect.aspx`, and any page ending `redirect.aspx` under `_layouts`) are refused in any letter case, and the built URL's host is checked against the list once more. Safe Links and other redirector URLs are never accepted. The file-hosts config is read off the main thread when a link is opened, as it is for a read.
- **What the page sees, and what is never kept.** Text, times, states and opaque keys. Never a URL, an id from the helper, an iCalUId, `k` or the token, and no address in a brief answer (an address comes only from `wall2_meet_person_address`, see "Person actions"). Nothing is logged, nothing is written to disk, and brief data lives only in the answer and the link map. Noted, not changed here: release builds carry the `devtools` feature, and WebView2 crash dumps could hold page text.

### The v2 brief card

When the helper's brief carries the v2 fields (`header`, `digest`, `series`), the island draws the v2 card
(`wall/src/meet/BriefV2.tsx`, model in `briefV2Model.ts`); an older answer keeps the old card. Every v2 field is optional and
unknown keys are dropped (`src-tauri/src/wall2_meet/brief_v2.rs`).

- **Card:** the name, role and company from `header` (never a generic CRM label), the why line with its source, Settle today
  (Still open for a series), Where it stands, Threads with message counts, Files, Owed by you, and Since last session for a series.
- **Thread reader:** a thread row opens the whole thread (`wall2_meet_brief_thread`, `GET /wall/v1/brief/thread`, same auth,
  checks and text rules as the brief, line breaks kept, 64 KB cap). Wide covers the hero. A 404 from an older helper keeps the
  preview. Ask about this thread sends one question to the Ask panel.
- **Sharpen:** call type, pin and hide a thread, a private note. Kept in localStorage (`wall2.meet.sharpen.v1`) by series
  (account and title) or by meeting, 200 entries at most. Nothing is sent to the helper.
- **Overlap and building:** the hero's amber flag reads the brief's `overlap` through a memory store. While the brief builds the
  card shows "Getting the brief ready" with the counts from `progress`.
- **Dev mocks:** `?brief=v2|v2partner|v2series|v2internal|v2building|v2personal`, `?thread=none` for an older helper,
  `?askall=structured` for a structured Ask answer. All invented.

### Ask anything

One chat for questions about mail, Teams chats, calls, the calendar and the CRM (`wall/src/ask/`: `AskChat.tsx`, `store.ts`, `model.ts`; styles in `styles/ask.css`; the typed wrapper is `wall/src/bridge/ask.ts`). It replaced the brief's own ask box (`AskBox.tsx`, `AskPanel.tsx`, `useBriefAsk.ts`, removed); `askModel.ts` keeps the error words, the question cleaning and the caps it shares.

- **Where it shows.** On Meet only. The right panel's header is a switch, `Today · N | Ask`; Ask puts the chat in the Today card's place and Today puts the list back. There is no rail key and no panel on other tabs. Escape in a source preview goes back to the chat. Focus: the switch keeps it through a toggle; Back (or Escape) from a preview returns it to that source row. Text is sized to read from the chair: questions and answers 21 px, source rows 19 and 18 px, nothing under 18 px.
- **The thread.** It lives in memory for the whole app (a zustand store, nothing in storage), so leaving Meet and coming back keeps it; Clear, midnight and a restart forget it (an answer that comes back after midnight is dropped with yesterday's thread). Enter sends; one question waits at a time, showing "Searching... N s" and Cancel (a late answer after Cancel is dropped). The last six answered pairs go with the next question. `k` is the meeting on screen (the hero, or the Today pick).
- **Sources.** Under the newest answer, at most three rows: an icon, the title, and a kind line (`Email`, `Teams`, `Calendar`, `Krisp`, `HubSpot`, then the domain when the source is external, or the word `External` when it has no domain to show, then a short date). An `Unverified` mark (warning colour, an icon and the word) comes first on a row the helper flags; such a row takes two lines, the title whole on the first and the mark and kind line on the second. Other rows are one line. A row opens its preview in the chat (Back or Escape returns). Every string is React text: no markup, no link.
- **On Air.** While On Air is live, or its state cannot be read (`useOnAirLive`), Meet shows the plain Today card with no switch. The thread is kept, only hidden.
- **Native side (`ask.rs`).** `wall2_ask(q, turns, key)` checks `key` with the brief key check (refused as `gone` when malformed), then resolves it exactly as `wall2_meet_brief_ask` does: the meeting key (`<read>-<n>` or `d<generation>-<n>`) to its iCalUId, then to the 32 hex brief key, which goes in the body's `k`; a key that resolves to nothing goes as `k: null`, not refused. It posts `{q, turns, k}` (question 1 to 300 characters, at most six turns of 300 and 1200, the oldest dropped should the body pass 16384 bytes) to `<briefHelperUrl>/wall/v1/ask` on its own agent (2 s connect, 50 s in all, no redirects), and reads the answer up to 32 KB. It returns `{a, model, sources}`: `a` cleaned like display text and cut at 1200, at most five sources of `{kind, title, who, domain, date, external, unverified, preview}` (titles 120, who 80, domain 80 and only a plain host name, preview 600, date `YYYY-MM-DD` or empty; an unknown kind or an empty title drops the row; a missing flag counts as set; a domain the helper sent that fails the check is dropped and marks the row unverified), flagged ones first, sorted before the cut to five so a flagged source is never the one dropped. Errors are the brief Ask's words. Only `q`, `turns`, `k`, the answer and its sources cross; nothing is logged.
- **`wall2_meet_brief_ask`** stays in Rust (see below for its words) though the page no longer calls it.

Native side of the brief Ask (`brief.rs`): `wall2_meet_brief_ask(key, q, turns)` posts `{k, q, turns}` to `<briefHelperUrl>/wall/v1/brief/ask` on a second agent (2 s connect, 60 s in all, no redirects, 8 KB answer cap) and returns `{a, model}` with `a` cleaned like display text and cut at 1200 and `model` one of `Sonnet`, `Opus`, `Claude`. Errors are fixed words: `not-ready`, `busy`, `limit`, `day-limit`, `refused`, `model-off`, `ask-off`, `limit-store`, `forbidden`, `failed`; any word the box sends that is not on the list becomes `failed`. `wall2_meet_brief_health()` reads `GET /wall/v1/brief/health` and returns only `{ask: {state, name}}`, both from fixed lists. Krisp notes carry an `open` of type `krisp`, accepted only for https links on `krisp.ai` or a subdomain (no user name, no port).

Dev preview: `?askall=ok|slow|busy|limit|failing|unverified|empty` (default `ok`; invented names only) for Ask anything. `?ask=` still sets the brief health mock, which the page no longer reads.

### Person actions

Hidden plumbing, in `src-tauri/src/wall2_meet/people.rs`. Rust already reads each invitee's address (to match the organizer) and never sends it in a read. It keeps each listed person's address behind a person key, `p<read>-<n>`, minted on each next-meetings read and cleared on the next one, like the join keys; a key from an older read, or from a signed-out account, finds nothing. The key is the new `key` field on each person in `details.people` (null when the invite had no address).

- **The command.** `wall2_meet_person_action(key, action)` with `action` `copy`, `email`, `teams` or `contact`. Errors are fixed words: `gone` (no such key), `invalid` (the address failed the check), `unavailable` (`contact` only, see below) and `failed`. The address is never logged, returned or put in an error.
- **The address reaches the page only through `wall2_meet_person_address(key)`.** It answers `{ address }` for one person key at a time, on a click (the page asks when the owner opens one card, never for a whole list), and never while On Air is live. The key must come from the latest next-meetings read, and the stored address passes the check below or the answer is `invalid`; an unknown or older key is `gone`. While On Air is live the answer is `on-air` and nothing about the key is looked at. It fails closed: the answer is also `on-air` while the native signals reading is not known (before the first poll, or after a failed poll), and the address comes only when the reading is known and shows no recorder and the page flag is off. On Air is live when the native recorder signal is on (`wall2_signals::recording_reading_now`, the same rule the signals use), or when the page has said so through `wall2_meet_set_on_air(live)`, a process-wide flag that starts false and has no expiry (a flag stuck on only refuses an address, the safe side). Both commands refuse any window but `wall2`. The address is never logged and nothing keeps a copy beyond the person map; nothing else carries it to the page.
- **The address check** runs first, for every action: exactly one `@`; a local part and a domain, both non-empty; the domain has a dot that is neither first nor last; at most 254 characters; no whitespace, control or invisible format character; and none of `?` `&` `%` `,` `;` `<` `>` `"` `'`. A hostile address cannot add a recipient, a subject or a body.
- **Copy** writes the address to the clipboard as `CF_UNICODETEXT` with the Win32 calls, with the wall2 window as the clipboard owner (on other systems it fails). The copy has not been run on a PC yet and must be checked there. **Email** opens `mailto:<address>`, percent-encoding anything outside letters, digits and `._-+@`, with no query part. **Teams** opens `https://teams.microsoft.com/l/chat/0/0?users=<encoded address>` (the documented deep link), with nothing else in the query.
- **Open contact card** (`contact`) is for people saved in the owner's contacts, in classic Outlook only. It is hidden for everyone else and there is no web fallback. Code: `src-tauri/src/wall2_meet/contacts.rs`.
  - **Asking.** `wall2_meet_person_contact(key)` answers `{ available }`. It is true only when the lookup below found exactly one saved contact, `openIn` allows classic Outlook, classic Outlook is installed and usable (the same discovery as opening an event), and the new Outlook is not selected. When classic Outlook cannot be used Graph is not asked at all. Any trouble is `available: false`; a stale key is `gone`, including a key that a new read replaced while the lookup ran. Only an answer Graph gave is held: one saved contact, none, or two or more. It is held per person key and cleared with the person keys on the next read and at sign-out, so reopening a card does not call Graph again. A timeout, a busy calendar turn, a transient token reply, a Graph error, or classic Outlook not being usable holds nothing, so the next open tries again.
  - **The lookup.** For the person's meeting account: `GET /v1.0/me/contacts?$filter=emailAddresses/any(a:a/address eq '<address>')&$select=id&$top=2&$expand=singleValueExtendedProperties($filter=id eq 'Binary 0x0FFF')`, encoded like the calendar read's expand. The address passes the strict check first and quotes are doubled anyway. Exactly one match whose `Binary 0x0FFF` decodes (standard base64, 20 to 512 bytes) gives an uppercase hex entry id kept in Rust beside the person key. Zero or two or more matches, a refusal or a timeout mean not available. Connect 2 seconds, 6 seconds in all. The filter and the extended property on a contact are unverified against live Graph.
  - **Scopes.** The contact lookup asks the token endpoint for its own access token with `offline_access https://graph.microsoft.com/Contacts.Read`, from the same refresh token, cached in memory per account like the calendar token. Any refusal (`invalid_grant`, `consent_required`, 400, 403) is "not available": the account's state, stored token and calendar are untouched, no "Sign in needed" comes from this path, and a refused account is not asked again for 30 minutes (a request that was waiting for the lookup turn when the refusal came is stopped too). A 429, a 5xx, a network failure or an unreadable reply is never remembered. If the token endpoint rotates the refresh token, it is stored the way the calendar refresh stores one (held in memory and retried by the next calendar read if the store write fails).
  - **One at a time.** Contact lookups take their own per-account turn. The calendar turn is borrowed only across the refresh-token request (so two requests never spend one rotating token together), for at most 3 seconds; the Graph call runs without it. A calendar read therefore waits at most for one short token request, not the lookup.
  - **The action.** `wall2_meet_person_action(key, "contact")` works only when the held answer says available; otherwise it answers `unavailable`. It also reads `openIn` again and checks classic Outlook again at that moment, and answers `unavailable` unless classic Outlook is still allowed, installed and usable and the new Outlook is still not selected, whatever the held answer said. It starts the classic `OUTLOOK.EXE` that discovery found with the two arguments `/select` and `outlook:<HEX>`, no shell, the way events open. The entry id and the address never reach a log, an error or Debug output. Whether current classic Outlook builds honor `/select outlook:<HEX>` for a contact item has not been verified.

- **In the page.** The person card mounts `PersonDetails` (`src/meet/PersonDetails.tsx`) with `personKey` and `onAirLive`. When the card opens (the owner's click) it asks `wall2_meet_person_address` once and shows the address as plain text, with "Looking up the address" while it waits. It shows "Address hidden while on air" for `on-air` or when On Air turns live (the text is dropped from state at once), "This meeting changed; open the card again" for `gone`, and "No address to show" for anything else. The address is held only in component state: never logged, stored or put in an attribute, and dropped on close, on a new key and on a late answer. The same mount asks `wall2_meet_person_contact` once and draws "Open contact card" only when it answers `available`; nothing is drawn otherwise. A click sends `contact`, and a refusal shows "Could not open the contact".
- **On Air report.** `useOnAirLiveReport` (`src/onair/useOnAirLiveReport.ts`, mounted once in `App.tsx`) calls `wall2_meet_set_on_air` at start and then whenever the value changes; a failed call is sent again after 2 s, doubling up to 30 s, with the value current then. Live fails safe: the On Air place is open, or the mode picker sees a broadcast or a recorder on (a hold by hand does not lower it). The card reads the same rule at render through `useOnAirLive()`, straight from the place and signal stores, and the address line is replaced at render while it is live, so no frame shows the address after On Air goes live. A late address answer is dropped if On Air was live at any point during the request.

## Agents

Ridgeline reads a small helper service on the home box (the agent lanes helper) through Rust, like the other feeds: `src-tauri/src/wall2_omni.rs`. The web view never sees the helper's address and never supplies a URL.

### Setting it up

Add one optional key to `feeds.json` (see "Setting it up: `feeds.json`"):

```json
{ "omniHelperUrl": "https://example.invalid:8790", "omniLinkHost": "example.invalid" }
```

- `omniHelperUrl` must be `https`, a scheme, host and optional port only. A path, query, fragment or user name is refused, as for `tasksBaseUrl`.
- A missing key means "not set up", not an error: the commands answer `not-configured` and `wall2_machines` returns no box numbers.
- A bad address answers `invalid-config`.
- `omniLinkHost` is optional: the bare hostname the session deep links use (1 to 253 characters, dot separated labels of letters, digits and hyphens; no scheme, port, path or user name). Missing means session links are unavailable: `wall2_open_session` answers `not-configured` and the summary carries `linksAvailable: false` so the UI can hide the tap. An invalid value answers `invalid-config`.

### Commands

- `wall2_omni_summary` reads `GET /wall/v1/summary` and returns the typed summary: slots, up to three lanes, parked count, your move, Claude usage, the day's spans and the box `system` block. Titles and lines are capped at 80 characters, ids must match `^[a-f0-9-]{8,64}$` (a lane with any other id is dropped), the answer is read through a 64 KB cap and fails as soon as it is over, whole-number counts only (slot numbers kept as sent, so "5 of 4 slots" shows as it is, up to 99; elapsed time capped at 7 days, PR numbers positive), `usage.claude5hPct` may be null (the weekly figure still shows); every timestamp must be RFC 3339 with `Z` or an offset and at most 40 characters: a bad `now` fails the answer, a bad `since` or `weekResetsAt` becomes null, and a day span with a bad start or end, or an end before its start, is dropped, bidirectional and zero-width characters are dropped from text, and picture `options` are never passed on. A malformed or oversized answer, or any network failure, answers `failed`.
- From helper 1.1.0 the summary also carries, all optional so an older helper's answer reads as before: `sessionsList` (every open parent or standalone session, up to 12, deduplicated, or null), per session `live` (`working` or `idle`), `idleS`, `kids` (`{ total, working }`, working never above total), `waitingSinceS`, `next` (up to 60 characters), `harness` (`claude`, `codex` or `other`; any other text is `other`) and `failed` (true only for `true`); `sessions` (a map of up to 40 ids to `{ title, stage, state }` for naming bars of sessions with no card); `yourMove.ids` (up to 5 waiting ids); `usage.accounts` (up to 6 `{ provider, label, weekPct, fiveHourPct, weekResetsAt }`, labels up to 24 characters; helper 1.4.0 adds `weekAsOf`, a checked time, and the booleans `weekOld` and `weekReset`, each strict and false when absent) with `usage.claudeWeekPct` now nullable; and `slots.sessions`, `slots.working`, `slots.helpers`. Helper 1.3.0 can also send per-session `bg` (`{ agents, shells }`), `kids.running`, and `slots.busy`; each is optional and bounded, so an older helper still reads exactly as before. The same id, text, number and time rules apply to each.
- `wall2_open_session(id)` accepts only an id that matches the same pattern and appeared in the most recent successful summary (its lanes, session list, waiting ids, first waiting entry, names map or day log), builds `omnigent://<omniLinkHost>/c/<id>` in Rust and opens it. Any other id is refused.
- `wall2_focus_omnigent(id?)` opens the session as `wall2_open_session` does (when an id is given), then brings the OmniGent desktop window forward on the primary monitor. It trusts only the executable registered for `omnigent://` links (the default value of `Software\Classes\omnigent\shell\open\command` under HKCU, then HKLM; the quoted or unquoted path is parsed and compared in full, case-insensitively, after dropping a `\\?\` prefix), so a program with the same file name in another folder is refused; with no handler registered nothing is brought forward (the link still opens). It looks for a visible, unowned, titled top-level window of that executable every 100 ms for up to 2 seconds, skipping a hung window, restores it if minimised, moves it into the primary monitor's work area if it is elsewhere (keeping it maximised if it was), and sets it foreground, using only calls that cannot block on another program's message loop (`ShowWindowAsync`, `SetWindowPos` with `SWP_ASYNCWINDOWPOS`). One attempt runs at a time; a click while one runs starts none. If no window turns up, nothing more happens. Windows only; elsewhere the second step does nothing. When the wall itself sits on the primary monitor it stays above OmniGent (it is always on top).
- `wall2_machines` returns `{ pc: { cpuPct, gpuPct, ramPct }, box: { cpuPct, gpuPct, ramPct, tempC } | null, boxStale }`. The PC numbers come from the same function as the old `get_system_stats` (which is unchanged). The PC numbers are returned at once on every call. The box numbers come from the helper summary's `system` block, refreshed in the background (one read at a time, at most one every 15 seconds, 3 second timeout), so a slow helper never delays the PC numbers and the first call after start shows `box: null`. After a failed read the last good box numbers stay with `boxStale: true` for up to 10 minutes, then `box` is `null`. `box` is also `null` when the helper is not set up. The numbers are kept per `omniHelperUrl`, so a changed address never shows the old host's numbers.
- All of them refuse any window but `wall2` (`forbidden`).

Nothing here logs, and nothing here takes a wake lock or sets an execution state. Browser dev (`npm run dev`) shows mock answers from `devMocks/omni.ts`; `?agents=3` (default), `2`, `1`, `0`, `6`, `7`, `12`, `30` (sessions; `run1`, `run7`, `run12ask2` and so on: that many sessions all running, then that many waiting, for the Unwind status marks, with `?alarmcount=N` for the open network alarm count; `6` and `30` show the Day drawer's rows at their tallest and at their scrolling minimum, sessions from a helper 1.1.0 answer, with three subscriptions, one near full), `helpers` (an idle own turn with two agents, one command and one child still running), `ask` (one waiting), `ask2` (two waiting, one not on a card), `failed`, `12busy` (twelve open, nine working at once, over the limit of 4 since mid morning, one waiting, one failed, one idle, and a helper's run that is never counted; add `&limit=0` for a helper that sends no limit), `old` (an older helper's answer), `stale`, `off` (not set up) or `down` (not answering) picks the helper's state.

### Saved records

The helper keeps a record of each day (`GET /wall/v1/days`, `GET /wall/v1/day?date=`, read by
`wall2_omni_days` and `wall2_omni_day`; see "The frame and the day ribbon"). Its contract, from
helper version 1.2.2 on: a day record holds only parent and standalone sessions. Children and
side chats are resolved to their top parent before anything is recorded, and older day files
were cleaned on the helper's side. That is why a row from a saved record may open its session.

### Agent lanes (Work centre)

`wall/src/agents/`, as in the concept's `f_work`:

- **Data** (`useAgents.ts`): one poll of `wall2_omni_summary` shared by everything that reads it, on mount and every 15 seconds while the page is visible and at least one reader is mounted. Nothing while hidden. One read at a time; a read over 10 seconds counts as failed, and a lane or day span with a missing or wrongly typed field is dropped. `not-configured` or `invalid-config` is "not set up". A failed read keeps the last answer, marked stale, for up to 30 minutes; with no earlier answer, or when the helper's own `now` has not moved for 30 minutes of this PC's time (a frozen helper), it is "not reachable". The two machines' clocks are never compared: the first answer is always accepted, and the skew (the helper's `now` minus this PC's time when the answer arrived) is taken off every helper time before the ribbon draws it. When the page comes back after more than 15 seconds away, the kept answer is stale until the first new read returns.
- **Stale is never live**: while the answer is stale the lanes dim with "updated N min ago", the ribbon's agent row dims and its open runs end at the last good answer's time, `useAgentStatusLine()` returns null and `useAgentsWaiting()` returns false.
- **Header**: "Agents", the slot meter (a pip per slot up to six, the lit ones in the colour of how many work now against the limit: mint 1, cyan 2, violet 3, amber at the limit, red and hatched over it; "9 of 4 working", "at the limit" at it, and over it a tag with a warning mark, "5 over"; the count is the one rule in "How many work at once" under the frame and the day ribbon), a hover with the count, open sessions and the limit, today's time over and at the limit ("Today: over 4 for 1 h 48 m, at 4 for 12 m."), what is counted, and a click that brings OmniGent forward; "3 of 7" when more sessions are open than fit (a click shows the next three); and the network alarm chip ("4 network alerts", see "Network alarm on every place"). Nothing in the header wraps: when it is tight its parts give way in order, the meter's sentence to "5 of 4" (the over tag stays), then to the pips and the tag alone (the full text in the hover), then the alarm chip to a dot and its count; "3 of 8" always stays whole, and the One thing button's title truncates last with an ellipsis (`HeaderFit` in `agents/Lanes.tsx`; the fit check fails on any header part taller than one line). On the right: the button "One thing for you: <title>" in amber, which opens that session and brings OmniGent forward; "then N more" (counting only the up to five ids it can step through, "and more" beyond) opens the next and the header names it ("Also for you: <title>"), wrapping back to the first; with something waiting but no id, "Something needs you", which brings OmniGent forward. With nothing waiting, "Ready to merge: <title>" in mint when a card is ready for Hold to merge (a click shows that card), else "No agent needs you" (it only knows about agents). The waiting list is the helper's `yourMove.ids` (or its first entry) plus any waiting card, less any snoozed here; a title comes from the cards, the first entry or the names map. **Stale**: the header, slot meter, count, parked line and usage meters dim with "updated N min ago"; the amber call to action goes grey and the One thing button and slot meter do nothing; with nothing waiting it reads "Last known: no agent needed you, as of 10:02 AM" with a grey dot, never an all-clear. Cards still open, and their hover says "All of this is as of N min ago".
- **Which session opens.** "Open chat", the "Open what waits on me" key and the For you rows always open the parent or standalone session, never a child session: the helper sends parent ids (from helper 1.2.0) and the wall opens exactly the id it is given.
- **Cards** (`Lane.tsx`, `StageTrack.tsx`, `LaneRing.tsx`): parents and standalone sessions only (`sessionsList`, or the three lanes from an older helper), numbered 1 to N on the ring. Three are in view; more scroll with the wheel a card at a time (scroll snap), with a thin scrollbar that shows on hover; the page never moves. The title takes every free pixel; hover shows the full title with the details. The second line says the most useful thing first: waiting on you (amber: the helper's question for it when there is one, else "Waiting on you for 12 min"), failed (red), what it is doing or its next step, then "Working now" or "Idle for 5 min"; after it, quietly, as many whole facts as fit (helpers, which assistant, the PR with checks), dropped from the end and never cut inside a word, all of them in the hover. A waiting card has an amber edge, an amber ring with "?" and two buttons in place of the time: "Open chat" (opens it and brings OmniGent forward) and "Later", which quietens it for 15 minutes on this display only (kept in this display's storage, nothing sent anywhere): the card keeps a small amber dot and "Snoozed until 10:41 AM", the header and the dot over Watt stop counting it, and it comes back by itself. A failed card has a red edge and a warning sign. The time at the right says what it measures in its hover ("Working, open for 42 min, started 9:42 AM") and reads "idle 12 min" when the helper says how long it has been idle. Only the card with "Hold to merge" takes the button's extra width, from the end of its own track, so every track starts in line. With fewer than three cards they grow (to 150 px) and the quiet facts move to a third line.
- **Stage colours**: Plan, Build, Review, PR and Live each have a colour (`--st-plan` to `--st-live` in `tokens.css`, cool to warm, Live a yellow-green kept apart from the failed red, from amber and from the pink PR colour; amber and mint are kept for "waits on you" and "done"), used on the track (done stages dimmed, the current one glowing), the card's ring and the ribbon bars' left notch. Hover on a track shows the legend. Each measures at least 4.7:1 on the lane glass and the ribbon on the morning, noon, sunset and night skies; the inactive stage labels (6:1) and the timeline row numbers are at least 11 px.
- **Click**: each card's open action is a real button stretched under its content (Tab reaches it, then the card's own buttons); a click anywhere on the card but those buttons calls `wall2_focus_omnigent(id)`: the session opens and OmniGent comes forward. When the summary says `linksAvailable: false` there is no open button.
- **Hold to merge**: a mint button on a card whose PR is ready (checks passing or none, the helper's `gate` `ok`) when the helper has the merge route (1.5.0 on, its summary says `merge: true`; then the gate must be exactly `ok`, and a card with no or an unknown gate says "Cannot merge yet"), the card has a `head`, and the answer is fresh. Only the primary button starts a hold (a right or middle click never does, nor a second finger). A hold of **1.5 seconds** merges it, by pointer or keyboard (Enter or Space held the same time; letting go early cancels); a short tap only says "Hold". A move of more than 12 px, leaving the button or a pointer cancel ends the hold with no hint. The wall holds no OmniGent credential: `wall2_omni_merge` (Rust, `wall2` window only) takes the card's id, PR number and 12 character head, checks them against the last summary (under 45 seconds old, only cards that were merge-ready then), allows one merge at a time and posts them to the helper's `/wall/v1/merge`, which does the merge with the same checks as the OmniGent Merge button (no review count step). It is never retried; once the request is sent, a timeout, a dropped, unreadable, over-size or off-contract body (junk JSON, an unknown word, logged as "bad-answer"), or any status but the contract's 400, 403, 405, 411, 413 and 415 is "unknown" (only a connection that never opened is a failure). The card then says, in the right end, in plain words: "Merging PR 553...", "Merged", "Not merged: 2 of 6 checks failing" (or checks running, a draft, conflicts, a branch rule, behind its base, the PR changed, closed, not admin, "this PC is not allowed to merge from the box" (not-allowed), too many merges this hour...), "GitHub refused; open the chat for why", "Merge failed: ..." (box signed out, GitHub down, box unreachable) or "Not sure it merged; tap to check" (the tap opens the chat). A second hold while another merge runs says "Another merge is running" on its card. A refusal or failure clears after 12 seconds; "Merged" and "Not sure" when the next summary no longer shows the card at the PR stage (or after 2 minutes). A card with an open PR that cannot merge says why instead of a button ("Draft PR", "2 of 6 failing", "Checks running", "Conflicts", "Blocked by a rule", "Behind base", "GitHub checking"; the hover has the full sentence), and a ready card on a stale answer says "Waits for fresh data". With an older helper (no `merge` flag) a ready card keeps the old button: a hold of 600 ms opens the chat. The button's events never reach the lane. Review states: `?agents=mergeready|mergewhy|merging|merged|refused|mergefailed|mergeunknown|mergestale|refusedchanges|refusedadmin|refusedallowed` and `&merge=ok|refuse|fail|slow|unknown` in the development mocks; `node scripts/fit-check.mjs --area=agents-merge` checks each.
- **Free slots**: with fewer than three cards, slim quiet "Free slot" rows (58 px). With no card at all, one slim "All three slots free" row and the focus timer with the weather, a little smaller.
- **Shelf** (`Shelf.tsx`): "N parked sessions" (or "Nothing parked"; hover: "put aside with a note; open OmniGent to resume one"; a click brings OmniGent forward) and usage: one small meter per subscription from a newer helper ("Claude 1", "Claude 2", "Codex"; "n/a" only for an account that has never had a reading, hover "No reading yet."), with the five hour figure inline when there are two or fewer and the reset time on hover. Amber goes only to a figure the meter shows (the fullest, above 90 percent); a five hour figure above 90 that is not shown inline gets a small amber mark, its number in the hover. An idle subscription keeps its last weekly reading: from helper 1.4.0 each account carries `weekAsOf`, `weekOld` (older than six hours, or its age is not known) and `weekReset`, and an old reading is drawn with the bar and number in the dim label colour, its hover saying when it was read ("90% of the week used, as of yesterday 1:45 PM. No chat has run on this account since. Resets Fri 1:00 AM."; a time more than six days away shows a date, "as of Nov 9, 1:45 PM"). A reading of unknown age says "75% of the week used. When it was read is not known." and is drawn the same way. Only `weekReset`, the helper's flag for a week that reset after the last reading, reads 0% with "0% used since the week reset on Sun 6:00 PM. No chat has run on this account since."; a real old 0% gets the ordinary old words. An old reading is amber only by the rule above, and amber wins over dim. From an older helper, the Claude five hour figure and "Claude this week" with a bar, as before. The mail count waits for the mail scope (D7).
- **Ribbon** (`ribbon/AgentRow.tsx`, Work only): one sub-row per session with a span today, in the cards' order, then sessions that ended today. Every sub-row is 8 px tall so a mouse can hit it, and three fit; with more sessions the third row becomes "+N more", whose hover lists each folded session (name, stage, state) and whose click shows the first of them in the cards. No two sessions ever share pixels. The card's number sits at the left of each session's first bar and its stage colour is the bar's left notch. Running cyan, waiting on you amber, a finished run grey, done grey with a mint cap, up to now. Hover shows the session's name (from the names map for a session with no card, else "An earlier session"), stage and spans in plain words ("working 2:10 to 3:40, waiting on you since 3:40"); a click opens it in OmniGent. Hover on the row's icon gives the day in one line ("Today: 5 h 10 m of agent work across 4 sessions, 40 min waiting on you"). A task due label that would sit on the bars shows only its diamond, the label in its hover.
- **Clock carry-over**: any change of the helper's `now` counts as movement, so a helper clock that is corrected backwards never reads as frozen.
- **Hooks for other places**: `useAgentStatusLine()` gives one line ("Two agents still working, nothing needs you") or null when not set up, for Watt's status line; `useAgentsWaiting()` is true while something waits, for the amber dot over Watt. Both share the same poll.

## The key deck (Work, right wing)

Two rows under "Due today", in one box (`.deck`): **Always here** and **Now**. Both act on the owner's Windows PC outside the wall, only on a click on the wall, and fail closed. None of it has been run on a real Windows machine yet: CI compiles and unit-tests the decisions, the Win32 calls are unverified. The deck is not drawn on a build where the commands do not exist.

Files: `Keys.tsx` (Now), `PinnedRow.tsx` (Always here), `KeyMenu.tsx`, `KeyPicker.tsx`, `forYou.ts`, `wallActions.ts`, `libraryModel.ts`, `keysModel.ts`, `keysFeed.ts`, `keyPress.ts`, `deckStore.ts`; Rust in `src-tauri/src/wall2_keys.rs` (config, chords, sending), `wall2_keylib.rs` (the library and the list of wall actions) and `wall2_arrange.rs` (window layouts).

### What a key can do

A key is either a **chord** (keys pressed in the program in front) or a **wall action**, one of a fixed list that Rust checks (`parse_action`). The page sends only a set id and a key index (or a library id). Rust answers one of three ways: the chord was sent, Rust ran the action itself (`lock` and `displays:off`, which are system calls, and the 16 `sharex:` tasks below), or the fixed action name, which the page then runs through the control or command the wall already has for it. Each action is only what a visible control already does, and only on a click. Opening apps, files or links is not part of this, with one narrow exception: the fixed list of 16 ShareX tasks (see "ShareX keys" below).

| Action | What it does |
|---|---|
| `layout:thirds`, `layout:focus`, `layout:record169`, `layout:zones`, `layout:undo` | The window layouts below, and their Undo. Off, with the reason, when there is no big screen. |
| `screens-off` | The wall's own Hide screen (same command as the corner control; says so if they are already off). |
| `focus:start`, `focus:25`, `focus:50`, `focus:stop` | The focus timer at its default length, 25 or 50 minutes, and its reset. Refuses a second start. |
| `lock` | Locks the PC with `LockWorkStation`. Win+L stays a refused chord. |
| `displays:off` | Asks Windows to put every monitor to sleep (a `SC_MONITORPOWER` broadcast, as the old app does; the one second limit is per window that does not answer, so it runs on its own thread and never holds the send guard); they wake on input. Different from Hide screen. |
| `mixer` | The existing volume mixer command. |
| `sonos:pause-all`, `sonos:play-suggested` | The existing Sound commands. A key never bypasses a confirm: a loud routine opens Home and says so. Stale Sound data is refused. |
| `mood:<id>` | The existing mood command, for a mood id the home app lists. |
| `tasks:open`, `task:first` | Opens the first row of "Due today" (of "Next up" when nothing is due) in the task app. |
| `omnigent:front`, `agents:open-waiting` | Brings OmniGent forward, or opens the first waiting session that is not snoozed. Refused when the helper is not answering. |
| `meet:join-next`, `event:open-next` | Joins, or opens in Outlook, the next meeting. Refused when the meeting list is old. |
| `zen`, `dream` | Opens Zen or Dream. |
| `sharex:<task>` | Hands one fixed task to ShareX (`ShareX.exe -silent -<Task>`). Only the 16 in "ShareX keys" exist; see there. |

### ShareX keys

The library has a "ShareX" group of 16 keys that start a ShareX task. This is the one place the wall starts a program, so it is narrow and fixed (`wall2_sharex.rs`):

- **Allow-list.** The tasks are a compile-time table in Rust: `region` (RectangleRegion), `screen` (PrintScreen), `last-region` (LastRegion), `scrolling` (ScrollingCapture), `record` (ScreenRecorder), `record-gif` (ScreenRecorderGIF), `pause-record` (PauseScreenRecording), `stop-record` (StopScreenRecording), `cancel-record` (AbortScreenRecording), `ocr` (OCR), `color` (ScreenColorPicker), `ruler` (Ruler), `pin` (PinToScreen), `highlighter` (MouseHighlighter), `history` (OpenImageHistory) and `folder` (OpenScreenshotsFolder). Uploads, the active-window and active-monitor captures and every other ShareX task are not in it. `sharex:<spec>` is refused for any spec outside the table, wherever it comes from (the page or `keys.json`).
- **Arguments.** Always exactly `-silent` and the table's `-<Task>`. Nothing from the page, `keys.json` or a file can add an argument, a file path or free text.
- **No shell.** The program is started directly (`Command::new(<path>)`), never through `cmd` or a shell verb. ShareX normally runs in the tray; a second `ShareX.exe -<Task>` passes the task to the running copy and exits.
- **Finding ShareX.exe**, first that passes: the running ShareX process, the installer's uninstall key (this user, then the machine), App Paths (the same), then `ShareX.exe` in Program Files. The path must be an absolute local `X:\` path whose file name is `ShareX.exe`, with no `..`, no `\\server` or `\\?\` form, a real file after links are followed, and not on a network drive. If none passes, nothing runs and the key says "ShareX is not installed".
- **Where it may come from.** Program Files and the HKLM keys are tried first, then the HKCU keys, then the running process; a running copy under the user profile (AppData, LocalLow) is skipped. When the wall runs elevated it accepts only Program Files and HKLM, because anything a normal program can write must not be started with the wall's rights.
- **One at a time.** The same task is ignored for 700 ms after it starts, so a double fire cannot start and then stop a recording. Record, Record GIF and Pause are toggles in ShareX ("starts or stops" in the picker); the wall cannot see ShareX's state.
- The keys are coloured as capture keys. The group is not a built-in set, so Auto never shows it unasked.

Listed in the picker as "coming" and not runnable: `task:add` (needs a write to the task app), `tv:off` and `alarms:seen` (wait for the home app change), `omnigent:new-chat`.

### Always here

The pin icon beside the heading. Up to five keys that never change by themselves: the owner's pins on this display (local storage `wall2-keys-pins`, validated on read against the library and `keys.json`: a stored value that is malformed means the defaults, while a well formed reference that no longer resolves is simply dropped, down to an empty row with only the Add tile; a pin on a `keys.json` key is stored with that key's label and action and is dropped when the file no longer has the same key there), else the keys named in `pinned` in `keys.json`, else **Thirds, Focus, Record 16:9, Snip, Hide screen**. After the first Add, Remove or Replace on the wall, this display keeps its own pin list, and later edits to `pinned` in `keys.json` no longer change it (the choice made on the wall wins; Reset to defaults in the picker clears it). A free slot appears as a dashed **Add a key** tile and opens the picker for the next place. The last key can be removed, leaving only Add. After a layout key the heading says "3 windows arranged" (or "2 of 3") with an Undo button for 60 seconds, and the layout key keeps its outline.

Every pinned key and every key on a Now set page has a menu, opened by right-click (or by the ContextMenu key or Shift+F10 on a focused key). No button is drawn on a key at hover or focus; the key keeps its own look. A pinned key's menu has Run it now, Move left, Move right (each off, with its reason, on the first or last key), Replace with another key and Remove from Always here. Replace opens the library picker for that place; choosing a key already in Always here swaps the two places. A Now key's menu is also short: Run it now and Put in Always here (with "n of 5" while a place is free). When all five places are taken, Put in Always here opens a second step in the same menu that lists the five pinned keys by name under "Put in Always here, in place of"; picking one swaps it out for this key. Arrow keys move through the rows, the left arrow or Escape goes back from the second step to the first, and a second Escape closes the menu. Every row has a one-sentence helper line (its hover text). To put a different key in Always here, use the Add tile or Replace with another key. A Now key can be pinned only when it matches one durable library id; keys that exist only in `keys.json` say so instead of storing a position that could point at a different key after an edit. The menus no longer offer to open `keys.json`. The picker's own-keys section is headed "Your keys" and those keys carry no "From keys.json" text. Escape, a click outside, a choice, a change of page or of the set shown (Auto following another app) closes it, and so does five seconds with the pointer resting elsewhere: the countdown does not run while the pointer is over the menu or while keyboard focus is inside it. A second right-click on the same key closes the menu and opens it again at once. Escape or a choice returns focus to the key. Every enabled key's tooltip ends with "Right-click for more."; a disabled key keeps only its reason. The deck ignores these gestures while the Day drawer or Agents panel owns the pointer.

**The picker** opens over the two rows' box (never Due today) and runs down over the mountains to just above the day timeline, leaving the 16 px gap the main rows keep (`pickerBottomY` in `keysModel.ts`, measured again when anything above it in the wing changes size; it never covers the timeline or its chips). Search stays at the top and "Reset to defaults" at the bottom; only the list between them scrolls, with the wall's slim scrollbar and a fade at its foot so no row shows cut mid-text. It holds the whole library by group, a search box (label, group and what a key does), the current five marked ("pinned", "this slot"), a click swaps that key into the slot (a key already pinned trades places), "Reset to defaults" at the bottom. Escape (from anywhere while it is open) or a click outside closes it, and the click that closes it does nothing else; the arrow keys move through the rows; rows are 36 px tall, two to a line. Keys marked **check** are shortcuts the owner must confirm on his PC: they are never in a set Auto shows, and the page offers one only once it is pinned. Rust itself accepts any runnable library id (held to its group's programs), so the "only when pinned" rule lives in the page. "coming" rows and shortcuts still to be worked out (the three Power BI ribbon ones) are listed but cannot be pinned. `keys.json` is never written.

### Now

Heading "Now · <page name>", the pages as dots (up to seven; past that "8 of 12"), previous and next arrows (the wheel over the row steps too) and the Auto switch. The page name always shows whole: when the heading is tight the dots give way to "8 of 12" first, then the For you chip shrinks to a dot and its count. Tiles share the full row width. One or two use a 28 px icon beside a one-line 21 px label, three use a 24 px icon over an 18 px label, and four or five keep the standard structure. Every tile stays 70 px high. The Add tile counts when the Always here row chooses its columns. The For you plates are 70 px too, and the Now row is 108 px on every page. On a set's page a key's label drops the group name the page already says ("VS Code: command palette" is "Command palette" on the VS Code page); the full name stays in the hover and the picker. A set with six to eight keys gets a second row only when it fits above the deck's floor; otherwise it shows five at a time ("1/2" by the page name) and the arrows step through them before the next page. The floor (`deckFloorY` in `keysModel.ts`) is a 12 px clearance above the highest point of the mountain ridge under the right wing, worked out from the Work camera (`horizon/ridge.ts`, the renderer's own profile), and above Watt's band where his walk reaches under the wing; no part of the deck goes below it. With the 70 px tiles the deck has about 4 px of room above that floor. That is not enough for a second Always here row, so the pin limit stays five until another part gives up room. A key that cannot be sent right now (its set's app is not in front, or a layout with no big screen) keeps its size and label, loses its colour, goes flat with a dashed edge, and its hover says why.

Keys are tinted by kind: a soft wash, an edge and the icon in the kind's colour, a light top line and a dark 2 px foot; hover brightens and glows, pressed sinks 2 px, and the layout key just used has its own ringed look. Window layouts are cyan, capture and recording magenta (Record 16:9 included), focus, timers and tasks violet, app shortcuts and calls mint, agents and OmniGent amber, system, sound and house grey (`--dim`).
The kind comes from data (`work/keyKind.ts`): a library key by its group (capture keys by id), a wall action by its action, a built-in set's key by its group; a key of the file's own sets by the library key with the same chord (modifier order and case ignored, once the page is given chords; the summary carries none today), else the library key with the same label (case ignored), else its set's rule (the general set grey, an app's set mint). A test holds every library group and wall action to exactly one kind.
`npm --prefix wall run fit-check` holds every key's top and side edges at 3 to 1 or more against the sky beside them by day and by night, read from a screenshot. A key that cannot be sent carries no kind at all. The pages, in stepping order: **For you** (only while something waits), the set for the app in front, the general set, then every other set.

**Auto** shows the set for the app in front, else the general set. When a NEW "For you" item arrives (never seen, or gone for 10 minutes or more; one that blinks out for a poll is the same item; items already waiting when the row mounts are not new; the swap waits for any press in flight) Auto shows that page for 45 seconds, then goes back to the keys by itself, even if the item still waits. While anything waits and the page is not showing, a small amber chip "For you 3" in the heading jumps to it. Stepping by hand (arrows, dots, wheel, the chip) turns on **Hold**: the row stays on that page until Auto is clicked, and Hold never times out. A held For you page ends when nothing waits any more. A key still goes only to an app its set allows; a held set in the wrong app is refused ("Wrong app in front for ...") and nothing is sent.

**For you** is at most two plates side by side, each the height of a key (so the Now row is one height on every page): an icon, a title cut with an ellipsis over a short reason, and one button; the full title and reason show on hover. One item leaves the second half empty. "+N more" stays in the heading. A plate takes its item's tone (mint for a meeting or a ready pull request, amber for a waiting agent or an alarm). In this order, each from a store the wall already has, each left out when its source is stale, down or not set up:

1. a meeting that starts within 10 minutes or is live: **Join** (the Meet join command);
2. an agent waiting on the owner, not snoozed with "Later": the session title and "asks: <question>" when the helper sends one, else "waiting N min": **Open chat** (`wall2_focus_omnigent` with the id);
3. an agent whose pull request is ready to merge: **Show** (scrolls the agent cards to it and flashes its ring once; Hold to merge stays on the card only);
4. an open network alarm: its text and age: **Open** (what Home's own button opens).

With nothing waiting the page is skipped when stepping and Auto never shows it. When the agents helper is down the page shows what it still knows from other sources and says nothing about agents.

**Built-in sets.** Built from the library's groups and matched by executable name (the file part of the program's path, any case); a set in `keys.json` for any of the same programs wins and the built-in one is left out. They are only as right as these names, which the owner should check on his PC and can override with his own set:

| Set | Matches | Keys |
|---|---|---|
| General (the fallback) | any program | Snip, Clipboard history, Task Manager, Lock the PC, All monitors off, Mute sound, Play or pause, Show desktop |
| Teams | `ms-teams.exe`, `teams.exe` | Join next meeting, Mute, Camera, Share screen, Raise hand, Leave |
| Zoom | `zoom.exe` | Mute, Camera, Share screen, Raise hand, Leave |
| OmniGent | `omnigent.exe` | Open what waits on me, OmniGent to the front |
| VS Code | `code.exe` | Command palette, terminal, quick open, search all files, side bar |
| Browser | `chrome.exe`, `msedge.exe`, `brave.exe` | New tab, Reopen closed tab, Address bar, Private window, Dev tools, Hard refresh, Find on page |
| Mail | `outlook.exe`, `olk.exe` | Open next event |
| Recording | `obs64.exe`, `camtasiastudio.exe`, `camtasia.exe` | Record 16:9 layout, Windows screen recording |
| Power BI | `pbidesktop.exe` | Save |
| Excel | `excel.exe` | Filter, make a table, sum, repeat last action |

A key is offered only where it is right: Excel keys never go to Power BI Desktop, VS Code keys never go to OmniGent, and Firefox has no built-in set (its private-window shortcut, Ctrl+Shift+P, is a "check" key in the picker, held to `firefox.exe`).

The other groups (Sound and music, Windows and layouts, Tasks and focus, House, PowerToys, and the rest of Anywhere on the PC) are reached through the picker.

PowerToys keys are not marked "check" any more: Rust reads PowerToys' own settings (`%LOCALAPPDATA%\\Microsoft\\PowerToys\\settings.json` for which modules are on, and each module's own `settings.json` for its shortcut, each file at most 256 KB, bad JSON counts as not found, nothing logged). A module that is off shows "Off in PowerToys" and cannot be picked or sent. A shortcut that was found replaces the default one, and the page only ever sees the state word, never the shortcut. With no settings file the group keeps today's not-installed look. The separate "coming" badge marks keys that have no action yet (House keys waiting on the home app) and is left as it is.

### The library

`wall2_keylib.rs` holds 126 keys in 18 groups, each with a stable id, a label, an icon from the fixed set, a group and one action. `wall2_keys_library` gives the page ids, labels, icons, groups, `how` text and the action name, never a chord. A pinned library key goes only to the programs of its group (anywhere for the general groups), so a Teams key never types into another app. `wall/src/bridge/devMocks/libraryData.ts` is the same catalogue for dev mocks and tests, and a test holds it equal, field by field (ids, labels, icons, kinds, `how`, action, runnable and each group's programs), to what the Rust table returns.

### Big screen layouts

`src-tauri/src/wall2_arrange.rs`. The big screen is the monitor that is not the wall's own and has the widest aspect ratio, taskbar excluded (its work area). With the wall as the only monitor the layout keys are off with a tooltip.

- **Thirds**: the three newest ordinary windows on that monitor in equal columns, left to right as they already stand. Two make halves; one goes to the centred third.
- **Focus**: the newest window in a centred column two thirds wide; the others stay.
- **Record 16:9**: the newest window at the largest 16:9 size that fits, centred.
- **My zones**: rules place the most recently used eligible window of each named program first. The remaining recent windows take the free zones from largest to smallest. The windows you used last move; the rest stay where they are.

My zones first reads the custom canvas or grid layout applied to the big monitor from PowerToys FancyZones. It uses that source only when the monitor model, instance and Windows display number all match one applied entry; when the current virtual desktop is known, that must match too. Unknown identity, a mismatch or more than one candidate silently falls through. Built-in FancyZones templates, missing files, unreadable files, invalid grids and any unrecognised or invalid shape also fall through. It then uses `zones` from `keys.json`, or the built-in measured layout: left 31 percent, centre 49 percent, and the right 20 percent split into top and bottom halves. Every scaled rectangle must remain nonempty inside the work area. FancyZones files are capped at 256 KB, custom layouts at 16 zones, grid dimensions at 256 cells, and are only read when the key runs. They are never written or watched.

**My zones preview.** Resting the pointer on My zones (in Now or Always here) opens a hover card with a small map of the big screen: each zone numbered, the program that would land in it and why (`your rule` or `used last`), how many other windows stay, and `Right-click for more.` as the last line. It reads `wall2_arrange_preview`, which is read only: the same `zone_targets` and `assign_explained` the run uses, no lock, nothing moved, and only fixed friendly program names (at most 24 characters from `A-Za-z0-9 ._-`), never a title, path or process id. The last result is reused for 1 second, so reopening the card does not scan the windows again. The card is the same size while it reads, when it fails and when loaded, so it never grows after it is placed. A click runs the layout as before, with the same 60 second Undo. Files: `work/ZonesPreview.tsx`, area `wall/scripts/areas/zones-preview.mjs` (`?zpreview=ok|long|norule|nowin|nobig|slow`, `?keys=zones&hold=zk`).

Ordinary means visible, not minimised, not cloaked, with a title, top level, not owned, not a tool window, not the taskbar or desktop shell, not the wall's own, and not a fixed-size dialog or an elevated program the wall may not move (those are skipped silently). A maximised window is restored first and given up to 200 ms to leave the maximised state; the handle is looked at again after the wait (still the same process, not minimised) and one that is still maximised at the limit is skipped and asked to maximise again so it is left as it was found. Every window is looked at again immediately before it is saved or moved; one that closed, whose handle another program reused, or whose position cannot be saved is not moved. Nothing is closed, minimised or hidden. Each layout remembers the earlier position of what it moved; Undo shows for 60 seconds (restarting on each layout click) and looks at each saved window as strictly as a layout does (same process, visible, not minimised, not the wall's own): a window the owner has minimised since is left alone. The restore runs on a helper thread with a 400 ms bound so a window that hangs cannot hold the layout guard, which is released on every path. The move is posted without waiting; then, within 250 ms in all, each window's frame is checked once and the answer says "3 windows arranged" or "2 of 3 windows arranged". A double click, or a held key, never acts twice (clicks with `detail > 1` and key repeats are ignored, and a control stays quiet for 500 ms after its action). Commands: `wall2_arrange_status`, `wall2_arrange(layout)` and `wall2_arrange_undo()`, all gated to the `wall2` window. Answers are `{moved, asked}` or a fixed word: `no big screen`, `no windows`, `none moved`, `nothing to undo`, `busy`, `unknown layout`.

### keys.json

`keys.json` beside `feeds.json` (same folder; read, validated and bounded in Rust, never written by the app) supplies custom sets and the default pins. With no file there are no custom sets and the built-in sets and default pins apply (the Now heading's tooltip says where the file goes). Only a missing file falls back; a file that exists but cannot be read shows "keys file could not be read" and offers no keys; an invalid one is refused with a message naming the app and key number. Neither is ever silently replaced. A key has a `label`, an `icon` and either a `chord` or an `action` (never both). `pinned` is an optional list of at most five keys of the same shape. Optional `zones` holds one to eight fractional work-area rectangles. Optional `zoneApps` holds up to eight executable and reading-order zone rules, with zone numbers starting at one and structurally capped at 16. My zones chooses its source first, then checks every rule against that source's actual zone count. A broken or empty scaled rectangle names `zone N`; a rule outside the selected source names `zoneApps rule N`. The ids `pinned`, `foryou` and anything starting `lib-` are reserved.

**Chords** come from a fixed vocabulary, never free text or key codes: modifiers `Ctrl`, `Alt`, `Shift`, `Win` and at most one key per step from letters `A` to `Z`, digits `0` to `9`, `F1` to `F24`, `Enter`, `Tab`, `Esc`, `Space`, `Backspace`, `Delete`, `Insert`, `Home`, `End`, `PageUp`, `PageDown`, `Up`, `Down`, `Left`, `Right`, `.`, `` ` ``, `=`, and the single keys `VolumeUp`, `VolumeDown`, `VolumeMute`, `PlayPause`, `NextTrack`, `PrevTrack`. Steps are separated by commas (`Alt+H, R`), at most six, with a fixed 150 ms gap. Win+L and Ctrl+Alt+Delete are refused when the file is read (Windows does not accept them from a program); Alt+F4 stays allowed. Limits: file 32 KB, 12 sets, 8 keys per set, labels and names 16 plain characters, one general set, executable names unique.

**Volume and media keys** (`VolumeUp`, `VolumeDown`, `VolumeMute`, `PlayPause`, `NextTrack`, `PrevTrack`, alone) are system-wide: they are sent with no program in front, nothing is raised, and an elevated program in front does not stop them. Any other chord still needs its target. **Lock and All monitors off are mouse keys**: Space and Enter never run them, and the tile is blurred afterwards so the key that wakes the screens cannot run them again.

**Sending**, failing closed at each step with a fixed word the row turns into one short line: the page sends only a set id and a key index, or a library id (`busy`, `no key`); the set must accept the remembered window's program, or, for a set tied to programs (never the general set), Rust takes the topmost visible, unowned, titled window of the set's own programs instead (for Mail, `outlook.exe` or `olk.exe`), so Mail keys work with New Outlook behind another window (`no app` when no such window is open, which the page words as "<set> is not open"); the window must still exist, be visible, belong to the same process whose image file name still matches (`gone`); the program must not be elevated (`elevated`), whatever the wall's own level; **do not start the wall as administrator**; it is brought to the front and checked to be in front (`not forward`); the chord is sent with `SendInput`, one step at a time, re-checking the front window before each step and releasing every held key on failure (`failed`). One send at a time, shared with the two system calls. The only log line is fixed words and numbers (`keys fallback windows <n> picked <0 or 1>`, in the signals log when it runs) and no window title leaves Rust. The only process name that does is the file name of a program with no set, so the owner can write one.

Example `keys.json`:

```json
{
  "zones": [
    { "x": 0, "y": 0, "w": 0.31, "h": 1 },
    { "x": 0.31, "y": 0, "w": 0.49, "h": 1 },
    { "x": 0.80, "y": 0, "w": 0.20, "h": 0.5 },
    { "x": 0.80, "y": 0.5, "w": 0.20, "h": 0.5 }
  ],
  "zoneApps": [
    { "exe": "outlook.exe", "zone": 3 }
  ],
  "apps": [
    {
      "id": "general",
      "name": "General",
      "match": "*",
      "keys": [
        { "label": "Snip", "icon": "screenshot", "chord": "Win+Shift+S" },
        { "label": "Clipboard", "icon": "clipboard", "chord": "Win+V" },
        { "label": "Thirds", "icon": "window", "action": "layout:thirds" }
      ]
    },
    {
      "id": "powerbi",
      "name": "Power BI",
      "exe": "PBIDesktop.exe",
      "keys": [
        { "label": "Format", "icon": "brush", "chord": "Alt+H, F, P" },
        { "label": "Refresh", "icon": "refresh", "chord": "Alt+H, R" }
      ]
    }
  ],
  "pinned": [
    { "label": "Thirds", "icon": "window", "action": "layout:thirds" },
    { "label": "Focus 25", "icon": "timer", "action": "focus:25" },
    { "label": "Snip", "icon": "screenshot", "chord": "Win+Shift+S" }
  ]
}
```

The Power BI chords above are placeholders, not checked against the program. Icons are checked against a fixed list in Rust (`ICON_NAMES`; an unknown name is an error naming the set and the key's position, and a test keeps the page's drawn icons equal to the Rust list).

Dev mocks for stills (`?keys=typical|general|nogeneral|idle|many|one|wrong|refuse|problem|library|off`, `?pins=long`, `?hold=<set id or foryou>`, `?source=default`, `?arrange=ok|none|nowin|off`; what waits for For you comes from `?agents=ask`, `?meet=none` and `?net=calm`) are in `wall/src/bridge/devMocks/deck.ts`. `npm --prefix wall run fit-check` checks the deck in sparse, typical and heavy states, For you held, the picker open, and the built-in library sets (twelve pages, the longest labels, a set whose app is not in front), and fails when any part of the deck goes below its floor (the open picker aside), a key label runs outside its tile, two tiles share pixels, the Now heading is cut, or the open picker comes within 16 px of the timeline (checked with the whole library open).

## On Air

The rail's On air button opens the place for running a live show. It has one frame: a modes row at the top left and a page below it for Live, Recording, Presenting, or nothing on air. The code is in `src/onair/` (the pages in `src/onair/v2/`) and `src/styles/onair2.css`; the run of show and the marks file are read and written by `src-tauri/src/wall2_onair.rs`. The day strip stays (the Work kind) and the horizon uses Work's camera (`onair` in `CAMERAS`, the same wide framing). The clock is hidden on On Air: the show timer sits in its place and the time of day stays on the strip. Watt lives here too: every block ends at or above y 510 of the wall, so the band under the pages is his.

- **Modes row.** Live, Recording and Presenting, Auto, and the reason in one line. A dot sits on every case the wall sees on now, lit or not. A click on a segment holds that page (kept in local storage `wall2-onair-mode`; a broken value is Auto); Auto lets the wall choose again. `pickMode` (`onair/modes.ts`, pure) picks: a broadcast YouTube says is live first ("a broadcast is live"), so the comments are on screen even while a recorder runs; then a recorder ("a recorder is running"); then a broadcast starting within 15 minutes or, until YouTube is set up, the browser camera and microphone ("a broadcast starts soon", "mic or camera in use"); then a call ("a Teams call is on" and so on); else "nothing is on air".
- **Live page.** The show timer (it starts by itself from the broadcast's start), the YouTube chips, the run of show line, the comments card and the notes card beside it with a draggable split, the studio keys and the studio lights. Comments are read from YouTube while the page shows; the channel is named once on the comments card.
- **Studio keys.** Eight equal keys in two rows of four (`wall/src/onair/v2/studioSlots.ts`): Full speaker, Presenter, 2 Person and Screenshare on top (the scene keys, which go to StreamYard by their full scene names, Full Screen Speaker first, never by the label the owner types), then Mute mic, Camera off, Mark a moment and Go live. A layout saved with seven keys gains Full speaker at the start of the top row and keeps every saved key and label in order; a saved seven that already holds Full speaker keeps it and gains the first default key it lacks at the end. Every label is 16 px on one line. Solo, Two up, Share and Go live (End show while YouTube says live) send StreamYard's own hotkeys to the StreamYard browser window the owner picked (Pick window, then click that window within 10 seconds). Rust holds a built-in chord for every key: Solo Shift+1, Two up Shift+2, Share Shift+S, Go live Shift+Z and End show Shift+X (two different chords, never a shared toggle). The keys file is never required: an optional `studio` object in `keys.json` may override one key, and any key it leaves out, or gives a chord Windows would refuse, or a missing, unreadable, oversized or damaged file, uses the built-in chord. The heading shows only Pick window, and only while no window is picked. The window and focus checks and the double confirm on Go live and End show are unchanged. Set Start stream and End stream to Shift+Z and Shift+X in StreamYard Settings, Hotkeys, once.
- **Recording page.** Marks today (show time and part, from `lastParts`), the outline, the take timer, the recording keys (Record, Pause or Resume, Stop, Mark a moment, Snip, Hide screen, all through the key deck's press path) and the studio lights block. Pause counts only after Rust took the press without an error.
- **Presenting page.** The talk timer, the call chip, the calendar meeting the call belongs to (`onair/meetMatch.ts`: the meeting whose window, ten minutes before its start to its end, holds when the call began; none gives plain words and a count-up timer), the speaker notes, the call keys (Teams or Zoom from the key library; four off tiles for a browser call) and the studio lights block.
- **Idle page (nothing on air).** The show timer at rest ("Not started. It starts with a broadcast, a recording or a call."), Last time on air, three Get ready cards, Next show notes (every note, formatted, at 22 px), a checklist and the studio lights. Last time on air is a small record the page saves when a page ends (`wall2-onair-last`: when it ended, which page, how long it ran, the marks counted that day; `onair/lastOnAir.ts`), shown as "Live for 58:12" and "4 marks saved" with Open marks.txt. A Get ready card (Live on StreamYard, Recording, Presenting) says what is next for it (the scheduled time from YouTube, "No recorder running", the next meeting with a join link) and carries a Get ready button only when the home app lists a preset with that name (On air, Recording, Presenting, matched without case or spacing). The button sets that preset through the studio write and holds that page. The checklist has the key lights answer and the lights preset that is on, with a button for On air when none is; there is no prompter or Do not disturb row yet.
- **Takes.** `onair/takes.ts` keeps today's takes (`wall2-onair-takes`): a take starts when the recorder signal comes on, a gap under ten seconds is the same take, and the count starts again after local midnight.
- **Empty boxes.** The prompter box on Live, Recording and Presenting is empty until the prompter work lands, and the studio status block waits for the studio keys work.

**YouTube budget on On Air.** Google gives the project 10,000 units a day and the wall's local caps add up to 8,980 at worst: status 2,000 (Check again 40 of it, 200 kept in reserve for the minute reads), chat 3,000, posting 1,500, music search 20 a day at 100 units, own playlist details 20 an hour. The table and the reasons are in "YouTube quota budget" (Live state and chat). An unscheduled go-live is found by the next five minute find (or by Check again); a scheduled one is looked for on each minute read for 15 minutes after its start time. Each of those reads is a find (3 or 4 units, not 1), so a late show spends about 30 to 40 more units and the status headroom covers four or five late shows a day. Check again on a scheduled card is a find too, so its 40 units cover about 10 presses.

### The two files

Both live in the app config folder, beside `feeds.json`. The page never sends a path and never sees the file's own text.

`run-of-show.txt`, UTF-8, at most 32 KB (larger: refused, "run-of-show.txt is over 32 KB"; not UTF-8: refused, "run-of-show.txt is not UTF-8 text"). One item a line:

```text
# Friday stream
// Comments start with two slashes and are ignored.

### Stage pop-out (the prompter box on Live)

The Firefox add-on's pop-out window (the StreamYard stage on the Elgato monitor) is driven from the box under the studio keys: Open or Close, Full screen, the Tools link and one view button per view the add-on lists (Stage, Share, each camera). It replaces the wall's own prompter mirror for Live; the Presenting and Recording boxes stay empty.

- **Server.** `src-tauri/src/wall2_stagepop.rs` runs a sync `tungstenite` server on `127.0.0.1:47231` (fixed; busy gives the state `port busy`, never another port). It accepts a handshake only from an `Origin` of `moz-extension://<id>`, pinned to the first one that says hello (kept in `onair-stagepop.json` in the config folder), and the v2 challenge-response below within 2 s. The pin is checked and set under one lock when a client authenticates, so of two origins that both passed the handshake only the first to authenticate is kept. Text frames only, 8 KiB, 20 inbound frames a second (pings and pongs count), ping every 30 s, closed after 60 s of silence. One client; a newer authenticated one replaces the old. The module logs nothing.
- **Protocol v2 (the add-on follows this).** The raw token never crosses the socket. After the WebSocket handshake the server sends `{type:"challenge", nonce, v:2}`. The add-on answers within 2 s with `{type:"hello", v:2, cnonce, mac}`: `cnonce` is 32 random bytes in base64, `mac` is base64(HMAC-SHA256(key = the pairing code as typed, message = `"stagepop-client|" + nonce + "|" + origin`)), where `origin` is its own `moz-extension://<id>`. The server checks `mac` in constant time and replies `{type:"welcome", mac}` with base64(HMAC-SHA256(token, `"stagepop-server|" + cnonce + "|" + nonce`)). The add-on must verify that `welcome` MAC and send nothing else (no `feeds`, no `window`) until it matches; a mismatch means a different process holds the port, so it drops the socket. Base64 is the standard alphabet with padding; nonces are used as the exact strings sent. A v1 hello (raw token) is refused. A wrong MAC, origin or nonce closes with 1008.
- **Pairing code.** 32 random bytes in Credential Manager (`WidgetWall2/stagepop/token/0`). The only way it reaches the page is the answer to `wall2_stagepop_token("show" | "new")` (shown once, in Tools, under one lock so one caller gets it; a second show says `hidden`; if the settings file cannot be written nothing is handed out; New code drops the connected add-on). A busy port is retried every 5 s. Status and the `stagepop-state` event never carry it.
- **Messages in:** `feeds` (1 to 12 `{key, name}`, `mode` must be listed) and `window` (`open`, `fullscreen`). **Out:** `mode`, `open` (with `left` and `top` when a place is known), `close`, `fullscreen`. The wall shows what the add-on reports, never what it asked for.
- **Commands** (wall2 window only): `wall2_stagepop_status`, `wall2_stagepop_send`, `wall2_stagepop_token`, `wall2_stagepop_placement_set`. Default place: the monitor that is exactly 1024 by 600.
- **Page.** `src/onair/v2/StagePop.tsx`, `stagepopStore.ts`, `stagepopModel.ts`; the Tools block is `src/tools/StagePop.tsx` (under Lights and home). Dev knobs: `?sp=open|closed|waiting|full|busy|off`, `?spshare=none`, `?spcode=ready`, `?spplace=none` (`devMocks/stagepop.ts`). Area script: `scripts/areas/onair-stagepop.mjs` (`npm run fit-check -- --area=onair-stagepop`).

## Welcome | 5
- Say hello and what today is about
## Product demo | 20
- Point it at the real model first
Any other line under a part is a note too
## Questions
```

- `# <title>`: optional, only on the first line that is not blank or a comment; at most 60 characters (longer is cut with an ellipsis).
- `## <part name> | <minutes>`: a part. The name is 1 to 60 characters (longer is cut with an ellipsis); minutes are optional, 1 to 240 (out of range: no minutes). Text after the last bar that is not a number belongs to the name. At most 40 parts; later parts and their notes are skipped.
- `- <note>`, or any other line under a part: a note, at most 160 characters (longer is cut with an ellipsis), at most 12 a part.
- Empty notes and lines past a limit are skipped and counted. Control characters, line and paragraph separators and direction marks are dropped everywhere, and a tab becomes a space.

Notes with no `##` heading read as one list of up to 40. The Notes card's Edit button (one note per line, Save, Cancel, Escape) calls `wall2_onair_save_notes(lines)`: each line is cleaned and cut, empty lines dropped, more than 40 notes or a note over 160 characters is refused with a reason, and the file is replaced atomically (temp file, then rename). The first save over a file with `##` headings, `//` comments or skipped lines keeps one copy as `run-of-show.bak.txt`. Only a leading `- ` is a bullet, so `-5 degrees` keeps its dash.

**Formatted notes.** The Notes card shows each note as formatted text (`onair/NotesFormatted.tsx`, parser and button edits in `onair/notesMd.ts`), with body text at one 22 px size in every width and headings a step larger. A long list scrolls with the wall's shared scroll bar (`ui/scrollbar.css`, a soft fade at the foot through `useListEdge`); there is no "+N more" line. The file stays one note per line, so a block is never more than a line:

| In the note | Shows as |
| --- | --- |
| a plain line, or `- text` | a bullet (an old plain note reads as before, but a note that starts with a marker such as `#`, `>`, `1.` or `[ ]`, or holds stars, backticks, `~~` or brackets, now renders formatted) |
| `## text`, `### text` | a heading, a smaller heading (headings start at `##`; a `#` first line still names the show) |
| `1. text` | a numbered step, counted 1, 2, 3 within its run |
| `[ ] text`, `[x] text` | a checkbox, open or done (shown, not clickable) |
| `> text` | a quote |
| `---` | a divider |
| `**bold**`, `*italic*`, `~~strike~~`, `` `code` ``, `[words](https://...)` | inline marks inside any line |

Nesting is one more leading `- ` in the note for each level (`- - sub` is a bullet inside a bullet; `- 1. sub` a numbered step inside one). The file keeps a heading or any line that begins with a marker behind the file's own `- `, so `- ## Demo steps` is the note `## Demo steps`; a bare `## Demo steps` line is still a part heading, as above. Nothing in the file reader or the saver changed for this: the wall writes `- ` plus the note, and the saver strips that one dash. Rendering builds React elements from the parsed notes and never uses raw HTML. A link's address may hold balanced parentheses (`https://en.wikipedia.org/wiki/Foo_(bar)`). A link is kept only when it begins `http://`, `https://` or `mailto:` with something after it (the same test in the page and in Rust); any other link shows its words with no link. A click sends the address to `wall2_onair_open_link(url)`, which answers `refused` for anything else (checked again in Rust: that prefix and something after it, no spaces or control characters, at most 2000 characters) and opens the rest in the default app.

Edit shows the notes as markdown text (two spaces of indent per level, `- ` bullets) with a button row above it, a row that fits the card's width. Fifteen buttons in the task app's order: Bold, Italic, Strikethrough, Heading, Subheading, Quote, Bullet list, Numbered steps, Checkbox, Outdent, Indent, Link, Code, Divider, Clear formatting. A button wraps the selection in its marks or toggles the marks already there (a line button acts on every line the selection touches); each has its Ctrl shortcut in its tooltip. Below 880 px of row (half width) six buttons stay and the other nine, with the Formatted and Markdown switch, are under More; in a narrow card (the 316 px notes beside a wide chat) fewer buttons stay, as many as fit beside More, and More opens a grid of icons; at 880 px and wider all fifteen and the switch sit on the row. A button's edit goes through the browser's insert command, so Ctrl+Z undoes it one button at a time. Clear removes every mark the parser accepts (bold, strike, italic with stars or underscores, code, links) and the line's block marker. Indent and Outdent keep a done check and a step's number; the Numbered steps button continues the number of the step just above. On the idle page, Edit opens the card over the three Get ready cards at the full 486 px height; the edit box is never under 120 px. Markdown is the editable text; Formatted shows the draft as the card will show it, read only with the buttons off, and Markdown brings the text back with its edits kept. A line is at most 160 characters and a list at most 40 notes, as before. Fit areas: `onair-live` (half and full, formatted, scrolled, edit with the row, More open, the switch) and `onair-modes` (Recording and Presenting); review knobs `?show=rich|richlong` and `?notesscroll=1`.

Open file (`wall2_onair_open` with `show`) writes a starter file with three example parts only when there is no file, never over one, then opens it in the default editor.

`marks.txt` is append only, one line a mark, tab separated: the local time (RFC 3339 with its offset), the show time `hh:mm:ss`, and the part name (control characters, separators and direction marks removed, a tab turned into a space; `-` for none). For example `2026-11-13T10:24:31-08:00	00:42:13	Product demo`. One file for every day; the date is on each line. Past 1 MB a mark is refused ("marks.txt is full; move it aside"): move the file aside and the next mark starts a new one. Today's count reads at most the last 64 KB.

Commands (only the `wall2` window may call them; the file work runs off the main thread; nothing is logged; errors are `not-configured`, `failed` or `refused`):

- `wall2_onair_show()`: `{ state: "ok" | "missing" | "refused", title, parts: [{ name, minutes, notes }], skipped, reason, readAt }`.
- `wall2_onair_mark(showMs, part)`: `showMs` at most 24 hours and `part` at most 60 characters, else `refused`; answers `{ today, last, lastParts }` (the last three show times marked today, and the part of each of those marks in the same order, cut to 60 characters, an empty text for a mark with none). A second call within a second writes nothing and answers the same count.
- `wall2_onair_marks_today()`: the same answer, without writing.
- `wall2_onair_open(which)`: `show` or `marks` only (anything else is `refused`).

Review knobs (development only): `?screen=onair` opens On Air; `?oamode=live|rec|meet` starts held on that page; `?oalast=1` fills the idle page's last time on air; `?show=typical|one|long|rich|richlong|forty|empty|missing|refused|down`; `?marks=0|2|full`; `?oatimer=run|stopped|idle|limit` (running at 42:13, stopped at 42:13, never started, stopped itself at 24 hours); `?openfail=show|marks` makes Open file fail; `?oatake=N` and `?oapaused=1` (today's takes); `?meetnow=1` and `?meetlong=1` (the calendar meeting a call belongs to); `?callbrowserav=1` (a browser holds the camera and microphone); `?whylong=1` (a reason longer than any real one; it wraps to two lines, never cut). With `?meetnow=1` a mock call began at 9:56 unless `callsince` says otherwise. There is no knob that chooses the old page: it is gone. The gallery's `onair`, `onair-live` and `onair-modes` areas draw every page and state, and `fit-check` holds every block in its planned box above y 510, fails on notes cut without a scroll bar or fade, on a "+N more" line, on text under 16 px and on Watt's box (or his click box) overlapping a block; the `onair` area's self-test breaks are `onair-floor` (a block pushed below y 510) and `onair-watt` (Watt lifted onto a block).

### Studio lights

The studio lights control, in two halves: the key lights, reached on the local network, and the home half (presets, room light groups, panel looks, the offer and the chips), reached through the home app. The block on On Air, its Fine tune drawer (x 1680, top 20, 860 px wide) and the Lights chip on Work are in `src/studio/`; the setup is in `src/tools/KeyLights.tsx`; the native side is `src-tauri/src/wall2_keylights.rs` (the rules and their tests) and `wall2_keylights_cmd.rs` (the commands); styles are in `src/styles/studio.css`.

**The home half.** `src/studio/home.ts` (the commands and their checked shapes), `homeStore.ts` (reads, writes, polling, the offer), `PresetRow.tsx`, `RoomTiles.tsx`, `StudioOffer.tsx`, `SheetHome.tsx`, `LightsChip.tsx`; the native side is `src-tauri/src/wall2_studio.rs` and `wall2_desk_token.rs`. It reads the home app's `GET /api/desk/studio` and writes through the routes under `/api/desk/studio/` (a preset, As before, a room light group, a panel look, the key light fallback), always at `homeBaseUrl` in `feeds.json`. A page that shows nothing the home app did not offer: every label, line, level and floor comes from its answer.

- **The page row.** Up to three preset chips in the home app's order (a chip's tip is the preset's line; the one that is on shows a check), As before (dashed and disabled while the home app says there is nothing to go back from, its tip then is "Nothing to go back from"), and Fine tune at the right end (the icon alone when three presets show or the chips' words are long). The summary line is "<preset>: <its line>" while one is on, and "No preset on." with the key light words when none is. While the home app says the preset was changed, the chip reads "On air, changed" with an amber dot and the line says only that it changed since it was set: the flag is narrow (a desk group, look or key light write, or the office switch's brighter, dimmer and preset buttons, after the preset was applied), so the tip says what it can see and that it cannot see the Hue app, voice assistants or HomeKit. A preset that is not On air counts as on until another office switch action or its 30 minute gradient hold ends.
- **The switches.** Key lights is the key light switch above. Panels, Behind monitor and Overhead come from the home app's groups; a knob takes the group's colour when the home app sends one (Panels send none, so the default knob). A group that reports `Needs a Hue zone` (or cannot switch) is dashed and disabled with a tip. A group that does not answer is dim, with its last known state, never shown as live. The wall will not turn off the second of Behind monitor and Overhead (its tip: one room light stays on so the room is never dark around the monitor), and the home app refuses it too ("Room would be dark").
- **Every control shows what was read back.** A click does nothing to the picture by itself: the answer is the home app's fresh read, and that is what shows. Writes run one at a time from the wall (including the key light fallback through the home app); a second click waits for the first to answer, a drag keeps only the newest waiting value per group, and that newest value goes to the end of the queue so it never runs before a preset clicked after the first one. After a preset that sets the key lights, or As before, the key lights are read again through the seam so the sliders show what the lights report.
- **Fine tune.** The sheet is as wide as its column (620 px on On Air), so the voted two-column body is about 280 px each: preset tiles with each preset's line and As before at the top; at the left the key lights (Linked, or split, left above right), at the right Panels (its switch, a brightness slider that stops at 1 percent, and one Effect row), then Behind monitor and Overhead, each with a switch, a short form of the home app's words at the right of the name ("Floor 45%"; the full sentence, "White 80%. Floor 45%", is the tip), and a brightness slider with the floor hatched, marked in amber, and the slider stopping at it. The footer is one line ("Range 2900 K to 7000 K, maker's figure" and "Esc or a click outside closes it"). The sheet never passes y 510, and whatever number of effects the home app lists nothing scrolls and every row shows whole: the Effect row shows the one that is on and opens a list on the stage (a portal, so the sheet's body never clips it), the current one ticked, which Escape closes before it closes the sheet. A group that needs a Hue zone says "Needs a Hue zone" whole on a line of its own under its name. Preset tiles show up to three lines of a preset's line (the whole text is in the tip), and the room sliders hatch the part below the floor. A click outside the sheet or Escape closes it, as the footer says. The wall has no "Last set at" time to show (the home app reports none), so the header carries none. A reason the controls are off shows as one amber button in the sheet's header. With the home part absent the sheet is the key lights alone with the quiet line, as before. Opened from Meet (an opener in no column) the sheet takes the old fixed place, x 1680 to 2540, so its two columns are about 400 px.
- **Save as default.** With a home app that saves defaults (`canSaveDefault: true` in its answer) the sheet can keep the lights as they are as how On air or Recording starts, whichever way it is started. While one of the two is on, this PC may write and something changed, a 44 px bar takes the place of the foot line (`SaveBar.tsx`): "Changed since it was set", under it what changed (key lights, warmth, link, panels, effect, behind monitor, overhead; "Some lights moved" when the change was made before the wall looked; a list longer than its place ends in an ellipsis and its tip has it whole), then Put back (`wall2_studio_restore`) and Save as Recording default or Save as On air default (`wall2_studio_default`). Put back shows only once a default is saved: before that the home app knows only that the key lights go on, not how bright or warm. The preset tile reads "Recording, changed". Changed is the home app's own flag, or a key light or the link moved on the wall since the preset was set, because the wall may reach the key lights directly and the home app then does not know; a key light moved back to how it was set or saved is no change, once a read at least 2.5 seconds after that has said how it was (an earlier read can still show the lights from before); until then any move counts. A new `setAt` on the preset that is on (the dimmer started the same one again) clears what was changed before it, but never a move or a link choice newer than the read that brought it. After a save the bar says "Saved as your Recording default" and "Every Recording now starts like this" with Undo (`wall2_studio_default_undo`, one step back; the lights do not move, so the bar then says what changed again); that line stays until the sheet closes, something changes or Undo. A save waits for key light moves that are still on their way, since the home app reads the lights itself: the wall sends only the link setting. Moves made while the home app reads go out after it. A light that has not settled after 17 seconds ends the wait with "A light did not answer". A refused write, said by the bar alone, says "Not saved" (or "Not put back", "Not undone") with a short reason for 5 seconds, the whole sentence on hover, and the buttons stay. A saved default carries the link setting too: when its preset is applied, put back or first seen on, the wall's Linked switch follows it. The tile of a preset with a saved default shows the home app's short line for it. With such a home app the foot is always 44 px high, so nothing moves when the bar comes or goes; the focus stays at the bar when its button goes away (or moves to the close button with the bar), and the bar's words are announced politely. With an older home app nothing here shows. The On Air page itself has no save control. Dev states: `?studio=recset`, `recfirst`, `recchanged`, `recsaved`, `recundo`, `recagain` (a change in the home app is followed by the dimmer starting it again) and `onairchanged`, with `?studiowrite=` for a refusal; checks in `scripts/areas/studio-home.mjs`.
- **The card on a name.** A tile on the On Air block is two targets: the switch (as before) and the name. A click on the name opens a small card anchored on it, drawn on the stage (340 px wide; 380 px when it gives a reason), its bottom edge 12 px above the tile, with a tail on the name; one card at a time, closed by Escape (focus returns to the name), a press outside, another name, or opening the sheet. The name is a button (`aria-haspopup="dialog"`, `aria-expanded`); the card is a labelled dialog that takes focus when the name is pressed from the keyboard, and Tab past either end closes it back to the name. Key lights: the same brightness and warmth sliders and Linked control as the sheet (apart, one pair for each light), without the range line. Panels: the brightness slider (`wall2_studio_group` with `level`, 1 to 100) and the Effect row, whose list opens beside the card. Behind monitor and Overhead: the brightness slider and the floor line. A group that cannot be switched (needs a Hue zone, no desk token, the home app away, or would leave the room dark) gives its whole reason in the card instead. Every control in a card writes through the paths the sheet uses (`wall2_keylights_set`, `wall2_studio_group`, `wall2_studio_look`); the card adds no command. Code: `GroupTile.tsx` (the two targets), `GroupCard.tsx`, `EffectPick.tsx`, `KeyControls.tsx` (shared with the sheet), `cardStore.ts`; checks in `scripts/areas/studio-cards.mjs`.
- **The offer.** A 68 px bar in place of the preset row and the summary, only while the studio read is good, this PC may write, and a preset with id `onAir` is listed. The show timer starting (also carrying on after a Stop) or a recording starting with no preset on: "Studio lights are not set. The timer started just now." (or "A recording started just now.") with Set for the stream (applies On air) and Not now. The timer stopping (the Stop button, or the timer stopping itself at 24 hours) or the recording ending with a preset on: "The show timer stopped. The room is still on <preset>." with As before and Keep. Each goes away by itself after 60 seconds, comes once per start or stop (Reset raises nothing: the stop was offered once, and a reset is never a start), never flashes or sounds, and applies nothing without a click. A timer restored from storage at launch, and the first signal answer after launch, are not starts. Nothing is read or offered while the page is hidden, and the wall reads the home app for an offer only while a studio surface is shown (an edge with none shown waits up to 15 seconds for the chip that shows a moment later, then is forgotten). A start that ended before its read came back, or an offer the opposite edge made obsolete, leaves no offer.
- **The chips.** The Work chip (and the same chip at the end of the recording line on Meet, 32 px, while Meet shows a call) reads "Lights: <preset>" while one is on (`Lights: On air, changed` when changed; compact, `Lights: <preset>` cut with an ellipsis), else the key light words; an amber dot shows while an offer waits. A click opens the sheet. Hidden when there is nothing to say. Unchanged while the home part is absent.
- **Polling.** One read when On Air opens, when the sheet opens, or when a Lights chip shows, then every 60 seconds while any of them is visible (one shared poll), and one after every write; none while the page is hidden or the display is off.
- **Before the home app answers.** No `homeBaseUrl`, a 404 or 501, or "Studio not set up": the preset row and the three tiles are replaced by "Presets and room lights: the home app does not offer them here yet." with Check again; the key lights work as before and no offer comes. Not answering (failed or no answer): amber "The home app is not answering.", the chips and tiles dashed and dim and not clickable, Try again; the key lights are unaffected. A stale read shows its values with "(not fresh)" after the summary.
- **Writes the home app or this PC will not take.** No desk token on this PC: the state shows, every home control is disabled, and the line reads "These lights are view only here. To switch them from the wall, add the home app's desk token in Tools." with Open Tools (opens Tools at Home app, ringed for 2 seconds). A base the token may not go to (any host that is not loopback or tailnet, `https` included): disabled, "The home app must be reached on this PC or the tailnet to take changes." with Check again; its tip names `homeBaseUrl` and never shows the base. The home app has no desk token: amber "The home app has no desk token yet. Set the same token there." with Try again. The home app refuses the token: amber "The home app refused the desk token. Type it again in Tools." with Open Tools. Both stay until a write works or the token changes. Room dark, busy, a light not answering and no answer in time each show an amber line for 5 seconds, then the page reads again (a slow preset may still have landed, so a timeout is never reported as a failure); an unknown id, a click the wall's own check refused, a missing token, an address the token may not go to and nothing to undo each show one amber line in fixed words for 5 seconds and read again.
- **The key light fallback (the seam).** `keyLights.ts` has a second back end, `home` (the home app's `keys` in its studio answer, written through `wall2_studio_keys`). Per side: `direct` whenever an address is saved, unless the direct back end has answered `no-answer`, `timeout` or `other-model` on every read since the app started and the last good studio read says the home app can set the key lights; then `home`. With no address saved and the home app able to set them, `home`. Otherwise `direct` and its own states show. With no address saved on either side and the home app able to set them, the page treats the lights as set up through the home app: the pair it reports shows and a write goes through it, while Tools still says no address is saved (the store keeps `saved`, what Tools shows, apart from `status`, what the pages show). A write through the home app waits its turn in the same one-at-a-time queue as every other home write.
- **Office moods** (the foot of Unwind, `src/studio/OfficeMoods.tsx`, rules in `moodRow.ts`, reads and writes in `homeStore.ts`). The row is the `office-lights` slot itself: right edge at wall x 2364, top y 662, 34 tall, `width: max-content` from 420 to 1124 (the left limit, wall x 1240, is where the vote found free space in every state; the right edge is 126 px short of the old 2490 so the row ends before the Hide screen control and its grown 154 px pill never covers a chip, Off included; only the five second failure words, 235 px wide, may still reach the Off chip). Empty it is the old 420 by 34 box with no children, `aria-hidden` and no pointer, so every older rule still holds. Shown it is a group named "Office moods": a label pill (bulb, "Office moods"), one chip per mood the home app lists in its order (a 12 px dot in the mood's colour that glows when lit, then the name; 34 tall, at least 76 wide), an Off chip only when the home app's moods answer carries `off.offered === true`, and last a "As before" chip (arrow, words) that sends the studio's `wall2_studio_normal` call and reads the moods again; with no mood on it is dashed and dim, `aria-disabled`, tip "Nothing to go back from", and a click sends nothing (a 409 "nothing to go back from" from the home app is a quiet no-op, no note). The lit chip is the mood the home app says is `active` (`aria-pressed`); Off is lit when `off.active` and no mood is. Above the row's left part (right edge x 1695, y 630 to 656, at most 760 wide, one line with an ellipsis, 12 px left of the tall Spotify panel) an amber line shows only the sticky words, a 5 second failure or the write block; the plain status (a mood's own line, "<name> is on.", "Office lights are off.", "No mood on.", "<name>: asking the home app", and " (not fresh)" for a stale read) is not drawn, because the chips and tips already show it, and stays as a visually hidden `role="status"` live region (`.u-office-live`) for screen readers. The line is positioned over the page, so the row never changes height. Every chip's tip is "<name>: <line>" with a second line for a block, a failure or a write in flight (Off: "Turns the office lights off. No other room changes."); the tip carries the full name and line, because names may be cut. Dot colours come from plain words in the lower-cased mood id (first row wins): music, party, disco (one dot, a blend of the first two colours); camera, video, meeting, call, stream; screen, comfort, soft; focus, bright, read; wind, down, night, relax, calm, evening, warm; work, day; game, gaming, play; anything else a neutral pair. The home app sends no colours. **Fit rule** (`fitMoodRow`): the row as it is when it fits 1124; else the label goes (the group keeps its name); else every name is cut at the largest shared width that fits (long names shrink first), never under 28 px of text (a 76 px chip), ending in an ellipsis; then, with the names at the floor, As before becomes its arrow alone (40 px, `aria-label` and tip "As before"), then Off becomes its power icon alone; twelve moods with Off and Back fit 1124 only that way (about 1100 px), and if even that is too wide the slot clips its left edge instead of spilling over its neighbours (mood chips never go under 76 px). Names are measured with a canvas in the chip font. **States:** nothing is drawn before the first answer, for `not-configured`, `absent`, `studio-not-set-up`, any failed read or an empty list; a stale read dims the chips (the lit one keeps only its outline) (the hidden status adds " (not fresh)"), and clicks still work; with no desk token or a base the token may not go to the chips are dashed with faint dots and `aria-disabled` (still focusable, their tips show) and a click sends nothing; a write in flight turns that chip's dot into a slow spinner (one turn in 1.8 seconds) (still under reduced motion), the hidden status says it is asking the home app and every chip ignores clicks until the answer; a refused or failed write shows an amber triangle on that chip and the amber words for 5 seconds, then the chips show the read that follows. A write's answer is the fresh read and replaces the clicked value; after an Off the answer is trusted and no moods read (the one scheduled after it, the 60 second tick, a join or a token change) runs for about 1.5 seconds, because the lights' own report trails the write; the one scheduled read then comes once while Unwind still shows the row. **Polling:** `useMoodsPolling` reads when Unwind shows the row and the display is awake, then every 60 seconds, plus each write's answer; none while the page is hidden or the display is off; a token change reads again while the row shows. The native Off command is `wall2_office_off`; the page never sends it unless the last read offered Off, and the native side refuses it (`refused`, nothing sent) unless the last good moods read, two minutes at most and from the same `homeBaseUrl` as the request (an entry from another base counts as none, so that base is read first), offered Off. A mood id is checked against the same entry.

- **Studio lights on Home** (`src/home/HomeStudio.tsx`, under the Sound card's now playing line; `NowBlock` with `compact`). Now playing is one 64 px line: a 64 px cover, the title with where it plays under it (the artist and the length are on hover) and the controls at 38 px; with music and the wall's video both on, the second line is the video's title and the controls are music previous, pause and next, then video play or pause and stop. The left column of the card is `.np-col` (399 px; the time bar and the 136 px cover of the older block are not drawn on Home, `MusicFull` stays for the component's own tests). Under the line: a "Studio lights" title; a row with the Key lights switch, the Panels switch and Fine tune (the same `KeyTile`, `RoomTile` and `Trailing` as Meet and On Air); a row with the first three panel looks (`wall2_studio_look`; the rest are in Fine tune; with none listed the row is one dashed Panel looks chip); and a row of three buttons, Gaming, Office Recording and As before, drawn with the Unwind Office moods row's own `Chip` and its tips (the 34 px `u-mood` chip, a little tighter). Gaming and Office Recording find their office mood among `wall2_office_moods` by its id (`gaming`; `recording` or `officeRecording`) first, then by its whole name (Gaming; Recording or Office Recording) in any case, never part of a name; a match sends `wall2_office_mood` and no match is a dashed button; As before sends the same call as the Unwind row. No new native or home app calls. Where the home app cannot serve a part (no studio answer, a mood it does not list, this PC may not write) the part is the wall's dashed, dim state with the reason on hover and sends nothing. Checks: `npm run fit-check -- --area=home-studio` (with `--self-test` for its nine deliberate breaks).
- **Moods: Condo or Office** (`src/home/Moods.tsx`). The Moods heading is two words, Condo and Office; the one showing is lit. Condo is today's mood cards (`wall2_moods`); Office is the office moods from `wall2_office_moods` as the same cards (the plain card art, the mood's line under its name, "On now" on the one that is on). The pick is kept in `localStorage` (`wall2-moods-which`, read and written inside try/catch, this viewer only), the condo until one is made.

  **Brightness nudge (Office cards only).** The card of the mood that is on carries a level bar: a dimmer button, a track with the eye-strain floor drawn as a hatched zone and a tick, the live room level (for example 62%) and a brighter button. The live level replaces the mood's preset line on that card; the other cards and every Condo card are unchanged. Each press is one step (10%) of the lit Hue office lights through `wall2_office_mood_nudge(dir)` (`up` or `down` only); the mood, the gradient hold, the panels and the key lights are not touched, and tapping the mood again resets the level. The home app sends `nudge: { mood, level, floor, step }` on `GET /api/desk/office/moods` only while a mood is on and an office light is lit (floor 45% and step 10% by default); the native side keeps it only for a valid, listed, active mood with every number 0 to 100, and refuses a `down` at or under the floor and an `up` at 100 without sending anything. States: normal (both buttons live); at the floor (dimmer disabled, the word Floor, tip "Floor 45%: dimmer stops here so the room stays bright enough to work"); at full (brighter disabled, the word Max); a write out (the pressed button spins, both ignore clicks, no card spinner); home offline (the last level faded, both buttons dashed, tip "The home app is not answering"); no desk token or a base the token may not go to (dashed, the write block text); music sync running (both disabled, tip "Music sync is driving the lights"); a refusal shows amber words in the heading line for 5 seconds. The bar is a sibling of the card button inside a `.mood-cell` wrapper (Office only), never inside the button. Checks: `npm run fit-check -- --area=home-moods-nudge` (with `--self-test` for its eight deliberate breaks). The undo button on the Office moods row and on Home is called As before; its tip on the Office moods row and on Home is "Puts the office back the way it was before the mood".

**The native commands** (`src-tauri/src/wall2_studio.rs`; the `wall2` window only, off the main thread): `wall2_studio`, `wall2_studio_preset(id)`, `wall2_studio_default(id, linked)`, `wall2_studio_default_undo(id)`, `wall2_studio_restore(id)` (these three only for a listed preset while the last read says `canSaveDefault`), `wall2_studio_normal`, `wall2_studio_group(id, on, level?)`, `wall2_studio_look(id)`, `wall2_studio_keys(which, on?, brightness?, kelvin?)`, `wall2_office_moods`, `wall2_office_mood(id)`, `wall2_office_off`, `wall2_office_mood_nudge(dir)`. Reads use the shared 8 second agent; writes a second agent of the same kind (redirects off) with a 30 second timeout, because a preset runs Hue, Nanoleaf and key light calls in turn. Unlike the older desk reads, the body of a 4xx or 5xx answer is read (64 KB at most), because two 503 answers differ only by their words; only the exact `error` words below are compared, and no part of a body is passed on. Every id is checked against the last good read of its family, kept two minutes at most (older, or none: one fresh read first): presets, groups (`panels`, `behindMonitor`, `overhead`, and only when that group can switch), looks and moods; a level is an integer 0 to 100 sent only with `on: true` for a group that can dim, at least its floor (panels at least 1), because the wall sends nothing the home app would clamp; `which` is `left`, `right` or `both`, never an address, with brightness and kelvin in the key light ranges and only when the last read says the home app can set them. Bodies are built with `serde_json`. A write with no token answers `not-set-up`, a base the token may not go to `needs-private-address`, no `homeBaseUrl` `not-configured`: none sends anything. Only one write runs at a time in Rust (a second answers `busy` without sending). Answers are capped, checked field by field, labels cleaned and cut to 40 characters and lines to 120; at most 6 presets and 6 looks and 12 moods; a colour is `#` and six hex digits; a missing `stale` counts as stale.

| The home app answers | Word |
|---|---|
| GET 404 or 501 | `absent` |
| GET 409 "Studio not set up" (also a write) | `studio-not-set-up` |
| 403 "Invalid desk token" | `forbidden` |
| 503 "desk writes are not configured" | `home-not-set-up` |
| 503 "Light not answering" | `not-answering` |
| 409 "Room would be dark" | `room-dark` |
| 409 "Nothing to go back from" or "Nothing to undo" | `nothing-to-undo` |
| 409 "Not on" | `not-on` |
| 409 "Studio changed, try again" | `studio-changed` |
| 409 "Studio busy" | `busy` |
| 409 "Studio on air" | `on-air` |
| 409 "No mood on" | `no-mood` |
| 409 "At the floor" | `at-floor` |
| 409 "At full" | `at-max` |
| 404 "Unknown preset", "Unknown group", "Unknown look" or "Unknown mood" | `unknown` |
| a write that gets 404 with any other body | `absent` |
| 400 "Bad value", 403 cross-site, 413, 415, 400 "Invalid JSON", 500, any 3xx, a 2xx without `ok: true` or with a bad shape, an answer over 64 KB, anything else | `failed` |
| no answer, a timeout, a connection error | `unreachable` |

A check in Rust that fails answers `refused` and sends nothing.

**The desk token.** Typed once in Tools, Home app, and kept in Windows Credential Manager (target `WidgetWall2/home/desk/0`, one chunk) by `src-tauri/src/wall2_desk_token.rs`; `wall2_desk_token_status` answers `{ set, unreadable }` and never the token or its length, `wall2_desk_token_set(token)` answers `invalid` (empty, over 256 characters, or any character that is not visible ASCII; the value is trimmed) or `failed`, and `wall2_desk_token_forget` answers `failed` only when the token is still there afterwards. The token is read only by Rust, for Clear all (`wall2_desk`) and the studio writes; `homeDeskToken` in `feeds.json` is no longer read, so the two places cannot drift. It is sent only to the configured `homeBaseUrl`, only as the `X-Desk-Token` header, only on a POST to a path built from constants and a checked id, and only when the base host is loopback (`localhost`, `127.0.0.0/8`, `::1`) or tailnet (`100.64.0.0/10`, `fd7a:115c:a1e0::/48` or a `*.ts.net` name), over `https` or `http`; any other host, a public `https` name included, never gets it. Any `*.ts.net` name passes, not only this tailnet's; pinning a tailnet suffix is possible later. Plain `http` to a tailnet address is sent in the clear whenever the tailnet is down, so use `https` where you can. Redirects stay off, so a 3xx is `failed` and the token never follows one. It is never logged or put in an answer, an error, a panic message or a `Debug` output, and the Tools field is emptied from React state as soon as the command answers.

**The block.** Header ("Studio lights", "Office only"), the Key lights switch (on when either light is on; a click turns every light that answers on or off; its knob takes the colour of the light's warmth), Fine tune, and one line: "Key lights 60%, 4400 K", "Left 60%, 4400 K. Right 45%, 4700 K" when they differ, "Key lights are off". States: not set up ("Key lights: type their addresses in Tools" and an Open Tools button that opens Tools at Key lights, no Fine tune); one light does not answer (dashed amber tile, "The right key light is not answering. The other one works.", the other light still switches); neither answers (dashed amber "Key lights are not answering", Check again, nothing spins); a different answer shape says "Key lights answer differently than expected". A slider's number and its ARIA value are always what the light last reported; the thumb says where it was asked to go: it follows the pointer only while the button is down (or a key is held) and stays at the requested place only while a write is out, then goes to the reported value (at once on letting go when nothing is out). A write a light did not take, whether it answered with a word or accepted it and still reports the old value (more than 2 percent or 100 K from the request), springs back and says "The left key light did not take that change" in amber for 5 seconds; a read back within the light's own rounding counts as taken. Answers always apply newest first: a slow read that began before a write never lands after the write's read back, and when a write for both lights and one for one light overlap the older answer never lands after the newer one. A side with no saved address is "not set up" (Open Tools), never "not answering"; one light on its own gets one pair of sliders and no Linked chip.

**Fine tune.** One brightness slider (3 to 100 percent) and one warmth slider (2900 K warm to 7000 K cool, steps of 50 K) moving both lights; the Linked chip splits them into Left and Right. Moving a slider on a light that is off turns it on, as the light's own app does. Linked with two lights that report different values: the sliders show the left light, a "Not matched" note says so, and the first move sets both lights to the shown values and the move. One light that does not answer splits the pair by itself: its side says "not answering" with Try again and a grey thumb, and the other works. The range line ("Range 2900 K to 7000 K, the maker's figure") is the maker's stated range; the light does not report its own. Escape, a click outside or 2 minutes with the pointer away close it, as Tools does. Keyboard: arrows, Page Up and Down, Home and End.

**The Lights chip** (Work, 32 px, after the Recording chip, only while a recording runs): "Lights: key lights 60%" (both on and matched), "Lights: key lights on" (on, not matched, or only one answers), "Lights: key lights off", "Lights: key lights not answering"; hidden when the key lights are not set up. A click opens the same drawer over Work. The drawer takes focus when it opens, keeps Tab inside and gives focus back to what opened it; it closes when the place changes. The Agents header gives way for the chip as it does for the others (`HeaderFit`), and the chip gives way first: when the header is tight the chip's words shorten to "Lights 60%", "Lights on", "Lights off" before any other part of the header compacts.

**Reading.** On opening On Air (or while the chip or the drawer is up) and every 30 seconds while visible; after every write the native side reads the light back and the page shows that. Nothing is read while the page is hidden or the display is off.

**Setup (Tools, Key lights, under Sources).** Two rows, Left and Right: Not set up with a Set up button, or Saved with Test, Change and Forget side by side, and the row's second line says the state in full ("Left key light answered at 9:42 AM", "Left key light: no answer"). The address is typed once in a field (placeholder `192.168.x.x`, Enter saves, Escape closes the field) and kept by Rust in `keylights.json` in the app config folder (written to a temporary file and renamed; the page never reads it back and nothing ever shows it again). Test reads the light once. Forget removes the address. The page and the native commands name a light only by the word `left`, `right` (or `both` for a write).

**The address rule.** A literal IPv4 address in 10.0.0.0/8, 172.16.0.0/12 or 192.168.0.0/16, written plainly: four decimal parts, no leading zero in a part, and no host name, port, path, scheme, user, password, space or IPv6. Link-local (169.254.x.x), loopback and public addresses are refused (`bad-address`). A hand-edited `keylights.json` goes through the same rule when read.

**The key light interface** (as the maker's own app and community write-ups describe it; proved here against a fake transport only, never against a real light). Plain HTTP on port 9123, no sign-in; requests go only to the two saved addresses; connect timeout 1.5 s, whole request 3 s, redirects off (a 3xx is `failed`), answers capped at 16 KB (`too-big`).

```text
GET  /elgato/lights        -> {"numberOfLights":1,"lights":[{"on":1,"brightness":60,"temperature":227}]}
PUT  /elgato/lights        <- {"numberOfLights":1,"lights":[{"on":1,"brightness":60,"temperature":227}]}   (Content-Type: application/json; only the fields that change)
GET  /elgato/accessory-info   (Test only: the product name, kept as letters and digits in the log)
```

Brightness is a whole percent, 3 to 100 (written values are clamped). `temperature` is a mired-like number, 143 to 344 (clamped); kelvin = round(1 000 000 / temperature), shown to the nearest 50 K (143 is 7000 K, 344 is 2900 K). The web view speaks kelvin only. An answer that is not this shape is `other-model`.

**Writes.** Per light at most one write in flight, at least 100 ms apart, the last value always sent, then one read back 250 ms after the last write (a burst of 20 values sends a few writes and one read back). The page also keeps only the latest value for a light while one write is out.

**Fixed words** (every command's only error text): `not-set-up`, `bad-address`, `no-answer`, `timeout`, `failed`, `too-big`, `other-model` (an answer that is not exactly one light), `refused` (a window that is not `wall2`, or a side that is not `left`, `right` or `both`), `slow-down` (too many address saves, tests or reads) and `busy` (too many writes already waiting on one light). `slow-down` and `busy` are quiet: Tools says so in a plain line and the block shows nothing (the next read corrects it). An address is never in an answer, an error word, a log line or a panic message.

**Native limits.** At most 4 address saves a minute (any answer counts), then `slow-down`. One test or read per side per 500 ms: a call inside that time gets the last answer (or `slow-down` when there is none) and never waits; a write forgets the kept answer. Writes: one worker per light with the latest wanted value; at most 4 callers wait on its answer, a caller past that gets `busy` at once with its value still handed over, so a flood holds at most 5 workers a light.

**keylights.json.** A value that fails the address rule leaves only that side not set up, and a save of either side keeps the good one. A file that is not a JSON object reads as both sides not set up, and Tools says once "The saved addresses could not be read. Type them again." until an address is saved.

**Commands** (only the `wall2` window; the network work runs off the main thread): `wall2_keylights_status()` is `{ left: { set }, right: { set }, unreadable }`; `wall2_keylights_set_address(side, address)` and `wall2_keylights_forget(side)` answer nothing but success or a word; `wall2_keylights_test(side)` is the light or a word; `wall2_keylights_read()` is `{ left, right }`, each a light `{ on, brightness, kelvin }` or a word; `wall2_keylights_set(side, on?, brightness?, kelvin?)` is `{ left, right }` read back after the write, null for a side not written.

**The log**, `wall2-keylights.log` in the app log folder (64 KB, one older file): one line for each Test, each failed read and each write, with the UTC time, the side, `read`, `write` or `test`, the HTTP status or the fixed word, milliseconds, and for a write the numbers sent and the numbers read back. Never an address, never a body other than those numbers:

```text
2026-11-14T17:40:02Z left test 200 48 product=ElgatoKeyLight
2026-11-14T17:41:00Z right read no-answer 1503
2026-11-14T17:42:11Z left write 200 112 sent on=1 bri=60 temp=227 back on=1 bri=60 temp=227
2026-11-14T17:42:30Z right write timeout 3001 sent bri=40
```

**The seam.** `src/studio/keyLights.ts` holds one interface, `KeyLightBackend { read(), set(target, patch) }`, and two back ends: `direct` (the commands above) and `home` (the home app passing the key lights through; see "The key light fallback" below). `chooseBackend` picks one per side.

**What the home app answers** is the contract above: `GET /api/desk/studio`, `POST /api/desk/studio/presets/:id/apply`, `/normal`, `/groups/:id`, `/looks/:id/apply`, `/keylights`, `GET /api/desk/office/moods` and `POST /api/desk/office/moods/:id/apply`. Everything here is proved against fakes and mocks only.

Review knob (development only): `?keys2=none|both|off|left-silent|right-silent|neither|other-model|mismatch|writefail|stuck|right-unset|right-unset-silent|unreadable` for the key light commands (`none`, the default, is the day-one state). The gallery's `studio-lights` area has the states (not set up, matched, off, differing, one silent, neither answers, a different model, the drawer linked, split, not matched, one silent and off, a write the light did not take, the Work chip in four states, the Tools section empty, saved, tested, typing and refused). `fit-check` holds the block inside x 1920 to 2540 from y 314 with the footnote below it still above the strip, controls 40 to 48 px, text 16 px or more, the drawer inside the wall above the strip, the Tools section inside the Tools drawer with no cut text, and the Lights chip one 32 px line that leaves the Agents header uncut and the waiting line at least 160 px; its self-test breaks are `studio-block`, `studio-controls`, `studio-text`, `studio-drawer`, `studio-tools` and `studio-chip`.

The home half is checked by `scripts/areas/studio-home.mjs` (gallery states for every state above, and fit rules for the block, the preset row, the switch row, the sheet linked and split, the offer bar, the Work and Meet chips and the Tools section, each with a self-test break: `studiohome-block`, `studiohome-presets`, `studiohome-switches`, `studiohome-sheet`, `studiohome-offer`, `studiohome-meet`, `studiohome-tools`).

Review knobs for the home half (development only): `?studio=absent|notsetup|ready|onair|recording|changed|stale|nozone|down|lost|slow` (`absent`, the default, keeps every older page as it was; `lost` is good until the sheet is opened, then the home app is gone; `slow` answers a preset after 3 seconds), `?studiowrite=ok|forbidden|homeunset|dark|busy|lights|unknown|unreachable` (the answer of every write), `?desktoken=unset|set|unreadable|insecure` (`unset` is the default, `insecure` is a token the base may not carry) and `?office=absent|empty|two|five|six|twelve|down` (the moods the home app lists; `absent` is the default and leaves the slot empty; `twelve` has names near 40 characters and lines near 120), `?officeoff=none|offered|on` (`none`, the default, sends no `off`: no Off chip; `offered` shows Off; `on` is offered with the lights off), `?officemood=<id>|none` (the mood on at the start), `?officestale=1` (the answer says stale), `?officeslow=1` (a mood or Off write never answers), `?officelevel=0..100` (the office level behind the mood that is on, 62 by default) and `?officenudge=none` (the answer carries no nudge). `?studiowrite=nomood|floor|max` answers every write with the `no-mood`, `at-floor` or `at-max` word. `?studiowrite=onair` answers every write with the `on-air` word. Mock values are invented.

The Office moods row is checked by `scripts/areas/office-moods.mjs` (gallery states for every state above, a hovered and a focused chip, twelve long names under the tall Spotify panel, beside a tall saved playlist, the leave banner, the Watch drive-in and a tall own playlist; fit rules for the row's box, the amber line's box, no drawn plain status line, chip sizes, nothing else drawing inside either box and text of 16 px or more, each with a self-test break: `moods-left`, `moods-line`, `moods-small`, `moods-text`). The shared slot rule in `fit-check.mjs` takes a slot 420 to 1124 wide, allows content only while `data-moods="shown"`, and leaves the row and its line out of its "nothing else enters the slot" scan.

## Content security policy

Set in `src-tauri/tauri.wall2.conf.json` under `app.security.csp` (Ridgeline only;
the old app's config is untouched). It allows own files (`'self'`), data: images,
own fonts, connections to the Tauri IPC (`ipc:`, `http://ipc.localhost`,
`https://ipc.localhost`), pictures only from the card's own picture hosts (`img-src` lists
`https://*.scdn.co`, `https://*.spotifycdn.com` and, for the
YouTube library's thumbnails, `https://i.ytimg.com`), no weather service (the weather is read natively), and frames from the two
video players only (`frame-src https://www.youtube-nocookie.com https://player.twitch.tv`,
in `csp` and `devCsp`, for Unwind's Watch tab), and recordings only from the Captures card's own scheme (`media-src https://wallcap.localhost`,
in both). Everything else is
denied (`default-src 'none'`); no `unsafe-eval`, no `unsafe-inline`. React sets
inline styles through the CSSOM (`element.style`), which CSP allows. To reach a
new host, add it to `connect-src` (data from `fetch`), `img-src` (pictures) or
`font-src`, and rerun the schema check: validate the file against
`node_modules/@tauri-apps/cli/config.schema.json`. `devCsp` is the same policy for `tauri dev`, plus the Vite origin and websocket
(`http://localhost:1421`, `ws://localhost:1421`) and inline scripts and styles,
which Vite's hot reload injects. Keep the two in step when you add a host.

Both policies also carry `frame-ancestors 'none'`: the wall is never framed. Script inside a
player frame (an ad, a Twitch extension) could otherwise load the wall's own page in a frame
of its own, where it has the wall's origin and every command, and lay it unseen under the
owner's clicks on the video. As a second guard, for a runtime that does not enforce
`frame-ancestors` on the app's own protocol, `src/main.tsx` checks `window.top === window.self`
(`ui/topWindow.ts`) and only then imports `src/boot.tsx`, which holds everything that installs
a listener or calls a command. The Rust test `wall2_watch::tests::wall2_policies_refuse_framing`
holds both policies to `frame-ancestors 'none'` and to exactly the two `frame-src` hosts.

## Tools

The rail's Tools button (pressed while open) opens a drawer over the right third of any place: 806 px wide at x 1734, top 20. Escape, its close button or a click outside close it, and it closes by itself after 2 minutes with no pointer over it. Escape is taken by the drawer (the key press is marked handled, and `fullscreen.ts` ignores an Escape another layer already took), so in fullscreen it closes the drawer and stays fullscreen. While a browser sign-in waits the idle close holds; closing the drawer on purpose during a wait cancels that sign-in (calendar or Spotify) and the next open says "Sign-in cancelled" for a few seconds. The code is in `src/tools/` and `src/styles/tools.css`.

- **Accounts.** Each calendar account from `useMeet(true)` (the same hook Meet uses, reading on any place while the drawer is open) with its state line and Sign in, Sign out or Try again; Spotify from `src/music/spotify.ts` (Not set up, with a hover naming `spotify.json` in the app's config folder, and no button, when it has no `spotify.json`). YouTube (see "YouTube" above) is the row under Spotify, with its Set up form (the form takes the left column while it is open, so Video look and Keys file are hidden until it closes) and a line with its two required links. While a sign-in waits, the row says "Waiting for the browser" and has Cancel. There is no Twitch row: Twitch has no sign-in yet, and a button that does nothing is never drawn. A sign-in or sign-out refreshes Meet and Work's calendar read at once.
- **Sources.** One row each for Calendar, Tasks, Agents, Home, Sound, Music, Weather and Box: a dot (mint fresh, amber stale or failing, red down or not set up, grey nothing read yet), the last good read as a clock time or "never", the store's own reason on hover, and Retry, which runs that store's existing refresh and stays busy until that read settles (15 seconds at most); a second click while it runs starts nothing. Music's Retry says "Nothing is playing to read" when its poll is not running. The rules are in `src/tools/sources.ts` and use each store's own stale rule: the agents helper's `agentsStale`, Home's alarm age, Sound's two minutes, the weather card's "updated N min ago" age, Music's 2 second poll. Tasks, Sound and Box keep their state inside their hooks, so each hook reports every read to `src/tools/reports.ts` and registers its own refresh while mounted; when no screen has it mounted, Retry (and opening the drawer) reads the same command once. Home here is the home app's security read, which is also what the rail's alarm dot uses.
- **Video look.** The chips are the Watch looks (`LOOKS` in `src/unwind/watch/looks.ts`) and use the Watch store's `setLooks`: picking one sets one look for everything (the sheet's "Same for all"). When Watch is set to "Each source its own" no chip is lit and the hint says so. There is no Off, because the Watch store has none.
- **Weather in the scene.** Two chips, On and Off (on by default), under Video look: rain and wind from the forecast on the mountains and on Watt (see "The weather layer" and "Watt in rain and wind"). Stored as `{"on":true|false}` under `wall2-scene-weather`; a bad or unreadable value reads as on. Turning it off fades the scene's weather out over 8 seconds and puts Watt back to a dry day.
- **Keys file.** "keys.json, N keys, read 8:02 AM" counts the keys the file names (its own sets and its pinned keys, not the built-in sets). A refused file shows in amber with the whole reason on hover; no file says "No keys.json. Defaults in use". Reload forgets the shared read and asks `wall2_keys_summary` again. Open calls `wall2_open_keys_file`, which takes no argument: Rust opens `keys.json` in the app config folder with the default editor, or the folder when there is no file yet, and only answers `not-configured` or `failed`. Only the `wall2` window may call it.
- **Key lights.** Under Sources: Left and Right, each Not set up (Set up) or Saved (Test, Change), the address typed once and never shown again. See "Studio lights" under On Air. Open Tools on the On Air block opens the drawer with this section ringed for 2 seconds.
- **Home app.** Under Key lights: one line, "Desk token", its state (Not set, Set, or "The saved token could not be read. Type it again." under it) and Set up or Change and Forget. Set up opens a password field (autocomplete off, no spell check; Enter saves, Escape closes the field only, Cancel too), Save and Cancel; the token is kept in Windows Credential Manager, never shown again, and the field is emptied as soon as the command answers. After a save or a forget the studio is read again and a kept amber line on On Air goes. The Sources rows above it are 34 px high (they were 44) so the drawer still ends above y 720 with the extra section. See "Studio lights" under On Air.
- **Build stamp.** The footer reads `wall2_build_info` as the clock's tooltip does.

What Tools reads that the screens did not: opening it starts the account reads (the same reads Meet makes), reads Tasks, Sound and Box once when no screen has them mounted, and polls the keys file every 2 seconds while it is open (Work's deck already does that).

Review knobs: `?tools=1` opens the drawer on load (`?tools=accounts` rings Accounts), `?youtube=off|out|waiting|in|again|broken|brokenout|down|refuse|rejectsave` picks the YouTube row's state (development mock only) and `?keys=refused` makes `wall2_keys_summary` refuse the file with a long reason. `fit-check` holds the drawer inside x 1700 to 2560 and y 0 to 720, clear of the rail, with no cut text that has no tooltip, holds the YouTube row, its form, its hint and its links line inside the Accounts column with text 16 px or more, controls 32 px or more and a row built like Spotify's, and holds Meet's upper right filled in every Meet state (the Later card carries a plain line when there is no list).

## Hide screen, on every place

One control, mounted once by the app (`ui/ScreensOffLayer.tsx`, styles in `styles/screens-off.css`), draws the same
way on all eight screens: Work, Home, Meet, On Air, Unwind (Listen and Watch), Zen and Dream. It is an icon alone,
36 px, in the lower right corner of the wall (20 px in from the right and bottom edges, stage x 2504, y 664), quiet
until you point at it. On Work, Home, Meet and On Air that spot is the end of the day strip, just past the day's last
hour.

- **What it does.** Hide screen turns every monitor off until a key or the mouse is touched. Click it: it reads
  "Hiding" for half a second, the monitors go dark, and any key or a real move of the mouse brings them back. While
  the screens are hidden and the helper is watching, it reads "Cancel hide" (cyan); a second click cancels and leaves the
  screens as they are. A double click sends once. If the helper cannot watch input the screens stay on and the pill says
  "Could not watch input" for five seconds (the pill stays grown while the words show, so nothing lands on the place
  beneath). The commands, the half second and the `monitors-off-mode` event are unchanged (`ui/ScreensOff.tsx`).
- **Pointer and keyboard.** Under the pointer, or with keyboard focus, it grows to the left (its right edge and icon do
  not move, and its 36 px box never changes) into a pill that reads its name, in place of a tooltip; it is a button in
  the tab order with the usual focus ring, and Enter and Space work. Under reduced motion the name just shows. At rest
  it is one step brighter than the built icon was (the dim colour at 0.8 where the built one was the faint colour at 0.7);
  Hiding is at 0.6. Measured on the real pixels behind it (2x stills of each place's resting icon with the control hidden,
  the 36 px box, the declared colour at 0.8 over each background pixel), the usual contrast is 6.3 to 6.5 to 1 on every
  place. The lowest is lower where bright grid lines run under the icon: 2.98 to 1 on one pixel on Unwind Listen, 3.30 on
  Unwind Watch, 3.61 on Home, 3.77 on Meet and On Air, 4.18 on Zen, 4.68 on Work, 4.87 on Dream (on Listen 7 percent of
  the box and on Watch 5 percent sits under 3.7 to 1; one pixel in 5184, on Listen, is under 3 to 1).
- **What it covers.** At rest, nothing. Grown, the pill (154 px; 235 px with the failure words) covers only the last
  hour of the day strip's bottom rows on the four places that have one, and only while you point at it.
- **Drawers.** It sits above each place's own content and below the drawers: with Tools, the Day drawer or the Agents
  panel open it takes no pointer and no focus (the drawer's rounded corner does not leave a sliver where it can be hit).
- **Zen and Dream.** Both draw over the whole stage, so there the control rides one step above them. On Zen the Leave
  button and the waiting line sit 28 px higher (`.zen-br`, bottom 72) and on Dream the "Click anywhere to wake" hint sits
  further left (`.dream-hint`, right 190: it drifts up to 15 px, and the grown pill starts 174 px in), so the grown pill
  never covers them. A click on the control hides the screens and does not wake Dream; a click anywhere else on Dream
  still wakes it.
- **The two keys that also do it.** The Work pinned key (Hide screen, `strip-dark`; the owner can unpin it) and the
  fourth On Air recording key stay as they are. All three run the same command. Pressed while the screens are already
  hidden, a key says "Screens are already off" where the corner control cancels.
- **Checks.** `ui/ScreensOffLayer.test.tsx` (mounted once, the same box, drawers, Dream) and the `hide-screen` area of
  `scripts/fit-check.mjs` and `scripts/gallery.mjs` (`scripts/areas/hide-screen.mjs`: the same 36 by 36 box on all eight
  screens, grown inside the stage over nothing outside the day strip, the failure pill's width, Zen and Dream neighbours
  clear, inert with a drawer open). Dev knobs: `?hide=fail` (the failure words after a click) and `?hide=on` (it reads
  Cancel hide after a click).

## Fullscreen keys

F11 and Ctrl+F11 toggle true fullscreen; Esc leaves it (only while fullscreen; an Esc pressed during a toggle is queued and applied when it finishes).
There is no rail button for it: the wall always runs fullscreen. Key repeats are ignored and nothing happens in a plain browser. The handler is
`wall/src/ui/fullscreen.ts`, installed from `boot.tsx`. Leaving fullscreen
restores the outer position and size saved just before entering fullscreen.
One change runs at a time (a second request while one is in flight is ignored).
`src-tauri/capabilities/wall2.json` adds `core:window:allow-set-fullscreen`,
`allow-set-position` and `allow-set-size` (Ridgeline only). Reading the state
(`isFullscreen`, `outerPosition`, `outerSize`) is already in `core:default`.

## Pointer and touch

The owner drives the strip with a mouse. The app root still sets `touch-action:
manipulation`, controls do not select text or flash a tap highlight, and rail buttons
show a pressed state on `:active`. Hover is a nicety (a cyan title on a task row, a
tooltip on the ribbon's row icons); nothing depends on it. The rail buttons stay 72 by
72. Inside cards the older touch sizes (72 px, and 52 by 44) no longer apply: controls
are sized for a mouse, about 32 to 40 px tall (Meet's buttons are 40 and its Join rows 36; the centre fill's buttons, chips and
stepper are 40, the Room card's mood chips 40, "Try again" 36). The Home chore ticks keep
their 52 by 44 rows with no shared hit area between rows.

## CI

`.github/workflows/build-windows.yml` has a `wall-web` job (Ubuntu: install,
type check, test, build) and, in the Windows job, a second build uploaded as
the `widget-wall-2-windows` artifact.

## Hidden call and leave signals

`wall/src/signals/` derives call, recording and leave state without rendering it. The
native side reads the current user's Windows microphone and camera consent records every
two seconds, emits only fixed program categories, and fails closed when the registry
cannot be read. It writes fixed words to `wall2-signals.log` in the app log directory.
Native records have 1,800 reserved lines. Page-derived records start with `page`, use a
separate queue, are rate limited, and can use at most 200 lines, so they cannot hide native
device edges. Calendar blocks longer than 24 hours are refused before time-zone conversion.

Development query knobs are `?call=teams|zoom|browser|none`, `?camera=1`, `?rec=1` and
`?leave=<minutes until leaving>`. The call knobs fill the hidden store only (no screen uses a
call yet). `rec` and `leave` now show the recording chip, the Recording keys and the leave
banner, as below.

### Leave-soon banner and recording mode

**Leave banner** (`signals/LeaveBanner.tsx`, mounted once in `App.tsx`). A calendar block whose
title says "(10:45 start)" (the real start; `parseRealStart` reads only that wording) is a travel
block: the block's own start is the time to leave. From 30 minutes before it the banner reads
"Leave in 12 min. Doctor's appointment starts 10:45" in cyan with a quiet "turns amber at 5
minutes". At 5 minutes and under it turns amber and shows Dismiss. From the leave time it reads
"Leave now." until 10 minutes later or the real start, whichever comes first, then goes. The
text is a button that opens the event in Outlook (`wall2_open_event`); the hover card gives the
block's time and the real start; a long title is cut with an ellipsis and shown whole on hover.
Dismiss hides it for that event only, until its real start (kept in local storage, inside try and
catch, and cleared once the event is over). It is never shown while the meeting list is stale or
failed, or the signals are unknown, and not on Zen. On Work it sits over the Agents header (x 624,
y 12, 1290 by 50) and hides the header while it shows; nothing moves. On Home, Unwind and Meet
the top band holds controls, so it sits in the empty band above the ribbon (y 528) and covers
none. The signal store drops an event at its leave time, so the banner keeps the last one for its
"Leave now" window while the event is still in the meeting list.

**Recording mode** (a recorder, Camtasia or OBS, holds the microphone or camera). A small red
"Recording mm:ss" chip (time counts from when the wall first saw the recorder on; the hover card
says so) shows in the Agents header on Work (it shrinks to a dot and the time when the header is
tight), inside the leave banner when that shows, and in the band off Work (at the right of the
centre on Work when the helper is down and there is no header). Not on Zen. In the Now row, Auto
shows a "Recording" page: Stop recording (red edge), Pause, Mark moment and Snip, the deck's own
key tiles in the capture colour at the same height. Stepping by hand still works, Hold wins, and
Auto returns by itself when the recording ends. `isQuietForRecording()` in `signals/store.ts` is
the selector for Watt to keep quiet (not wired in here).

**Rust, guarded.** The three recording keys (`rec-stop` F10, `rec-toggle` F9, `rec-marker` Ctrl+M)
belong to the Recording group, whose keys go only to Camtasia or OBS in front; Camtasia's recorder
hotkeys are global, so these three may be sent whatever is in front (the PowerToys tool keys
below are the only other keys that may). All of these must hold (`send_pass` in `wall2_keys.rs`, with a test for each): the library id is one
of the three, its chord is exactly the fixed one, and the native recording signal
(`wall2_signals::recording_now`, read in Rust inside `wall2_keys_send_library`, after the window
check, never taken from the page) is on. The pass is a value only that function can build; a key
of a set never gets one; Win+L and Ctrl+Alt+Delete stay refused. The page sends only a library id.

**PowerToys tool keys.** PowerToys Run, Color picker and Copy screen text (`TOOL_KEYS`: `pt-run`,
`pt-color`, `pt-ocr`) open a PowerToys tool over the whole screen and act on no window, and
PowerToys catches their shortcut whatever is in front. So `send_pass` also grants them the pass,
by library id only, when the tool is on in PowerToys and its shortcut is still the default
(Alt+Space, Win+Shift+C, Win+Shift+T). A shortcut changed in PowerToys gets no pass and is
checked like any other key, since it could be anything (Alt+F4) and PowerToys may not be running. Before this pass they went to the window
last in front, and once that window had closed (the Text Extractor's own capture overlay is one)
the key answered "That window is not open any more". Keep window on top and Paste as plain text
act on the window in front and keep the check.

## Zen and Dream

`wall/src/zen/`. The Zen button in the rail opens a calm full-stage view over everything
else (the rail and clock are hidden under it). It is front end only: it does not change
the system volume, Do Not Disturb or the focus timer.

- **Picture.** Zen draws the wall's own horizon (sky, ridge and lake) on the Unwind camera: `cameraFor('zen')` is the Unwind
  preset and `HorizonCanvas` keeps its one canvas running while Zen is open. The ridge lines follow the breath, not the music:
  `zen/stage.ts` is the one record Zen writes and the frame loop reads (`running`, `pattern`, `startedAt`, `dreamAt`, and the
  `sample(u, tau)` the echo calls), with no React state in the loop. A running session drives the lines with `breathLevel`
  (0 at empty, 1 at full, the phase word's own curve); the start screen breathes softly by itself (`idleBreathLevel`, 14 seconds,
  never still). Each line shows the breath a moment earlier, so a swell runs back through the lines. The lake mirror is brightest
  on the out breath. Zen ignores audio and draws no grid pulse. The renderer is not edited. The rail, the frame's clock and a playing
  Watch video are hidden under it (`frame.css`); the video plays on. Under reduced motion it is one still of the ridge at rest.
  There is no flame video: it was blocked by the release policy (`default-src 'none'`, no `media-src`) and is gone, with its stills.
- **Breath** (`Zen.tsx`, `Breath.tsx`, maths in `model.ts`). The only activity (Body scan, Candle and Intention are gone). Four
  pattern chips (Calm 4-2-6 default, Box 4-4-4-4, 4-7-8, Even 5-5; in, hold, out, hold; a zero hold is skipped), remembered in
  `localStorage`, then the lengths 3, 5 and 10 minutes and Start. While a session runs the phase word and seconds left sit over the
  lake (no ring). With no input for 20 seconds the start screen's chips and words fade out and return on any input. Watt stands on the shore.
- **Zen layout** (`Zen.tsx`). Top left: the clock. Bottom left: the pattern and length chips and Start, or while a session
  runs "FIVE MINUTES OF ZEN" with "N:NN left.". Bottom centre while a session runs and is not ending: "Click anywhere
  to end early" at 16 px (a click outside Leave ends the session). On entry, keyboard focus starts on the chosen length. The chosen length is the
  one filled chip; keyboard focus is a separate offset ring. Leave is at least 36 px tall. Bottom right: Leave, and "After this:
  N things are waiting." from the same task feed as the Work card (hidden when it is not set
  up or empty; the "Neither is urgent." line shows only when every task has a quadrant and
  none is urgent). The feed returns at most 3 tasks, so a full list reads "3 or more things are waiting." with no urgency line.
- **Dream** (`Dream.tsx`). The picture fades to black over the first minute (`dreamFade`, canvas opacity), then the canvas is hidden and
  not drawn at all (reduced motion: black at once); waking brings it back. The guide is hidden, and the screen
  follows the concept: a large thin clock at left centre (about half white) with the date
  under it, a Tomorrow card at right centre (tomorrow's first meeting from the same feed and
  rules as Unwind's Tomorrow: "as of" when cached, hidden when too old, one line when the
  calendar cannot be read, absent on a clear day), and a quiet 16 px status line at bottom
  left (agents still working and whether one needs the owner, only from a fresh helper
  answer, the part that says an agent needs the owner in amber with a small amber dot, since nothing can be hovered there; the lights mood that is on, only when this wall set one in the last three hours).
  The hint reads "Click anywhere to wake"; moving the mouse does not wake it (the strip sits right under the main monitor, so the pointer
  wanders onto it). Nothing is bright. All the text (clock, date, card, status, hint) sits in one layer that drifts by transform alone along a
  closed 30 by 20 px path, one lap in 20 minutes, so no pixel stays lit for hours; under reduced motion it holds one of four points for 7.5 minutes, then
  jumps to the next. The status line is at 54 percent and the hint at 40 percent, the card has no frame. Nothing else moves except Watt. Watt sleeps in the corner (the `SheepSvg` sleep pose from `buddy/Watt.tsx`,
  at x 1226, ground line 688). The dimmed state starts when a session ends (the guide fades out
  first), or by itself late at night: from 10 PM until 6 AM local time, once the PC has had no
  input for ten minutes. "Input" is the PC's idle age from `wall2_idle_state` (idle seconds),
  asked every 10 seconds while Zen is lit, after the dim hour and the page is visible, so typing in
  another app keeps Zen bright; a click or key on the wall after the question was sent voids that
  answer. When the command is missing or fails (a browser, dev), the wall's own pointer, wheel and
  key input is the fallback. The hour (18 to 23) and the wait (1 to 60 minutes) are the
  `zenDimHour` and `zenDimWaitMin` settings. From 6 PM Zen shows a quiet line under the session controls that says when it dims. A click
  wakes back to Zen; it dims again only after another quiet wait. Leave returns to Work.
  `openDream` (Unwind's Dream tab, removed later) opens Zen already dimmed.
- **Dev knob.** `?dreamage=<seconds>` (development builds only) opens Dream that far into its fade, for stills.

## Small fixes on Unwind and Home

- **Way home.** Inside a playlist or album, the card's top heading (the chosen service, "Spotify" or "YouTube Music") goes back to that panel's first page, as its Back control does, with the hover tip "Back to <service> home"; the tall view's parent crumb does the same. On the first page the heading is only the choice it was. `libraryHome.ts` carries the Spotify side; YouTube Music's page is `opened` in its own store.
- **Open in YouTube** on a playlist opened in the YouTube Music panel: a round icon button in the header actions; it passes the playlist id through the same `validRef` check and `wall2_watch_open` as Watch's button, and opens the default browser. The rows have no right-click menu, so none was added.
- **Watch list.** The empty state has no line of link patterns (the field's hover card names the kinds that work). A video can always be saved on its own: the add menu has a "Watch list, on its own" row. An unnamed saved video or live stream takes its real title from the player or, when YouTube is signed in, from the video details (never over a name that was typed). Each row's kind icon (single video, live stream, YouTube playlist, the wall's own playlist, Twitch channel) has a hover tip naming the kind.
- **Chips, sort and filter.** Under the search row (itself right under the card header) a row of chips (All, Live, Videos, Playlists, Twitch only while one is saved, then a chip per tag in use, in its colour and icon and in the set's order) narrows the list, and a sort chip beside it picks Recent (the stored order), Last played, Most played, Name, Longest or Most viewed; an item without the value goes last, in stored order. Words typed in the paste box also filter the list by name, tags and kind as you type (a link is never a filter); Enter or Add still runs the YouTube search and a link still saves. The count reads "62 saved", or "7 of 62" while narrowed. The chip and the sort are kept in this browser under `wall2-watch-listview`; a chip whose tag is gone falls back to All. The card at rest shows four 40 px rows under the chip row. Logic is in `listView.ts` (pure), the row in `ListChips.tsx` and `SortChip.tsx`; the review area is `scripts/areas/watch-list-v2.mjs`.
- **Rest.** While a video plays on Watch and the controls rest (`useControlsFade`), the Watch list card and the Office moods line (not its chips) fade with them, with the same 250 ms ease and the same triggers (`rest.ts`: pointer in the left block, the lower band, the card or the moods row; keyboard focus; a Tab press). The card never rests while its field has text, a rename or the new playlist form is open, a menu or question is open, or its editor is showing; a 5 second failure line holds the moods line. At rest the card's contents take no pointer; the card keeps it only to notice the pointer entering.
- **Sound** (`Sound.tsx`): a routine's volume reads "Vol. 10" in the More list and the key tips (aria labels keep the long word).
