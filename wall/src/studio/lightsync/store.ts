import { create } from 'zustand';
import { lightSyncStart, lightSyncStatus, lightSyncStop, lightSyncTune } from '../../bridge/lightsync';
import { loadLightSync, saveLightSync } from '../../settings/settings';
import { readCoverStrips, targetTint } from '../../music/coverTint';
import { useNowPlayingStore } from '../../music/store';
import { useHome } from '../homeStore';
import { hidesPill, holdsStream, useMusicLights, type FreshRead } from '../../home';
import { isConnected } from '../../settings/connections';
import { swatchFor } from '../moodRow';
import { CUSTOM_MAX, CUSTOM_MIN, DEFAULT_LIGHT_SYNC, FOLLOWS, INTENSITIES, type IntensityId, type PresetValues, presetOf, clampCustom, clampSettings, clampUi, engineSettings, padToMinimum, resolvePalette, type LightSyncSettings, type LightSyncStatus, type LightsUi, type PaletteContext, type PaletteId } from './model';

const hex = (c: number[]) => '#' + c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');

/** The cover now playing, as the three colours the dancing lines already read from it (`music/coverTint.ts`); null with no cover playing. */
export function coverNow(): string[] | null {
  if (!useNowPlayingStore.getState().art) return null;
  const t = targetTint();
  return [t.left, t.centre, t.right].map(hex);
}

/** How often the status is read while sync is on. */
export const SYNC_POLL_MS = 2000;

/** How long a music lights read may take before it counts as not answered. */
export const HOUSE_READ_MS = 2000;
/** How often music lights are read while the chip says Paused for house music lights. */
export const HOUSE_PAUSE_POLL_MS = 5000;

/**
 * Whether music lights on Home (the house show on every Hue light) hold the bridge's one stream now, from a read made now:
 * `yes` or `no` from a good read; `maybe` when the read failed or was slow but the last good read had them running; `no`
 * when the home connector is not set up or nothing says they run.
 */
type Holds = 'yes' | 'no' | 'maybe';
async function houseHolds(): Promise<Holds> {
  if (!isConnected('home')) return 'no';
  const read = useMusicLights
    .getState()
    .readFresh()
    .catch((): FreshRead => ({ fail: 'failed' }));
  const late = new Promise<null>((done) => setTimeout(() => done(null), HOUSE_READ_MS));
  const r = await Promise.race([read, late]);
  if (r !== null && 'view' in r) return holdsStream(r.view) ? 'yes' : 'no';
  if (r !== null && hidesPill(r.fail)) return 'no';
  return holdsStream(useMusicLights.getState().view) ? 'maybe' : 'no';
}

/** A failed take back, as the chip's failure word. */
function takeBackWord(w: string | null): string {
  if (w === 'busy') return 'house-busy';
  if (w === 'unreachable' || w === 'failed') return 'house-unreachable';
  return 'house-lights';
}

export interface LightSyncState {
  palette: PaletteId;
  settings: LightSyncSettings;
  status: LightSyncStatus | null;
  /** A start is out. */
  starting: boolean;
  /** A stop is out. */
  stopping: boolean;
  /** The fixed word of the last failed start or stop; cleared by the next start. */
  failure: string | null;
  /** The start stopped Hue Sync: the chip's tip says so once. */
  hueNote: boolean;
  /** Sync ended because music lights on Home took the Hue stream; cleared by the next start or when they stop. */
  paused: boolean;
  /** A switch click found music lights holding the stream: the chip asks before taking it back. */
  askTake: boolean;
  /** The office mood that was on when sync started (read from the home store), for Lights back. */
  remembered: string | null;
  /** The palette strip is open. */
  stripOpen: boolean;
  /** What the live palettes follow. */
  context: PaletteContext;
  /** The Lights tab's colour speed, who follows and ripple; sent with the settings. */
  ui: LightsUi;
  /** Your own colours. */
  custom: string[];
  /** The Custom colours picker is open. */
  customOpen: boolean;
  /** One setting changed (clamped, saved, and sent to a running sync as a tune). */
  setSettings: (s: Partial<LightSyncSettings>) => void;
  setUi: (u: Partial<LightsUi>) => void;
  /** An Intensity button: every field in that column, and its colour speed, written at once and sent as one tune. */
  setIntensity: (id: IntensityId) => void;
  /** Save to the preset: the sliders' values now become the active preset's stored values. */
  savePreset: () => void;
  /** Reset: the active preset's stored values come back. */
  resetPreset: () => void;
  /** One light's Who follows tile: bass, then highs, then both. */
  cycleFollow: (i: number) => void;
  /** Your usual: every Lights setting back (the palette and your colours stay). */
  resetLights: () => void;
  openCustom: (open: boolean) => void;
  /** Saves the colours of the cover now playing as your own (up to five). Resolves false with no readable cover. */
  keepCover: () => Promise<boolean>;
  /** A swatch click: takes one of yours out (never below three), or adds it (never above five). */
  toggleCustom: (hex: string) => void;
  start: () => Promise<void>;
  /** Ends sync and leaves the lights as the stop does (the Plays are restored by the bridge, the panels by the stop). */
  stop: () => Promise<void>;
  /** Stop, then apply the remembered mood (with none, the stop alone). */
  lightsBack: () => Promise<void>;
  /** A mood chip (id) or Off (null) was clicked: stops sync if it is on or coming on (no Lights back), then applies it. A click during a start or stop is queued; the last one wins. */
  choose: (id: string | null) => Promise<void>;
  /** The chip's own click. Turning on while music lights hold the stream asks first (`askTake`). */
  toggle: () => Promise<void>;
  /** The ask's yes: music lights off (Auto too, or it would start them again), then sync starts. */
  takeBack: () => Promise<void>;
  /** The ask's no. */
  cancelTake: () => void;
  setPalette: (id: PaletteId) => void;
  openStrip: (open: boolean) => void;
  /** The tip asks once: true the first time after a start that stopped Hue Sync. */
  takeHueNote: () => boolean;
  poll: () => Promise<void>;
  setContext: (c: PaletteContext) => void;
}

