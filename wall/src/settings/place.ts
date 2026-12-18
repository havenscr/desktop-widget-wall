import { create } from 'zustand';
import { forgetSunTimes } from '../ribbon/sun';
import { setSunPlace } from '../horizon/renderer';
import { placeChanged } from '../weather/useWeather';
import { loadSettings, placeIsStarting, saveSettings } from './settings';

/** The place the wall follows (weather, sunrise and sunset, the sky), kept in step with the saved settings. */
export interface PlaceState {
  latitude: number;
  longitude: number;
  /** Its name; empty for a place saved before names existed. */
  label: string;
  /** True while no place has been saved (the starting place, Seattle on a fresh install). */
  starting: boolean;
}

function read(): PlaceState {
  const s = loadSettings();
  return { latitude: s.latitude, longitude: s.longitude, label: s.placeLabel, starting: placeIsStarting() };
}

export const usePlace = create<PlaceState>(() => read());

function apply(p: PlaceState): void {
  setSunPlace(p.latitude, p.longitude);
  forgetSunTimes();
}
apply(usePlace.getState());

/**
 * Saves a picked place, points the sky at it and reads the weather for it at once (no restart).
 * Cards that already worked out a sunrise (Watt, the sun line, the day curve) show the new place on
 * their next tick, not instantly.
 */
export function choosePlace(p: { latitude: number; longitude: number; label: string }): void {
  saveSettings({ latitude: p.latitude, longitude: p.longitude, placeLabel: p.label });
  // Built from the picked values, not re-read from storage: a blocked or full store keeps the pick for this run.
  const next: PlaceState = { latitude: p.latitude, longitude: p.longitude, label: p.label, starting: false };
  usePlace.setState(next);
  apply(next);
  placeChanged(next);
}
