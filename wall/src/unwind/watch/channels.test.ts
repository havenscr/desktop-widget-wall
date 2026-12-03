import { beforeEach, describe, expect, it } from 'vitest';
import { mocks } from '../../bridge/tauri';
import { youtube } from '../../music/youtube';
import { cleanFeed, FEEDS_KEY, loadFeeds, mergeFeeds, newestUpload, newUploads, parseFeeds, saveFeeds } from './channelFeeds';
import { KINDS, kindName, LINK_ERRORS, parseLink, validId } from './links';
import { addSaved, ADD_ERRORS, goodPic, markSeen, MAX_CHANNELS, nameChannel, notePic, parseSaved, RAW_BACKUP_KEY, saveSaved, SAVED_KEY, type SavedItem } from './saved';
import { embedUrl, playerOrigin } from './urls';
import { linkText } from './rowMenuModel';
import { agoText, chipCounts, chipExists, filterItems, groupItems, isChip, sortItems } from './listView';
import { chipList } from './ListChips';

const CH = 'UCaaaaaaaaaaaaaaaaaaaaaa';
const CH2 = 'UCbbbbbbbbbbbbbbbbbbbbbb';
const T0 = Date.UTC(2026, 11, 3, 12);
const WHERE = { origin: 'http://localhost:1420', hostname: 'localhost' };

beforeEach(() => {
  localStorage.clear();
  mocks.clear();
});

