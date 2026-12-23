import { useEffect, useState, type RefObject } from 'react';
import { IconPlus } from '@tabler/icons-react';
import type { YtPlaylist } from '../../music/youtube';
import { useSignalStore } from '../../signals/store';
import { tip } from '../../ui/HoverTip';
import { videosLine } from '../ytmusic/model';
import { YtThumb } from '../ytmusic/YtParts';
import type { ListMode } from './listViewStore';
import { nameTip } from './nameTip';
import { PlaylistMenu } from './PlaylistMenu';
import { SongsButton } from './SongsButton';
import { useWatchStore } from './store';

/** A channel's playlists on the small card, in the view picked: a tap plays one on the wall, its chevron opens its videos and its plus the Save or pin menu. */
export function ChannelLists({ items, mode, root, scroll }: { items: readonly YtPlaylist[]; mode: ListMode; root: RefObject<HTMLElement | null>; scroll: RefObject<HTMLElement | null> }) {
  const inCall = useSignalStore((s) => s.call !== null);
  const playingList = useWatchStore((s) => (s.playing?.kind === 'playlist' ? s.playing.id : null));
  // The menu of a playlist (its plus), drawn in the card; it goes with a scroll, another view, or the playlists read again.
  const [menu, setMenu] = useState<{ id: string; anchor: HTMLElement } | null>(null);
  useEffect(() => setMenu(null), [items, mode]);
  useEffect(() => {
    const el = scroll.current;
    if (!menu || !el) return;
    const close = () => setMenu(null);
    el.addEventListener('scroll', close);
    return () => el.removeEventListener('scroll', close);
  }, [menu, scroll]);
  const menuList = menu ? items.find((p) => p.id === menu.id) : undefined;
  const host = root.current?.closest<HTMLElement>('.w-card, .lib') ?? null;
  return (
    <>
      <ol className={`wcp-list lists m-${mode}`}>
        {items.map((p) => {
          const on = playingList === p.id;
          const wait = inCall && !on;
          return (
            <li key={p.id} className={`wcp-item${on ? ' on' : ''}`}>
              <button
                type="button"
                className="wcp-play"
                aria-disabled={wait || undefined}
                aria-current={on ? 'true' : undefined}
                aria-label={`Play the playlist ${p.title}, ${videosLine(p.count)}`}
                {...nameTip(p.title, wait ? 'Video waits until the call ends' : 'Play this playlist on the wall', '.wcp-title')}
                onClick={() => (wait ? undefined : useWatchStore.getState().playPinned({ kind: 'playlist', id: p.id }, p.title))}
              >
                {mode === 'list' ? null : (
                  <span className="wcp-pic">
                    <YtThumb src={p.thumb} className="wcp-thumb" />
                    {mode === 'large' ? <span className="wcp-chip">{videosLine(p.count)}</span> : null}
                  </span>
                )}
                <span className="wcp-text">
                  <span className="wcp-title">{p.title}</span>
                  {mode === 'large' ? null : <span className="wcp-meta">{videosLine(p.count)}</span>}
                </span>
              </button>
              <SongsButton list={{ kind: 'playlist', id: p.id, cover: p.thumb, count: p.count, opener: `chlist:${p.id}` }} name={p.title} className="wcp-songs" />
              <button
                type="button"
                className="ws-add wcp-add"
                aria-label={`Save or pin the playlist ${p.title}`}
                aria-haspopup="menu"
                aria-expanded={menu?.id === p.id}
                {...tip('Save or pin', { beside: '.w-card, .lib' })}
                onClick={(e) => {
                  const anchor = e.currentTarget;
                  setMenu((m) => (m?.id === p.id ? null : { id: p.id, anchor }));
                }}
              >
                <IconPlus size={20} aria-hidden="true" />
              </button>
            </li>
          );
        })}
      </ol>
      {menu && menuList && host ? <PlaylistMenu list={menuList} anchor={menu.anchor} host={host} limit={scroll.current} onClose={() => setMenu(null)} /> : null}
    </>
  );
}
