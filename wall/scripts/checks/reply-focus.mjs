// Real-Chromium check of the On Air reply composer focus: after a keyboard send, focus lands on the row's Reply button once
// "Posted as" closes, unless the user clicked away (stays on body) or tabbed to another control (stays there).
// Usage: node scripts/checks/reply-focus.mjs [baseUrl]   (vite on 5190 by default; PW and CHROME env override the paths)
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const PW = process.env.PW || '/home/reid/research-discovery/node_modules/playwright-core';
const CHROME = process.env.CHROME || `${process.env.HOME}/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome`;
const { chromium } = require(PW);
const base = process.argv[2] || 'http://localhost:5190';
const at = encodeURIComponent('2026-11-11T10:24:00-08:00');
const url = `${base}/?hz=onair&at=${at}&clock=review&weather=ok&screen=onair&oamode=live&show=typical&marks=2&yt=live&ytpost=all&ytreply=posted`;
const REPLY = '.oa2-cms .oa2-cm:last-child .oa2-cm-reply';
const describe = () => {
  const a = document.activeElement;
  return { tag: a.tagName, cls: a.className && String(a.className), reply: a.dataset ? (a.dataset.replyId ?? null) : null, aria: a.getAttribute('aria-label') };
};

async function run(name, after) {
  const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 2560, height: 720 } });
  const logs = [];
  page.on('console', (m) => m.text().startsWith('RF ') && logs.push(m.text()));
  await page.goto(url);
  await page.waitForSelector(REPLY, { state: 'attached' });
  await page.evaluate(() => {
    document.addEventListener('focusout', (e) => console.log('RF focusout ' + (e.target.className || e.target.tagName) + ' -> ' + (e.relatedTarget ? e.relatedTarget.className : 'null')), true);
  });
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
  await after(page);
  await page.waitForSelector('.oa2-rb', { state: 'detached', timeout: 8000 });
  await page.waitForTimeout(300);
  const end = await page.evaluate(describe);
  await browser.close();
  return { name, during, end, logs };
}

const results = [];
results.push(await run('keyboard', async () => {}));
results.push(await run('click empty space', async (p) => { await p.mouse.click(5, 5); }));
results.push(await run('tab to another control', async (p) => { await p.keyboard.press('Tab'); }));
let fail = 0;
for (const r of results) {
  console.log(JSON.stringify(r));
  const ok = r.name === 'keyboard' ? (r.end.cls || '').includes('oa2-cm-reply') && r.end.reply !== null
    : r.name === 'click empty space' ? r.end.tag === 'BODY'
    : r.end.tag !== 'BODY' && !(r.end.cls || '').includes('oa2-cm-reply');
  console.log((ok ? 'PASS ' : 'FAIL ') + r.name);
  if (!ok) fail++;
}
process.exit(fail ? 1 : 0);