describe('channel links', () => {
  it('reads /channel/ links with or without a tab, any host case, www and m', () => {
    for (const text of [`youtube.com/channel/${CH}`, `https://www.youtube.com/channel/${CH}/`, `https://m.youtube.com/Channel/${CH}/videos`, `HTTPS://YOUTUBE.COM/channel/${CH}/streams`, `youtube.com/channel/${CH}/featured?x=1#y`]) {
      expect(parseLink(text), text).toEqual({ ok: true, ref: { kind: 'channel', id: CH } });
    }
  });

  it('refuses a bad channel id, an unknown tab and look-alike hosts', () => {
    for (const text of ['youtube.com/channel/UCshort', `youtube.com/channel/XC${CH.slice(2)}`, `youtube.com/channel/${CH}/community`, `youtube.com/channel/${CH}/videos/extra`, 'youtube.com/channel/', 'youtube.com/channel', `youtube.com.evil.example/channel/${CH}`, `evil.example/youtube.com/channel/${CH}`, `youtube.com@evil.example/channel/${CH}`, `music.youtube.com/channel/${CH}`, `notyoutube.com/channel/${CH}`]) {
      expect(parseLink(text).ok, text).toBe(false);
    }
  });

  it('turns a pasted @handle into a refusal that carries the handle', () => {
    for (const [text, handle] of [['youtube.com/@mira.vale', 'mira.vale'], ['https://www.youtube.com/@Mira_Vale-1/videos', 'Mira_Vale-1'], ['m.youtube.com/@abc/streams', 'abc'], ['youtube.com/@abc/featured', 'abc']] as const) {
      const r = parseLink(text);
      expect(r.ok).toBe(false);
      expect(r).toMatchObject({ error: LINK_ERRORS.handle, handle });
    }
    expect(LINK_ERRORS.handle).toBe('Sign in to YouTube to save a channel by its @name, or paste its /channel/ link');
  });

  it('refuses bad handles and handle look-alikes without a handle', () => {
    for (const text of ['youtube.com/@ab', `youtube.com/@${'a'.repeat(31)}`, 'youtube.com/@has%20space', 'youtube.com/@a/b/c', 'youtube.com/@abc/community', 'youtube.com/@semi;colon', 'youtube.com/@caf%C3%A9x', 'evil.example/@abc', 'youtube.com.evil.example/@abc', 'music.youtube.com/@abc']) {
      const r = parseLink(text);
      expect(r.ok, text).toBe(false);
      expect((r as { handle?: string }).handle, text).toBeUndefined();
    }
  });

  it('refuses /c/ and /user/ links with a line naming the two forms', () => {
    for (const text of ['youtube.com/c/MiraVale', 'youtube.com/user/mira', 'https://www.youtube.com/c/MiraVale/videos']) {
      const r = parseLink(text);
      expect(r).toEqual({ ok: false, error: LINK_ERRORS.oldChannel });
      expect(LINK_ERRORS.oldChannel).toMatch(/\/channel\//);
      expect(LINK_ERRORS.oldChannel).toMatch(/@/);
    }
  });

  it('checks the channel id shape and names the kind', () => {
    expect(validId('channel', CH)).toBe(true);
    for (const bad of ['UC', `UC${'a'.repeat(21)}`, `UC${'a'.repeat(23)}`, `uc${'a'.repeat(22)}`, `UC${'a'.repeat(21)}!`, 5, null]) expect(validId('channel', bad)).toBe(false);
    expect(kindName('channel')).toBe('YouTube channel');
  });

  it('never builds a frame address or a player origin for a channel, and gives its link back as a /channel/ link', () => {
    expect(embedUrl({ kind: 'channel', id: CH }, WHERE)).toBeNull();
    expect(playerOrigin({ kind: 'channel', id: CH })).toBeNull();
    expect(linkText({ kind: 'channel', id: CH })).toBe(`https://www.youtube.com/channel/${CH}`);
    expect(parseLink(linkText({ kind: 'channel', id: CH }))).toEqual({ ok: true, ref: { kind: 'channel', id: CH } });
  });
});

describe('the wrappers check before they call', () => {
  it('sends only valid channel ids and handles', async () => {
    const calls: unknown[] = [];
    mocks.set('wall2_youtube_channel_feeds', (a) => (calls.push(a), []));
    mocks.set('wall2_youtube_channel_resolve', (a) => (calls.push(a), { id: CH, title: 't', pic: null }));
    await expect(youtube.channelFeeds([CH, CH2])).resolves.toEqual([]);
    await expect(youtube.resolveChannel('mira.vale')).resolves.toMatchObject({ id: CH });
    for (const bad of [[], [`${CH}x`], ['../x'], Array.from({ length: 51 }, () => CH)]) await expect(youtube.channelFeeds(bad)).rejects.toThrow('invalid');
    for (const bad of ['', 'ab', '@abc', 'a b', 'a/b', 'a'.repeat(31)]) await expect(youtube.resolveChannel(bad)).rejects.toThrow('invalid');
    expect(calls).toEqual([{ ids: [CH, CH2] }, { handle: 'mira.vale' }]);
  });
});

describe('channel items in the saved list', () => {
  const pic = 'https://yt3.ggpht.com/abc=s88';
  const read = (extra: Record<string, unknown>) => parseSaved(JSON.stringify([{ kind: 'channel', id: CH, label: 'Mira Vale', ...extra }]), T0)[0];

  it('round trips a channel with seenAt and pic, and keeps the label default', () => {
    const r = addSaved([], { kind: 'channel', id: CH }, { pic }, T0);
    expect(r.ok && r.added).toEqual({ kind: 'channel', id: CH, label: 'YouTube channel', addedAt: T0, seenAt: T0, pic });
    saveSaved(r.ok ? r.items : []);
    expect(parseSaved(localStorage.getItem(SAVED_KEY), T0)).toEqual(r.ok ? r.items : []);
  });

  it('drops a bad pic or seenAt alone and keeps the record', () => {
    for (const bad of ['http://yt3.ggpht.com/a', 'https://evil.example/a', 'https://yt3.ggpht.com.evil.example/a', 'https://yt3.ggpht.com@evil.example/a', 'https://yt3.ggpht.com:8443/a', 'https://yt3.ggpht.com/a b', `https://yt3.ggpht.com/${'a'.repeat(300)}`, 'javascript:alert(1)', 5, null]) {
      const got = read({ pic: bad, seenAt: T0 });
      expect(got, String(bad)).toEqual({ kind: 'channel', id: CH, label: 'Mira Vale', seenAt: T0 });
    }
    for (const bad of ['x', -1, 1.5, Date.UTC(2019, 0, 1), null]) expect(read({ seenAt: bad, pic })).toEqual({ kind: 'channel', id: CH, label: 'Mira Vale', pic });
    expect(read({ pic, seenAt: T0 })).toMatchObject({ pic, seenAt: T0 });
    expect(goodPic('https://yt3.googleusercontent.com/ytc/x=s88-c')).toBeDefined();
  });

  it('keeps seenAt and pic for channels only', () => {
    const got = parseSaved(JSON.stringify([{ kind: 'video', id: 'Ab3dEfGh1jK', label: 'v', seenAt: T0, pic }]), T0)[0];
    expect(got).toEqual({ kind: 'video', id: 'Ab3dEfGh1jK', label: 'v' });
  });

  it('caps channels at 50 and refuses a repeat', () => {
    let items: SavedItem[] = [];
    for (let i = 0; i < MAX_CHANNELS; i++) {
      const r = addSaved(items, { kind: 'channel', id: `UC${String(i).padStart(22, 'a')}` }, undefined, T0);
      expect(r.ok).toBe(true);
      if (r.ok) items = r.items;
    }
    expect(addSaved(items, { kind: 'channel', id: CH }, undefined, T0)).toEqual({ ok: false, error: ADD_ERRORS.channels });
    expect(addSaved(items, { kind: 'channel', id: 'UC' + String(0).padStart(22, 'a') }, undefined, T0)).toEqual({ ok: false, error: ADD_ERRORS.dup });
    expect(addSaved(items, { kind: 'video', id: 'Ab3dEfGh1jK' }, undefined, T0).ok).toBe(true);
  });

  it('an older build reading a list with a channel drops it, keeps the rest and keeps the original text in the raw slot', () => {
    // The older build is this build's reader and writer with the one kind it did not know taken out of the kinds it reads: the real
    // parseSaved and the real saveSaved (lossy-read guard and raw slot) run, not a copy of them.
    const kinds = KINDS as unknown as string[];
    const at = kinds.indexOf('channel');
    const text = JSON.stringify([
      { kind: 'video', id: 'Ab3dEfGh1jK', label: 'Night drive' },
      { kind: 'channel', id: CH, label: 'Mira', seenAt: T0 },
      { kind: 'twitch', id: 'abc', label: 'abc' },
    ]);
    localStorage.setItem(SAVED_KEY, text);
    expect(parseSaved(text, T0)).toHaveLength(3);
    kinds.splice(at, 1);
    try {
      const old = parseSaved(localStorage.getItem(SAVED_KEY), T0);
      expect(old.map((i) => i.kind)).toEqual(['video', 'twitch']);
      saveSaved(old);
      expect(localStorage.getItem(RAW_BACKUP_KEY)).toBe(text);
    } finally {
      kinds.splice(at, 0, 'channel');
    }
    // This build reads the original text back whole from the raw slot.
    expect(parseSaved(localStorage.getItem(RAW_BACKUP_KEY), T0).map((i) => i.kind)).toEqual(['video', 'channel', 'twitch']);
    expect(KINDS).toContain('channel');
  });

  it('names a channel once, never over a typed name or a changed label', () => {
    const items: SavedItem[] = [{ kind: 'channel', id: CH, label: 'YouTube channel' }];
    const named = nameChannel(items, `channel:${CH}`, ' Mira ‮Vale ') as SavedItem[];
    expect(named[0]!.label).toBe('Mira Vale');
    expect(nameChannel(named, `channel:${CH}`, 'Other')).toBe(named);
    expect(nameChannel([{ ...items[0]!, named: true }], `channel:${CH}`, 'Mira')).toEqual([{ ...items[0]!, named: true }]);
    expect(nameChannel(items, `channel:${CH}`, '')).toBe(items);
  });

  it('fills a picture once and resets seenAt when played', () => {
    const items: SavedItem[] = [{ kind: 'channel', id: CH, label: 'x', seenAt: T0 }];
    const withPic = notePic(items, `channel:${CH}`, pic) as SavedItem[];
    expect(withPic[0]!.pic).toBe(pic);
    expect(notePic(withPic, `channel:${CH}`, 'https://yt3.ggpht.com/other')).toBe(withPic);
    expect(notePic(items, `channel:${CH}`, 'https://evil.example/x')).toBe(items);
    expect(markSeen(withPic, `channel:${CH}`, T0 + 5)[0]!.seenAt).toBe(T0 + 5);
  });
});

describe('the channel feeds key', () => {
  const nowSec = Math.floor(T0 / 1000);
  const up = (id: string, at: number, title = 't') => ({ id, title, at });
  const V1 = 'AAAAAAAAAAA';
  const V2 = 'BBBBBBBBBBB';

  it('reads strictly: bad ids, times and titles are dropped or cleaned, caps hold', () => {
    const feeds = parseFeeds(
      JSON.stringify({
        [CH]: { name: ` Mira‮ ${'x'.repeat(200)}`, stale: true, uploads: [up(V1, nowSec - 100, 'A​\u0007b'), up('short', nowSec), up(V2, 5), up('CCCCCCCCCCC', nowSec + 10 * 86_400), ...Array.from({ length: 30 }, (_, i) => up(`V${String(i).padStart(10, '0')}`, nowSec - 1000 - i))] },
        notAChannel: { name: 'x', uploads: [] },
        [CH2]: 'oops',
      }),
      T0,
    );
    expect(Object.keys(feeds)).toEqual([CH]);
    const f = feeds[CH]!;
    expect(f.stale).toBe(true);
    expect(f.name.length).toBe(100);
    expect(f.uploads).toHaveLength(15);
    expect(f.uploads[0]).toEqual({ id: V1, title: 'A b', at: nowSec - 100 });
    expect(f.uploads.every((u, i, a) => i === 0 || a[i - 1]!.at >= u.at)).toBe(true);
  });

  it('takes at most 50 channels and refuses junk text', () => {
    const big: Record<string, unknown> = {};
    for (let i = 0; i < 60; i++) big[`UC${String(i).padStart(22, 'a')}`] = { name: 'n', uploads: [] };
    expect(Object.keys(parseFeeds(JSON.stringify(big), T0))).toHaveLength(50);
    for (const bad of [null, '', 'nope', '[]', '5', 'x'.repeat(500_000)]) expect(parseFeeds(bad, T0)).toEqual({});
  });

  it('saves and loads, and a fresh answer replaces its channel and drops unsaved ones', () => {
    saveFeeds({ [CH]: { name: 'Mira', stale: false, pending: false, uploads: [up(V1, nowSec - 50)] } });
    expect(localStorage.getItem(FEEDS_KEY)).toContain(CH);
    expect(Object.keys(loadFeeds())).toEqual([CH]);
    const merged = mergeFeeds(loadFeeds(), [{ id: CH2, name: 'Other', stale: false, uploads: [up(V2, nowSec - 10)] }, { id: CH, name: 'Mira', stale: true, uploads: [] }], [CH, CH2], T0);
    expect(merged[CH2]!.uploads).toHaveLength(1);
    expect(merged[CH]!.stale).toBe(true);
    expect(merged[CH]!.uploads).toHaveLength(1);
    expect(Object.keys(mergeFeeds(merged, [], [CH2], T0))).toEqual([CH2]);
  });

  it('accepts a successful empty answer, and keeps the old uploads only for a failed or unread one', () => {
    const old = { [CH]: { name: 'Mira', stale: false, pending: false, uploads: [up(V1, nowSec - 50)] } };
    const empty = mergeFeeds(old, [{ id: CH, name: 'Mira', stale: false, uploads: [] }], [CH], T0);
    expect(empty[CH]!.uploads).toEqual([]);
    const failed = mergeFeeds(old, [{ id: CH, name: 'Mira', stale: true, uploads: [] }], [CH], T0);
    expect(failed[CH]!.uploads).toHaveLength(1);
    const unread = mergeFeeds(old, [{ id: CH, name: '', stale: false, pending: true, uploads: [] }], [CH], T0);
    expect(unread[CH]!.uploads).toHaveLength(1);
    expect(unread[CH]!.name).toBe('Mira');
    const fresh = mergeFeeds({}, [{ id: CH, name: '', stale: false, pending: true, uploads: [] }], [CH], T0);
    expect(fresh[CH]).toMatchObject({ pending: true, uploads: [] });
  });

  it('counts new uploads after seenAt and skips known Shorts', () => {
    const feed = cleanFeed(CH, { name: 'M', uploads: [up(V1, nowSec - 100), up(V2, nowSec - 5000), up('CCCCCCCCCCC', nowSec - 90)] }, nowSec)!;
    const seen = (nowSec - 1000) * 1000;
    expect(newUploads(feed, seen).map((u) => u.id)).toEqual(['CCCCCCCCCCC', V1]);
    expect(newUploads(feed, seen, (id) => id === V1).map((u) => u.id)).toEqual(['CCCCCCCCCCC']);
    expect(newUploads(feed, undefined).length).toBe(3);
    expect(newUploads(undefined, seen)).toEqual([]);
    // The newest upload is the newest, a Short or not; only the count leaves Shorts out.
    expect(newestUpload(feed)?.id).toBe('CCCCCCCCCCC');
    expect(newestUpload({ name: 'x', stale: false, pending: false, uploads: [] })).toBeUndefined();
  });
});

describe('channels in the list model', () => {
  const items: SavedItem[] = [
    { kind: 'channel', id: CH, label: 'Mira Vale' },
    { kind: 'video', id: 'Ab3dEfGh1jK', label: 'Night drive', uploaded: '2026-11-01' },
    { kind: 'channel', id: CH2, label: 'Quiet Harbor' },
  ];
  it('counts a Channels chip, lists it only while one is saved, and groups by type', () => {
    const counts = chipCounts(items);
    expect(counts.channel).toBe(2);
    expect(chipList(counts).map((c) => c.label)).toEqual(['All', 'Live', 'Videos', 'Playlists', 'Channels']);
    expect(chipList(chipCounts([items[1]!])).map((c) => c.label)).not.toContain('Channels');
    expect(isChip('channel')).toBe(true);
    expect(chipExists(chipCounts([items[1]!]), 'channel')).toBe(false);
    expect(filterItems(items, 'channel', '').map((i) => i.id)).toEqual([CH, CH2]);
    expect(groupItems(items, 'type').map((g) => [g.name, g.items.length])).toEqual([['Videos', 1], ['Channels', 2]]);
  });
  it('sorts a channel by its newest upload day, those with none last in stored order', () => {
    const at = (i: SavedItem) => (i.id === CH ? Date.UTC(2026, 10, 20) / 1000 : undefined);
    expect(sortItems(items, 'uploaded', undefined, at).map((i) => i.id)).toEqual([CH, 'Ab3dEfGh1jK', CH2]);
    expect(sortItems(items, 'uploaded').map((i) => i.id)).toEqual(['Ab3dEfGh1jK', CH, CH2]);
  });
  it('says how long ago an upload went up', () => {
    const now = Date.UTC(2026, 11, 3, 12);
    const secs = (days: number) => (now - days * 86_400_000) / 1000;
    expect(agoText(secs(0), now)).toBe('today');
    expect(agoText(secs(2), now)).toBe('2d ago');
    expect(agoText(secs(21), now)).toBe('3w ago');
    expect(agoText(secs(60), now)).toBe('Oct 4');
  });
});
