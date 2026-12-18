import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mocks } from '../bridge/tauri';
import type { PostAccounts } from '../onair/ytpost';
import { HoverTipLayer, resetTip } from '../ui/HoverTip';
import { resetTools } from './store';
import { anySignInWaiting, useToolsStore } from './store';
import { POSTING_HINT, postNotice, YoutubePosting } from './ytPostRows';

const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

const acct = (slot: 'ae' | 'hc' | 'personal', over: Partial<PostAccounts['accounts'][number]> = {}) => ({ slot, signedIn: false, channelTitle: null, channelHandle: null, reason: null, ...over });
const status = (accounts: PostAccounts['accounts'], over: Partial<PostAccounts> = {}): PostAccounts => ({ setup: true, reason: null, accounts, ...over });
const outs = () => status([acct('ae'), acct('hc'), acct('personal')]);

beforeEach(() => {
  resetTools();
  resetTip();
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  mocks.clear();
});

const show = async (s: PostAccounts) => {
  mocks.set('wall2_ytpost_accounts', () => s);
  render(
    <>
      <YoutubePosting />
      <HoverTipLayer />
    </>,
  );
  await flush();
};
const row = (slot: string) => document.querySelector(`[data-account="ytpost-${slot}"]`) as HTMLElement;

it('lists the three slots, signed out, with the group helper text', async () => {
  await show(outs());
  expect(screen.getByText(POSTING_HINT)).toBeTruthy();
  expect(row('ae').textContent).toContain('Channel 1');
  expect(row('hc').textContent).toContain('Channel 2');
  expect(row('personal').textContent).toContain('Channel 3');
  expect(document.querySelectorAll('.tools-list li')).toHaveLength(3);
  expect(screen.getAllByRole('button', { name: 'Sign in' })).toHaveLength(3);
  expect(row('ae').textContent).toContain('Sign in to name it');
});

it('shows the channel title as the name and the handle under it for a signed-in slot', async () => {
  await show(status([acct('ae', { signedIn: true, channelTitle: 'Sample Studio', channelHandle: '@SampleStudio' }), acct('hc'), acct('personal')]));
  expect(row('ae').querySelector('.tools-name')?.textContent).toBe('Sample Studio');
  expect(row('ae').querySelector('.tools-title')?.textContent).toBe('@SampleStudio, from your sign-in');
  expect(row('hc').querySelector('.tools-name')?.textContent).toBe('Channel 2');
  expect(row('hc').querySelector('.tools-title')?.textContent).toBe('Sign in to name it');
  expect(row('ae').querySelector('button')?.textContent).toBe('Sign out');
  expect(row('hc').querySelector('button')?.textContent).toBe('Sign in');
});

it('shows a slot note as one plain line', async () => {
  await show(status([acct('ae'), acct('hc', { signedIn: true, channelTitle: 'Sample Advisory', reason: 'sign in again' }), acct('personal')]));
  expect(row('hc').querySelector('.tools-line')?.textContent).toBe('Sign in again');
  expect(row('hc').querySelector('.tools-line.bad')).not.toBeNull();
});

it('Sign in calls the wrapper with that slot, then shows Waiting and Cancel', async () => {
  const signIn = vi.fn(() => new Promise<null>(() => undefined));
  await show(outs());
  mocks.set('wall2_ytpost_sign_in', signIn);
  fireEvent.click(row('hc').querySelector('button')!);
  await flush();
  expect(signIn).toHaveBeenCalledWith({ slot: 'hc' });
  expect(row('hc').textContent).toContain('In your browser');
  expect(row('hc').querySelector('button')?.textContent).toBe('Cancel');
  expect((row('ae').querySelector('button') as HTMLButtonElement).disabled).toBe(true);
  const cancel = vi.fn(() => null);
  mocks.set('wall2_ytpost_cancel_sign_in', cancel);
  fireEvent.click(row('hc').querySelector('button')!);
  await flush();
  expect(cancel).toHaveBeenCalledTimes(1);
});

it('Sign out calls the wrapper with that slot', async () => {
  await show(status([acct('ae'), acct('hc'), acct('personal', { signedIn: true, channelTitle: 'Sample Workshop' })]));
  const out = vi.fn(() => null);
  mocks.set('wall2_ytpost_sign_out', out);
  fireEvent.click(row('personal').querySelector('button')!);
  await flush();
  expect(out).toHaveBeenCalledWith({ slot: 'personal' });
});

it('with no client at all, one line points to the YouTube sign in above and Sign in is disabled', async () => {
  await show(status([acct('ae'), acct('hc'), acct('personal')], { setup: false, reason: 'not set up' }));
  expect(document.querySelectorAll('[data-ytpost-setup]')).toHaveLength(1);
  expect(document.querySelector('[data-ytpost-setup]')!.textContent).toContain('Set up the YouTube sign in above first');
  expect(document.body.textContent).not.toContain('its own Google client');
  for (const b of screen.getAllByRole('button', { name: 'Sign in' })) expect((b as HTMLButtonElement).disabled).toBe(true);
});

