import { applyFreshExtras, markExtraChosen, useSoundOnly } from '../settings/extras';
import { PAGE_SWITCH_TIP, usePublicPage } from '../unwind/spotify/model';
import { useDiscover } from '../unwind/ytmusic/discoverStore';
import { useYtmSearch } from '../unwind/ytmusic/ytmSearchStore';
import { useRailStatus } from './store';

export const EXTRAS_NOTE = 'Each uses a service in a way its terms do not allow. They start off. Each can stop working at any time, and none of them uses your sign-ins.';
export const SOUND_ONLY_HINT = "Keeps a YouTube video playing as sound when you leave Watch, which YouTube's terms do not allow. Off: leaving Watch pauses it, and Listen does not offer YouTube.";
export const SEARCH_HINT = "Anonymous YouTube Music search on Watch and Listen, against YouTube's terms. Off: the wall never calls it.";
export const DISCOVER_HINT = "Reads YouTube Music's public new releases for Discover on Listen, against YouTube's terms. Off: the wall never reads it.";

/** One extra: its name, an On and Off chip pair and a one-line hint. `known` false (a native state not read yet) keeps the chips still. */
function ExtraRow({ name, hint, on, known = true, setOn }: { name: string; hint: string; on: boolean; known?: boolean; setOn: (on: boolean) => void | Promise<void> }) {
  return (
    <div className="tools-block tools-extra" role="group" aria-label={name}>
      <div className="tools-head">
        <span className="tools-k sm">{name}</span>
        <span className="tools-chips">
          <button type="button" className={on ? 'tools-chip on' : 'tools-chip'} aria-pressed={on} disabled={!known} onClick={() => void setOn(true)}>
            On
          </button>
          <button type="button" className={!on ? 'tools-chip on' : 'tools-chip'} aria-pressed={!on} disabled={!known} onClick={() => void setOn(false)}>
            Off
          </button>
        </span>
      </div>
      <div className="tools-hint">{hint}</div>
    </div>
  );
}

/** The Unofficial extras group: the four things that use a service in a way its terms do not allow, each with its own switch. */
export function ExtrasPanel() {
  const page = usePublicPage((s) => s.on);
  const sound = useSoundOnly((s) => s.on);
  const search = useYtmSearch((s) => s.health);
  const searchSet = useYtmSearch((s) => s.setOn);
  const discover = useDiscover((s) => s.health);
  const discoverSet = useDiscover((s) => s.setOn);
  // The user's choice always wins: a new install's off-apply runs first, then the choice, and the apply never touches this switch again.
  const searchChoose = async (on: boolean) => {
    await applyFreshExtras();
    await searchSet(on);
    if (useYtmSearch.getState().health?.on === on) markExtraChosen('search');
  };
  const discoverChoose = async (on: boolean) => {
    await applyFreshExtras();
    await discoverSet(on);
    if (useDiscover.getState().health?.on === on) markExtraChosen('discover');
  };
  const count = [page, sound, search?.on === true, discover?.on === true].filter(Boolean).length;
  useRailStatus('extras', `${count} of 4 on`, 'none');
  return (
    <div className="tools-block" data-section="extras">
      <div className="tools-hint">{EXTRAS_NOTE}</div>
      <ExtraRow name="Spotify public page reads" hint={PAGE_SWITCH_TIP} on={page} setOn={(on) => usePublicPage.getState().setOn(on)} />
      <ExtraRow name="YouTube as sound only" hint={SOUND_ONLY_HINT} on={sound} setOn={(on) => useSoundOnly.getState().setOn(on)} />
      <ExtraRow name="YouTube Music search" hint={SEARCH_HINT} on={search?.on ?? true} known={search !== null} setOn={searchChoose} />
      <ExtraRow name="YouTube Music Discover" hint={DISCOVER_HINT} on={discover?.on ?? true} known={discover !== null} setOn={discoverChoose} />
    </div>
  );
}
