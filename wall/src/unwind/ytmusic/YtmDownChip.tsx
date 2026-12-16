import { IconAlertTriangle } from '@tabler/icons-react';
import { useToolsStore } from '../../tools/store';
import { tip } from '../../ui/HoverTip';
import { useDiscover, useDiscoverDown } from './discoverStore';
import { healthLine, useYtmDown, useYtmSearch } from './ytmSearchStore';

/** The same chip for Discover: it shows only while Discover is down and turned on. */
export function DiscoverDownChip() {
  const down = useDiscoverDown();
  const health = useDiscover((s) => s.health);
  if (!down) return null;
  return (
    <button
      type="button"
      className="u-need u-ytm-down"
      aria-label="YT Music Discover down. Show it in Tools, Health"
      onClick={() => useToolsStore.getState().openDrawer('health')}
      {...tip(`${healthLine(health).text} Your saved lists and the search still work. Click to see it in Tools, Health.`, { align: 'start' })}
    >
      <IconAlertTriangle size={20} stroke={1.8} aria-hidden="true" />
      YT Music Discover down
    </button>
  );
}

/**
 * The amber "YT Music search down" chip on Unwind's status line (the network alarm's pattern). It shows only
 * while YouTube Music search is down and turned on; a click opens Tools on Health, where the row says why.
 */
export function YtmDownChip() {
  const down = useYtmDown();
  const health = useYtmSearch((s) => s.health);
  if (!down) return null;
  return (
    <button
      type="button"
      className="u-need u-ytm-down"
      aria-label="YT Music search down. Show it in Tools, Health"
      onClick={() => useToolsStore.getState().openDrawer('health')}
      {...tip(`${healthLine(health).text} Your YouTube results still work. Click to see it in Tools, Health.`, { align: 'start' })}
    >
      <IconAlertTriangle size={20} stroke={1.8} aria-hidden="true" />
      YT Music search down
    </button>
  );
}
