import { IconSearch, IconX } from '@tabler/icons-react';
import { useState } from 'react';
import { BoardLane } from '../tasks/board/BoardLane';
import { VIEWS, buildBoard, summaryText, type BoardView } from '../tasks/board/model';
import { useTasksBoard } from '../tasks/board/useTasksBoard';
import { usePendingTicks } from '../tasks/pendingTick';
import { visibleRows, updatedText } from '../tasks/model';

/**
 * The Tasks place: every open task in four quadrant lanes (urgent and important, urgent, important,
 * neither), on the house frame (the left wing keeps the clock and the day line; the board takes the
 * two columns beside it). A slim row above the lanes holds the view chips (Today opens first: overdue
 * and due today, every list), Find and a summary. Rows open in place, one at a time.
 */
export function TasksPlace() {
  const t = useTasksBoard();
  const ticks = usePendingTicks(t.complete);
  const [view, setView] = useState<BoardView>('today');
  const [finding, setFinding] = useState(false);
  const [find, setFind] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const rows = visibleRows(t.tasks, t.hidden);
  const board = buildBoard(rows, view, find, new Date(t.now));
  const stale = t.status === 'error' && t.lastOk !== null ? updatedText(t.lastOk, t.now) : null;

  let note: string | null = null;
  if (t.status === 'unconfigured') note = 'Not set up';
  else if (t.status === 'loading') note = 'Loading tasks';
  else if (t.status === 'error' && t.lastOk === null) note = 'Tasks unavailable';

  return (
    <section className="work tasks-place zones" data-place="tasks" aria-label="Tasks">
      <div className="wing" />
      <div className="tb">
        <div className="tb-ctl">
          <div className="tb-chips" role="group" aria-label="View">
            {VIEWS.map(({ id, label }) => (
              <button key={id} type="button" className="tb-chip" aria-pressed={view === id} onClick={() => setView(id)}>
                {label}
              </button>
            ))}
          </div>
          {finding ? (
            <label className="tb-find on">
              <IconSearch size={20} stroke={2} aria-hidden="true" />
              <input type="text" value={find} autoFocus placeholder="Title or tag" aria-label="Find a task" onChange={(e) => setFind(e.target.value)} />
              <button
                type="button"
                className="tb-find-x"
                aria-label="Clear find"
                onClick={() => {
                  setFind('');
                  setFinding(false);
                }}
              >
                <IconX size={20} stroke={2} aria-hidden="true" />
              </button>
            </label>
          ) : (
            <button type="button" className="tb-chip tb-find" onClick={() => setFinding(true)}>
              <IconSearch size={20} stroke={2} aria-hidden="true" />
              Find
            </button>
          )}
          <span className="tb-sum" role="status">
            {note ?? stale ?? summaryText(board)}
          </span>
        </div>
        <div className="tb-lanes">
          {board.lanes.map((lane) => (
            <BoardLane
              key={lane.id}
              lane={lane}
              now={t.now}
              marks={t.marks}
              pendingIds={ticks.pending}
              openId={openId}
              onToggle={(id) => setOpenId((cur) => (cur === id ? null : id))}
              onDone={(id) => (t.marks[id] === 'failed' ? t.complete(id) : ticks.tick(id))}
              onUndo={ticks.undo}
            />
          ))}
        </div>
      </div>
    </section>
  );
}
