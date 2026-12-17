import type { Pubkey } from '../value-objects/Pubkey';
import type { Avatar } from '../value-objects/Avatar';

export interface MemberProps {
  pubkey: Pubkey;
  displayName: string;
  joinedAt: number;
  /** The preset they picked; null or missing means initials. */
  avatar?: Avatar | null;
}

export class Member {
  readonly pubkey: Pubkey;
  readonly displayName: string;
  readonly joinedAt: number;
  readonly avatar: Avatar | null;

  constructor(props: MemberProps) {
    if (!props.displayName || props.displayName.trim().length === 0) {
      throw new Error('Member display name cannot be empty');
    }
    this.pubkey = props.pubkey;
    this.displayName = props.displayName.trim();
    this.joinedAt = props.joinedAt;
    this.avatar = props.avatar ?? null;
  }
}
