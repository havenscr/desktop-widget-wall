import { usePlaylistNow } from '../../unwind/watch/playlistNow';
import { useSongJump } from '../../unwind/watch/songJump';
import { openList, useSongRows } from '../../unwind/watch/songsOpen';
import type { ReactNode } from 'react';
import { createElement as h } from 'react';
import type { WatchRef } from '../../unwind/watch/links';
import { LOOKS_KEY, isLook } from '../../unwind/watch/looks';
import { TUNE_KEY, defaultTune, withPatch } from '../../unwind/watch/lookSettings';
import { LISTVIEW_KEY, resetListView } from '../../unwind/watch/listViewStore';
import { framePoster, takeVideoInfo } from '../../unwind/watch/PlayerFrame';
import { PINS_KEY, usePins } from '../../unwind/watch/pins';
import { OWN_KEY, useOwnLists } from '../../unwind/watch/ownLists';
import { ownTiming, playOwn, setFollow, setOwnRepeatOne, useOwnPlay } from '../../unwind/watch/ownPlay';
import { useEmbedModes } from '../../unwind/watch/playModes';
import { ownThumb } from '../../unwind/watch/OwnParts';
import { pinArt } from '../../unwind/watch/pinArtModel';
import { cover } from './spotify';
import { EUPHORIA_ART, EUPHORIA_ID, MIXED_CHANNEL, motif } from './youtube';
import { devArts } from '../../unwind/ytmusic/model';
import { markFailed } from '../../unwind/ytmusic/queue';
import { SAVED_KEY } from '../../unwind/watch/saved';
import { TAGS_KEY } from '../../unwind/watch/tagSet';
import { endSleepNow, startSleepAt } from '../../unwind/watch/sleep';
import { useWatchStore, VOLUME_KEY } from '../../unwind/watch/store';
import { resetLastPlayed } from '../../unwind/lastPlayed';
import { underClock } from '../../unwind/UnderClock';
import { ctlTiming } from '../../unwind/watch/rest';
import { usePlaceStore } from '../../state/places';
import { mocks } from '../tauri';
import { knob } from './long';
import { registerWatchHistoryMocks, seedPlayedLists } from './watchHistory';
import { registerWatchSearchMocks } from './watchSearches';

/**
 * Dev only: the Watch tab for stills. Headless Chromium shows an empty frame, so with
 * `?watch=mock` a poster picture (stage lights over a singer and a crowd, the approved
 * drawing's stand-in) is drawn where the player would be, and the tab opens.
 *
 *   ?watch=mock               the poster in place of the frame; opens Watch
 *   ?wlist=none|three|many|full|default   nothing saved, three items, 62 mixed items with tags, views and lengths, the full 200 (default three), or
 *                             a video and a live stream that still carry their kind's default label
 *   ?wmode=list|small|large  the saved view of the grown card and of the Library (default small and large)
 *   ?wrest=list|small  the saved view of the card at rest (default list)
 *   ?wchip=all|live|video|playlist|twitch  the filter chip the list was left on (default all); the grown card shows it as a pill with an x
 *   ?wcover=1                the list holds own playlists of 12, 5, 4, 3, 1 and 0 videos and two YouTube playlists (add `youtube=in` so the
 *                             YouTube ones read their first page and show a mosaic); drawn pictures, no request leaves the page
 *   ?wgroup=none|type|tag|playlist  the grown card's saved grouping (default none); playlist also saves the owner's two playlists and nine of their videos
 *   ?wmeta=title|long|none|other   what the mock player reports of the playing video (through the
 *                             frame's own `takeVideoInfo`): an invented title and channel; a long
 *                             title and a long channel; nothing; or a report for another video id,
 *                             which must be ignored (default: nothing)
 *   ?wtags=set                the first rows carry curated tags: three, five (so "+2"), one the set does not hold, and one; `full` fills the set to 16 and leaves three tags outside it; `newer` is `set` with the stored set as a newer build would leave it
 *   ?wtags=long               every saved item carries two long tags (24 characters each), for the pills' fit beside a count or the playing badge
 *   ?whist=34|0|long|lists|fallback   the play history behind the empty search box: 34 invented entries, none, long titles, played playlists, or
 *                             played playlists whose pictures or places are missing (`whistopen=1` opens the panel)
 *   ?wsearch=7|0|long       the search history on the panel's Searched tab: 7 invented searches, none, or long searches
 *   ?wlook=feather|sky|sun|drivein|holo   one look for everything
 *   ?wlastown=known|unknown|session|alert   after a restart: the last thing played was the wall's own player (its process name
 *                             is the stored source); `known` also remembers the first saved item, `unknown` does not.
 *                             Use with `media=none`, `wtab=listen`.
 *   ?wlastown=search          the last thing played was an unsaved video found by search ("Harbor walk at dusk") at 12:34; use with `wtab=listen`
 *                             (the card says Resume) or `wtab=watch` (Resume Harbor walk at dusk from 12:34, then Play of the first saved item).
 *                             Add `wlongtitle=1` for a very long title.
 *   ?wplay=<n>                play saved item n (0 is the first)
 *   ?wpm=shuffle|all|one|shuffle,one   the Watch row's shuffle and repeat lit (the mock frame takes no commands): on a playlist
 *                             or a video played with `wplay`, or the playlist of `wown=playing` (`all` and `one` there also turn its repeat on)
 *   ?wsheet=one|kind|vibe     open the settings sheet (`kind`: a look per kind; `vibe`: on the Vibe page)
 *   ?wtune=sky.size=80,sky.soft=0,sun.up=-100   settings of a look (look.key=value, a switch as 0 or 1)
 *   ?wtab=listen              stay on Listen (for the art's video icon)
 *   ?wposter=bright           a pale bright picture, the worst case for text over video
 *   ?wpaste=<link>            after the tab is up, paste this link into the list's field and press Save, through
 *                             the real field and form (the link is a URL-encoded query value, so it can carry
 *                             `v=` and `list=`); the offer, the refusal lines and the new row come from the real code
 *   ?wstate=paused|refused|silent|start|end   a mock player: paused; autoplay refused (the click line;
 *                             for Twitch the "Not started?" hint);
 *                             or a player that has reported nothing yet (default: playing at
 *                             12:34 of 45:10; `start` is 0:04 and `end` 45:06 of it; a playlist reports item 4 of 24; live has no length)
 *   ?wctl=rest                watch behaviour: the controls fade as with no pointer near (after
 *                             200 ms, so a still catches it); by default the stills hold them
 *                             shown, as with the pointer over the video's lower edge
 *   ?wpins=none|one|three|long|gone   the pins under the clock: nothing pinned; the first item; the three items of the
 *                             mock list (default none); three with long labels; one pin whose item left the Watch list
 *   ?wpins=mixed|mixedfull|mixedbroken|lib1|liblong   pins made from the library panels: a Spotify playlist with its cover, a YouTube
 *                             live stream and the Twitch item; three library pins (a Spotify playlist and album, a YouTube playlist);
 *                             as `mixed` with the Spotify cover failing to load; the Spotify playlist alone; one with a 60 character name.
 *                             Every pins value draws its pictures (no picture host is asked).
 *   ?wvol=<0..100>            the video's level under the clock (default 100)
 *   ?wsleep=<minutes left>|end   a running sleep timer with that many minutes left; `end` ends the timer at once (the video
 *                             stops with its line and the player the wall follows is paused through the mocked commands)
 *   ?wrows=shown              hold the rows under the clock at full strength (they start at rest)
 *   ?wown=lists|draft|edit|drag|menu|rowmenu|playing|pill|repeat|skip|end|none   playlists the owner makes (with `watch=mock`): the list holds two
 *                             invented playlists of the owner's own (12 and 5 videos), a connected YouTube playlist, a video, a live
 *                             stream and a Twitch channel (`wlist` is ignored); `draft` presses New playlist; `edit` opens the editor
 *                             (two videos not yet named, one that plays only on YouTube); `drag` is that with a row held by its grip; `menu` opens the play row's add menu and `rowmenu` the one on the saved video's row (play
 *                             a video with `wplay=3`); `playing` plays the first playlist from its third video with the card following;
 *                             `pill` is that after the back arrow; `repeat` is that with repeat on; `skip` skips one video with its note held on screen; `end` and `none`
 *                             show the block after the playlist ran out, or when nothing in it could play. Pictures are drawn `data:`
 *                             motifs through the `ownThumb` seam: no request ever leaves the page.
 *   ?ytown=none|two|three|five|nine|in|full   playlists of the owner's own for "Add to a playlist" on the rows of the YouTube library (with
 *                             `watch=mock`, `youtube=in` and `wtab=listen`): none, two (12 and 5 videos), three, five or nine invented ones, two with
 *                             some library videos already in the first (`in`: the second row of an opened playlist, the fourth of Liked and the
 *                             fourth search result), or two with the first one full (50). Without `ytown` the stores are empty, as with no playlist yet.
 *   ?wjump=playlist|video|none   (with `watch=mock`) what the wall's own player played last: a saved playlist, "Night Drive" (Work's
 *                             "Jump back in" offer), a saved video (no offer), or nothing known (no offer)
 *   ?wchan=two|longname|narrow       (with `watch=mock`) two saved channels after the list: one with a long newest title (2 new), one with no uploads found; `longname` gives the first a 60 character name, `longlarge` a 44 character one, `shorttitle` gives it a 10 character newest title (the whole "Newest:" sentence fits a large tile), `narrow` the shortest pair the library's small view holds whole
 *   ?wplook=on|pin            (with `watch=mock`) the first saved YouTube playlist (one is added when the list has none) takes the headphones look on Synth and the first own
 *                             playlist a moon on Ocean; `pin` also pins that YouTube playlist in place 1
 *   ?wkeep=on|look|pin|broken  (with `watch=mock`) a saved YouTube Music list, "Electronic Euphoria", with its own square cover at the top of the list;
 *                             `look` gives it the headphones look on Synth, `pin` pins it in place 1, `broken` has its cover fail to load
 *   ?wplace=work|home|meet    watch behaviour: after it starts, go to that place, so the video
 *                             plays out of sight and the rail marks Unwind
 */
