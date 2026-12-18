import { create } from 'zustand';
import { loadSettings, saveSettings, cleanPlaceName, DEFAULT_SETTINGS } from './settings';

/** The two words over the Home tab's moods, kept in step with the saved settings. */
export interface PlaceNamesState {
  home: string;
  office: string;
}

export const usePlaceNames = create<PlaceNamesState>(() => loadSettings().placeNames);

/** Saves the two names (an empty or invalid one takes its default) and updates the Home heading at once. */
export function choosePlaceNames(p: { home: string; office: string }): PlaceNamesState {
  const next = { home: cleanPlaceName(p.home) ?? DEFAULT_SETTINGS.placeNames.home, office: cleanPlaceName(p.office) ?? DEFAULT_SETTINGS.placeNames.office };
  saveSettings({ placeNames: next });
  usePlaceNames.setState(next);
  return next;
}
