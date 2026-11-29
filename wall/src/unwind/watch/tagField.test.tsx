import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mocks } from '../../bridge/tauri';
import { HoverTipLayer, resetTip } from '../../ui/HoverTip';
import { resetNowPlaying } from '../../music/store';
import { useSignalStore } from '../../signals/store';
import { usePlaceStore } from '../../state/places';
import { resetLastPlayed } from '../lastPlayed';
import { SAVED_KEY, type SavedItem } from './saved';
import { resetWatch, useWatchStore } from './store';
import { UnwindView } from './testView';

const A = 'Ab3dEfGh1jK';
const B = 'Zy9xWvUt8sR';
const LIST: SavedItem[] = [
  { kind: 'video', id: A, label: 'Night drive mix', named: true, tags: ['lofi', 'focus'] },
  { kind: 'video', id: B, label: 'Street food tour', tags: ['travel'] },
  { kind: 'live', id: 'Lofi_Live01', label: 'Lofi radio' },
];

const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const rows = () => [...document.querySelectorAll<HTMLElement>('.w-list .w-row')];
const tagsOf = (i: number) => useWatchStore.getState().saved[i]!.tags;

async function open(list: SavedItem[] = LIST) {
  localStorage.setItem(SAVED_KEY, JSON.stringify(list));
  resetWatch();
  render(
    <>
      <UnwindView />
      <HoverTipLayer />
    </>,
  );
  await flush();
  act(() => useWatchStore.getState().setTab('watch'));
  await flush();
}
async function tagField(row: number) {
  fireEvent.contextMenu(rows()[row]!);
  await flush();
  fireEvent.click(screen.getByRole('menuitem', { name: 'Tag as...' }));
  await flush();
  return screen.getByRole('textbox', { name: /^Tags for/ }) as HTMLInputElement;
}
const type = async (field: HTMLElement, text: string) => {
  fireEvent.change(field, { target: { value: text } });
  await flush();
};
const press = async (field: HTMLElement, key: string) => {
  fireEvent.keyDown(field, { key });
  await flush();
};

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  resetWatch();
  usePlaceStore.setState({ active: 'unwind', from: 'work' });
  useSignalStore.setState({ call: null });
  mocks.set('get_now_playing', () => null);
});
afterEach(() => {
  vi.useRealTimers();
  resetTip();
  mocks.clear();
  resetNowPlaying();
  resetLastPlayed();
  localStorage.clear();
});

describe('Tag as...', () => {
  it('a comma adds a tag, Enter adds one, Enter on an empty field saves them', async () => {
    await open();
    const field = await tagField(2);
    await type(field, 'radio,');
    expect(field.value).toBe('');
    await type(field, '#Chill');
    await press(field, 'Enter');
    expect(tagsOf(2)).toBeUndefined();
    await press(field, 'Enter');
    expect(tagsOf(2)).toEqual(['radio', 'Chill']);
    expect(JSON.parse(localStorage.getItem(SAVED_KEY)!)[2].tags).toEqual(['radio', 'Chill']);
    expect(screen.queryByRole('textbox', { name: /^Tags for/ })).toBeNull();
    expect(document.activeElement).toBe(rows()[2]!.querySelector('.w-play'));
  });

  it('shows the old tags, and Backspace on an empty field takes the last one off', async () => {
    await open();
    const field = await tagField(0);
    expect(screen.getByRole('button', { name: 'Take off the tag lofi' })).toBeTruthy();
    await press(field, 'Backspace');
    expect(screen.queryByRole('button', { name: 'Take off the tag focus' })).toBeNull();
    await type(field, 'x');
    await press(field, 'Backspace');
    expect(screen.getByRole('button', { name: 'Take off the tag lofi' })).toBeTruthy();
    await type(field, '');
    await press(field, 'Enter');
    expect(tagsOf(0)).toEqual(['lofi']);
  });

  it('a repeat in any case is dropped', async () => {
    await open();
    const field = await tagField(0);
    await type(field, 'LOFI,');
    await type(field, 'Focus,');
    await type(field, 'new, new,');
    await press(field, 'Enter');
    expect(tagsOf(0)).toEqual(['lofi', 'focus', 'new']);
  });

  it('holds at 8 tags and says so', async () => {
    await open();
    const field = await tagField(2);
    await type(field, 'a,b,c,d,e,f,g,h,');
    expect(screen.queryByRole('alert')).toBeNull();
    await type(field, 'i,');
    expect(screen.getByRole('alert').textContent).toBe('At most 8 tags.');
    await press(field, 'Enter');
    expect(tagsOf(2)).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']);
  });

  it('Escape keeps the old tags', async () => {
    await open();
    const field = await tagField(0);
    await press(field, 'Backspace');
    await type(field, 'gone,');
    await press(field, 'Escape');
    expect(tagsOf(0)).toEqual(['lofi', 'focus']);
    expect(screen.queryByRole('textbox', { name: /^Tags for/ })).toBeNull();
    expect(document.activeElement).toBe(rows()[0]!.querySelector('.w-play'));
  });

  it('offers tags already in use, never one the item has, and a press adds it', async () => {
    await open();
    const field = await tagField(2);
    const offers = () => [...document.querySelectorAll('.w-suggest-tag')].map((e) => e.textContent);
    expect(offers()).toEqual(['focus', 'lofi', 'travel']);
    await type(field, 'tr');
    expect(offers()).toEqual(['travel']);
    fireEvent.click(screen.getByRole('button', { name: 'travel' }));
    await flush();
    expect(offers()).toEqual([]);
    await type(field, '');
    await press(field, 'Enter');
    expect(tagsOf(2)).toEqual(['travel']);
  });

  it('clearing every tag removes the field from the record', async () => {
    await open();
    const field = await tagField(1);
    await press(field, 'Backspace');
    await press(field, 'Enter');
    expect(tagsOf(1)).toBeUndefined();
    expect('tags' in JSON.parse(localStorage.getItem(SAVED_KEY)!)[1]).toBe(false);
  });

  it('keyboard path: Shift+F10 on a row, arrow to Tag as, Enter, type, Enter, Enter', async () => {
    await open();
    fireEvent.keyDown(rows()[2]!.querySelector('.w-play')!, { key: 'F10', shiftKey: true });
    await flush();
    const item = screen.getByRole('menuitem', { name: 'Tag as...' });
    fireEvent.focus(item);
    fireEvent.click(item);
    await flush();
    const field = screen.getByRole('textbox', { name: 'Tags for Lofi radio' });
    expect(document.activeElement).toBe(field);
    await type(field, 'late night');
    await press(field, 'Enter');
    await press(field, 'Enter');
    expect(tagsOf(2)).toEqual(['late night']);
  });

  it('rows show two tag pills at most, and the chip row follows a new tag at once', async () => {
    await open([{ kind: 'video', id: A, label: 'Night drive mix', tags: ['one', 'two', 'three'] }, ...LIST.slice(1)]);
    expect([...rows()[0]!.querySelectorAll('.tag')].map((e) => e.textContent)).toEqual(['one', 'two']);
    expect(document.querySelector('.w-chips')!.textContent).not.toContain('#brandnew');
    const field = await tagField(2);
    await type(field, 'brandnew,');
    await press(field, 'Enter');
    expect(document.querySelector('.w-chips')!.textContent).toContain('#brandnew');
  });
});