const THREE = [
  { kind: 'video', id: 'Ab3dEfGh1jK', label: 'Night drive mix' },
  { kind: 'live', id: 'Lofi_Live01', label: 'Lofi beats radio, live' },
  { kind: 'twitch', id: 'pixel_harbor', label: 'pixel_harbor' },
];
const DAY_MS = 86_400_000;
const CHAN_LONG = 'UCwatchmockchannel000001';
const CHAN_NONE = 'UCwatchmockchannel000002';
const CHAN_NAME = 'Slow cooking and evening mixes';
/** 60 characters, for `?wchan=longname`. */
const CHAN_NAME_60 = 'Slow cooking, evening mixes, long kitchen afternoons, vol 33';
/** 44 characters, for `?wchan=longlarge`: a long name that two 16 px lines of the library's large tile still hold (a video row's title slot has the same two lines). */
const CHAN_NAME_44 = 'Slow cooking, evening mixes, long afternoons';
const chanName = () => (knob('wchan') === 'longname' ? CHAN_NAME_60 : knob('wchan') === 'longlarge' ? CHAN_NAME_44 : knob('wchan') === 'narrow' ? CHAN_NAME_NARROW : CHAN_NAME);
const chanNewest = () => (knob('wchan') === 'narrow' ? CHAN_NEWEST_NARROW : knob('wchan') === 'shorttitle' ? 'Ragu night' : CHAN_NEWEST);
const CHAN_NEWEST = 'Slow Sunday ragu from scratch, part two of three';
/** For `?wchan=narrow`: the longest name and title that two small lines of the library's 296 px column hold whole. */
const CHAN_NAME_NARROW = 'Slow cooking mixes';
const CHAN_NEWEST_NARROW = 'Sunday ragu, part two';
/** Two saved channels for `?wchan=two`: the first has two uploads the owner has not seen, the second has none. */
function channelSaved(): Array<Record<string, unknown>> {
  const now = Date.now();
  return [
    { kind: 'channel', id: CHAN_LONG, label: chanName(), addedAt: now - 30 * DAY_MS, seenAt: now - 6 * DAY_MS },
    { kind: 'channel', id: CHAN_NONE, label: 'Quiet Harbor', addedAt: now - 20 * DAY_MS, seenAt: now - 6 * DAY_MS },
  ];
}
/** The feed answers of the two mock channels and the mixed search's channel. */
/** Fifteen uploads for the channel page (`Lofi Harbor`'s titles from the approved page; the other mock channels share them). */
const PAGE_UPLOADS: [string, number][] = [['Rain on the harbor, 2 hour mix', 2], ['Paper lanterns', 5], ['Night ferry beats', 7], ['Lighthouse study session', 14], ['Tide tables', 16], ['Fog horn lullaby', 19], ['Harbor lights at dawn', 22], ['Salt and static', 26], ['The last ferry home', 31], ['Wet pavement', 38], ['Dockside radio', 45], ['Low tide reading hour', 52], ['Moorings', 60], ['Gulls over the pier', 75], ['Winter on the quay', 90]];
/** `?wchanpage=longname`: the first upload's name runs past two lines of a tile. */
const LONG_UPLOAD = 'Rain on the harbor, 2 hour mix for the long walk home after the last ferry, slow and warm and low';
const pageUploads = (now: number) => PAGE_UPLOADS.map(([title, days], i) => ({ id: `chv${String(20 + i).padStart(8, '0')}`, title: i === 0 && knob('wchanpage') === 'longname' ? LONG_UPLOAD : title, at: now - days * 86_400 - 3_600 }));
/**
 * `?wchanpage=busy`: the page's feed reads in its first second are answered busy (Rust reads one feed at a time), the retry
 * 1.5 s later is answered. A window, not one answer: React's dev StrictMode runs the page's read twice and drops the first.
 * `window.__wchanpageBusy` counts the busy answers, so the fit area can tell the retry ran.
 */
