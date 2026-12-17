import { useEffect, useState, type ReactNode } from 'react';
import { IconSearch } from '@tabler/icons-react';
import { tip } from '../../ui/HoverTip';
import { useToolsStore } from '../../tools/store';
import { HINT_TIP, hintFor, searchWords, sideMode } from './model';
import { CloseSearch, InHeader, SearchIcon, escapeCloses, useHeaderSearch, useSearchDraft } from '../music/HeaderSearch';
import { SearchChips, type SearchChip } from '../music/SearchResults';
import { askOnce } from './ytmSearchStore';
import type { YtmKind } from '../../music/youtube';
import { readYoutubeStatus, useYoutubeStatus, useYoutubeStatusPoll } from './status';
import { resetLibrary } from './store';
import { AUTOPLAY_LINE, useMusicView, useYtQueue } from './queue';
import { CHIP_ICONS, YtBrowse, YtmChipResults } from './YtBrowse';
import { StartOnWatch, YtFoot } from './YtFoot';

/**
 * The YouTube side of the music card. Set up and signed in, it is the library (the owner's
 * playlists, his liked videos and a music search, read through YouTube's data service with the
 * read-only sign-in). Otherwise it is today's remote (`remote`: what Windows plays and three
 * buttons), unchanged, with one line and one button under it saying what to do. The status is read
 * every minute while this side shows, and again whenever the Tools drawer closes. A pick plays on the wall
 * (see `queue.ts`); tall, the foot player under the library shows and drives whatever the wall's player holds.
 */
export function YtMusicSide({ tall, remote }: { tall: boolean; remote: ReactNode }) {
  useYoutubeStatusPoll();
  const status = useYoutubeStatus((s) => s.status);
  const failed = useYoutubeStatus((s) => s.failed);
  const mode = sideMode(status, failed);
  // Signed out, a new setup or a refused one: nothing of the old library is kept.
  useEffect(() => {
    if (mode !== 'library' && mode !== 'checking' && mode !== 'unreadable') resetLibrary();
  }, [mode]);
  if (mode === 'library') {
    return (
      <>
        <YtBrowse tall={tall} />
        {tall ? <YtFoot /> : null}
        <YtNote tall={tall} />
      </>
    );
  }
  const hint = hintFor(mode);
  return (
    <>
      {mode === 'checking' ? remote : <YtmOnlySearch remote={remote} />}
      {hint ? (
        <div className="yt-hint" {...tip(HINT_TIP)}>
          <span className="yt-hint-text">{hint.text}</span>
          {hint.action === 'tools' ? (
            <button type="button" className="sp-btn" onClick={() => useToolsStore.getState().openDrawer('accounts')}>
              Open Tools
            </button>
          ) : (
            <button type="button" className="sp-btn" onClick={() => void readYoutubeStatus()}>
              Retry
            </button>
          )}
        </div>
      ) : null}
    </>
  );
}

/**
 * The one quiet line inside the card: a skipped video, the stop after five, or (at rest, where there is no foot
 * player) autoplay refused with the button that goes to Watch. It sits at the foot of the card at rest and just above
 * the foot player when tall, and goes after 8 seconds or at the next play (the queue clears it).
 */
function YtNote({ tall }: { tall: boolean }) {
  const note = useYtQueue((s) => s.note);
  const view = useMusicView();
  if (!tall && view?.needsClick) {
    return (
      <div className="yt-note ask" role="status">
        <span>{AUTOPLAY_LINE}</span>
        <StartOnWatch />
      </div>
    );
  }
  if (!note) return null;
  return (
    <div className="yt-note" role="status">
      {note}
    </div>
  );
}

const kindOf = (c: SearchChip): YtmKind => (c === 'ytmusic' ? 'featured' : c === 'albums' ? 'albums' : 'all');

/**
 * Signed out (or YouTube not set up) the library cannot show, but YouTube Music's own search needs no sign-in and
 * no Data API: the header keeps a search icon, and the words show All, YT Music and Albums in place of the remote
 * until the search closes. A tile plays its list on the wall.
 */
function YtmOnlySearch({ remote }: { remote: ReactNode }) {
  const { text, setText, takeTransfer } = useSearchDraft('');
  const [query, setQuery] = useState('');
  // Only an actual platform switch submits the carried words, not an account state change.
  useEffect(() => {
    const transferred = takeTransfer();
    if (transferred !== null) setQuery(searchWords(transferred) ?? '');
    // Consume each source switch once as this search arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [chip, setChip] = useState<SearchChip>('all');
  const search = useHeaderSearch(() => {
    setText('');
    setQuery('');
    setChip('all');
  }, text !== '');
  const run = () => {
    const words = searchWords(text);
    if (!words) return;
    setQuery(words);
    askOnce(words, kindOf(chip), 'listen');
  };
  const pick = (c: SearchChip) => {
    setChip(c);
    if (query) askOnce(query, kindOf(c), 'listen');
  };
  return (
    <>
      <InHeader at="tabs">
        {search.open ? (
          <label className="hd-item sp-search yt-search">
            <IconSearch size={20} stroke={1.8} aria-hidden="true" />
            <input
              ref={search.input}
              type="search"
              value={text}
              maxLength={100}
              placeholder="Search YT Music and Albums"
              aria-label="Search YT Music and Albums"
              onChange={(e) => (e.target.value === '' ? search.close() : setText(e.target.value))}
              onKeyDown={(e) => {
                if (e.key === 'Enter') run();
                else escapeCloses(search.close)(e);
              }}
            />
            <CloseSearch onClose={search.close} />
          </label>
        ) : null}
      </InHeader>
      <InHeader at="end">{search.open ? null : <SearchIcon what="YouTube Music" search={search} />}</InHeader>
      {search.open && query ? (
        <>
          <SearchChips value={chip} counts={null} kinds={['ytmusic', 'albums']} icons={CHIP_ICONS} onPick={pick} onLeave={search.close} />
          <div className="yt-main">
            <div className="yt-scroll yt-rowscroll" tabIndex={0} role="region" aria-label="Search results">
              <YtmChipResults kind={kindOf(chip)} query={query} anon />
            </div>
          </div>
        </>
      ) : (
        remote
      )}
    </>
  );
}
