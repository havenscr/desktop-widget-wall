import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mocks } from '../../bridge/tauri';
import { LISTVIEW_KEY, resetListView, useListView } from './listViewStore';
import { chipCounts, groupItems, rowName } from './listView';
import { LOOK_ICON_IDS, TAG_COLOR_IDS, TAG_ICON_IDS } from './rowLook';
import { oldShape, parseSaved, SAVED_KEY, RAW_BACKUP_KEY, saveSaved, type SavedItem } from './saved';
import { resetWatch, useWatchStore } from './store';
import { placeBeside } from './AddToPlaylist';
import { dotsWidth, fitDots } from './TagDots';
import { moveTag } from './TagEditor';
import { MAX_SET, parseTagSet, STARTER_TAGS, TAGS_KEY, tagsOf, tagsOutside } from './tagSet';
import { WatchCard } from './WatchCard';

vi.setConfig({ testTimeout: 20_000 });

const A = 'video:Abcdefghij1';
const B = 'video:Abcdefghij2';
const item = (n: number, label: string, tags?: string[]): SavedItem => ({ kind: 'video', id: `Abcdefghij${n}`, label, ...(tags ? { tags } : {}) });
const seed = (items: SavedItem[], set?: string) => {
  localStorage.clear();
  localStorage.setItem(SAVED_KEY, JSON.stringify(items));
  if (set !== undefined) localStorage.setItem(TAGS_KEY, set);
  resetWatch();
  resetListView();
  useWatchStore.getState().setTab('watch');
};
const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const st = () => useWatchStore.getState();
const tagsAt = (i: number) => st().saved[i]!.tags;
const names = () => st().tagSet.map((t) => t.name);

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  mocks.set('get_now_playing', () => null);
  seed([]);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  mocks.clear();
  localStorage.clear();
  resetWatch();
  resetListView();
});

describe('the stored set', () => {
  it('keeps good tags, drops repeats in any case, caps at 16, and maps unknown ids to the plain tag and grey', () => {
    const out = parseTagSet(JSON.stringify({ v: 1, tags: [{ name: ' Lofi ', icon: 'coffee', color: 'ember' }, { name: 'LOFI', icon: 'moon', color: 'mint' }, { name: '', icon: 'moon', color: 'mint' }, 7, { name: 'Odd', icon: 'constructor', color: 'url(x)' }] }))!;
    expect(out).toEqual([{ name: 'Lofi', icon: 'coffee', color: 'ember' }, { name: 'Odd', icon: 'tag', color: 'grey' }]);
    const many = parseTagSet(JSON.stringify({ v: 1, tags: Array.from({ length: 30 }, (_, i) => ({ name: `T${i}`, icon: 'moon', color: 'mint' })) }))!;
    expect(many).toHaveLength(MAX_SET);
  });

  it('is empty when the owner emptied it, and null when the text is broken', () => {
    expect(parseTagSet('{"v":1,"tags":[]}')).toEqual([]);
    for (const bad of ['', '{', 'null', '[]', '{"v":1}', '{"v":1,"tags":"x"}', '{"v":1,"tags":[1,2]}']) expect(parseTagSet(bad), bad).toBeNull();
  });

  it('offers 23 icons, the look\'s 16 among them, and 8 colours', () => {
    expect(TAG_ICON_IDS).toHaveLength(23);
    expect(new Set(TAG_ICON_IDS).size).toBe(23);
    for (const id of LOOK_ICON_IDS) expect(TAG_ICON_IDS).toContain(id);
    expect(TAG_COLOR_IDS).toHaveLength(8);
    for (const t of STARTER_TAGS) expect([TAG_ICON_IDS.includes(t.icon), (TAG_COLOR_IDS as readonly string[]).includes(t.color)], t.name).toEqual([true, true]);
  });
});

