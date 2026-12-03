import { useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { tip } from '../ui/HoverTip';
import { NotesFormatted } from './NotesFormatted';
import { NotesToolbar, type EditMode } from './NotesToolbar';
import { applyTool, notesToText, textToLines, toolForKey, type ToolId } from './notesMd';
import { ShowProblem, useShowProblem } from './ShowProblem';
import { useOnAirStore } from './store';

/** How the file works, in three lines, for when there is nothing to show. */
function FormatHelp() {
  return (
    <div className="oa-help">
      <span className="oa-help-l"><code>- A note</code> is one note, one per line</span>
      <span className="oa-help-l">Notes show in the order they are in the file</span>
      <span className="oa-help-l"><code>// A comment</code> is ignored; <code># Title</code> on the first line names the show</span>
    </div>
  );
}

/**
 * Puts `next` in the box in place of `old` as a typed edit, so Ctrl+Z walks back through the button's changes: only the
 * span that differs is replaced, through the browser's own insert command, else setRangeText. Either way the box fires
 * an input event, and the controlled value follows it.
 */
function replaceText(ta: HTMLTextAreaElement, old: string, next: string) {
  let pre = 0;
  while (pre < old.length && pre < next.length && old[pre] === next[pre]) pre += 1;
  let suf = 0;
  while (suf < old.length - pre && suf < next.length - pre && old[old.length - 1 - suf] === next[next.length - 1 - suf]) suf += 1;
  const repl = next.slice(pre, next.length - suf);
  ta.focus();
  ta.setSelectionRange(pre, old.length - suf);
  const done = typeof document.execCommand === 'function' && (repl === '' ? document.execCommand('delete') : document.execCommand('insertText', false, repl));
  if (done && ta.value === next) return;
  ta.setSelectionRange(pre, old.length - suf);
  ta.setRangeText(repl, pre, old.length - suf, 'end');
  ta.dispatchEvent(new Event('input', { bubbles: true }));
}

/** What the new On Air frame changes about the card: its heading, the text at the right of it, an icon in front of the heading, and a class for its box. */
export interface NotesCardProps {
  title?: string;
  right?: string;
  icon?: ReactNode;
  className?: string;
  /** A box's own position and width, and a control at the end of the heading. */
  style?: CSSProperties;
  action?: ReactNode;
}

/**
 * The centre card: every note in the run of show as formatted text in file order, at one size. A long
 * list scrolls (the wall's scroll bar, a soft fade at the foot). Edit opens the markdown with a button row.
 */
export function NotesCard({ title, right, icon, className, style, action }: NotesCardProps = {}) {
  const show = useOnAirStore((s) => s.show);
  const parts = show?.state === 'ok' ? show.parts : [];
  const problem = useShowProblem();
  const hasShow = parts.length > 0;
  const notes = parts.flatMap((p) => p.notes);
  const saveNotes = useOnAirStore((s) => s.saveNotes);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [why, setWhy] = useState<string | null>(null);
  const [mode, setMode] = useState<EditMode>('markdown');
  const taRef = useRef<HTMLTextAreaElement | null>(null);
  const pendingSel = useRef<{ text: string; sel: [number, number] } | null>(null);
  const canEdit = title !== undefined && show !== null && show.state !== 'refused';
  const startEdit = () => {
    setText(notesToText(notes));
    setWhy(null);
    setMode('markdown');
    setEditing(true);
  };
  const cancel = () => {
    if (busy) return;
    setEditing(false);
    setWhy(null);
  };
  const save = async () => {
    if (busy) return;
    setBusy(true);
    const refused = await saveNotes(textToLines(text));
    setBusy(false);
    if (refused === null) setEditing(false);
    setWhy(refused);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      cancel();
    }
  };
  const run = (id: ToolId) => {
    const ta = taRef.current;
    if (!ta || busy) return;
    const old = ta.value;
    const next = applyTool(id, { text: old, start: ta.selectionStart, end: ta.selectionEnd });
    pendingSel.current = null;
    if (next.text === old) {
      // Nothing changed: only the selection moves, and no later keystroke may inherit it.
      ta.focus();
      ta.setSelectionRange(next.start, next.end);
      return;
    }
    pendingSel.current = { text: next.text, sel: [next.start, next.end] };
    replaceText(ta, old, next.text);
  };
  useLayoutEffect(() => {
    const ta = taRef.current;
    const pend = pendingSel.current;
    pendingSel.current = null;
    // A selection belongs to the text it was made for; any other text drops it.
    if (!ta || !pend || pend.text !== text) return;
    ta.focus();
    ta.setSelectionRange(pend.sel[0], pend.sel[1]);
  }, [text]);
  const onTaKey = (e: KeyboardEvent) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    const t = toolForKey(e);
    if (t) {
      e.preventDefault();
      run(t.id);
    }
  };
  const draftNotes = () => textToLines(text).map((l) => l.slice(2));
  return (
    <section className={`panel oa-card${className ? ` ${className}` : ''}${editing ? ' oa2-notes-editing' : ''}`} aria-label={title ?? 'Notes'} style={style}>
      {title === undefined ? (
        <span className="k oa-k ellipsis">Notes</span>
      ) : (
        <div className="oa2-hd">
          {icon}
          <span className="k oa-k ellipsis">{title}</span>
          {right && <span className="oa2-hd-r ellipsis">{right}</span>}
          {canEdit && !editing && (
            <button type="button" className="oa-btn sm oa2-notes-edit" onClick={startEdit} {...tip('Edit the notes: one note per line')}>
              Edit
            </button>
          )}
          {action}
        </div>
      )}
      {editing ? (
        <div className="oa2-notes-ed" onKeyDown={onKey}>
          <NotesToolbar mode={mode} onMode={setMode} onTool={run} />
          {mode === 'markdown' ? (
            <textarea
              ref={taRef}
              className="oa2-notes-ta"
              aria-label="Notes, one per line"
              value={text}
              autoFocus
              spellCheck={false}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={onTaKey}
            />
          ) : (
            <div className="oa2-notes-pv" aria-label="Formatted draft">
              <NotesFormatted notes={draftNotes()} />
            </div>
          )}
          {why && (
            <div className="oa2-notes-why" role="alert">
              {why}
            </div>
          )}
          <div className="oa2-notes-btns">
            <button type="button" className="oa-btn sm cy" aria-disabled={busy} onClick={() => void save()}>
              Save
            </button>
            <button type="button" className="oa-btn sm" aria-disabled={busy} onClick={cancel}>
              Cancel
            </button>
            <span className="oa2-notes-hint">One note per line</span>
          </div>
        </div>
      ) : !hasShow ? (
        <>
          {problem && <ShowProblem text={problem} />}
          <FormatHelp />
        </>
      ) : notes.length === 0 ? (
        <div className="oa-nonotes">
          <span className="oa-nonotes-t">No notes yet</span>
          <span className="xs">Lines in run-of-show.txt show here.</span>
        </div>
      ) : (
        <NotesFormatted notes={notes} />
      )}
    </section>
  );
}
