import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mocks } from '../../bridge/tauri';
import type { YtListInfo } from '../../music/youtube';
import { usePins } from '../watch/pins';
import {
  DUP_LINE,
  FULL_LINE,
  INFO_DAY_MS,
  MAX_MUSIC,
  MUSIC_KEY,
  REFRESH_GAP_MS,
  WEB_LINE,
  addMusicList,
  coverIdOf,
  coverUrl,
  initials,
  keepFirstSongCover,
  kindOf,
  mergeInfo,
  parseMusicLists,
  refreshInfo,
  removeMusicList,
  resetMusicForTests,
  staleIds,
  tileLine,
  useMusicLists,
  type MusicList,
} from './musicLists';

const CURATED = 'RDCLAK5uy_abcdefghijklmnopqrstuvwxyz012345';
const ALBUM = 'OLAK5uy_abcdefghijklmnopqrstuvwxyz01234';
const MIX = 'RDTMAK5uy_abcdefghijklmnopqrstuvwxyz01234';
const PL = 'PLabcdefghijklmnopqrstuvwxyz012345';
const T0 = Date.parse('2026-11-14T22:30:00-08:00');
const list = (id: string, more: Partial<MusicList> = {}): MusicList => ({ id, title: 'A list', addedAt: T0, ...more });
const settle = async () => {
  await act(async () => {
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
  });
};
const lists = () => useMusicLists.getState().lists;

beforeEach(() => {
  localStorage.clear();
  resetMusicForTests();
});
afterEach(() => {
  mocks.clear();
  resetMusicForTests();
});

describe('the kind of a list', () => {
  it('reads it from the id: albums, personal mixes, and curated lists as playlists', () => {
    expect(kindOf(ALBUM)).toBe('album');
    expect(kindOf(MIX)).toBe('mix');
    expect(kindOf('RDAMVMAb3dEfGh1jK')).toBe('mix');
    expect(kindOf(CURATED)).toBe('playlist');
    expect(kindOf(PL)).toBe('playlist');
  });

  it('gives each tile its second line', () => {
    expect(tileLine(list(MIX))).toBe('Your mix');
    expect(tileLine(list(CURATED, { count: 75 }))).toBe('Playlist · 75 songs');
    expect(tileLine(list(CURATED))).toBe('Playlist');
    expect(tileLine(list(ALBUM, { channel: 'Mira Vale - Topic' }))).toBe('Album · Mira Vale');
    expect(tileLine(list(ALBUM))).toBe('Album');
    expect(tileLine(list(MIX, { web: true }))).toBe(WEB_LINE);
  });

  it('draws two letters for a tile with no cover', () => {
    expect(initials('Electronic Euphoria')).toBe('EE');
    expect(initials('recap')).toBe('R');
    expect(initials('!!! ???')).toBe('♪');
  });
});

describe('the stored lists', () => {
  it('keep only well formed lists, none twice, at most 50', () => {
    const raw = [
      list(PL, { count: 3, channel: 'Someone', cover: 'Ab3dEfGh1jK', infoAt: T0 }),
      list(PL),
      { id: 'bad id', title: 'x', addedAt: T0 },
      { id: CURATED, title: '', addedAt: T0 },
      { id: ALBUM, title: 'No time' },
      list(MIX, { cover: 'https://evil.example/x.jpg' as never, count: -1 as never }),
      'junk',
      ...Array.from({ length: 60 }, (_, i) => list(`PLmany${String(i).padStart(20, '0')}`)),
    ];
    const out = parseMusicLists(JSON.stringify(raw));
    expect(out.length).toBe(MAX_MUSIC);
    expect(out[0]).toEqual(list(PL, { count: 3, channel: 'Someone', cover: 'Ab3dEfGh1jK', infoAt: T0 }));
    expect(out[1]).toEqual(list(MIX));
    expect(parseMusicLists('not json')).toEqual([]);
    expect(parseMusicLists('{"a":1}')).toEqual([]);
  });

  it('build the cover from a kept video id only', () => {
    expect(coverUrl({ cover: 'Ab3dEfGh1jK' })).toBe('https://i.ytimg.com/vi/Ab3dEfGh1jK/mqdefault.jpg');
    expect(coverUrl({})).toBeNull();
    expect(coverIdOf('https://i.ytimg.com/vi/Ab3dEfGh1jK/mqdefault.jpg')).toBe('Ab3dEfGh1jK');
    expect(coverIdOf('https://i.ytimg.com/s_p/RDCLAK5uy_x/hqdefault.jpg')).toBeNull();
    expect(coverIdOf('https://music.youtube.com/x.jpg')).toBeNull();
    expect(coverIdOf(null)).toBeNull();
  });
});

