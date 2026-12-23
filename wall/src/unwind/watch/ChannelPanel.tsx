import { useEffect, useImperativeHandle, useRef, useState, type ReactNode, type RefObject } from 'react';
import { IconBrandYoutube, IconChevronLeft, IconPlus } from '@tabler/icons-react';
import { useSignalStore } from '../../signals/store';
import { tip } from '../../ui/HoverTip';
import { videosLine } from '../ytmusic/model';
import { YtEmpty, YtState } from '../ytmusic/YtParts';
import { playUpload } from './ChannelPage';
import { ChannelFace } from './ChannelRow';
import { canRead, readFeed, readLists, readVideos, useChannelBrowse } from './channelBrowse';
import { ChannelVideos, MoreFailed, canRetry, coverLine, matchLine, useReadOn } from './ChannelVideos';
import { LIST_SORTS, matchVideos, pickChannelMode, pickChannelSort, sortVideos, useChannelView } from './channelView';
import { LibraryField } from './LibraryField';
import { RailRow } from './LibraryRail';
import { ModeSwitch } from './ModeSwitch';
import { nameTip } from './nameTip';
import { PlaylistMenu } from './PlaylistMenu';
import type { SavedItem } from './saved';
import { closeChannelPage, isLinkText, type ChannelPageRef } from './searchStore';
import { SortChip } from './SortChip';
import { useWatchStore } from './store';
import { useSearchBox } from './useSearchBox';
import { useChannelUploads } from './useChannelUploads';
import { FollowButton, channelFacts } from './WatchSearch';

/**
 * A channel in the big panel, from the small card's expand button or from a result there. The Library's bar is about the
 * channel (Back in place of the title, words that narrow its videos, the channel's order and view), its left side holds the
 * channel and its playlists, and the videos of the part picked fill the rest. Escape empties the box, then leaves the channel.
 */
