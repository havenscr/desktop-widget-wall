import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BRIEF_CLIENT, BRIEF_GROUPED, BRIEF_MANY, BRIEF_MANY_GROUPS } from '../bridge/devMocks/meetBrief';
import { mocks } from '../bridge/tauri';
import { BriefFeed } from './BriefFeed';
import { usePlaceStore } from '../state/places';
import { briefView } from './briefModel';

const flush = () => act(async () => {});
const draw = (out = BRIEF_CLIENT, onAir = false) => render(<BriefFeed out={out} view={briefView(out, null)} onAir={onAir} briefKey="1-0" />);

afterEach(() => {
  usePlaceStore.setState({ active: 'work' });
  mocks.clear();
  window.localStorage.clear();
});

describe('BriefFeed group headers', () => {
  const heads = (c: HTMLElement) => [...c.querySelectorAll('.meet-brief-group')].map((e) => e.textContent);
  const titles = (c: HTMLElement) => [...c.querySelectorAll('.meet-brief-title')].map((e) => e.textContent);

  it('one header per group in first-item order, items keep order, ungrouped last with no header', () => {
    const { container } = draw(BRIEF_GROUPED);
    expect(heads(container)).toEqual(['Northwind Outfitters', 'Contoso Freight']);
    expect(titles(container)).toEqual(['Re: renewal terms for next year', 'Call: pricing questions', 'Kickoff notes', 'Re: delivery schedule', 'Intro call']);
    const kids = [...container.querySelector('.meet-brief-list')!.children].map((e) => (e.classList.contains('meet-brief-group') ? 'H' : 'R')).join('');
    expect(kids).toBe('HRRHRRR');
  });

  it('headers are level 3 headings', () => {
    const { container } = draw(BRIEF_GROUPED);
    const hs = screen.getAllByRole('heading', { level: 3 });
    expect(hs.map((h) => h.textContent)).toEqual(['Northwind Outfitters', 'Contoso Freight']);
    expect(container.querySelectorAll('.meet-brief-group')).toHaveLength(2);
  });

  it('headers count in the height budget: nine single-item groups draw 4 rows and say 5 more', () => {
    const { container } = draw(BRIEF_MANY_GROUPS);
    const rows = container.querySelectorAll('.meet-brief-row').length;
    const hs = container.querySelectorAll('.meet-brief-group').length;
    expect(rows * 44 + hs * 28).toBeLessThanOrEqual(7 * 44);
    expect(rows).toBe(4);
    expect(screen.getByText('+ 5 more items')).toBeTruthy();
  });

  it('no headers when no item has a group', () => {
    const { container } = draw();
    expect(heads(container)).toEqual([]);
  });

  it('no header or row is drawn while On Air is live', () => {
    const { container } = draw(BRIEF_GROUPED, true);
    expect(heads(container)).toEqual([]);
    expect(container.querySelectorAll('.meet-brief-row')).toHaveLength(0);
    expect(screen.queryByText('Northwind Outfitters')).toBeNull();
  });
});

