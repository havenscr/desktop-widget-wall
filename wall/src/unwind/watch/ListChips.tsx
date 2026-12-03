import { useEffect, useRef, useState } from 'react';
import { type ChipCounts, type ChipId, type GroupBy, type ListSort } from './listView';
import { SortChip } from './SortChip';

interface Props {
  counts: ChipCounts;
  chip: ChipId;
  sort: ListSort;
  onChip: (chip: ChipId) => void;
  onSort: (sort: ListSort) => void;
  /** The grouping, set in the sort chip's menu ("Group by"). */
  group?: GroupBy;
  onGroup?: (group: GroupBy) => void;
}

/** The chips in order: All, Live, Videos, Playlists, Channels and Twitch (each only while one is saved), then the tags, most used first. */
export function chipList(counts: ChipCounts): { id: ChipId; label: string; count: number }[] {
  const out: { id: ChipId; label: string; count: number }[] = [
    { id: 'all', label: 'All', count: counts.all },
    { id: 'live', label: 'Live', count: counts.live },
    { id: 'video', label: 'Videos', count: counts.video },
    { id: 'playlist', label: 'Playlists', count: counts.playlist },
  ];
  if (counts.channel > 0) out.push({ id: 'channel', label: 'Channels', count: counts.channel });
  if (counts.twitch > 0) out.push({ id: 'twitch', label: 'Twitch', count: counts.twitch });
  for (const t of counts.tags) out.push({ id: t.chip, label: `#${t.name}`, count: t.count });
  return out;
}

/** The row between the card's head and its list: filter chips (scrolling sideways, faded at the right edge) and the sort chip. */
export function ListChips({ counts, chip, sort, onChip, onSort, group = 'none', onGroup }: Props) {
  const row = useRef<HTMLDivElement>(null);
  const [over, setOver] = useState(false);
  useEffect(() => {
    // A chip chosen earlier and out of sight comes into view.
    row.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.scrollIntoView?.({ inline: 'nearest', block: 'nearest' });
  }, [chip]);
  const names = chipList(counts).map((c) => `${c.label}${c.count}`).join('|');
  useEffect(() => {
    // The fade at the right edge shows only while chips run past it; a chip the edge would cut (either edge) is parked out of sight until
    // it scrolls fully in (never half a chip, never "ve 1": it stays focusable, and focusing it scrolls it in).
    const el = row.current;
    if (!el) return;
    const measure = () => {
      const run = el.scrollWidth > el.clientWidth + 1;
      setOver(run);
      const box = el.getBoundingClientRect();
      // The strip's own padding holds the focus ring; the fade at the right edge is 24 px.
      const left = box.left + 6;
      const right = box.right - 6 - (run ? 24 : 0);
      for (const chip of Array.from(el.children) as HTMLElement[]) {
        const b = chip.getBoundingClientRect();
        if (run && (b.left < left - 0.5 || b.right > right + 0.5)) chip.setAttribute('data-part', '');
        else chip.removeAttribute('data-part');
      }
    };
    measure();
    el.addEventListener('scroll', measure, { passive: true });
    if (typeof ResizeObserver === 'undefined') return () => el.removeEventListener('scroll', measure);
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => {
      el.removeEventListener('scroll', measure);
      watch.disconnect();
    };
  }, [names, chip]);
  useEffect(() => {
    // A mouse wheel only turns up and down; with chips past the edge it scrolls them sideways instead.
    const el = row.current;
    if (!el) return;
    const wheel = (event: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      const max = el.scrollWidth - el.clientWidth;
      const next = Math.min(max, Math.max(0, el.scrollLeft + event.deltaY));
      if (next === el.scrollLeft) return;
      event.preventDefault();
      el.scrollLeft = next;
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);
  return (
    <div className="w-chiprow">
      <div ref={row} className={`w-chips${over ? ' over' : ''}`} role="group" aria-label="Show part of the list">
        {chipList(counts).map((c) => (
          <button key={c.id} type="button" className={`w-chip${c.id === chip ? ' on' : ''}`} aria-pressed={c.id === chip} aria-label={`${c.label}, ${c.count}`} onClick={() => onChip(c.id)}>
            <span className="w-chip-name">{c.label}</span>
            <span className="w-chip-n">{c.count}</span>
          </button>
        ))}
      </div>
      <SortChip value={sort} onPick={onSort} group={group} onGroup={(g) => onGroup?.(g)} />
    </div>
  );
}