export function ChannelPanel({ page, covered, under, host, clear }: { page: ChannelPageRef; /** A songs page shows over it. */ covered: boolean; /** What Back goes to. */ under: 'Library' | 'Results'; host: HTMLElement | null; /** Empties the box and says whether it held anything: Escape does that first, wherever in the panel the focus is. */ clear: RefObject<(() => boolean) | null> }) {
  const { id } = page;
  const [text, setText] = useState('');
  const words = isLinkText(text) ? '' : text.trim();
  const own = useChannelUploads(id, words);
  const { data, ready } = own;
  const { info, feed, lists } = data;
  const mode = useChannelView((s) => s.mode);
  const order = useChannelView((s) => s.sort);
  const inCall = useSignalStore((s) => s.call !== null);
  const playingVideo = useWatchStore((s) => (s.playing?.kind === 'video' ? s.playing.id : null));
  const playlists = ready && lists.state === 'ok' ? lists.value.items : [];
  // Nothing picked yet: the videos, or the first playlist when the card came from its Playlists tab.
  const [chosen, setChosen] = useState<string | null | undefined>(undefined);
  const wanted = chosen === undefined ? (page.tab === 'playlists' ? playlists[0]?.id : null) : chosen;
  const list = playlists.find((p) => p.id === wanted) ?? null;
  const [refused, setRefused] = useState<string | null>(null);
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const body = useRef<HTMLDivElement>(null);
  // A pasted link is saved to the list from here, and the channel stays open. Its row belongs to the Library under this: no name field opens there.
  const box = useSearchBox({ setText, toField: () => field.current?.focus(), onSaved: () => undefined, stay: true });
  useImperativeHandle(clear, () => () => {
    if (!text) return false;
    setText('');
    field.current?.focus();
    return true;
  });

  const listId = list?.id ?? own.listId;
  const pages = list ? data.videos[list.id] : own.pages;
  const sort = list ? order : own.sort;
  const all = list ? (pages?.items ?? []) : own.all;
  const shown = list ? sortVideos(matchVideos(all, words), sort) : own.shown;
  const wantsAll = own.wantsAll || sort !== 'newest';
  const onScroll = useReadOn(body, id, listId, pages, wantsAll);
  const picked = list?.id;
  useEffect(() => {
    // Its first page only: picked again, it stands as it was read.
    if (picked && !useChannelBrowse.getState().channels[id]?.videos[picked]) void readVideos(id, picked);
  }, [id, picked]);
  useEffect(() => {
    field.current?.focus({ preventScroll: true });
  }, []);
  // Another part, order or words start at the top.
  useEffect(() => {
    if (body.current) body.current.scrollTop = 0;
    setMenu(null);
  }, [listId, sort, words]);

  const name = info?.title || page.name || (feed.state === 'ok' ? feed.value.name : '') || 'Channel';
  const pic = info?.pic ?? page.pic;
  const face = { kind: 'channel', id, label: name, ...(pic ? { pic } : {}) } as SavedItem;
  // The count of videos is on its own row under this.
  const facts = info ? channelFacts({ subscribers: info.subscribers, videos: null }).replace(/^Channel( · )?/, '') : '';
  const total = list ? list.count : (info?.videos ?? null);
  const line = words ? matchLine(shown.length, all.length, pages, total, { first: list !== null, reading: ready }) : coverLine(pages, wantsAll, all.length, total, list !== null);

  let videos: ReactNode;
  if (shown.length > 0)
    videos = (
      <>
        <ChannelVideos videos={shown} mode={mode} playingId={playingVideo} onPlay={(v) => (list ? useWatchStore.getState().playPinned({ kind: 'video', id: v.id }, v.title) : playUpload(id, v))} />
        <MoreFailed id={id} listId={listId} pages={pages} />
      </>
    );
  else if (all.length > 0)
    videos = (
      <>
        <YtEmpty text={pages && (pages.loading || (ready && canRead(pages) && pages.next !== null)) ? 'No match yet. Still reading.' : 'No video here has those words in its name.'} />
        <MoreFailed id={id} listId={listId} pages={pages} />
      </>
    );
  else if (list) videos = pages?.problem ? <YtState problem={pages.problem} onRetry={() => void readVideos(id, listId, true)} /> : <YtEmpty text={pages?.loaded ? 'No videos to show in this playlist.' : 'Reading the videos'} />;
  else if (feed.state === 'loading' || pages?.loading) videos = <YtEmpty text="Reading the uploads" />;
  else if (feed.state === 'failed' && !pages?.loaded) videos = <YtState problem={feed.problem} onRetry={() => readFeed(id)} />;
  else videos = canRetry(pages) ? <MoreFailed id={id} listId={listId} pages={pages} /> : <YtEmpty text="No uploads yet." />;

  const backTip = under === 'Results' ? 'Back to the search results' : 'Back to the library';
  return (
    <div className="chp" hidden={covered} role="region" aria-label={`Channel ${name}`}>
      <button type="button" className="chp-back" aria-label={backTip} {...tip(backTip)} onClick={closeChannelPage}>
        <IconChevronLeft size={20} stroke={2.4} aria-hidden="true" />
        {under}
      </button>
      <LibraryField
        field={field}
        label={`Search ${name}`}
        value={text}
        {...tip('Words narrow the videos as you type. A link is saved to your list.')}
        onChange={(e) => {
          setText(e.target.value);
          box.dropOffer();
        }}
        // Words are never sent to YouTube's search from here.
        onSubmit={() => isLinkText(text) && box.submit(text)}
      />
      <div className="lib-sort">
        <SortChip value={sort} choices={list ? LIST_SORTS : own.sorts} onPick={pickChannelSort} hint="Change the order of the videos" />
      </div>
      <div className="lib-mode">
        <ModeSwitch mode={mode} onMode={pickChannelMode} />
      </div>
      {box.errLine || box.offerLine ? (
        <div className="lib-drop">
          <div className="lib-slip">
            {box.errLine}
            {box.offerLine}
          </div>
        </div>
      ) : null}
      {/* Its children are the rows the rail comes to rest on, so they stand side by side, without groups. */}
      <nav className="lib-rail" aria-label={`Parts of ${name}`}>
        <div className="chp-card">
          <ChannelFace key={`${id}:${pic ?? ''}`} item={face} />
          <span key={`name:${name}`} className="wcp-name" {...nameTip(name)}>
            {name}
          </span>
          {facts ? <span className="wcp-facts">{facts}</span> : null}
          <FollowButton channel={{ id, title: name, pic: pic ?? null }} onRefused={setRefused} className="wcp-follow" />
        </div>
        <RailRow name="Videos" count={own.count} on={list === null} hint={`Everything ${name} put up`} icon={<IconBrandYoutube size={20} stroke={1.8} aria-hidden="true" />} onPick={() => setChosen(null)} />
        {playlists.length > 0 ? <div className="lib-rlab">PLAYLISTS</div> : null}
        {playlists.map((p) => (
          <RailRow key={p.id} rail={p.id} name={p.title} count={p.count} on={p === list} line hint={`${p.title}, ${videosLine(p.count)}`} onPick={() => setChosen(p.id)} />
        ))}
        {!ready ? <p className="chp-say">Sign in to YouTube in Tools to see this channel&apos;s playlists.</p> : null}
        {ready && lists.state === 'failed' ? (
          <div className="chp-say" role="status">
            Could not read the playlists.
            <button type="button" className="sp-btn" onClick={() => readLists(id)}>
              Retry
            </button>
          </div>
        ) : null}
      </nav>
      {list ? (
        <div className="chp-head">
          <span key={list.id} className="chp-lname" {...nameTip(list.title)}>
            {list.title}
          </span>
          <span className="chp-lsub" role="status">
            {line ?? videosLine(list.count)}
          </span>
          <button
            type="button"
            className="sp-btn fill chp-play"
            aria-disabled={inCall || undefined}
            aria-label={`Play all of ${list.title}`}
            {...tip(inCall ? 'Video waits until the call ends' : 'Play this playlist on the wall')}
            onClick={() => (inCall ? undefined : useWatchStore.getState().playPinned({ kind: 'playlist', id: list.id }, list.title))}
          >
            Play all
          </button>
          <button
            type="button"
            className="chp-more"
            aria-label={`Save or pin the playlist ${list.title}`}
            aria-haspopup="menu"
            aria-expanded={menu !== null}
            {...tip('Save or pin')}
            onClick={(e) => {
              const anchor = e.currentTarget;
              setMenu((m) => (m ? null : anchor));
            }}
          >
            <IconPlus size={20} aria-hidden="true" />
          </button>
        </div>
      ) : line ? (
        <div className="wcp-line" role="status">
          {line}
        </div>
      ) : null}
      <div key={listId} ref={body} className={`ws-scroll chp-body${list ? ' headed' : line ? ' lined' : ''}`} role="group" aria-label={list ? list.title : 'Videos'} tabIndex={0} onScroll={onScroll}>
        {videos}
      </div>
      {refused ? (
        <div className="w-err lib-err" role="alert">
          {refused}
        </div>
      ) : null}
      {menu && list && host ? <PlaylistMenu list={list} anchor={menu} host={host} onClose={() => setMenu(null)} /> : null}
    </div>
  );
}
