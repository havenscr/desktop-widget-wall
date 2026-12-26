import { IconAlertTriangle, IconPlayerPause, IconPlayerPlay } from '@tabler/icons-react';
import { useEffect, useState, type ReactNode } from 'react';
import { useRailStatus } from '../../tools/store';
import { tip } from '../../ui/HoverTip';
import { Hits, KeyboardSwitch, Looks, Picture, Slide, WithSync } from './KeyboardChip';
import { SPEED_MAX, SPEED_MIN, css, ownOptions, trouble, type Choice, type KeyboardAbout, type KeyboardState, type Option, type OptionValue } from './model';
import { useKeyboard } from './store';

const TABS = [
  ['look', 'Look'],
  ['music', 'Music'],
  ['keys', 'Key effects'],
  ['board', 'Whole board'],
] as const;
type Tab = (typeof TABS)[number][0];

const change: ReturnType<typeof useKeyboard.getState>['change'] = (c) => useKeyboard.getState().change(c);
const nameOf = (list: readonly Choice[], id: string) => list.find((c) => c[0] === id)?.[1] ?? id;
const percent = (v: number) => `${Math.round(v * 100)}%`;

function Part({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="kb-part" aria-label={title}>
      <div className="kb-parthead">
        <span className="tools-k sm">{title}</span>
        {aside}
      </div>
      {children}
    </section>
  );
}

function Swatch({ label, value, onPick }: { label: string; value: string; onPick: (v: string) => void }) {
  return <input type="color" className="kb-color" aria-label={label} value={value} onChange={(e) => onPick(e.target.value)} {...tip(label)} />;
}

/** The settings of one look or effect, drawn from what the light program says it has: its colors on one line, then a slider or a switch each. */
function Options({ of, list, values }: { of: string; list: readonly Option[]; values: Readonly<Record<string, OptionValue>> | undefined }) {
  if (!values) return null;
  const set = (key: string, to: OptionValue) => change({ opt: [of, key, to] });
  const colors = list.filter((o) => o[2] === 'color' && typeof values[o[0]] === 'string');
  return (
    <>
      {colors.length > 0 && (
        <div className="kb-colors">
          {colors.map(([key, label]) => (
            <label key={key}>
              <span>{label}</span>
              <Swatch label={label} value={values[key] as string} onPick={(v) => set(key, v)} />
            </label>
          ))}
        </div>
      )}
      {list.map(([key, label, kind, usual, min = 0, max = 100, step = 1]) => {
        const v = values[key];
        if (kind === 'switch' && typeof v === 'boolean') return <KeyboardSwitch key={key} id={`kb-${of}-${key}`} label={label} on={v} note={label} onClick={() => set(key, !v)} />;
        if (kind !== 'range' || typeof v !== 'number') return null;
        return <Slide key={key} id={`kb-${of}-${key}`} label={label} min={min} max={max} step={step} usual={typeof usual === 'number' ? usual : min} value={v} words={String(Number(v.toFixed(2)))} note={label} onChange={(n) => set(key, n)} />;
      })}
    </>
  );
}

function LookTab({ s, about }: { s: KeyboardState; about: KeyboardAbout }) {
  return (
    <>
      <Looks label="Look" list={about.routines} picked={s.look} onPick={(look) => change({ look })} />
      {about.palettes && (
        <Part title="Colors">
          <div className="kb-looks" role="group" aria-label="Colors">
            {about.palettes.map(([id, name, colors]) => (
              <button key={id} type="button" className={`u-pal${id === s.palette ? ' picked' : ''}`} data-palette={id} aria-pressed={id === s.palette} onClick={() => change({ palette: id })} {...tip('For the looks that move. The still ones have their own colors.')}>
                <span className="u-pal-sw" aria-hidden="true" style={{ background: `linear-gradient(90deg, ${colors.map((c, i) => `${css(c)} ${(i / colors.length) * 100}% ${((i + 1) / colors.length) * 100}%`).join(', ')})` }} />
                <span className="u-mood-name">{name}</span>
              </button>
            ))}
          </div>
        </Part>
      )}
      <Part title={nameOf(about.routines, s.look)}>
        <Options of={s.look} list={ownOptions(about, s, s.look)} values={s.options?.[s.look]} />
        <Slide id="kb-page-speed" label="Speed" min={SPEED_MIN} max={SPEED_MAX} step={0.05} usual={1} value={s.speed} words={`${s.speed.toFixed(2).replace(/0$/, '')}x`} note="How fast the look moves." onChange={(speed) => change({ speed })} />
      </Part>
    </>
  );
}

function MusicTab({ s, about, on }: { s: KeyboardState; about: KeyboardAbout; on: boolean }) {
  const name = nameOf(about.music, s.music);
  const hits = s.hits?.[s.music];
  const own = ownOptions(about, s, s.music);
  return (
    <>
      <Part title="With music" aside={<KeyboardSwitch id="kb-page-music" label="Follow the beat" on={on} note="Plays the music on the keyboard. The same switch as on the Keyboard chip on Unwind." onClick={() => void useKeyboard.getState().toggle()} />}>
        <Looks label="Look with music" list={about.music} picked={s.music} onPick={(music) => change({ music })} />
      </Part>
      {hits && (
        <Part title={`${name} reacts to`}>
          <Hits effect={s.music} name={name} hits={hits} />
        </Part>
      )}
      {own.length > 0 && (
        <Part title={name}>
          <Options of={s.music} list={own} values={s.options?.[s.music]} />
        </Part>
      )}
      <WithSync id="kb-page-with-sync" />
    </>
  );
}

