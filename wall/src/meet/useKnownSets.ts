import { useEffect, useMemo, useState } from 'react';
import type { TaskTag } from '../tasks/model';
import { readTagList } from '../tasks/board/tagsTask';
import { useTaskLists } from '../tasks/useTaskLists';
import type { KnownSets } from './taskDraft';

/**
 * The closed sets a proposed or edited task is checked against: the task app's list names and its tag list. Both are read
 * once per mount; until they answer the sets are empty, so a proposal naming a list or tag waits rather than passing. When
 * `again` changes (the Tasks board passes its last good read time) the list names are read again.
 */
export function useKnownSets(again?: unknown): KnownSets {
  const lists = useTaskLists(true, again);
  const [tags, setTags] = useState<TaskTag[]>([]);
  useEffect(() => {
    let live = true;
    readTagList()
      .then((t) => live && setTags(t))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  const names = lists.status === 'ready' ? lists.names : null;
  return useMemo(() => ({ lists: names ?? [], tags }), [names, tags]);
}
