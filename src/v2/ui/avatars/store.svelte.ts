/**
 * Everyone's avatar by account key, for the Avatar component. The app refreshes it after loading
 * groups and after each change, so every place that shows a person picks up their avatar
 * without passing it around. Your own avatar is set from your account.
 */
import type { Avatar } from '../../../domain/value-objects/Avatar';
import type { Group } from '../../../domain/entities/Group';

const byPubkey = $state<Record<string, Avatar | null>>({});
const mine = $state<{ pubkey: string | null; avatar: Avatar | null }>({ pubkey: null, avatar: null });

export function avatarOf(pubkey: string): Avatar | null {
  return byPubkey[pubkey] ?? null;
}

/** Your own avatar wins over what groups last heard, so a change shows at once. */
export function setMyAvatar(pubkey: string, avatar: Avatar | null): void {
  byPubkey[pubkey] = avatar;
  mine.pubkey = pubkey;
  mine.avatar = avatar;
}

/** Takes every member's avatar from these groups. Where groups disagree, the most recent group wins. */
export function rememberAvatars(groups: Group[]): void {
  const sorted = [...groups].sort((a, b) => a.updatedAt - b.updatedAt);
  for (const g of sorted) {
    for (const m of g.members) {
      if (m.pubkey.value === mine.pubkey) continue;
      byPubkey[m.pubkey.value] = m.avatar ?? null;
    }
  }
  if (mine.pubkey) byPubkey[mine.pubkey] = mine.avatar;
}
