import { IconLayoutGrid, IconLayoutList, IconList } from '@tabler/icons-react';
import { tip } from '../../ui/HoverTip';
import { LIST_MODES, type ListMode } from './listViewStore';

const CELLS: Record<ListMode, { name: string; tip: string; Icon: typeof IconList }> = {
  list: { name: 'List', tip: 'List: one line for each', Icon: IconList },
  small: { name: 'Small pictures', tip: 'Small pictures: a thumbnail beside each name', Icon: IconLayoutList },
  large: { name: 'Large pictures', tip: 'Large pictures: two tiles across', Icon: IconLayoutGrid },
};

/**
 * The grown card's view switch: three 40 px cells (122 x 32 with the edge), the chosen one teal. Each cell is a
 * button that says whether it is pressed, with a name for screen readers and a tip for the pointer.
 */
export function ModeSwitch({ mode, onMode }: { mode: ListMode; onMode: (m: ListMode) => void }) {
  return (
    <div className="w-modes" role="group" aria-label="How the list shows">
      {LIST_MODES.map((m) => {
        const { name, tip: words, Icon } = CELLS[m];
        return (
          <button key={m} type="button" className={`w-modecell${m === mode ? ' on' : ''}`} aria-label={name} aria-pressed={m === mode} {...tip(words)} onClick={() => onMode(m)}>
            <Icon size={20} aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}
