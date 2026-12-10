import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mocks } from '../bridge/tauri';
import { T3, V2_BUILDING, V2_CLIENT, V2_INTERNAL, V2_PARTNER, V2_SERIES, V2_THREAD } from '../bridge/devMocks/meetBriefV2';
import { BriefBuilding, BriefV2 } from './BriefV2';
import { ThreadReader, msgWhen, previewOf, whoLine } from './ThreadReader';
import { SHARPEN_STORAGE, sharpenKey, useSharpenStore } from './sharpen';
import type { Meeting } from './model';
import type { BriefItem } from '../bridge/meetBrief';

const mtg = (title = 'Kiln dashboard review'): Meeting => ({ key: 'k', accountId: 'a', title, start: '2026-12-09T18:30:00Z', end: '2026-12-09T19:00:00Z', canJoin: false, details: null });
const people = [{ name: 'Jordan Ashby', reply: 'yes' as const }];

beforeEach(() => {
  cleanup();
  localStorage.clear();
  useSharpenStore.setState({ all: {} });
  mocks.clear();
});

describe('the v2 card', () => {
  it('a client call: header from the brief, why line with its source, Settle today, Where it stands, Threads', () => {
    const { container } = render(<BriefV2 out={V2_CLIENT} meeting={mtg()} people={people} onOpen={() => {}} />);
    expect(container.querySelector('.meet-isl-hd')?.textContent).toContain('Jordan Ashby · Finance Director, Lakeshore Ceramics · Kiln dashboard');
    expect(container.textContent).not.toContain('Contact');
    expect(container.querySelector('.mb-why-s')?.textContent).toBe('their booking note');
    expect(screen.getByRole('heading', { name: /Settle today/ })).toBeTruthy();
    expect(screen.getByRole('heading', { name: /Where it stands/ })).toBeTruthy();
    expect(screen.getByText('Kiln schedule dashboard')).toBeTruthy();
    expect(screen.getByText('12 messages')).toBeTruthy();
  });

  it('a thread row asks the island to open the reader', () => {
    const onOpen = vi.fn();
    render(<BriefV2 out={V2_CLIENT} meeting={mtg()} people={people} onOpen={onOpen} />);
    fireEvent.click(screen.getByText('Kiln schedule dashboard'));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ title: 'Kiln schedule dashboard' }));
  });

  it('a partner call: what you owe sits in the amber box', () => {
    const { container } = render(<BriefV2 out={V2_PARTNER} meeting={mtg()} people={people} onOpen={() => {}} />);
    expect(container.querySelector('.mb-owed')?.textContent).toBe('Owed by you: The draft agenda: promised in the last thread');
  });

  it('a series: the title leads, Since last session and Still open, and the Since toggle', () => {
    const { container } = render(<BriefV2 out={V2_SERIES} meeting={mtg('Harbor weekly session')} people={people} onOpen={() => {}} />);
    expect(container.querySelector('.meet-isl-hd')?.textContent).toContain('Harbor weekly session · recurring');
    expect(screen.getByRole('heading', { name: /Since last session/ })).toBeTruthy();
    expect(screen.getByRole('heading', { name: /Still open/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Since last session' }));
    expect(screen.queryByRole('heading', { name: /Since last session/ })).toBeNull();
  });

  it('an internal series with no digest shows its threads and no quiet line', () => {
    render(<BriefV2 out={V2_INTERNAL} meeting={mtg('Team weekly')} people={[]} onOpen={() => {}} />);
    expect(screen.getByText('Newsletter for January')).toBeTruthy();
    expect(screen.queryByText('No digest for this meeting yet.')).toBeNull();
  });
});

describe('the sharpen row', () => {
  it('call type: the pop-over picks one, the button names it and the columns reorder', () => {
    const { container } = render(<BriefV2 out={V2_CLIENT} meeting={mtg()} people={people} onOpen={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'What is this call?' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Call type' })).getByRole('button', { name: 'Status check' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: 'Call: Status check' })).toBeTruthy();
    expect(container.querySelector('.mb-col .meet-sec-hd')?.textContent).toMatch(/Where it stands/);
  });

  it('pin and hide a thread; the pinned one leads and the hidden one leaves the list', () => {
    const { container } = render(<BriefV2 out={V2_SERIES} meeting={mtg('Harbor weekly session')} people={people} onOpen={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Pin a thread' }));
    const pop = screen.getByRole('dialog', { name: 'Pin a thread' });
    fireEvent.click(within(pop).getByRole('button', { name: 'Pilot checklist' }));
    fireEvent.click(within(pop).getByRole('button', { name: 'Hide Fuel card numbers' }));
    expect(screen.getByRole('button', { name: 'Pinned: Pilot checklist' })).toBeTruthy();
    const titles = [...container.querySelectorAll('.mb-th-t')].map((e) => e.textContent);
    expect(titles[0]).toBe('Pilot checklist');
    expect(titles).not.toContain('Fuel card numbers');
  });

  it('a private note is saved to localStorage, and Escape closes a pop-over', () => {
    render(<BriefV2 out={V2_CLIENT} meeting={mtg()} people={people} onOpen={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add a note' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Your note' }), { target: { value: 'Goal: a date for the draft' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByText(/Goal: a date for the draft/)).toBeTruthy();
    expect(localStorage.getItem(SHARPEN_STORAGE)).toContain('Goal: a date for the draft');
    fireEvent.click(screen.getByRole('button', { name: 'Edit note' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('hiding every thread stays undoable', () => {
  it('the Threads header keeps its hidden count and Pin stays, so a thread can be shown again', () => {
    const [a, b] = V2_CLIENT.items;
    useSharpenStore.getState().set(sharpenKey(mtg(), false), { hidden: [a.thread!, b.thread!] });
    const { container } = render(<BriefV2 out={V2_CLIENT} meeting={mtg()} people={people} onOpen={() => {}} />);
    expect(screen.getByRole('heading', { name: /Threads/ }).textContent).toContain('2 hidden');
    expect(container.querySelectorAll('.mb-th')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Pin a thread' }));
    fireEvent.click(screen.getByRole('button', { name: `Show ${a.title}` }));
    expect(container.querySelectorAll('.mb-th')).toHaveLength(1);
  });

  it('Pin shows only when some row has a thread id', () => {
    const out = { ...V2_CLIENT, items: V2_CLIENT.items.map((i) => ({ ...i, thread: undefined })) };
    render(<BriefV2 out={out} meeting={mtg()} people={people} onOpen={() => {}} />);
    expect(screen.queryByRole('button', { name: 'Pin a thread' })).toBeNull();
  });
});

describe('long lists and files', () => {
  const many = (n: number): BriefItem[] =>
    Array.from({ length: n }, (_, k) => ({ ...V2_CLIENT.items[0], id: `i${k}`, thread: `thread-${k}`, title: `Invented thread ${k + 1}`, openKey: `ok${k}` }));

  it('"+ N more threads" opens the whole list, scrolling, and closes again', () => {
    const { container } = render(<BriefV2 out={{ ...V2_CLIENT, items: many(9) }} meeting={mtg()} people={people} onOpen={() => {}} />);
    const shown = container.querySelectorAll('.mb-th').length;
    expect(shown).toBeLessThan(9);
    fireEvent.click(screen.getByRole('button', { name: `+ ${9 - shown} more threads` }));
    expect(container.querySelectorAll('.mb-th-all .mb-th')).toHaveLength(9);
    fireEvent.click(screen.getByRole('button', { name: 'Show fewer' }));
    expect(container.querySelectorAll('.mb-th')).toHaveLength(shown);
  });

  it('the pin pop-over lists every thread, past six', () => {
    const { container } = render(<BriefV2 out={{ ...V2_CLIENT, items: many(9) }} meeting={mtg()} people={people} onOpen={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Pin a thread' }));
    expect(container.querySelectorAll('.mb-pin-row')).toHaveLength(9);
  });

  it('a file from a brief item opens in its own app; a digest-only file name stays static', async () => {
    let opened = '';
    mocks.set('wall2_meet_brief_open', (x) => void (opened = String(x?.openKey)));
    const file: BriefItem = { ...V2_CLIENT.items[0], id: 'f1', source: 'file', thread: undefined, title: 'Invented plan.xlsx', openKey: 'okf' };
    const { unmount } = render(<BriefV2 out={{ ...V2_CLIENT, items: [...V2_CLIENT.items, file] }} meeting={mtg()} people={people} onOpen={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /Invented plan\.xlsx/ }));
    await act(async () => {});
    expect(opened).toBe('okf');
    unmount();
    const digest = { ...V2_CLIENT, digest: { ...V2_CLIENT.digest!, files: [{ name: 'Invented digest.pdf', when: '2026-12-01T18:00:00Z' }] } };
    const d = render(<BriefV2 out={digest} meeting={mtg()} people={people} onOpen={() => {}} />);
    const row = within(d.container).getByText('Invented digest.pdf').closest('.mb-th')!;
    expect(row.tagName).toBe('DIV');
    expect(row.getAttribute('data-static')).toBe('true');
  });
});

describe('building', () => {
  it('Getting the brief ready with the counts, the header from the brief, never the no history line', () => {
    const { container } = render(<BriefBuilding out={V2_BUILDING} title="Kiln dashboard review" />);
    expect(screen.getByText('Getting the brief ready')).toBeTruthy();
    expect(screen.getByText('Reading 2 threads (17 messages).')).toBeTruthy();
    expect(container.querySelector('.meet-isl-hd')?.textContent).toContain('Jordan Ashby · Lakeshore Ceramics');
    expect(container.textContent).not.toMatch(/no history|nothing on file/i);
  });
});

const item: BriefItem = { ...V2_CLIENT.items[0], thread: T3 };

describe('sender not checked', () => {
  const bad: BriefItem = { ...V2_CLIENT.items[0], thread: T3, unverifiedSender: true };
  const out = { ...V2_CLIENT, items: [bad, V2_CLIENT.items[1]] };

  it('the Threads row carries the tag', () => {
    const { container } = render(<BriefV2 out={out} meeting={mtg()} people={people} onOpen={() => {}} />);
    const rows = container.querySelectorAll('.mb-th');
    expect(rows[0].textContent).toContain('Sender not checked');
    expect(rows[1].textContent).not.toContain('Sender not checked');
  });

  it('the reader header carries it while loading, once loaded and on the fallback', async () => {
    let answer: (v: unknown) => void = () => {};
    mocks.set('wall2_meet_brief_thread', () => new Promise((r) => (answer = r)));
    const { container, unmount } = render(<ThreadReader briefKey="b" item={bad} thread={T3} wide={false} onWide={() => {}} onBack={() => {}} onAsk={() => {}} />);
    expect(container.querySelector('.mb-hd .meet-brief-tag')?.textContent).toBe('Sender not checked');
    await act(async () => answer(V2_THREAD));
    expect(container.querySelector('.mb-reader')).toBeTruthy();
    expect(container.querySelector('.mb-hd .meet-brief-tag')).toBeTruthy();
    unmount();
    mocks.set('wall2_meet_brief_thread', () => Promise.reject('none'));
    const fb = render(<ThreadReader briefKey="b" item={bad} thread={T3} wide={false} onWide={() => {}} onBack={() => {}} onAsk={() => {}} />);
    await act(async () => {});
    expect(fb.container.querySelector('.mb-rfallback')).toBeTruthy();
    expect(fb.container.querySelector('.mb-hd .meet-brief-tag')).toBeTruthy();
  });

  it('each unchecked message is tagged in the list and when open', async () => {
    const msgs = V2_THREAD.messages.map((m, k) => (k === 3 ? { ...m, me: false, from: 'Look Alike', unverified: true } : m));
    mocks.set('wall2_meet_brief_thread', () => ({ ...V2_THREAD, messages: msgs }));
    const { container } = render(<ThreadReader briefKey="b" item={item} thread={T3} wide={false} onWide={() => {}} onBack={() => {}} onAsk={() => {}} />);
    await act(async () => {});
    const opts = screen.getAllByRole('option');
    expect(opts[0].textContent).toContain('Sender not checked');
    expect(opts[1].textContent).not.toContain('Sender not checked');
    expect(container.querySelector('.mb-mh')?.textContent).toContain('Sender not checked');
    expect(container.querySelector('.mb-hd .meet-brief-tag')).toBeNull();
    fireEvent.click(opts[1]);
    expect(container.querySelector('.mb-mh')?.textContent).not.toContain('Sender not checked');
  });
});

describe('the thread reader', () => {
  it('reads the whole thread: newest first in the list, the newest in full with its line breaks', async () => {
    let asked: unknown = null;
    mocks.set('wall2_meet_brief_thread', (a) => ((asked = a), V2_THREAD));
    const { container } = render(<ThreadReader briefKey="b" item={item} thread={T3} wide={false} onWide={() => {}} onBack={() => {}} onAsk={() => {}} />);
    await act(async () => {});
    expect(asked).toEqual({ key: 'b', thread: T3 });
    const opts = screen.getAllByRole('option');
    expect(opts).toHaveLength(4);
    expect(opts[0].getAttribute('aria-selected')).toBe('true');
    expect(container.querySelector('.mb-txt')?.textContent).toBe(V2_THREAD.messages[3].text);
    fireEvent.click(opts[1]);
    expect(container.querySelector('.mb-txt')?.textContent).toContain('\n\n1. Each load has its own row.');
    expect(container.querySelector('.meet-isl-hd')?.textContent).toContain('Kiln schedule dashboard · 4 messages · Jordan Ashby and you');
  });

  it('an older helper (404) or a failure keeps the preview', async () => {
    mocks.set('wall2_meet_brief_thread', () => Promise.reject('none'));
    const { container } = render(<ThreadReader briefKey="b" item={item} thread={T3} wide={false} onWide={() => {}} onBack={() => {}} onAsk={() => {}} />);
    await act(async () => {});
    expect(container.querySelector('.mb-rfallback .mb-txt')?.textContent).toBe(item.preview);
  });

  it('Wide, Ask about this thread and Escape back', async () => {
    mocks.set('wall2_meet_brief_thread', () => V2_THREAD);
    const onWide = vi.fn();
    const onAsk = vi.fn();
    const onBack = vi.fn();
    render(<ThreadReader briefKey="b" item={item} thread={T3} wide={false} onWide={onWide} onBack={onBack} onAsk={onAsk} />);
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: 'Wide' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ask about this thread' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onWide).toHaveBeenCalled();
    expect(onAsk).toHaveBeenCalledWith('Kiln schedule dashboard');
    expect(onBack).toHaveBeenCalled();
  });

  it('words: dates, previews and who is in it', () => {
    expect(msgWhen(null)).toBe('');
    expect(msgWhen('nope')).toBe('');
    expect(previewOf('a\n\n  b')).toBe('a b');
    const msg = (from: string, me = false) => ({ from, when: null, me, text: '' });
    expect(whoLine({ subject: 's', messages: [msg('Ana Ruiz'), msg('Bo Li'), msg('You', true)] })).toBe('Ana Ruiz, Bo Li and you');
    expect(whoLine({ subject: 's', messages: [msg('Ruiz, Ana')] })).toBe('Ruiz, Ana');
    expect(whoLine({ subject: 's', messages: [msg('Ana Ruiz'), msg('Ana Lopez')] })).toBe('Ana Ruiz and Ana Lopez');
  });
});
