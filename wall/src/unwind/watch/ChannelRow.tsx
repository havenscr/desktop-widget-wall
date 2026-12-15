import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { IconPencil, IconX } from '@tabler/icons-react';
import { FitTitle } from '../../ui/FitTitle';
import { tip } from '../../ui/HoverTip';
import { useRemeasure } from '../../ui/useRemeasure';
import { channelView, useChannelData } from './channelStore';
import { agoText, tagWords } from './listView';
import { kindName, refKey } from './links';
import type { ListMode } from './listViewStore';
import { RowLead } from './ListRows';
import { SubLine, TagDots } from './TagDots';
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

/** What a channel row without an upload says, by state: reading, could not read, read and none there. */
export const NO_UPLOAD_TEXT = { checking: 'Checking for uploads', failed: 'Could not check for uploads', empty: 'No uploads found' } as const;
/** The same three states in the list view's 40 px row, where the text beside the name must stay short so the name keeps its line (the full sentence is the row's hover tip and spoken name). */
export const NO_UPLOAD_SHORT = { checking: 'Checking', failed: 'Check failed', empty: 'No uploads' } as const;

/**
 * The text of a channel row in the small and large views, built exactly like a video row's (the shared fitted title in the same box over a
 * one-line 16 px sub line in the same box). The sub line is "Newest: <title>, 2d ago" when that fits the line whole, else the short form
 * ("New upload 2d ago", "No uploads", "Checking", "Check failed"); the full sentence and the newest title are the row's hover tip and spoken name.
 * `SubLine` measures it, with the dots of the channel's tags at its end. Never an ellipsis, and the row never grows to make room.
 */
function ChannelText({ name, full, short, tags }: { name: string; full: string; short: string; tags?: readonly string[] }) {
  return (
    <span className="w-text w-chtext">
      <FitTitle top={18} boxH={40} lh={1.1} className="w-label">
        {name}
      </FitTitle>
      <SubLine className="w-chsub" text={full} short={short} tags={tags} />
    </span>
  );
}

/**
 * A channel's name in the list view: the shared fitted title, on one line (shrunk toward 16 px, as the siblings step down) whenever one line holds it at 16 px,
 * else in the sibling's two-line box. So a short word beside it never makes a name that fits wrap.
 */
function ListName({ name }: { name: string }) {
  const holder = useRef<HTMLSpanElement>(null);
  const lab = useRef<HTMLElement | null>(null);
  const [two, setTwo] = useState(false);
  const measure = useCallback(() => {
    const el = lab.current ?? holder.current?.querySelector<HTMLElement>('.w-label') ?? null;
    if (!el) return;
    const was = [el.style.whiteSpace, el.style.fontSize];
    el.style.whiteSpace = 'nowrap';
    el.style.fontSize = '16px';
    const over = el.scrollWidth > el.clientWidth + 1;
    [el.style.whiteSpace, el.style.fontSize] = was;
    setTwo(over);
  }, []);
  useLayoutEffect(() => {
    lab.current = holder.current?.querySelector<HTMLElement>('.w-label') ?? null;
    measure();
  }, [measure, name]);
  useRemeasure(lab, measure);
  return (
    <span ref={holder} style={{ display: 'contents' }}>
      <FitTitle top={20} boxH={two ? 40 : 22} lh={1.1} className="w-label">
        {name}
      </FitTitle>
    </span>
  );
}

interface Props {
  item: SavedItem;
  mode: ListMode;
  now: number;
  /** A call is on: video waits (the same rule as every other row). */
  inCall: boolean;
  /** The video in the frame, if any: a row is On while its newest upload plays. */
  playingId: string | null;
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
export function ChannelRow({ item, mode, now, inCall, playingId, onBefore, onMenu, onRename, onRemove, rowKey }: Props) {
  const data = useChannelData();
  const key = rowKey ?? refKey(item);
  const view = channelView(item, data.feeds[item.id], data.shorts, data.loaded, data.busy);
  const newest = view.newest;
  const on = newest !== undefined && playingId === newest.id;
  const none = !newest;
  const age = newest ? agoText(newest.at, now) : '';
  const sub = none ? NO_UPLOAD_TEXT[view.state === 'ok' ? 'empty' : view.state] : null;
  const badge = view.fresh > 0 ? newText(view.fresh) : null;
  const state = view.state === 'ok' ? 'empty' : view.state;
  const short = none ? NO_UPLOAD_SHORT[state] : null;
  const label = `${item.label}${newest ? `, newest ${newest.title}, ${age}` : `, ${sub!.toLowerCase()}`}${badge ? `, ${badge}` : ''}${tagWords(item.tags)}`;
  const base = none ? sub! : inCall && !on ? 'Video waits until the call ends' : on ? `${newest!.title} is on` : `Play the newest upload from ${item.label} (${kindName('channel').toLowerCase()})`;
  // The row's hover tip carries the full sentence and the newest title whichever form the sub line shows.
  const title = newest ? `${base}. Newest: ${newest.title}, ${age}` : base;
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
          {mode === 'list' ? <ListName name={item.label} /> : <ChannelText name={item.label} full={newest ? `Newest: ${newest.title}, ${age}` : sub!} short={newest ? `New upload ${age}` : short!} tags={item.tags} />}
          <TagDots tags={item.tags} label={item.label} mode={mode} />
          {mode === 'list' && short ? <span className="w-count">{short}</span> : null}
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