export const isOn = (s: Pick<LightSyncState, 'starting' | 'status'>): boolean => s.starting || s.status?.running === true || s.status?.starting === true;

const word = (e: unknown): string => (typeof e === 'string' ? e : e instanceof Error ? e.message : 'failed');

let timer: ReturnType<typeof setInterval> | undefined;
/** How many mounted chips read the status; the timer runs only while one is mounted. */
let pollOwners = 0;
function pollWhile(on: boolean): void {
  if (on && pollOwners > 0 && timer === undefined) timer = setInterval(() => void useLightSync.getState().poll(), SYNC_POLL_MS);
  if (!on && timer !== undefined) {
    clearInterval(timer);
    timer = undefined;
  }
}

/** A chip mounts: it may poll. Returns the cleanup; the last owner to leave stops the timer. Safe across remounts. */
export function attachPoll(): () => void {
  pollOwners += 1;
  let released = false;
  if (isOn(useLightSync.getState())) pollWhile(true);
  watchPause();
  return () => {
    if (released) return;
    released = true;
    pollOwners = Math.max(0, pollOwners - 1);
    if (pollOwners === 0) pollWhile(false);
    watchPause();
  };
}

/** The user's last click on a mood or Off while sync was starting or stopping; it is applied once sync is down. The last click wins. */
let pendingChoice: { id: string | null } | undefined;
function drainChoice(): Promise<void> {
  const c = pendingChoice;
  pendingChoice = undefined;
  if (!c) return Promise.resolve();
  const st = useHome.getState();
  return c.id === null ? st.applyOff() : st.applyMood(c.id);
}

const fresh = () => {
  const saved = loadLightSync();
  return { palette: saved.palette, settings: saved.settings, ui: saved.ui, custom: saved.custom, customOpen: false };
};

function persist(): void {
  const s = useLightSync.getState();
  saveLightSync({ palette: s.palette, settings: s.settings, ui: s.ui, custom: s.custom });
}

/** A running sync takes the change on its next frame (`wall2_lightsync_tune`, the same shape `start` takes). */
function tuneNow(): void {
  const s = useLightSync.getState();
  if (!isOn(s) || s.starting) return;
  const mood = s.remembered === null ? null : swatchFor(s.remembered);
  void lightSyncTune(resolvePalette(s.palette, { ...s.context, custom: s.custom, cover: coverNow(), mood }), engineSettings(s.settings, s.ui)).catch(() => undefined);
}

/** Your own colours changed: three or more make it the palette. */
function setCustom(next: string[]): void {
  const custom = clampCustom(next);
  useLightSync.setState((s) => ({ custom, palette: custom.length >= CUSTOM_MIN ? 'custom' : s.palette }));
  persist();
  tuneNow();
}

