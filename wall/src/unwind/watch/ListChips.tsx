import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { tip } from '../../ui/HoverTip';
import { type ChipCounts, type ChipId, type GroupBy, type ListSort } from './listView';
import type { RestMode } from './listViewStore';
import { SortChip } from './SortChip';
import { useWatchStore } from './store';
import { tagStyle } from './TagDots';
import { tagOf } from './tagSet';
import { TAG_ICONS } from './rowLook';

interface Props {
  counts: ChipCounts;
  chip: ChipId;
  sort: ListSort;
  onChip: (chip: ChipId) => void;
  onSort: (sort: ListSort) => void;
  /** The grouping, set in the sort chip's menu ("Group by"). */
  group?: GroupBy;
  onGroup?: (group: GroupBy) => void;
  /** True while the card is grown (not while it shrinks back): every chip shows, wrapping onto more lines when they do not fit one. */
  /** The card's view while it is not hovered, chosen in the sort menu. */
  rest?: RestMode;
  onRest?: (rest: RestMode) => void;
  expanded?: boolean;
  /** "Edit tags..." in the sort menu. */
  onEditTags?: () => void;
  /** The "+N" chip was tapped: grow the card so every chip shows. */
  onMore?: () => void;
}

/** The chips in order: All, Live, Videos, Playlists, Channels and Twitch (each only while one is saved), then the tags in use, in the curated set's order. */
export function chipList(counts: ChipCounts): { id: ChipId; label: string; count: number; tag?: boolean }[] {
  const out: { id: ChipId; label: string; count: number; tag?: boolean }[] = [
    { id: 'all', label: 'All', count: counts.all },
    { id: 'live', label: 'Live', count: counts.live },
    { id: 'video', label: 'Videos', count: counts.video },
    { id: 'playlist', label: 'Playlists', count: counts.playlist },
  ];
  if (counts.channel > 0) out.push({ id: 'channel', label: 'Channels', count: counts.channel });
  if (counts.twitch > 0) out.push({ id: 'twitch', label: 'Twitch', count: counts.twitch });
  for (const t of counts.tags) out.push({ id: t.chip, label: t.name, count: t.count, tag: true });
  return out;
}

/** Space between chips, and the strip's own padding on both sides (it holds the focus ring). */
const CHIP_GAP = 10;
const STRIP_PAD = 12;

/**
 * Which chips show at rest, as indexes in order: all of them when they fit `avail` px, otherwise as many whole chips as fit beside one
 * "+N" chip (`more` px wide). The chosen chip (`active`) is always shown: when it would be hidden it takes the last shown place.
 * An `avail` of 0 or less (not measured) shows them all.
 */
export function fitChips(widths: readonly number[], more: number, avail: number, active: number): number[] {
  const n = widths.length;
  const all = widths.map((_, i) => i);
  if (avail <= 0) return all;
  const span = (idx: number[]) => idx.reduce((sum, i) => sum + widths[i]!, 0) + CHIP_GAP * Math.max(0, idx.length - 1);
  if (span(all) <= avail) return all;
  for (let k = n - 1; k >= 1; k--) {
    const idx = all.slice(0, k);
    if (active >= k) idx[k - 1] = active;
    if (span(idx) + CHIP_GAP + more <= avail) return idx;
  }
  return [active >= 0 ? active : 0];
}

/** The row between the card's head and its list: the filter chips that fit whole, then a "+N" chip for the rest (it grows the card), and the sort chip. */
export function ListChips({ counts, chip, sort, onChip, onSort, group = 'none', onGroup, rest, onRest, expanded = false, onMore, onEditTags }: Props) {
  const set = useWatchStore((s) => s.tagSet);
  const strip = useRef<HTMLDivElement>(null);
  const list = chipList(counts);
  const names = list.map((c) => `${c.id}:${c.label}${c.count}`).join('|');
  // Widths are read once per set of chips (every chip and a "+N" probe drawn before the browser paints), then the row is worked out from them.
  const [meas, setMeas] = useState<{ key: string; widths: number[]; more: number } | null>(null);
  const [avail, setAvail] = useState(0);
  const measuring = !meas || meas.key !== names;
  useLayoutEffect(() => {
    const el = strip.current;
    if (!el) return;
    if (measuring) {
      const kids = Array.from(el.children) as HTMLElement[];
      setMeas({ key: names, widths: kids.slice(0, list.length).map((k) => k.offsetWidth), more: kids[list.length]?.offsetWidth ?? 0 });
    }
    setAvail(el.clientWidth - STRIP_PAD);
  });
  useEffect(() => {
    const el = strip.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(() => setAvail(el.clientWidth - STRIP_PAD));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  useEffect(() => {
    // A web font arriving changes every chip's width: read them again.
    let live = true;
    void document.fonts?.ready?.then(() => live && setMeas(null));
    return () => {
      live = false;
    };
  }, []);
  const activeAt = list.findIndex((c) => c.id === chip);
  const shown = measuring || expanded ? list.map((_, i) => i) : fitChips(meas!.widths, meas!.more, avail, activeAt);
  const hidden = measuring || expanded ? [] : list.filter((_, i) => !shown.includes(i));
  const wantFocus = useRef<string | null>(null);
  useEffect(() => {
    // The "+N" chip took the focus with it when it went: the first chip it held takes it.
    if (!expanded || !wantFocus.current) return;
    const id = wantFocus.current;
    wantFocus.current = null;
    (Array.from(strip.current?.children ?? []) as HTMLElement[]).find((k) => k.dataset.chip === id)?.focus();
  }, [expanded]);
  return (
    <div className={`w-chiprow${expanded ? ' wrap' : ''}`}>
      <div ref={strip} className={`w-chips${expanded ? ' wrap' : ''}`} role="group" aria-label="Show part of the list">
        {shown.map((i) => {
          const c = list[i]!;
          const tag = c.tag ? tagOf(set, c.label) : null;
          const Icon = tag ? TAG_ICONS[tag.icon].Icon : null;
          return (
            <button key={c.id} type="button" data-chip={c.id} className={`w-chip${tag ? ' tagged' : ''}${c.id === chip ? ' on' : ''}`} style={tag ? tagStyle(tag) : undefined} aria-pressed={c.id === chip} aria-label={`${tag ? `Tag ${c.label}` : c.label}, ${c.count}`} {...(tag ? tip(`Show only what is tagged ${c.label}`) : {})} onClick={() => onChip(c.id)}>
              {Icon ? <Icon size={16} stroke={2.2} aria-hidden="true" /> : null}
              <span className="w-chip-name">{c.label}</span>
              <span className="w-chip-n">{c.count}</span>
            </button>
          );
        })}
        {measuring && list.length > 1 ? (
          <button type="button" tabIndex={-1} aria-hidden="true" className="w-chip w-more" data-probe="">
            <span className="w-chip-name">{`+${list.length - 1}`}</span>
          </button>
        ) : null}
        {hidden.length > 0 ? (
          <button
            type="button"
            className="w-chip w-more"
            aria-label={`${hidden.length} more ${hidden.length === 1 ? 'type' : 'types'}: ${hidden.map((c) => c.label).join(', ')}`}
            onClick={() => {
              wantFocus.current = hidden[0]!.id;
              onMore?.();
            }}
          >
            <span className="w-chip-name">{`+${hidden.length}`}</span>
          </button>
        ) : null}
      </div>
      <SortChip value={sort} onPick={onSort} group={group} onGroup={(g) => onGroup?.(g)} rest={rest} onRest={onRest} onEditTags={onEditTags} />
    </div>
  );
}
