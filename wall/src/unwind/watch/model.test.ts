import { beforeEach, describe, expect, it } from 'vitest';
import { usePlaceStore } from '../../state/places';
import { defaultLabel, LINK_ERRORS, MAX_LINK_LENGTH, MUSIC_LIST_ERRORS, parseLink, parseMusicList, validRef } from './links';
import { DEFAULT_LOOKS, lookFor, parseLooks } from './looks';
import { addSaved, ADD_ERRORS, cleanLabel, MAX_SAVED, parseSaved, removeSaved, renameSaved, SAVED_KEY } from './saved';
import { resetWatch, useWatchStore } from './store';
import { stopReason, type StopInputs } from './stops';
import { commandMessage, embedUrl, isPlayerOrigin, pageWhere, TWITCH_EMBED_ORIGIN, YOUTUBE_EMBED_ORIGIN } from './urls';

const V = 'Ab3dEfGh1jK';
const PL = 'PLmockPlaylist0001';

describe('parseLink', () => {
  const accept: [string, string, string][] = [
    [`https://youtu.be/${V}`, 'video', V],
    [`youtu.be/${V}`, 'video', V],
    [`https://youtu.be/${V}?si=abc&t=42`, 'video', V],
    [`https://www.youtube.com/watch?v=${V}`, 'video', V],
    [`youtube.com/watch?v=${V}&t=1m&feature=share#top`, 'video', V],
    [`https://m.youtube.com/watch?v=${V}`, 'video', V],
    [`http://www.youtube.com/watch?v=${V}`, 'video', V],
    [`HTTPS://WWW.YOUTUBE.COM/WATCH?v=${V}`, 'video', V],
    [`https://www.youtube.com/live/${V}`, 'live', V],
    [`https://www.youtube.com/live/${V}?feature=share`, 'live', V],
    [`https://www.youtube.com/LIVE/${V}/`, 'live', V],
    [`https://www.youtube.com/playlist?list=${PL}`, 'playlist', PL],
    [`https://www.youtube.com/watch?list=${PL}`, 'playlist', PL],
    [`https://www.youtube.com/watch?list=${PL}&v=short`, 'playlist', PL],
    [`https://www.youtube.com/shorts/${V}`, 'video', V],
    [`https://youtube.com/SHORTS/${V}/`, 'video', V],
    [`https://music.youtube.com/watch?v=${V}`, 'video', V],
    [`https://MUSIC.youtube.com/watch?v=${V}&si=abc`, 'video', V],
    [`https://music.youtube.com/playlist?list=${PL}`, 'playlist', PL],
    [`https://www.twitch.tv/pixel_harbor`, 'twitch', 'pixel_harbor'],
    [`twitch.tv/Pixel_Harbor/`, 'twitch', 'pixel_harbor'],
    [`https://m.twitch.tv/abc`, 'twitch', 'abc'],
    [`  https://youtu.be/${V}  `, 'video', V],
  ];
  it.each(accept)('accepts %s', (link, kind, id) => {
    expect(parseLink(link)).toEqual({ ok: true, ref: { kind, id } });
  });

  // A link that names a video is that video; the list it also carries is a second choice.
  const alsoList: [string][] = [
    [`https://www.youtube.com/watch?v=${V}&list=${PL}`],
    [`https://www.youtube.com/watch?v=${V}&list=${PL}&index=3`],
    [`https://www.youtube.com/watch?list=${PL}&v=${V}&start_radio=1&pp=abc`],
    [`https://youtu.be/${V}?list=${PL}`],
    [`https://music.youtube.com/watch?v=${V}&list=${PL}`],
  ];
  it.each(alsoList)('saves %s as the video and offers the playlist', (link) => {
    const r = parseLink(link);
    expect(r.ok && r.ref).toEqual({ kind: 'video', id: V });
    expect(r.ok && r.alsoList?.kind).toBe('playlist');
    expect(r.ok && r.alsoList && validRef(r.alsoList)).toBe(true);
  });
  it('saves the video with no offer for a Mix or radio list, Watch later and Liked videos', () => {
    for (const list of [`RD${V}`, 'RDCLAK5uy_mockRadioList', 'RDMM', 'WL', 'LL']) {
      expect(parseLink(`https://www.youtube.com/watch?v=${V}&list=${list}`)).toEqual({ ok: true, ref: { kind: 'video', id: V } });
      expect(parseLink(`https://youtu.be/${V}?list=${list}`)).toEqual({ ok: true, ref: { kind: 'video', id: V } });
    }
    // A name that only contains RD later on is an ordinary list.
    expect(parseLink(`https://www.youtube.com/watch?v=${V}&list=PLRD0000000000`).ok && (parseLink(`https://www.youtube.com/watch?v=${V}&list=PLRD0000000000`) as { alsoList?: unknown }).alsoList).toBeTruthy();
  });
  it('a list id starting with lowercase rd is an ordinary list (the Mix check is case sensitive)', () => {
    const list = 'rdMockOrdinaryList00';
    expect(parseLink(`https://www.youtube.com/watch?v=${V}&list=${list}`)).toEqual({ ok: true, ref: { kind: 'video', id: V }, alsoList: { kind: 'playlist', id: list } });
  });
  it('offers the exact list id from the link', () => {
    expect(parseLink(`https://www.youtube.com/watch?v=${V}&list=${PL}&index=3`)).toEqual({ ok: true, ref: { kind: 'video', id: V }, alsoList: { kind: 'playlist', id: PL } });
  });
  it('offers nothing for a plain video link, a bad list, a live link or a list only link', () => {
    for (const link of [`https://youtu.be/${V}`, `https://www.youtube.com/watch?v=${V}`, `https://www.youtube.com/watch?v=${V}&list=short`, `https://www.youtube.com/live/${V}?list=${PL}`, `https://www.youtube.com/shorts/${V}?list=${PL}`, `https://www.youtube.com/playlist?list=${PL}`, `https://www.youtube.com/watch?list=${PL}`]) {
      const r = parseLink(link);
      expect(r.ok && r.alsoList).toBeUndefined();
    }
  });

  it('keeps the id case of YouTube ids and lower-cases Twitch logins', () => {
    const r = parseLink('https://YOUTU.BE/aBcDeFgHiJk');
    expect(r.ok && r.ref.id).toBe('aBcDeFgHiJk');
  });

  it('falls back to the video when a watch link carries a list that is not a playlist id', () => {
    expect(parseLink(`https://www.youtube.com/watch?v=${V}&list=short`)).toEqual({ ok: true, ref: { kind: 'video', id: V } });
  });

  const refuse: [string, string][] = [
    ['', LINK_ERRORS.empty],
    ['   ', LINK_ERRORS.empty],
    [`https://youtube.com.evil.example/watch?v=${V}`, LINK_ERRORS.other],
    [`https://evil.example/youtube.com/watch?v=${V}`, LINK_ERRORS.other],
    [`https://www.youtube.com@evil.example/watch?v=${V}`, LINK_ERRORS.other],
    [`https://user:pw@www.youtube.com/watch?v=${V}`, LINK_ERRORS.other],
    [`https://www.youtube.com:8443/watch?v=${V}`, LINK_ERRORS.other],
    [`https://notyoutube.com/watch?v=${V}`, LINK_ERRORS.other],
    [`https://youtu.be.evil.example/${V}`, LINK_ERRORS.other],
    [`https://twitch.tv.evil.example/abc`, LINK_ERRORS.other],
    [`https://player.twitch.tv/?channel=abc`, LINK_ERRORS.other],
    [`https://www.youtube-nocookie.com/embed/${V}`, LINK_ERRORS.other],
    ['javascript:alert(1)', LINK_ERRORS.other],
    ['JavaScript://youtube.com/%0aalert(1)', LINK_ERRORS.other],
    [`data:text/html,<a href="https://youtu.be/${V}">`, LINK_ERRORS.other],
    [`ftp://youtu.be/${V}`, LINK_ERRORS.other],
    [`https:youtu.be/${V}`, LINK_ERRORS.other],
    [`//youtu.be/${V}`, LINK_ERRORS.other],
    [`https://youtu.be/${V} https://twitch.tv/abc`, LINK_ERRORS.other],
    [`https://youtu.be/${V}x`, LINK_ERRORS.youtube],
    [`https://youtu.be/short`, LINK_ERRORS.youtube],
    [`https://youtu.be/${V}/extra`, LINK_ERRORS.youtube],
    [`https://youtu.be/Ab3dEfGh1j%2F`, LINK_ERRORS.youtube],
    [`https://www.youtube.com/watch?v=Ab3dEfGh1j"`, LINK_ERRORS.youtube],
    [`https://www.youtube.com/watch`, LINK_ERRORS.youtube],
    [`https://www.youtube.com/shorts/short`, LINK_ERRORS.youtube],
    [`https://www.youtube.com/shorts/${V}x`, LINK_ERRORS.youtube],
    [`https://www.youtube.com/shorts/${V}/extra`, LINK_ERRORS.youtube],
    [`https://music.youtube.com/live/${V}`, LINK_ERRORS.youtube],
    [`https://music.youtube.com/shorts/${V}`, LINK_ERRORS.youtube],
    [`https://music.youtube.com/watch?v=short`, LINK_ERRORS.youtube],
    [`https://music.youtube.com/`, LINK_ERRORS.youtube],
    [`https://music.youtube.com.example.com/watch?v=${V}`, LINK_ERRORS.other],
    [`https://xmusic.youtube.com/watch?v=${V}`, LINK_ERRORS.other],
    [`https://www.music.youtube.com/watch?v=${V}`, LINK_ERRORS.other],
    [`https://m.music.youtube.com/watch?v=${V}`, LINK_ERRORS.other],
    [`https://studio.youtube.com/watch?v=${V}`, LINK_ERRORS.other],
    [`https://www.youtube.com/embed/${V}`, LINK_ERRORS.youtube],
    [`https://www.youtube.com/playlist?list=PL1`, LINK_ERRORS.youtube],
    [`https://www.youtube.com/playlist?list=${'P'.repeat(65)}`, LINK_ERRORS.youtube],
    [`https://www.youtube.com/live/${V}/x`, LINK_ERRORS.youtube],
    ['https://www.twitch.tv/', LINK_ERRORS.twitch],
    ['https://www.twitch.tv/ab', LINK_ERRORS.twitch],
    [`https://www.twitch.tv/${'a'.repeat(26)}`, LINK_ERRORS.twitch],
    ['https://www.twitch.tv/pixel-harbor', LINK_ERRORS.twitch],
    ['https://www.twitch.tv/directory', LINK_ERRORS.twitch],
    ['https://www.twitch.tv/abc/videos', LINK_ERRORS.twitch],
    [`https://youtu.be/${V}?x=${'a'.repeat(MAX_LINK_LENGTH)}`, LINK_ERRORS.long],
  ];
  it.each(refuse)('refuses %s', (link, error) => {
    expect(parseLink(link)).toEqual({ ok: false, error });
  });

  it('refuses what is not text', () => {
    expect(parseLink(undefined).ok).toBe(false);
    expect(parseLink(42).ok).toBe(false);
  });
});

