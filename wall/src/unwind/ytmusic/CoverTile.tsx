import { IconArrowsShuffle, IconBookmark, IconBookmarkFilled, IconListDetails, IconPlayerPlayFilled } from '@tabler/icons-react';
import { tip } from '../../ui/HoverTip';
import { libraryMenuOpen } from '../watch/libraryMenuModel';
import { libraryHandlers } from '../watch/libraryOpen';
import { FULL_LINE, MAX_MUSIC, removeMusicList, saveCover, useMusicLists } from './musicLists';
import { openCover, openList, type ListRef } from './openList';
import { LONG_TITLE, YtThumb, gridKey } from './YtParts';

/** The bookmark on a cover: keeps it in Saved, and a second press takes it out again. */
export function SaveButton({ cover }: { cover: ListRef }) {
  const kept = useMusicLists((s) => s.lists.some((l) => l.id === cover.id));
  const full = useMusicLists((s) => s.lists.length >= MAX_MUSIC) && !kept;
  return (
    <button
      type="button"
      className="yt-save"
      aria-pressed={kept}
      aria-label={kept ? `Remove ${cover.title} from Saved` : `Save ${cover.title}`}
      aria-disabled={full || undefined}
      {...tip(full ? FULL_LINE : kept ? 'In Saved. Press to take it out.' : 'Keep it in Saved')}
      onClick={() => (kept ? removeMusicList(cover.id) : saveCover(cover))}
    >
      {kept ? <IconBookmarkFilled size={18} aria-hidden="true" /> : <IconBookmark size={18} stroke={2} aria-hidden="true" />}
    </button>
  );
}

/** One cover on Discover: a press opens it (`openCover`), the bookmark keeps it, a right click offers Play, Shuffle and the pins. */
export function CoverTile({ cover, line, shelf }: { cover: ListRef; line: string; shelf?: readonly ListRef[] }) {
  const video = cover.kind === 'video';
  const open = () => openCover(cover, shelf);
  const start = (auto: 'play' | 'shuffle') => openList(cover, shelf, auto);
  const menu = libraryHandlers({
    entry: { kind: video ? 'video' : 'playlist', id: cover.id, name: cover.title, art: cover.thumb ?? undefined },
    name: cover.title,
    actions: () => [
      { id: 'play', label: 'Play', icon: <IconPlayerPlayFilled size={20} aria-hidden="true" />, run: () => start('play') },
      ...(video
        ? []
        : [
            { id: 'shuffle', label: 'Shuffle', icon: <IconArrowsShuffle size={20} aria-hidden="true" />, run: () => start('shuffle') },
            { id: 'songs', label: 'Songs', icon: <IconListDetails size={20} aria-hidden="true" />, run: open },
          ]),
    ],
  });
  const card = tip(() => (
    <div className="sp-tipline">
      <b>{cover.title}</b>
      <span>{line}</span>
      <span>{video ? 'Click to play it on the wall' : 'Click to see its songs'}</span>
    </div>
  ));
  return (
    <div className="sp-tilebox yt-covered">
      <button
        type="button"
        className="sp-tile yt-tile"
        onKeyDown={(e) => {
          if (!menu.onMenuKey(e)) gridKey(e);
        }}
        onContextMenu={menu.onContextMenu}
        {...card}
        onMouseEnter={(e) => (libraryMenuOpen() ? undefined : card.onMouseEnter(e))}
        onFocus={(e) => (libraryMenuOpen() ? undefined : card.onFocus(e))}
        onClick={open}
      >
        <YtThumb src={cover.thumb} className="sp-tilecover yt-cover" />
        <span className={`sp-tname2${cover.title.length > LONG_TITLE ? ' long' : ''}`}>{cover.title}</span>
        {line ? <span className="sp-tline yt-count">{line}</span> : null}
      </button>
      <SaveButton cover={cover} />
    </div>
  );
}