describe('square art', () => {
  const ART = 'https://i.ytimg.com/s_p/RDCLAK5uy_abc/sddefault.jpg';
  const GG = 'https://yt3.ggpht.com/abc_-123=s176-c-k';

  it('is kept when stored in exactly the checked shape, and old lists without it keep working', () => {
    const out = parseMusicLists(JSON.stringify([list(PL, { cover: 'Ab3dEfGh1jK' }), list(CURATED, { art: ART } as never), list(MIX, { art: GG } as never)]));
    expect(out[0]).toEqual(list(PL, { cover: 'Ab3dEfGh1jK' }));
    expect(out[1]!.art).toBe(ART);
    expect(out[2]!.art).toBe(GG);
  });

  it('keeps the pl_c shape exactly as Rust rebuilds it, and refuses its hostile variants', () => {
    const PLC = 'https://i.ytimg.com/pl_c/PLabc_-123/studio_square_thumbnail.jpg';
    const kept = parseMusicLists(JSON.stringify([{ ...list(PL), art: PLC }]));
    expect(kept[0]!.art).toBe(PLC);
    for (const bad of [
      `${PLC}?x=1`, 'https://i.ytimg.com.evil.example/pl_c/PLabc/a.jpg', 'https://i.ytimg.com/pl_c/PLabc/../a.jpg', 'https://i.ytimg.com/pl_c/a%2Fb/a.jpg',
      'https://i.ytimg.com/pl_c/PLabc/a.svg', 'https://i.ytimg.com/pl_c/PLabc/a.jpg/x', 'https://i.ytimg.com/pl_c/P/a.jpg', 'https://i.ytimg.com/pl_x/PLabc/a.jpg',
    ]) {
      const out = parseMusicLists(JSON.stringify([{ ...list(PL), art: bad }]));
      expect(out[0]!.art, bad).toBeUndefined();
    }
  });

  it('is dropped when a stored value would not pass the checks (the list stays)', () => {
    for (const bad of [
      `${ART}?x=1`, `${ART}#a`, 'http://i.ytimg.com/s_p/RDCLAK5uy_abc/a.jpg', 'https://i.ytimg.com:8080/s_p/RDCLAK5uy_abc/a.jpg', 'https://u@i.ytimg.com/s_p/RDCLAK5uy_abc/a.jpg',
      'https://i.ytimg.com@evil.example/s_p/RDCLAK5uy_abc/a.jpg', 'https://evil.example/s_p/RDCLAK5uy_abc/a.jpg', 'https://i.ytimg.com.evil.example/s_p/RDCLAK5uy_abc/a.jpg',
      'https://i.ytimg.com/s_p/RDCLAK5uy_abc/../a.jpg', 'https://i.ytimg.com/s_p/a%2Fb/a.jpg', 'https://i.ytimg.com/s_p/RDCLAK5uy_abc/a.svg', 'https://i.ytimg.com/s_p/RDCLAK5uy_abc/a.jpg/x',
      'https://yt3.ggpht.com/a/../b', 'https://yt3.ggpht.com/a%2Fb', 'https://yt3.ggpht.com/a/b/c/d/e', 'https://yt3.ggpht.com:444/a', 'https://yt3.ggpht.com@evil.example/a', 'https://yt5.ggpht.com/a',
      'https://yt3.ggpht.com/a=s1=s2', 'https://yt3.ggpht.com/', `https://yt3.ggpht.com/${'x'.repeat(201)}`, `${ART.replace('sddefault', 'x'.repeat(2100))}`,
      'javascript:alert(1)', 'data:image/svg+xml,<svg/>', 'https://i.ytimg.com/vi/Ab3dEfGh1jK/mqdefault.jpg', 42, null, {},
    ]) {
      const out = parseMusicLists(JSON.stringify([{ ...list(PL), art: bad }]));
      expect(out.length, String(bad)).toBe(1);
      expect(out[0]!.art, String(bad)).toBeUndefined();
    }
  });

  it('is the cover before the video frame, and coverUrl never builds an address from a bad one', () => {
    expect(coverUrl({ art: ART, cover: 'Ab3dEfGh1jK' })).toBe(ART);
    expect(coverUrl({ art: `${ART}?x=1`, cover: 'Ab3dEfGh1jK' })).toBe('https://i.ytimg.com/vi/Ab3dEfGh1jK/mqdefault.jpg');
    expect(coverUrl({ art: 'https://evil.example/a.jpg' })).toBeNull();
  });

  it('comes from the details: art replaces a frame cover, a frame cover replaces art, nothing keeps both as they were', () => {
    const have = [list(CURATED, { cover: 'Ab3dEfGh1jK' }), list(ALBUM, { art: ART } as never), list(PL, { art: ART, cover: 'Ab3dEfGh1jK' } as never)];
    const out = mergeInfo(have, [
      { id: CURATED, title: 'A', channel: null, thumb: GG, count: 5 },
      { id: ALBUM, title: 'B', channel: null, thumb: 'https://i.ytimg.com/vi/Zz3dEfGh1jK/mqdefault.jpg', count: 5 },
      { id: PL, title: 'C', channel: null, thumb: null, count: 5 },
    ], [CURATED, ALBUM, PL], T0);
    expect(out[0]!.art).toBe(GG);
    expect(out[1]!.art).toBeUndefined();
    expect(out[1]!.cover).toBe('Zz3dEfGh1jK');
    expect(out[2]!.art).toBe(ART);
    expect(mergeInfo([list(PL)], [{ id: PL, title: 'C', channel: null, thumb: 'https://evil.example/a.jpg', count: 5 }], [PL], T0)[0]!.art).toBeUndefined();
  });
});

