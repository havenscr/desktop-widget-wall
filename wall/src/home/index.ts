// What other folders use from Home: music lights (the Gaming Desk sync chip and the dev mocks). Import it as the folder
// ('../home'), so no import path looks like a home folder to the privacy scan (`scripts/leak-scan.py`).
export { PAUSED_FOR_HOUSE, hidesPill, holdsStream, type MusicLightsView } from './musicLightsModel';
export { resetMusicLights, useMusicLights, type FreshRead } from './musicLightsStore';
