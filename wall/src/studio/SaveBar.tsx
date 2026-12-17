import { IconAlertTriangle, IconCheck, IconDeviceFloppy } from '@tabler/icons-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { tip } from '../ui/HoverTip';
import { activePreset, canKeepDefault, changedParts, saveFailWords, type SaveAct } from './homeModel';
import { useHome } from './homeStore';
import type { HomeWord, Studio } from './home';
import { NOTE_MS, useKeyLights } from './store';

/**
 * Whether the preset that is on was changed, and what changed. The home app's own flag, or, for a preset whose default
 * can be saved, a move the wall made itself (it may reach the key lights directly, so the home app may not know).
 */
export function useSheetChanged(studio: Studio | null): { changed: boolean; parts: string[] } {
  const since = useHome((s) => s.since);
  const moved = useKeyLights((s) => s.moved);
  const linked = useKeyLights((s) => s.linked);
  if (!studio) return { changed: false, parts: [] };
  const p = activePreset(studio);
  if (!studio.canSaveDefault || !p || !canKeepDefault(p)) return { changed: studio.changed, parts: [] };
  const parts = changedParts(studio, since?.id === p.id ? since : null, moved, linked);
  return { changed: studio.changed || parts.length > 0, parts };
}

const FAIL_HEAD: Record<SaveAct, string> = { save: 'Not saved', back: 'Not put back', undo: 'Not undone' };

/** "Key lights, warmth, panels" from the parts. */
const sentence = (parts: string[]): string => parts.join(', ').replace(/^./, (c) => c.toUpperCase());

/**
 * The foot of the sheet: its foot line (`children`), or the save bar in its place while On air or Recording is on and
 * was changed, or has just been saved. The bar says what changed and offers Save as default, and Put back once a default is
 * saved; a save says
 * so and offers Undo until the panel closes, something changes or it is undone.
 */
export function SaveBar({ studio, may, changed, parts, children }: { studio: Studio | null; may: boolean; changed: boolean; parts: string[]; children: ReactNode }) {
  const [savedId, setSavedId] = useState<string | null>(null);
  const [fail, setFail] = useState<{ act: SaveAct; word: HomeWord } | null>(null);
  const [busy, setBusy] = useState<SaveAct | null>(null);
  const failTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const root = useRef<HTMLDivElement>(null);
  const hadFocus = useRef(false);

  const active = studio?.canSaveDefault ? activePreset(studio) : null;
  const p = active && may && canKeepDefault(active) ? active : null;
  const mode: 'changed' | 'saved' | 'foot' = !p ? 'foot' : changed ? 'changed' : savedId === p.id ? 'saved' : 'foot';

  useEffect(() => () => clearTimeout(failTimer.current), []);
  // Something changed, or another preset is on: the saved line has had its say.
  useEffect(() => {
    if (savedId !== null && mode !== 'saved' && busy === null) setSavedId(null);
  }, [savedId, mode, busy]);
  // The button that had the focus went with its line: the focus stays at the bar, or goes to the sheet's close button.
  // React gives no blur for what it removes, so `hadFocus` still says where the focus was.
  useLayoutEffect(() => {
    if (!hadFocus.current || root.current?.contains(document.activeElement)) return;
    if (mode === 'foot') {
      hadFocus.current = false;
      root.current?.closest('.st-drawer')?.querySelector<HTMLElement>('.st-x')?.focus();
    } else root.current?.focus();
  }, [mode]);

  const run = async (act: SaveAct, id: string) => {
    if (busy !== null) return;
    clearTimeout(failTimer.current);
    setFail(null);
    setBusy(act);
    // Counts from the moment the home app no longer says changed, so the bar goes from one line to the other at once.
    if (act === 'save') setSavedId(id);
    const home = useHome.getState();
    const word = await (act === 'save' ? home.saveDefault(id) : act === 'back' ? home.restorePreset(id) : home.undoDefault(id));
    setBusy(null);
    if (word !== null) {
      setFail({ act, word });
      failTimer.current = setTimeout(() => setFail(null), NOTE_MS);
    }
    if ((word === null) !== (act === 'save')) setSavedId(null);
  };
  const button = (act: SaveAct, id: string) => ({
    type: 'button' as const,
    'aria-disabled': busy !== null ? true : undefined,
    'aria-busy': busy === act || undefined,
    onClick: () => void run(act, id),
  });

  const name = p?.label ?? '';
  const why = fail ? saveFailWords(fail.word, fail.act) : null;
  // With no list the home app saw a change that the wall cannot name (it was made before the wall looked).
  const list = sentence(parts.length > 0 ? parts : ['some lights moved']);
  const head = fail ? FAIL_HEAD[fail.act] : mode === 'changed' ? 'Changed since it was set' : `Saved as your ${name} default`;
  const line = why ? why.short : mode === 'changed' ? list : `Every ${name} now starts like this`;
  const said = mode === 'foot' ? '' : why ? `${head}. ${why.full}` : `${head}: ${line}`;

  return (
    <div
      ref={root}
      className={mode === 'foot' ? 'st-d-foot st-line' : `st-sv ${mode}${fail ? ' bad' : ''}`}
      tabIndex={mode === 'foot' ? undefined : -1}
      role={mode === 'foot' ? undefined : 'group'}
      aria-label={mode === 'foot' ? undefined : `${name} default`}
      onFocus={() => (hadFocus.current = true)}
      onBlur={() => (hadFocus.current = false)}
    >
      {studio?.canSaveDefault && (
        <span className="u-sr-only" role="status" aria-live="polite" aria-atomic="true">
          {said}
        </span>
      )}
      {mode === 'foot' || !p ? (
        children
      ) : (
        <>
          {fail && <IconAlertTriangle size={20} className="st-sv-i" aria-hidden="true" />}
          {!fail && mode === 'saved' && <IconCheck size={22} className="st-sv-i" aria-hidden="true" />}
          <span className="st-sv-tx" aria-hidden="true" {...tip(said)}>
            <span className="st-sv-t">{head}</span>
            <span className="st-sv-l">
              {!fail && mode === 'changed' && <i className="st-dot" />}
              {line}
            </span>
          </span>
          {mode === 'changed' ? (
            <>
              {/* With nothing saved the home app only knows "key lights on", not how bright or warm: nothing to put back to. */}
              {p.saved && (
                <button {...button('back', p.id)} className="st-sv-b" {...tip(`Puts the lights back to how ${name} starts. Nothing is saved.`)}>
                  Put back
                </button>
              )}
              <button {...button('save', p.id)} className="st-sv-b go" {...tip(`Saves every light in this panel as it is now. ${name} starts like this from now on.`)}>
                <IconDeviceFloppy size={18} aria-hidden="true" />
                Save as {name} default
              </button>
            </>
          ) : (
            p.canUndo && (
              <button {...button('undo', p.id)} className="st-sv-b" {...tip(`Takes this save back: ${name} starts as it did before it. The lights stay as they are.`)}>
                Undo
              </button>
            )
          )}
        </>
      )}
    </div>
  );
}
