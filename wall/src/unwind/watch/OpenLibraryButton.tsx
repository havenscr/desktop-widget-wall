import type { Ref } from 'react';
import { IconArrowsMaximize } from '@tabler/icons-react';
import { tip } from '../../ui/HoverTip';

/** The one button that opens the big panel, in the card head of the list and of the results (`onResults`: the search goes with it). */
export function OpenLibraryButton({ ref, open, onOpen, onResults = false }: { ref: Ref<HTMLButtonElement>; open: boolean; onOpen: () => void; onResults?: boolean }) {
  return (
    <button ref={ref} type="button" className="w-openlib" aria-label="Open the library" aria-haspopup="dialog" aria-expanded={open} {...tip(onResults ? 'Open the library: these results on a wide panel' : 'Open the library: the whole list on a wide panel')} onClick={onOpen}>
      <IconArrowsMaximize size={18} aria-hidden="true" />
    </button>
  );
}
