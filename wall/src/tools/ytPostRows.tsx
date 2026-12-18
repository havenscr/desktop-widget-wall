import { IconBrandYoutube } from '@tabler/icons-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { POST_SLOTS, SLOT_NAMES, ytpost, type PostAccount, type PostAccounts, type PostSlot } from '../onair/ytpost';
import { Btn, Row, type Tone } from './accounts';
import { hover as hoverCard } from './hover';
import { useToolsStore } from './store';

export { SLOT_NAMES };

/** A slot's row name: its channel title once signed in, else Channel 1 to 3 in slot order. */
export const slotName = (a: PostAccount): string => (a.signedIn && a.channelTitle) || SLOT_NAMES[a.slot];

/** A slot made with the read client is not revoked: that could end the read sign in too. */
export const SHARED_SIGN_OUT = 'Removes this sign-in from the wall. Google keeps the grant; remove it on your Google account page (Security, third-party access).';
export const POSTING_HINT = 'Each slot is its own Google login. Live chat replies only.';
const SETUP_LINES: Record<string, string> = {
  'not set up': 'Set up the YouTube sign in above first.',
  'setup unreadable': 'The saved setup could not be read.',
  'setup broken': 'Google refused the posting setup.',
  failed: 'Windows did not hand back the posting setup.',
};
export const setupLine = (a: PostAccounts): string | null => (a.setup && !a.reason ? null : (a.reason && SETUP_LINES[a.reason]) || (a.setup ? null : SETUP_LINES['not set up']));

/** What a sign-in that did not finish says, by the fixed word Rust sent. `null`: the row already says it. */
export function postNotice(word: string): string | null {
  if (word === 'cancelled' || word === 'not set up' || word === 'setup broken' || word === 'setup unreadable') return null;
  if (word === 'sign out first') return 'Sign out of that account first.';
  if (word === 'denied') return 'Google refused the sign-in';
  if (word === 'timed-out') return 'The sign-in timed out';
  if (word === 'busy') return 'Google is busy, try again in a minute';
  if (word === 'down') return 'Could not reach Google';
  if (word === 'duplicate') return 'That channel is already signed in under another slot';
  if (word === 'no channel') return 'That Google login has no YouTube channel';
  return 'The sign-in did not finish';
}

/** One slot's line and tone: its note first, then the handle from the sign-in, then Sign in to name it. */
export function slotLine(a: PostAccount): { line: string; tone: Tone; hover: string | undefined } {
  if (a.reason === 'signing in') return { line: 'In your browser', tone: 'plain', hover: 'Finish signing in in the browser window that opened.' };
  if (a.reason === 'sign in again') return { line: 'Sign in again', tone: 'bad', hover: 'Google ended this sign-in. Sign in again to post.' };
  if (a.reason === 'setup broken') return { line: 'Setup broken', tone: 'bad', hover: 'Google refused the posting setup.' };
  if (a.reason === 'failed') return { line: 'Could not check', tone: 'bad', hover: 'Windows did not hand back what the wall stored.' };
  if (a.signedIn) return { line: a.channelHandle ? `${a.channelHandle}, from your sign-in` : 'Signed in', tone: 'plain', hover: undefined };
  return { line: 'Sign in to name it', tone: 'plain', hover: undefined };
}

export function useYtPost(opened: number) {
  const [status, setStatus] = useState<PostAccounts | null>(null);
  const [failed, setFailed] = useState(false);
  const [waiting, setWaiting] = useState<PostSlot | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const mounted = useRef(false);
  const waitingRef = useRef<PostSlot | null>(null);
  waitingRef.current = waiting;
  const seq = useRef(0);
  const clearAfter = useRef(false);
  // Only the newest read lands: an older answer arriving late is dropped.
  // The wait ends when the newest read lands, never on an older one.
  const settle = () => {
    if (!clearAfter.current) return;
    clearAfter.current = false;
    setWaiting(null);
  };
  const read = useCallback((): Promise<void> => {
    const mine = ++seq.current;
    return ytpost.accounts().then(
      (s) => {
        if (!mounted.current || mine !== seq.current) return;
        setStatus(s);
        setFailed(false);
        settle();
      },
      () => {
        if (!mounted.current || mine !== seq.current) return;
        setFailed(true);
        settle();
      },
    );
  }, []);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (waitingRef.current) void ytpost.cancelSignIn().catch(() => undefined);
    };
  }, []);
  useEffect(() => {
    void read();
  }, [opened, read]);
  useEffect(() => {
    const onFocus = () => void read();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [read]);
  // Rust may be waiting on a sign-in this page did not start (a reload): keep asking until it ends.
  const nativeSlot = status?.accounts.find((a) => a.reason === 'signing in')?.slot ?? null;
  useEffect(() => {
    if (!nativeSlot || waiting) return undefined;
    const id = setInterval(() => void read(), 1500);
    return () => clearInterval(id);
  }, [nativeSlot, waiting, read]);
  const signIn = (slot: PostSlot) => {
    setNotice(null);
    setWaiting(slot);
    // The row keeps its waiting look until the fresh read lands, so a stale row never shows between the two.
    const done = () => {
      clearAfter.current = true;
      return read();
    };
    ytpost.signIn(slot).then(done, (e) => {
      if (mounted.current) setNotice(postNotice(e instanceof Error ? e.message : String(e)));
      return done();
    });
  };
  const cancel = useCallback(() => void ytpost.cancelSignIn().catch(() => undefined), []);
  const signOut = (slot: PostSlot) => {
    setNotice(null);
    ytpost.signOut(slot).then(() => read(), () => mounted.current && setNotice('Could not sign out'));
  };
  return { status, failed, waiting: waiting ?? nativeSlot, notice, read, signIn, cancel, signOut };
}

