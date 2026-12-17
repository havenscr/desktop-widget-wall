// Real-Chromium check of the On Air reply composer focus: after a keyboard send, focus lands on the row's Reply button once
// "Posted as" closes, unless the user clicked away (stays on body) or tabbed to another control (stays there).
// Usage: node scripts/checks/reply-focus.mjs [baseUrl]   (vite on 5190 by default; PW_CORE, the path of playwright-core, is required; WALL_CHROME overrides the browser path)
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const PW = process.env.PW_CORE;
if (!PW) throw new Error('Set PW_CORE to the path of playwright-core.');
const CHROME = process.env.WALL_CHROME || `${process.env.HOME}/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome`;
const { chromium } = require(PW);
const base = process.argv[2] || 'http://localhost:5190';
const at = encodeURIComponent('2026-11-11T10:24:00-08:00');
const url = `${base}/?hz=onair&at=${at}&clock=review&weather=ok&screen=onair&oamode=live&show=typical&marks=2&yt=live&ytpost=all&ytreply=posted`;
const REPLY = '.oa2-cms .oa2-cm:last-child .oa2-cm-reply';
const OTHER = '.oa2-cms .oa2-cm:first-child .oa2-cm-reply';
const describe = () => {
  const a = document.activeElement;
  return { tag: a.tagName, cls: a.className && String(a.className), reply: a.dataset ? (a.dataset.replyId ?? null) : null, aria: a.getAttribute('aria-label') };
};

async function run(name, after) {
  const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ viewport: { width: 2560, height: 720 } });
    const logs = [];
    page.on('console', (m) => m.text().startsWith('RF ') && logs.push(m.text()));
    await page.goto(url);
    await page.waitForSelector(REPLY, { state: 'attached' });
    await page.evaluate(() => {
      document.addEventListener('focusout', (e) => console.log('RF focusout ' + (e.target.className || e.target.tagName) + ' -> ' + (e.relatedTarget ? e.relatedTarget.className : 'null')), true);
    });
    const replyId = await page.$eval(REPLY, (b) => b.dataset.replyId);
    // Keyboard path: focus the Reply button, Enter, arrows pick an account, type, Enter sends.
    await page.focus(REPLY);
    await page.keyboard.press('Enter');
    await page.waitForSelector('.oa2-rb-chip[data-chip="ae"]');
    await page.focus('.oa2-rb-chip[data-chip="ae"]');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowLeft');
    await page.focus('.oa2-rb-text');
    await page.keyboard.type('@Theo thank you');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.oa2-rb-done', { timeout: 8000 });
    const during = await page.evaluate(describe);
    const extra = (await after(page, replyId)) || {};
    await page.waitForSelector('.oa2-rb', { state: 'detached', timeout: 8000 });
    await page.waitForTimeout(300);
    const end = await page.evaluate(describe);
    return { name, replyId, during, end, logs, ...extra };
  } finally {
    await browser.close();
  }
}

const results = [];
results.push(await run('keyboard', async () => {}));
results.push(await run('click empty space', async (p) => {
  // Click only a point that is the page background (body, html or a known background canvas), never a control.
  for (const [x, y] of [[5, 5], [2550, 5], [5, 715], [2550, 715], [1280, 5]]) {
    const hit = await p.evaluate(([px, py]) => {
      const e = document.elementFromPoint(px, py);
      return e && (e === document.body || e === document.documentElement || e.tagName === 'CANVAS') ? e.tagName : null;
    }, [x, y]);
    if (hit) { await p.mouse.click(x, y); return { clicked: [x, y, hit] }; }
  }
  throw new Error('no empty background point found');
}));
results.push(await run('tab to another control', async (p, id) => {
  // Move focus to a known control (another row's Reply button) explicitly, not by Tab order.
  const otherId = await p.$eval(OTHER, (b) => b.dataset.replyId);
  if (otherId === id) throw new Error('other control is the originating row');
  await p.focus(OTHER);
  return { otherId };
}));
let fail = 0;
for (const r of results) {
  console.log(JSON.stringify(r));
  const duringOk = r.during.cls && r.during.cls.includes('oa2-rb-done');
  const ok = duringOk && (r.name === 'keyboard' ? (r.end.cls || '').includes('oa2-cm-reply') && r.end.reply === r.replyId
    : r.name === 'click empty space' ? r.end.tag === 'BODY'
    : r.end.reply === r.otherId && (r.end.cls || '').includes('oa2-cm-reply'));
  console.log((ok ? 'PASS ' : 'FAIL ') + r.name);
  if (!ok) fail++;
}
process.exit(fail ? 1 : 0);
