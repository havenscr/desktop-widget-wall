import type { PostAccount, PostAccounts, PostSlot } from '../../onair/ytpost';
import { mocks } from '../tauri';
import { knob } from './long';

/**
 * Dev only: the YouTube posting commands (`wall2_ytpost_*`). Every channel name here is invented.
 *
 *   ?ytpost=out (default)  all three slots signed out
 *   ?ytpost=one            Analytic Endeavors signed in
 *   ?ytpost=all            all three signed in
 *   ?ytpost=signing        a sign-in is running for Havens Consulting (until Cancel)
 *   ?ytpost=again          Havens Consulting is signed out and needs a new sign-in
 *   ?ytpost=long           all three signed in, Personal with a long channel name
 *   ?ytpost=long100        the same with a 100-character name (gallery only)
 *   ?ytpost=nosetup        the posting client is not set
 */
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
  mocks.set('wall2_ytpost_set_client', () => null);
  mocks.set('wall2_ytpost_forget_client', () => null);
}
