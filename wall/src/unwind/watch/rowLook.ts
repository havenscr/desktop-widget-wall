import {
  IconBolt,
  IconBroadcast,
  IconClockHour4,
  IconCloud,
  IconCoffee,
  IconDeviceGamepad2,
  IconDisc,
  IconFlame,
  IconFocus2,
  IconHeadphones,
  IconHeart,
  IconLeaf,
  IconMoon,
  IconMusic,
  IconPlanet,
  IconPlaylist,
  IconSparkles,
  IconStar,
  IconSun,
  IconSunset2,
  IconTag,
  IconWaveSine,
  IconZzz,
  type Icon,
} from '@tabler/icons-react';

/**
 * A saved playlist's own look: one icon on a gradient, chosen from the fixed lists here. Only the ids are stored (`SavedItem.look`), never
 * CSS or markup, and an id this build does not know drops the whole look on read. The icon list and the palette are shared on purpose:
 * the curated tags (`TAG_ICONS`, `TAG_COLORS` below) take theirs from these same lists, so a playlist's look and a tag can match.
 */
export const LOOK_ICONS = {
  headphones: { Icon: IconHeadphones, name: 'Headphones' },
  music: { Icon: IconMusic, name: 'Music note' },
  disc: { Icon: IconDisc, name: 'Disc' },
  moon: { Icon: IconMoon, name: 'Moon' },
  sun: { Icon: IconSun, name: 'Sun' },
  bolt: { Icon: IconBolt, name: 'Bolt' },
  star: { Icon: IconStar, name: 'Star' },
  heart: { Icon: IconHeart, name: 'Heart' },
  cloud: { Icon: IconCloud, name: 'Cloud' },
  flame: { Icon: IconFlame, name: 'Flame' },
  planet: { Icon: IconPlanet, name: 'Planet' },
  leaf: { Icon: IconLeaf, name: 'Leaf' },
  coffee: { Icon: IconCoffee, name: 'Coffee' },
  'wave-sine': { Icon: IconWaveSine, name: 'Wave' },
  sparkles: { Icon: IconSparkles, name: 'Sparkles' },
  playlist: { Icon: IconPlaylist, name: 'Playlist' },
} as const satisfies Record<string, { Icon: Icon; name: string }>;

export type LookIcon = keyof typeof LOOK_ICONS;
/** The icons in picker order. */
export const LOOK_ICON_IDS = Object.keys(LOOK_ICONS) as LookIcon[];

/**
 * The 8 backgrounds. `from` is the bright stop (a tag dot can use it on its own) and `to` the dark one; `css` is the 135 degree gradient a
 * look draws. Mapped here in code; a stored look holds only the id.
 */
export const LOOK_BGS = {
  synth: { name: 'Synth', from: '#ff2bd6', to: '#3a0ca3' },
  ocean: { name: 'Ocean', from: '#00e5ff', to: '#0b3d91' },
  ember: { name: 'Ember', from: '#ff8a00', to: '#e5006a' },
  mint: { name: 'Mint', from: '#21e6a3', to: '#0a5d5f' },
  violet: { name: 'Violet', from: '#9b5cff', to: '#2a1150' },
  amber: { name: 'Amber', from: '#ffc53d', to: '#a8431a' },
  frost: { name: 'Frost', from: '#c9f3ff', to: '#5b7cfa' },
  night: { name: 'Night', from: '#2b2d6e', to: '#0b0b1e' },
} as const satisfies Record<string, { name: string; from: string; to: string }>;

export type LookBg = keyof typeof LOOK_BGS;
/** The backgrounds in picker order. */
export const LOOK_BG_IDS = Object.keys(LOOK_BGS) as LookBg[];

export interface RowLook {
  icon: LookIcon;
  bg: LookBg;
}

/** The look a new pick starts from when the row has none: the first icon on the first background. */
export const FIRST_LOOK: RowLook = { icon: 'headphones', bg: 'synth' };