let pageBusyUntil = 0;
function registerChannelMocks(): void {
  mocks.set('wall2_youtube_channel_feeds', (args) => {
    const now = Math.floor(Date.now() / 1000);
    const ids = Array.isArray(args?.ids) ? args.ids.filter((id): id is string => typeof id === 'string') : [];
    // The channel page reads one channel: `?wchanpage=slow` never answers, `busy` answers busy for its first second.
    const onPage = ids.length === 1 && ids[0]!.startsWith('UCmockchannel');
    if (onPage && knob('wchanpage') === 'slow') return new Promise(() => undefined);
    if (onPage && knob('wchanpage') === 'busy') {
      if (!pageBusyUntil) pageBusyUntil = Date.now() + 1000;
      if (Date.now() < pageBusyUntil) {
        const w = window as unknown as { __wchanpageBusy?: number };
        w.__wchanpageBusy = (w.__wchanpageBusy ?? 0) + 1;
        throw new Error('busy');
      }
    }
    return ids.flatMap((id) => {
      // `?wchan=failed`: the first channel's check fails (no answer for it), so the row says it could not check for uploads.
      if (id === CHAN_LONG && knob('wchan') === 'failed') return [];
      if (id === CHAN_LONG) {
        return [{ id, name: chanName(), stale: false, uploads: [
          { id: 'chv00000001', title: chanNewest(), at: now - 2 * 86_400 },
          { id: 'chv00000002', title: 'Pasta water, explained', at: now - 4 * 86_400 },
          { id: 'chv00000003', title: 'Kitchen tour', at: now - 9 * 86_400 },
        ] }];
      }
      if (id === CHAN_NONE) return [{ id, name: 'Quiet Harbor', stale: false, uploads: [] }];
      // The channel the mixed search mock finds, so a channel followed from the search results reads like a real one.
      if (id === MIXED_CHANNEL.id) return [{ id, name: MIXED_CHANNEL.title, stale: false, uploads: pageUploads(now) }];
      // Any other mock channel (a found video's channel name opens its page): the same fifteen uploads.
      if (id.startsWith('UCmockchannel')) return [{ id, name: '', stale: false, uploads: pageUploads(now) }];
      return [];
    });
  });
}
/** The @name lookup (any name resolves to the first mock channel), only with `?wchan=`. */
function registerChannelResolveMock(): void {
  mocks.set('wall2_youtube_channel_resolve', () => ({ id: CHAN_LONG, title: chanName(), pic: null }));
}
/** The three items with labels long enough to need two lines (and an ellipsis) on a pin. */
/** Invented library pins: ids are made up, and the covers are real shaped addresses that the picture seam draws. */
const HARBOR = { kind: 'spotify-playlist', id: '0000000000000000000771', name: 'Harbor lights', art: 'https://i.scdn.co/image/ab67616d00001e02' + 'a1b2c3d4e5f60718293a4b5c6d7e8f9001122334'.slice(0, 24) };
const RAIN = { kind: 'live', id: 'Rain_Radio1', name: 'Rain radio, live' };
const LIBRARY_ALBUM = { kind: 'spotify-album', id: '0000000000000000000772', name: 'Night swimming', art: 'https://i.scdn.co/image/ab67616d00001e02b1c2d3e4f5a60718293a4b5c' };
const LIBRARY_LIST = { kind: 'playlist', id: 'PLmocklistpin0001', name: 'Quiet focus', art: 'https://i.ytimg.com/vi/Qk3mPz7aXy1/mqdefault.jpg' };
const LONG_NAME = 'Harbor lights for the long walk home after the last ferry, slow and warm and low';
const seedOf = (address: string) => [...address].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 9973, 7);
/** The picture seam for pins: a drawn cover from the address (the covers of a Spotify address, the motifs of a YouTube one). */
function drawnPin(address: string): string {
  const own = devArts.get(address);
  if (own) return own;
  return address.includes('ytimg.com') ? motif(seedOf(address)) : cover(seedOf(address));
}
const LONG_THREE = [
  { kind: 'video', id: 'Ab3dEfGh1jK', label: 'Night drive mix for the long way home, the whole album with the extended intro and the bonus tracks' },
  { kind: 'live', id: 'Lofi_Live01', label: 'Lofi beats radio, live from the harbor studio all night long' },
  { kind: 'twitch', id: 'pixel_harbor', label: 'pixel_harbor_and_the_long_channel_name_of_a_streamer' },
];
/** Invented videos for the owner's own playlists: id, title, channel, seconds, hue of the drawn picture. */
const OWN_VIDEOS = [
  ['mockvideo01', 'Tape loops for a small room', 'Marlow Field', 2292, 28],
  ['mockvideo02', 'Night drive, coast road at dusk', 'Slow Lane Films', 3760, 318],
  ['mockvideo03', 'Rooftop synth session, the full set', 'Harbor Light Studio', 2710, 200],
  ['mockvideo04', 'Late train through the valley', 'Slow Lane Films', 3150, 262],
  ['mockvideo05', 'Rain on a tin roof', 'Quiet Hours', 7200, 215],
  ['mockvideo06', 'Neon harbor, live at the pier', 'Harbor Light Studio', 4445, 334],
  ['mockvideo07', 'Desert road 4', 'Open Mile', 1668, 18],
  ['mockvideo08', 'Lanterns over the lake', 'Quiet Hours', 2480, 46],
  ['mockvideo09', 'Cassette city, side B', 'Marlow Field', 1985, 290],
  ['mockvideo10', 'Slow snow, cabin window', 'Quiet Hours', 3480, 190],
  ['mockvideo11', 'Last bus home', 'Open Mile', 1476, 240],
  ['mockvideo12', 'Sunrise from the hill', 'Slow Lane Films', 2174, 30],
] as const;
const FRIDAY = 'fridaywind01';
const SLOW = 'slowmorning1';
/** The list `wown` shows: the owner's two playlists, a connected playlist, a video, a live stream and a Twitch channel. */
const OWN_SAVED = [
  { kind: 'own', id: FRIDAY, label: 'Friday wind down' },
  { kind: 'own', id: SLOW, label: 'Slow mornings' },
  { kind: 'playlist', id: 'PLmockPlaylist0001', label: 'Weekend cooking' },
  { kind: 'video', id: 'Ab3dEfGh1jK', label: 'Night drive mix' },
  { kind: 'live', id: 'Lofi_Live01', label: 'Lofi beats radio, live' },
  { kind: 'twitch', id: 'pixel_harbor', label: 'pixel_harbor' },
];

