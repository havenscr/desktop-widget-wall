// The Follow-ups "Edit task" form in Meet's right card, which is shorter than the form's fields: they scroll between the title and
// the footer. Fit: the fields end above the footer and the footer stays inside the card, every field can be scrolled to, no words are
// cut by their own box, every text is 16 px or more, and the form starts 14 px under the tabs, where the list does.
const AT = encodeURIComponent('2026-11-11T08:24:00-08:00');
const PENCIL = '.mtk-pencil';
const LONG = 'Send the revised agenda with the updated budget and the venue shortlist to everyone who joined';
const END = 'scroll:.mtk-ed-grid=9999';
const tag = (n) => `.mtk-tag-add >> .mtk-tag-menu button:nth-child(${n})`;
// A long title, a date that has passed (the error line) and the three longest tags, one of them two lines on its own (more steps would run past the reading).
const FULL = [PENCIL, `type:.mtk-ed-name=${LONG}`, 'type:.mtk-ed-grid .mtk-input input=2026-01-05', tag(14), tag(13), tag(8)].join(' >> ');
const variant = (name, click) => ({ name: `Follow-up form, ${name}`, q: `?hz=work&at=${AT}&clock=review&weather=ok&screen=meet&meet=aheadnone&followups=1`, checks: ['.meet .meet-later'], click, late: true });
const REST = 'Follow-up form, at rest';
const REST_END = 'Follow-up form, scrolled to its last field';
const FULLEST = 'Follow-up form, at its fullest';
const FULLEST_END = 'Follow-up form, at its fullest, scrolled to its last field';

/** Runs in the page: the form's boxes and the words that are cut, as plain data. */
function measureForm() {
  const r1 = (n) => Math.round(n * 10) / 10;
  const form = document.querySelector('.meet-later .mtk-editor');
  if (!form) return { present: false };
  const box = (e) => {
    const b = e.getBoundingClientRect();
    return { l: r1(b.left), t: r1(b.top), r: r1(b.right), b: r1(b.bottom) };
  };
  const grid = form.querySelector('.mtk-ed-grid');
  const foot = form.querySelector('.mtk-ed-foot');
  const clips = getComputedStyle(grid).overflowY !== 'visible';
  const small = [];
  const cut = [];
  const walk = document.createTreeWalker(form, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const words = (n.textContent || '').trim();
    const el = n.parentElement;
    if (!words || !el || el.tagName === 'OPTION') continue;
    const size = parseFloat(getComputedStyle(el).fontSize);
    if (size < 15.95) small.push(`${size}px "${words.slice(0, 24)}"`);
    const range = document.createRange();
    range.selectNodeContents(n);
    const t = range.getBoundingClientRect();
    // The box the words are drawn in: their key, tile or tag, or the footer.
    const home = el.closest('.mtk-quad, .mtk-chip, .mtk-tag, .mtk-tag-add, .mtk-seg-b, .mtk-btn, .mtk-tag-menu button, .mtk-ed-foot');
    if (!home) continue;
    const h = home.getBoundingClientRect();
    if (t.bottom > h.bottom + 0.5 || t.top < h.top - 0.5 || t.right > h.right + 0.5 || t.left < h.left - 0.5) cut.push(`"${words.slice(0, 24)}"`);
  }
  // The lowest and the widest field as drawn: a grid that does not clip lets them run on under the footer.
  const parts = [...grid.querySelectorAll('.mtk-field, .mtk-field > *, .mtk-tag')].map((e) => e.getBoundingClientRect());
  const low = Math.max(...parts.map((b) => b.bottom));
  const g = grid.getBoundingClientRect();
  const covered = [...foot.querySelectorAll('button, .mtk-ed-note, .mtk-ed-problem')].filter((e) => {
    const b = e.getBoundingClientRect();
    const hit = document.elementFromPoint((b.left + b.right) / 2, (b.top + b.bottom) / 2);
    return !hit || !foot.contains(hit);
  }).map((e) => (e.textContent || '').trim().slice(0, 24));
  return {
    present: true, small, cut, covered, foot: box(foot), form: box(form), card: box(document.querySelector('.meet-later')), tabs: box(document.querySelector('.meet-later .ask-hd')),
    fields: r1(clips ? Math.min(low, g.bottom) : low), low: r1(low), view: r1(g.bottom), viewTall: r1(g.height), wide: grid.scrollWidth - grid.clientWidth, more: grid.scrollHeight - grid.clientHeight, at: Math.round(grid.scrollTop),
    tags: grid.querySelectorAll('.mtk-tag').length, tagRows: new Set([...grid.querySelectorAll('.mtk-tag')].map((e) => Math.round(e.getBoundingClientRect().top))).size, problem: !!foot.querySelector('.mtk-ed-problem'), chipRows: new Set([...grid.querySelectorAll('[aria-label="Due quick picks"] .mtk-chip')].map((e) => Math.round(e.getBoundingClientRect().top))).size,
  };
}

