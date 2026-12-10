import { IconListCheck } from '@tabler/icons-react';
import { useState } from 'react';
import { EDGE_APP_ID_RE, loadSettings, saveSettings } from '../settings/settings';
import { hover } from './hover';

export const APP_ID_HELP = 'Where to find it: open edge://web-app-internals in Edge and copy the app_id listed for AE Tasks (32 letters a to p). Empty: Open in AE Tasks uses an Edge app window on the tasks address.';
export const APP_ID_BAD = 'An app id is 32 letters a to p';

/**
 * AE Tasks app id: Open in AE Tasks starts the installed Edge app with this id (Windows). Checked here and again in Rust;
 * empty falls back to an Edge app window, then the default browser.
 */
export function TasksAppId() {
  const [saved, setSaved] = useState(() => loadSettings().tasksEdgeAppId);
  const [value, setValue] = useState(saved);
  const clean = value.trim().toLowerCase();
  const ok = clean === '' || EDGE_APP_ID_RE.test(clean);
  const save = () => {
    if (!ok) return;
    saveSettings({ tasksEdgeAppId: clean });
    setSaved(clean);
    setValue(clean);
  };
  return (
    <div className="tools-block" data-section="tasksapp">
      <div className="tools-head kl-top">
        <span className="tools-k sm">
          <IconListCheck size={16} aria-hidden="true" /> AE Tasks app
        </span>
        <span className="tools-faint">{saved ? 'Opens the installed app' : 'Opens an Edge app window'}</span>
      </div>
      <div className="dt-row">
        <input
          className="tools-input kl-field dt-field"
          placeholder="Edge app id"
          aria-label="AE Tasks Edge app id"
          aria-describedby="tasks-app-id-help"
          autoComplete="off"
          spellCheck={false}
          maxLength={40}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && save()}
          {...hover(APP_ID_HELP)}
        />
        <button type="button" className="tools-btn kl-btn cy" disabled={!ok || clean === saved} onClick={save}>
          Save
        </button>
      </div>
      <div id="tasks-app-id-help" className="tools-note kl-note dt-note">
        {APP_ID_HELP}
      </div>
      {!ok && (
        <div className="tools-note bad kl-note dt-note" role="alert">
          {APP_ID_BAD}
        </div>
      )}
    </div>
  );
}