function KeysTab({ s, about }: { s: KeyboardState; about: KeyboardAbout }) {
  return (
    <Part title="Key effects" aside={<KeyboardSwitch id="kb-page-keys" label="All" on={s.eggs_on} note="Turns every key effect on or off." onClick={() => change({ eggs_on: !s.eggs_on })} />}>
      {s.eggs &&
        about.eggs?.map(([id, name, line, , short]) => {
          const on = s.eggs?.[id] === true;
          const mine = s.options?.[id];
          const color = mine?.color;
          const strength = mine?.strength;
          return (
            <div key={id} className={`kb-egg${on && s.eggs_on ? '' : ' off'}`} data-egg={id}>
              <button type="button" role="switch" aria-checked={on} aria-label={name} className={`ln-switch${on ? ' on' : ''}`} onClick={() => change({ eggs: { [id]: !on } })} {...tip(line)}>
                <i aria-hidden="true" />
              </button>
              <span className="ls-label">{name}</span>
              {typeof color === 'string' && typeof strength === 'number' ? (
                <>
                  <Swatch label={`${name} color`} value={color} onPick={(v) => change({ opt: [id, 'color', v] })} />
                  <Slide id={`kb-${id}-strength`} label={`${name} strength`} min={0.1} max={1} step={0.05} usual={1} value={strength} words={percent(strength)} note="How strong the effect is." onChange={(v) => change({ opt: [id, 'strength', v] })} />
                </>
              ) : (
                <span className="kb-eggline" {...tip(line)}>
                  {short ?? line}
                </span>
              )}
            </div>
          );
        })}
      {about.eggs_note && <p className="kb-note">{about.eggs_note}</p>}
    </Part>
  );
}

function BoardTab({ s }: { s: KeyboardState }) {
  return (
    <Part title="Whole keyboard">
      {s.bright !== undefined && <Slide id="kb-page-bright" label="Brightness" min={0.1} max={1} step={0.05} usual={1} value={s.bright} words={percent(s.bright)} note="How bright the whole keyboard is." onChange={(bright) => change({ bright })} />}
      <Slide id="kb-page-tone" label="Light or dark" min={0} max={100} step={1} usual={50} value={s.tone} words={String(Math.round(s.tone))} note="50 is the look as made. Lower dims the whole keyboard, higher moves the colors toward white." onChange={(tone) => change({ tone })} />
      {s.depth !== undefined && <Slide id="kb-page-depth" label="Color depth" min={0} max={1} step={0.05} usual={1} value={s.depth} words={percent(s.depth)} note="All the way right is the purest color." onChange={(depth) => change({ depth })} />}
    </Part>
  );
}

/** The Keyboard page in Tools: every setting of the light program, in four tabs under the live picture. `shown` is false while another group is open. */
export function KeyboardPage({ shown }: { shown: boolean }) {
  const status = useKeyboard((st) => st.status);
  const about = useKeyboard((st) => st.about);
  const failure = useKeyboard((st) => st.failure);
  const [tab, setTab] = useState<Tab>('look');
  useEffect(() => {
    useKeyboard.getState().setPage(shown);
    return () => useKeyboard.getState().setPage(false);
  }, [shown]);
  const s = status?.state ?? null;
  const wrong = trouble({ status, failure });
  useRailStatus('keyboard', wrong ? (s?.paused ? 'Paused' : 'Needs a look') : s && about ? (s.playing ? `Music: ${nameOf(about.music, s.music)}` : nameOf(about.routines, s.look)) : 'Checking', wrong && !s?.paused ? 'warn' : 'none');
  return (
    <div className="kb-page">
      {s && (
        <button type="button" className="tools-btn kb-pause" aria-pressed={s.paused} onClick={() => change({ paused: !s.paused })} {...tip(s.paused ? 'Close Keychron Launcher first.' : 'Lets go of the keyboard, so Keychron Launcher can use it.')}>
          {s.paused ? <IconPlayerPlay size={18} aria-hidden="true" /> : <IconPlayerPause size={18} aria-hidden="true" />}
          {s.paused ? 'Turn lights back on' : 'Pause for Launcher'}
        </button>
      )}
      {wrong && (
        <p className="kb-wrong" role="alert">
          <IconAlertTriangle size={18} stroke={2} aria-hidden="true" />
          <span>{wrong}</span>
        </p>
      )}
      <Picture />
      {s && about && (
        <>
          <div className="kb-tabs" role="tablist" aria-label="Keyboard settings">
            {TABS.map(([id, name]) => (
              <button key={id} type="button" role="tab" id={`kb-tab-${id}`} aria-selected={tab === id} aria-controls="kb-tabpanel" className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>
                {name}
              </button>
            ))}
          </div>
          <div className="kb-tabpanel" role="tabpanel" id="kb-tabpanel" aria-labelledby={`kb-tab-${tab}`}>
            {tab === 'look' && <LookTab s={s} about={about} />}
            {tab === 'music' && <MusicTab s={s} about={about} on={status?.on === true} />}
            {tab === 'keys' && <KeysTab s={s} about={about} />}
            {tab === 'board' && <BoardTab s={s} />}
          </div>
        </>
      )}
    </div>
  );
}
