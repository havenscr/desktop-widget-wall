import { SAFE_VOLUME, type SonosSpeaker, type SonosSummary } from './soundModel';

/**
 * The speaker that plays the PC: the first, in the summary's order, that is online, playing and on
 * line-in. Null when none is. Two such speakers always give the same one while the order holds.
 */
export function pcSpeaker(s: SonosSummary | null): SonosSpeaker | null {
  return s?.speakers.find((sp) => sp.online && sp.state === 'playing' && sp.input === 'lineIn' && typeof sp.volume === 'number') ?? null;
}

/** What a level above the safe one asks, on Home and on Unwind alike. */
export function loudAsk(name: string, level: number): string {
  return `Set ${name} to ${level}? That is louder than ${SAFE_VOLUME}.`;
}

/** The speaker Unwind's Office button drives: the first, in the summary's order, whose name starts with "Office". Null when none is known. */
export function officeSpeaker(s: SonosSummary | null): SonosSpeaker | null {
  return s?.speakers.find((sp) => /^office/i.test(sp.name.trim())) ?? null;
}
