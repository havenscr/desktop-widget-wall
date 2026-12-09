import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BRIEF_BUILDING, BRIEF_CLIENT, BRIEF_EMPTY } from '../bridge/devMocks/meetBrief';
import { mocks } from '../bridge/tauri';
// @ts-ignore node's own file calls; this test reads the stylesheet as text.
import { readFileSync } from 'node:fs';
import { Island } from './Island';
import type { Meeting, MeetingDetails } from './model';

let live = false;
let brief: unknown;
let nextBrief: unknown;
let retries = 0;
vi.mock('../onair/useOnAirLiveReport', () => ({ useOnAirLive: () => live }));
vi.mock('./useBrief', () => ({ useBrief: (key: string | null) => (key === 'next' ? nextBrief : key ? brief : { out: null, err: null, gaveUp: false, loading: false, retry: () => {} }) }));

const d = (over: Partial<MeetingDetails> = {}): MeetingDetails => ({ calledBy: null, people: [], peopleMore: 0, invite: null, ...over });
const now = Date.now();
const mtg = (title: string, startIn: number, details: MeetingDetails | null, key = title): Meeting => ({ key, accountId: 'a', title, start: new Date(now + startIn).toISOString(), end: new Date(now + startIn + 3_600_000).toISOString(), canJoin: false, details });
const draw = (details: MeetingDetails | null, extra: Partial<Parameters<typeof Island>[0]> = {}) => render(<Island details={details} briefKey="k" {...extra} />);
const ready = (out: unknown) => ({ out, err: null, gaveUp: false, loading: false, retry: () => void (retries += 1) });
const failedRead = (err: string) => ({ out: null, err, gaveUp: false, loading: false, retry: () => void (retries += 1) });

beforeEach(() => {
  cleanup();
  live = false;
  retries = 0;
  brief = ready(BRIEF_EMPTY);
  nextBrief = ready(BRIEF_EMPTY);
});

describe('Island sections', () => {
  it('a client brief: Brief header with the strip, Last time from the Krisp note, Open threads, two columns', () => {
    brief = ready(BRIEF_CLIENT);
    const { container } = draw(d({ people: [{ name: 'Priya Calder', reply: 'yes' }] }));
    expect(container.querySelector('.meet-isl-hd')?.textContent).toContain('Priya Calder · Northwind Outfitters · Annual renewal · Proposal sent');
    expect(screen.getByRole('heading', { name: /Last time/ }).textContent).toContain('Sep 18 · Krisp');
    expect(screen.getByRole('heading', { name: /Open threads/ })).toBeTruthy();
    expect(screen.getByRole('heading', { name: /^Coming/ })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: /Files/ })).toBeNull();
    expect(container.querySelector('.meet-sec-cols')?.getAttribute('data-cols')).toBe('2');
  });

  it('a row opens its detail with Open for an open key; Back returns', async () => {
    brief = ready(BRIEF_CLIENT);
    let opened = '';
    mocks.set('wall2_meet_brief_open', (a) => void (opened = String(a?.openKey)));
    draw(null);
    fireEvent.click(screen.getByText('Re: renewal terms for next year'));
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    await act(async () => {});
    expect(opened).toBe('b1-0');
    fireEvent.click(screen.getByRole('button', { name: /Back/ }));
    expect(screen.getByRole('heading', { name: /Open threads/ })).toBeTruthy();
    mocks.clear();
  });

  it('a failed source shows its amber line with Retry in its section', () => {
    brief = ready({ ...BRIEF_CLIENT, sources: { ...BRIEF_CLIENT.sources, mail: 'failed' } });
    draw(null);
    expect(screen.getByText('Mail could not be read, so threads may be missing')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(retries).toBe(1);
  });

  it('only the invite and a new person: one column, New to you, and the quiet missing line', () => {
    const { container } = draw(d({ invite: 'Talk about reporting.', people: [{ name: 'Dana Ilves', reply: 'yes' }] }));
    expect(container.querySelector('.meet-sec-cols')?.getAttribute('data-cols')).toBe('1');
    expect(container.querySelector('.meet-sec-agenda')?.getAttribute('data-size')).toBe('l');
    expect(screen.getByRole('heading', { name: /New to you/ })).toBeTruthy();
    expect(screen.getByText('No mail, chats, notes or CRM record yet.')).toBeTruthy();
  });

  it('people alone fill the card under Who is coming, with the tally in the strip', () => {
    const people = [
      { name: 'Alex Moreno', reply: 'yes' as const },
      { name: 'Dev Hale', reply: 'no' as const },
    ];
    brief = { out: null, err: null, gaveUp: false, loading: false, retry: () => {} };
    const { container } = draw(d({ people }), { meeting: mtg('EO Forum 9, Monthly Forum', 0, d({ people })) });
    expect(screen.getByRole('heading', { name: /Who is coming/ })).toBeTruthy();
    expect(container.querySelector('.meet-isl-hd')?.textContent).toContain('EO Forum 9 · 2 invited · 1 yes, 1 no');
    expect(screen.getByText(/No agenda in the invite\./)).toBeTruthy();
  });

  it('while On Air is live the strip is the on air line and nothing from the brief is drawn', () => {
    brief = ready(BRIEF_CLIENT);
    live = true;
    draw(d({ invite: 'Agenda words' }));
    expect(screen.getByText(/Hidden while on air/)).toBeTruthy();
    expect(screen.queryByText(/Northwind/)).toBeNull();
    expect(screen.queryByRole('heading', { name: /Last time/ })).toBeNull();
    expect(screen.getByText('Agenda words')).toBeTruthy();
  });

  it('building, error and stale keep their foot lines', () => {
    brief = { out: BRIEF_BUILDING, err: null, gaveUp: false, retry: () => {} };
    draw(d({ invite: 'x' }));
    expect(screen.getByText('Getting the brief ready')).toBeTruthy();
    cleanup();
    brief = { out: null, err: 'failed', gaveUp: false, retry: () => {} };
    draw(d({ invite: 'x' }));
    expect(screen.getByText('Meeting brief could not be read')).toBeTruthy();
    cleanup();
    brief = { out: BRIEF_CLIENT, err: 'failed', gaveUp: false, retry: () => {} };
    draw(null);
    expect(screen.getByText('Could not refresh')).toBeTruthy();
  });

  it('has no ask field', () => {
    const { container } = draw(d({ invite: 'x' }));
    expect(container.querySelector('input, textarea')).toBeNull();
  });
});

