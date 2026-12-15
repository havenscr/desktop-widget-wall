import { IconCheck, IconPencil } from '@tabler/icons-react';
import { FitTitle } from '../../ui/FitTitle';
import { tip } from '../../ui/HoverTip';
import { refKey } from './links';
import { MAX_TAGS, type SavedItem } from './saved';
import { useWatchStore } from './store';
import { TagDot } from './TagDots';
import { sameTag, tagOf, tagsOutside, type WatchTag } from './tagSet';

/** Tags in one column of the tick list; more than this take two. */
const TICK_ROWS = 8;
/** The tick list's width with one column and with two. */
export const TICKS_W = 370;
export const TICKS_TWO_W = 500;

/** The item's tags that the set does not hold, as they are when its tick list opens. */
export const outsideOf = (item: SavedItem): string[] => tagsOutside([item], useWatchStore.getState().tagSet).map((t) => t.name);

/** The tags a tick list offers: the whole set, then `held` (the tags outside it when the list opened: one just unticked keeps its row). */
export function tickRows(set: readonly WatchTag[], held: readonly string[]): WatchTag[] {
  return [...set, ...held.filter((n) => !set.some((t) => sameTag(t.name, n))).map((n) => tagOf([], n))];
}

/** The tick list's width for that many rows. */
export const ticksWidth = (rows: number): number => (rows > TICK_ROWS ? TICKS_TWO_W : TICKS_W);

/**
 * The tick list of the row menu: every tag of the set with its dot and name, ticked when the item has it, then the item's tags the set does not
 * hold (`held`). A tick applies at once and the list stays open for the next one. At the foot, "Edit tags..." opens the sheet. An item takes eight tags.
 */
export function TagTicks({ item, held, onEditTags }: { item: SavedItem; held: readonly string[]; onEditTags: () => void }) {
  const set = useWatchStore((s) => s.tagSet);
  const key = refKey(item);
  const on = item.tags ?? [];
  const rows = tickRows(set, held);
  const full = on.length >= MAX_TAGS;
  const two = rows.length > TICK_ROWS;
  return (
    <>
      <div className="u-pin-menu-title">Tags on {item.label}</div>
      {rows.length === 0 ? <p className="u-pin-menu-note">No tags yet. Make one in Edit tags.</p> : null}
      <div className={`w-ticks${two ? ' two' : ''}`} role="group" aria-label={`Tags on ${item.label}`} style={two ? { gridTemplateRows: `repeat(${Math.ceil(rows.length / 2)}, 44px)` } : undefined}>
        {rows.map((t) => {
          const has = on.some((n) => sameTag(n, t.name));
          const blocked = full && !has;
          return (
            <button
              key={t.name.toLowerCase()}
              type="button"
              role="menuitemcheckbox"
              aria-checked={has}
              aria-label={t.name}
              aria-disabled={blocked ? 'true' : undefined}
              data-disabled={blocked ? '' : undefined}
              className={`w-tick${has ? ' on' : ''}`}
              {...tip(blocked ? `At most ${MAX_TAGS} tags on one item` : has ? `Take the tag ${t.name} off` : `Tag it ${t.name}`)}
              onClick={() => {
                if (blocked) return;
                // The tags as they are now, not as drawn: two quick ticks both count.
                const now = useWatchStore.getState().saved.find((i) => refKey(i) === key)?.tags ?? [];
                useWatchStore.getState().setTags(key, has ? now.filter((n) => !sameTag(n, t.name)) : [...now, t.name]);
              }}
            >
              <span className="w-tickbox" aria-hidden="true">
                {has ? <IconCheck size={16} stroke={3} /> : null}
              </span>
              <TagDot tag={t} size={26} />
              <FitTitle top={18} boxH={40} lh={1.1} className="w-tickname">
                {t.name}
              </FitTitle>
            </button>
          );
        })}
      </div>
      <div className="u-lib-sep" role="separator" />
      <button type="button" role="menuitem" className="w-tickedit" {...tip('Add, rename, recolour, order and delete tags')} onClick={onEditTags}>
        <IconPencil size={20} aria-hidden="true" />
        <span>Edit tags...</span>
      </button>
    </>
  );
}
