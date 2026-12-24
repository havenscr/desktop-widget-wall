import { isTauri, mocks } from '../tauri';
import { registerAskMocks } from './ask';
import { registerAudioMocks } from './audio';
import { registerCapturesMocks } from './captures';
import { registerConnectionsMocks } from './connections';
import { registerRecentMocks } from './recent';
import { registerDictationMocks } from './dictations';
import { registerDaysMocks } from './days';
import { registerDeckMocks } from './deck';
import { registerGalleryMocks } from './gallery';
import { registerHomeMocks } from './home';
import { registerKeyboardMocks } from './keyboard';
import { registerLightSyncMocks } from './lightsync';
import { registerLinesMocks } from './lines';
import { registerMeetMocks } from './meet';
import { registerMusicLightsMocks } from './musicLights';
import { registerMeetBriefMocks } from './meetBrief';
import { registerMediaMocks } from './media';
import { registerOmniMocks } from './omni';
import { registerOnAirMocks } from './onair';
import { registerPowerMocks } from './power';
import { registerSonosMocks } from './sonos';
import { registerSignalMocks } from './signals';
import { registerSpotifyMocks } from './spotify';
import { registerStagePopMocks } from './stagepop';
import { registerStudioMocks } from './studio';
import { registerStudioKeysMocks } from './studioKeys';
import { registerTaskMocks } from './tasks';
import { registerExtrasKnob, registerToolsMocks } from './tools';
import { registerWatchMocks } from './watch';
import { registerWeatherMocks } from './weather';
import { registerYoutubeMocks } from './youtube';
import { registerYtLiveMocks } from './ytlive';
import { registerYtPostMocks } from './ytpost';

/**
 * Realistic answers for the commands the Work and Home tabs call, so `npm run dev` in a
 * plain browser shows content. Registered only in the dev server, never in a
 * production build, never inside Tauri. One file per feed in this folder.
 */
export function registerDevMocks(): void {
  if (isTauri()) return;
  registerConnectionsMocks();
  registerExtrasKnob();
  registerMediaMocks();
  registerAskMocks();
  registerWeatherMocks();
  registerTaskMocks();
  registerHomeMocks();
  registerSonosMocks();
  registerMusicLightsMocks();
  registerMeetMocks();
  registerMeetBriefMocks();
  registerOmniMocks();
  registerPowerMocks();
  registerDeckMocks();
  registerAudioMocks();
  registerGalleryMocks();
  registerSignalMocks();
  registerSpotifyMocks();
  registerYoutubeMocks();
  registerWatchMocks();
  registerLinesMocks();
  registerDaysMocks();
  registerOnAirMocks();
  registerYtLiveMocks();
  registerYtPostMocks();
  registerStudioMocks();
  registerStudioKeysMocks();
  registerLightSyncMocks();
  registerKeyboardMocks();
  registerStagePopMocks();
  mocks.set('wall2_build_info', () => ({ commit: 'dev', builtAt: '2026-11-13T09:05Z' }));
  registerLightSyncMocks();
  registerToolsMocks();
  registerCapturesMocks();
  registerRecentMocks();
  registerDictationMocks();
}