/** `?ytown`: the owner's own playlists a YouTube library row can be added to (ids of the youtube mock's videos: see `devMocks/youtube.ts`). */
const YT_NAMES = ['Friday wind down', 'Slow mornings', 'Weekend cooking', 'Late set', 'Rainy day', 'Road trip', 'Focus hour', 'Sunday kitchen', 'Night shift'];
function ytOwn(kind: string): { saved: { kind: string; id: string; label: string }[]; store: string } {
  const count = kind === 'none' ? 0 : kind === 'three' ? 3 : kind === 'five' ? 5 : kind === 'nine' ? 9 : 2;
  const ids = Array.from({ length: count }, (_, i) => (i === 0 ? FRIDAY : i === 1 ? SLOW : `ytown${String(i).padStart(7, '0')}`));
  const filler = (list: number, n: number) => Array.from({ length: n }, (_, k) => ({ id: `fill${String(list * 100 + k).padStart(7, '0')}`, title: `Filler ${k + 1}`, channel: 'Quiet Hours', seconds: 180 + k }));
  const held = ['mock0000001', 'mock0000103', 'mock0000203'].map((id) => ({ id, title: 'Held', channel: 'Quiet Hours', seconds: 200 }));
  const lists: Record<string, unknown> = {};
  ids.forEach((id, i) => {
    const items = kind === 'full' && i === 0 ? filler(i, 50) : [...filler(i, i === 0 ? 12 : i === 1 ? 5 : 3 + i), ...(kind === 'in' && i === 0 ? held : [])];
    lists[id] = { items, shuffle: false, repeat: false };
  });
  return { saved: ids.map((id, i) => ({ kind: 'own', id, label: YT_NAMES[i]! })), store: JSON.stringify({ v: 1, lists }) };
}

/** `?wcover=1`: own playlists of 12, 5, 4, 3, 1 and 0 videos and two YouTube playlists (they read their videos only with `youtube=in`), so the covers show a mosaic, a single picture and the plain tile. */
const COVER_LISTS = [
  ['covertwelve1', 'Friday wind down', 12],
  ['coverfive001', 'Slow mornings', 5],
  ['coverfour001', 'Rooftop four', 4],
  ['coverthree01', 'Late night three', 3],
  ['coverone0001', 'One for the road', 1],
  ['coverzero001', 'Empty shelf', 0],
] as const;
function coverStore(): string {
  const lists: Record<string, unknown> = {};
  COVER_LISTS.forEach(([id, , n], k) => {
    const items = Array.from({ length: n }, (_, i) => {
      const [vid, title, channel, seconds] = OWN_VIDEOS[(i + k * 3) % OWN_VIDEOS.length]!;
      return { id: vid, title, channel, seconds };
    });
    lists[id] = { items, shuffle: false, repeat: false };
  });
  return JSON.stringify({ v: 1, lists });
}
const COVER_SAVED = [
  // The YouTube playlists sit among the first rows: their pages are read only for rows that have been on screen.
  { kind: 'own', id: COVER_LISTS[0][0], label: COVER_LISTS[0][1] },
  { kind: 'playlist', id: 'PLmocklist000', label: 'Weekend cooking' },
  { kind: 'own', id: COVER_LISTS[1][0], label: COVER_LISTS[1][1] },
  { kind: 'playlist', id: 'PLmocklist001', label: 'Late set' },
  ...COVER_LISTS.slice(2).map(([id, label]) => ({ kind: 'own', id, label })),
];

const LONG_OWN = 'sundaycook01';
const LONG_OWN_NAME = 'Sunday slow cooking and baking sessions';
/** `?wlongpl=1` with `wgroup=playlist`: the same playlist under a name of the 60 letter limit, for the library's playlist title. */
const LONG_OWN_NAME_MAX = 'Sunday slow cooking and baking sessions for a whole family 1';
/** `?wgroup=playlist`: the two playlists of `wown` plus one with a long multi-word name, so the group header's name rule runs on real data. */
function groupStore(): string {
  const store = JSON.parse(ownStore(false)) as { v: number; lists: Record<string, unknown> };
  const pick = [OWN_VIDEOS[3], OWN_VIDEOS[4]].map(([id, title, channel, seconds]) => ({ id, title, channel, seconds }));
  store.lists[LONG_OWN] = { items: pick, shuffle: false, repeat: false };
  return JSON.stringify(store);
}

function ownStore(edit: boolean): string {
  const full = OWN_VIDEOS.map(([id, title, channel, seconds], i) => (edit && (i === 7 || i === 11) ? { id, seconds } : { id, title, channel, seconds }));
  const slow = [OWN_VIDEOS[8], OWN_VIDEOS[9], OWN_VIDEOS[10], OWN_VIDEOS[6], OWN_VIDEOS[7]].map(([id, title, channel, seconds]) => ({ id, title, channel, seconds }));
  return JSON.stringify({ v: 1, lists: { [FRIDAY]: { items: full, shuffle: false, repeat: false }, [SLOW]: { items: slow, shuffle: false, repeat: false } } });
}

/** A drawn picture for a video id: a gradient and a sun in a hue taken from the id, so no request ever leaves the page. */
function drawnThumb(id: string): string | null {
  if (!/^[A-Za-z0-9_-]{11}$/.test(id)) return null;
  const known = OWN_VIDEOS.find((v) => v[0] === id);
  const hue = known ? known[4] : [...id].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 90"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue} 70% 44%)"/><stop offset="1" stop-color="hsl(${(hue + 300) % 360} 60% 16%)"/></linearGradient><radialGradient id="s" cx=".7" cy=".2" r=".6"><stop offset="0" stop-color="hsl(${(hue + 40) % 360} 90% 70%)" stop-opacity=".85"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient></defs><rect width="160" height="90" fill="url(#g)"/><rect width="160" height="90" fill="url(#s)"/></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

/** `?wown`: what happens after the tab is up (the lists are already in storage). */
function runOwn(state: string): void {
  const own = useOwnLists.getState();
  const hold = () => {
    if (knob('wctl') === 'rest') ctlTiming.restMs = 200;
    else useWatchStore.getState().setPeek(true);
  };
  if (state === 'draft') setTimeout(() => document.querySelector<HTMLButtonElement>('.w-new')?.click(), 200);
  else if (state === 'edit' || state === 'drag') {
    markFailed(OWN_VIDEOS[8][0], 'embed');
    own.setOpen(FRIDAY);
    // `drag` holds the sixth video by its grip, carried to the line between the second and the third (nothing is dropped).
    if (state === 'drag')
      setTimeout(() => {
        const grip = document.querySelectorAll<HTMLElement>('.own-v .own-grip')[5];
        if (!grip) return;
        const r = grip.getBoundingClientRect();
        const fire = (type: string, x: number, y: number) => grip.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, button: 0, buttons: 1, clientX: x, clientY: y }));
        fire('pointerdown', r.left + r.width / 2, r.top + r.height / 2);
        const list = document.querySelector('.own-vlist')?.getBoundingClientRect();
        if (list) fire('pointermove', r.left + r.width / 2 + 4, list.top + 2 * 56 + 22);
      }, 400);
  } else if (state === 'menu' || state === 'rowmenu') {
    // `menu` is the play row's add menu; `rowmenu` is the one on the saved video's row in the list.
    setTimeout(() => document.querySelector<HTMLButtonElement>(state === 'menu' ? '.w-addpl' : '.w-addrow')?.click(), 300);
  }
  else if (state === 'playing' || state === 'repeat' || state === 'skip' || state === 'pill') {
    if (state === 'repeat') own.setRepeat(FRIDAY, true);
    const from = state === 'skip' ? OWN_VIDEOS[4][0] : OWN_VIDEOS[2][0];
    playOwn(FRIDAY, from);
    mockPlayer('video', null);
    hold();
    // `pill` is `playing` after the back arrow: the Watch list with the playlist's row on and its place in a pill.
    if (state === 'pill') setFollow(false);
    if (state === 'skip') {
      ownTiming.noteMs = 600_000;
      setFollow(false);
      // After the first video's load gap, the player says it cannot play it: the wall skips to the next one and says so.
      setTimeout(() => {
        useWatchStore.getState().setReport({ error: 150 });
        mockPlayer('video', null);
      }, 1100);
    }
  } else if (state === 'end' || state === 'none') {
    useOwnPlay.setState({ listId: FRIDAY, finished: { listId: FRIDAY, played: state === 'end' ? 12 : 0, total: 12, none: state === 'none' } });
  }
}