describe('Twitch site routes', () => {
  const routes = ['activate', 'bits', 'broadcast', 'checkout', 'collections', 'dashboard', 'directory', 'downloads', 'drops', 'following', 'friends', 'inventory', 'jobs', 'login', 'logout', 'messages', 'moderator', 'payments', 'popout', 'prime', 'products', 'redeem', 'search', 'settings', 'signup', 'store', 'subscriptions', 'team', 'turbo', 'videos', 'wallet'];
  it.each(routes)('refuses twitch.tv/%s as a channel', (r) => {
    expect(parseLink(`https://www.twitch.tv/${r}`)).toEqual({ ok: false, error: LINK_ERRORS.twitch });
    expect(parseLink(`twitch.tv/${r.toUpperCase()}/`)).toEqual({ ok: false, error: LINK_ERRORS.twitch });
  });
  it('still accepts a channel whose name only starts like a route', () => {
    expect(parseLink('https://www.twitch.tv/activate_now')).toEqual({ ok: true, ref: { kind: 'twitch', id: 'activate_now' } });
  });
});

describe('the frame address', () => {
  const where = { origin: 'https://tauri.localhost', hostname: 'tauri.localhost' };
  it('builds YouTube on the no-cookie embed host with the page origin', () => {
    expect(embedUrl({ kind: 'video', id: V }, where)).toBe(
      `https://www.youtube-nocookie.com/embed/${V}?autoplay=1&controls=0&disablekb=1&fs=0&iv_load_policy=3&playsinline=1&rel=0&enablejsapi=1&origin=https%3A%2F%2Ftauri.localhost`,
    );
    expect(embedUrl({ kind: 'live', id: V }, where)).toContain(`https://www.youtube-nocookie.com/embed/${V}?`);
    expect(embedUrl({ kind: 'playlist', id: PL }, where)).toBe(
      `https://www.youtube-nocookie.com/embed/videoseries?list=${PL}&autoplay=1&controls=0&disablekb=1&fs=0&iv_load_policy=3&playsinline=1&rel=0&enablejsapi=1&origin=https%3A%2F%2Ftauri.localhost`,
    );
  });
  it('adds a start second for a single video only', () => {
    expect(embedUrl({ kind: 'video', id: V }, where, 754)).toMatch(/&start=754$/);
    expect(embedUrl({ kind: 'video', id: V }, where, 0)).not.toContain('start=');
    expect(embedUrl({ kind: 'video', id: V }, where, null)).not.toContain('start=');
    expect(embedUrl({ kind: 'live', id: V }, where, 754)).not.toContain('start=');
    expect(embedUrl({ kind: 'playlist', id: PL }, where, 754)).not.toContain('start=');
    expect(embedUrl({ kind: 'twitch', id: 'pixel_harbor' }, where, 754)).not.toContain('start=');
  });
  it('builds Twitch on the player host with the page host name as parent', () => {
    expect(embedUrl({ kind: 'twitch', id: 'pixel_harbor' }, where)).toBe('https://player.twitch.tv/?channel=pixel_harbor&parent=tauri.localhost');
  });
  it('builds nothing from an unchecked or odd value', () => {
    for (const bad of [
      { kind: 'video', id: 'x' },
      { kind: 'video', id: '../../evil' },
      { kind: 'video', id: 'Ab3dEfGh1j&' },
      { kind: 'twitch', id: 'Abc' },
      { kind: 'twitch', id: 'a&parent=x' },
      { kind: 'url', id: 'https://evil.example' },
      { kind: 'playlist', id: `${PL}#` },
      null,
      'https://youtu.be/x',
    ]) {
      expect(embedUrl(bad, where)).toBeNull();
    }
    expect(embedUrl({ kind: 'video', id: V }, null)).toBeNull();
  });
  it('only ever points at the two player hosts, with every value escaped', () => {
    const hostile = { origin: 'https://a.example/?x=1&y="<', hostname: 'a.example' };
    const u = new URL(embedUrl({ kind: 'video', id: V }, hostile)!);
    expect(u.origin).toBe(YOUTUBE_EMBED_ORIGIN);
    expect(u.searchParams.get('origin')).toBe(hostile.origin);
    expect(u.searchParams.get('y')).toBeNull();
    expect(new URL(embedUrl({ kind: 'twitch', id: 'abc' }, where)!).origin).toBe(TWITCH_EMBED_ORIGIN);
  });
  it('reads the page origin only for http and https pages with a plain host name', () => {
    expect(pageWhere({ protocol: 'https:', origin: 'https://tauri.localhost', hostname: 'tauri.localhost' })).toEqual({ origin: 'https://tauri.localhost', hostname: 'tauri.localhost' });
    expect(pageWhere({ protocol: 'file:', origin: 'null', hostname: '' })).toBeNull();
    expect(pageWhere({ protocol: 'https:', origin: 'https://[::1]', hostname: '[::1]' })).toBeNull();
  });
  it('builds the YouTube command messages', () => {
    expect(JSON.parse(commandMessage('pauseVideo'))).toEqual({ event: 'command', func: 'pauseVideo', args: [] });
  });
});

