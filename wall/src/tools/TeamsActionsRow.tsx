import { IconBrandTeams } from '@tabler/icons-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '../bridge/tauri';
import { Btn, Row } from './accounts';

type TeamsState = 'not-allowed' | 'refused' | 'allowed';
interface TeamsAccount {
  id: string;
  label: string;
  state: TeamsState;
}

/** What a refused Allow says, by the word Rust answered with. */
const FAIL_LINE: Record<string, string> = { denied: 'Not allowed', 'wrong-account': 'Signed in as a different account' };
const LINE: Record<TeamsState, string> = { 'not-allowed': 'Not allowed yet', refused: 'Allow again', allowed: 'Allowed' };
const HOVER = 'Lets the wall post "Running about N minutes late." in a meeting chat as you, and set your Teams to Do Not Disturb for a meeting and clear it again. A separate Microsoft app holds this permission; the calendar never gets it.';

/**
 * One row per account that has a Teams app in meet.json (the Work account): "Allow Teams actions" opens one Microsoft
 * consent page in the browser; "Remove Teams actions" deletes the saved permission. No row when no account has one.
 */
export function TeamsActionsRows() {
  const [rows, setRows] = useState<TeamsAccount[]>([]);
  const [waiting, setWaiting] = useState<string | null>(null);
  // The failed word of each row, by account id: a row's message is its own and Remove clears it.
  const [failed, setFailed] = useState<Record<string, string>>({});
  const mounted = useRef(true);
  const read = useCallback(() => {
    invoke<TeamsAccount[]>('wall2_meet_teams_status').then(
      (r) => mounted.current && setRows(r),
      () => mounted.current && setRows([]),
    );
  }, []);
  useEffect(() => {
    mounted.current = true;
    read();
    window.addEventListener('wall2-meet-changed', read);
    return () => {
      mounted.current = false;
      window.removeEventListener('wall2-meet-changed', read);
    };
  }, [read]);
  const allow = (id: string) => {
    setWaiting(id);
    setFailed(({ [id]: _gone, ...rest }) => rest);
    invoke('wall2_meet_teams_allow', { id }).then(
      () => undefined,
      (e) => mounted.current && setFailed((f) => ({ ...f, [id]: e instanceof Error ? e.message : String(e) })),
    ).finally(() => {
      if (!mounted.current) return;
      setWaiting(null);
      read();
      window.dispatchEvent(new Event('wall2-meet-changed'));
    });
  };
  const remove = (id: string) => {
    setFailed(({ [id]: _gone, ...rest }) => rest);
    invoke('wall2_meet_teams_remove', { id }).finally(() => {
      read();
      window.dispatchEvent(new Event('wall2-meet-changed'));
    });
  };
  const icon = <IconBrandTeams size={22} aria-hidden="true" />;
  return (
    <>
      {rows.map((r) =>
        waiting === r.id ? (
          <Row key={r.id} icon={icon} name={`Teams actions, ${r.label}`} line="Waiting for the browser" hover="Finish the Microsoft consent page in the browser window that opened.">
            <Btn label="Cancel" onClick={() => void invoke('wall2_meet_cancel_sign_in').catch(() => undefined)} />
          </Row>
        ) : (
          <Row key={r.id} icon={icon} name={`Teams actions, ${r.label}`} line={failed[r.id] ? (FAIL_LINE[failed[r.id]] ?? 'Could not finish') : LINE[r.state]} tone={failed[r.id] || r.state === 'refused' ? 'bad' : 'plain'} hover={HOVER}>
            {r.state === 'allowed' ? <Btn label="Remove" onClick={() => remove(r.id)} /> : <Btn label="Allow" cy onClick={() => allow(r.id)} />}
          </Row>
        ),
      )}
    </>
  );
}
