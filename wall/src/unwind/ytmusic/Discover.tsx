import { useEffect, useState, type ReactNode } from 'react';
import { IconChevronRight } from '@tabler/icons-react';
import type { YtmDiscoverItem, YtmDiscoverShelf, YtVideo } from '../../music/youtube';
import { tip } from '../../ui/HoverTip';
import { useVisible } from '../../ui/useVisible';
import { YtmLine } from '../watch/WatchSearch';
import { CoverTile, SaveButton } from './CoverTile';
import { MOODS, problemLine, shelfTitle, useDiscover } from './discoverStore';
import { loadAllForYou, loadForYou, setForYouView, useForYou, whenWords } from './forYouStore';
import { lengthText } from './model';
import { DISCOVER_LINE } from './musicLists';
import type { ListRef } from './openList';
import { playFrom } from './queue';
import { TileSkeletons, YtEmpty, YtState, YtThumb, gridKey, LONG_TITLE } from './YtParts';
import { rowLine, shelfLine, useYtmResult, useYtmSearch } from './ytmSearchStore';

export const MOOD_TIP = 'Shows YouTube Music playlists for this mood.';
/** Tiles on a shelf at rest. */
export const SHELF = 4;
/** Tiles on a shelf when the card is grown: the grid has five columns then (see `.yt-lib[data-tall] .yt-grid`). */
export const SHELF_TALL = 5;
export const EMPTY_PLAYED = 'Nothing played here yet. A video you play on the wall shows up here for 30 days.';

function PlayedTile({ v, line, onPlay }: { v: YtVideo; line: string; onPlay: () => void }) {
  const card = tip(() => (
    <div className="sp-tipline">
      <b>{v.title}</b>
      <span>{[v.channel, v.seconds > 0 ? lengthText(v.seconds) : ''].filter(Boolean).join(' · ')}</span>
      <span>Click to play it on the wall</span>
    </div>
  ));
  return (
    <div className="sp-tilebox yt-covered">
      <button type="button" className="sp-tile yt-tile" onKeyDown={gridKey} {...card} onClick={onPlay}>
        <YtThumb src={v.thumb} className="sp-tilecover yt-cover" />
        <span className={`sp-tname2${v.title.length > LONG_TITLE ? ' long' : ''}`}>{v.title}</span>
        <span className="sp-tline yt-count">{line}</span>
      </button>
      <SaveButton cover={{ kind: 'video', id: v.id, title: v.title, by: v.channel || null, count: null, thumb: v.thumb }} />
    </div>
  );
}

/** A shelf's heading: its name, a grey line, and See all (or the way back) when there is more than one row. */
function ShelfHead({ name, sub, all, onAll }: { name: string; sub?: string; all: boolean; onAll: (() => void) | null }) {
  return (
    <div className="yt-shelfhead">
      <span className="yt-shelfname">{name}</span>
      <span className="yt-shelfsub">{sub}</span>
      {onAll ? (
        <button type="button" className="yt-seeall" aria-label={all ? `Back to the shelf, ${name}` : `See all, ${name}`} onClick={onAll}>
          {all ? 'Back to the shelf' : <>See all <IconChevronRight size={20} aria-hidden="true" /></>}
        </button>
      ) : null}
    </div>
  );
}

/** The mood chips: nine in a row that scrolls sideways, then See all, which shows every mood and genre the page lists. */
function MoodChips() {
  const mood = useDiscover((s) => s.mood);
  const names = useDiscover((s) => s.moods);
  const pickMood = useDiscover((s) => s.pickMood);
  const [all, setAll] = useState(false);
  const rest = names.filter((n) => !(MOODS as readonly string[]).includes(n));
  // A mood picked from See all stays in sight when the row is short again.
  const row = mood && !(MOODS as readonly string[]).includes(mood) ? [mood, ...MOODS] : [...MOODS];
  return (
    <div className="yt-moodrow" data-all={all ? 'true' : 'false'}>
      <div className="yt-chips" role="group" aria-label="Moods">
        {(all ? [...MOODS, ...rest] : row).map((m) => (
          <button key={m} type="button" className="yt-chip" aria-pressed={mood === m} onClick={() => pickMood(m)} {...tip(MOOD_TIP)}>
            {m}
          </button>
        ))}
      </div>
      {rest.length > 0 ? (
        <button type="button" className="yt-seeall" aria-label={all ? 'Show fewer moods' : 'See all moods'} onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : <>See all <IconChevronRight size={20} aria-hidden="true" /></>}
        </button>
      ) : null}
    </div>
  );
}