describe('BriefFeed', () => {
  it('draws the strip, the rows, the ask field and no more line for three items', () => {
    draw();
    expect(screen.getByText('Priya Calder · Northwind Outfitters · Annual renewal · Proposal sent')).toBeTruthy();
    expect(screen.getByText('Re: renewal terms for next year')).toBeTruthy();
    expect(screen.queryByText(/more items/)).toBeNull();
    expect(screen.queryByText(/coming later/)).toBeNull();
    expect(screen.getByLabelText('Ask about this meeting')).toBeTruthy();
  });

  it('seven rows and "+ 3 more items" for ten', () => {
    const { container } = draw(BRIEF_MANY);
    expect(container.querySelectorAll('.meet-brief-row')).toHaveLength(7);
    expect(screen.getByText('+ 3 more items')).toBeTruthy();
  });

  it('a row opens its detail; Back and Escape return to the list', () => {
    draw();
    fireEvent.click(screen.getByText('Re: renewal terms for next year'));
    expect(screen.getByText(/Happy to go ahead/)).toBeTruthy();
    expect(screen.getByText('Send the revised quote')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByText('Quarterly check-in')).toBeTruthy();
    fireEvent.click(screen.getByText('Quarterly check-in'));
    expect(screen.queryByText('Re: renewal terms for next year')).toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByText('Re: renewal terms for next year')).toBeTruthy();
  });

  it('Open appears only with an openKey and calls the open command; a failure says so', async () => {
    const open = vi.fn(() => {
      throw 'failed';
    });
    mocks.set('wall2_meet_brief_open', open);
    draw();
    fireEvent.click(screen.getByText('Quarterly check-in'));
    expect(screen.queryByRole('button', { name: 'Open' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    fireEvent.click(screen.getByText('Re: renewal terms for next year'));
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    await flush();
    expect(open).toHaveBeenCalledWith({ openKey: 'b1-0' });
    expect(screen.getByText('Could not open it')).toBeTruthy();
  });

  it('shows the quiet tag for an unchecked sender in the detail only', () => {
    const { container } = draw(BRIEF_MANY);
    expect(screen.queryByText('Sender not checked')).toBeNull();
    fireEvent.click(screen.getByText('Item 3: notes from the renewal talks'));
    expect(screen.getByText('Sender not checked')).toBeTruthy();
    expect(container.querySelector('.meet-brief-tag')).toBeTruthy();
  });

  it('while on air the rows are replaced by one line and an open detail closes', () => {
    const out = BRIEF_CLIENT;
    const { rerender } = draw();
    fireEvent.click(screen.getByText('Re: renewal terms for next year'));
    rerender(<BriefFeed out={out} view={briefView(out, null)} onAir={true} />);
    expect(screen.getByText('Hidden while on air')).toBeTruthy();
    expect(screen.queryByText(/Priya Calder|Northwind|Annual renewal|Proposal sent/)).toBeNull();
    expect(screen.queryByText('Re: renewal terms for next year')).toBeNull();
    expect(screen.queryByText(/Happy to go ahead/)).toBeNull();
    rerender(<BriefFeed out={out} view={briefView(out, null)} onAir={false} />);
    expect(screen.getByText('Quarterly check-in')).toBeTruthy();
  });

  it('a stale feed keeps its rows with a quiet line and Retry', () => {
    const retry = vi.fn();
    render(<BriefFeed out={BRIEF_CLIENT} view={briefView(BRIEF_CLIENT, 'failed')} onAir={false} retry={retry} />);
    expect(screen.getByText('Re: renewal terms for next year')).toBeTruthy();
    expect(screen.getByText('Could not refresh')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(retry).toHaveBeenCalled();
  });

  it('puts no brief text in any attribute or storage', () => {
    const { container } = draw();
    fireEvent.click(screen.getByText('Re: renewal terms for next year'));
    const secrets = ['renewal terms', 'Happy to go ahead', 'Priya Calder', 'Northwind', 'revised quote'];
    for (const el of Array.from(container.querySelectorAll('*'))) {
      for (const at of Array.from(el.attributes)) for (const s of secrets) expect(at.value).not.toContain(s);
    }
    for (const s of secrets) {
      expect(JSON.stringify(window.localStorage)).not.toContain(s);
      expect(JSON.stringify(window.sessionStorage)).not.toContain(s);
    }
  });

  it('asks from the foot: status word, Enter, the answer panel, Back to the rows', async () => {
    usePlaceStore.setState({ active: 'meet' });
    mocks.set('wall2_meet_brief_health', () => ({ ask: { state: 'ready', name: 'Sonnet' } }));
    const ask = vi.fn(() => ({ a: 'Priya wants the revised quote.', model: 'Sonnet' }));
    mocks.set('wall2_meet_brief_ask', ask);
    draw();
    await flush();
    expect(screen.getByText('Sonnet ready')).toBeTruthy();
    const input = screen.getByLabelText('Ask about this meeting');
    fireEvent.change(input, { target: { value: 'What did she want?' } });
    expect(ask).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'Enter' });
    await flush();
    expect(ask).toHaveBeenCalledWith({ key: '1-0', q: 'What did she want?', turns: [] });
    expect(screen.getByText('Priya wants the revised quote.')).toBeTruthy();
    expect(screen.queryByText('Quarterly check-in')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Back/ }));
    expect(screen.getByText('Quarterly check-in')).toBeTruthy();
    expect((screen.getByLabelText('Ask about this meeting') as HTMLInputElement).placeholder).toBe('Ask a follow up');
  });

  it('the field says why it is off when the box has ask off', async () => {
    usePlaceStore.setState({ active: 'meet' });
    mocks.set('wall2_meet_brief_health', () => ({ ask: { state: 'off', name: 'Claude' } }));
    draw();
    await flush();
    expect((screen.getByLabelText('Ask about this meeting') as HTMLInputElement).placeholder).toBe('Ask off');
  });
});
