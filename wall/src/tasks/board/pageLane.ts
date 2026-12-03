/** One row's place in the list: its top and height in pixels, from the top of the scrolled content. */
export interface RowBox {
  top: number;
  height: number;
}

export interface LanePage {
  /** The list window's height: null when everything fits and the list may fill its room. */
  winH: number;
  /** Rows after the current one that are not wholly in view (the "plus N more" count). */
  hidden: number;
  /** Where "plus N more" scrolls to: always below the current top, null when nothing is hidden. */
  nextTop: number | null;
}

/**
 * The paging of one lane. The window starts at the scroll position (a row top, or partway into a row
 * that is taller than the window, which then scrolls naturally). A first row taller than the window
 * shows from its top and is not counted as hidden; the rows after it are. "Plus N more" always moves to
 * a row top strictly below the current top, so paging cannot stall on a tall row.
 */
export function pageLane(rows: readonly RowBox[], scrollTop: number, scrollHeight: number, room: number, moreRowPx: number): LanePage {
  // Only a row taller than the window scrolls partway; any other row is whole or the window moves to the next row top.
  const mid = rows.find((r) => r.height > room - moreRowPx && r.top < scrollTop - 1 && r.top + r.height > scrollTop + 1);
  const start = mid ? scrollTop : (rows.find((r) => r.top >= scrollTop - 1)?.top ?? scrollTop);
  const remaining = scrollHeight - start;
  if (remaining <= room + 1) return { winH: remaining, hidden: 0, nextTop: null };
  const view = room - moreRowPx;
  const live = rows.filter((r) => r.top + r.height > start + 1);
  const first = live[0];
  if (!first) return { winH: room, hidden: 0, nextTop: null };
  const firstFits = first.top + first.height - start <= view + 1;
  let end = firstFits ? first.top + first.height : start;
  let hidden = 0;
  let nextTop: number | null = null;
  for (const r of live.slice(1)) {
    const bottom = r.top + r.height;
    if (firstFits && hidden === 0 && bottom - start <= view + 1) {
      end = bottom;
    } else {
      hidden++;
      nextTop ??= r.top;
    }
  }
  // Rows past a tall first row are all hidden; a lone tall row needs no "more" row, only its own scroll.
  if (hidden === 0) return { winH: firstFits ? end - start : room, hidden: 0, nextTop: null };
  return { winH: firstFits ? end - start : view, hidden, nextTop };
}
