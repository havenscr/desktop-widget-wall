// The Work centre's agent cards with the real "Hold to merge" (src/agents/Lane.tsx, merge.ts): the merge button, the line a card with
// an open PR says about why it cannot merge, and the merge note (merging, merged, refused, failed, not sure). Each state is checked with
// long titles: the right end of the card holds whole words at 16 px or more, never wraps, ends in no dots, sits at least 12 px from the
// stage track (a note takes the track's place), and stays inside the card. The dev mocks (`?agents=`) seed each state.
const at = encodeURIComponent('2026-11-11T16:10:00-08:00');
const query = (agents) => `?hz=work&at=${at}&long=1&agents=${agents}&mergecheck=${agents}`;
const checks = ['.work .centre', '.work .centre .lane', '.work .centre .shelf'];
const variant = (name, agents) => ({ name: `Agents merge, ${name}`, q: query(agents), checks, ...(agents === 'mergeready' ? { click: 'tap:.work .centre .lane .hold' } : {}) });
const NAMES = {
  mergeready: 'a card ready to merge',
  mergewhy: 'three open PRs that cannot merge',
  merging: 'merging',
  merged: 'merged',
  refused: 'refused, the longest line',
  mergefailed: 'failed, the box signed out',
  mergeunknown: 'not sure it merged',
  mergestale: 'ready but the answer is old',
  refusedchanges: 'refused, a reviewer asked for changes',
  refusedadmin: 'refused, the box sign-in is not an admin',
  refusedallowed: 'refused, this PC is not allowed',
};

// Runs in the page.
function measureMerge() {
  const out = [];
  const want = /[?&]mergecheck=([a-z]+)/.exec(location.search)?.[1];
  if (!want) return out;
  const r1 = (n) => Math.round(n * 10) / 10;
  const lanes = [...document.querySelectorAll('.work .centre .lane:not(.slim)')];
  if (lanes.length === 0) return ['merge: no cards'];
  if (want === 'mergeready') {
    // A short tap (the variant's `tap:` step) shows the hint "Hold" for a moment: the button's box must not move or shrink, or a second press at the old spot misses it.
    const t = globalThis.__tap;
    if (!t) out.push('merge: the tap on the button did not run');
    else if (t.text !== 'Hold') out.push('merge: a short tap did not show the "Hold" hint (' + t.text + ')');
    else if (Math.abs(t.after.left - t.before.left) > 0.5 || Math.abs(t.after.width - t.before.width) > 0.5) out.push('merge: the button moves during the hint, x ' + r1(t.before.left) + ' width ' + r1(t.before.width) + ' became x ' + r1(t.after.left) + ' width ' + r1(t.after.width));
  }
  let seen = 0;
  for (const lane of lanes) {
    const lm = lane.querySelector('.lm');
    const items = lm ? [...lm.querySelectorAll('.hold, .merge-status, .lm-why')] : [];
    if (items.length === 0) continue;
    seen += 1;
    const card = lane.getBoundingClientRect();
    const track = lane.querySelector('.jr');
    for (const el of items) {
      const b = el.getBoundingClientRect();
      const label = (el.textContent || '').trim();
      const textEl = el.querySelector('.hold-text') ?? el;
      const px = parseFloat(getComputedStyle(textEl).fontSize);
      if (px < 16 - 0.01) out.push('merge: "' + label + '" is ' + px + ' px (16 or more)');
      const range = document.createRange();
      range.selectNodeContents(textEl);
      const rects = [...range.getClientRects()].filter((q) => q.width > 0);
      const lines = new Set(rects.map((q) => Math.round(q.top / 4))).size;
      if (lines > 1) out.push('merge: "' + label + '" wraps onto ' + lines + ' lines');
      if (el.scrollWidth > el.clientWidth + 1 || textEl.scrollWidth > textEl.clientWidth + 1) out.push('merge: "' + label + '" is cut off (' + textEl.scrollWidth + ' of ' + textEl.clientWidth + ' px)');
      if (/(\.\.\.|…)$/.test(label) && !/^Merging PR \d+\.\.\.$/.test(label)) out.push('merge: "' + label + '" ends in dots');
      const tr = range.getBoundingClientRect();
      if (tr.right > card.right - 12 + 0.5) out.push('merge: "' + label + '" ends at x ' + r1(tr.right) + ', less than 12 px inside the card (x ' + r1(card.right) + ')');
      if (tr.left < card.left) out.push('merge: "' + label + '" starts at x ' + r1(tr.left) + ', before the card');
      if (track && getComputedStyle(track).display !== 'none') {
        const t = track.getBoundingClientRect();
        if (b.left - t.right < 12 - 0.5) out.push('merge: "' + label + '" starts ' + r1(b.left - t.right) + ' px from the stage track, expected 12 or more');
      }
      const title = lane.querySelector('.lt');
      if (title) {
        const l = title.getBoundingClientRect();
        if (b.left - l.right < 12 - 0.5) out.push('merge: "' + label + '" starts ' + r1(b.left - l.right) + ' px from the title, expected 12 or more');
      }
    }
  }
  if (seen === 0) out.push('merge: no card shows a merge button, note or reason');
  const hasBtn = document.querySelector('.work .centre .lane .hold');
  if (want === 'mergeready' && !hasBtn) out.push('merge: the ready card has no Hold to merge button');
  if (want === 'mergestale' && (hasBtn || !document.querySelector('.work .centre .lane .lm-why'))) out.push('merge: a stale answer shows a merge button, or no "waits" line');
  if (want === 'mergewhy' && hasBtn) out.push('merge: a card that cannot merge shows a merge button');
  if (want === 'mergewhy' && document.querySelectorAll('.work .centre .lane .lm-why').length !== 3) out.push('merge: expected three reasons');
  if (['merging', 'merged', 'refused', 'mergefailed', 'mergeunknown', 'refusedchanges', 'refusedadmin', 'refusedallowed'].includes(want) && !document.querySelector('.work .centre .lane .merge-status[role=status]')) out.push('merge: no note for ' + want);
  return out;
}

