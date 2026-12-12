import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mocks } from '../../bridge/tauri';
import type { YoutubeStatus, YtMoodAnswer, YtPage, YtPlaylist, YtVideo } from '../../music/youtube';
import { resetTools } from '../../tools/store';
import { hideTip } from '../../ui/HoverTip';
import { SpotifyCard } from '../spotify/SpotifyCard';
import { resetListenSource, useListenSource } from '../spotify/model';
import { resetSpotifyStatus, useSpotifyStatus } from '../spotify/status';
import { MOODS } from '../ytmusic/ForYou';
import { useMoods } from '../ytmusic/forYouStore';
import { resetYoutubeStatus } from '../ytmusic/status';
import { resetLibrary, setTab } from '../ytmusic/store';
import { useYoutubeStatus } from '../ytmusic/status';

vi.setConfig({ testTimeout: 20_000 });

const signedIn: YoutubeStatus = { setup: true, signedIn: true, reason: null, searchesLeft: 100 };
const page = <T,>(items: T[]): YtPage<T> => ({ items, next: null });
const playlist = (n: number): YtPlaylist => ({ id: `PLtest${n}`, title: `Mix ${n}`, count: 5, thumb: null });
const video = (n: number): YtVideo => ({ id: String(n).padStart(11, 'v'), title: `Clip ${n}`, channel: `Channel ${n}`, seconds: 200, thumb: null, playable: 'yes' });
const moodVideos = (n: number): YtMoodAnswer['items'] => Array.from({ length: n }, (_, i) => ({ id: String(500 + i).padStart(11, 'm'), title: `Mood song ${i}`, channel: 'Some Channel', seconds: 180, thumb: null, playable: 'yes' }));
const asked: string[] = [];

beforeEach(() => {
  resetListenSource();
  resetSpotifyStatus();
  resetYoutubeStatus();
  resetTools();
  resetLibrary();
  useMoods.setState({ closedByUser: true });
  asked.length = 0;
  mocks.set('wall2_youtube_status', () => signedIn);
  mocks.set('wall2_youtube_playlists', () => page([playlist(1), playlist(2)]));
  mocks.set('wall2_youtube_liked', () => page([video(11)]));
  mocks.set('wall2_youtube_search', () => page([video(21)]));
  mocks.set('wall2_youtube_played', () => []);
  mocks.set('wall2_youtube_mood', (a) => {
    asked.push(String(a?.mood));
    return { items: moodVideos(6), cached: false, searchesLeft: 9, backAt: null };
  });
  mocks.set('get_now_playing', () => null);
});
afterEach(() => {
  cleanup();
  hideTip(true);
  mocks.clear();
});

const top = () => document.querySelector('.sp-top') as HTMLElement;