export function isLookIcon(v: unknown): v is LookIcon {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(LOOK_ICONS, v);
}

export function isLookBg(v: unknown): v is LookBg {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(LOOK_BGS, v);
}

/** A stored look, checked: an object with a known icon id and a known background id, else undefined (the whole look is dropped). */
export function cleanLook(v: unknown): RowLook | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const { icon, bg } = v as Record<string, unknown>;
  return isLookIcon(icon) && isLookBg(bg) ? { icon, bg } : undefined;
}

/** The kinds that can take a look: a saved YouTube playlist and a playlist made on the wall. */
export function takesLook(kind: string): boolean {
  return kind === 'playlist' || kind === 'own';
}

/** The CSS background of a background id. */
export function lookCss(bg: LookBg): string {
  const b = LOOK_BGS[bg];
  return `linear-gradient(135deg, ${b.from}, ${b.to})`;
}

/**
 * The icons a tag can take: the 16 of a look, the six made for tags, and the plain tag (what a tag without a known icon wears). In the
 * editor's order: the starter set's eight first. The look picker keeps its own 16 (`LOOK_ICON_IDS`).
 */
export const TAG_ICONS = {
  ...LOOK_ICONS,
  sunset: { Icon: IconSunset2, name: 'Sunset' },
  focus: { Icon: IconFocus2, name: 'Focus' },
  gamepad: { Icon: IconDeviceGamepad2, name: 'Gamepad' },
  clock: { Icon: IconClockHour4, name: 'Clock' },
  broadcast: { Icon: IconBroadcast, name: 'Broadcast' },
  zzz: { Icon: IconZzz, name: 'Zzz' },
  tag: { Icon: IconTag, name: 'Tag' },
} as const satisfies Record<string, { Icon: Icon; name: string }>;

export type TagIcon = keyof typeof TAG_ICONS;
const TAG_FIRST: readonly TagIcon[] = ['sunset', 'coffee', 'focus', 'moon', 'gamepad', 'clock', 'broadcast', 'wave-sine', 'zzz'];
export const TAG_ICON_IDS: readonly TagIcon[] = [...TAG_FIRST, ...(Object.keys(TAG_ICONS) as TagIcon[]).filter((id) => !TAG_FIRST.includes(id))];

/**
 * The 8 tag colours, in the editor's order: the bright stop of each look gradient, with the dark navy swapped for a red that reads as a
 * small dot. `grey` is not offered: it marks a tag that has no colour of its own yet.
 */
export const TAG_COLORS = {
  synth: { name: LOOK_BGS.synth.name, css: LOOK_BGS.synth.from },
  ember: { name: LOOK_BGS.ember.name, css: LOOK_BGS.ember.from },
  ocean: { name: LOOK_BGS.ocean.name, css: LOOK_BGS.ocean.from },
  frost: { name: LOOK_BGS.frost.name, css: LOOK_BGS.frost.from },
  mint: { name: LOOK_BGS.mint.name, css: LOOK_BGS.mint.from },
  amber: { name: LOOK_BGS.amber.name, css: LOOK_BGS.amber.from },
  red: { name: 'Red', css: '#ff4d6d' },
  violet: { name: LOOK_BGS.violet.name, css: LOOK_BGS.violet.from },
  grey: { name: 'Grey', css: '#b9b0d8' },
} as const satisfies Record<string, { name: string; css: string }>;

export type TagColor = keyof typeof TAG_COLORS;
export const TAG_COLOR_IDS = (Object.keys(TAG_COLORS) as TagColor[]).filter((c) => c !== 'grey');

/** A stored icon id, or the plain tag when this build does not know it. */
export function tagIcon(v: unknown): TagIcon {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(TAG_ICONS, v) ? (v as TagIcon) : 'tag';
}

/** A stored colour id, or grey when this build does not know it. */
export function tagColor(v: unknown): TagColor {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(TAG_COLORS, v) ? (v as TagColor) : 'grey';
}
