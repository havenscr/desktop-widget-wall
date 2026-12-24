import { IconAlertTriangle, IconKeyboard, IconLoader2, IconWaveform } from '@tabler/icons-react';
import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { tip } from '../../ui/HoverTip';
import { SPEED_MAX, SPEED_MIN, css, lookSwatch, trouble, type Choice } from './model';
import { attachKeyboard, useKeyboard } from './store';

export const KEYBOARD_WORD = 'Keyboard';

/** The Keyboard chip, beside Music sync and drawn like it: the chip opens the card, the switch plays music on the keyboard alone. */
export function KeyboardChip() {
  const status = useKeyboard((s) => s.status);
  const failure = useKeyboard((s) => s.failure);
  const busy = useKeyboard((s) => s.busy);
  const open = useKeyboard((s) => s.open);
  useEffect(() => attachKeyboard(), []);
  if (!status?.setUp) return null;
  const wrong = trouble({ status, failure });
  const lit = status.on;
  const bad = failure !== null || (lit && wrong !== null);
  const Icon = bad ? IconAlertTriangle : busy ? IconLoader2 : IconKeyboard;
  return (
    <div className={`u-mood u-sync u-kb${lit ? ' lit' : ''}${bad ? ' failed' : ''}${open ? ' open' : ''}`} data-mood="keyboard" data-state={busy ? 'starting' : bad ? 'failed' : lit ? 'on' : 'off'} onClick={() => useKeyboard.getState().setOpen(!open)}>
      <button type="button" className="u-sync-main" data-part="keyboard-main" aria-expanded={open} aria-label={`${KEYBOARD_WORD}: looks and settings`} {...tip('Opens Keyboard: looks and settings')}>
        <Icon className={`u-mood-ico${bad ? ' warn' : busy ? ' u-spin' : ''}`} size={18} stroke={2} aria-hidden="true" />
        <span className="u-mood-name">{KEYBOARD_WORD}</span>
      </button>
      <button
        type="button"
        role="switch"
        className="u-sync-switch"
        data-part="keyboard-switch"
        aria-checked={lit}
        aria-label="Music on the keyboard, on or off"
        onClick={(e) => {
          e.stopPropagation();
          void useKeyboard.getState().toggle();
        }}
        {...tip(() => (
          <span className="u-mood-tip">
            <span>{lit ? 'The keyboard follows the music. Click to go back to its normal look.' : 'Plays the music on the keyboard only'}</span>
            {wrong && <span className="u-mood-warn">{wrong}</span>}
          </span>
        ))}
      >
        <span className="u-sync-knob" aria-hidden="true" />
      </button>
    </div>
  );
}

/** The keyboard as it is lit now. */
function Picture() {
  const keys = useKeyboard((s) => s.about?.keys);
  const frame = useKeyboard((s) => s.status?.state?.frame);
  if (!keys || !frame) return null;
  const width = Math.max(...keys.map(([x, , w]) => x + w));
  const height = Math.max(...keys.map(([, y]) => y)) + 1;
  return (
    <svg className="kb-board" data-part="keyboard-picture" viewBox={`-0.4 -0.4 ${width + 0.8} ${height + 0.8}`} role="img" aria-label="The keyboard as it is lit now">
      {keys.map(([x, y, w], i) => (
        <rect key={i} x={x + 0.05} y={y + 0.05} width={w - 0.1} height={0.9} rx={0.14} fill={frame[i] ? css(frame[i]) : 'none'} />
      ))}
    </svg>
  );
}

function Looks({ label, list, picked, onPick }: { label: string; list: readonly Choice[]; picked: string; onPick: (id: string) => void }) {
  return (
    <div className="kb-looks" role="group" aria-label={label}>
      {list.map(([id, name, line]) => (
        <button key={id} type="button" className={`u-pal${id === picked ? ' picked' : ''}`} data-look={id} aria-pressed={id === picked} onClick={() => onPick(id)} {...tip(line)}>
          <span className="u-pal-sw" aria-hidden="true" style={{ background: lookSwatch(id) }} />
          <span className="u-mood-name">{name}</span>
        </button>
      ))}
    </div>
  );
}

export function KeyboardSwitch({ id, label, on, note, onClick }: { id: string; label: string; on: boolean; note: string; onClick: () => void }) {
  return (
    <span className="ls-sw">
      <span id={id}>{label}</span>
      <button type="button" role="switch" aria-checked={on} aria-labelledby={id} className={`ln-switch${on ? ' on' : ''}`} data-part={id} onClick={onClick} {...tip(note)}>
        <i aria-hidden="true" />
      </button>
    </span>
  );
}