export const useLightSync = create<LightSyncState>((set, get) => ({
  ...fresh(),
  status: null,
  starting: false,
  stopping: false,
  failure: null,
  hueNote: false,
  paused: false,
  askTake: false,
  remembered: null,
  stripOpen: false,
  context: {},
  async start() {
    const s = get();
    if (s.starting || s.stopping || isOn(s)) return;
    const lit = useHome.getState().moods?.moods.find((m) => m.active) ?? null;
    set({ starting: true, failure: null, hueNote: false, paused: false, askTake: false, stripOpen: false, remembered: lit ? lit.id : null });
    try {
      const ctx: PaletteContext = { ...get().context, custom: get().custom, cover: coverNow(), mood: lit ? swatchFor(lit.id) : null };
      await lightSyncStart(resolvePalette(get().palette, ctx), engineSettings(get().settings, get().ui));
      let status: LightSyncStatus | null = null;
      try {
        status = await lightSyncStatus();
      } catch {
        /* the next poll reads it */
      }
      set({ starting: false, status, hueNote: status?.stoppedHueSync === true, failure: status?.lastError ?? null });
      pollWhile(true);
      // A mood or Off was clicked while the start was out: it wins. Sync stops without Lights back, then it applies.
      if (pendingChoice) {
        await get().stop();
        if (get().failure === null) await drainChoice();
        else pendingChoice = undefined;
      }
    } catch (e) {
      set({ starting: false, failure: word(e), status: null, remembered: null });
      pollWhile(false);
      await drainChoice();
    }
  },
  async choose(id) {
    pendingChoice = { id };
    const s = get();
    // The start or stop in flight drains it when it ends.
    if (s.starting || s.stopping) return;
    if (isOn(s)) {
      await get().stop();
      if (get().failure !== null) {
        pendingChoice = undefined;
        return;
      }
    }
    await drainChoice();
  },
  async stop() {
    if (get().stopping) return;
    set({ stopping: true, stripOpen: false });
    pollWhile(false);
    try {
      await lightSyncStop(true);
      set({ status: null, failure: null, hueNote: false });
    } catch (e) {
      set({ failure: word(e) });
      // The stop failed: sync is still running, so the status keeps being read.
      pollWhile(isOn(get()));
    } finally {
      set({ stopping: false });
    }
  },
  async lightsBack() {
    const back = get().remembered;
    await get().stop();
    if (get().failure !== null) {
      pendingChoice = undefined;
      return;
    }
    set({ remembered: null });
    // A mood or Off clicked during the stop is the user's last action; it replaces Lights back.
    if (pendingChoice) {
      await drainChoice();
      return;
    }
    if (back !== null) await useHome.getState().applyMood(back);
  },
  async toggle() {
    const s = get();
    if (s.starting || s.stopping || s.askTake) return;
    if (isOn(s)) {
      await s.lightsBack();
      return;
    }
    // Asked when a read made now says music lights run, and when it cannot say but the last one did: never start blind into them.
    const holds = await houseHolds();
    if (holds !== 'no') {
      if (!isOn(get()) && !get().starting && !get().stopping) set({ askTake: true, stripOpen: false });
      return;
    }
    await get().start();
  },
  async takeBack() {
    if (!get().askTake) return;
    set({ askTake: false });
    // Checked again: music lights that stopped since the ask are left alone (Auto too).
    const holds = await houseHolds();
    if (holds !== 'no') {
      const ok = await useMusicLights.getState().change({ on: false, auto: false });
      if (!ok) {
        set({ failure: takeBackWord(useMusicLights.getState().writeFail) });
        return;
      }
    }
    await get().start();
  },
  cancelTake() {
    set({ askTake: false });
  },
  setPalette(id) {
    if (id === 'custom') {
      // Your own opens its picker; with three colours kept it is also the palette now.
      set({ stripOpen: false, customOpen: true });
      if (get().custom.length < CUSTOM_MIN) return;
    }
    set({ palette: id, stripOpen: false });
    persist();
    tuneNow();
  },
  setSettings(next) {
    set({ settings: clampSettings({ ...get().settings, ...next }) });
    persist();
    tuneNow();
  },
  setUi(next) {
    set({ ui: clampUi({ ...get().ui, ...next }) });
    persist();
    tuneNow();
  },
  setIntensity(id) {
    const col = presetOf(id, get().ui.saved);
    set({ settings: clampSettings({ ...get().settings, ...col.settings }), ui: clampUi({ ...get().ui, colourBars: col.colourBars, preset: id }) });
    persist();
    tuneNow();
  },
  savePreset() {
    const { settings, ui } = get();
    const keys = Object.keys(INTENSITIES[ui.preset].settings) as (keyof PresetValues['settings'])[];
    const values = {} as PresetValues['settings'];
    for (const k of keys) (values as Record<string, number>)[k] = settings[k] as number;
    set({ ui: clampUi({ ...ui, saved: { ...ui.saved, [ui.preset]: { settings: values, colourBars: ui.colourBars } } }) });
    persist();
  },
  resetPreset() {
    get().setIntensity(get().ui.preset);
  },
  cycleFollow(i) {
    const follow = get().ui.follow.slice();
    if (i < 0 || i >= follow.length) return;
    follow[i] = FOLLOWS[(FOLLOWS.indexOf(follow[i]) + 1) % FOLLOWS.length];
    get().setUi({ follow });
  },
  resetLights() {
    // The saved presets and the active one stay; the sliders come back to the active preset's stored values.
    const { saved, preset } = get().ui;
    const col = presetOf(preset, saved);
    set({ settings: clampSettings({ ...DEFAULT_LIGHT_SYNC, ...col.settings }), ui: clampUi({ ...clampUi(null), colourBars: col.colourBars, preset, saved }) });
    persist();
    tuneNow();
  },
  openCustom(open) {
    set({ customOpen: open, stripOpen: false });
  },
  async keepCover() {
    const art = useNowPlayingStore.getState().art;
    if (!art) return false;
    const strips = await readCoverStrips(art, CUSTOM_MAX);
    if (!strips) return false;
    // A flat cover gives fewer than three different colours: the nearest swatches fill it up.
    setCustom(padToMinimum(clampCustom(strips.map(hex))));
    return true;
  },
  toggleCustom(h) {
    const c = get().custom;
    const at = c.indexOf(h.toLowerCase());
    if (at >= 0) {
      if (c.length === CUSTOM_MIN) return;
      setCustom(c.filter((_, i) => i !== at));
    } else if (c.length < CUSTOM_MAX) setCustom([...c, h.toLowerCase()]);
  },
  openStrip(open) {
    set(open ? { stripOpen: true, customOpen: false } : { stripOpen: false });
  },
  takeHueNote() {
    if (!get().hueNote) return false;
    set({ hueNote: false });
    return true;
  },
  async poll() {
    if (get().stopping) return;
    try {
      const status = await lightSyncStatus();
      if (get().starting || get().stopping || pollOwners === 0) return;
      const wasOn = get().status?.running === true;
      // Sync ended by itself (a lock, silence, a lost link): the chip goes dark, a lost link says why.
      if (wasOn && !status.running && !status.starting) {
        pollWhile(false);
        // Music lights on Home took the one Hue stream: that is a pause, not a failure. Decided before the chip changes, so it
        // never shows a failure first.
        const before = get().status;
        const paused = (await houseHolds()) === 'yes';
        if (get().status !== before || get().starting || get().stopping) return;
        set({ status: null, failure: paused ? null : status.lastError, paused, remembered: null });
        return;
      }
      set({ status });
      // Sync already running when the page opened (or started by a key): keep reading it.
      pollWhile(status.running || status.starting);
    } catch {
      /* the next poll tries again */
    }
  },
  setContext(c) {
    set({ context: c });
  },
}));