describe('messages from a player', () => {
  it('trusts only the two exact origins', () => {
    expect(isPlayerOrigin(YOUTUBE_EMBED_ORIGIN)).toBe(true);
    expect(isPlayerOrigin(TWITCH_EMBED_ORIGIN)).toBe(true);
    for (const o of ['https://www.youtube.com', 'http://www.youtube-nocookie.com', 'https://www.youtube-nocookie.com.evil.example', 'https://player.twitch.tv:444', 'null', '', undefined]) {
      expect(isPlayerOrigin(o)).toBe(false);
    }
  });
});

describe('saved items', () => {
  const ok = { kind: 'video', id: V, label: 'Night drive' };
  it('keeps only well formed entries, cleans labels, drops repeats, at most 200', () => {
    const raw = JSON.stringify([
      ok,
      { kind: 'video', id: V, label: 'again' },
      { kind: 'video', id: 'https://evil.example', label: 'x' },
      { kind: 'url', id: V },
      { kind: 'twitch', id: 'Upper', label: 'x' },
      { kind: 'twitch', id: 'abc', label: '  two\nlines\u2028here  ' },
      { kind: 'playlist', id: PL, label: 7 },
      null,
      'text',
      ...Array.from({ length: 240 }, (_, i) => ({ kind: 'twitch', id: `chan_${i}`, label: 'c' })),
    ]);
    const items = parseSaved(raw);
    expect(items.length).toBe(MAX_SAVED);
    expect(items[0]).toEqual(ok);
    expect(items[1]).toEqual({ kind: 'twitch', id: 'abc', label: 'two lines here' });
    expect(items[2]).toEqual({ kind: 'playlist', id: PL, label: 'YouTube playlist' });
  });
  it('reads nothing from broken or oversized storage', () => {
    for (const raw of [null, '', 'not json', '{"kind":"video"}', '42', 'x'.repeat(300_000)]) expect(parseSaved(raw)).toEqual([]);
  });
  it('drops bidi overrides, isolates and zero-width characters from a label', () => {
    const ref = { kind: 'video' as const, id: V };
    const hostile = ['Nig', '\u202e', 'ht', '\u2066', ' drive', '\u2069', '\u200b', '\u200d', '\u202a', ' mix', '\ufeff', '\u2060', '\u200f'].join('');
    expect(cleanLabel(hostile, ref)).toBe('Night drive mix');
    expect(cleanLabel('\u202e\u200b', ref)).toBe('YouTube video');
    expect(cleanLabel('a\u0085b', ref)).toBe('a b');
  });
  it('bounds a label to 60 characters on one line', () => {
    expect(cleanLabel('a'.repeat(100), { kind: 'video', id: V }).length).toBe(60);
    expect(cleanLabel('', { kind: 'twitch', id: 'abc' })).toBe('abc on Twitch');
    expect(defaultLabel({ kind: 'live', id: V })).toBe('YouTube live stream');
  });
  it('adds at the top, refuses repeats and a full list, renames and removes', () => {
    const one = addSaved([], { kind: 'video', id: V });
    expect(one.ok && one.items).toEqual([{ kind: 'video', id: V, label: 'YouTube video' }]);
    const items = one.ok ? one.items : [];
    expect(addSaved(items, { kind: 'video', id: V })).toEqual({ ok: false, error: ADD_ERRORS.dup });
    const full = Array.from({ length: MAX_SAVED }, (_, i) => ({ kind: 'twitch' as const, id: `chan_${i}`, label: 'c' }));
    expect(addSaved(full, { kind: 'video', id: V })).toEqual({ ok: false, error: ADD_ERRORS.full });
    expect(renameSaved(items, `video:${V}`, '  Rain  ')[0].label).toBe('Rain');
    expect(removeSaved(items, `video:${V}`)).toEqual([]);
  });
  it('checks a kind and id pair', () => {
    expect(validRef({ kind: 'video', id: V })).toBe(true);
    expect(validRef({ kind: 'video', id: V.toLowerCase() + 'x' })).toBe(false);
    expect(validRef({ kind: 'twitch' })).toBe(false);
  });
});