export default {
  name: 'followup-form',
  fit: {
    variants: [variant('at rest', PENCIL), variant('scrolled to its last field', `${PENCIL} >> ${END}`), variant('at its fullest', FULL), variant('at its fullest, scrolled to its last field', `${FULL} >> ${END}`)],
    measurements: { followupForm: measureForm },
    rules: {
      followupForm: (v, results, emit) => {
        if (!v.name.startsWith('Follow-up form, ')) return false;
        const m = results.followupForm;
        let bad = false;
        const fail = (msg) => {
          bad = true;
          emit(`  FAIL follow-up form: ${msg}`);
        };
        if (m.measurementError || !m.present) {
          fail(m.measurementError ?? 'the form did not open');
          return true;
        }
        if (m.fields > m.foot.t + 0.5) fail(`the fields reach y ${m.fields}, under the footer (y ${m.foot.t})`);
        for (const c of m.covered) fail(`something lies over the footer's "${c}"`);
        if (m.foot.b > m.card.b - 10) fail(`the footer ends at y ${m.foot.b}, too near the card's foot (y ${m.card.b})`);
        if (m.viewTall < 150) fail(`the fields have ${m.viewTall} px to show in (150 or more)`);
        if (m.wide > 0) fail(`the fields are ${m.wide} px too wide`);
        for (const c of m.cut.slice(0, 4)) fail(`words cut by their own box: ${c}`);
        for (const s of m.small.slice(0, 4)) fail(`text under 16 px: ${s}`);
        if (Math.abs(m.form.t - m.tabs.b - 14) > 0.5) fail(`the form starts ${Math.round((m.form.t - m.tabs.b) * 10) / 10} px under the tabs (14, as the list does)`);
        if (v.name === REST_END || v.name === FULLEST_END) {
          if (m.low > m.view + 0.5) fail(`the last field ends at y ${m.low}, below what can be scrolled to (y ${m.view})`);
        }
        if ((v.name === FULLEST || v.name === FULLEST_END) && (m.tags !== 3 || m.tagRows < 2 || !m.problem || m.chipRows < 2)) fail(`the fullest form shows ${m.tags} tags on ${m.tagRows} rows, ${m.chipRows} rows of day chips and ${m.problem ? 'an' : 'no'} error line (3 on 2 or more, 2 and one)`);
        if (!bad) emit('  ok   follow-up form: fields above the footer, footer clear and inside the card, no words cut, text 16 px or more, 14 px under the tabs');
        return bad;
      },
    },
    breaks: {
      'form-under-footer': { css: '.mtk-editor.scrolls .mtk-ed-grid { overflow: visible !important; }', expect: /^ *FAIL follow-up form: the fields reach y /m, appliesTo: (v) => v.name === REST },
      'form-no-scroll': { css: '.mtk-editor.scrolls .mtk-ed-grid { overflow: clip !important; }', expect: /^ *FAIL follow-up form: the last field ends at y /m, appliesTo: (v) => v.name === REST_END },
      'form-tile-cut': { css: '.mtk-editor.scrolls .mtk-quads { grid-auto-rows: auto !important; } .mtk-editor.scrolls .mtk-quad { height: 48px !important; min-height: 0 !important; }', expect: /^ *FAIL follow-up form: words cut by their own box: "Urgent \+ Important"/m, appliesTo: (v) => v.name === REST },
      'form-text-small': { css: '.mtk-editor.scrolls .mtk-label { font-size: 12px !important; }', expect: /^ *FAIL follow-up form: text under 16 px: /m, appliesTo: (v) => v.name === REST },
      'form-gap': { css: '.mtk-editor.scrolls { margin-top: 0 !important; }', expect: /^ *FAIL follow-up form: the form starts 0 px under the tabs/m, appliesTo: (v) => v.name === REST },
      'form-footer-out': { css: '.mtk-editor.scrolls .mtk-ed-grid { flex: none !important; }', expect: /^ *FAIL follow-up form: the footer ends at y /m, appliesTo: (v) => v.name === FULLEST },
    },
  },
};
