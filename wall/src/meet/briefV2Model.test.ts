import { describe, expect, it } from 'vitest';
import { BRIEF_CLIENT } from '../bridge/devMocks/meetBrief';
import { T1, T2, V2_BUILDING, V2_CLIENT, V2_INTERNAL, V2_PARTNER, V2_SERIES } from '../bridge/devMocks/meetBriefV2';
import { capsOf, cardOf, headerOf, isV2, orderOf, overlapLine, progressLine, sinceOf, threadRows, upNextLines } from './briefV2Model';
import { EMPTY_SHARPEN } from './sharpen';

const now = Date.parse('2026-12-09T17:00:00Z');
const card = (out: typeof V2_CLIENT, sharpen = EMPTY_SHARPEN) => cardOf(out, { now, title: 'Weekly sync', invited: 4, sharpen });

describe('which card draws', () => {
  it('v2 needs a ready answer with a digest, header or series; the old answers keep the old card', () => {
    expect(isV2(V2_CLIENT)).toBe(true);
    expect(isV2(V2_INTERNAL)).toBe(true);
    expect(isV2(BRIEF_CLIENT)).toBe(false);
    expect(isV2(V2_BUILDING)).toBe(false);
    expect(isV2(null)).toBe(false);
  });
});

describe('the header', () => {
  it('name, then role and company, then the deal; never a generic CRM label', () => {
    expect(headerOf(V2_CLIENT)).toEqual({ who: 'Jordan Ashby', sub: ['Finance Director, Lakeshore Ceramics', 'Kiln dashboard'] });
    const generic = { ...V2_CLIENT, header: { name: 'Contact', role: null, company: 'Lakeshore Ceramics' }, people: [{ name: 'Contact', title: null, lastContact: null }] };
    expect(headerOf(generic).who).toBe('Lakeshore Ceramics');
    expect(headerOf({ ...V2_CLIENT, header: { name: 'Jordan Ashby', role: null, company: 'Lakeshore Ceramics' }, deals: [] }).sub).toEqual(['Lakeshore Ceramics']);
  });
});

describe('the card model', () => {
  it('a client call: why with its source, Settle today with chips, Where it stands, threads with counts', () => {
    const m = card(V2_CLIENT);
    expect(m.why).toEqual({ text: expect.stringContaining('kiln schedule'), source: 'their booking note' });
    expect(m.settleTitle).toBe('Settle today');
    expect(m.settle.map((r) => r.chip)).toEqual([
      { tone: 'am', label: 'Ask them' },
      { tone: 'cy', label: 'Review sample' },
      { tone: 'mi', label: 'Confirm scope' },
      { tone: 'mi', label: 'Confirm screens' },
    ]);
    expect(m.stands).toHaveLength(5);
    expect(m.threads.map((t) => t.count)).toEqual(['12 messages', '3 messages']);
    expect(m.left).toEqual(['settle', 'since']);
  });

  it('a partner call: what you owe goes to the amber box, not the list', () => {
    const m = card(V2_PARTNER);
    expect(m.owed).toEqual(['The draft agenda: promised in the last thread']);
    expect(m.settle).toHaveLength(4);
  });

  it('a recurring series: the meeting title leads, Since last session first, Still open carried', () => {
    const m = card(V2_SERIES);
    expect(m.who).toBe('Weekly sync');
    expect(m.sub).toEqual(['recurring', 'Harbor Freightworks: Lee Okafor', '4 invited']);
    expect(m.settleTitle).toBe('Still open');
    expect(m.settleWhen).toBe('carried from earlier sessions');
    expect(m.left[0]).toBe('since');
    expect(m.since?.bullets).toHaveLength(2);
    expect(card(V2_SERIES, { ...EMPTY_SHARPEN, since: false }).since).toBeNull();
  });

  it('an internal series with no digest still shows its threads; nothing on file at all is the quiet line', () => {
    expect(card(V2_INTERNAL).quiet).toBeNull();
    expect(card({ ...V2_INTERNAL, items: [] }).quiet).toBe('No digest for this meeting yet.');
  });

  it('the call type reorders the columns', () => {
    expect(orderOf('Status check', false).left[0]).toBe('stands');
    expect(orderOf('Kickoff', false).right[0]).toBe('people');
    expect(orderOf(null, true).left).toEqual(['since', 'settle']);
  });

  it('caps keep the card from scrolling', () => {
    expect(capsOf(card(V2_CLIENT))).toEqual({ settle: 4, threads: 3, files: 1, stands: 5 });
    expect(capsOf(card(V2_PARTNER)).settle).toBe(5);
  });
});

describe('threads and since', () => {
  it('pins lead in pin order, hidden ones are left out and counted', () => {
    const { rows, hidden } = threadRows(V2_SERIES, { pins: [T2], hidden: [T1] }, now);
    expect(rows.map((r) => r.thread)).toEqual([T2, expect.any(String)]);
    expect(rows[0].pinned).toBe(true);
    expect(hidden).toBe(1);
  });

  it('since counts the messages newer than the last session', () => {
    expect(sinceOf(V2_SERIES, now)?.when).toMatch(/^Dec 3 to today · 5 messages$/);
    expect(sinceOf(V2_CLIENT, now)).toBeNull();
  });
});

describe('lines', () => {
  it('progress is counts only', () => {
    expect(progressLine(V2_BUILDING.progress)).toBe('Reading 2 threads (17 messages).');
    expect(progressLine({ phase: 'notes', threads: 1, messages: 1 })).toBe('Read 1 thread (1 message); checking call notes and the CRM.');
    expect(progressLine(null)).toBe('Reading mail, call notes and the CRM.');
  });

  it('the overlap flag names one or several meetings', () => {
    expect(overlapLine([])).toBeNull();
    expect(overlapLine(V2_SERIES.overlap)).toMatch(/^Overlaps Model checker add-on at \d{1,2}:\d{2} (AM|PM)\.$/);
    expect(overlapLine(V2_PARTNER.overlap)).toMatch(/^Overlaps 2 meetings: Harbor weekly session at .+ and Supplier town hall at .+\.$/);
  });

  it('Up next: the why, the open count and the overlap, three lines at most', () => {
    const lines = upNextLines(V2_PARTNER);
    expect(lines[0]).toMatch(/^To plan the joint workshop.*\.$/);
    expect(lines[1]).toBe('5 open items to settle.');
    expect(lines).toHaveLength(3);
    expect(upNextLines(V2_BUILDING)).toEqual([]);
  });
});