describe('looks', () => {
  it('reads stored settings field by field', () => {
    expect(parseLooks(null)).toEqual(DEFAULT_LOOKS);
    expect(parseLooks('nope')).toEqual(DEFAULT_LOOKS);
    expect(parseLooks(JSON.stringify({ mode: 'kind', all: 'feather', video: 'whole', twitch: 'feather' }))).toEqual({
      mode: 'kind',
      all: 'feather',
      video: DEFAULT_LOOKS.video,
      live: DEFAULT_LOOKS.live,
      twitch: 'feather',
    });
    expect(parseLooks(JSON.stringify({ mode: 'other' })).mode).toBe('one');
  });
  it('picks the look per kind, or one look for every kind', () => {
    const kind = { ...DEFAULT_LOOKS, mode: 'kind' as const };
    expect(lookFor(kind, 'playlist')).toBe(kind.video);
    expect(lookFor(kind, 'twitch')).toBe(kind.twitch);
    expect(lookFor(DEFAULT_LOOKS, 'twitch')).toBe(DEFAULT_LOOKS.all);
  });
});

describe('stop rules', () => {
  const base: StopInputs = { visible: true, displayDark: false, screensOff: false, inCall: false };
  it('lets a video play while shown, display on, screens on and no call; leaving Watch or Unwind is no reason', () => {
    expect(stopReason(base)).toBeNull();
    expect(stopReason({ ...base, visible: false })).toBe('hidden');
    expect(stopReason({ ...base, displayDark: true })).toBe('display');
    expect(stopReason({ ...base, screensOff: true })).toBe('screens-off');
    expect(stopReason({ ...base, inCall: true })).toBe('call');
    expect(Object.keys(base).sort()).toEqual(['displayDark', 'inCall', 'screensOff', 'visible']);
  });

  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem(SAVED_KEY, JSON.stringify([{ kind: 'video', id: V, label: 'Night drive' }]));
    resetWatch();
    usePlaceStore.setState({ active: 'unwind' });
  });
  it('keeps playing when Zen opens or another place does, and the sheet closes', () => {
    const st = useWatchStore.getState();
    st.play({ kind: 'video', id: V });
    st.setSheet(true);
    expect(useWatchStore.getState().playing?.label).toBe('Night drive');
    usePlaceStore.getState().setActive('zen');
    expect(useWatchStore.getState().playing?.label).toBe('Night drive');
    expect(useWatchStore.getState().sheet).toBe(false);
    usePlaceStore.getState().setActive('work');
    expect(useWatchStore.getState().playing?.label).toBe('Night drive');
    usePlaceStore.setState({ active: 'unwind' });
    expect(useWatchStore.getState().playing?.label).toBe('Night drive');
    expect(useWatchStore.getState().tab).toBe('watch');
  });
  it('keeps playing when the tab goes to Listen and back', () => {
    useWatchStore.getState().play({ kind: 'video', id: V });
    expect(useWatchStore.getState().tab).toBe('watch');
    useWatchStore.getState().setTab('listen');
    expect(useWatchStore.getState().playing?.label).toBe('Night drive');
    useWatchStore.getState().setTab('watch');
    expect(useWatchStore.getState().playing?.label).toBe('Night drive');
  });
  it('plays only what is saved, and removing the item stops it', () => {
    useWatchStore.getState().play({ kind: 'video', id: 'Zz3dEfGh1jK' });
    expect(useWatchStore.getState().playing).toBeNull();
    useWatchStore.getState().play({ kind: 'video', id: V });
    useWatchStore.getState().remove(`video:${V}`);
    expect(useWatchStore.getState().playing).toBeNull();
  });
  it('adds a pasted link to the list and storage, or says why not', () => {
    expect(useWatchStore.getState().addLink('https://www.twitch.tv/pixel_harbor')).toBeNull();
    expect(useWatchStore.getState().saved[0]).toEqual({ kind: 'twitch', id: 'pixel_harbor', label: 'pixel_harbor on Twitch', addedAt: expect.any(Number) });
    expect(useWatchStore.getState().editing).toBe('twitch:pixel_harbor');
    expect(parseSaved(localStorage.getItem(SAVED_KEY)).length).toBe(2);
    expect(useWatchStore.getState().addLink('https://evil.example')).toBe(LINK_ERRORS.other);
    expect(useWatchStore.getState().addLink(`youtu.be/${V}`)).toBe(ADD_ERRORS.dup);
  });
});

