import {
  IconBolt,
  IconCloud,
  IconCoffee,
  IconDisc,
  IconFlame,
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
  IconWaveSine,
  type Icon,
} from '@tabler/icons-react';

/**
 * A saved playlist's own look: one icon on a gradient, chosen from the fixed lists here. Only the ids are stored (`SavedItem.look`), never
 * CSS or markup, and an id this build does not know drops the whole look on read. The icon list and the palette are shared on purpose: a
 * later curated tag set takes its icons and colours from these same lists, so a playlist's look and a tag can match.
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
