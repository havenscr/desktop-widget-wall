// Unwind's idle player when the last thing played was the wall's own video: its words after a restart,
// and that a raw source id is never on screen in any Listen state that can name it.

const AT = encodeURIComponent('2026-11-11T22:30:00-08:00');
const base = (knobs) => `hz=unwind&at=${AT}&clock=review&weather=ok&watch=mock&wlist=three&${/wtab=/.test(knobs) ? '' : 'wtab=listen&'}${knobs}`;
const NAME = 'msedgewebview2';
const STATES = [
  ['restart, item known', 'media=none&wlastown=known', ['Last played on the wall', 'Night drive mix', 'Play again', '!msedgewebview2']],
  ['restart, item unknown', 'media=none&wlastown=unknown', ['Last played on the wall', 'Pick it in Watch to play again', '!Play again', '!msedgewebview2']],
  ['restart, session kept, stores empty', 'media=restartsession&wlastown=session', ['Last played on the wall', 'Night drive mix', 'Play again', '!msedgewebview2']],
  ['restart, other sound, item known', 'media=none&wlastown=alert', ['Last played on the wall', 'Night drive mix', 'Play again', '!Alert chime', '!msedgewebview2']],
  ['playing in Watch', 'wplay=0&media=watchown', ['Playing in Watch', '!msedgewebview2']],
  ['web app playing', 'media=webapp', ['an app on this PC', 'Harbor Radio', '!com-example']],
  ['web app, Spotify confirms the song', 'media=webapp&spotifymatch=webapp', ['Spotify', 'Harbor Radio', '!an app on this PC', '!com-example']],
  ['web app at rest', 'media=webappstopped', ['Last played on an app on this PC', 'Harbor Radio', '!com-example']],
  ['another web view app', 'media=webview', ['Last played on an app on this PC', '!msedgewebview2']],
  ['restart, search item', 'media=none&wlastown=search', ['Last played on the wall', 'Harbor walk at dusk', 'Resume', '!Pick it in Watch to play again', '!msedgewebview2']],
  ['Watch tab, resume', 'media=none&wlastown=search&wtab=watch', ['!Nothing on', 'Harbor walk at dusk', 'Resume from 12:34', 'Play first saved', 'First saved: Night drive mix']],
  ['Watch tab, resume, long title', 'media=none&wlastown=search&wlongtitle=1&wtab=watch', ['!Nothing on', 'Resume from 12:34']],
  ['last played in Watch', 'wlast=one&media=watchstopped', ['Last played in Watch', '!msedgewebview2']],
];
const V = (n) => `Last played, ${n}`;

// Runs in the page: the visible text, aria labels and titles of the whole page must not hold the web view's name.
function measureWebview() {
  if (!new URLSearchParams(location.search).get('wvcheck')) return { hits: [] };
  const hits = [];
  const seen = (text, where) => { if (/msedgewebview2|\bcom[-.][a-z0-9][a-z0-9.-]*\d/i.test(text || '')) hits.push(where + ': ' + String(text).slice(0, 60)); };
  seen(document.body.innerText, 'text');
  // A raw id: the web view's process name, or an app id of the shape a browser gives an installed web app (com-, then letters and digits).
  // Text a stylesheet draws (generated content) is on screen too.
  for (const e of document.querySelectorAll('*')) {
    for (const pseudo of ['::before', '::after']) seen(getComputedStyle(e, pseudo).content, pseudo + ' content');
  }
  for (const e of document.querySelectorAll('[aria-label], [title]')) {
    seen(e.getAttribute('aria-label'), 'aria-label');
    seen(e.getAttribute('title'), 'title');
  }
  return { hits };
}

// Runs in the page: on the Watch tab the remembered title (the heading) and both buttons' full text must show whole: no
// ellipsis, no clipped box, nothing past its row. A missing Resume button is reported as such.
function measureResume() {
  const btn = document.querySelector('.w-resume');
  if (!btn) return { present: false, cut: [] };
  const cut = [];
  const row = btn.parentElement.getBoundingClientRect();
  const whole = (el, name) => {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    if (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1) cut.push(name + ' is clipped');
    if (cs.textOverflow === 'ellipsis' || el.querySelector('.u-ell')) cut.push(name + ' has an ellipsis');
    if (el.getAttribute('data-cut')) cut.push(name + ' is faded out');
    if (r.right > row.right + 1) cut.push(name + ' is past its row');
  };
  const title = document.querySelector('.w-now .w-rs-title');
  if (!title) cut.push('the remembered title is not the heading');
  else {
    whole(title, 'the heading title');
    if (parseFloat(getComputedStyle(title).fontSize) < 16) cut.push('the heading title is under 16 px');
  }
  whole(btn, 'the Resume button');
  const second = document.querySelector('.w-start-2');
  if (second) whole(second, 'the Play first saved button');
  const first = document.querySelector('.w-now .w-first');
  if (first) whole(first, 'the first saved title');
  return { present: true, cut };
}