export default {
  name: 'agents-merge',
  fit: {
    variants: Object.entries(NAMES).map(([agents, name]) => variant(name, agents)),
    measurements: { merge: measureMerge },
    rules: {
      merge: (v, results, emit) => {
        if (!/[?&]mergecheck=/.test(v.q)) return false;
        for (const f of results.merge) emit(`  FAIL ${f}`);
        if (results.merge.length) return true;
        emit('  ok   merge: right end whole, 16 px or more, one line, 12 px from the track, inside the card');
        return false;
      },
    },
    breaks: {
      'merge-small-text': {
        css: '.lane .hold-text, .lane .merge-status, .lane .lm-why { font-size: 14px !important; }',
        expect: /^ *FAIL merge: ".*" is 14 px \(16 or more\)/m,
        appliesTo: (v) => v.q.includes('mergecheck='),
      },
      'merge-hint-shrinks': {
        css: '.hold-text::after { content: none !important; }',
        expect: /^ *FAIL merge: the button moves during the hint/m,
        appliesTo: (v) => /mergecheck=mergeready\b/.test(v.q),
      },
      'merge-note-wraps': {
        css: '.lane .merge-status { white-space: normal !important; max-width: 90px !important; }',
        expect: /^ *FAIL merge: ".*" wraps onto \d+ lines/m,
        appliesTo: (v) => /mergecheck=(merging|merged|refused|mergefailed|mergeunknown)\b/.test(v.q),
      },
      'merge-note-in-track': {
        css: '.lane.has-note .lm { grid-column: 4 !important; width: 124px !important; overflow: visible !important; }',
        expect: /^ *FAIL merge: ".*" (starts -?[\d.]+ px from the stage track|ends at x [\d.]+, less than 12 px inside the card|starts -?[\d.]+ px from the title)/m,
        appliesTo: (v) => /mergecheck=refused\b/.test(v.q),
      },
      'merge-reason-past-card': {
        css: '.lane .lm .lm-why { margin-right: -60px !important; }',
        expect: /^ *FAIL merge: ".*" ends at x [\d.]+, less than 12 px inside the card/m,
        appliesTo: (v) => /mergecheck=mergewhy\b/.test(v.q),
      },
    },
  },
};
