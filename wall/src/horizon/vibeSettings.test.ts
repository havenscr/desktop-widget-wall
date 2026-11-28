import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_VIBE, VIBE_KEY, pickGlitch, toggleMixLook, resetVibeStore, useVibeStore, validateVibe, vibeSettings } from './vibeSettings';
import { LINES_KEY, resetLinesStore, useLinesStore } from './linesSettings';

describe('vibe settings', () => {
  beforeEach(() => {
    localStorage.clear();
    resetVibeStore();
  });

  it('defaults: Auto vibe on, the rest off', () => {
    expect(DEFAULT_VIBE).toEqual({ auto: true, dropGlitch: 'tear', mixLooks: ['tear', 'split', 'roll', 'flash'], singleLook: 'tear', tapeGrain: false, calmCap: false, aurora: 'full', offTabMusic: 'medium', mountain: 'medium', dropSensitivity: 3, beatHits: 'off', glitchLength: 'normal', glitchStrength: 'normal' });
    expect(vibeSettings()).toMatchObject(DEFAULT_VIBE);
    expect(VIBE_KEY).toBe('wall2-vibe');
  });

  it('validates every stored field', () => {
    expect(validateVibe({ auto: 'yes', dropGlitch: 1, tapeGrain: null, calmCap: 'no', aurora: 'bright', offTabMusic: 'loud', mountain: 'huge', dropSensitivity: 'max', beatHits: 'heavy', glitchLength: 'forever', glitchStrength: 'brutal' })).toEqual(DEFAULT_VIBE);
    expect(validateVibe({ auto: false, dropGlitch: 'roll', tapeGrain: true, calmCap: true, aurora: 'soft', offTabMusic: 'full', mountain: 'high', dropSensitivity: 7, beatHits: 'light', glitchLength: 'long', glitchStrength: 'hard' })).toEqual({
      auto: false, dropGlitch: 'roll', mixLooks: ['tear', 'split', 'roll', 'flash'], singleLook: 'roll', tapeGrain: true, calmCap: true, aurora: 'soft', offTabMusic: 'full', mountain: 'high', dropSensitivity: 7, beatHits: 'light', glitchLength: 'long', glitchStrength: 'hard',
    });
    expect(validateVibe(null)).toEqual(DEFAULT_VIBE);
    expect(validateVibe('scene')).toEqual(DEFAULT_VIBE);
    expect(validateVibe([true, true])).toEqual(DEFAULT_VIBE);
    expect(validateVibe(7)).toEqual(DEFAULT_VIBE);
  });

  it('settings stored before the drop settings existed load as today: sensitivity 3, beat hits off, Normal length and strength', () => {
    const old = { auto: false, dropGlitch: 'split', tapeGrain: true, calmCap: false, aurora: 'soft', offTabMusic: 'full', mountain: 'low' };
    localStorage.setItem(VIBE_KEY, JSON.stringify(old));
    resetVibeStore();
    expect(vibeSettings()).toEqual({ ...old, mixLooks: ['tear', 'split', 'roll', 'flash'], singleLook: 'split', dropSensitivity: 3, beatHits: 'off', glitchLength: 'normal', glitchStrength: 'normal' });
  });

  it('keeps a stored sensitivity whole and inside 1 to 10', () => {
    expect(validateVibe({ dropSensitivity: 0 }).dropSensitivity).toBe(1);
    expect(validateVibe({ dropSensitivity: 99 }).dropSensitivity).toBe(10);
    expect(validateVibe({ dropSensitivity: 6.4 }).dropSensitivity).toBe(6);
    expect(validateVibe({ dropSensitivity: NaN }).dropSensitivity).toBe(3);
  });

  it('the frame reads the settings alone, without the store actions', () => {
    expect(Object.keys(vibeSettings()).sort()).toEqual(['aurora', 'auto', 'beatHits', 'calmCap', 'dropGlitch', 'dropSensitivity', 'glitchLength', 'glitchStrength', 'mixLooks', 'mountain', 'offTabMusic', 'singleLook', 'tapeGrain']);
    useVibeStore.getState().setVibe({ tapeGrain: true });
    expect(vibeSettings().tapeGrain).toBe(true);
    expect(vibeSettings()).toBe(vibeSettings());
  });

  it('the aurora level defaults to Full, keeps Off and Soft, and Reset vibe restores Full', () => {
    expect(vibeSettings().aurora).toBe('full');
    useVibeStore.getState().setVibe({ aurora: 'off' });
    expect(JSON.parse(localStorage.getItem(VIBE_KEY)!)).toMatchObject({ aurora: 'off' });
    useVibeStore.getState().setVibe({ aurora: 'soft' });
    resetVibeStore();
    expect(vibeSettings().aurora).toBe('soft');
    useVibeStore.getState().setVibe({ aurora: 'loud' as never });
    expect(vibeSettings().aurora).toBe('full');
    useVibeStore.getState().setVibe({ aurora: 'off' });
    useVibeStore.getState().reset();
    expect(vibeSettings().aurora).toBe('full');
  });

  it('a broken or older stored value falls back field by field', () => {
    localStorage.setItem(VIBE_KEY, '{not json');
    resetVibeStore();
    expect(vibeSettings()).toMatchObject(DEFAULT_VIBE);
    localStorage.setItem(VIBE_KEY, JSON.stringify({ tapeGrain: true, sparkle: 3 }));
    resetVibeStore();
    expect(vibeSettings()).toMatchObject({ ...DEFAULT_VIBE, tapeGrain: true });
  });

  it('keeps changes and reset in local storage', () => {
    useVibeStore.getState().setVibe({ aurora: 'soft', calmCap: true });
    expect(JSON.parse(localStorage.getItem(VIBE_KEY)!)).toMatchObject({ aurora: 'soft', calmCap: true });
    resetVibeStore();
    expect(vibeSettings()).toMatchObject({ aurora: 'soft', calmCap: true });
    useVibeStore.getState().reset();
    expect(JSON.parse(localStorage.getItem(VIBE_KEY)!)).toEqual(DEFAULT_VIBE);
  });

  it('loads settings saved with the old Cover row, ignores it, and drops it on the next save', () => {
    localStorage.setItem(VIBE_KEY, JSON.stringify({ tapeGrain: true, cover: 'scene' }));
    resetVibeStore();
    expect(vibeSettings()).toMatchObject({ ...DEFAULT_VIBE, tapeGrain: true });
    expect('cover' in vibeSettings()).toBe(false);
    useVibeStore.getState().setVibe({ calmCap: true });
    expect('cover' in JSON.parse(localStorage.getItem(VIBE_KEY)!)).toBe(false);
  });

  it('is separate from the Lines settings: a Lines reset never touches the vibe', () => {
    useVibeStore.getState().setVibe({ dropGlitch: 'split' });
    useLinesStore.getState().reset();
    resetLinesStore();
    expect(vibeSettings().dropGlitch).toBe('split');
    expect(localStorage.getItem(LINES_KEY) ?? '').not.toContain('dropGlitch');
  });
});

