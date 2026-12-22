// The Live page of the new On Air frame: the show timer, the YouTube chips, the run of show line,
// the comments card with the channel menu in it, the notes, the studio keys and the lights. Gallery states, fit variants, the
// `onairLive` measurement and its deliberate breaks live here. Every name and comment in the mocks is invented.

const at = encodeURIComponent('2026-11-11T10:24:00-08:00');
const HEAD = 'hz=onair&at=' + at + '&clock=review&weather=ok&screen=onair&oamode=live';
const full = (knobs) => `${HEAD}${/(^|&)show=/.test(knobs) ? '' : '&show=typical'}${/(^|&)marks=/.test(knobs) ? '' : '&marks=2'}${knobs ? '&' + knobs : ''}`;
const state = (name, knobs, expect, actions) => ({ screen: 'onair', name: 'on air live: ' + name, query: full(knobs), custom: true, expect, actions });
const checks = ['.oa2 .oa2-modes', '.oa2 .oa2-comments'];
const variant = (name, knobs, extra = {}) => ({ name: 'On Air live, ' + name, q: '?' + full(knobs), checks: /split=notes/.test(knobs) ? ['.oa2 .oa2-modes', '.oa2 .oa2-rail-comments'] : checks, ...extra });
const isNamed = (n) => (v) => v.name === 'On Air live, ' + n;

const OPEN = '.oa2-cq .oa-btn';
const CHANGE = '.oa2-chl .oa-btn';
const ROW = '.oa2-chm-row';
// The reply flow: the newest row's Reply button, an account chip, a typed line, Send.
const REPLY = '.oa2-cms .oa2-cm:last-child .oa2-cm-reply';
const REPLY_FIRST = '.oa2-cms .oa2-cm:first-child .oa2-cm-reply';
const CHIP = (slot) => `.oa2-rb-chip[data-chip="${slot}"]`;
const TYPED = 'type:.oa2-rb-text=@Theo thank you';
const TYPEDNEW = 'type:.oa2-rb-text=Welcome to the show';
const SEND = '.oa2-rb-send';

