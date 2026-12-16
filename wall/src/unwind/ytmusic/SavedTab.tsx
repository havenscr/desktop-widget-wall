import { useEffect, useRef, useState } from 'react';
import { IconArrowsShuffle, IconBrandYoutube, IconListDetails, IconPlayerPlayFilled, IconPlus, IconTrash } from '@tabler/icons-react';
import { tip } from '../../ui/HoverTip';
import { libraryMenuOpen } from '../watch/libraryMenuModel';
import { libraryHandlers } from '../watch/libraryOpen';
import { openMusicList } from '../watch/openInBrowser';
import { artBackground } from '../watch/pins';
import { EMPTY_LINE, FULL_LINE, MAX_MUSIC, SAVED_LINE, WEB_LINE, addMusicList, coverUrl, initials, kindOf, refreshInfo, removeMusicList, tileLine, useMusicLists, type MusicList } from './musicLists';
import { LONG_TITLE, YtThumb, gridKey } from './YtParts';
import { openList, type ListRef } from './openList';

/** A saved tile as a cover: a video plays, a list opens its songs. */
export const refOf = (l: MusicList): ListRef => ({ kind: l.video ? 'video' : kindOf(l.id) === 'album' ? 'album' : 'playlist', id: l.id, title: l.title, by: l.channel ?? null, count: l.count ?? null, thumb: coverUrl(l) });

/** A drawn cover for a list with no picture: the pin's colours and two letters. */
function DrawnCover({ l }: { l: MusicList }) {
  return (
    <span className="sp-cover sp-tilecover yt-cover yt-drawn" style={{ background: artBackground(`playlist:${l.id}`) }} aria-hidden="true">
      <span>{initials(l.title)}</span>
    </span>
  );
}

function MusicTile({ l }: { l: MusicList }) {
  const [openFailed, setOpenFailed] = useState(false);
  const cover = coverUrl(l);
  const open = () => {
    if (!l.web) {
      openList(refOf(l));
      return;
    }
    // A list the wall cannot read opens in YouTube Music in the default browser.
    void openMusicList(l.id).then((ok) => setOpenFailed(!ok));
  };
  const menu = libraryHandlers({
    entry: { kind: l.video ? 'video' : 'playlist', id: l.id, name: l.title, art: cover && cover.startsWith('https:') ? cover : undefined },
    name: l.title,
    actions: () => [
      ...(l.video
        ? [{ id: 'play', label: 'Play', icon: <IconPlayerPlayFilled size={20} aria-hidden="true" />, run: open }]
        : l.web
        ? [{ id: 'open', label: 'Open in YouTube Music', icon: <IconBrandYoutube size={20} aria-hidden="true" />, run: open }]
        : [
            { id: 'play', label: 'Play', icon: <IconPlayerPlayFilled size={20} aria-hidden="true" />, run: () => openList(refOf(l), undefined, 'play') },
            { id: 'shuffle', label: 'Shuffle', icon: <IconArrowsShuffle size={20} aria-hidden="true" />, run: () => openList(refOf(l), undefined, 'shuffle') },
            { id: 'songs', label: 'Songs', icon: <IconListDetails size={20} aria-hidden="true" />, run: () => openList(refOf(l)) },
          ]),
      { id: 'remove', label: 'Remove from Saved', icon: <IconTrash size={20} aria-hidden="true" />, run: () => removeMusicList(l.id) },
    ],
  });
  const line = tileLine(l);
  const card = tip(() => (
    <div className="sp-tipline">
      <b>{l.title}</b>
      <span>{line}</span>
      <span>{openFailed ? 'Could not open the browser' : l.video ? 'Click to play it on the wall' : l.web ? 'Click to open it in YouTube Music' : 'Click to see its songs'}</span>
    </div>
  ));
  return (
    <div className="sp-tilebox">
      <button
        type="button"
        className={`sp-tile yt-tile yt-mtile${l.web ? ' web' : ''}`}
        data-list={l.id}
        onKeyDown={(e) => {
          if (!menu.onMenuKey(e)) gridKey(e);
        }}
        onContextMenu={menu.onContextMenu}
        {...card}
        onMouseEnter={(e) => (libraryMenuOpen() ? undefined : card.onMouseEnter(e))}
        onFocus={(e) => (libraryMenuOpen() ? undefined : card.onFocus(e))}
        onClick={open}
      >
        {cover ? <YtThumb src={cover} className="sp-tilecover yt-cover" /> : <DrawnCover l={l} />}
        <span className={`sp-tname2${l.title.length > LONG_TITLE ? ' long' : ''}`}>{l.title}</span>
        <span className={`sp-tline yt-count${line === WEB_LINE ? ' web' : ''}`}>{line}</span>
      </button>
    </div>
  );
}

