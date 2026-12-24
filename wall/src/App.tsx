import { useEffect } from 'react';
import { startAudio } from './audio/capture';
import { Watt } from './buddy/Watt';
import { useFocusStore } from './focus/store';
import { acquireNowPlaying } from './music/store';
import { HorizonCanvas, WeatherOverlay } from './horizon/HorizonCanvas';
import { Rail } from './rail/Rail';
import { usePlaceStore } from './state/places';
import { Screens } from './screens/Screens';
import { Stage } from './stage/Stage';
import { HoverTipLayer } from './ui/HoverTip';
import { LibraryMenuLayer } from './unwind/watch/LibraryMenu';
import { ScreensOffLayer } from './ui/ScreensOffLayer';
import { ToolsDrawer } from './tools/ToolsDrawer';
import { useSignalStore } from './signals/store';
import { startAutoSwitch } from './meet/autoSwitch';
import { LeaveBanner } from './signals/LeaveBanner';
import { FloatingRecordingChip } from './signals/RecordingChip';
import { DrawerScrim } from './ribbon/DrawerScrim';
import { useOnAirLiveReport } from './onair/useOnAirLiveReport';
import { useAskMidnight } from './ask/AskChat';
import { applyFreshExtras } from './settings/extras';
import { startConnections } from './settings/connections';
import { useYtmHealthPoll, useYtmSearch } from './unwind/ytmusic/ytmSearchStore';
// Loaded for its side effect: Music sync started from any page also turns on the keyboard.
import './studio/keyboard/store';
import { useDiscover, useDiscoverHealthPoll } from './unwind/ytmusic/discoverStore';

export function App() {
  const active = usePlaceStore((s) => s.active);
  // The focus timer lives for the whole app, not for the Work screen.
  useEffect(() => {
    useFocusStore.getState().init();
  }, []);

  // Audio levels and the now playing poll also live for the whole app, so the horizon ripple,
  // the Work music bar and the Unwind view all read the same single source.
  useEffect(() => startAudio(), []);
  useEffect(() => acquireNowPlaying(), []);
  useEffect(() => useSignalStore.getState().init(), []);
  // Which connectors are set up: read at boot, when Tools closes and when the window regains focus. Nothing reads it to hide anything yet.
  useEffect(() => startConnections(), []);
  // Meet opens by itself when a Teams or Zoom call starts.
  useEffect(() => startAutoSwitch(), []);
  // Tell Rust (and the person card) whether On Air is live, so no address is shown while it is.
  useOnAirLiveReport();
  // The Ask thread lives in memory for the whole app and is cleared at midnight.
  useAskMidnight();
  // A new install starts with YouTube Music search and Discover off: set once at start, then the health is read again to show it.
  useEffect(() => {
    void applyFreshExtras().then((done) => {
      if (!done) return;
      void useYtmSearch.getState().readHealth();
      void useDiscover.getState().readHealth();
    });
  }, []);
  // YouTube Music search's and Discover's health, for the Unwind chip and Tools, Health: at boot, then every 30 minutes while visible.
  useYtmHealthPoll();
  useDiscoverHealthPoll();

  return (
    <Stage>
      <HorizonCanvas />
      <div className="veil" data-place={active} aria-hidden="true" />
      <WeatherOverlay />
      {/* The sun row (ribbon/Ribbon.tsx draws into it): under Watt, who walks that band. */}
      <div className="sun-layer" data-sun-layer="" aria-hidden="true" />
      <Watt />
      <div className="shell" data-place={active}>
        <Rail />
        <Screens />
      </div>
      <DrawerScrim />
      <LeaveBanner />
      <FloatingRecordingChip />
      <ScreensOffLayer />
      <ToolsDrawer />
      <HoverTipLayer />
      <LibraryMenuLayer />
    </Stage>
  );
}