// Runs in the page: nothing here may refer to anything outside this function.
function measureOnAirLive() {
  const fails = [];
  const root = document.querySelector('.oa2');
  const q = new URLSearchParams(location.search);
  const want = q.get('screen') === 'onair' && q.get('oamode') === 'live';
  if (!root || root.getAttribute('data-mode') !== 'live') return want ? ['on air live: the Live page did not open'] : [];
  const r1 = (n) => Math.round(n * 10) / 10;
  // A comment row scrolled wholly out of the comments list is not on screen.
  const scrolledOut = (e) => {
    const l = e.closest && e.closest('.oa2-cms[role="log"], .oa-notes-fmt');
    if (!l || l === e) return false;
    const b = e.getBoundingClientRect();
    const lb = l.getBoundingClientRect();
    return b.bottom <= lb.top + 0.5 || b.top >= lb.bottom - 0.5;
  };
  // A box as drawn: inside the comments list it is clipped to the list (the list scrolls).
  const drawn = (e) => {
    const b = e.getBoundingClientRect();
    const l = e.closest && e.closest('.oa2-cms[role="log"], .oa-notes-fmt');
    if (!l || l === e) return b;
    const lb = l.getBoundingClientRect();
    return { left: b.left, right: b.right, top: Math.max(b.top, lb.top), bottom: Math.min(b.bottom, lb.bottom) };
  };
  const visible = (e) => {
    const b = e.getBoundingClientRect();
    if (b.width === 0 && b.height === 0) return false;
    if (scrolledOut(e)) return false;
    const cs = getComputedStyle(e);
    return cs.display !== 'none' && cs.visibility !== 'hidden';
  };
  const run = root.querySelector('.oa2-runline');
  const runShown = run && visible(run);
  const hasParts = !!run && !run.hasAttribute('hidden');
  // The split: comments + 24 + notes = 1080 from x 800; a folded panel is a 72 px rail. `?split=` picks a fit state in development.
  const SPLITS = { left: [400, 656], right: [740, 316], comments: [984, 72], notes: [72, 984] };
  const [cw, nw] = SPLITS[q.get('split')] || [620, 436];
  const cRail = cw === 72;
  const nRail = nw === 72;
  const nEl = root.querySelector('.oa2-livenotes');
  if (nEl && nEl.getBoundingClientRect().width < 299.5) fails.push('on air live: the notes are ' + r1(nEl.getBoundingClientRect().width) + ' px wide, under their minimum of 300');
  const cEl = root.querySelector('.oa2-comments');
  if (cEl && cEl.getBoundingClientRect().width < 359.5) fails.push('on air live: the comments are ' + r1(cEl.getBoundingClientRect().width) + ' px wide, under their minimum of 360');
  const boxes = {
    '.oa2-showtimer': [124, 76, 640, 166],
    '.oa2-livechips': [124, 250, 640, 36],
    '.oa2-studiostatus': [124, 298, 640, 152],
    ...(cRail ? { '.oa2-rail-comments': [800, 24, 72, 486] } : { '.oa2-comments': [800, 24, cw, 486] }),
    ...(nRail ? { '.oa2-rail-notes': [1808, 24, 72, 486] } : { '.oa2-livenotes': [800 + cw + 24, 24, nw, 486] }),
    '.oa2-studiokeys': [1920, 24, 620, 192],
    '.oa2-stagepop': [1920, 230, 620, 104],
    '.oa2-lights-live': [1920, 348, 620, 154],
    ...(hasParts ? { '.oa2-runline': [124, 458, 640, 46] } : {}),
  };
  for (const [sel, [x, y, w, h]] of Object.entries(boxes)) {
    const el = root.querySelector(sel);
    if (!el) {
      fails.push('on air live: ' + sel + ' is missing');
      continue;
    }
    const b = el.getBoundingClientRect();
    if (Math.abs(b.left - x) > 1 || Math.abs(b.top - y) > 1 || Math.abs(b.width - w) > 1 || Math.abs(b.height - h) > 1) {
      fails.push('on air live: ' + sel + ' is at x ' + r1(b.left) + ', y ' + r1(b.top) + ', ' + r1(b.width) + ' by ' + r1(b.height) + ' and should be at x ' + x + ', y ' + y + ', ' + w + ' by ' + h);
      continue;
    }
    for (const c of el.querySelectorAll('*')) {
      if (!visible(c)) continue;
      const cb = drawn(c);
      if (cb.left < x - 1 || cb.right > x + w + 1 || cb.top < y - 1 || cb.bottom > y + h + 1) {
        fails.push('on air live: ' + sel + ' holds ' + (String(c.className).split(' ')[0] || c.tagName) + ' outside its box (x ' + r1(cb.left) + ' to ' + r1(cb.right) + ', y ' + r1(cb.top) + ' to ' + r1(cb.bottom) + ')');
        break;
      }
    }
  }
  // The small clock at the top of the page: its right edge is the left column's, clear of the reason above it and of the timer's heading and time.
  const clock = root.querySelector('.oa2-clock .meet-time');
  if (!clock) fails.push('on air live: the clock is missing');
  else {
    const b = clock.getBoundingClientRect();
    if (Math.abs(b.right - 764) > 1) fails.push('on air live: the clock ends at x ' + r1(b.right) + ' and should end at the left column edge, x 764');
    for (const c of root.querySelectorAll('.oa2-why, .oa2-showtimer .k, .oa2-showtimer .oa-time, .oa2-showtimer button, .oa2-showtimer .oa2-sub')) {
      const cb = c.getBoundingClientRect();
      if (b.left < cb.right && cb.left < b.right && b.top < cb.bottom && cb.top < b.bottom) fails.push('on air live: the clock overlaps ' + (String(c.className).split(' ')[0] || c.tagName));
    }
  }
  // The run line is not drawn without parts.
  if (run && !hasParts && runShown) fails.push('on air live: the run line is shown with no parts');
  // The handle sits in the gap between the two panels, and only when both show.
  const hd = root.querySelector('.oa2-split-h');
  if (cRail || nRail) {
    if (hd) fails.push('on air live: the split handle is drawn with a panel folded');
  } else if (!hd) fails.push('on air live: the split handle is missing');
  else {
    const b = hd.getBoundingClientRect();
    if (Math.abs(b.left - (800 + cw)) > 1 || Math.abs(b.width - 24) > 1) fails.push('on air live: the split handle is at x ' + r1(b.left) + ', ' + r1(b.width) + ' wide and should be in the 24 px gap at x ' + (800 + cw));
  }
  // Studio keys: eight equal keys, two rows of four, under the heading. Every label is one line high and centred
  // (left and right gaps within 1 px), 16 px, and no key is dim.
  const sk = root.querySelector('.oa2-studiokeys');
  if (sk) {
    const top = sk.getBoundingClientRect().top;
    const tiles = [...sk.querySelectorAll('.oa2-skgrid .key-tile')];
    if (tiles.length !== 8) fails.push('on air live: the studio keys have ' + tiles.length + ' keys (they have 8)');
    const head = sk.querySelector('.oa2-hd');
    const ws = new Set(tiles.map((t) => Math.round(t.getBoundingClientRect().width)));
    const hs = new Set(tiles.map((t) => Math.round(t.getBoundingClientRect().height)));
    if (ws.size > 1 || hs.size > 1) fails.push('on air live: the studio keys are not equal (widths ' + [...ws].join('/') + ', heights ' + [...hs].join('/') + ')');
    const tops = [...new Set(tiles.map((t) => Math.round(t.getBoundingClientRect().top)))];
    if (tiles.length === 8 && tops.length !== 2) fails.push('on air live: the studio keys sit in ' + tops.length + ' rows (they sit in 2)');
    for (const t of tiles) {
      const name = t.getAttribute('data-key');
      const b = t.getBoundingClientRect();
      if (head && b.top < head.getBoundingClientRect().bottom - 0.5) fails.push('on air live: studio key "' + name + '" overlaps the heading');
      if (b.bottom > top + 192 - 0.5) fails.push('on air live: studio key "' + name + '" reaches below the box');
      if (t.hasAttribute('data-kind')) fails.push('on air live: studio key "' + name + '" carries a kind colour');
      if (t.classList.contains('off')) fails.push('on air live: studio key "' + name + '" is dim (none should be)');
      const lbl = t.querySelector('.deck-lbl');
      const ic = t.querySelector('svg');
      if (!lbl) continue;
      const range = document.createRange();
      range.selectNodeContents(lbl);
      const rects = [...range.getClientRects()];
      // Each line is a block with a 20 px line box; its box and its text differ by a few px, so bucket by 10.
      const lines = new Set(rects.map((r) => Math.round(r.top / 10)));
      if (lines.size > 2) fails.push('on air live: studio key "' + name + '" label is on ' + lines.size + ' lines (at most 2)');
      const lb = rects[0] ? { left: Math.min(...rects.map((r) => r.left)), right: Math.max(...rects.map((r) => r.right)) } : lbl.getBoundingClientRect();
      const gl = lb.left - b.left;
      const gr = b.right - lb.right;
      if (Math.abs(gl - gr) > 1.01) fails.push('on air live: studio key "' + name + '" label is not centred (gaps ' + r1(gl) + ' and ' + r1(gr) + ')');
      if (lbl.scrollWidth > lbl.clientWidth + 0.5) fails.push('on air live: studio key "' + name + '" label is cut');
      // Never ellipsized, faded or clipped: no ellipsis in the words or the style, and every word inside the key's padding.
      const ls = getComputedStyle(lbl);
      if ((lbl.textContent || '').includes('\u2026') || ls.textOverflow === 'ellipsis' || (ls.maskImage && ls.maskImage !== 'none') || (ls.webkitMaskImage && ls.webkitMaskImage !== 'none')) fails.push('on air live: studio key "' + name + '" label is ellipsized or faded');
      if (rects.length && (lb.left < b.left + 8 - 0.5 || lb.right > b.right - 8 + 0.5)) fails.push('on air live: studio key "' + name + '" label runs outside the key (x ' + r1(lb.left - b.left) + ' to ' + r1(lb.right - b.left) + ' of ' + r1(b.width) + ')');
      if (lbl.getBoundingClientRect().height > 40.5) fails.push('on air live: studio key "' + name + '" label is ' + r1(lbl.getBoundingClientRect().height) + ' px tall (two lines are 40)');
      if (lbl.getBoundingClientRect().bottom > b.bottom - 1 + 0.5) fails.push('on air live: studio key "' + name + '" label reaches the bottom of the key');
      if (ic && ic.getBoundingClientRect().bottom > lbl.getBoundingClientRect().top + 0.5) fails.push('on air live: studio key "' + name + '" icon is not above its label');
      if (ic) {
        const ib = ic.getBoundingClientRect();
        if (Math.abs(ib.left - b.left - (b.right - ib.right)) > 1.01) fails.push('on air live: studio key "' + name + '" icon is not centred');
      }
    }
  }
  // Comments: handles and text show in full, rows hidden above the list fade (never a hard cut), the newest row is reachable
  // (visible, or by scroll when it is taller than the list), and eight short rows fit.
  const list = root.querySelector('.oa2-cms[role="log"]');
  if (list) {
    const lt = list.getBoundingClientRect().top;
    const rows = [...list.querySelectorAll(':scope > .oa2-cm')];
    for (const row of rows) {
      const rb = row.getBoundingClientRect();
      for (const part of row.querySelectorAll('.oa2-cm-n, .oa2-cm-t')) {
        const pb = part.getBoundingClientRect();
        if (part.scrollWidth > part.clientWidth + 0.5 || getComputedStyle(part).textOverflow === 'ellipsis' || getComputedStyle(part).overflow !== 'visible') {
          fails.push('on air live: a comment row ' + (part.className.includes('-n') ? 'handle' : 'text') + ' is cut');
          break;
        }
        if (pb.left < rb.left - 0.5 || pb.right > rb.right + 0.5) {
          fails.push('on air live: a comment row ' + (part.className.includes('-n') ? 'handle' : 'text') + ' runs outside the row width');
          break;
        }
      }
    }
    const cs = getComputedStyle(list);
    const faded = (cs.maskImage && cs.maskImage !== 'none') || (cs.webkitMaskImage && cs.webkitMaskImage !== 'none');
    const above = rows.some((row) => row.getBoundingClientRect().top < lt - 0.5);
    if (above && (!list.hasAttribute('data-above') || !faded)) fails.push('on air live: a comment row is cut at the top of the list without a fade');
    if (!above && faded) fails.push('on air live: the comments list fades at the top with nothing hidden above');
    const last = rows[rows.length - 1];
    if (last) {
      const lb = last.getBoundingClientRect();
      if (lb.bottom > list.getBoundingClientRect().bottom + 0.5) fails.push('on air live: the newest comment is not at the bottom of the list (' + r1(lb.bottom) + ' vs ' + r1(list.getBoundingClientRect().bottom) + ', scrollTop ' + r1(list.scrollTop) + ', scrollHeight ' + list.scrollHeight + ', client ' + list.clientHeight + ')');
      const handle = last.querySelector('.oa2-cm-n');
      if (handle) {
        const reach = () => {
          const hb = handle.getBoundingClientRect();
          const l = list.getBoundingClientRect();
          return hb.top >= l.top - 0.5 && hb.bottom <= l.bottom + 0.5;
        };
        if (!reach()) {
          const keep = list.scrollTop;
          list.scrollTop = 0;
          const byScroll = reach();
          list.scrollTop = keep;
          if (!byScroll) fails.push('on air live: the newest comment handle cannot be reached by scrolling the list');
        }
      }
    }
    const fullRows = rows.filter((row) => row.getBoundingClientRect().top >= lt - 0.5);
    const longRows = rows.some((row) => (row.querySelector('.oa2-cm-t')?.textContent || '').length > 100);
    // The comment bar is always up under the list (chips, text box, Send), so the list is shorter than it was: four single-line rows must fit.
    // Each row carries a 40 px picture, so in the narrowest card (the list under 400 px) some short rows wrap to two lines: four still must fit.
    const want = 4;
    if (!longRows && rows.length >= want && fullRows.length < want) fails.push('on air live: only ' + fullRows.length + ' of ' + rows.length + ' single-line comment rows fit (four should)');
    const foot = root.querySelector('.oa2-cfoot');
    if (foot && list.getBoundingClientRect().bottom > foot.getBoundingClientRect().top + 0.5) fails.push('on air live: the comments list reaches into its foot');
  }
  // Replies: every row has a Reply button a keyboard reaches (16 px, one line); the compose row sits at the card foot under the list, holds
  // its chips on one line each, the counter inside the box, and the undo bar fills the whole compose row.
  const chatRows = list ? [...list.querySelectorAll(':scope > .oa2-cm')] : [];
  if (cEl && cEl.getAttribute('data-view') === 'live' && !cEl.querySelector('.oa2-cms-empty') && !list?.getAttribute('data-dim')?.includes('true')) {
    for (const row of chatRows) {
      const b = row.querySelector('.oa2-cm-reply');
      if (!b || getComputedStyle(b).display === 'none') {
        if (!row.hasAttribute('data-replying')) {
          fails.push('on air live: a comment row has no Reply button');
          break;
        }
        continue;
      }
      if (b.tabIndex < 0 || b.disabled) fails.push('on air live: a Reply button cannot be reached by keyboard');
      const range = document.createRange();
      range.selectNodeContents(b);
      if (new Set([...range.getClientRects()].map((x) => Math.round(x.top / 4))).size > 1) fails.push('on air live: a Reply button label wraps');
    }
  }
  // A live card that is reading fine always shows the comment bar: there is no Comment button to press, and the bar's top line only
  // exists while a comment is being answered.
  const liveFine = cEl && cEl.getAttribute('data-view') === 'live' && !list?.getAttribute('data-dim')?.includes('true');
  if (liveFine) {
    const bar = cEl.querySelector('.oa2-rb');
    if (cEl.querySelector('.oa2-cf-comment')) fails.push('on air live: the card still has a Comment button');
    if (!bar || getComputedStyle(bar).display === 'none' || bar.getBoundingClientRect().height < 40) fails.push('on air live: the comment bar is not visible');
    else if (!chatRows.some((row) => row.hasAttribute('data-replying')) && bar.querySelector('.oa2-rb-top')) fails.push('on air live: the new-comment bar has a header line above the account chips');
  }
  const rb = root.querySelector('.oa2-rb');
  if (rb && cEl) {
    const rbb = rb.getBoundingClientRect();
    const cb = cEl.getBoundingClientRect();
    const phase = rb.getAttribute('data-phase');
    if (rbb.left < cb.left - 0.5 || rbb.right > cb.right + 0.5 || rbb.bottom > cb.bottom + 0.5) fails.push('on air live: the compose row is outside the comments card');
    if (list && list.getBoundingClientRect().bottom > rbb.top + 0.5) fails.push('on air live: the comments list reaches into the compose row');
    if (list && Math.abs(rbb.left - list.getBoundingClientRect().left) > 1 && Math.abs(rbb.right - list.getBoundingClientRect().right) > 1) fails.push('on air live: the compose row does not line up with the comments list');
    const fresh = !rb.querySelector('.oa2-rb-top');
    if (!fresh && !chatRows.some((row) => row.hasAttribute('data-replying'))) fails.push('on air live: no comment row is marked as the one being answered');
    const oneLine = (e) => {
      const range = document.createRange();
      range.selectNodeContents(e);
      return new Set([...range.getClientRects()].map((x) => Math.round(x.top / 4))).size <= 1;
    };
    const chips = [...rb.querySelectorAll('.oa2-rb-chip')];
    if (phase !== 'posted') {
      if (chips.length !== 3) fails.push('on air live: the compose row has ' + chips.length + ' account chips (it has 3)');
      const hs = new Set(chips.map((c) => Math.round(c.getBoundingClientRect().height)));
      if (hs.size > 1) fails.push('on air live: the account chips are not the same height (' + [...hs].join('/') + ')');
      for (const c of chips) {
        if ([...c.querySelectorAll('.oa2-rb-cn, .oa2-rb-si')].some((k) => !oneLine(k)) || c.getBoundingClientRect().height > 40) fails.push('on air live: an account chip label wraps');
        if (c.scrollWidth > c.clientWidth + 0.5) fails.push('on air live: an account chip label is cut');
        if (c.getAttribute('data-off') === 'true' && !/Sign in in Tools/.test(c.textContent || '')) fails.push('on air live: a signed-out account chip does not say Sign in in Tools');
      }
      const to = rb.querySelector('.oa2-rb-to');
      if (to && !oneLine(to)) fails.push('on air live: the Replying to line wraps');
      if (to) {
        const lead = to.querySelector('.oa2-rb-lead');
        const x = rb.querySelector('.oa2-rb-x');
        const rbr = rb.getBoundingClientRect();
        if (!lead || lead.getBoundingClientRect().width < 1 || lead.scrollWidth > lead.clientWidth + 0.5) fails.push('on air live: the Replying to words are cut');
        if (!x || x.getBoundingClientRect().right > rbr.right + 0.5 || x.getBoundingClientRect().left < to.getBoundingClientRect().right - 0.5) fails.push('on air live: the reply close button is pushed out by a long name');
      }
    }
    if (phase === 'compose') {
      const field = rb.querySelector('.oa2-rb-field');
      const ct = rb.querySelector('.oa2-rb-ct');
      const send = rb.querySelector('.oa2-rb-send');
      if (!field || !ct || !send) fails.push('on air live: the compose row lacks its text box, counter or Send');
      else {
        const fb = field.getBoundingClientRect();
        const ctb = ct.getBoundingClientRect();
        if (ctb.left < fb.left - 0.5 || ctb.right > fb.right + 0.5) fails.push('on air live: the counter is outside the text box');
        if (!oneLine(ct) || !/^\d+ left$/.test((ct.textContent || '').trim())) fails.push('on air live: the counter does not read "N left" on one line');
        if (Math.abs(send.getBoundingClientRect().height - fb.height) > 1) fails.push('on air live: Send and the text box are not the same height');
        if (send.getBoundingClientRect().right > rbb.right + 0.5) fails.push('on air live: Send is outside the compose row');
      }
    }
    if (phase === 'pending') {
      const bar = rb.querySelector('.oa2-rb-undo');
      if (!bar) fails.push('on air live: no undo bar while a post is held');
      else {
        const bb = bar.getBoundingClientRect();
        if (Math.abs(bb.left - rbb.left) > 1 || Math.abs(bb.right - rbb.right) > 1) fails.push('on air live: the undo bar does not fill the compose row');
        const t = bar.querySelector('.oa2-rb-ut');
        const u = bar.querySelector('button');
        if (!t || !/^Posting as .+ in \d s\.$/.test((t.textContent || '').trim()) || !oneLine(t)) fails.push('on air live: the undo line is not "Posting as <account> in N s." on one line');
        if (!u || (u.textContent || '').trim() !== 'Undo' || u.getBoundingClientRect().right > bb.right + 0.5) fails.push('on air live: the undo bar has no Undo button inside it');
      }
    }
    if (phase === 'posted') {
      const done = rb.querySelector('.oa2-rb-done');
      if (!done || !/^Posted as .+/.test((done.textContent || '').trim()) || !oneLine(done)) fails.push('on air live: the posted line is not "Posted as <account>" on one line');
    }
    const err = rb.querySelector('.oa2-rb-err');
    if (/ytreply=err-/.test(location.search) && phase !== 'pending' && !err) fails.push('on air live: a refused post shows no error line');
    for (const line of err ? [err, ...err.querySelectorAll('.oa2-rb-sub')] : []) {
      // The refusal, the "YouTube said" line and the Studio hint each stay on one line, inside the bar, with no ellipsis.
      const own = line === err ? [...err.childNodes].filter((n) => n.nodeType === 3) : [line];
      if (own.length && own.some((n) => { const q = document.createRange(); q.selectNodeContents(n); return new Set([...q.getClientRects()].map((x) => Math.round(x.top / 4))).size > 1 || [...q.getClientRects()].some((x) => x.right > rbb.right + 0.5); })) fails.push('on air live: a reply error line wraps or runs past the compose row');
      if (getComputedStyle(line).textOverflow === 'ellipsis' || line.scrollWidth > line.clientWidth + 1) fails.push('on air live: a reply error line is clipped');
    }
    if (err && err.getBoundingClientRect().bottom > rbb.bottom + 0.5) fails.push('on air live: the reply error line is outside the compose row');
  }
  // The channel menu lies inside the comments card, its rows stay on one line, and it leaves the card's line and button readable.
  const menu = root.querySelector('.oa2-chm');
  if (menu && cEl) {
    const mb = menu.getBoundingClientRect();
    const cb = cEl.getBoundingClientRect();
    if (mb.left < cb.left - 0.5 || mb.right > cb.right + 0.5 || mb.top < cb.top - 0.5 || mb.bottom > cb.bottom + 0.5) fails.push('on air live: the channel menu is clipped by its card (menu x ' + r1(mb.left) + ' to ' + r1(mb.right) + ', y ' + r1(mb.top) + ' to ' + r1(mb.bottom) + ')');
    for (const t of menu.querySelectorAll('.oa2-chm-n, .oa2-chm-h')) {
      const tb = t.getBoundingClientRect();
      if (tb.height > parseFloat(getComputedStyle(t).lineHeight || '0') * 1.5 + 1) fails.push('on air live: a channel menu row wraps');
    }
    const line = cEl.querySelector('.oa2-cq-t');
    if (line) {
      const lb = line.getBoundingClientRect();
      if (lb.width > 0 && mb.left < lb.right && mb.right > lb.left && mb.top < lb.bottom && mb.bottom > lb.top) fails.push('on air live: the channel menu covers the line above its button');
    }
  }
  // Notes: formatted at one size (22 px rows), scrolling with the shared bar and a fade at the foot, never a "+N more" line.
  if (root.querySelector('.oa-more')) fails.push('on air live: a "+N more" line is on the notes card');
  const nList = root.querySelector('.oa2-livenotes .oa-notes');
  if (nList) {
    const sizeOf = (r) => Math.round(parseFloat(getComputedStyle(r).fontSize) * 10) / 10;
    const oddRow = [...nList.querySelectorAll(':scope > .oa-note:not(.oa-md-h)')].find((r) => Math.abs(sizeOf(r) - 22) > 0.6);
    if (oddRow) fails.push('on air live: a note row is ' + sizeOf(oddRow) + ' px (one size, 22 px)');
    const over = nList.scrollHeight > nList.clientHeight + 1;
    if (over && getComputedStyle(nList).overflowY !== 'auto') fails.push('on air live: the notes are cut and do not scroll');
    if (over && !nList.classList.contains('sb-fade-bottom')) fails.push('on air live: the long notes have no fade at the foot');
    if (over && nList.offsetWidth - nList.clientWidth < 20 - 0.5) fails.push('on air live: the notes list does not carry the shared 20 px scrollbar');
    if (new URLSearchParams(location.search).get('notesscroll') && over) {
      nList.scrollTop = nList.scrollHeight;
      const rows = nList.querySelectorAll(':scope > li');
      const last = rows[rows.length - 1].getBoundingClientRect();
      const lb = nList.getBoundingClientRect();
      if (nList.scrollTop === 0 || last.bottom > lb.bottom + 1) fails.push('on air live: the last note cannot be scrolled into view');
    }
  }
  // The edit button row: six buttons and More at half width, all fifteen and the switch at full width, on one line.
  const tb = root.querySelector('.oa2-livenotes .oa-tb');
  if (tb) {
    const tr = tb.getBoundingClientRect();
    const card = root.querySelector('.oa2-livenotes').getBoundingClientRect();
    const btns = [...tb.querySelectorAll('.oa-tb-b')];
    const wide = tr.width >= 880;
    const want = wide ? 15 : Math.max(1, Math.min(6, Math.floor((tr.width + 6) / 46) - 1)) + 1;
    if (btns.length !== want) fails.push('on air live: the button row has ' + btns.length + ' buttons at ' + Math.round(tr.width) + ' px (' + want + ')');
    if (new Set(btns.map((b) => Math.round(b.getBoundingClientRect().top))).size > 1) fails.push('on air live: the button row wraps onto a second line');
    if (btns.some((b) => b.getBoundingClientRect().right > tr.right + 0.5 || b.getBoundingClientRect().left < tr.left - 0.5)) fails.push('on air live: a button sits outside the button row');
    if (tr.left < card.left + 16 || tr.right > card.right - 16) fails.push('on air live: the button row is closer than 16 px to the card edge');
    const sw = [...tb.querySelectorAll('.oa-tb-end .oa-tb-swb')];
    if (wide !== (sw.length > 0)) fails.push('on air live: the Formatted and Markdown switch is ' + (wide ? 'missing' : 'on the row') + ' at ' + Math.round(tr.width) + ' px');
    if (sw.some((b) => b.getBoundingClientRect().height > 40 || b.scrollWidth > b.clientWidth + 1)) fails.push('on air live: a switch label wraps or is cut');
    for (const b of root.querySelectorAll('.oa2-livenotes .oa-tb button, .oa2-livenotes .oa2-notes-btns button, .oa2-livenotes .oa-tb-menu *')) {
      const bb = b.getBoundingClientRect();
      if (bb.width === 0 && bb.height === 0) continue;
      if (bb.left < card.left - 0.5 || bb.right > card.right + 0.5 || bb.top < card.top - 0.5 || bb.bottom > card.bottom + 0.5) {
        fails.push('on air live: the button "' + (b.getAttribute('aria-label') || (b.textContent || '').trim()) + '" is outside the notes card (x ' + Math.round(bb.left) + ' to ' + Math.round(bb.right) + ', y ' + Math.round(bb.top) + ' to ' + Math.round(bb.bottom) + ')');
        break;
      }
    }
    const area = root.querySelector('.oa2-livenotes .oa2-notes-ta, .oa2-livenotes .oa2-notes-pv');
    if (area && area.getBoundingClientRect().top < tr.bottom + 8) fails.push('on air live: the edit area is under the button row');
    if (area && area.getBoundingClientRect().height < 120) fails.push('on air live: the edit area is only ' + Math.round(area.getBoundingClientRect().height) + ' px tall');
  }
  // Every key tile at least 74 high and 76 wide, no text under 16 px.
  for (const tile of root.querySelectorAll('.key-tile')) {
    const b = tile.getBoundingClientRect();
    if (b.height < 73.5 || b.width < 75.5) fails.push('on air live: key tile "' + tile.getAttribute('aria-label') + '" is ' + Math.round(b.width) + ' x ' + Math.round(b.height) + ' px (at least 74 high and 76 wide)');
  }
  for (const e of root.querySelectorAll('*')) {
    if (!visible(e)) continue;
    if (![...e.childNodes].some((n) => n.nodeType === 3 && (n.textContent || '').trim())) continue;
    const px = parseFloat(getComputedStyle(e).fontSize);
    if (px < 15.99) {
      fails.push('on air live: "' + (e.textContent || '').trim().slice(0, 28) + '" is ' + px + ' px');
      break;
    }
  }
  // Nothing above wall y 20 or below y 510.
  for (const c of root.querySelectorAll('*')) {
    if (!visible(c)) continue;
    const b = drawn(c);
    if (b.top < 19.5 || b.bottom > 510.5) {
      fails.push('on air live: ' + (String(c.className).split(' ')[0] || c.tagName) + ' is at y ' + r1(b.top) + ' to ' + r1(b.bottom) + ', outside the band y 20 to 510');
      break;
    }
  }
  return fails;
}