describe('Up next', () => {
  it('a meeting with nothing on file names itself and shows the next one with its people', () => {
    const next = mtg('EO Forum 9, Monthly Forum', 90 * 60_000, d({ people: [{ name: 'Alex Moreno', reply: 'yes' }] }), 'next');
    const { container } = draw(null, { meeting: mtg('Blocked', 0, null), upNext: next });
    expect(container.querySelector('.meet-isl-hd')?.textContent).toMatch(/Blocked.* · nothing on file/);
    expect(screen.getByRole('heading', { name: /Up next/ })).toBeTruthy();
    expect(screen.getByText('EO Forum 9, Monthly Forum')).toBeTruthy();
    expect(screen.getByText(/, in 90 min|^Tomorrow, /)).toBeTruthy();
    expect(screen.getByText('1 invited, 1 yes')).toBeTruthy();
    expect(screen.getByText('No agenda in its invite')).toBeTruthy();
  });

  it('shows Last time when the next meeting has a note', () => {
    nextBrief = ready(BRIEF_CLIENT);
    draw(null, { meeting: mtg('Evening', 0, null), upNext: mtg('Weekly pipeline review', 20 * 3_600_000, d({ invite: 'x' }), 'next') });
    expect(screen.getByRole('heading', { name: /Last time/ })).toBeTruthy();
  });

  it('with no later meeting on file, the quiet card', () => {
    draw(null, { meeting: mtg('Blocked', 0, null), label: 'Personal calendar' });
    expect(screen.getByText('Nothing on file for this one.')).toBeTruthy();
    expect(screen.getByText('Just you')).toBeTruthy();
    expect(screen.getByText('Personal calendar')).toBeTruthy();
  });
});

