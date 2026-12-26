// The Keyboard page in Tools: its four tabs fit the drawer without a scroll for the look and the music effect with the most
// settings, nothing in it is cut, and the ninth rail entry still ends inside the drawer. The shared Tools checks in
// fit-check.mjs (text 16 px or more, the drawer's bottom edge) run on every `tools=` variant here too.
const at = encodeURIComponent('2026-11-11T10:24:00-08:00');
const Q = (knobs) => `?hz=work&at=${at}&clock=review&weather=ok&agents=3&kb=on&tools=keyboard${knobs}`;
const TAB = (id) => `#kb-tab-${id}`;
const v = (name, knobs, tab) => ({ name: `Keyboard page, ${name}`, q: Q(knobs), viewportOnly: true, checks: ['.tools-drawer', '.kb-page', '.kb-tabpanel'], ...(tab && { click: TAB(tab) }) });

// Runs in the page.
function measureKeyboardPage() {
  const page = document.querySelector('.kb-page');
  const body = document.querySelector('.tools-body');
  if (!page || !body || page.getClientRects().length === 0) return { found: false };
  const p = page.getBoundingClientRect();
  const seen = [...page.querySelectorAll('button, input, span, p, label')].filter((e) => e.getClientRects().length > 0 && getComputedStyle(e).position !== 'absolute' && !e.closest('.kb-egg .ls-label'));
  const name = (e) => (e.getAttribute('aria-label') || e.textContent || e.tagName).trim().slice(0, 24);
  const cut = seen.filter((e) => e.tagName !== 'INPUT' && e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 1).map(name);
  const outside = seen.filter((e) => { const r = e.getBoundingClientRect(); return r.left < p.left - 0.5 || r.right > p.right + 0.5; }).map(name);
  const pause = page.querySelector('.kb-pause')?.getBoundingClientRect();
  return { found: true, over: body.scrollHeight - body.clientHeight, cut, outside, pauseCut: !!pause && pause.top < body.getBoundingClientRect().top - 0.5, tabs: document.querySelectorAll('.tools-tab').length };
}

const G = (name, knobs, expect, tab) => ({ screen: 'work', name: `keyboard page: ${name}`, query: Q(knobs).slice(1), custom: true, expect, ...(tab && { actions: TAB(tab) }) });

export default {
  name: 'keyboard-page',
  gallery: {
    states: [
      G('Look', '&kblook=rain', ['Pixel rain', 'Synthwave', 'Amount of rain', 'Speed', 'Pause for Launcher']),
      G('Music', '&kbmusic=muncher', ['Follow the beat', 'Snare', 'Ghosts'], 'music'),
      G('Key effects', '', ['Backspace heat', 'Secret code', 'plays Arcade chase once'], 'keys'),
      G('Whole board', '', ['Brightness', 'Light or dark', 'Color depth'], 'board'),
      G('a light program from before the page', '&kbhits=none', ['Pixel rain', 'Speed', '!Synthwave']),
      { ...G('the light program is not running', '', ['The keyboard light program is not running.']), query: Q('').replace('kb=on', 'kb=down').slice(1) },
    ],
  },
  fit: {
    variants: [
      v('Look with the most settings', '&kblook=rain'),
      v('Look with three colors', '&kblook=arcade'),
      v('Music with the most settings', '&kbmusic=muncher', 'music'),
      v('Key effects', '', 'keys'),
      v('Whole board', '', 'board'),
    ],
    measurements: { keyboardPage: measureKeyboardPage },
    rules: {
      keyboardPage: (variant, results, emit) => {
        if (!variant.name.startsWith('Keyboard page, ')) return false;
        const m = results.keyboardPage;
        const fails = [];
        if (!m?.found) fails.push('the page does not show');
        else {
          if (m.over > 1) fails.push(`${m.over} px taller than the drawer body`);
          if (m.cut.length) fails.push(`cut: ${m.cut.join(', ')}`);
          if (m.outside.length) fails.push(`outside the page: ${m.outside.join(', ')}`);
          if (m.pauseCut) fails.push('the pause button is cut at the top');
          if (m.tabs !== 9) fails.push(`${m.tabs} rail entries, expected 9`);
        }
        for (const f of fails) emit(`  FAIL keyboard page: ${f}`);
        if (!fails.length) emit('  ok   keyboard page: fits the drawer without a scroll, nothing cut');
        return fails.length > 0;
      },
    },
    breaks: {
      'keyboard-page-tall': {
        css: '.kb-page .kb-board { height: 190px !important; }',
        expect: /^ *FAIL keyboard page: \d+ px taller than the drawer body/m,
        appliesTo: (variant) => variant.name === 'Keyboard page, Look with the most settings',
      },
    },
  },
};
