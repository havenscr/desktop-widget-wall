import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mocks } from '../bridge/tauri';
import type { PostAccounts } from '../onair/ytpost';
import { resetTip } from '../ui/HoverTip';
import { resetTools } from './store';
import { POSTING_HINT, YoutubePosting } from './ytPostRows';

const flush = async () => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
};

const acct = (slot: 'ae' | 'hc' | 'personal', over: Partial<PostAccounts['accounts'][number]> = {}) => ({ slot, signedIn: false, channelTitle: null, reason: null, ...over });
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
  render(<YoutubePosting />);
  await flush();
};
const row = (slot: string) => document.querySelector(`[data-account="ytpost-${slot}"]`) as HTMLElement;

it('lists the three slots, signed out, with the group helper text', async () => {
  await show(outs());
  expect(screen.getByText(POSTING_HINT)).toBeTruthy();
  expect(row('ae').textContent).toContain('Analytic Endeavors');
  expect(row('hc').textContent).toContain('Havens Consulting');
  expect(row('personal').textContent).toContain('Personal');
  expect(document.querySelectorAll('.tools-list li')).toHaveLength(3);
  expect(screen.getAllByRole('button', { name: 'Sign in' })).toHaveLength(3);
  expect(row('ae').textContent).toContain('Signed out');
});

it('shows the channel title and Sign out for a signed-in slot', async () => {
  await show(status([acct('ae', { signedIn: true, channelTitle: 'Sample Studio' }), acct('hc'), acct('personal')]));
  expect(row('ae').textContent).toContain('Sample Studio');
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

it('an unset posting client shows one setup line for the group and disables Sign in', async () => {
  await show(status([acct('ae'), acct('hc'), acct('personal')], { setup: false, reason: 'not set up' }));
  expect(document.querySelectorAll('[data-ytpost-setup]')).toHaveLength(1);
  for (const b of screen.getAllByRole('button', { name: 'Sign in' })) expect((b as HTMLButtonElement).disabled).toBe(true);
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
  for (const mode of ['out', 'one', 'all', 'signing', 'again', 'nosetup']) {
    window.history.replaceState(null, '', `/?ytpost=${mode}`);
    dev.registerYtPostMocks();
    const json = JSON.stringify(await (mocks.get('wall2_ytpost_accounts') as () => unknown)());
    expect(json).not.toMatch(/token|secret|refresh|clientId|channelId|"id"/i);
    expect(Object.keys(JSON.parse(json).accounts[0]).sort()).toEqual(['channelTitle', 'reason', 'signedIn', 'slot']);
  }
  window.history.replaceState(null, '', '/');
});
