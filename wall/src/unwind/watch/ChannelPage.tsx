import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { IconChevronLeft } from '@tabler/icons-react';
import type { YtChannel } from '../../music/youtube';
import { tip } from '../../ui/HoverTip';
import { compactCount } from '../ytmusic/model';
import { YtEmpty, YtState } from '../ytmusic/YtParts';
import { ChannelFace } from './ChannelRow';
import { readFeed, readLists, type ChanVideo } from './channelBrowse';
import { ChannelLists } from './ChannelLists';
import { noteChannel } from './channelOf';
import { ChannelVideos, MoreFailed, canRetry, coverLine, useReadOn } from './ChannelVideos';
import { pickChannelSort, useChannelView } from './channelView';
import { nameTip } from './nameTip';
import type { SavedItem } from './saved';
import { closeChannelPage, pickChannelTab, type ChannelPageRef, type ChannelTab } from './searchStore';
import { SortChip } from './SortChip';
import { useWatchStore } from './store';
import { useChannelUploads } from './useChannelUploads';
import { FollowButton, channelFacts } from './WatchSearch';

export { BUSY_RETRY_MS, keepLists } from './channelBrowse';
export { uploadAge } from './ChannelVideos';

const TABS: ChannelTab[] = ['uploads', 'playlists'];

/** "1.2M subscribers · 340 videos": the channel's counts (a hidden or unknown count is left out). */
export function pageFacts(c: Pick<YtChannel, 'subscribers' | 'videos'>): string {
  return channelFacts(c).replace(/^Channel( · )?/, '');
}

/** What a video of the channel's page plays as: alone, on the wall, with its channel remembered for the now-playing line. */
export function playUpload(channelId: string, v: ChanVideo): void {
  noteChannel(v.id, channelId);
  useWatchStore.getState().playPinned({ kind: 'video', id: v.id }, v.title);
}

/** Escape on the channel's page, or on its controls in the card's head: back the way it came, unless a menu is open (it closes first). */
export function escapeChannel(e: KeyboardEvent): void {
  if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('.w-pop, .u-lib-menu')) return;
  e.preventDefault();
  e.stopPropagation();
  closeChannelPage();
}

/**
 * A channel's page inside the Watch card, opened from a found channel's chevron, a channel name on a found video, or the
 * now-playing channel line. One head row holds Back, the channel's face, name and counts, and Follow; then two tabs, with the
 * order at the end of their row. Uploads starts as the channel's public feed (no sign-in) and goes on with everything the
 * channel put up, 50 at a time as it scrolls. Playlists is one signed-in read. The view switch and the button to the big panel
 * are the card head's. A tap on a tile plays it on the wall. Back and Escape go back the way the page came.
 */