/** The last tile: "Add a list", which becomes a paste field with Add and Cancel and a line for what went wrong. */
function AddTile({ full }: { full: boolean }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLInputElement | null>(null);
  const addBtn = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (open) field.current?.focus();
  }, [open]);
  const close = () => {
    setOpen(false);
    setText('');
    setError(null);
    requestAnimationFrame(() => addBtn.current?.focus());
  };
  const add = async () => {
    if (busy) return;
    setBusy(true);
    const r = await addMusicList(text);
    setBusy(false);
    if (r.ok) close();
    else setError(r.error);
  };
  if (!open)
    return (
      <div className="sp-tilebox">
        <button
          ref={addBtn}
          type="button"
          className="sp-tile yt-tile yt-addtile"
          aria-disabled={full}
          data-disabled={full ? '' : undefined}
          {...tip(full ? FULL_LINE : 'Paste a YouTube Music list’s Share link')}
          onKeyDown={gridKey}
          onClick={() => !full && setOpen(true)}
        >
          <span className="yt-addbox">
            <IconPlus size={34} stroke={1.6} aria-hidden="true" />
          </span>
          <span className="sp-tname2">Add a list</span>
          <span className="sp-tline yt-count">Paste its link</span>
        </button>
      </div>
    );
  return (
    <div className="sp-tilebox">
      <form
        className="yt-addform"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <label className="yt-addlabel" htmlFor="yt-addlink">
          Paste a list&rsquo;s Share link
        </label>
        <input
          id="yt-addlink"
          ref={field}
          type="text"
          value={text}
          maxLength={2048}
          spellCheck={false}
          autoComplete="off"
          placeholder="music.youtube.com/playlist?list="
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? 'yt-adderr' : undefined}
          onChange={(e) => {
            setText(e.target.value);
            setError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              close();
            }
          }}
        />
        <span className="yt-addbtns">
          <button type="submit" className="sp-btn fill" disabled={busy}>
            Add
          </button>
          <button type="button" className="sp-btn plain" onClick={close}>
            Cancel
          </button>
        </span>
        {error ? (
          <span id="yt-adderr" className="yt-adderr" role="alert">
            {error}
          </span>
        ) : null}
      </form>
    </div>
  );
}

/**
 * The Saved tab: the covers kept with a bookmark on Discover and the lists pasted in (YouTube gives an app no way to read
 * the YouTube Music library itself), as square tiles, four across at rest and five tall, with "Add a list" last. A tile opens its songs;
 * a list the wall cannot read opens in YouTube Music. The lists' names, counts and covers are read again once a day.
 */
export function SavedTab({ visible }: { visible: boolean }) {
  const lists = useMusicLists((s) => s.lists);
  useEffect(() => {
    if (visible) void refreshInfo();
  }, [visible]);
  return (
    <div className="yt-scroll">
      <p className={`yt-tabline${lists.length === 0 ? ' empty' : ''}`}>{lists.length === 0 ? EMPTY_LINE : SAVED_LINE}</p>
      <div className="yt-grid square">
        {lists.map((l) => (
          <MusicTile key={l.id} l={l} />
        ))}
        <AddTile full={lists.length >= MAX_MUSIC} />
      </div>
    </div>
  );
}
