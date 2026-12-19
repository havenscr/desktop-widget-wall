import { CONNECTION_IDS, useConnectionsStore, type ConnectionId } from '../settings/connections';
import { hover } from './hover';
import { useRailStatus, useToolsStore, type ToolsFocus } from './store';

/** Each connector in Tools order: its name, the file and key that sets it, and (for those set up inside Tools) the section that opens. */
export const CONNECTORS: readonly { id: ConnectionId; name: string; file: string; key: string; link?: Exclude<ToolsFocus, null> }[] = [
  { id: 'tasks', name: 'Tasks', file: 'feeds.json', key: 'tasksBaseUrl' },
  { id: 'home', name: 'Home', file: 'feeds.json', key: 'homeBaseUrl' },
  { id: 'agents', name: 'Agents', file: 'feeds.json', key: 'omniHelperUrl' },
  { id: 'brief', name: 'Brief and Ask', file: 'feeds.json', key: 'briefHelperUrl' },
  { id: 'calendar', name: 'Calendar', file: 'meet.json', key: 'accounts' },
  { id: 'sonos', name: 'Sonos', file: 'feeds.json', key: 'sonosBaseUrl or homeBaseUrl' },
  { id: 'keylights', name: 'Studio lights', file: 'Tools', key: 'key light addresses or homeBaseUrl', link: 'keylights' },
  { id: 'share', name: 'Share', file: 'Tools', key: 'share key or shareBaseUrl', link: 'sharekey' },
  { id: 'stagepop', name: 'Stage pop-out', file: 'Tools', key: 'pairing code', link: 'stagepop' },
];

/** The rail line for the group. */
export const connectionsLine = (n: number): string => `${n} of ${CONNECTION_IDS.length} set up`;

/** The Connections group: which private connectors this install has, and where each one is set up. Reads the connections store, so it is yes or no only. */
export function ConnectionsPanel() {
  const c = useConnectionsStore((s) => s.connections);
  const open = useToolsStore((s) => s.openDrawer);
  const n = CONNECTORS.filter((x) => c[x.id]).length;
  useRailStatus('connections', connectionsLine(n), n === CONNECTORS.length ? 'ok' : 'none');
  return (
    <div className="tools-block" data-section="connections">
      <div className="tools-head">
        <span className="tools-k">Connectors</span>
        <span className="tools-faint">file and key</span>
      </div>
      <ul className="tools-list tools-conn" aria-label="Connections">
        {CONNECTORS.map((x) => {
          const on = c[x.id];
          const where = `${x.file} · ${x.key}`;
          return (
            <li key={x.id} className="tools-row tools-src" data-tone={on ? 'ok' : 'none'} data-connection={x.id}>
              <i className={`tools-dot ${on ? 'ok' : 'none'}`} aria-hidden="true" />
              <span className="tools-srcname">{x.name}</span>
              <span className="tools-line">{on ? 'Set up' : 'Not set up'}</span>
              {x.link ? (
                <button type="button" className="tools-faint tools-conn-where tools-conn-link" {...hover(x.id === 'share' ? 'Open the share key in Tools. The share service address is feeds.json · shareBaseUrl.' : 'Open the key light addresses in Tools')} onClick={() => open(x.link)}>
                  {where}
                </button>
              ) : (
                <span className="tools-faint tools-conn-where">{where}</span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
