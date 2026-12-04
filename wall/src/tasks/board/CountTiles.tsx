/** One short count card: the number and an uppercase label on one line. A dash stands in while the count is not known. */
function Tile({ kind, label, count }: { kind: 'overdue' | 'today'; label: string; count: number | null }) {
  return (
    <div className="tp-tile" data-kind={kind} data-digits={count === null ? 1 : String(count).length} role="group" aria-label={label}>
      <b className="tp-tile-n">{count === null ? '–' : count}</b>
      <span className="tp-tile-l">{label}</span>
    </div>
  );
}

/** Overdue and Due today as two short count cards side by side, from the board's own task list. */
export function CountTiles({ counts }: { counts: { overdue: number; today: number } | null }) {
  return (
    <div className="tp-tiles">
      <Tile kind="overdue" label="Overdue" count={counts === null ? null : counts.overdue} />
      <Tile kind="today" label="Due today" count={counts === null ? null : counts.today} />
    </div>
  );
}