describe('Up next, fix round', () => {
  const next = (over: Partial<MeetingDetails> = {}) => mtg('Weekly pipeline review', 90 * 60_000, d({ invite: 'Walk the pipeline.', people: [{ name: 'Alex Moreno', reply: 'yes' }], ...over }), 'next');
  const file = { id: 'f1', source: 'file', kind: 'file', title: 'Sizing options.docx', when: '2026-11-10T09:00:00Z', who: null, preview: null, actions: [], recording: false, unverifiedSender: false, openKey: null };

  it('while On Air is live no other meeting is drawn: no title, count, people or agenda', () => {
    live = true;
    nextBrief = ready(BRIEF_CLIENT);
    const { container } = draw(null, { meeting: mtg('Blocked', 0, null), upNext: next() });
    expect(screen.queryByText('Weekly pipeline review')).toBeNull();
    expect(screen.queryByText('Alex Moreno')).toBeNull();
    expect(screen.queryByText('Walk the pipeline.')).toBeNull();
    expect(screen.queryByRole('heading', { name: /Up next/ })).toBeNull();
    expect(screen.queryByText(/1 invited/)).toBeNull();
    expect(container.textContent).toContain('Hidden while on air');
  });

  it('until the first read answers the card keeps its header and an empty body; it never flashes Up next or the quiet card', () => {
    brief = { out: null, err: null, gaveUp: false, loading: true, retry: () => {} };
    const first = draw(null, { meeting: mtg('Blocked', 0, null), upNext: next() });
    expect(screen.queryByRole('heading', { name: /Up next/ })).toBeNull();
    expect(screen.queryByText('Nothing on file for this one.')).toBeNull();
    expect(first.container.querySelector('.meet-isl-hd')).not.toBeNull();
    brief = ready(BRIEF_CLIENT);
    first.rerender(<Island details={null} briefKey="k" meeting={mtg('Blocked', 0, null)} upNext={next()} />);
    expect(screen.queryByRole('heading', { name: /Up next/ })).toBeNull();
    expect(screen.getByRole('heading', { name: /Last time/ })).toBeTruthy();
  });

  it('the not connected prompt stays: Connect shows under Up next', () => {
    brief = failedRead('not-set-up');
    nextBrief = ready(BRIEF_EMPTY);
    draw(null, { meeting: mtg('Blocked', 0, null), upNext: next() });
    expect(screen.getByRole('heading', { name: /Up next/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Connect/ })).toBeTruthy();
  });

  it('the next meeting\'s own building, failed and stale states show in the foot', () => {
    nextBrief = ready(BRIEF_BUILDING);
    const a = draw(null, { meeting: mtg('Blocked', 0, null), upNext: next() });
    expect(screen.getByText('Getting the brief ready')).toBeTruthy();
    a.unmount();
    nextBrief = failedRead('failed');
    const b = draw(null, { meeting: mtg('Blocked', 0, null), upNext: next() });
    expect(screen.getByText('Meeting brief could not be read')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(retries).toBe(1);
    b.unmount();
    nextBrief = { ...ready(BRIEF_CLIENT), err: 'failed' };
    draw(null, { meeting: mtg('Blocked', 0, null), upNext: next() });
    expect(screen.getByText('Could not refresh')).toBeTruthy();
  });

  it('a failed source of the next meeting shows its amber line with Retry in its section', () => {
    nextBrief = ready({ ...BRIEF_CLIENT, sources: { ...BRIEF_CLIENT.sources, mail: 'failed' }, items: [BRIEF_CLIENT.items[1]] });
    draw(null, { meeting: mtg('Blocked', 0, null), upNext: next() });
    expect(screen.getByText('Mail could not be read, so threads may be missing')).toBeTruthy();
  });

  it('draws the next meeting with the same sections: Agenda, Last time, Open threads, Files and Coming, one row of each list', () => {
    nextBrief = ready({ ...BRIEF_CLIENT, items: [...BRIEF_CLIENT.items, file, { ...file, id: 'f2', title: 'Second file.docx' }] });
    const { container } = draw(null, { meeting: mtg('Blocked', 0, null), upNext: next() });
    for (const name of [/Agenda/, /Last time/, /Open threads/, /Files/, /^(Coming|New to you)/]) expect(screen.getByRole('heading', { name })).toBeTruthy();
    expect(container.querySelectorAll('.meet-sec-mini').length).toBe(2);
    // Rows are shown, not opened: they belong to another meeting's brief.
    expect(container.querySelectorAll('button.meet-sec-mini').length).toBe(0);
  });
});

describe('focus ring', () => {
  it('a section row and the Last time note show a cyan outline when focused by keyboard', () => {
    const css = readFileSync('src/styles/meet.css', 'utf8');
    const rule = /\.meet-sec-mini:focus-visible,\s*button\.meet-sec-last:focus-visible\s*\{([^}]*)\}/.exec(css);
    expect(rule).not.toBeNull();
    expect(rule?.[1]).toMatch(/outline:\s*2px solid var\(--cyan\)/);
    expect(rule?.[1]).toMatch(/outline-offset:\s*-2px/);
  });
});
