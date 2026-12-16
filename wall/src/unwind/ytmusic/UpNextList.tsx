import { type ReactNode } from 'react';
import { IconX } from '@tabler/icons-react';
import type { YtVideo } from '../../music/youtube';
import { tip } from '../../ui/HoverTip';
import { divLine, songsLine } from './model';
import { UPNEXT_LINE } from './musicLists';
import { jump, removeQueued, upcomingGroups, useYtQueue } from './queue';
import { YtEmpty, YtRows, YtThumb } from './YtParts';

/**
 * The Up next tab: what plays after the song now on, in groups. The rest of the list now on comes first; each list lined
 * up with Queue follows under a line "Then <list>  <N> songs" with its cover and a button that takes it out of Up next.
 * Each list numbers its rows from 1.
 */
export function UpNextList() {
  const entries = useYtQueue((s) => s.entries);
  const pos = useYtQueue((s) => s.pos);
  const failed = useYtQueue((s) => s.failed);
  const segments = useYtQueue((s) => s.segments);
  const seg = useYtQueue((s) => s.seg);
  const groups = upcomingGroups({ entries, pos, failed, segments, seg });
  const rows: YtVideo[] = [];
  const at: number[] = [];
  const numbers: number[] = [];
  const before = new Map<number, ReactNode>();
  for (const g of groups) {
    if (g.seg) {
      const sg = g.seg;
      before.set(
        rows.length,
        <li key={`div-${sg.key}`} className="yt-qdiv" data-seg={sg.key}>
          <YtThumb src={sg.thumb} className="yt-qdivthumb" />
          <span className="yt-qdivname">{divLine(sg.title)}</span>
          <span className="yt-qdivcount">{songsLine(sg.count)}</span>
          <button type="button" className="u-rd sm yt-qdivx" aria-label={`Remove ${sg.title} from Up next`} {...tip(`Remove ${sg.title} from Up next`)} onClick={() => removeQueued(sg.key)}>
            <IconX size={18} stroke={1.8} aria-hidden="true" />
          </button>
        </li>,
      );
    }
    g.rows.forEach(({ entry, index }, n) => {
      rows.push({ id: entry.id, title: entry.title, channel: entry.channel, seconds: entry.seconds, thumb: entry.thumb, playable: 'yes' });
      at.push(index);
      numbers.push(n + 1);
    });
  }
  return (
    <div className="yt-scroll yt-rowscroll" tabIndex={0} role="region" aria-label="Up next">
      <p className="yt-tabline">{UPNEXT_LINE}</p>
      {rows.length === 0 ? <YtEmpty text="Nothing queued yet" /> : <YtRows items={rows} numbers={numbers} before={before} onPlay={(i) => jump(at[i]!)} />}
    </div>
  );
}