describe('the first set', () => {
  it('is the eight starters, then the list\'s own tags in grey, written once', () => {
    seed([item(1, 'One', ['lofi', 'vaporwave']), item(2, 'Two', ['vaporwave', 'ambient'])]);
    expect(names()).toEqual([...STARTER_TAGS.map((t) => t.name), 'vaporwave', 'ambient']);
    expect(st().tagSet[8]).toEqual({ name: 'vaporwave', icon: 'tag', color: 'grey' });
    const text = localStorage.getItem(TAGS_KEY);
    expect(parseTagSet(text)).toEqual(st().tagSet);
    // The items are as they were, and a second start adds nothing.
    expect(tagsAt(0)).toEqual(['lofi', 'vaporwave']);
    localStorage.setItem(SAVED_KEY, JSON.stringify([item(1, 'One', ['newer'])]));
    resetWatch();
    expect(localStorage.getItem(TAGS_KEY)).toBe(text);
    expect(tagsOutside(st().saved, st().tagSet)).toEqual([{ name: 'newer', count: 1 }]);
  });

  it('is not written while the stored list does not read back whole', () => {
    seed([]);
    localStorage.clear();
    localStorage.setItem(SAVED_KEY, '[{"kind":"video","id":');
    resetWatch();
    expect(names()).toEqual(STARTER_TAGS.map((t) => t.name));
    expect(localStorage.getItem(TAGS_KEY)).toBeNull();
  });

  it('a broken key reads as the starters, stays as it is, and never touches a tag on an item', () => {
    const items = [item(1, 'One', ['vaporwave', 'Lofi'])];
    seed(items, '{"v":1,"tags":"broken');
    expect(st().tagSet).toEqual(STARTER_TAGS);
    expect(localStorage.getItem(TAGS_KEY)).toBe('{"v":1,"tags":"broken');
    expect(tagsAt(0)).toEqual(['vaporwave', 'Lofi']);
    expect(localStorage.getItem(SAVED_KEY)).toBe(JSON.stringify(items));
  });

  it('tags past 16 stay on their items, filter and group, and are listed as outside', () => {
    seed(Array.from({ length: 4 }, (_, i) => item(i, `Row ${i}`, [`x${i}a`, `x${i}b`, `x${i}c`])));
    expect(st().tagSet).toHaveLength(16);
    const out = tagsOutside(st().saved, st().tagSet);
    expect(out).toHaveLength(4);
    expect(tagsAt(3)).toEqual(['x3a', 'x3b', 'x3c']);
    const counts = chipCounts(st().saved, st().tagSet).tags.map((t) => t.name);
    expect(counts).toHaveLength(12);
    expect(counts.slice(-4)).toEqual(out.map((t) => t.name));
  });
});

describe('rename and delete', () => {
  beforeEach(() => seed([item(1, 'One', ['Long mix', 'Lofi']), item(2, 'Two', ['long mix']), item(3, 'Three')]));

  it('a rename rewrites every item in one save and keeps the chip', () => {
    useListView.getState().setChip('tag:long mix');
    const writes = vi.spyOn(Storage.prototype, 'setItem');
    expect(st().renameTag('Long mix', 'Long mixes')).toBe(true);
    expect(writes.mock.calls.filter((c) => c[0] === SAVED_KEY)).toHaveLength(1);
    writes.mockRestore();
    expect([tagsAt(0), tagsAt(1), tagsAt(2)]).toEqual([['Long mixes', 'Lofi'], ['Long mixes'], undefined]);
    expect(names()[5]).toBe('Long mixes');
    expect(useListView.getState().chip).toBe('tag:long mixes');
    resetWatch();
    expect(names()[5]).toBe('Long mixes');
    expect(tagsAt(1)).toEqual(['Long mixes']);
  });

  it('a taken or empty name changes nothing; new letter case is allowed', () => {
    const before = JSON.stringify([st().saved, st().tagSet]);
    expect(st().renameTag('Long mix', 'LOFI')).toBe(false);
    expect(st().renameTag('Long mix', '  ')).toBe(false);
    expect(JSON.stringify([st().saved, st().tagSet])).toBe(before);
    expect(st().renameTag('Long mix', 'LONG mix')).toBe(true);
    expect(tagsAt(1)).toEqual(['LONG mix']);
  });

  it('a delete takes the tag off every item and out of the set', () => {
    st().deleteTag('Long mix');
    expect([tagsAt(0), tagsAt(1)]).toEqual([['Lofi'], undefined]);
    expect('tags' in st().saved[1]!).toBe(false);
    expect(names()).not.toContain('Long mix');
  });

  it('an older build reads the same names: the items and the rollback copy keep their shape', () => {
    st().renameTag('Long mix', 'Long mixes');
    saveSaved(st().saved);
    expect(parseSaved(localStorage.getItem(SAVED_KEY))[0]!.tags).toEqual(['Long mixes', 'Lofi']);
    expect((JSON.parse(localStorage.getItem(SAVED_KEY)!) as SavedItem[])[0]!.tags).toEqual(['Long mixes', 'Lofi']);
    expect((JSON.parse(oldShape(st().saved)) as object[])[0]).toEqual({ kind: 'video', id: 'Abcdefghij1', label: 'One' });
  });
});

/** Everything in storage, to see that a refused change left no trace. */
const stored = () => Object.fromEntries(Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!).map((k) => [k, localStorage.getItem(k)]));
/** Storage with no room for `key`: every write of it throws. */
const noRoom = (key: string) => {
  const real = Storage.prototype.setItem;
  return vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
    if (k === key) throw new DOMException('full', 'QuotaExceededError');
    real.call(this, k, v);
  });
};
afterEach(() => vi.restoreAllMocks());

