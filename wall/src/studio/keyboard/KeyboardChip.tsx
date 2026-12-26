import { IconAdjustmentsHorizontal, IconAlertTriangle, IconChevronDown, IconKeyboard, IconLoader2, IconWaveform } from '@tabler/icons-react';
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useToolsStore } from '../../tools/store';
import { tip } from '../../ui/HoverTip';
import { sensitivityWords } from '../lightsync/model';
import { SPEED_MAX, SPEED_MIN, css, lookSwatch, sensOf, trouble, type Choice, type Hit } from './model';
import { attachKeyboard, useKeyboard } from './store';

export const KEYBOARD_WORD = 'Keyboard';

/** The Keyboard chip, beside Music sync and drawn like it: the chip opens the card, the switch plays music on the keyboard alone. */
export function KeyboardChip() {
  const status = useKeyboard((s) => s.status);
  const failure = useKeyboard((s) => s.failure);
  const busy = useKeyboard((s) => s.busy);
  const open = useKeyboard((s) => s.open);
  useEffect(() => {
    const detach = attachKeyboard();
    return () => {
      detach();
      useKeyboard.setState({ open: false });
    };
  }, []);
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
export function Picture() {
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

export function Looks({ label, list, picked, onPick }: { label: string; list: readonly Choice[]; picked: string; onPick: (id: string) => void }) {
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

export function Slide({ id, label, min, max, step, usual, value, words, note, onChange }: { id: string; label: string; min: number; max: number; step: number; usual: number; value: number; words: string; note: string; onChange: (v: number) => void }) {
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

const HIT_NOTE: Record<string, string> = {
  kick: 'The low thump of the beat.',
  snare: 'The sharp hit between the kicks. Loud singing can sometimes count as one.',
  highs: 'Cymbals and other short, high sounds. A sung "s" can count as one.',
};

/** What the picked effect reacts to: a switch and a sensitivity for each hit, the soft bar being how strong it is now. An effect that shows all of the sound has one slider. */
export function Hits({ effect, name, hits }: { effect: string; name: string; hits: readonly Hit[] }) {
  const hearing = useKeyboard((s) => s.status?.state?.hearing);
  const { change } = useKeyboard.getState();
  return (
    <div className="kb-hits" role="group" aria-label={`What ${name} reacts to`} data-part="keyboard-hits">
      {hits.map(([id, label, on, sens]) => {
        const slider = on === null ? label : `${label} sensitivity`;
        const style = { '--at': `${sens}%`, '--usual': '50%', '--lvl': on === false ? 0 : (hearing?.[id] ?? 0) } as CSSProperties;
        return (
          <div key={id} className={on === null ? 'ls-row' : `kb-hit${on ? '' : ' off'}`} data-hit={id}>
            {on !== null && (
              <button type="button" role="switch" aria-checked={on} aria-label={`${name} reacts to ${label.toLowerCase()}`} className={`ln-switch${on ? ' on' : ''}`} onClick={() => change({ opt: [effect, id, !on] })} {...tip(`${HIT_NOTE[id] ?? label} Click to ${on ? 'leave it out of' : 'add it to'} ${name}.`)}>
                <i aria-hidden="true" />
              </button>
            )}
            <span className="ls-label">{label}</span>
            <span className="ln-track ls-one" style={style}>
              <i className="ls-level" aria-hidden="true" />
              <i className="ln-usual" aria-hidden="true" />
              <input type="range" aria-label={slider} min={0} max={100} step={1} value={sens} disabled={on === false} aria-valuetext={sensitivityWords(sens)} onChange={(e) => change({ opt: [effect, sensOf(id), Number(e.target.value)] })} {...tip('Calm: only strong hits, with room between them. Touchy: soft ones too. The mark is the usual.')} />
            </span>
            <span className="ls-value">{sensitivityWords(sens)}</span>
          </div>
        );
      })}
    </div>
  );
}

/** A folded part of the card: one line that says what is picked in it, and opens it. */
function Fold({ part, label, words, onOpen }: { part: string; label: string; words: string; onOpen: () => void }) {
  return (
    <button type="button" className="kb-fold" data-part={part} aria-expanded={false} aria-label={`${label}: ${words}`} onClick={onOpen} {...tip(`Opens ${label}`)}>
      <span>{words}</span>
      <IconChevronDown size={18} stroke={2} aria-hidden="true" />
    </button>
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
  // The wall is too low for both parts at once: the hits and the looks without music take turns.
  const [quiet, setQuiet] = useState(false);
  useEffect(() => {
    if (!open) return;
    setQuiet(false);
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
  const hits = s?.hits?.[s.music];
  const nameOf = (list: readonly Choice[], id: string) => list.find((c) => c[0] === id)?.[1] ?? id;
  const heard = hits?.some((h) => h[2] === null) ? 'all of the sound' : hits?.filter((h) => h[2]).map((h) => h[1].toLowerCase()).join(', ') || 'nothing';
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
            {hits && !quiet && <Hits effect={s.music} name={nameOf(about.music, s.music)} hits={hits} />}
            {hits && quiet ? <Fold part="keyboard-hits-fold" label="What it reacts to" words={`Reacts to ${heard}`} onOpen={() => setQuiet(false)} /> : <WithSync id="kb-with-sync" />}
          </Group>
          <Group icon={<IconKeyboard size={20} aria-hidden="true" />} title="No music" aside={hits && !quiet ? <Fold part="keyboard-quiet-fold" label="Looks without music" words={nameOf(about.routines, s.look)} onOpen={() => setQuiet(true)} /> : <KeyboardSwitch id="kb-keys" label="Key effects" on={s.eggs_on} note="Backspace, Escape and the other keys that light up when pressed." onClick={() => change({ eggs_on: !s.eggs_on })} />}>
            {(!hits || quiet) && <Looks label="Look without music" list={about.routines} picked={s.look} onPick={(look) => change({ look })} />}
          </Group>
          <section className="ls-card kb-foot">
            <Slide id="kb-tone" label="Light or dark" min={0} max={100} step={1} usual={50} value={s.tone} words={String(Math.round(s.tone))} note="50 is the look as made. Lower dims the whole keyboard, higher moves the colors toward white." onChange={(tone) => change({ tone })} />
            <Slide id="kb-speed" label="Speed" min={SPEED_MIN} max={SPEED_MAX} step={0.05} usual={1} value={s.speed} words={`${s.speed.toFixed(2).replace(/0$/, '')}x`} note="How fast the look moves." onChange={(speed) => change({ speed })} />
            <button
              type="button"
              className="kb-all"
              data-part="keyboard-all"
              onClick={() => {
                useKeyboard.getState().setOpen(false);
                useToolsStore.getState().openDrawer('keyboard');
              }}
              {...tip('Opens the Keyboard page in Tools: colors, brightness, key effects and the settings of each look')}
            >
              <IconAdjustmentsHorizontal size={18} stroke={2} aria-hidden="true" />
              All settings
            </button>
          </section>
        </>
      )}
    </div>
  );
}
