import { IconListCheck, IconMail, IconPlus } from '@tabler/icons-react';
import { tagKey } from '../tasks/board/tagsTask';
import { dueLine, type TaskItem } from '../tasks/model';
import { tip } from '../ui/HoverTip';
import { Sub } from './WrapUp';

/** Something owed in mail that is not a task yet (from the brief's open items owed by you). Plain text. */
export interface OwedItem {
  id: string;
  title: string;
}

/** The open tasks carrying any of these tags (stored key or label, case ignored), soonest due first as the board gave them. */
export function tasksForTags(open: readonly TaskItem[], tags: readonly string[]): TaskItem[] {
  const want = new Set(tags.map((t) => t.trim().toLowerCase()).filter(Boolean));
  if (want.size === 0) return [];
  return open.filter((t) => (t.tags ?? []).some((g) => want.has(tagKey(g)) || want.has(g.label.trim().toLowerCase())));
}

/** "tomorrow" as "Tomorrow": the row's date starts the column. */
function upFirst(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** "Tasks · 2": the brief header's button label. */
export function briefTasksLabel(count: number): string {
  return `Tasks · ${count}`;
}

/**
 * The brief's task view (the Tasks button in its header): your open tasks for the client's tags, then what is owed in mail
 * with a one-tap Task that opens editor A with that title (the add itself is the editor's Add, never this button).
 */
export function BriefTasks({ tasks, tagWord, owed, now = new Date(), onTask, onOpen }: { tasks: readonly TaskItem[]; tagWord: string; owed: readonly OwedItem[]; now?: Date; onTask: (o: OwedItem) => void; onOpen?: (id: string) => void }) {
  return (
    <div className="mtk-brief-tasks">
      <Sub icon={<IconListCheck size={14} />} label="Your tasks" right={`tagged ${tagWord}`} />
      {tasks.length === 0 ? (
        <p className="mtk-wait-s">No open tasks with this tag.</p>
      ) : (
        <ul className="mtk-rows">
          {tasks.map((t) => (
            <li key={t.id} className="mtk-row">
              <span className="mtk-tick" aria-hidden="true" />
              <span className="mtk-row-main">
                {onOpen ? (
                  <button type="button" className="mtk-row-title mtk-row-open" onClick={() => onOpen(t.id)} {...tip('Open AE Tasks')}>
                    {t.title}
                  </button>
                ) : (
                  <span className="mtk-row-title">{t.title}</span>
                )}
                {t.list && <span className="mtk-row-sub">{t.list}</span>}
              </span>
              <span className="mtk-row-due">{upFirst(dueLine(t, now) ?? 'No date')}</span>
            </li>
          ))}
        </ul>
      )}
      {owed.length > 0 && (
        <>
          <Sub icon={<IconMail size={14} />} label="Owed in mail" right="not tasks yet" />
          <ul className="mtk-rows">
            {owed.map((o) => (
              <li key={o.id} className="mtk-row">
                <IconMail className="mtk-owed-ic" size={16} aria-hidden="true" />
                <span className="mtk-row-main">
                  <span className="mtk-row-title">{o.title}</span>
                </span>
                <button type="button" className="mtk-btn mtk-btn-task" onClick={() => onTask(o)}>
                  <IconPlus size={12} aria-hidden="true" /> Task
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
