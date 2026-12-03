import { act, fireEvent, render, screen } from '@testing-library/react';
// @ts-ignore node's own file calls; this test reads the stylesheet as text.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mocks } from '../../bridge/tauri';
import { HoverTipLayer, resetTip } from '../../ui/HoverTip';
import { resetNowPlaying } from '../../music/store';
import { useSignalStore } from '../../signals/store';
import { usePlaceStore } from '../../state/places';
import { resetLastPlayed } from '../lastPlayed';
import { SAVED_KEY, type SavedItem } from './saved';
import { resetOwnLists } from './ownLists';
import { resetListView } from './listViewStore';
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
  resetOwnLists();
  resetListView();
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
    // The refused tag stays in the field with the error; the tick saves the eight.
    expect(field.value).toBe('i');
    await press(field, 'Enter');
    expect(field.value).toBe('i');
    expect(screen.getByRole('alert').textContent).toBe('At most 8 tags.');
    fireEvent.click(screen.getByRole('button', { name: 'Save the tags' }));
    await flush();
    expect(tagsOf(2)).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']);
  });

  it('a long pasted comma list is not cut by the field, and each tag is capped on its own', async () => {
    await open();
    const field = await tagField(2);
    expect(field.hasAttribute('maxlength')).toBe(false);
    const long = 'x'.repeat(40);
    await type(field, `one, two, ${long}, three, four, five,`);
    await press(field, 'Enter');
    expect(tagsOf(2)).toEqual(['one', 'two', 'x'.repeat(24), 'three', 'four', 'five']);
  });

  it('saving a tag change that takes the row out of the active chip moves focus to the chip still on, grown or not', async () => {
    await open([...LIST.slice(0, 2), { kind: 'live', id: 'Lofi_Live01', label: 'Lofi radio', tags: ['lofi'] }]);
    const chip = [...document.querySelectorAll<HTMLButtonElement>('.w-chip')].find((b) => b.querySelector('.w-chip-name')?.textContent === '#lofi')!;
    fireEvent.click(chip);
    await flush();
    expect(rows().map((r) => r.querySelector('.w-label')?.textContent)).toEqual(['Night drive mix', 'Lofi radio']);
    await tagField(0);
    fireEvent.click(screen.getByRole('button', { name: 'Take off the tag lofi' }));
    await flush();
    fireEvent.click(screen.getByRole('button', { name: 'Save the tags' }));
    await flush();
    expect(tagsOf(0)).toEqual(['focus']);
    // The row left #lofi; focus goes to the chip that is still on, not to nothing.
    expect(rows().map((r) => r.querySelector('.w-label')?.textContent)).toEqual(['Lofi radio']);
    // The field's focus grew the card; the chips stay (the head is the same grown) and the focus goes to the chip that is still on.
    expect(document.querySelector('.w-chips')).not.toBeNull();
    expect(document.activeElement).toBe(document.querySelector('.w-chip.on'));
  });

  it('a playlist made on the wall can be tagged from its row menu, which holds Tag as alone', async () => {
    await open([{ kind: 'own', id: 'fridaywind01', label: 'Friday wind down' }, ...LIST]);
    const ownRow = document.querySelector<HTMLElement>('.own-row')!;
    fireEvent.contextMenu(ownRow);
    await flush();
    expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Tag as...']);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Tag as...' }));
    await flush();
    const field = screen.getByRole('textbox', { name: 'Tags for Friday wind down' }) as HTMLInputElement;
    await type(field, 'evening,');
    await press(field, 'Enter');
    await press(field, 'Enter');
    expect(tagsOf(0)).toEqual(['evening']);
    expect([...document.querySelector('.own-row')!.querySelectorAll('.tag:not(.cnt)')].map((e) => e.textContent)).toEqual(['evening']);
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

  it('keyboard path: Shift+F10 on a row, ArrowDown to Tag as, Enter, type, Enter, Enter', async () => {
    await open();
    const play = rows()[2]!.querySelector<HTMLElement>('.w-play')!;
    play.focus();
    fireEvent.keyDown(play, { key: 'F10', shiftKey: true });
    await flush();
    const items = screen.getAllByRole('menuitem');
    expect(document.activeElement).toBe(items[0]);
    // Real keys, as the keyboard sends them: a button that has focus is pressed by Enter (jsdom does not turn the key into a click itself).
    const enter = async () => {
      const el = document.activeElement as HTMLElement;
      if (fireEvent.keyDown(el, { key: 'Enter' })) el.click();
      await flush();
    };
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Tag as...' }));
    await enter();
    const field = screen.getByRole('textbox', { name: 'Tags for Lofi radio' });
    expect(document.activeElement).toBe(field);
    await type(field, 'late night');
    await press(field, 'Enter');
    await press(field, 'Enter');
    expect(tagsOf(2)).toEqual(['late night']);
  });

  it('rows show two tag pills at most, and the chip row follows a new tag at once', async () => {
    await open([{ kind: 'video', id: A, label: 'Night drive mix', tags: ['one', 'two', 'three'] }, ...LIST.slice(1)]);
    expect([...rows()[0]!.querySelectorAll('.tag:not(.cnt)')].map((e) => e.textContent)).toEqual(['one', 'two']);
    // Every tag reaches screen readers, not only the pills that fit; the pills are hidden from them.
    expect(rows()[0]!.querySelector('.w-vh')!.textContent).toBe(['Tags:', 'one,', 'two,', 'three'].join(' '));
    expect(rows()[0]!.querySelector('.w-tags')!.getAttribute('aria-hidden')).toBe('true');
    expect(document.querySelector('.w-chips')!.textContent).not.toContain('#brandnew');
    const field = await tagField(2);
    await type(field, 'brandnew,');
    await press(field, 'Enter');
    // The chip row is the same grown; the new tag is a chip and, grouped by Tag in the sort menu, a group at once.
    expect(tagsOf(2)).toContain('brandnew');
    expect(document.querySelector('.w-chips')!.textContent).toContain('#brandnew');
    fireEvent.click(document.querySelector<HTMLButtonElement>('.w-sortchip')!);
    fireEvent.click([...document.querySelectorAll<HTMLButtonElement>('[aria-label="Group by"] [role="option"]')].find((b) => b.textContent === 'Tag')!);
    expect([...document.querySelectorAll('.w-ghead')].map((h) => h.getAttribute('aria-label'))).toContain('#brandnew, 1');
  });

  describe('a tag the box cuts at its left edge', () => {
    const BOX = { left: 0, right: 100 };
    /** No layout in jsdom: the box is 100 wide, "lofi" starts 20 left of it, "focus" lies whole inside. */
    const lay = (box: HTMLElement) => {
      Object.defineProperty(box, 'clientWidth', { configurable: true, value: 100 });
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
        const at = this.classList.contains('w-tagbox') ? BOX : this.textContent === 'lofi' ? { left: -20, right: 30 } : this.textContent === 'focus' ? { left: 60, right: 98 } : { left: 0, right: 0 };
        return { ...at, top: 0, bottom: 36, width: at.right - at.left, height: 36, x: at.left, y: 0, toJSON: () => ({}) } as DOMRect;
      });
    };
    afterEach(() => vi.restoreAllMocks());

    it('stays in the reading and tab order, is counted by a +N mark, and a focus on it scrolls it into view and shows it', async () => {
      await open();
      const field = await tagField(0);
      const box = document.querySelector<HTMLElement>('.w-tagbox')!;
      lay(box);
      fireEvent.scroll(box);
      await flush();
      const lofi = box.querySelector<HTMLElement>('.w-tagon')!;
      expect(lofi.textContent).toBe('lofi');
      expect(lofi.classList.contains('cut')).toBe(true);
      expect(document.querySelector('.w-tagmore')!.textContent).toBe('+1');
      const x = screen.getByRole('button', { name: 'Take off the tag lofi' });
      expect(x.getAttribute('tabindex')).toBeNull();
      box.scrollLeft = 40;
      fireEvent.focus(x);
      await flush();
      expect(lofi.classList.contains('cut')).toBe(false);
      expect(box.scrollLeft).toBeLessThan(40);
      // Removing it from the keyboard still works.
      fireEvent.click(x);
      await flush();
      expect(tagsOf(0)).toEqual(['lofi', 'focus']);
      await press(field, 'Enter');
      expect(tagsOf(0)).toEqual(['focus']);
    });

    it('a click on the +N mark scrolls the box to its start, and the mark stays out of the reading and tab order', async () => {
      await open();
      await tagField(0);
      const box = document.querySelector<HTMLElement>('.w-tagbox')!;
      lay(box);
      fireEvent.scroll(box);
      await flush();
      const more = document.querySelector<HTMLElement>('.w-tagmore')!;
      expect(more.getAttribute('aria-hidden')).toBe('true');
      expect(more.getAttribute('tabindex')).toBeNull();
      box.scrollLeft = 40;
      fireEvent.click(more);
      await flush();
      expect(box.scrollLeft).toBe(0);
    });

    it('a vertical wheel over the box scrolls it sideways and keeps the list still, and hands the wheel on at either end', async () => {
      await open();
      await tagField(0);
      const box = document.querySelector<HTMLElement>('.w-tagbox')!;
      Object.defineProperty(box, 'clientWidth', { configurable: true, value: 100 });
      Object.defineProperty(box, 'scrollWidth', { configurable: true, value: 300 });
      box.scrollLeft = 0;
      const down = new WheelEvent('wheel', { deltaY: 60, bubbles: true, cancelable: true });
      box.dispatchEvent(down);
      expect(box.scrollLeft).toBe(60);
      expect(down.defaultPrevented).toBe(true);
      box.scrollLeft = 0;
      box.dispatchEvent(new WheelEvent('wheel', { deltaY: 3, deltaMode: 1, bubbles: true, cancelable: true }));
      expect(box.scrollLeft).toBe(48);
      box.scrollLeft = 0;
      const up = new WheelEvent('wheel', { deltaY: -60, bubbles: true, cancelable: true });
      box.dispatchEvent(up);
      expect(up.defaultPrevented).toBe(false);
      box.scrollLeft = 199.5;
      const pastEnd = new WheelEvent('wheel', { deltaY: 60, bubbles: true, cancelable: true });
      box.dispatchEvent(pastEnd);
      expect(pastEnd.defaultPrevented).toBe(false);
    });

    it('the cut look drops nothing from the tree: opacity and no pointer, never visibility or display', () => {
      const css = readFileSync('src/styles/ownlists.css', 'utf8');
      const rule = css.match(/\.w-tagbox \.w-tagon\.cut \{([^}]*)\}/)![1]!;
      expect(rule).toContain('opacity: 0');
      expect(rule).not.toMatch(/visibility|display/);
    });

    it('finds the cut pills again when the box changes width (ResizeObserver)', async () => {
      let fire: () => void = () => {};
      const seen: Element[] = [];
      vi.stubGlobal(
        'ResizeObserver',
        class {
          cb: () => void;
          constructor(cb: () => void) {
            this.cb = cb;
          }
          observe(e: Element) {
            seen.push(e);
            if (e.classList.contains('w-tagbox')) fire = this.cb;
          }
          disconnect() {}
        },
      );
      try {
        await open();
        await tagField(0);
        const box = document.querySelector<HTMLElement>('.w-tagbox')!;
        expect(seen).toContain(box);
        lay(box);
        expect(box.querySelector('.w-tagon')!.classList.contains('cut')).toBe(false);
        act(() => fire());
        await flush();
        expect(box.querySelector('.w-tagon')!.classList.contains('cut')).toBe(true);
        expect(document.querySelector('.w-tagmore')!.textContent).toBe('+1');
      } finally {
        vi.unstubAllGlobals();
      }
    });
  });
});