export function resetLightSync(): void {
  pollWhile(false);
  pendingChoice = undefined;
  useLightSync.setState({ ...fresh(), status: null, starting: false, stopping: false, failure: null, hueNote: false, paused: false, askTake: false, remembered: null, stripOpen: false, context: {} });
}

// While paused, music lights are read every few seconds (Home may not be showing); the pause ends when they stop, or when the
// home app no longer has them.
let pauseTimer: ReturnType<typeof setInterval> | undefined;
function watchPause(): void {
  const want = useLightSync.getState().paused && pollOwners > 0;
  if (want && pauseTimer === undefined) {
    pauseTimer = setInterval(() => {
      void useMusicLights
        .getState()
        .readFresh()
        .then((r) => {
          if ('view' in r ? !holdsStream(r.view) : hidesPill(r.fail)) useLightSync.setState({ paused: false });
        })
        .catch(() => undefined);
    }, HOUSE_PAUSE_POLL_MS);
  }
  if (!want && pauseTimer !== undefined) {
    clearInterval(pauseTimer);
    pauseTimer = undefined;
  }
}
useLightSync.subscribe((s, prev) => {
  if (s.paused !== prev.paused) watchPause();
});

// Music lights stopped (read on Home or by a click here): the pause is over.
useMusicLights.subscribe((m) => {
  if (!useLightSync.getState().paused) return;
  if (m.view !== null ? !holdsStream(m.view) : m.readFail !== null && hidesPill(m.readFail)) useLightSync.setState({ paused: false });
});

// Album art: a new cover is read by the lines' own follower; a moment later the lights follow it.
let lastArt: string | null | undefined;
useNowPlayingStore.subscribe((n) => {
  if (n.art === lastArt) return;
  lastArt = n.art ?? null;
  setTimeout(() => {
    const s = useLightSync.getState();
    if (s.palette !== 'album' || !isOn(s) || s.starting) return;
    void lightSyncTune(resolvePalette('album', { cover: coverNow() }), engineSettings(s.settings, s.ui)).catch(() => undefined);
  }, 1500);
});