const DEFAULTS = [
  { kind: 'video', id: 'Ab3dEfGh1jK', label: 'YouTube video' },
  { kind: 'live', id: 'Lofi_Live01', label: 'YouTube live stream' },
  { kind: 'playlist', id: 'PLmockPlaylist0001', label: 'YouTube playlist' },
];
/** What the mock player says of a video (invented, generic words). */
const META = {
  title: { title: 'Rooftop synth session, the full set', channel: 'Harbor Light Studio' },
  long: {
    title: 'A very long title for the review states, with the whole set list, the story of the night, the guest list and every credit read out in order',
    channel: 'The Harbor Light Studio and Friends Collective, the long channel name for the review states',
  },
  other: { title: 'A title for some other video', channel: 'Some other channel' },
} as const;
const WORDS = ['Synthwave set', 'Rain on a city window', 'Concert wide shots', 'Harbor at dusk', 'Desert road', 'Late show replay', 'Jazz trio session', 'Northern lights'];

const TAGS = ['lofi', 'focus', 'music', 'talks', 'travel', 'cooking'];
const NOW = Date.UTC(2026, 5, 1);

/** `count` mixed items: the three, a playlist, then videos and Twitch channels carrying tags, views, lengths and play stats. */
function many(count = 62): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [...THREE, { kind: 'playlist', id: 'PLmockPlaylist0001', label: 'Saved for the weekend, a very long playlist name' }];
  for (let i = out.length; i < count; i++) {
    const id = `Mk${String(i).padStart(3, '0')}abcdef`.slice(0, 11);
    const tags = i % 3 === 0 ? [TAGS[i % TAGS.length]] : i % 7 === 0 ? [TAGS[i % TAGS.length], TAGS[(i + 1) % TAGS.length]] : undefined;
    if (i % 5 === 0) out.push({ kind: 'twitch', id: `channel_${i}`, label: `channel_${i}`, ...(tags ? { tags } : {}) });
    else
      out.push({
        kind: 'video',
        id,
        label: `${WORDS[i % WORDS.length]} ${i}`,
        addedAt: NOW - i * 3_600_000,
        seconds: 120 + ((i * 397) % 5400),
        views: 1000 + ((i * 7919) % 900_000),
        ...(i % 4 === 0 ? { plays: 1 + (i % 9), lastPlayedAt: NOW - i * 7_200_000 } : {}),
        ...(tags ? { tags } : {}),
      });
  }
  return out;
}

/** A bright test picture (`?wposter=bright`): a pale sky and sun, the worst case for text over video. */
function brightPoster(ref: WatchRef): ReactNode {
  return h('div', {
    'data-mock-poster': ref.kind,
    style: {
      position: 'absolute',
      inset: 0,
      background: 'radial-gradient(40% 60% at 50% 45%,#ffffff,#fff6c8 40%,transparent 70%),linear-gradient(#e8f4ff,#ffe9b8 60%,#ffd27a)',
    },
  });
}

/** The stand-in picture, drawn with plain elements so it needs no stylesheet. */
function poster(ref: WatchRef): ReactNode {
  const crowd = Array.from({ length: 26 }, (_, i) => {
    const x = i * 6.4 + ((i * 37) % 30) / 10;
    const r = 3.4 + ((i * 13) % 16) / 10;
    const hgt = 9 + ((i * 29) % 90) / 10;
    return h('circle', { key: i, cx: x.toFixed(1), cy: (92 - hgt).toFixed(1), r: r.toFixed(1), fill: '#040207' });
  });
  return h(
    'div',
    {
      'data-mock-poster': ref.kind,
      style: {
        position: 'absolute',
        inset: 0,
        overflow: 'hidden',
        background:
          'radial-gradient(55% 85% at 26% -6%,rgba(255,176,84,.95),transparent 62%),radial-gradient(48% 80% at 78% -4%,rgba(84,214,255,.9),transparent 62%),radial-gradient(40% 60% at 52% 30%,rgba(255,92,150,.45),transparent 70%),linear-gradient(#1c1026,#07040b)',
      },
    },
    h('div', {
      style: {
        position: 'absolute',
        left: '-20%',
        right: '-20%',
        top: '-30%',
        height: '150%',
        background:
          'conic-gradient(from 150deg at 30% 0%,transparent 0 12deg,rgba(255,214,150,.35) 14deg 19deg,transparent 21deg 30deg,rgba(255,214,150,.25) 32deg 36deg,transparent 38deg 360deg),conic-gradient(from 168deg at 72% 0%,transparent 0 10deg,rgba(150,236,255,.32) 12deg 17deg,transparent 19deg 31deg,rgba(150,236,255,.22) 33deg 37deg,transparent 39deg 360deg)',
      },
    }),
    h(
      'svg',
      { viewBox: '0 0 160 90', preserveAspectRatio: 'xMidYMax slice', style: { position: 'absolute', left: 0, bottom: 0, width: '100%', height: '100%' } },
      h('ellipse', { cx: 80, cy: 64, rx: 34, ry: 5, fill: 'rgba(255,220,180,.18)' }),
      h('circle', { cx: 80, cy: 33, r: 5.2, fill: '#07040b' }),
      h('path', { d: 'M73 62 L75 42 Q80 37 85 42 L87 62 Z', fill: '#07040b' }),
      h('path', { d: 'M85 44 L95 36', stroke: '#07040b', strokeWidth: 2.2, strokeLinecap: 'round' }),
      h('rect', { x: 59, y: 38, width: 1.2, height: 26, fill: '#07040b' }),
      ...crowd,
      h('rect', { x: 0, y: 84, width: 160, height: 6, fill: '#040207' }),
    ),
  );
}