describe('the one header row on YouTube Music', () => {
  const open = async () => {
    useListenSource.getState().setSource('youtube');
    render(<SpotifyCard />);
    await screen.findByRole('tab', { name: 'For you' });
  };

  it('holds the service icons, the tabs with no Library word and the search icon, all in .sp-top', async () => {
    await open();
    const radios = within(top()).getAllByRole('radio');
    expect(radios.map((r) => r.getAttribute('aria-label'))).toEqual(['Spotify', 'YouTube Music']);
    expect(radios.map((r) => r.getAttribute('aria-checked'))).toEqual(['false', 'true']);
    expect(radios.every((r) => r.textContent === '')).toBe(true);
    expect(within(top()).getAllByRole('tab').map((t) => t.textContent)).toEqual(['For you', 'Music', 'Playlists', 'Liked', 'Up next']);
    expect(top().textContent).not.toContain('Library');
    expect(within(top()).getByRole('button', { name: 'Search YouTube Music' })).toBeTruthy();
    // Nothing else of the card is a header: no second row of tabs or a search field under it.
    expect(document.querySelectorAll('[role="tablist"]')).toHaveLength(1);
    expect(screen.queryByRole('searchbox')).toBeNull();
  });

  it('a tap on the search icon opens the field over the tabs; Escape, the close button and emptying it bring the tabs back with focus on the icon', async () => {
    await open();
    const opened = async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Search YouTube Music' }));
      return (await screen.findByRole('searchbox')) as HTMLInputElement;
    };
    const iconHasFocus = () => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Search YouTube Music' }));
    let field = await opened();
    expect(top().contains(field)).toBe(true);
    expect(document.activeElement).toBe(field);
    expect(screen.queryByRole('tablist')).toBeNull();
    await act(async () => void fireEvent.keyDown(field, { key: 'Escape' }));
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(screen.getByRole('tablist')).toBeTruthy();
    iconHasFocus();
    field = await opened();
    fireEvent.click(screen.getByRole('button', { name: 'Close search' }));
    expect(screen.getByRole('tablist')).toBeTruthy();
    iconHasFocus();
    field = await opened();
    fireEvent.change(field, { target: { value: 'night' } });
    fireEvent.change(field, { target: { value: '' } });
    expect(screen.getByRole('tablist')).toBeTruthy();
    iconHasFocus();
    // An answer on screen goes with the field: closing it leaves the search.
    field = await opened();
    fireEvent.change(field, { target: { value: 'night' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    await screen.findByText('Clip 21');
    fireEvent.keyDown(field, { key: 'Escape' });
    await screen.findByText('Mix 1', {}, { timeout: 3000 });
    expect(screen.queryByText('Clip 21')).toBeNull();
    expect(screen.getByRole('tablist')).toBeTruthy();
  });

  it('Escape closes an open search first, with focus on the icon; the next Escape closes the card', async () => {
    await open();
    const card = document.querySelector('.sp-card') as HTMLElement;
    fireEvent.click(screen.getByRole('button', { name: 'Search YouTube Music' }));
    await screen.findByRole('searchbox');
    // Grow the card the way a tap on its empty top row does, with focus off the field.
    fireEvent.click(top());
    await vi.waitFor(() => expect(card.classList.contains('tall')).toBe(true));
    (document.activeElement as HTMLElement | null)?.blur();
    await act(async () => void fireEvent.keyDown(document.body, { key: 'Escape' }));
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Search YouTube Music' }));
    expect(card.classList.contains('tall')).toBe(true);
    await act(async () => void fireEvent.keyDown(document.body, { key: 'Escape' }));
    expect(card.classList.contains('tall')).toBe(false);
  });

  it('a search kept in the store comes back with its words in the field', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Search YouTube Music' }));
    const field = (await screen.findByRole('searchbox')) as HTMLInputElement;
    fireEvent.change(field, { target: { value: 'night' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    await screen.findByText('Clip 21');
    fireEvent.click(within(top()).getByRole('radio', { name: 'Spotify' }));
    fireEvent.click(within(top()).getByRole('radio', { name: 'YouTube Music' }));
    const again = (await screen.findByRole('searchbox')) as HTMLInputElement;
    expect(again.value).toBe('night');
    await screen.findByText('Clip 21');
  });

  it('with the quota spent, opening the search puts focus on the close button, not the page', async () => {
    useYoutubeStatus.setState({ status: { ...signedIn, searchesLeft: 0 } });
    mocks.set('wall2_youtube_status', () => ({ ...signedIn, searchesLeft: 0 }));
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Search YouTube Music' }));
    const field = (await screen.findByRole('searchbox')) as HTMLInputElement;
    expect(field.disabled).toBe(true);
    await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close search' })));
  });

  it('a playlist opened in the resting card keeps the one bar: the service pair and a Back button, no stale field', async () => {
    await open();
    setTab('playlists');
    fireEvent.click(await screen.findByText('Mix 1'));
    const back = await within(top()).findByRole('button', { name: 'Close playlist' });
    expect(within(top()).getAllByRole('radio')).toHaveLength(2);
    expect(within(top()).queryByRole('tab')).toBeNull();
    fireEvent.click(back);
    await screen.findByRole('tablist');
    expect(screen.queryByRole('searchbox')).toBeNull();
  });

  it('a playlist opened with an empty search open closes the field and puts focus on Back, not the page', async () => {
    await open();
    setTab('playlists');
    await screen.findByText('Mix 1');
    fireEvent.click(screen.getByRole('button', { name: 'Search YouTube Music' }));
    await screen.findByRole('searchbox');
    fireEvent.click(screen.getByText('Mix 1'));
    const back = await within(top()).findByRole('button', { name: 'Close playlist' });
    expect(screen.queryByRole('searchbox')).toBeNull();
    await vi.waitFor(() => expect(document.activeElement).toBe(back));
  });

  it('the mood chips are the heading of the mood shelf, one tap each, and a tap switches the mood', async () => {
    await open();
    fireEvent.click(screen.getByRole('tab', { name: 'For you' }));
    const head = (await screen.findByRole('group', { name: 'Moods' })).closest('.yt-shelfhead') as HTMLElement;
    expect(head).not.toBeNull();
    // No chip row above the shelf: the chips live in the heading, beside See all once the shelf has more than a row.
    expect(document.querySelectorAll('[role="group"][aria-label="Moods"]')).toHaveLength(1);
    expect(within(head).getAllByRole('button').map((b) => b.textContent)).toEqual([...MOODS]);
    expect(head.closest('.yt-scroll')).not.toBeNull();
    fireEvent.click(within(head).getByRole('button', { name: 'Relax' }));
    await screen.findByText('Mood song 0');
    expect(useMoods.getState().open).toBe('Relax');
    expect(within(head).getByRole('button', { name: 'Relax' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(within(head).getByRole('button', { name: 'Party' }));
    await screen.findByText('Mood song 0');
    expect(useMoods.getState().open).toBe('Party');
    expect(asked).toEqual(['Relax', 'Party']);
    // The same heading still holds the chips, with See all at its right.
    expect(within(head).getByRole('button', { name: /See all/ })).toBeTruthy();
  });
});

describe('the one header row on Spotify', () => {
  it('has the service icons first and the pressed one is Spotify', async () => {
    useListenSource.getState().setSource('spotify');
    useSpotifyStatus.setState({ status: { setup: true, signedIn: true, reason: null } });
    mocks.set('wall2_spotify_playlists', () => []);
    render(<SpotifyCard />);
    await screen.findByRole('tab', { name: 'Playlists' });
    const radios = within(top()).getAllByRole('radio');
    expect(radios.map((r) => `${r.getAttribute('aria-label')}:${r.getAttribute('aria-checked')}`)).toEqual(['Spotify:true', 'YouTube Music:false']);
    expect(top().textContent).not.toContain('Library');
    expect(within(top()).getByRole('button', { name: 'Search Spotify' })).toBeTruthy();
  });
  const openSpotify = async () => {
    useListenSource.getState().setSource('spotify');
    useSpotifyStatus.setState({ status: { setup: true, signedIn: true, reason: null } });
    mocks.set('wall2_spotify_playlists', () => []);
    render(<SpotifyCard />);
    await screen.findByRole('tab', { name: 'Playlists' });
  };

  it('shows the library tabs, and the search icon opens a field over them that Escape, the close button and emptying all close', async () => {
    await openSpotify();
    expect(within(top()).getAllByRole('tab').map((t) => t.getAttribute('aria-selected')).includes('true')).toBe(true);
    const iconHasFocus = () => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Search Spotify' }));
    const opened = async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Search Spotify' }));
      return (await screen.findByRole('searchbox')) as HTMLInputElement;
    };
    let field = await opened();
    expect(screen.queryByRole('tablist')).toBeNull();
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(screen.getByRole('tablist')).toBeTruthy();
    iconHasFocus();
    field = await opened();
    fireEvent.click(screen.getByRole('button', { name: 'Close search' }));
    expect(screen.getByRole('tablist')).toBeTruthy();
    iconHasFocus();
    field = await opened();
    fireEvent.change(field, { target: { value: 'night' } });
    fireEvent.change(field, { target: { value: '' } });
    expect(screen.getByRole('tablist')).toBeTruthy();
  });

  it('switching service with the search open leaves a clean bar on the other service', async () => {
    await openSpotify();
    fireEvent.click(screen.getByRole('button', { name: 'Search Spotify' }));
    await screen.findByRole('searchbox');
    mocks.set('wall2_youtube_status', () => signedIn);
    fireEvent.click(within(top()).getByRole('radio', { name: 'YouTube Music' }));
    await screen.findByRole('tab', { name: 'For you' });
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(screen.getByRole('button', { name: 'Search YouTube Music' })).toBeTruthy();
  });

  it('the idle player is one thin labelled group', async () => {
    await openSpotify();
    fireEvent.click(top());
    await vi.waitFor(() => expect(document.querySelector('.sp-player')).not.toBeNull());
    const player = document.querySelector('.sp-player') as HTMLElement;
    expect(player.classList.contains('thin')).toBe(true);
    expect(player.getAttribute('role')).toBe('group');
    expect(within(player).getByText('Nothing playing')).toBeTruthy();
  });
});
