import type { PostAccount, PostAccounts, PostSlot } from '../../onair/ytpost';
import { mocks } from '../tauri';
import { knob } from './long';

/**
 * Dev only: the YouTube posting commands (`wall2_ytpost_*`). Every channel name here is invented.
 *
 *   ?ytpost=out (default)  all three slots signed out
 *   ?ytpost=one            Sample Studio signed in
 *   ?ytpost=all            all three signed in
 *   ?ytpost=signing        a sign-in is running for Sample Advisory (until Cancel)
 *   ?ytpost=again          Sample Advisory is signed out and needs a new sign-in
 *   ?ytpost=long           all three signed in, Personal with a long channel name
 *   ?ytpost=long100        the same with a 100-character name (gallery only)
 *   ?ytpost=nosetup        neither the YouTube sign in client nor a posting client is set
 *
 * The reply commands (`wall2_ytpost_queue`, `_cancel`, `_result`) follow `?ytreply=`:
 *   (default)              held 5 s, then posted
 *   ytreply=hold           held for good (the undo bar stays up)
 *   ytreply=posted         posted at once
 *   ytwhy=<token>         the reason token `wall2_ytpost_why` answers with after an error (default `forbidden`)
 *   ytreply=err-<word>     the first poll answers that fixed word (for example `err-too-fast`); `qerr-<word>` refuses the queue call itself
 */
const HANDLES: Record<PostSlot, string> = { ae: '@SampleStudio', hc: '@SampleAdvisory', personal: '@SampleWorkshop' };
const TITLES: Record<PostSlot, string> = { ae: 'Sample Studio', hc: 'Sample Advisory', personal: 'Sample Workshop' };
export const LONG_TITLE = 'Sample Community Data Workshop Hub';
/** The YouTube maximum (100 characters) in wide capitals: it wraps to three lines and the drawer body scrolls, so only the gallery shows it. */
export const LONG_TITLE_100 = 'SAMPLE COMMUNITY DATA WORKSHOP FOR EVERYDAY REPORTING AND DASHBOARD TIP FROM THE WIDE MAKERS CLUB HQ';
const SLOT_LIST: PostSlot[] = ['ae', 'hc', 'personal'];

export function registerYtPostMocks(): void {
  const mode = knob('ytpost') ?? 'out';
  const signedIn = new Set<PostSlot>(mode === 'one' ? ['ae'] : mode === 'all' || mode === 'long' || mode === 'long100' ? SLOT_LIST : mode === 'again' ? ['ae'] : []);
  const again = new Set<PostSlot>(mode === 'again' ? ['hc'] : []);
  let signing: PostSlot | null = mode === 'signing' ? 'hc' : null;
  let release: (() => void) | null = null;
  const status = (): PostAccounts => ({
    setup: mode !== 'nosetup',
    reason: mode === 'nosetup' ? 'not set up' : null,
    accounts: SLOT_LIST.map((slot): PostAccount => ({
      slot,
      signedIn: signedIn.has(slot),
      channelTitle: signedIn.has(slot) ? (mode === 'long' && slot === 'personal' ? LONG_TITLE : mode === 'long100' && slot === 'personal' ? LONG_TITLE_100 : TITLES[slot]) : null,
      channelHandle: signedIn.has(slot) ? HANDLES[slot] : null,
      reason: signing === slot ? 'signing in' : again.has(slot) ? 'sign in again' : null,
    })),
  });
  mocks.set('wall2_ytpost_accounts', () => status());
  mocks.set('wall2_ytpost_sign_in', (args) => {
    const slot = (args as { slot: PostSlot }).slot;
    signing = slot;
    return new Promise<null>((done, fail) => {
      const finish = () => {
        release = null;
        signing = null;
      };
      const timer = setTimeout(() => {
        finish();
        signedIn.add(slot);
        again.delete(slot);
        done(null);
      }, 1500);
      release = () => {
        clearTimeout(timer);
        finish();
        fail('cancelled');
      };
      if (mode === 'signing') clearTimeout(timer);
    });
  });
  mocks.set('wall2_ytpost_cancel_sign_in', () => {
    release?.();
    signing = null;
    return null;
  });
  mocks.set('wall2_ytpost_sign_out', (args) => {
    const slot = (args as { slot: PostSlot }).slot;
    signedIn.delete(slot);
    again.delete(slot);
    return null;
  });
  const tickets = new Map<string, { at: number; cancelled: boolean }>();
  const reply = knob('ytreply') ?? '';
  mocks.set('wall2_ytpost_queue', () => {
    if (reply.startsWith('qerr-')) throw reply.slice(5);
    const id = `t${tickets.size + 1}`;
    tickets.set(id, { at: Date.now(), cancelled: false });
    return id;
  });
  mocks.set('wall2_ytpost_cancel', (args) => {
    const t = tickets.get(String((args as { ticket: string }).ticket));
    if (!t || t.cancelled) return false;
    t.cancelled = true;
    return true;
  });
  mocks.set('wall2_ytpost_result', (args) => {
    const t = tickets.get(String((args as { ticket: string }).ticket));
    if (!t) return 'expired';
    if (t.cancelled) return 'cancelled';
    if (reply.startsWith('err-')) return reply.slice(4);
    if (reply === 'posted') return 'posted';
    if (reply === 'hold') return 'pending';
    return Date.now() - t.at >= 5000 ? 'posted' : 'pending';
  });
  mocks.set('wall2_ytpost_why', () => (reply.startsWith('err-') ? { reason: knob('ytwhy') ?? 'forbidden', status: 403 } : null));
  mocks.set('wall2_ytpost_set_client', () => null);
  mocks.set('wall2_ytpost_forget_client', () => null);
}