/** The mock player's report for the review states (no real player is loaded). */
function mockPlayer(kind: string, state: string | null): void {
  const st = useWatchStore.getState();
  if (state === 'refused') {
    // Twitch: the start wait has passed and the hint holds the pointer open.
    if (kind === 'twitch') st.setClickHint(true);
    st.setNeedsClick(true);
    return;
  }
  if (state === 'silent' || kind === 'twitch') return;
  // `start` and `end` put the position near either end of the bar (the marker stays inside it).
  const at = state === 'start' ? 4 : state === 'end' ? 2706 : 754;
  st.setReport({ started: true, time: at, duration: kind === 'live' ? 0 : 2710, count: kind === 'playlist' ? 24 : 0, index: kind === 'playlist' ? 3 : 0 });
  if (state === 'paused') st.setPaused(true);
}

/**
 * `?wsongs=`: the songs page of a playlist is open. `music` (a YouTube Music list, square cover), `yt` (41 videos, some greyed), `one`
 * (one song), `many` (200 songs, four pages), `own` (the first playlist made on the wall; needs `wown=`), `on` (`music`, playing its
 * fourth song), `lost` (`on`, with a pressed song the player does not have). With `ytlib=` (`long`, `empty`, `gone`, `spent`, `slow`)
 * or `youtube=off` it shows that state. Only the page: nothing plays but in `on` and `lost`.
 */
function openMockSongs(what: string): void {
  const own = useWatchStore.getState().saved.find((i) => i.kind === 'own');
  if (what === 'own') return void (own && openList({ kind: 'own', id: own.id }));
  const id = what === 'one' ? 'PLmockSongsOne0001' : what === 'many' ? 'PLmockSongsMany001' : what === 'yt' ? 'PLmockSongsList001' : EUPHORIA_ID;
  const name = what === 'one' ? 'One good song' : what === 'many' ? 'Two hundred songs' : what === 'yt' ? 'Night Drive' : 'Electronic Euphoria';
  const long = knob('ytlib') === 'long';
  openList({ kind: 'playlist', id, name: long ? `${name}, the whole long evening on the harbor with the windows open and the radio low` : name, cover: id === EUPHORIA_ID ? EUPHORIA_ART : null });
  if (what !== 'on' && what !== 'lost') return;
  useWatchStore.getState().playPinned({ kind: 'playlist', id }, name);
  // The rows' own ids, as the player would name them once it runs.
  setTimeout(() => {
    const ids = useSongRows.getState().items.map((v) => v.id);
    usePlaylistNow.setState({ key: `playlist:${id}`, ids, title: useSongRows.getState().items[3]?.title ?? null });
    useWatchStore.getState().setReport({ started: true, time: 66, duration: 214, count: ids.length, index: 3 });
    if (what === 'lost') useSongJump.setState({ missing: { key: `playlist:${id}`, video: ids[6]!, place: 6 } });
  }, 300);
}

/** `?wmeta`: the mock player's title and channel, passed through the frame's own gate (`takeVideoInfo`). */
function mockMeta(item: WatchRef, meta: string | null): void {
  if (item.kind === 'twitch' || (meta !== 'title' && meta !== 'long' && meta !== 'other')) return;
  const m = META[meta];
  // A playlist's player reports the item it is on, never the playlist's own id; `other` is a stray report.
  const videoId = meta === 'other' || item.kind === 'playlist' ? 'Zz9yXxWw8vU' : item.id;
  // A playlist's report carries its ids: the reported video sits at the index the mock player is on.
  const r = useWatchStore.getState().report;
  const playlistIds = item.kind === 'playlist' ? Array.from({ length: r.count }, (_, i) => (i === r.index ? videoId : null)) : undefined;
  takeVideoInfo(item, { videoId, title: m.title, channel: m.channel, ...(playlistIds ? { playlistIds } : {}) });
}

/** `?wpaste`: what the owner does, step by step, in the real field: type the link, press Save. */
function pasteLink(link: string): void {
  const field = document.querySelector<HTMLInputElement>('.w-paste');
  if (!field) return;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field, link);
  field.dispatchEvent(new Event('input', { bubbles: true }));
  // After React has taken the value, so the button is enabled.
  setTimeout(() => document.querySelector<HTMLButtonElement>('.w-add')?.click(), 50);
}

