import { useState, type ReactNode } from 'react';
import { IconPencil, IconX } from '@tabler/icons-react';
import { tip } from '../../ui/HoverTip';
import { channelView, useChannelData } from './channelStore';
import { agoText } from './listView';
import { kindName, refKey } from './links';
import type { ListMode } from './listViewStore';
import { RowLead, RowText } from './ListRows';
import { useWatchStore } from './store';
import type { SavedItem } from './saved';

/** Two letters for a channel's tile: the first letters of its first two words, else its first two characters, in capitals. */
export function initials(label: string): string {
  const words = label.split(/\s+/).filter(Boolean);
  const letters = words.length >= 2 ? [words[0]!, words[1]!].map((w) => Array.from(w)[0]!) : Array.from(words[0] ?? '?').slice(0, 2);
  return letters.join('').toLocaleUpperCase();
}

/** What a channel row's lead shows: its picture when it has one that loads, else the initials tile. */
export function ChannelFace({ item }: { item: SavedItem }) {
  const [bad, setBad] = useState(false);
  if (item.pic && !bad) return <img className="w-chpic" src={item.pic} alt="" referrerPolicy="no-referrer" loading="lazy" draggable={false} onError={() => setBad(true)} />;
  return <span className="w-chinit">{initials(item.label)}</span>;
}

/** The count of uploads the owner has not seen: "2 new" (the row's badge). */
export function newText(n: number): string {
  return `${n} new`;
}

interface Props {
  item: SavedItem;
  mode: ListMode;
  now: number;
  /** A call is on: video waits (the same rule as every other row). */
  inCall: boolean;
  /** The video in the frame, if any: a row is On while its newest upload plays. */
  playingId: string | null;
  /** The row's tag pills, built by the card or the library (they share one measuring component). */
  tags: ReactNode;
  /** Runs before a play (the card closes an open draft). */
  onBefore?: () => void;
  onMenu: (e: { currentTarget: HTMLElement; preventDefault: () => void }, byKeyboard: boolean) => void;
  onRename: () => void;
  onRemove: () => void;
  /** The selector the focus returns to is the same in both places: `.w-play` inside the row. */
  rowKey?: string;
}

/**
 * A saved YouTube channel as a row of the Watch list (the card and the library draw the same one): a picture or initials tile,
 * its name, "Newest: <title>, 2d ago" under it, and a "2 new" badge. A click plays the newest upload (never a Short that is known to be
 * one) as a video; the row is On while that video plays. A channel with no upload found is disabled and says so.
 */
export function ChannelRow({ item, mode, now, inCall, playingId, tags, onBefore, onMenu, onRename, onRemove, rowKey }: Props) {
  const data = useChannelData();
  const key = rowKey ?? refKey(item);
  const view = channelView(item, data.feeds[item.id], data.shorts, data.loaded);
  const newest = view.newest;
  const on = newest !== undefined && playingId === newest.id;
  const none = !newest;
  const sub = view.checking ? 'Checking for uploads' : none ? 'No uploads found' : null;
  const badge = view.fresh > 0 ? newText(view.fresh) : null;
  const label = `${item.label}${newest ? `, newest ${newest.title}, ${agoText(newest.at, now)}` : none && !view.checking ? ', no uploads found' : ''}${badge ? `, ${badge}` : ''}`;
  const title = none ? sub! : inCall && !on ? 'Video waits until the call ends' : on ? `${newest!.title} is on` : `Play the newest upload from ${item.label} (${kindName('channel').toLowerCase()})`;
  const subNode = newest ? (
    <span className="w-chsub">
      <span className="w-chsub-k">Newest:&nbsp;</span>
      <span className="w-chsub-t">{newest.title}</span>
      <span className="w-chsub-a">, {agoText(newest.at, now)}</span>
    </span>
  ) : (
    sub
  );
  return (
    <li data-key={key} className="w-item">
      <div
        className={`w-row ch-row${on ? ' on' : ''}${none ? ' none' : ''}`}
        onContextMenu={(e) => onMenu(e, false)}
        onKeyDown={(e) => {
          if ((e.key === 'F10' && e.shiftKey) || e.key === 'ContextMenu') onMenu(e, true);
        }}
      >
        <button
          type="button"
          className="w-play"
          disabled={none || (inCall && !on)}
          title={title}
          aria-pressed={on}
          aria-label={label}
          onClick={() => {
            onBefore?.();
            if (on || !newest) return;
            useWatchStore.getState().playChannel(refKey(item), newest);
          }}
        >
          <RowLead item={item} mode={mode} glyph={<ChannelFace item={item} />} tipProps={tip(kindName('channel'))} badge={mode === 'list' ? null : badge} />
          <RowText item={item} mode={mode} subNode={subNode}>
            {item.label}
          </RowText>
          {tags}
          {mode === 'list' && sub ? <span className="w-count">{sub}</span> : null}
          {mode === 'list' && badge ? <span className="w-newbadge">{badge}</span> : null}
          {on ? <span className="w-on">On</span> : null}
        </button>
        <button type="button" className="w-mini" title={`Rename ${item.label}`} aria-label={`Rename ${item.label}`} onClick={() => (onBefore?.(), onRename())}>
          <IconPencil size={18} aria-hidden="true" />
        </button>
        <button type="button" className="w-mini" title={`Remove ${item.label} from the list`} aria-label={`Remove ${item.label}`} onClick={() => (onBefore?.(), onRemove())}>
          <IconX size={18} aria-hidden="true" />
        </button>
      </div>
    </li>
  );
}
