/**
 * What the avatar picker offers, and how a chosen avatar is shown. The four sets match
 * AVATAR_SETS in src/domain/value-objects/Avatar.ts.
 */
import type { Avatar, AvatarBg, AvatarSet } from '../../../domain/value-objects/Avatar';
import { ANIMALS, FACES, drawingSvg } from './art';

export const SET_LABELS: Record<AvatarSet, string> = { animal: 'Animals', face: 'Faces', food: 'Food', emoji: 'Emoji' };
export const SET_ORDER: AvatarSet[] = ['animal', 'face', 'food', 'emoji'];

/** Food avatars: emoji on a soft colour that suits them. */
export const FOOD: Array<{ id: string; label: string; bg: AvatarBg }> = [
  { id: '🥟', label: 'Momo', bg: 'butter' },
  { id: '☕', label: 'Chai', bg: 'peach' },
  { id: '🥭', label: 'Mango', bg: 'mint' },
  { id: '🍕', label: 'Pizza', bg: 'butter' },
  { id: '🍩', label: 'Doughnut', bg: 'lilac' },
  { id: '🍉', label: 'Watermelon', bg: 'mint' },
  { id: '🍦', label: 'Ice cream', bg: 'sky' },
  { id: '🌮', label: 'Taco', bg: 'butter' },
  { id: '🧁', label: 'Cupcake', bg: 'rose' },
  { id: '🥑', label: 'Avocado', bg: 'mint' },
  { id: '🍔', label: 'Burger', bg: 'sand' },
  { id: '🍜', label: 'Noodles', bg: 'peach' },
];

/** Emoji avatars: any of these, on a colour the person picks. */
export const EMOJI = ['😎', '🥳', '🦄', '🌈', '🔥', '⭐', '🎧', '🏏', '🎸', '🌻', '🚀', '🐙', '🌵', '⚽', '🎨', '🪴'];

/** The colours an emoji avatar can sit on (light and dark versions). */
export const BG_COLORS: Record<AvatarBg, { light: string; dark: string; label: string }> = {
  sky: { light: '#c5d3e3', dark: '#24303f', label: 'Sky' },
  mint: { light: '#c9dcd3', dark: '#1f322a', label: 'Mint' },
  peach: { light: '#f1d2bd', dark: '#3d2a1f', label: 'Peach' },
  rose: { light: '#e4cbcb', dark: '#3a2425', label: 'Rose' },
  lilac: { light: '#d8cfe6', dark: '#2e2840', label: 'Lilac' },
  butter: { light: '#efe0b8', dark: '#3a3420', label: 'Butter' },
  sand: { light: '#e3dccd', dark: '#33302c', label: 'Sand' },
  slate: { light: '#cfd6dc', dark: '#2a3035', label: 'Slate' },
};
export const BG_ORDER = Object.keys(BG_COLORS) as AvatarBg[];

export interface Shown {
  /** A drawing as an image address (a data URL of our own SVG), or an emoji to show on `bg`. */
  src?: string;
  emoji?: string;
  bg?: AvatarBg;
  label: string;
}

/** Drawings are shown as images, never inserted as markup, so nothing can run from them. */
function imageOf(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/**
 * How to show an avatar. Returns null for one this app doesn't know (say, a drawing added in a
 * newer version), so the caller falls back to initials.
 */
export function showAvatar(a: Avatar | null | undefined): Shown | null {
  if (!a) return null;
  if (a.set === 'animal') {
    const d = ANIMALS[a.id];
    return d ? { src: imageOf(drawingSvg(d)), label: d.label } : null;
  }
  if (a.set === 'face') {
    const d = FACES[a.id];
    return d ? { src: imageOf(drawingSvg(d)), label: d.label } : null;
  }
  if (a.set === 'food') {
    const f = FOOD.find((x) => x.id === a.id);
    return { emoji: a.id, bg: a.bg ?? f?.bg ?? 'sand', label: f?.label ?? 'Food' };
  }
  return { emoji: a.id, bg: a.bg ?? 'sky', label: 'Emoji' };
}

/** Every option in a set, as avatars ready to pick. Emoji use the given background colour. */
export function optionsFor(set: AvatarSet, emojiBg: AvatarBg = 'sky'): Avatar[] {
  if (set === 'animal') return Object.keys(ANIMALS).map((id) => ({ set, id }));
  if (set === 'face') return Object.keys(FACES).map((id) => ({ set, id }));
  if (set === 'food') return FOOD.map((f) => ({ set, id: f.id, bg: f.bg }));
  return EMOJI.map((id) => ({ set, id, bg: emojiBg }));
}