export function ChannelPage({ page, covered = false, behind = false }: { page: ChannelPageRef; /** A songs page shows over it: it stays drawn, hidden. */ covered?: boolean; /** The Library is open over the card: this page reads nothing on until it is in front again. */ behind?: boolean }) {
  const { id } = page;
  const tab = page.tab ?? 'uploads';
  const { data, ready, listId, pages, sort, sorts, all, shown, wantsAll, count } = useChannelUploads(id);
  const { info, feed, lists } = data;
  const mode = useChannelView((s) => s.mode);
  const playingVideo = useWatchStore((s) => (s.playing?.kind === 'video' ? s.playing.id : null));
  const [refused, setRefused] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const onScroll = useReadOn(scroll, id, listId, pages, wantsAll, tab === 'uploads' && !behind);
  // The page takes the focus as it opens (from the card's chevron, a video's channel name or the now-playing line), so Escape and Tab start here.
  useEffect(() => {
    root.current?.focus({ preventScroll: true });
  }, []);
  // Another order starts at its top.
  const order = useRef(sort);
  useEffect(() => {
    if (order.current !== sort && scroll.current) scroll.current.scrollTop = 0;
    order.current = sort;
  }, [sort]);

  const name = info?.title || page.name || (feed.state === 'ok' ? feed.value.name : '') || 'Channel';
  const pic = info?.pic ?? page.pic;
  const face = { kind: 'channel', id, label: name, ...(pic ? { pic } : {}) } as SavedItem;
  const facts = info ? pageFacts(info) : '';
  const backTo = page.from === 'results' ? 'Back to the search results' : 'Back to the watch list. The video keeps playing.';

  const tabKey = (ev: KeyboardEvent) => {
    const i = TABS.indexOf(tab);
    const to = ev.key === 'ArrowRight' ? (i + 1) % TABS.length : ev.key === 'ArrowLeft' ? (i + TABS.length - 1) % TABS.length : ev.key === 'Home' ? 0 : ev.key === 'End' ? TABS.length - 1 : -1;
    if (to < 0) return;
    ev.preventDefault();
    pickChannelTab(TABS[to]!);
    root.current?.querySelector<HTMLElement>(`#wcp-tab-${TABS[to]}`)?.focus();
  };
  const tabButton = (t: ChannelTab) => {
    const on = tab === t;
    return (
      <button key={t} id={`wcp-tab-${t}`} type="button" role="tab" className={`wcp-tab${on ? ' on' : ''}`} aria-selected={on} aria-controls={on ? `wcp-panel-${t}` : undefined} tabIndex={on ? 0 : -1} onClick={() => pickChannelTab(t)} onKeyDown={tabKey}>
        {t === 'uploads' ? 'Uploads' : 'Playlists'} <span className="wcp-tn">{t === 'uploads' ? count : ready && lists.state === 'ok' ? compactCount(lists.value.items.length) : ''}</span>
      </button>
    );
  };

  const line = tab === 'uploads' ? coverLine(pages, wantsAll, all.length, info?.videos ?? null) : null;
  let panel;
  if (tab === 'uploads') {
    if (shown.length > 0)
      panel = (
        <>
          <ChannelVideos videos={shown} mode={mode} ageOnly playingId={playingVideo} onPlay={(v) => playUpload(id, v)} />
          <MoreFailed id={id} listId={listId} pages={pages} />
        </>
      );
    else if (feed.state === 'loading' || pages?.loading) panel = <YtEmpty text="Reading the uploads" />;
    else if (feed.state === 'failed' && !pages?.loaded) panel = <YtState problem={feed.problem} onRetry={() => readFeed(id)} />;
    else panel = canRetry(pages) ? <MoreFailed id={id} listId={listId} pages={pages} /> : <YtEmpty text="No uploads yet." />;
  } else if (!ready) panel = <YtEmpty text="Sign in to YouTube in Tools to see this channel's playlists." />;
  else if (lists.state === 'loading') panel = <YtEmpty text="Reading the playlists" />;
  else if (lists.state === 'failed') panel = <YtState problem={lists.problem} onRetry={() => readLists(id)} />;
  else if (lists.value.items.length === 0) panel = <YtEmpty text="No public playlists." />;
  else panel = <ChannelLists items={lists.value.items} mode={mode} root={root} scroll={scroll} />;

  return (
    <div ref={root} hidden={covered} className="ws wcp" role="region" aria-label={`Channel ${name}`} tabIndex={-1} onKeyDown={escapeChannel}>
      <div className="wcp-head">
        <button type="button" className="wcp-back" aria-label={backTo} {...tip(backTo, { beside: '.w-card, .lib' })} onClick={closeChannelPage}>
          <IconChevronLeft size={20} stroke={2.4} aria-hidden="true" />
        </button>
        <ChannelFace key={`${id}:${pic ?? ''}`} item={face} />
        <span className="wcp-who">
          {/* A name or counts read late are a new element, so an open tip with the old ones closes. */}
          <span key={`name:${name}`} className="wcp-name" {...nameTip(name)}>
            {name}
          </span>
          {facts ? (
            <span key={`facts:${facts}`} className="wcp-facts" {...nameTip(facts)}>
              {facts}
            </span>
          ) : null}
        </span>
        <FollowButton channel={{ id, title: name, pic: pic ?? null }} onRefused={setRefused} className="wcp-follow" />
      </div>
      <div className="wcp-bar">
        <div className="wcp-tabs" role="tablist" aria-label="Channel">
          {TABS.map(tabButton)}
        </div>
        {tab === 'uploads' ? <SortChip value={sort} choices={sorts} onPick={pickChannelSort} hint="Change the order of the videos" /> : null}
      </div>
      {line ? (
        <div className="wcp-line" role="status">
          {line}
        </div>
      ) : null}
      <div ref={scroll} className="ws-scroll wcp-scroll" role="tabpanel" id={`wcp-panel-${tab}`} aria-labelledby={`wcp-tab-${tab}`} tabIndex={0} onScroll={tab === 'uploads' ? onScroll : undefined}>
        {panel}
      </div>
      {refused ? (
        <div className="w-err" role="alert">
          {refused}
        </div>
      ) : null}
    </div>
  );
}