describe('parseMusicList', () => {
  const CURATED = 'RDCLAK5uy_abcdefghijklmnopqrstuvwxyz012345';
  const ALBUM = 'OLAK5uy_abcdefghijklmnopqrstuvwxyz01234';
  const MIX = 'RDTMAK5uy_abcdefghijklmnopqrstuvwxyz01234';
  it('takes the list from a YouTube Music or YouTube Share link', () => {
    for (const link of [
      `https://music.youtube.com/playlist?list=${CURATED}`,
      `https://music.youtube.com/playlist?list=${CURATED}&si=abcDEF123`,
      `music.youtube.com/playlist?list=${ALBUM}`,
      `https://music.youtube.com/watch?v=Ab3dEfGh1jK&list=${MIX}`,
      `https://www.youtube.com/playlist?list=${CURATED}`,
      `https://m.youtube.com/watch?v=Ab3dEfGh1jK&list=${ALBUM}`,
      `https://youtu.be/Ab3dEfGh1jK?list=${MIX}`,
      `  https://music.youtube.com/playlist?list=PLabcdefghijklmnopqrstuvwxyz012345  `,
    ]) {
      const r = parseMusicList(link);
      expect(r.ok, link).toBe(true);
    }
    expect(parseMusicList(`https://music.youtube.com/playlist?list=${CURATED}`)).toEqual({ ok: true, id: CURATED });
  });

  it('says what is wrong with anything else', () => {
    expect(parseMusicList('')).toEqual({ ok: false, error: MUSIC_LIST_ERRORS.empty });
    expect(parseMusicList(42)).toEqual({ ok: false, error: MUSIC_LIST_ERRORS.empty });
    expect(parseMusicList('https://example.com/playlist?list=' + CURATED)).toEqual({ ok: false, error: MUSIC_LIST_ERRORS.other });
    expect(parseMusicList('https://music.youtube.com/watch?v=Ab3dEfGh1jK')).toEqual({ ok: false, error: MUSIC_LIST_ERRORS.noList });
    expect(parseMusicList('https://music.youtube.com/channel/UCabc?list=' + CURATED)).toEqual({ ok: false, error: MUSIC_LIST_ERRORS.noList });
    expect(parseMusicList('https://music.youtube.com/playlist?list=short')).toEqual({ ok: false, error: MUSIC_LIST_ERRORS.noList });
    expect(parseMusicList('https://music.youtube.com/playlist?list=bad<script>list000')).toEqual({ ok: false, error: MUSIC_LIST_ERRORS.noList });
    expect(parseMusicList('https://music.youtube.com/playlist?list=LL')).toEqual({ ok: false, error: MUSIC_LIST_ERRORS.private });
    expect(parseMusicList('https://www.youtube.com/playlist?list=WL')).toEqual({ ok: false, error: MUSIC_LIST_ERRORS.private });
    expect(parseMusicList('https://music.youtube.com/playlist?list=' + 'a'.repeat(MAX_LINK_LENGTH))).toEqual({ ok: false, error: MUSIC_LIST_ERRORS.long });
  });
});