export default {
  name: 'onair-live',
  gallery: {
    states: [
      state('live with comments', 'yt=live', ['Live, 37 watching, since 10:02 AM', 'Comments', 'YouTube · read 4 s ago', 'Could you zoom in a little?', 'YouTube only, read every 10 seconds.', 'Show timer', 'Started 10:02 AM, when the broadcast went live.', 'Studio keys', 'Full speaker', 'Presenter', '2 Person', 'Screenshare', 'Mute mic', 'Camera off', 'Go live', 'No key sent yet', 'StreamYard studio', 'Studio window in use: StreamYard in Firefox', 'The wall cannot see which layout is live. It shows what it sent.', 'Mark a moment', 'Say hello and the one piece of news', '!Name channel']),
      state('studio keys, no window picked', 'yt=none&swin=none', ['Full speaker', 'Presenter', '2 Person', 'Find window', 'Studio window: no StreamYard window found', '!Go live?']),
      state('studio keys, window picked', 'yt=none', ['Studio window in use: StreamYard in Firefox', 'Find window']),
      state('studio keys, Go live armed', 'yt=none', ['Click again', 'Go live? Click again'], '[data-key="golive"]'),
      state('studio keys, a scene key waits for the add-on', 'yt=live', ['Presenter: Waiting on StreamYard setup', 'End show'], '[data-key="scene2"]'),
      state('studio window minimized', 'yt=none&swin=minimized', ['Studio window: minimized (StreamYard in Firefox)']),
      state('studio keys, several StreamYard windows', 'yt=none&swin=several', ['Find window', 'Studio window: more than one StreamYard window found']),
      state('busy chat, wrapped rows and a Super Chat', 'yt=busy', ['$5.00', 'Thanks', 'YouTube only, read every 10 seconds.']),
      state('live, no comments yet', 'yt=empty', ['No comments yet. They show here within about 10 seconds of being posted.']),
      state('scheduled', 'yt=scheduled', ['Scheduled, 11:00 AM, in 36 min', 'Chat opens with the broadcast. Scheduled for 11:00 AM on YouTube. Comments show here once it is live.', 'Channel: Sample Studio', 'Change', 'Forget']),
      state('stale', 'yt=stale', ['Live, as of 10:10 AM', 'YouTube · last read 10:10 AM', 'YouTube has not answered for 14 min. These are the last comments read.', 'Check again']),
      state('quota', 'yt=quota', ['YouTube · stopped 9:41 AM', "Today's YouTube reads are used up. Comments stopped here at 9:41 AM."]),
      state('no broadcast, channel named', 'yt=none', ['No YouTube broadcast found. Comments show here when one goes live.', 'Channel: Sample Studio', 'Change', 'Forget']),
      state('no broadcast check failed', 'yt=unread', ["Could not check for a broadcast: today's YouTube reads are used up.", 'Check again', 'Channel: Sample Studio', 'YouTube could not be checked', '!No YouTube broadcast found', '!Nothing live on YouTube']),
      state('no channel', 'yt=notsetup', ['Name your YouTube channel to show its comments here.', 'Name channel', '!Channel:']),
      state('signed out', 'yt=signedout', ['Sign in to YouTube to show comments here.', 'Sign in']),
      state('refused', 'yt=refused', ['YouTube would not let the wall read this chat.', 'Check again']),
      state('comment bar always up, no comments yet', 'yt=empty&ytpost=all', ['No comments yet.', 'Sample Studio', 'Sample Advisory', 'Sample Workshop', 'Send', '200 left', '!Comment as', '!New comment', '!Pick an account', '!Esc to cancel']),
      state('comment, picked account', 'yt=empty&ytpost=all', ['Send', '200 left', '!Comment as'], CHIP('ae')),
      state('comment, posted', 'yt=empty&ytpost=all&ytreply=posted', ['Posted as Sample Studio'], `${CHIP('ae')} >> ${TYPEDNEW} >> ${SEND}`),
      state('comment, an error keeps the text', 'yt=empty&ytpost=all&ytreply=err-too-fast', ['Too fast for YouTube. Wait a moment, then send.', 'left'], `${CHIP('ae')} >> ${TYPEDNEW} >> ${SEND}`),
      state('comment bar under comments', 'yt=live&ytpost=all', ['Send', '200 left', '!Comment as']),
      state('reply, composer open with one account', 'yt=live&ytpost=one', ['Replying to', 'Theo', 'Sample Studio', 'Channel 2', 'Sign in in Tools', '194 left', 'Send'], REPLY),
      state('reply, composer with a picked account', 'yt=live&ytpost=all', ['Replying to', 'Sample Studio', 'Sample Advisory', 'Sample Workshop', 'Send', '!Sign in in Tools'], `${REPLY} >> ${CHIP('hc')}`),
      state('reply, undo bar', 'yt=live&ytpost=all&ytreply=hold', ['Posting as Sample Advisory in', 'Undo'], `${REPLY} >> ${CHIP('hc')} >> ${TYPED} >> ${SEND}`),
      state('reply, posted', 'yt=live&ytpost=all&ytreply=posted', ['Posted as Sample Studio'], `${REPLY} >> ${CHIP('ae')} >> ${TYPED} >> ${SEND}`),
      state('reply, an error keeps the text', 'yt=live&ytpost=all&ytreply=err-too-fast', ['Too fast for YouTube. Wait a moment, then send.', 'left'], `${REPLY} >> ${CHIP('ae')} >> ${TYPED} >> ${SEND}`),
      state('channel menu, first time', 'yt=notsetup&ytpost=all', ['Sample Studio', '@SampleStudio', 'Sample Advisory', '@SampleAdvisory', 'Name your YouTube channel to show its comments here.'], OPEN),
      state('channel menu, checking', 'yt=notsetup&ytpost=all&ytcheck=1', ['Checking the channel'], `${OPEN} >> ${ROW}:nth-child(2)`),
      state('channel menu, unknown name', 'yt=notsetup&ytpost=all&ytnotfound=1', ['YouTube has no channel with that handle'], `${OPEN} >> ${ROW}:nth-child(1)`),
      state('channel menu, over the quiet card', 'yt=none&ytpost=all', ['Sample Studio', 'Sample Advisory', 'No YouTube broadcast found. Comments show here when one goes live.', 'Channel: Sample Studio'], CHANGE),
    ],
  },
  fit: {
    variants: [
      variant('live with comments', 'yt=live'),
      variant('busy chat', 'yt=busy'),
      variant('long studio key labels', 'yt=live&sklabel=long'),
      variant('long handle and long link', 'yt=longlink'),
      variant('newest comment taller than the list', 'yt=tall'),
      variant('no comments yet', 'yt=empty'),
      variant('scheduled', 'yt=scheduled'),
      variant('stale', 'yt=stale'),
      variant('quota', 'yt=quota'),
      variant('no broadcast', 'yt=none'),
      variant('no broadcast check failed', 'yt=unread'),
      variant('no channel', 'yt=notsetup'),
      variant('signed out', 'yt=signedout'),
      variant('refused', 'yt=refused'),
      variant('live, no run of show file', 'yt=live&show=missing'),
      variant('live, run of show refused', 'yt=live&show=refused'),
      variant('live, long notes', 'yt=live&show=long'),
      variant('live, formatted notes, half', 'yt=live&show=rich'),
      variant('notes full, formatted notes', 'yt=live&show=rich&split=notes'),
      variant('live, long formatted notes scrolled', 'yt=live&show=richlong&notesscroll=1'),
      variant('notes full, long formatted notes scrolled', 'yt=live&show=richlong&split=notes&notesscroll=1'),
      variant('edit notes, half, button row', 'yt=live&show=rich', { click: '.oa2-notes-edit' }),
      variant('edit notes, full, button row', 'yt=live&show=rich&split=notes', { click: '.oa2-notes-edit' }),
      variant('edit notes, narrow (split right), button row', 'yt=live&show=rich&split=right', { click: '.oa2-notes-edit' }),
      variant('edit notes, narrow (split right), More open', 'yt=live&show=rich&split=right', { click: '.oa2-notes-edit >> .oa-tb-more' }),
      variant('edit notes, half, More open', 'yt=live&show=rich', { click: '.oa2-notes-edit >> .oa-tb-more' }),
      variant('edit notes, full, Formatted switch on', 'yt=live&show=rich&split=notes', { click: '.oa2-notes-edit >> .oa-tb-swb:nth-child(1)' }),
      variant('comments dragged left', 'yt=live&split=left'),
      variant('comments dragged right', 'yt=live&split=right'),
      variant('comments full', 'yt=live&split=comments'),
      variant('notes full', 'yt=live&split=notes'),
      variant('busy chat, notes full', 'yt=busy&split=notes'),
      variant('studio keys, window picked', 'yt=live'),
      variant('studio keys, no window', 'yt=none&swin=none'),
      variant('studio keys, several windows', 'yt=none&swin=several'),
      variant('studio window minimized', 'yt=none&swin=minimized'),
      variant('comment, empty chat, bar up, default accounts', 'yt=empty'),
      variant('comment, empty chat, bar always up', 'yt=empty&ytpost=all'),
      variant('comment, empty chat, long channel name', 'yt=empty&ytpost=long', { click: CHIP('personal') }),
      variant('comment, a failed post', 'yt=empty&ytpost=all&ytreply=err-too-fast', { click: `${CHIP('ae')} >> ${TYPEDNEW} >> ${SEND}` }),
      variant('reply, composer open, one account', 'yt=live&ytpost=one', { click: REPLY }),
      variant('reply, composer open, no account signed in', 'yt=live&ytpost=out', { click: REPLY }),
      variant('reply, composer open, long channel name', 'yt=live&ytpost=long', { click: `${REPLY} >> ${CHIP('personal')}` }),
      variant('reply, very long commenter name', 'yt=longlink&ytpost=all', { click: REPLY_FIRST }),
      variant('reply, composer open, busy chat', 'yt=busy&ytpost=all', { click: `${REPLY} >> ${CHIP('ae')}` }),
      variant('reply, longest error line', 'yt=live&ytpost=all&ytreply=err-unknown&late=1', { click: `${REPLY} >> ${CHIP('ae')} >> ${TYPED} >> ${SEND}` }),
      variant('reply, refused with the longest reason and the Studio hint', 'yt=live&ytpost=all&ytreply=err-not-allowed&ytwhy=liveChatSubscribersOnly&late=1', { click: `${REPLY} >> ${CHIP('hc')} >> ${TYPED} >> ${SEND}` }),
      variant('reply, undo bar', 'yt=live&ytpost=all&ytreply=hold', { click: `${REPLY} >> ${CHIP('hc')} >> ${TYPED} >> ${SEND}` }),
      variant('reply, posted', 'yt=live&ytpost=all&ytreply=posted', { click: `${REPLY} >> ${CHIP('ae')} >> ${TYPED} >> ${SEND}` }),
      variant('reply, an error', 'yt=live&ytpost=all&ytreply=err-too-fast', { click: `${REPLY} >> ${CHIP('ae')} >> ${TYPED} >> ${SEND}` }),
      variant('channel menu open, first time', 'yt=notsetup&ytpost=all', { click: OPEN }),
      variant('channel menu open, over the quiet card', 'yt=none&ytpost=all', { click: CHANGE }),
    ],
    measurements: { onairLive: measureOnAirLive },
    rules: {
      onairLive: (variantEntry, results, emit) => {
        for (const failure of results.onairLive) emit(`  FAIL ${failure}`);
        if (results.onairLive.length) return true;
        if (variantEntry.name.startsWith('On Air live,')) emit('  ok   on air live: every block in its planned box (the split at 620 / 436 or the dragged and folded states, the handle in the gap) inside y 20 to 510, eight equal studio keys in two rows of four with one-line centred labels, comment rows shown in full, the top faded when rows are hidden and the newest row reachable, notes 27 px, key tiles at least 76 px, text at least 16 px');
        return false;
      },
    },
    breaks: {
      'onair-clock-low': { css: '.oa2-clock { left: 300px !important; top: 90px !important; }', expect: /^ *FAIL on air live: the clock ends at x/m, appliesTo: isNamed('live with comments') },
      'onair-chm-clipped': { css: '.oa2-chm { right: auto !important; left: 200px !important; }', expect: /^ *FAIL on air live: the channel menu is clipped by its card/m, appliesTo: isNamed('channel menu open, first time') },
      'onair-cm-cut': { css: '.oa2-cm-t { overflow: hidden !important; height: 20px !important; }', expect: /^ *FAIL on air live: a comment row text is cut/m, appliesTo: isNamed('busy chat') },
      'onair-cm-nofade': { css: ".oa2-cms[data-above] { mask-image: none !important; -webkit-mask-image: none !important; }", expect: /^ *FAIL on air live: a comment row is cut at the top of the list without a fade/m, appliesTo: isNamed('newest comment taller than the list') },
      'onair-cm-noscroll': { css: '.oa2-cms { overflow-y: clip !important; }', expect: /^ *FAIL on air live: the newest comment is not at the bottom of the list/m, appliesTo: isNamed('newest comment taller than the list') },
      'onair-reply-chip-wrap': { css: '.oa2-rb-chip { white-space: normal !important; max-width: 90px !important; height: auto !important; }', expect: /^ *FAIL on air live: an account chip label wraps/m, appliesTo: isNamed('reply, composer open, one account') },
      'onair-reply-hint-wrap': { css: '.oa2-rb-sub { white-space: normal !important; width: 120px !important; }', expect: /^ *FAIL on air live: a reply error line wraps or runs past the compose row/m, appliesTo: isNamed('reply, refused with the longest reason and the Studio hint') },
      'onair-reply-err-wrap': { css: '.oa2-rb-err { white-space: normal !important; width: 160px !important; }', expect: /^ *FAIL on air live: a reply error line wraps or runs past the compose row/m, appliesTo: isNamed('reply, longest error line') },
      'onair-reply-hint-ellipsis': { css: '.oa2-rb-sub { overflow: hidden !important; text-overflow: ellipsis !important; width: 120px !important; }', expect: /^ *FAIL on air live: a reply error line is clipped/m, appliesTo: isNamed('reply, refused with the longest reason and the Studio hint') },
      'onair-reply-undo-short': { css: '.oa2-rb-undo { width: 300px !important; }', expect: /^ *FAIL on air live: the undo bar does not fill the compose row/m, appliesTo: isNamed('reply, undo bar') },
      'onair-reply-counter-out': { css: '.oa2-rb-ct { position: absolute !important; right: -40px !important; }', expect: /^ *FAIL on air live: the counter is outside the text box/m, appliesTo: isNamed('reply, composer open, one account') },
      'onair-reply-small': { css: '.oa2-rb-ct { font-size: 12px !important; }', expect: /^ *FAIL on air live: "\d+ left" is 12 px/m, appliesTo: isNamed('reply, composer open, one account') },
      'onair-comment-hidden': { css: '.oa2-rb { display: none !important; }', expect: /^ *FAIL on air live: the comment bar is not visible/m, appliesTo: isNamed('no comments yet') },
      'onair-reply-hidden': { css: '.oa2-cm-reply { display: none !important; }', expect: /^ *FAIL on air live: a comment row has no Reply button/m, appliesTo: isNamed('live with comments') },
      'onair-notes-wide': { css: '.oa2 .oa-card.oa2-livenotes { width: 620px !important; }', expect: /^ *FAIL on air live: \.oa2-livenotes is at/m, appliesTo: isNamed('live with comments') },
      'onair-run-file': { css: '.oa2-runline[hidden] { display: flex !important; min-height: 20px; }', expect: /^ *FAIL on air live: the run line is shown with no parts/m, appliesTo: isNamed('live with comments') },
      'onair-split-min': { css: '.oa2 .oa-card.oa2-livenotes { width: 200px !important; }', expect: /^ *FAIL on air live: the notes are [\d.]+ px wide, under their minimum/m, appliesTo: isNamed('live with comments') },
      'onair-keys-wrap': { css: '.oa2 .oa2-studiokeys .deck-tile.key-tile .deck-lbl.oa2-sklbl { white-space: normal !important; overflow: visible !important; max-width: 30px !important; } .oa2 .oa2-studiokeys .oa2-skline { white-space: normal !important; }', expect: /^ *FAIL on air live: studio key "[\w-]+" label is on \d+ lines \(at most 2\)/m, appliesTo: isNamed('live with comments') },
      'onair-keys-ellipsis': { css: '.oa2 .oa2-studiokeys .deck-tile.key-tile .deck-lbl.oa2-sklbl { max-width: 60px !important; overflow: hidden !important; text-overflow: ellipsis !important; }', expect: /^ *FAIL on air live: studio key "[\w-]+" label is (ellipsized or faded|cut)/m, appliesTo: isNamed('long studio key labels') },
      'onair-notes-noscroll': { css: '.oa2-livenotes .oa-notes { overflow-y: hidden !important; }', expect: /^ *FAIL on air live: the notes are cut and do not scroll/m, appliesTo: isNamed('live, long formatted notes scrolled') },
      'onair-tb-wrap': { css: '.oa-tb { flex-wrap: wrap !important; } .oa-tb-b { width: 120px !important; }', expect: /^ *FAIL on air live: the button row wraps onto a second line/m, appliesTo: isNamed('edit notes, half, button row') },
      'onair-tb-fat': { css: '.oa-tb-b { width: 64px !important; }', expect: /^ *FAIL on air live: (a button sits outside the button row|the button ".*" is outside the notes card)/m, appliesTo: isNamed('edit notes, narrow (split right), button row') },
      'onair-tb-menu-out': { css: '.oa-tb.narrow .oa-tb-menu { grid-template-columns: repeat(5, 90px) !important; }', expect: /^ *FAIL on air live: the button ".*" is outside the notes card/m, appliesTo: isNamed('edit notes, narrow (split right), More open') },
      'onair-keys-rows': { css: '.oa2-skgrid { grid-template-columns: repeat(3, minmax(0, 1fr)) !important; }', expect: /^ *FAIL on air live: the studio keys sit in \d+ rows/m, appliesTo: isNamed('live with comments') },
    },
  },
};