function SlotRow({ a, yt, setup }: { a: PostAccount; yt: ReturnType<typeof useYtPost>; setup: boolean }) {
  const name = slotName(a);
  const icon = <IconBrandYoutube size={22} aria-hidden="true" />;
  const { line, tone, hover } = slotLine(yt.waiting === a.slot ? { ...a, reason: 'signing in' } : a);
  const busy = yt.waiting !== null;
  let button;
  if (yt.waiting === a.slot) button = <Btn label="Cancel" onClick={yt.cancel} hover="Stops waiting for the browser." />;
  else if (a.reason === 'failed') button = <Btn label="Retry" onClick={() => void yt.read()} hover="Asks again." />;
  else if (a.signedIn) button = <Btn label="Sign out" disabled={busy} onClick={() => yt.signOut(a.slot)} hover={a.shared ? SHARED_SIGN_OUT : `Signs ${name} out and tells Google to forget this sign-in.`} />;
  else button = <Btn label="Sign in" cy disabled={busy || !setup} onClick={() => yt.signIn(a.slot)} hover={setup ? `Opens Google's sign-in for ${name} in your browser.` : 'Set up the YouTube sign in above first.'} />;
  // The line sits under the slot name and may wrap, so a long channel title shows whole; the list keeps the rows one height.
  return (
    <li className="tools-row tools-postrow" data-account={`ytpost-${a.slot}`} {...(hover ? hoverCard(hover) : {})}>
      <span className="tools-ico">{icon}</span>
      <span className="tools-postcol">
        <span className="tools-name">{name}</span>
        <span className={tone === 'bad' ? 'tools-line bad tools-title' : 'tools-line tools-title'}>{line}</span>
      </span>
      {button}
    </li>
  );
}

/** Tools > Accounts: the three posting slots. No posting happens from here. */
export function YoutubePosting() {
  const opened = useToolsStore((s) => s.opened);
  const setWaiting = useToolsStore((s) => s.setWaiting);
  const yt = useYtPost(opened);
  const on = yt.waiting !== null;
  useEffect(() => {
    setWaiting('ytpost', on, yt.cancel);
    return () => setWaiting('ytpost', false);
  }, [on, yt.cancel, setWaiting]);
  const s = yt.status;
  const setup = s?.setup === true;
  const setupText = s ? setupLine(s) : null;
  const accounts = s ? POST_SLOTS.flatMap((slot) => s.accounts.filter((a) => a.slot === slot)) : [];
  return (
    <div className="tools-block tools-post" data-section="ytpost">
      <div className="tools-k sm">YouTube posting</div>
      {setupText ? <div className="tools-post-note bad" data-ytpost-setup>{setupText}</div> : <div className="tools-post-help" data-ytpost-help>{POSTING_HINT}</div>}
      <ul className="tools-list tools-postlist" aria-label="YouTube posting">
        {yt.failed && !s && (
          <Row icon={<IconBrandYoutube size={22} aria-hidden="true" />} name="YouTube posting" line="Could not check" tone="bad" account="ytpost-failed">
            <Btn label="Retry" onClick={() => void yt.read()} hover="Asks again." />
          </Row>
        )}
        {!yt.failed && !s && <Row icon={<IconBrandYoutube size={22} aria-hidden="true" />} name="YouTube posting" line="Checking" account="ytpost-checking" />}
        {accounts.map((a) => <SlotRow key={a.slot} a={a} yt={yt} setup={setup} />)}
      </ul>
      {yt.failed && s && <div className="tools-post-note bad" data-ytpost-readfail>Could not refresh the sign-in status. Showing the last read.</div>}
      {yt.notice && <div className="tools-post-note bad">{yt.notice}</div>}
    </div>
  );
}
