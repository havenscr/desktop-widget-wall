import type { ReactNode } from 'react';
import { FitTitle } from '../../ui/FitTitle';
import { tip } from '../../ui/HoverTip';
import type { RailCounts, RailPick } from './libraryModel';
import { ownPick } from './libraryModel';
import { useWatchStore } from './store';
import { TagDot } from './TagDots';
import { tagOf } from './tagSet';

interface Row {
  pick: RailPick;
  name: string;
  count: number;
  hint: string;
  /** A tag's row wears the tag's dot. */
  tag?: string;
}

/** The rail's groups in order: the three plain ones (no label), then TYPE, TAGS and PLAYLISTS, each only while it has something in it. */
export function railGroups(counts: RailCounts): { label: string | null; rows: Row[] }[] {
  const type: Row[] = [
    { pick: 'live', name: 'Live', count: counts.live, hint: 'Live streams' },
    { pick: 'video', name: 'Videos', count: counts.video, hint: 'Single videos' },
    { pick: 'playlist', name: 'Playlists', count: counts.playlist, hint: 'Playlists, yours and YouTube\'s' },
  ];
  if (counts.channel > 0) type.push({ pick: 'channel', name: 'Channels', count: counts.channel, hint: 'YouTube channels' });
  if (counts.twitch > 0) type.push({ pick: 'twitch', name: 'Twitch', count: counts.twitch, hint: 'Twitch channels' });
  const groups: { label: string | null; rows: Row[] }[] = [
    {
      label: null,
      rows: [
        { pick: 'all', name: 'All', count: counts.all, hint: 'Everything saved' },
        { pick: 'recent', name: 'Recently played', count: counts.recent, hint: 'What has played from the list' },
        { pick: 'never', name: 'Never played', count: counts.never, hint: 'What has not played from the list yet' },
      ],
    },
    { label: 'TYPE', rows: type },
    { label: 'TAGS', rows: counts.tags.map((t) => ({ pick: t.chip, name: t.name, count: t.count, hint: `Items tagged ${t.name}`, tag: t.name })) },
    { label: 'PLAYLISTS', rows: counts.lists.map((l) => ({ pick: ownPick(l.id), name: l.name, count: l.count, hint: `The videos in ${l.name}` })) },
  ];
  return groups.filter((g) => g.rows.length > 0);
}

/** One row of a rail in the big panel: its name, how much is in it, and whether it is the part on show. */
export function RailRow({ rail, name, count, on, hint, icon, line, onPick }: { rail?: string; name: string; count: number | string; on: boolean; hint: string; icon?: ReactNode; line?: boolean; onPick: () => void }) {
  return (
    <button
      type="button"
      className={`lib-r${on ? ' on' : ''}`}
      data-rail={rail}
      aria-pressed={on}
      aria-label={count === '' ? name : `${name}, ${count}`}
      {...tip(hint)}
      onClick={(e) => {
        onPick();
        // A row near the rail's edge comes fully into view.
        e.currentTarget.scrollIntoView?.({ block: 'nearest' });
      }}
    >
      {icon}
      {line ? (
        <span className="lib-rname one">{name}</span>
      ) : (
        <FitTitle top={18} boxH={40} lh={1.1} className="lib-rname">
          {name}
        </FitTitle>
      )}
      <span className="lib-rn">{count}</span>
    </button>
  );
}

/**
 * The library's rail (220 px): the parts of the saved list to look at, each with its count. One is pressed at a time;
 * a long name steps its text down to fit its row (never cut), and the whole rail scrolls when it is taller than the panel.
 */
export function LibraryRail({ counts, pick, onPick }: { counts: RailCounts; pick: RailPick; onPick: (p: RailPick) => void }) {
  const set = useWatchStore((s) => s.tagSet);
  return (
    <nav className="lib-rail" aria-label="Parts of the library">
      {railGroups(counts).map((g) => (
        <div key={g.label ?? 'plain'} role="group" aria-label={g.label ?? 'Library'}>
          {g.label ? <div className="lib-rlab">{g.label}</div> : null}
          {g.rows.map((r) => (
            <RailRow key={r.pick} rail={r.pick} name={r.name} count={r.count} on={r.pick === pick} hint={r.hint} icon={r.tag ? <TagDot tag={tagOf(set, r.tag)} /> : null} onPick={() => onPick(r.pick)} />
          ))}
        </div>
      ))}
    </nav>
  );
}