export function registerWatchMocks(): void {
  mocks.set('wall2_watch_open', () => undefined);
  if (knob('watch') !== 'mock') return;
  registerWatchHistoryMocks();
  registerWatchSearchMocks();
  // The feeds answer on every mock wall (unknown ids get no answer), so a channel followed from the mock search reads its uploads.
  registerChannelMocks();
  if (knob('wchan')) registerChannelResolveMock();
  // The hovered card and the Library show pictures by default, and the channel page its uploads': drawn from the id, so no request leaves the page.
  ownThumb.url = drawnThumb;
  if (knob('wchanpage')) ownThumb.url = (id) => (/^chv\d{8}$/.test(id) ? motif(Number(id.slice(3)) * 5 + 1) : drawnThumb(id));
  framePoster.render = knob('wposter') === 'bright' ? brightPoster : poster;
  const list = knob('wlist') ?? 'three';
  const ownState = knob('wown');
  try {
    const ytOwnKnob = knob('ytown');
    const yt = ytOwnKnob ? ytOwn(ytOwnKnob) : null;
    // `?wgroup=playlist` also gives the owner two playlists and saves their videos, so the Playlist grouping has groups.
    const playGroups = knob('wgroup') === 'playlist' && !ownState && !ytOwnKnob;
    const covers = knob('wcover') !== null;
    // The covers page measures the YouTube mosaics: an observer that reports every row on screen at once, so headless virtual time cannot dump before they draw.
    if (covers && typeof window !== 'undefined')
      window.IntersectionObserver = class {
        constructor(private cb: IntersectionObserverCallback) {}
        observe(el: Element) {
          setTimeout(() => this.cb([{ isIntersecting: true, target: el } as IntersectionObserverEntry], this as unknown as IntersectionObserver), 0);
        }
        unobserve() {}
        disconnect() {}
        takeRecords() { return []; }
      } as unknown as typeof IntersectionObserver;
    if (covers) localStorage.setItem(OWN_KEY, coverStore());
    else if (ownState) localStorage.setItem(OWN_KEY, ownStore(ownState === 'edit'));
    else if (playGroups) localStorage.setItem(OWN_KEY, groupStore());
    else if (yt) localStorage.setItem(OWN_KEY, yt.store);
    else localStorage.removeItem(OWN_KEY);
    const wtags = new URLSearchParams(window.location.search).getAll('wtags').pop() ?? null;
    const longTags = wtags === 'long';
    // The set is made anew from the list below (`st.load()`), as on a first start.
    localStorage.removeItem(TAGS_KEY);
    const tagged = (items: readonly object[]) => (longTags ? items.map((i) => ({ ...i, tags: ['weekend slow cooking show', 'evening wind down mixes'] })) : items);
    if (covers) localStorage.setItem(SAVED_KEY, JSON.stringify(tagged(COVER_SAVED)));
    else if (ownState) localStorage.setItem(SAVED_KEY, JSON.stringify(tagged(OWN_SAVED)));
    else if (yt) localStorage.setItem(SAVED_KEY, JSON.stringify(tagged([...yt.saved, ...THREE])));
    else if (playGroups) localStorage.setItem(SAVED_KEY, JSON.stringify(tagged([...OWN_SAVED.slice(0, 2), { kind: 'own', id: LONG_OWN, label: knob('wlongpl') !== null ? LONG_OWN_NAME_MAX : LONG_OWN_NAME }, ...OWN_SAVED.slice(2, 3), ...OWN_VIDEOS.slice(0, 9).map(([id, label, , seconds]) => ({ kind: 'video', id, label, seconds })), ...many().slice(0, 14)])));
    else if (list === 'none') localStorage.removeItem(SAVED_KEY);
    else localStorage.setItem(SAVED_KEY, JSON.stringify(tagged([...(list === 'many' ? many() : list === 'full' ? many(200) : list === 'default' ? DEFAULTS : knob('wpins') === 'long' ? LONG_THREE : THREE), ...(knob('wchan') ? channelSaved() : [])])));
    const pins = knob('wpins');
    const keys = THREE.map((i) => `${i.kind}:${i.id}`);
    if (pins === 'one') localStorage.setItem(PINS_KEY, JSON.stringify([keys[0]]));
    else if (pins === 'three' || pins === 'long') localStorage.setItem(PINS_KEY, JSON.stringify(keys));
    else if (pins === 'gone') localStorage.setItem(PINS_KEY, JSON.stringify(['video:Zz9yXxWw8vU']));
    else if (pins === 'mixed' || pins === 'mixedbroken') localStorage.setItem(PINS_KEY, JSON.stringify([HARBOR, RAIN, keys[2]]));
    else if (pins === 'mixedfull') localStorage.setItem(PINS_KEY, JSON.stringify([{ ...HARBOR, id: '0000000000000000000001' }, LIBRARY_ALBUM, LIBRARY_LIST]));
    else if (pins === 'lib1') localStorage.setItem(PINS_KEY, JSON.stringify([HARBOR]));
    else if (pins === 'liblong') localStorage.setItem(PINS_KEY, JSON.stringify([{ ...HARBOR, name: LONG_NAME.slice(0, 60) }]));
    else localStorage.removeItem(PINS_KEY);
    // Whatever is pinned draws its pictures: no review page or test loads a picture host.
    if (pins && pins !== 'none') {
      ownThumb.url = drawnThumb;
      pinArt.src = pins === 'mixedbroken' ? (a) => (a.includes('scdn.co') ? 'data:image/png;base64,broken' : drawnPin(a)) : drawnPin;
    }
    // `?wmode=list|small|large`: the view the grown card and the Library were left in (`wrest`: the card at rest).
    // The last `wmode` wins, so a fit break can append one that overrides the variant's.
    const wmode = new URLSearchParams(window.location.search).getAll('wmode').pop() ?? null;
    // `?wgroup=none|type|tag|playlist`: the grouping the grown card was left in (default none).
    const wgroup = new URLSearchParams(window.location.search).getAll('wgroup').pop() ?? null;
    // `?wchip=live|video|...`: the filter chip the list was left on.
    const wchip = new URLSearchParams(window.location.search).getAll('wchip').pop() ?? null;
    const wrest = knob('wrest');
    if (wmode || wgroup || wchip || wrest) localStorage.setItem(LISTVIEW_KEY, JSON.stringify({ ...(wmode ? { hover: wmode, library: wmode } : {}), ...(wgroup ? { group: wgroup } : {}), ...(wchip ? { chip: wchip } : {}), ...(wrest ? { rest: wrest } : {}) }));
    else localStorage.removeItem(LISTVIEW_KEY);
    const vol = Number(knob('wvol'));
    if (knob('wvol') !== null && Number.isFinite(vol)) localStorage.setItem(VOLUME_KEY, String(Math.min(100, Math.max(0, Math.round(vol)))));
    else localStorage.removeItem(VOLUME_KEY);
    const look = knob('wlook');
    const sheet = knob('wsheet');
    const tune = knob('wtune');
    if (tune) {
      let t = defaultTune();
      for (const pair of tune.split(',')) {
        const m = /^([a-z]+)\.([a-z]+)=(-?\d+)$/.exec(pair);
        if (!m || !isLook(m[1])) continue;
        const rec = t[m[1]] as unknown as Record<string, number | boolean>;
        t = withPatch(t, m[1], { [m[2]!]: typeof rec[m[2]!] === 'boolean' ? m[3] === '1' : Number(m[3]) });
      }
      localStorage.setItem(TUNE_KEY, JSON.stringify(t));
    }
    // `?wplook=on|pin`: the first YouTube playlist of the list wears headphones on Synth and the first own playlist a moon on Ocean;
    // `pin` also pins that YouTube playlist in place 1 (the other places keep what `wpins` gave them).
    const plook = knob('wplook');
    if (plook === 'on' || plook === 'pin') {
      const list = JSON.parse(localStorage.getItem(SAVED_KEY) ?? '[]') as Array<Record<string, unknown>>;
      // A list with no YouTube playlist (`wlist=three`) gets one at the top, so the look has a row to show on.
      if (!list.some((i) => i.kind === 'playlist')) list.unshift({ kind: 'playlist', id: 'PLmockPlaylist0001', label: 'Electronic Euphoria' });
      const yt = list.find((i) => i.kind === 'playlist');
      const mine = list.find((i) => i.kind === 'own');
      if (yt) yt.look = { icon: 'headphones', bg: 'synth' };
      if (mine) mine.look = { icon: 'moon', bg: 'ocean' };
      localStorage.setItem(SAVED_KEY, JSON.stringify(list));
      if (plook === 'pin' && yt) {
        const held = JSON.parse(localStorage.getItem(PINS_KEY) ?? '[]') as unknown[];
        localStorage.setItem(PINS_KEY, JSON.stringify([`playlist:${String(yt.id)}`, held[1] ?? null, held[2] ?? null]));
      }
    }
    // `?wkeep=on|look|pin|broken`: a YouTube Music list saved with its own cover, first in the list. `broken`: that cover does not load.
    const keep = knob('wkeep');
    if (keep !== null) {
      const list = JSON.parse(localStorage.getItem(SAVED_KEY) ?? '[]') as unknown[];
      list.unshift({ kind: 'playlist', id: EUPHORIA_ID, label: 'Electronic Euphoria', cover: EUPHORIA_ART, ...(keep === 'look' ? { look: { icon: 'headphones', bg: 'synth' } } : {}) });
      localStorage.setItem(SAVED_KEY, JSON.stringify(list));
      if (keep === 'broken') devArts.set(EUPHORIA_ART, 'data:image/png;base64,broken');
      pinArt.src = drawnPin;
      ownThumb.url = drawnThumb;
      if (keep === 'pin') {
        const held = JSON.parse(localStorage.getItem(PINS_KEY) ?? '[]') as unknown[];
        localStorage.setItem(PINS_KEY, JSON.stringify([`playlist:${EUPHORIA_ID}`, held[1] ?? null, held[2] ?? null]));
      }
    }
    seedPlayedLists();
    if (wtags === 'newer') localStorage.setItem(TAGS_KEY, JSON.stringify({ v: 2, tags: [{ name: 'Synthwave', icon: 'sunset', color: 'synth' }, { name: 'Long mix', icon: 'hourglass', color: 'teal' }, { name: 'Gaming', icon: 'gamepad', color: 'mint' }] }));
    if (wtags === 'set' || wtags === 'full' || wtags === 'newer') {
      const list = JSON.parse(localStorage.getItem(SAVED_KEY) ?? '[]') as Array<Record<string, unknown>>;
      const on = [['Synthwave', 'Long mix', 'Gaming'], ['Lofi', 'Focus', 'Sleep', 'Chill', 'vaporwave'], ['vaporwave'], ['Long mix']];
      if (wtags === 'full') on.push(['rainy days', 'deep work', 'cooking'], ['piano', 'road trip', 'old favourites'], ['autumn', 'morning coffee'], ['kitchen', 'weekend']);
      list.forEach((i, n) => {
        if (on[n]) i.tags = on[n];
        else delete i.tags;
      });
      localStorage.setItem(SAVED_KEY, JSON.stringify(list));
    }
    if (look || sheet === 'kind') localStorage.setItem(LOOKS_KEY, JSON.stringify({ mode: sheet === 'kind' ? 'kind' : 'one', all: look ?? 'drivein' }));
  } catch {
    /* no storage: the stills show the empty list */
  }
  resetListView();
  const st = useWatchStore.getState();
  st.load();
  useOwnLists.getState().load();
  usePins.getState().load();
  underClock.hold = knob('wrows') === 'shown';
  // After the review place is applied (the horizon mounts first), so leaving Work does not stop it.
  setTimeout(() => {
    if (knob('wlast') === 'one') useWatchStore.setState({ lastStopped: useWatchStore.getState().saved[0] ?? null, playing: null });
    const lastOwn = knob('wlastown');
    if (lastOwn === 'search') {
      const label = knob('wlongtitle') === '1' ? 'Harbor walk at dusk, the whole long evening, with the commentary track on, part two of three' : 'Harbor walk at dusk';
      resetLastPlayed({ title: label, artist: '', source: 'msedgewebview2' }, { kind: 'video', id: 'Zyxwvutsrqp', label, from: 'watch', at: 754 });
    }
    if (lastOwn === 'known' || lastOwn === 'unknown' || lastOwn === 'session' || lastOwn === 'alert') {
      const first = useWatchStore.getState().saved[0];
      const ownItem = lastOwn !== 'unknown' && first ? { kind: first.kind, id: first.id, label: first.label, from: 'watch' as const } : null;
      // session: the record is empty and only the stopped session says what played; alert: the web view's last sound was not the item.
      const record = lastOwn === 'session' ? null : { title: lastOwn === 'alert' ? 'Alert chime' : (first?.label ?? 'Night drive mix'), artist: '', source: 'msedgewebview2' };
      resetLastPlayed(record, ownItem);
    }
    // `?wjump=playlist|video|none`: the last thing the wall's own player played was a saved playlist (the Work "Jump back in" offer), a video, or nothing is known.
    const jump = knob('wjump');
    if (jump === 'playlist' || jump === 'video') {
      const item = jump === 'playlist' ? { kind: 'playlist' as const, id: 'PLnightDrive0001', label: 'Night Drive' } : useWatchStore.getState().saved[0];
      if (jump === 'playlist') useWatchStore.setState({ saved: [item, ...useWatchStore.getState().saved] });
      if (item) resetLastPlayed(null, { kind: item.kind, id: item.id, label: item.label, from: 'watch' });
    } else if (jump === 'none') resetLastPlayed(null, null);
    if (knob('wtab') !== 'listen') useWatchStore.getState().setTab('watch');
    if (ownState) runOwn(ownState);
    const n = Number(knob('wplay'));
    const item = useWatchStore.getState().saved[n];
    if (knob('wplay') !== null && item) {
      useWatchStore.getState().play(item);
      if (knob('wtab') === 'listen') useWatchStore.getState().setTab('listen');
      mockPlayer(item.kind, knob('wstate'));
      mockMeta(item, knob('wmeta'));
      // `?wchanpage=emptylist`: the video keeps playing with nothing saved, for the channel page opened from the now-playing line over an empty list.
      if (knob('wchanpage') === 'emptylist') useWatchStore.setState({ saved: [] });
      if (knob('wctl') === 'rest') ctlTiming.restMs = 200;
      else useWatchStore.getState().setPeek(true);
      const away = knob('wplace');
      if (away === 'work' || away === 'home' || away === 'meet') usePlaceStore.getState().setActive(away);
    }
    // `?wpm`: the row's shuffle and repeat, set straight in their stores.
    const pm = (knob('wpm') ?? '').split(',');
    if (pm[0]) {
      const repeat = pm.includes('one') ? 'one' : pm.includes('all') ? 'all' : 'off';
      if (useWatchStore.getState().source === 'own') {
        if (pm.includes('shuffle')) useOwnLists.getState().setShuffle(FRIDAY, true);
        if (repeat !== 'off') useOwnLists.getState().setRepeat(FRIDAY, true);
        setOwnRepeatOne(repeat === 'one');
      } else useEmbedModes.setState({ shuffle: pm.includes('shuffle'), repeat });
    }
    const songs = knob('wsongs');
    if (songs) openMockSongs(songs);
    const sleep = knob('wsleep');
    if (sleep === 'end') void endSleepNow();
    else if (sleep !== null && Number.isFinite(Number(sleep)) && Number(sleep) > 0) startSleepAt(Date.now() + Number(sleep) * 60_000, 30);
    if (knob('wsheet')) useWatchStore.getState().setSheet(true, knob('wsheet') === 'vibe' ? 'vibe' : undefined);
    const link = knob('wpaste');
    if (link) setTimeout(() => pasteLink(link), 150);
  }, 600);
}