export const WITH_SYNC_WORDS = 'Music sync also turns on the keyboard';
/** The one option that ties the two together; the Lights page and the Keyboard card both show it. */
export function WithSync({ id }: { id: string }) {
  const on = useKeyboard((s) => s.withSync);
  return <KeyboardSwitch id={id} label={WITH_SYNC_WORDS} on={on} note={on ? 'Click to let Music sync play on the room lights only.' : 'Click to let Music sync turn on the keyboard too.'} onClick={() => useKeyboard.getState().setWithSync(!on)} />;
}

function Slide({ id, label, min, max, step, usual, value, words, note, onChange }: { id: string; label: string; min: number; max: number; step: number; usual: number; value: number; words: string; note: string; onChange: (v: number) => void }) {
  const at = (v: number) => `${((v - min) / (max - min)) * 100}%`;
  return (
    <div className="ls-row">
      <label className="ls-label" htmlFor={id}>
        {label}
      </label>
      <span className="ln-track" style={{ '--at': at(value), '--usual': at(usual) } as CSSProperties}>
        <i className="ln-usual" aria-hidden="true" />
        <input id={id} type="range" min={min} max={max} step={step} value={value} aria-valuetext={words} onChange={(e) => onChange(Number(e.target.value))} {...tip(note)} />
      </span>
      <span className="ls-value">{words}</span>
    </div>
  );
}

function Group({ icon, title, aside, children }: { icon: ReactNode; title: string; aside: ReactNode; children: ReactNode }) {
  return (
    <section className="ls-card">
      <div className="ls-cardhead">
        <span className="ls-cardtitle">
          {icon}
          {title}
        </span>
        {aside}
      </div>
      {children}
    </section>
  );
}

/** The Keyboard card, above the row: the keyboard as it is lit now, its looks with and without music, and two sliders. */
export function KeyboardCard() {
  const open = useKeyboard((s) => s.open);
  const status = useKeyboard((s) => s.status);
  const about = useKeyboard((s) => s.about);
  const failure = useKeyboard((s) => s.failure);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = () => useKeyboard.getState().setOpen(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    const onDown = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (t && !ref.current?.contains(t) && !t.closest?.('.u-kb')) close();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onDown);
    };
  }, [open]);
  if (!open || !status?.setUp) return null;
  const s = status.state;
  const wrong = trouble({ status, failure });
  const { change, toggle } = useKeyboard.getState();
  return (
    <div className="kb-card" role="dialog" aria-label={KEYBOARD_WORD} data-part="keyboard-card" ref={ref}>
      {wrong && (
        <p className="kb-wrong" role="alert">
          <IconAlertTriangle size={18} stroke={2} aria-hidden="true" />
          <span>{wrong}</span>
          {s?.paused && (
            <button type="button" className="u-pal" onClick={() => change({ paused: false })}>
              Turn back on
            </button>
          )}
        </p>
      )}
      <Picture />
      {s && about && (
        <>
          <Group icon={<IconWaveform size={20} aria-hidden="true" />} title="With music" aside={<KeyboardSwitch id="kb-music" label="Follow the beat" on={status.on} note="Plays the music on the keyboard. The same switch as on the Keyboard chip." onClick={() => void toggle()} />}>
            <Looks label="Look with music" list={about.music} picked={s.music} onPick={(music) => change({ music })} />
            <WithSync id="kb-with-sync" />
          </Group>
          <Group icon={<IconKeyboard size={20} aria-hidden="true" />} title="No music" aside={<KeyboardSwitch id="kb-keys" label="Key effects" on={s.eggs_on} note="Backspace, Escape and the other keys that light up when pressed." onClick={() => change({ eggs_on: !s.eggs_on })} />}>
            <Looks label="Look without music" list={about.routines} picked={s.look} onPick={(look) => change({ look })} />
          </Group>
          <section className="ls-card">
            <Slide id="kb-tone" label="Light or dark" min={0} max={100} step={1} usual={50} value={s.tone} words={String(Math.round(s.tone))} note="50 is the look as made. Lower dims the whole keyboard, higher moves the colors toward white." onChange={(tone) => change({ tone })} />
            <Slide id="kb-speed" label="Speed" min={SPEED_MIN} max={SPEED_MAX} step={0.05} usual={1} value={s.speed} words={`${s.speed.toFixed(2).replace(/0$/, '')}x`} note="How fast the look moves." onChange={(speed) => change({ speed })} />
          </section>
        </>
      )}
    </div>
  );
}