/** The open mood's playlists: YouTube Music's own, from the same search as the YT Music chip, or that search's stated line. */
function MoodShelf({ mood, cap }: { mood: string; cap: number }) {
  const mine = useYtmResult(mood, 'featured', 'discover');
  const health = useYtmSearch((s) => s.health);
  const [all, setAll] = useState(false);
  useEffect(() => setAll(false), [mood]);
  const status = !mine ? 'loading' : mine.status === 'ok' && mine.items.length === 0 ? 'empty' : mine.status;
  const line = shelfLine(status, health);
  const items = mine?.items ?? [];
  return (
    <section className="yt-shelf" aria-label={mood}>
      <ShelfHead name={mood} sub="playlists" all={all} onAll={status === 'ok' && items.length > cap ? () => setAll(!all) : null} />
      {status === 'loading' ? (
        <TileSkeletons count={cap} />
      ) : line ? (
        <YtmLine status={status} line={line} />
      ) : (
        <div className="yt-grid square">
          {(all ? items : items.slice(0, cap)).map((r) => (
            <CoverTile key={r.id} cover={{ kind: r.kind, id: r.id, title: r.title, by: r.by, count: r.count, thumb: r.thumb }} line={rowLine(r)} />
          ))}
        </div>
      )}
    </section>
  );
}

const refOf = (i: YtmDiscoverItem): ListRef => ({ kind: i.kind, id: i.id, title: i.title, by: i.by, count: null, thumb: i.thumb });

/** One shelf of new releases: square covers for albums, 16:9 pictures for videos. */
function NewShelf({ shelf, cap }: { shelf: YtmDiscoverShelf; cap: number }) {
  const [all, setAll] = useState(false);
  const refs = shelf.items.map(refOf);
  const name = shelfTitle(shelf.title);
  const square = shelf.items[0]?.kind === 'album';
  return (
    <section className="yt-shelf" aria-label={name}>
      <ShelfHead name={name} sub="this week" all={all} onAll={refs.length > cap ? () => setAll(!all) : null} />
      <div className={`yt-grid${square ? ' square' : ''}`}>
        {(all ? refs : refs.slice(0, cap)).map((r, i) => (
          <CoverTile key={r.id} cover={r} shelf={refs} line={r.kind === 'video' ? r.by ?? '' : [shelf.items[i]!.word ?? 'Album', r.by].filter(Boolean).join(' \u00b7 ')} />
        ))}
      </div>
    </section>
  );
}

/** What the wall itself played in the last 30 days (see `forYouStore.ts`). A tile plays that video and the ones after it. */
function PlayedShelf({ cap }: { cap: number }) {
  const s = useForYou();
  const [all, setAll] = useState(false);
  const visible = useVisible();
  // The shelf tells the store when it is on screen, so a play written meanwhile reads again only then.
  useEffect(() => {
    setForYouView(visible, all);
    return () => setForYouView(false, false);
  }, [visible, all]);
  useEffect(() => {
    if (all) void loadAllForYou();
  }, [all]);
  const first = s.rows.length === 0;
  const more = s.rows.length > cap || s.rest.length > 0;
  const shown = all ? s.rows : s.rows.slice(0, cap);
  let body: ReactNode;
  if (s.problem && first) body = <YtState problem={s.problem} onRetry={() => void loadForYou(true)} />;
  else if (first && s.loaded && !s.loading) body = <YtEmpty text={EMPTY_PLAYED} />;
  else if (first) body = <TileSkeletons count={cap} />;
  else
    body = (
      <>
        <div className="yt-grid">
          {shown.map((v, i) => (
            <PlayedTile key={v.id} v={v} line={whenWords(s.at.get(v.id))} onPlay={() => playFrom(shown, i, { list: 'played' })} />
          ))}
        </div>
        {all && s.loading ? <TileSkeletons count={cap} /> : null}
      </>
    );
  const toggle = () => {
    setAll(!all);
    // A play made on See all marked the shelf stale: read it now that the list is short again.
    if (all) void loadForYou();
  };
  return (
    <section className="yt-shelf" aria-label="Played on the wall">
      <ShelfHead name="Played on the wall" sub="last 30 days" all={all} onAll={all || more ? toggle : null} />
      {body}
      {all && s.problem && !first ? <YtState problem={s.problem} onRetry={() => void loadAllForYou()} /> : null}
    </section>
  );
}

/**
 * The Discover tab: the mood chips on top, then shelves of covers in one scroller: the open mood's playlists, YouTube
 * Music's new albums and new videos, and what the wall played lately. When Discover could not be read, a stated line
 * stands over the shelves it kept, and where a shelf would be.
 */
export function Discover({ tall }: { tall: boolean }) {
  const s = useDiscover();
  const cap = tall ? SHELF_TALL : SHELF;
  const line = problemLine(s);
  return (
    <div className="yt-discover">
      <div className="yt-scroll" data-tall={tall ? 'true' : 'false'}>
        <p className="yt-tabline">{DISCOVER_LINE}</p>
        <MoodChips />
        {line ? <YtmLine status={s.problem === 'shape' ? 'down' : s.problem!} line={line} /> : null}
        {s.mood ? <MoodShelf mood={s.mood} cap={cap} /> : null}
        {!s.loaded && !s.albums && !s.videos ? (
          <section className="yt-shelf" aria-label="Loading new releases">
            <TileSkeletons count={cap} />
          </section>
        ) : null}
        {s.albums ? <NewShelf shelf={s.albums} cap={cap} /> : null}
        {s.videos ? <NewShelf shelf={s.videos} cap={cap} /> : null}
        <PlayedShelf cap={cap} />
      </div>
    </div>
  );
}