// Runs in the page: in Listen everything in the player's button row sits on the middle line of the Play button.
function measureRowLine() {
  const big = document.querySelector('.u-listen .u-transport .u-rd.big');
  if (!big) return { present: false, off: [] };
  const mid = (el) => { const r = el.getBoundingClientRect(); return r.top + r.height / 2; };
  const off = [];
  for (const el of big.parentElement.children) {
    if (!el.getClientRects().length) continue;
    const d = mid(el) - mid(big);
    if (Math.abs(d) > 1) off.push(`${(el.getAttribute('aria-label') || el.textContent || el.className).trim().slice(0, 40)} by ${d.toFixed(1)} px`);
  }
  // The labelled button itself, wherever it is: shown, in that row, and beside Play.
  const again = document.querySelector('.u-listen .u-again');
  const inRow = !!again && again.parentElement === big.parentElement && again.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  return { present: true, off, again: inRow };
}
/** The Listen states whose words include Resume or Play again: that button must be there. */
const AGAIN_STATES = new Set(STATES.filter(([, k, words]) => !/wtab=watch/.test(k) && words.some((w) => w === 'Resume' || w === 'Play again')).map(([n]) => V(n)));

export default {
  name: 'last-played-wall',
  gallery: { states: STATES.filter((st) => /restart|web app/.test(st[0])).map(([n, k, expect]) => ({ screen: 'unwind', name: `listen: last played on the wall, ${n}`, query: base(k), custom: true, expect })) },
  fit: {
    variants: STATES.map(([n, k]) => ({ name: V(n), q: `?${base(k)}&wvcheck=1`, checks: [/wtab=watch/.test(k) ? '.w-panel' : '.u-player'] })),
    measurements: { webviewName: measureWebview, resume: measureResume, rowLine: measureRowLine },
    rules: {
      rowLine: (variant, results, emit) => {
        if (!/wtab=listen/.test(variant.q)) return false;
        if (!results.rowLine.present) { emit(`  FAIL last played: the Play button is missing in Listen`); return true; }
        if (AGAIN_STATES.has(variant.name) && !results.rowLine.again) { emit(`  FAIL last played: the Resume or Play again button is not in the row of Play`); return true; }
        if (!results.rowLine.off.length) { emit(`  ok   last played: the buttons beside Play are on its middle line`); return false; }
        for (const o of results.rowLine.off) emit(`  FAIL last played: off the middle line of Play (${o})`);
        return true;
      },
      resume: (variant, results, emit) => {
        if (!/wtab=watch/.test(variant.q) || !/wlastown=search/.test(variant.q)) return false;
        if (!results.resume.present) { emit(`  FAIL last played: the Resume button is missing on the Watch tab`); return true; }
        if (!results.resume.cut.length) { emit(`  ok   last played: the title and both buttons show whole`); return false; }
        for (const c of results.resume.cut) emit(`  FAIL last played: the Resume label is cut (${c})`);
        return true;
      },
      webviewName: (variant, results, emit) => {
        if (!/[?&]wvcheck=1\b/.test(variant.q)) return false;
        const { hits } = results.webviewName;
        if (!hits.length) { emit(`  ok   last played: a raw source id is nowhere on screen`); return false; }
        for (const h of hits) emit(`  FAIL last played: a raw source id is shown (${h})`);
        return true;
      },
    },
    breaks: {
      'resume-high': {
        css: '.u-listen .u-again { align-self: flex-start !important; }',
        expect: /^ *FAIL last played: off the middle line of Play \(Resume/m,
        appliesTo: (variant) => variant.name === V('restart, search item'),
      },
      'resume-gone': {
        css: '.u-listen .u-again { display: none !important; }',
        expect: /^ *FAIL last played: the Resume or Play again button is not in the row of Play/m,
        appliesTo: (variant) => variant.name === V('restart, search item'),
      },
      'resume-cut': {
        css: '.w-resume { max-width: 60px !important; overflow: hidden !important; text-overflow: ellipsis !important; }',
        expect: /^ *FAIL last played: the Resume label is cut/m,
        appliesTo: (variant) => variant.name === V('Watch tab, resume, long title'),
      },
      'webview-name': {
        css: `.u-player .u-k::after { content: "${NAME}" !important; }`,
        expect: /^ *FAIL last played: a raw source id is shown/m,
        appliesTo: (variant) => variant.name === V('restart, item known'),
      },
      'web-app-id': {
        css: '.u-player .u-k::after { content: "com-example-radio7f3a2" !important; }',
        expect: /^ *FAIL last played: a raw source id is shown/m,
        appliesTo: (variant) => variant.name === V('web app playing'),
      },
    },
  },
};