describe('a tag change that storage refuses', () => {
  const ITEMS = [item(1, 'One', ['Long mix', 'Lofi']), item(2, 'Two', ['vaporwave'])];
  const refused = () => {
    const before = { disk: stored(), saved: st().saved, set: st().tagSet, move: st().tagMove };
    expect(st().renameTag('Long mix', 'Long mixes')).toBe(false);
    expect(st().deleteTag('Long mix')).toBe(false);
    expect(stored()).toEqual(before.disk);
    expect([st().saved, st().tagSet, st().tagMove]).toEqual([before.saved, before.set, before.move]);
    expect(useListView.getState().chip).toBe('tag:long mix');
  };
  beforeEach(() => {
    seed(ITEMS);
    useListView.getState().setChip('tag:long mix');
  });

  it('no room for the set: the items are not written either', () => {
    noRoom(TAGS_KEY);
    refused();
  });

  it('no room for the list: the set goes back to what it was', () => {
    noRoom(SAVED_KEY);
    refused();
  });

  it('a stored list that may not be replaced: the set goes back, and no raw copy is left behind', () => {
    const lossy = JSON.stringify([...ITEMS, { kind: 'video', id: 'bad id' }]);
    localStorage.setItem(SAVED_KEY, lossy);
    const room = noRoom(SAVED_KEY);
    refused();
    room.mockRestore();
    // Every raw slot holds another text, so this one may not be replaced at all.
    for (let n = 1; n <= 4; n++) localStorage.setItem(n === 1 ? RAW_BACKUP_KEY : `${RAW_BACKUP_KEY}-${n}`, `[${n}`);
    refused();
    expect(localStorage.getItem(SAVED_KEY)).toBe(lossy);
  });

  it('a tag on no item can still be deleted: only the set is written', () => {
    noRoom(SAVED_KEY);
    expect(st().deleteTag('Chill')).toBe(true);
    expect(names()).not.toContain('Chill');
  });
});