describe('Drop Glitch and Mountain dance settings', () => {
  beforeEach(() => {
    localStorage.clear();
    resetVibeStore();
  });

  it('migrates the stored switch: true is Tear; false is Tear with Auto vibe on (it forced the glitch on) and Off with Auto vibe off', () => {
    expect(validateVibe({ dropGlitch: true }).dropGlitch).toBe('tear');
    expect(validateVibe({ auto: true, dropGlitch: true }).dropGlitch).toBe('tear');
    expect(validateVibe({ auto: false, dropGlitch: true }).dropGlitch).toBe('tear');
    expect(validateVibe({ auto: true, dropGlitch: false }).dropGlitch).toBe('tear');
    expect(validateVibe({ dropGlitch: false }).dropGlitch).toBe('tear');
    expect(validateVibe({ auto: false, dropGlitch: false }).dropGlitch).toBe('off');
    localStorage.setItem(VIBE_KEY, JSON.stringify({ auto: true, dropGlitch: false, tapeGrain: true }));
    resetVibeStore();
    expect(vibeSettings().dropGlitch).toBe('tear');
    localStorage.setItem(VIBE_KEY, JSON.stringify({ auto: false, dropGlitch: false }));
    resetVibeStore();
    expect(vibeSettings().dropGlitch).toBe('off');
    localStorage.setItem(VIBE_KEY, JSON.stringify({ auto: false, dropGlitch: true }));
    resetVibeStore();
    expect(vibeSettings().dropGlitch).toBe('tear');
    // The next save writes the look, not the old boolean.
    useVibeStore.getState().setVibe({ tapeGrain: true });
    expect(JSON.parse(localStorage.getItem(VIBE_KEY)!).dropGlitch).toBe('tear');
  });

  it('keeps every look, and an unknown value falls back to Tear', () => {
    for (const look of ['off', 'tear', 'split', 'roll', 'flash'] as const) expect(validateVibe({ dropGlitch: look }).dropGlitch).toBe(look);
    expect(validateVibe({ dropGlitch: 'sparkle' }).dropGlitch).toBe('tear');
    expect(validateVibe({}).dropGlitch).toBe('tear');
  });

  it('Mountain dance defaults to Medium, keeps its four levels and rejects the rest', () => {
    expect(DEFAULT_VIBE.mountain).toBe('medium');
    for (const level of ['off', 'low', 'medium', 'high'] as const) expect(validateVibe({ mountain: level }).mountain).toBe(level);
    expect(validateVibe({ mountain: 'wild' }).mountain).toBe('medium');
    useVibeStore.getState().setVibe({ mountain: 'high' });
    expect(vibeSettings().mountain).toBe('high');
    useVibeStore.getState().reset();
    expect(vibeSettings().mountain).toBe('medium');
  });

  describe('Mix', () => {
    it('keeps Mix and its checked looks across a reload, in tile order, once each', () => {
      useVibeStore.getState().setVibe({ dropGlitch: 'mix', mixLooks: ['flash', 'tear', 'tear'] });
      expect(JSON.parse(localStorage.getItem(VIBE_KEY)!)).toMatchObject({ dropGlitch: 'mix', mixLooks: ['tear', 'flash'] });
      resetVibeStore();
      expect(vibeSettings()).toMatchObject({ dropGlitch: 'mix', mixLooks: ['tear', 'flash'] });
    });

    it('unknown or empty stored values fall back: all four looks, and a single look to return to', () => {
      expect(validateVibe({ mixLooks: [] }).mixLooks).toEqual(['tear', 'split', 'roll', 'flash']);
      expect(validateVibe({ mixLooks: ['off', 'mix', 7] }).mixLooks).toEqual(['tear', 'split', 'roll', 'flash']);
      expect(validateVibe({ mixLooks: 'tear' }).mixLooks).toEqual(['tear', 'split', 'roll', 'flash']);
      expect(validateVibe({ mixLooks: ['roll', 'bogus'] }).mixLooks).toEqual(['roll']);
      expect(validateVibe({ dropGlitch: 'sparkle' }).dropGlitch).toBe('tear');
      expect(validateVibe({ dropGlitch: 'flash' }).singleLook).toBe('flash');
      expect(validateVibe({ dropGlitch: 'mix', singleLook: 'off' }).singleLook).toBe('tear');
      expect(validateVibe({ dropGlitch: 'mix', singleLook: 'roll' }).singleLook).toBe('roll');
    });

    it('old stored values keep working: the old switch and a plain look', () => {
      expect(validateVibe({ dropGlitch: true }).dropGlitch).toBe('tear');
      expect(validateVibe({ dropGlitch: 'roll' })).toMatchObject({ dropGlitch: 'roll', singleLook: 'roll' });
    });

    it('a single look is remembered, and Mix again goes back to it', () => {
      const v = { ...DEFAULT_VIBE };
      expect(pickGlitch(v, 'roll')).toEqual({ dropGlitch: 'roll', singleLook: 'roll' });
      expect(pickGlitch({ ...v, singleLook: 'roll' }, 'mix')).toEqual({ dropGlitch: 'mix' });
      expect(pickGlitch({ dropGlitch: 'mix', singleLook: 'roll' }, 'mix')).toEqual({ dropGlitch: 'roll' });
      expect(pickGlitch({ dropGlitch: 'roll', singleLook: 'roll' }, 'off')).toEqual({ dropGlitch: 'off' });
    });

    it('a look can be added or dropped, but the last checked look stays', () => {
      expect(toggleMixLook({ mixLooks: ['tear', 'split', 'roll', 'flash'] }, 'split')).toEqual({ mixLooks: ['tear', 'roll', 'flash'] });
      expect(toggleMixLook({ mixLooks: ['tear'] }, 'flash')).toEqual({ mixLooks: ['tear', 'flash'] });
      expect(toggleMixLook({ mixLooks: ['tear'] }, 'tear')).toEqual({});
      const store = useVibeStore.getState();
      store.setVibe({ dropGlitch: 'mix', mixLooks: ['roll'] });
      store.setVibe(toggleMixLook(useVibeStore.getState(), 'roll'));
      expect(useVibeStore.getState().mixLooks).toEqual(['roll']);
    });

    it('Mix remembers its looks while a single look is picked', () => {
      const store = useVibeStore.getState();
      store.setVibe({ dropGlitch: 'mix', mixLooks: ['tear', 'split'] });
      store.setVibe(pickGlitch(useVibeStore.getState(), 'flash'));
      expect(useVibeStore.getState()).toMatchObject({ dropGlitch: 'flash', mixLooks: ['tear', 'split'] });
      store.setVibe(pickGlitch(useVibeStore.getState(), 'mix'));
      expect(useVibeStore.getState()).toMatchObject({ dropGlitch: 'mix', mixLooks: ['tear', 'split'], singleLook: 'flash' });
    });
    it('a malformed singleLook with Mix chosen falls back to Tear; Off, Mix and junk are never kept', () => {
      for (const bad of ['off', 'mix', 7, null, 'blur']) {
        expect(validateVibe({ dropGlitch: 'mix', singleLook: bad })).toMatchObject({ dropGlitch: 'mix', singleLook: 'tear' });
      }
      expect(validateVibe({ dropGlitch: 'mix', singleLook: 'roll' }).singleLook).toBe('roll');
      expect(pickGlitch(validateVibe({ dropGlitch: 'mix', singleLook: 'off' }), 'mix')).toEqual({ dropGlitch: 'tear' });
    });

    it('Reset vibe gives the store its own Mix list, never the default one', () => {
      const store = useVibeStore.getState();
      store.setVibe({ mixLooks: ['roll'] });
      store.reset();
      const after = useVibeStore.getState().mixLooks;
      expect(after).toEqual(['tear', 'split', 'roll', 'flash']);
      expect(after).not.toBe(DEFAULT_VIBE.mixLooks);
      after.length = 0;
      expect(DEFAULT_VIBE.mixLooks).toEqual(['tear', 'split', 'roll', 'flash']);
    });
  });
});
