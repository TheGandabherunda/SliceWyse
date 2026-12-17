/**
 * A person's avatar: a preset they picked, never an uploaded picture. Only this small choice
 * travels to other members, inside the encrypted group (never on a public profile).
 *
 * - animal / face: drawn by the app; `id` names one of its drawings (unknown ids show initials,
 *   so newer drawings degrade gracefully on older apps).
 * - food / emoji: `id` is the emoji itself; emoji also have a background colour from a fixed set.
 */
import { z } from 'zod';

export const AVATAR_SETS = ['animal', 'face', 'food', 'emoji'] as const;
export type AvatarSet = (typeof AVATAR_SETS)[number];

/** Background colours an emoji avatar can sit on. Names only: the app maps them to colours. */
export const AVATAR_BGS = ['sky', 'mint', 'peach', 'rose', 'lilac', 'butter', 'sand', 'slate'] as const;
export type AvatarBg = (typeof AVATAR_BGS)[number];

const DRAWING_ID = /^[a-z0-9-]{1,24}$/;
const EMOJI = /\p{Extended_Pictographic}/u;

export const AvatarSchema = z
  .object({
    set: z.enum(AVATAR_SETS),
    id: z.string().min(1).max(24),
    bg: z.enum(AVATAR_BGS).optional(),
  })
  .superRefine((a, ctx) => {
    const drawn = a.set === 'animal' || a.set === 'face';
    if (drawn ? !DRAWING_ID.test(a.id) : !(a.id.length <= 16 && EMOJI.test(a.id))) {
      ctx.addIssue({ code: 'custom', path: ['id'], message: drawn ? 'Unknown drawing' : 'Not an emoji' });
    }
  });

export type Avatar = z.infer<typeof AvatarSchema>;

export function sameAvatar(a: Avatar | null | undefined, b: Avatar | null | undefined): boolean {
  if (!a || !b) return !a && !b;
  return a.set === b.set && a.id === b.id && (a.bg ?? null) === (b.bg ?? null);
}