it('once a client exists (the read client counts) there is no setup line and Sign in is enabled', async () => {
  await show(outs());
  expect(document.querySelector('[data-ytpost-setup]')).toBeNull();
  for (const b of screen.getAllByRole('button', { name: 'Sign in' })) expect((b as HTMLButtonElement).disabled).toBe(false);
});

it('a read client slot says sign out only removes it from the wall, a posting client slot says Google forgets it', async () => {
  await show(status([acct('ae', { signedIn: true, channelTitle: 'A', shared: true }), acct('hc', { signedIn: true, channelTitle: 'B' }), acct('personal')]));
  const tip = async (slot: 'ae' | 'hc') => {
    fireEvent.mouseEnter(row(slot).querySelector('button')!);
    await flush(300);
    return document.querySelector('.hover-tip')?.textContent ?? '';
  };
  expect(await tip('ae')).toContain('Google account page');
  fireEvent.mouseLeave(row('ae').querySelector('button')!);
  await flush(300);
  expect(await tip('hc')).toContain('tells Google to forget');
});

it('a refused sign-in says so in one line', async () => {
  await show(outs());
  mocks.set('wall2_ytpost_sign_in', () => Promise.reject(new Error('denied')));
  fireEvent.click(row('ae').querySelector('button')!);
  await flush();
  expect(screen.getByText('Google refused the sign-in')).toBeTruthy();
});

it('the accounts JSON the page reads carries no token, secret or id field', async () => {
  const dev = await import('../bridge/devMocks/ytpost');
  mocks.clear();
  for (const mode of ['out', 'one', 'all', 'long', 'long100', 'signing', 'again', 'nosetup']) {
    window.history.replaceState(null, '', `/?ytpost=${mode}`);
    dev.registerYtPostMocks();
    const json = JSON.stringify(await (mocks.get('wall2_ytpost_accounts') as () => unknown)());
    expect(json).not.toMatch(/token|secret|refresh|clientId|channelId|"id"/i);
    expect(Object.keys(JSON.parse(json).accounts[0]).sort()).toEqual(['channelHandle', 'channelTitle', 'reason', 'signedIn', 'slot']);
  }
  window.history.replaceState(null, '', '/');
});

const GENERIC = 'The sign-in did not finish';

/** Every fixed word Rust can send: the lowercase `const X: &str = "word";` lines of the status-word block in wall2_youtube.rs (above AUTH_URL) and of post_auth.rs (above its test module). */
const rustWords = async (): Promise<string[]> => {
  const mod = 'node:fs';
  const fs = (await import(/* @vite-ignore */ mod)) as { readFileSync: (u: URL, enc: string) => string };
  const read = (rel: string) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
  const youtubeRs = read('../../../src-tauri/src/wall2_youtube.rs');
  const block = youtubeRs.slice(0, youtubeRs.indexOf('const AUTH_URL'));
  const postAuthRs = read('../../../src-tauri/src/wall2_youtube/post_auth.rs');
  const code = postAuthRs.slice(0, postAuthRs.indexOf('#[cfg(test)]'));
  return [block, code].flatMap((text) => [...text.matchAll(/^\s*(?:pub(?:\([a-z]+\))? )?const [A-Z_]+: &str = "([a-z][a-z -]*)";/gm)].map((m) => m[1]));
};

it('every sign-in word Rust sends maps to a sentence of its own, or to nothing when the row already says it', async () => {
  const said = ['sign out first', 'denied', 'timed-out', 'busy', 'down', 'duplicate', 'no channel'];
  const silent = ['cancelled', 'not set up', 'setup broken', 'setup unreadable'];
  const generic = ['failed'];
  // Words that only describe a slot's state, or the read sign in's own refusal, and are never thrown by a posting sign-in.
  const stateOnly = ['sign in again', 'signing in', 'invalid', 'setup missing', 'sign posting out first'];
  const known = [...said, ...silent, ...generic, ...stateOnly];
  const sent = await rustWords();
  expect(sent.length).toBeGreaterThan(10);
  // A new Rust word fails here until it is sorted into one of the lists above.
  for (const w of sent) expect(known, `Rust word "${w}" has no entry`).toContain(w);
  for (const w of known) expect(sent, `"${w}" is no longer a Rust word`).toContain(w);
  const lines = said.map((w) => postNotice(w));
  for (const l of lines) expect(l && l !== GENERIC).toBe(true);
  expect(new Set(lines).size).toBe(said.length);
  for (const w of silent) expect(postNotice(w)).toBeNull();
  expect(postNotice('failed')).toBe(GENERIC);
});