describe('a set from a newer build', () => {
  const NEW = JSON.stringify({ v: 2, tags: [{ name: 'Synthwave', icon: 'sunset', color: 'synth' }, { name: 'Long mix', icon: 'hourglass', color: 'teal' }, ...Array.from({ length: 20 }, (_, i) => ({ name: `T${i}`, icon: 'moon', color: 'mint' }))] });

  it('is read as far as it can be and never written over', () => {
    seed([item(1, 'One', ['Long mix', 'T19'])], NEW);
    expect(st().tagSet).toHaveLength(MAX_SET);
    expect(st().tagSet[1]).toEqual({ name: 'Long mix', icon: 'tag', color: 'grey' });
    st().setTagSet(STARTER_TAGS);
    expect(st().renameTag('Long mix', 'Long mixes')).toBe(false);
    expect(st().deleteTag('T19')).toBe(false);
    expect(localStorage.getItem(TAGS_KEY)).toBe(NEW);
    expect(tagsAt(0)).toEqual(['Long mix', 'T19']);
    expect(names()[1]).toBe('Long mix');
    // Tags still go on and off items.
    st().setTags(A, ['Synthwave']);
    expect(tagsAt(0)).toEqual(['Synthwave']);
  });

  it('keeps one it cannot read at all', () => {
    const odd = JSON.stringify({ v: 3, tags: { a: 1 } });
    seed([item(1, 'One')], odd);
    expect(st().tagSet).toEqual(STARTER_TAGS);
    st().setTagSet([]);
    expect(localStorage.getItem(TAGS_KEY)).toBe(odd);
  });

  it('the sheet says so and its controls are off', async () => {
    await draw([item(1, 'One', ['Long mix', 'zz'])]);
    localStorage.setItem(TAGS_KEY, NEW);
    act(() => st().load());
    await openEditor();
    expect(editor()!.querySelector('.w-tagerr')!.textContent).toContain('newer version');
    const live = [...editor()!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')].map((b) => b.className.split(' ')[0]);
    expect([...new Set(live)].sort()).toEqual(['w-lookdone', 'w-tagpick']);
    expect(field().readOnly).toBe(true);
  });
});

describe('order and words', () => {
  it('an item\'s tags, the chips and the groups come in set order, then the rest', () => {
    const set = STARTER_TAGS;
    const items = [item(1, 'One', ['zz', 'Gaming', 'synthwave']), item(2, 'Two', ['Gaming']), item(3, 'Three')];
    expect(tagsOf(set, items[0]!.tags).map((t) => [t.name, t.color])).toEqual([['Synthwave', 'synth'], ['Gaming', 'mint'], ['zz', 'grey']]);
    expect(chipCounts(items, set).tags.map((t) => [t.name, t.count])).toEqual([['Synthwave', 1], ['Gaming', 2], ['zz', 1]]);
    expect(groupItems(items, 'tag', {}, set).map((g) => [g.name, g.items.length])).toEqual([['Synthwave', 1], ['Gaming', 2], ['zz', 1], ['Untagged', 1]]);
    expect(rowName(items[0]!, 'recent', 0)).toContain('One, tagged zz, Gaming, synthwave');
  });

  it('three dots at most, fewer when the room is short', () => {
    expect(dotsWidth(3, 0)).toBe(74);
    expect(fitDots(2, 500, 20)).toBe(2);
    expect(fitDots(5, 500, 20)).toBe(3);
    expect(fitDots(3, 73, 20)).toBe(2);
    expect(fitDots(3, 10, 20)).toBe(0);
  });

  it('a tag moves to a place and the rest keep their order', () => {
    const order = moveTag(STARTER_TAGS, 'Sleep', 0).map((t) => t.name);
    expect(order).toEqual(['Sleep', 'Synthwave', 'Lofi', 'Focus', 'Gaming', 'Long mix', 'Live', 'Chill']);
    expect(moveTag(STARTER_TAGS, 'Sleep', 8)).toEqual(STARTER_TAGS);
  });
});

const card = () => document.querySelector<HTMLElement>('.w-card')!;
const row = (key: string) => document.querySelector<HTMLElement>(`.w-list li[data-key="${key}"] .w-row`)!;
const ticks = () => [...document.querySelectorAll<HTMLElement>('.w-tick')];
const tick = (name: string) => ticks().find((t) => t.textContent === name)!;
const menuRow = (text: string) => [...document.querySelectorAll<HTMLElement>('.w-rowmenu button')].find((b) => b.textContent === text)!;
const openTicks = async (key: string) => {
  fireEvent.contextMenu(row(key));
  await flush();
  fireEvent.click(menuRow('Tags'));
  await flush();
};
const editor = () => document.querySelector<HTMLElement>('.w-tagedit');
const field = () => editor()!.querySelector<HTMLInputElement>('.w-lookname')!;
const pick = (name: string) => editor()!.querySelector<HTMLElement>(`.w-tagrow[data-tag="${name}"] .w-tagpick`)!;
const openEditor = async (key = A) => {
  await openTicks(key);
  fireEvent.click(menuRow('Edit tags...'));
  await flush();
};
const draw = async (items: SavedItem[], view: object = {}) => {
  seed(items);
  localStorage.setItem(LISTVIEW_KEY, JSON.stringify(view));
  resetListView();
  render(
    <div className="stage">
      <WatchCard />
    </div>,
  );
  await flush();
};
const grow = async () => {
  fireEvent.pointerEnter(card());
  await flush(1000);
};

describe('the tick list', () => {
  it('goes beside the card, level with its row, and ends inside the card and the stage', () => {
    const at = (top: number, size: { w: number; h: number }) => {
      const e = document.createElement('div');
      Object.defineProperty(e, 'offsetWidth', { value: size.w });
      Object.defineProperty(e, 'offsetHeight', { value: size.h });
      e.getBoundingClientRect = () => ({ left: 0, top, width: size.w, height: size.h, right: size.w, bottom: top + size.h, x: 0, y: top, toJSON: () => ({}) });
      return e;
    };
    const card = at(20, { w: 540, h: 630 });
    expect(placeBeside(card, at(120, { w: 500, h: 64 }), 450, 370)).toEqual({ left: -382, top: 100, cramped: false });
    expect(placeBeside(card, at(400, { w: 500, h: 64 }), 450, 370)).toEqual({ left: -382, top: 180, cramped: false });
    expect(placeBeside(at(20, { w: 540, h: 300 }), at(120, { w: 500, h: 40 }), 450, 370).cramped).toBe(true);
    expect(placeBeside(at(400, { w: 540, h: 300 }), at(500, { w: 500, h: 40 }), 450, 370).top).toBe(-138);
  });
  it('shows the eight starters on a row with no tags, ticks stay open, and Escape gives the row its focus back', async () => {
    await draw([item(1, 'One'), item(2, 'Two')]);
    await openTicks(A);
    expect(ticks().map((t) => t.textContent)).toEqual(STARTER_TAGS.map((t) => t.name));
    expect(document.activeElement).toBe(ticks()[0]);
    fireEvent.click(tick('Gaming'));
    fireEvent.click(tick('Synthwave'));
    expect(tagsAt(0)).toEqual(['Gaming', 'Synthwave']);
    expect(tagsAt(1)).toBeUndefined();
    expect(ticks().filter((t) => t.getAttribute('aria-checked') === 'true').map((t) => t.textContent)).toEqual(['Synthwave', 'Gaming']);
    fireEvent.click(tick('Gaming'));
    expect(tagsAt(0)).toEqual(['Synthwave']);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await flush(10);
    expect(ticks()).toHaveLength(0);
    expect(document.activeElement).toBe(row(A).querySelector('.w-play'));
  });

  it('opens with the right arrow and goes back with the left one, to the Tags row', async () => {
    await draw([item(1, 'One')]);
    fireEvent.contextMenu(row(A));
    await flush();
    act(() => menuRow('Tags').focus());
    fireEvent.keyDown(menuRow('Tags'), { key: 'ArrowRight' });
    await flush();
    expect(ticks()).toHaveLength(8);
    fireEvent.keyDown(ticks()[0]!, { key: 'ArrowLeft' });
    await flush();
    expect(document.activeElement).toBe(menuRow('Tags'));
  });

  it('a ninth tag is refused, and a tag outside the set is listed so it can come off', async () => {
    await draw([item(1, 'One', ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8'])]);
    act(() => st().setTagSet(STARTER_TAGS));
    await openTicks(A);
    expect(ticks()).toHaveLength(16);
    expect(tick('Lofi').getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(tick('Lofi'));
    expect(tagsAt(0)).toHaveLength(8);
    fireEvent.click(tick('a3'));
    fireEvent.click(tick('Lofi'));
    expect(tagsAt(0)).toEqual(['a1', 'a2', 'a4', 'a5', 'a6', 'a7', 'a8', 'Lofi']);
  });

  it('a tag outside the set that is unticked keeps its row, the focus and the width until the list closes', async () => {
    await draw([item(1, 'One')]);
    act(() => st().setTags(A, ['zz']));
    await openTicks(A);
    const menu = () => document.querySelector<HTMLElement>('.w-rowmenu')!;
    const width = menu().style.width;
    act(() => tick('zz').focus());
    fireEvent.click(tick('zz'));
    expect(tagsAt(0)).toBeUndefined();
    expect(tick('zz').getAttribute('aria-checked')).toBe('false');
    expect(document.activeElement).toBe(tick('zz'));
    expect(menu().style.width).toBe(width);
    fireEvent.click(tick('zz'));
    expect(tagsAt(0)).toEqual(['zz']);
    fireEvent.click(tick('zz'));
    fireEvent.keyDown(tick('zz'), { key: 'ArrowLeft' });
    await flush();
    fireEvent.click(menuRow('Tags'));
    await flush();
    expect(ticks().map((t) => t.textContent)).not.toContain('zz');
  });

  it('taking the chip\'s own tag off keeps the row and its list until the list closes', async () => {
    await draw([item(1, 'One', ['Lofi']), item(2, 'Two', ['Lofi']), item(3, 'Three')], { chip: 'tag:lofi' });
    await openTicks(A);
    fireEvent.click(tick('Lofi'));
    expect(row(A)).not.toBeNull();
    expect(ticks()).toHaveLength(8);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await flush(10);
    expect(row(A)).toBeNull();
    expect(document.activeElement?.className).toContain('w-chip');
  });
});

describe('the dots', () => {
  const dots = (key: string) => [...row(key).querySelectorAll('.w-dot')].map((d) => d.getAttribute('data-tag'));
  it('one for each tag in set order, at most three then "+N", every name in the row\'s name', async () => {
    await draw([item(1, 'One', ['Gaming', 'Synthwave', 'Chill', 'Focus', 'zz']), item(2, 'Two', ['Chill', 'Lofi']), item(3, 'Three')], { mode: 'small' });
    await grow();
    expect(dots(A)).toEqual(['Synthwave', 'Focus', 'Gaming']);
    expect(row(A).querySelector('.w-dotmore')!.textContent).toBe('+2');
    expect(row(A).querySelector('.w-play')!.getAttribute('aria-label')).toContain('tagged Gaming, Synthwave, Chill, Focus, zz');
    expect(dots(B)).toEqual(['Lofi', 'Chill']);
    expect(row(B).querySelector('.w-dotmore')).toBeNull();
    expect(dots('video:Abcdefghij3')).toEqual([]);
  });

  it('group headers wear the tag, in set order, and a folded one stays folded under its new name', async () => {
    await draw([item(1, 'One', ['Gaming', 'Synthwave']), item(2, 'Two')], { mode: 'small', group: 'tag' });
    await grow();
    const heads = () => [...document.querySelectorAll<HTMLElement>('.w-ghead')];
    expect(heads().map((h) => h.getAttribute('aria-label'))).toEqual(['Synthwave, 1', 'Gaming, 1', 'Untagged, 1']);
    expect(heads().map((h) => h.querySelector('.w-dot')?.getAttribute('data-tag') ?? null)).toEqual(['Synthwave', 'Gaming', null]);
    fireEvent.click(heads()[0]!);
    expect(heads()[0]!.getAttribute('aria-expanded')).toBe('false');
    act(() => void st().renameTag('Synthwave', 'Retrowave'));
    expect(heads()[0]!.getAttribute('aria-label')).toBe('Retrowave, 1');
    expect(heads()[0]!.getAttribute('aria-expanded')).toBe('false');
    expect(heads()[1]!.getAttribute('aria-expanded')).toBe('true');
  });
});

describe('the Edit tags sheet', () => {
  beforeEach(() => draw([item(1, 'One', ['Long mix']), item(2, 'Two')]));

  it('renames on Enter, and the focus stays in the sheet', async () => {
    await openEditor();
    fireEvent.click(pick('Long mix'));
    fireEvent.change(field(), { target: { value: 'Long mixes' } });
    expect(names()).toContain('Long mix');
    act(() => field().focus());
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(document.activeElement).toBe(field());
    expect(names()[5]).toBe('Long mixes');
    expect(tagsAt(0)).toEqual(['Long mixes']);
    expect(field().value).toBe('Long mixes');
    expect(editor()).not.toBeNull();
    // A row that the rename draws anew hands its focus on inside the sheet too.
    fireEvent.change(field(), { target: { value: 'Longest' } });
    act(() => pick('Lofi').focus());
    fireEvent.click(pick('Lofi'));
    expect(names()[5]).toBe('Longest');
    expect(document.activeElement).toBe(pick('Lofi'));
  });

  it('keeps a typed name the same way for Done, a press outside, another tag and New tag; Escape leaves it', async () => {
    const ways: [string, () => void, boolean][] = [
      ['Done', () => fireEvent.click(editor()!.querySelector('.w-lookdone')!), true],
      ['outside', () => fireEvent.pointerDown(document.body), true],
      ['another tag', () => fireEvent.click(pick('Lofi')), true],
      ['New tag', () => fireEvent.click(editor()!.querySelector('.w-tagnew')!), true],
      ['Escape', () => fireEvent.keyDown(field(), { key: 'Escape' }), false],
    ];
    for (const [way, act_, kept] of ways) {
      act(() => st().setTagSet(STARTER_TAGS));
      await openEditor();
      fireEvent.click(pick('Chill'));
      fireEvent.change(field(), { target: { value: 'Calm' } });
      act_();
      await flush(10);
      expect(names().includes('Calm'), way).toBe(kept);
      if (editor()) fireEvent.keyDown(field(), { key: 'Escape' });
      await flush(10);
      expect(editor(), way).toBeNull();
    }
  });

  it('says why a name is refused and never keeps it', async () => {
    await openEditor();
    fireEvent.click(pick('Chill'));
    fireEvent.change(field(), { target: { value: 'lofi' } });
    expect(editor()!.querySelector('.w-tagerr')!.textContent).toBe('That name is taken.');
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(names()).toContain('Chill');
    fireEvent.change(field(), { target: { value: ' ' } });
    expect(editor()!.querySelector('.w-tagerr')!.textContent).toBe('A tag needs a name.');
    fireEvent.click(editor()!.querySelector('.w-lookdone')!);
    expect(names()).toContain('Chill');
  });

  it('an icon, a colour and a new tag apply at once', async () => {
    await openEditor();
    fireEvent.click(pick('Chill'));
    fireEvent.click(editor()!.querySelector('[data-icon="zzz"]')!);
    fireEvent.click(editor()!.querySelector('[data-color="mint"]')!);
    expect(st().tagSet[7]).toEqual({ name: 'Chill', icon: 'zzz', color: 'mint' });
    fireEvent.click(editor()!.querySelector('.w-tagnew')!);
    expect(st().tagSet[8]).toEqual({ name: 'New tag', icon: 'tag', color: 'violet' });
    expect(document.activeElement).toBe(field());
    fireEvent.click(editor()!.querySelector('.w-tagnew')!);
    expect(names()[9]).toBe('New tag 2');
    while (st().tagSet.length < MAX_SET) fireEvent.click(editor()!.querySelector('.w-tagnew')!);
    fireEvent.click(editor()!.querySelector('.w-tagnew')!);
    expect(st().tagSet).toHaveLength(MAX_SET);
  });

  it('the arrow keys on a grip move the tag and the focus goes with it', async () => {
    await openEditor();
    const grip = (n: string) => editor()!.querySelector<HTMLElement>(`.w-tagrow[data-tag="${n}"] .w-taggrip`)!;
    act(() => grip('Sleep').focus());
    fireEvent.keyDown(grip('Sleep'), { key: 'ArrowUp' });
    expect(names().slice(0, 4)).toEqual(['Synthwave', 'Sleep', 'Lofi', 'Focus']);
    expect(document.activeElement).toBe(grip('Sleep'));
    expect(parseTagSet(localStorage.getItem(TAGS_KEY))![1]!.name).toBe('Sleep');
    fireEvent.keyDown(grip('Sleep'), { key: 'ArrowRight' });
    expect(names().slice(0, 4)).toEqual(['Synthwave', 'Lofi', 'Sleep', 'Focus']);
    expect(document.activeElement).toBe(grip('Sleep'));
  });

  it('a drag reorders once, on release; Escape puts it back', async () => {
    await openEditor();
    const r = (n: string) => editor()!.querySelector<HTMLElement>(`.w-tagrow[data-tag="${n}"]`)!;
    const order = () => [...editor()!.querySelectorAll('.w-tagrow')].map((e) => e.getAttribute('data-tag'));
    document.elementFromPoint = () => r('Synthwave');
    fireEvent.pointerDown(r('Focus').querySelector('.w-taggrip')!, { button: 0 });
    fireEvent.pointerMove(document);
    expect(order()[0]).toBe('Focus');
    expect(names()[0]).toBe('Synthwave');
    fireEvent.keyDown(r('Focus').querySelector('.w-taggrip')!, { key: 'Escape' });
    expect(order()[0]).toBe('Synthwave');
    expect(editor()).not.toBeNull();
    fireEvent.pointerDown(r('Focus').querySelector('.w-taggrip')!, { button: 0 });
    fireEvent.pointerMove(document);
    fireEvent.pointerUp(document);
    expect(names().slice(0, 3)).toEqual(['Focus', 'Synthwave', 'Lofi']);
    delete (document as unknown as Record<string, unknown>).elementFromPoint;
  });

  it('asks once more before it deletes a tag that is on an item', async () => {
    await openEditor();
    const del = () => editor()!.querySelector<HTMLElement>('.w-lookreset')!;
    fireEvent.click(pick('Chill'));
    fireEvent.click(del());
    expect(names()).not.toContain('Chill');
    fireEvent.click(pick('Long mix'));
    fireEvent.click(del());
    expect(names()).toContain('Long mix');
    expect(del().textContent).toBe('Delete and untag 1?');
    fireEvent.click(del());
    expect(names()).not.toContain('Long mix');
    expect(tagsAt(0)).toBeUndefined();
    expect(editor()!.contains(document.activeElement)).toBe(true);
  });

  it('lists tags the set does not hold, to add or to take off every item', async () => {
    act(() => {
      st().setTags(B, ['vaporwave', 'ambient']);
    });
    await openEditor();
    const out = () => [...editor()!.querySelectorAll<HTMLElement>('.w-tagoutrow')];
    expect(out().map((r) => r.getAttribute('data-tag'))).toEqual(['ambient', 'vaporwave']);
    fireEvent.click(out()[0]!.querySelector('[aria-label="Add ambient to the set"]')!);
    expect(st().tagSet[8]).toEqual({ name: 'ambient', icon: 'tag', color: 'grey' });
    const off = () => out()[0]!.querySelector<HTMLElement>('.w-lookreset')!;
    fireEvent.click(off());
    expect(tagsAt(1)).toEqual(['vaporwave', 'ambient']);
    expect(off().textContent).toBe('Remove from all 1?');
    // Anything else lets go of it.
    fireEvent.click(pick('Chill'));
    expect(off().textContent).toBe('Remove from all 1');
    fireEvent.click(off());
    expect(tagsAt(1)).toEqual(['vaporwave', 'ambient']);
    fireEvent.click(off());
    expect(tagsAt(1)).toEqual(['ambient']);
    expect(out()).toHaveLength(0);
    expect(document.activeElement).toBe(editor()!.querySelector('.w-tagnew'));
  });

  it('a name in use outside the set is refused, for a rename and for a new tag', async () => {
    act(() => st().setTags(B, ['vaporwave', 'New tag']));
    expect(st().renameTag('Long mix', 'Vaporwave')).toBe(false);
    await openEditor();
    fireEvent.click(pick('Long mix'));
    fireEvent.change(field(), { target: { value: 'VAPORWAVE' } });
    expect(editor()!.querySelector('.w-tagerr')!.textContent).toBe('That name is in use outside the set. Add it under "Not in the set".');
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect([names()[5], tagsAt(0), tagsAt(1)]).toEqual(['Long mix', ['Long mix'], ['vaporwave', 'New tag']]);
    fireEvent.click(editor()!.querySelector('.w-tagnew')!);
    expect(names()[8]).toBe('New tag 2');
    fireEvent.change(field(), { target: { value: 'vaporwave' } });
    fireEvent.click(editor()!.querySelector('.w-lookdone')!);
    expect(names()[8]).toBe('New tag 2');
  });

  it('says when a change could not be stored: the sheet stays once, with the typed name, then closes', async () => {
    await openEditor();
    fireEvent.click(pick('Long mix'));
    const says = () => editor()!.querySelector('.w-tagerr')!.textContent;
    const room = noRoom(SAVED_KEY);
    const del = () => editor()!.querySelector<HTMLElement>('.w-tagpane.one .w-lookreset')!;
    fireEvent.click(del());
    fireEvent.click(del());
    expect(says()).toContain('not saved');
    expect([names()[5], tagsAt(0)]).toEqual(['Long mix', ['Long mix']]);
    fireEvent.change(field(), { target: { value: 'Long mixes' } });
    expect(says()).toBe('');
    fireEvent.click(editor()!.querySelector('.w-lookdone')!);
    expect(says()).toContain('not saved');
    expect(field().value).toBe('Long mixes');
    fireEvent.click(editor()!.querySelector('.w-lookdone')!);
    await flush(10);
    expect(editor()).toBeNull();
    room.mockRestore();
    expect([names()[5], tagsAt(0)]).toEqual(['Long mix', ['Long mix']]);
  });

  it('a rename, an icon or a typed letter lets go of an armed Delete', async () => {
    await openEditor();
    fireEvent.click(pick('Long mix'));
    const del = () => editor()!.querySelector<HTMLElement>('.w-tagpane.one .w-lookreset')!;
    const others: [string, () => void][] = [
      ['rename', () => fireEvent.keyDown(field(), { key: 'Enter' })],
      ['icon', () => fireEvent.click(editor()!.querySelector('[data-icon="zzz"]')!)],
      ['typing', () => fireEvent.change(field(), { target: { value: 'Long mixe' } })],
    ];
    for (const [what, other] of others) {
      if (what === 'rename') fireEvent.change(field(), { target: { value: 'Long mixes' } });
      fireEvent.click(del());
      expect(del().textContent, what).toBe('Delete and untag 1?');
      other();
      expect(del().textContent, what).toBe('Delete');
    }
    expect(names()[5]).toBe('Long mixes');
  });

  it('gives its row the focus back, or the sort button, but never takes it from what was pressed', async () => {
    await openEditor();
    fireEvent.click(editor()!.querySelector('.w-lookdone')!);
    await flush(10);
    expect(document.activeElement).toBe(row(A).querySelector('.w-play'));
    fireEvent.click(document.querySelector('.w-sortchip')!);
    fireEvent.click(document.querySelector('.w-sortedit')!);
    await flush();
    fireEvent.keyDown(editor()!, { key: 'Escape' });
    await flush(10);
    expect(document.activeElement).toBe(document.querySelector('.w-sortchip'));
    await openEditor();
    const other = row(B).querySelector<HTMLElement>('.w-play')!;
    fireEvent.pointerDown(other);
    act(() => other.focus());
    await flush(10);
    expect(editor()).toBeNull();
    expect(document.activeElement).toBe(other);
  });

  describe('in the library', () => {
    const lib = () => document.querySelector<HTMLElement>('.lib')!;
    const closeLib = () => lib().querySelector<HTMLElement>('[aria-label="Close the library"]')!;
    const openLib = async () => {
      fireEvent.click(document.querySelector('.w-openlib')!);
      await flush();
      fireEvent.click(lib().querySelector('.w-sortchip')!);
      fireEvent.click(lib().querySelector('.w-sortedit')!);
      await flush();
      fireEvent.click(pick('Long mix'));
    };
    beforeEach(openLib);

    it('closing the library from the keyboard keeps a typed name; Escape leaves it', async () => {
      fireEvent.change(field(), { target: { value: 'Long mixes' } });
      // A key press on the button is a click with no pointer press before it.
      fireEvent.click(closeLib());
      await flush(10);
      expect(document.querySelector('.lib')).toBeNull();
      expect([names()[5], tagsAt(0)]).toEqual(['Long mixes', ['Long mixes']]);
      await openLibAgain();
      fireEvent.change(field(), { target: { value: 'Dropped' } });
      fireEvent.keyDown(field(), { key: 'Escape' });
      fireEvent.click(closeLib());
      await flush(10);
      expect(names()[5]).toBe('Long mixes');
    });
    const openLibAgain = async () => {
      fireEvent.click(document.querySelector('.w-openlib')!);
      await flush();
      fireEvent.click(lib().querySelector('.w-sortchip')!);
      fireEvent.click(lib().querySelector('.w-sortedit')!);
      await flush();
      fireEvent.click(pick('Long mixes'));
    };

    it('writes nothing on the way out when the store has moved on', async () => {
      fireEvent.change(field(), { target: { value: 'Long mixes' } });
      const other = STARTER_TAGS.map((t) => ({ ...t }));
      const text = localStorage.getItem(TAGS_KEY);
      act(() => {
        fireEvent.click(closeLib());
        useWatchStore.setState({ tagSet: other });
      });
      cleanup();
      expect(st().tagSet).toBe(other);
      expect(localStorage.getItem(TAGS_KEY)).toBe(text);
    });

    it('Tab goes round inside the sheet, also when the focus was lost, and the library wraps again after it closes', async () => {
      const stops = () => [...editor()!.querySelectorAll<HTMLElement>('button, input')];
      const first = stops()[0]!;
      const last = stops().at(-1)!;
      expect(last.className).toContain('w-lookdone');
      const tab = (shiftKey = false) => fireEvent.keyDown(document.activeElement!, { key: 'Tab', shiftKey });
      act(() => last.focus());
      tab();
      expect(document.activeElement).toBe(first);
      tab(true);
      expect(document.activeElement).toBe(last);
      act(() => field().focus());
      // In the middle the browser moves the focus itself.
      expect(tab()).toBe(true);
      expect(document.activeElement).toBe(field());
      act(() => field().blur());
      tab();
      expect(document.activeElement).toBe(first);
      fireEvent.keyDown(first, { key: 'Escape' });
      await flush(10);
      expect(editor()).toBeNull();
      const before = document.activeElement;
      expect(lib().contains(before)).toBe(true);
      const mine = [...lib().querySelectorAll<HTMLElement>('button, input, [tabindex]')].filter((e) => e.tabIndex >= 0 && !e.hasAttribute('disabled'));
      act(() => mine.at(-1)!.focus());
      tab();
      expect(document.activeElement).toBe(mine[0]);
    });
  });
});