describe('details from YouTube', () => {
  it('merge into the asked lists only, and an empty answer only stamps the time', () => {
    const have = [list(PL, { title: 'Playlist' }), list(CURATED, { title: 'Old', count: 4 }), list(ALBUM)];
    const info: YtListInfo[] = [{ id: CURATED, title: 'Electronic Euphoria', channel: null, thumb: 'https://i.ytimg.com/vi/Ab3dEfGh1jK/mqdefault.jpg', count: 75 }];
    const out = mergeInfo(have, info, [CURATED, ALBUM], T0);
    expect(out[0]).toEqual(have[0]);
    expect(out[1]).toEqual(list(CURATED, { title: 'Electronic Euphoria', count: 75, cover: 'Ab3dEfGh1jK', infoAt: T0 }));
    expect(out[2]).toEqual(list(ALBUM, { infoAt: T0 }));
  });

  it('are asked again only after a day', () => {
    const have = [list(PL, { infoAt: T0 }), list(CURATED, { infoAt: T0 - INFO_DAY_MS - 1 }), list(ALBUM)];
    expect(staleIds(have, T0)).toEqual([CURATED, ALBUM]);
  });

  it('refresh asks once for every stale list, at most once an hour, and renames the pin', async () => {
    resetMusicForTests([list(CURATED, { title: 'Playlist' }), list(PL, { title: 'Fresh', infoAt: T0 })]);
    usePins.setState({ places: [{ kind: 'playlist', id: CURATED, name: 'Playlist' }] as never });
    const calls: unknown[] = [];
    mocks.set('wall2_youtube_list_info', (a) => {
      calls.push(a);
      return [{ id: CURATED, title: 'Electronic Euphoria', channel: null, thumb: null, count: 75 }];
    });
    await refreshInfo(T0);
    await settle();
    expect(calls).toEqual([{ ids: [CURATED] }]);
    expect(lists()[0]!.title).toBe('Electronic Euphoria');
    expect(JSON.parse(localStorage.getItem(MUSIC_KEY)!)[0].title).toBe('Electronic Euphoria');
    expect((usePins.getState().places[0] as { name: string }).name).toBe('Electronic Euphoria');
    await refreshInfo(T0 + REFRESH_GAP_MS - 1);
    expect(calls.length).toBe(1);
  });
});