it('two reads that resolve out of order: the wait ends only when the newest lands', async () => {
  await show(outs());
  const fresh = status([acct('ae'), acct('hc', { signedIn: true, channelTitle: 'Sample Advisory' }), acct('personal')]);
  const pending: Array<(s: PostAccounts) => void> = [];
  let finish: () => void = () => undefined;
  mocks.set('wall2_ytpost_sign_in', () => new Promise<null>((done) => { finish = () => done(null); }));
  fireEvent.click(row('hc').querySelector('button')!);
  await flush();
  mocks.set('wall2_ytpost_accounts', () => new Promise<PostAccounts>((res) => { pending.push(res); }));
  await act(async () => {
    finish();
    await vi.advanceTimersByTimeAsync(0);
  });
  await act(async () => {
    window.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(pending).toHaveLength(2);
  // The older read answers last: it must not apply, and the first answer (the newest) ends the wait.
  await act(async () => {
    pending[0](outs());
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(row('hc').textContent).toContain('In your browser');
  await act(async () => {
    pending[1](fresh);
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(row('hc').textContent).toContain('Sample Advisory');
  expect(row('hc').querySelector('button')?.textContent).toBe('Sign out');
  await act(async () => {
    pending[0](outs());
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(row('hc').textContent).toContain('Sample Advisory');
});

it('a duplicate channel and a login with no channel are told apart', async () => {
  await show(outs());
  mocks.set('wall2_ytpost_sign_in', () => Promise.reject(new Error('duplicate')));
  fireEvent.click(row('ae').querySelector('button')!);
  await flush();
  expect(screen.getByText(/already signed in under another slot/)).toBeTruthy();
});

it('a failed refresh during a sign-in keeps the rows and Cancel, and says so on its own line', async () => {
  await show(outs());
  mocks.set('wall2_ytpost_sign_in', () => new Promise<null>(() => undefined));
  fireEvent.click(row('hc').querySelector('button')!);
  await flush();
  mocks.set('wall2_ytpost_accounts', () => Promise.reject(new Error('down')));
  await act(async () => {
    window.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(document.querySelectorAll('.tools-list li')).toHaveLength(3);
  expect(row('hc').querySelector('button')?.textContent).toBe('Cancel');
  expect(document.querySelectorAll('[data-ytpost-readfail]')).toHaveLength(1);
});

it('a finished sign-in shows the fresh row at once, never the stale one in between', async () => {
  await show(outs());
  let signed = false;
  let finish: () => void = () => undefined;
  mocks.set('wall2_ytpost_sign_in', () => new Promise<null>((done) => { finish = () => { signed = true; done(null); }; }));
  mocks.set('wall2_ytpost_accounts', () => (signed ? status([acct('ae'), acct('hc', { signedIn: true, channelTitle: 'Sample Advisory' }), acct('personal')]) : outs()));
  fireEvent.click(row('hc').querySelector('button')!);
  await flush();
  const seen: string[] = [];
  const watch = new MutationObserver(() => seen.push(row('hc').textContent ?? ''));
  watch.observe(document.body, { subtree: true, childList: true, characterData: true });
  await act(async () => {
    finish();
    await vi.advanceTimersByTimeAsync(0);
  });
  watch.disconnect();
  expect(row('hc').textContent).toContain('Sample Advisory');
  expect(row('hc').querySelector('button')?.textContent).toBe('Sign out');
  expect(seen.some((t) => t.includes('Signed out'))).toBe(false);
});

it('a long channel title is shown whole, in the wrapping line', async () => {
  const long = 'Sample Community Data Workshop Hub';
  await show(status([acct('ae'), acct('hc'), acct('personal', { signedIn: true, channelTitle: long })]));
  expect(row('personal').querySelector('.tools-name')?.textContent).toBe(long);
});

it('the sign-in wait keeps the drawer open: waiting.ytpost, close() cancels, anySignInWaiting', async () => {
  await show(outs());
  mocks.set('wall2_ytpost_sign_in', () => new Promise<null>(() => undefined));
  const cancel = vi.fn(() => null);
  mocks.set('wall2_ytpost_cancel_sign_in', cancel);
  expect(anySignInWaiting()).toBe(false);
  fireEvent.click(row('ae').querySelector('button')!);
  await flush();
  expect(useToolsStore.getState().waiting.ytpost).toBe(true);
  expect(anySignInWaiting()).toBe(true);
  useToolsStore.setState({ open: true });
  act(() => useToolsStore.getState().close());
  await flush();
  expect(cancel).toHaveBeenCalled();
});

it('the dev mock clears the sign in again note on sign out', async () => {
  const dev = await import('../bridge/devMocks/ytpost');
  mocks.clear();
  window.history.replaceState(null, '', '/?ytpost=again');
  dev.registerYtPostMocks();
  const read = async () => (await (mocks.get('wall2_ytpost_accounts') as () => Promise<PostAccounts>)()).accounts.find((a) => a.slot === 'hc')!;
  expect((await read()).reason).toBe('sign in again');
  await (mocks.get('wall2_ytpost_sign_out') as (a: unknown) => unknown)({ slot: 'hc' });
  expect((await read()).reason).toBeNull();
  window.history.replaceState(null, '', '/');
});
