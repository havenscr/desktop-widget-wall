import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mocks } from '../../bridge/tauri';
import { findChannel, knownChannel, noteChannel, noteChannels, resetChannelOf } from './channelOf';
import { resetOwnDetails } from './ownDetails';
import { SAVED_KEY } from './saved';
import { resetWatch, useWatchStore } from './store';

const V = 'Ab3dEfGh1jK';
const V2 = 'Zz9yXwVu8tS';
const CH = 'UCharborLightStudio00001';

beforeEach(() => {
  localStorage.clear();
  resetWatch();
  resetChannelOf();
  resetOwnDetails();
});
afterEach(() => {
  mocks.clear();
  localStorage.clear();
});

describe('the session map of video to channel', () => {
  it('keeps only a valid video id with a valid channel id', () => {
    noteChannel(V, CH);
    noteChannel(V2, 'UCshort');
    noteChannel(V2, 'XXharborLightStudio00001');
    noteChannel(V2, 'UCharborLightStudio0000/');
    noteChannel('bad id', CH);
    noteChannel(42, CH);
    expect(knownChannel(V)).toBe(CH);
    expect(knownChannel(V2)).toBeNull();
    expect(knownChannel('bad id')).toBeNull();
  });

  it('takes the pairs a search answer carries', () => {
    noteChannels([{ id: V, channelId: CH }, { id: V2, channelId: null }, { id: V2 }]);
    expect(knownChannel(V)).toBe(CH);
    expect(knownChannel(V2)).toBeNull();
  });

  it('findChannel answers a known pair with no call', async () => {
    let calls = 0;
    mocks.set('wall2_youtube_status', () => {
      calls += 1;
      return { setup: true, signedIn: true, reason: null, searchesLeft: 20 };
    });
    mocks.set('wall2_youtube_videos', () => {
      calls += 1;
      return [];
    });
    noteChannel(V, CH);
    expect(await findChannel(V)).toBe(CH);
    expect(calls).toBe(0);
  });

  it('findChannel answers null when signed out, sending no details call', async () => {
    let videos = 0;
    mocks.set('wall2_youtube_status', () => ({ setup: true, signedIn: false, reason: null, searchesLeft: null }));
    mocks.set('wall2_youtube_videos', () => {
      videos += 1;
      return [];
    });
    expect(await findChannel(V)).toBeNull();
    expect(videos).toBe(0);
  });

  it('findChannel asks once and keeps the answer, and a bad id in the answer is not taken', async () => {
    const asked: string[][] = [];
    mocks.set('wall2_youtube_status', () => ({ setup: true, signedIn: true, reason: null, searchesLeft: 20 }));
    mocks.set('wall2_youtube_videos', (args) => {
      const ids = (args as { ids: string[] }).ids;
      asked.push(ids);
      return ids.map((id) => ({ id, title: 'T', channel: 'C', seconds: 60, channelId: id === V ? CH : 'UC../../evil' }));
    });
    expect(await findChannel(V)).toBe(CH);
    expect(await findChannel(V)).toBe(CH);
    expect(await findChannel(V2)).toBeNull();
    expect(asked).toEqual([[V], [V2]]);
  });

  it('playing a channel upload from the list records its pair', () => {
    localStorage.setItem(SAVED_KEY, JSON.stringify([{ kind: 'channel', id: CH, label: 'Harbor Light Studio' }]));
    resetWatch();
    expect(useWatchStore.getState().playChannel(`channel:${CH}`, { id: V, title: 'Rooftop synth session' })).toBe(true);
    expect(knownChannel(V)).toBe(CH);
  });
});
