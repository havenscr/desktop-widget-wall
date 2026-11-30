import { GROUP_CHOICES, type GroupBy } from './listView';
import { tip } from '../../ui/HoverTip';

/** The grown card's group control (Type, Tag, Playlist); the one pressed is pressed again to show no groups. */
export function GroupSeg({ group, onGroup }: { group: GroupBy; onGroup: (g: GroupBy) => void }) {
  return (
    <div className="w-gseg" role="group" aria-label="Group the list">
      {GROUP_CHOICES.map((g) => (
        <button key={g.id} type="button" className={`w-gcell${g.id === group ? ' on' : ''}`} aria-pressed={g.id === group} aria-label={g.id === group ? `Grouped by ${g.label.toLowerCase()}. Press again to show no groups` : undefined} {...tip(g.id === group ? `Grouped by ${g.label.toLowerCase()}. Press again to show no groups` : g.tip)} onClick={() => onGroup(g.id === group ? 'none' : g.id)}>
          {g.label}
        </button>
      ))}
    </div>
  );
}