describe('adding a list', () => {
  it('saves it at once under its kind word, then fills in its details', async () => {
    mocks.set('wall2_youtube_list_info', () => [{ id: ALBUM, title: 'Harbor Mother', channel: 'Mira Vale - Topic', thumb: 'https://i.ytimg.com/vi/Ab3dEfGh1jK/mqdefault.jpg', count: 12 }]);
    const r = await addMusicList(`https://music.youtube.com/playlist?list=${ALBUM}`, T0);
    expect(r).toEqual({ ok: true, id: ALBUM });
    expect(lists()[0]!.title).toBe('Album');
    await settle();
    expect(lists()[0]).toEqual(list(ALBUM, { title: 'Harbor Mother', channel: 'Mira Vale - Topic', count: 12, cover: 'Ab3dEfGh1jK', infoAt: T0 }));
    expect(tileLine(lists()[0]!)).toBe('Album · Mira Vale');
  });

  it('refuses a bad link, one already there, and a full shelf', async () => {
    expect(await addMusicList('https://example.com/x')).toEqual({ ok: false, error: 'That is not a YouTube Music or YouTube link.' });
    resetMusicForTests([list(PL)]);
    expect(await addMusicList(`https://www.youtube.com/playlist?list=${PL}`)).toEqual({ ok: false, error: DUP_LINE });
    resetMusicForTests(Array.from({ length: MAX_MUSIC }, (_, i) => list(`PLmany${String(i).padStart(20, '0')}`)));
    expect(await addMusicList(`https://www.youtube.com/playlist?list=${PL}`)).toEqual({ ok: false, error: FULL_LINE });
  });

  it('marks a list YouTube cannot read as one that opens in YouTube Music', async () => {
    mocks.set('wall2_youtube_list_info', () => []);
    mocks.set('wall2_youtube_items', () => {
      throw new Error('not found');
    });
    await addMusicList(`https://music.youtube.com/playlist?list=${MIX}`, T0);
    await settle();
    expect(lists()[0]!.web).toBe(true);
    expect(tileLine(lists()[0]!)).toBe(WEB_LINE);
  });

  it('keeps the first playable song as the cover when YouTube gave the list none', async () => {
    mocks.set('wall2_youtube_list_info', () => []);
    mocks.set('wall2_youtube_items', () => ({ items: [{ id: 'Zz9yXw8vU7t', title: 'x', channel: 'y', seconds: 1, thumb: null, playable: 'embed' }, { id: 'Ab3dEfGh1jK', title: 'x', channel: 'y', seconds: 1, thumb: null, playable: 'yes' }], next: null }));
    await addMusicList(`https://music.youtube.com/playlist?list=${CURATED}`, T0);
    await settle();
    expect(lists()[0]!.cover).toBe('Ab3dEfGh1jK');
    keepFirstSongCover(CURATED, 'Zz9yXw8vU7t');
    expect(lists()[0]!.cover).toBe('Ab3dEfGh1jK');
  });

  it('drops an answer for a list removed meanwhile', async () => {
    let answer: (v: YtListInfo[]) => void = () => undefined;
    mocks.set('wall2_youtube_list_info', () => new Promise<YtListInfo[]>((r) => (answer = r)));
    await addMusicList(`https://music.youtube.com/playlist?list=${CURATED}`, T0);
    removeMusicList(CURATED);
    answer([{ id: CURATED, title: 'Late', channel: null, thumb: null, count: 3 }]);
    await settle();
    expect(lists()).toEqual([]);
  });
});
