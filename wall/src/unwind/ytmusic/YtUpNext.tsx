import { tip } from "../../ui/HoverTip";
import { UP_NEXT_ROWS } from "../spotify/UpNext";
import { jump, upcomingGroups, useQueueActive, useYtQueue } from "./queue";
import { divLine, lengthText } from "./model";
import { YtThumb } from "./YtParts";

/**
 * Up next while the wall's music plays: the next entries of the queue after the one now on, in the same
 * place and with the same markup and classes as the Spotify side's (`UpNext.tsx`): a 48 px picture, the
 * title and the channel. A click plays that entry (it is `jump`: the entries before it are skipped, none is
 * removed); hover has the whole title, the channel and the length. Nothing when the music is not the wall's
 * or no entry is left. Where a list lined up with Queue begins, one line "Then <list>" stands in for a row.
 */
export function YtUpNext({ rows = UP_NEXT_ROWS }: { rows?: number } = {}) {
  const active = useQueueActive();
  const entries = useYtQueue((s) => s.entries);
  const pos = useYtQueue((s) => s.pos);
  const failed = useYtQueue((s) => s.failed);
  const segments = useYtQueue((s) => s.segments);
  const seg = useYtQueue((s) => s.seg);
  if (!active) return null;
  // Rows and "Then" lines together fill at most `rows` places; a line is drawn only with a row of its list under it.
  const items: (
    | { line: string; key: number }
    | { entry: (typeof entries)[number]; index: number }
  )[] = [];
  for (const g of upcomingGroups(
    { entries, pos, failed, segments, seg },
    rows,
  )) {
    if (g.seg && items.length + 1 < rows)
      items.push({ line: divLine(g.seg.title), key: g.seg.key });
    else if (g.seg) break;
    for (const r of g.rows) if (items.length < rows) items.push(r);
  }
  if (items.length === 0) return null;
  return (
    <div className="u-next" aria-label="Up next">
      <span className="u-k">Up next</span>
      <ol className="u-next-list">
        {items.map((it) =>
          "line" in it ? (
            <li key={`then-${it.key}`} className="yt-upthen">
              {it.line}
            </li>
          ) : (
            <li key={`${it.entry.id}-${it.index}`}>
              <button
                type="button"
                className="u-next-row"
                {...tip(() => (
                  <div className="sp-tipline">
                    <b>{it.entry.title}</b>
                    <span>
                      {[it.entry.channel, lengthText(it.entry.seconds)]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </div>
                ))}
                onClick={() => jump(it.index)}
              >
                <YtThumb src={it.entry.thumb} className="yt-upcover" />
                <span className="u-next-t">{it.entry.title}</span>
                <span className="u-next-a">{it.entry.channel}</span>
              </button>
            </li>
          ),
        )}
      </ol>
    </div>
  );
}
