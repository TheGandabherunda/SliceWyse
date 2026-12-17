import Dexie from 'dexie';
import { db, type GroupRecord, type MemberRecord } from '../db/SliceWyseDatabase';
import { Group } from '../../domain/entities/Group';
import { Member } from '../../domain/entities/Member';
import { Pubkey } from '../../domain/value-objects/Pubkey';
import { identityService } from '../identity/IdentityService';

export class DexieGroupRepository {
  async saveGroup(group: Group): Promise<void> {
    const groupRecord: GroupRecord = {
      id: group.id,
      name: group.name,
      currency: group.currency,
      createdAt: group.createdAt,
      updatedAt: group.updatedAt,
    };

    const performSave = async () => {
      await db.groups.put(groupRecord);

      // Delete member records for members no longer present in group
      const activePubkeys = new Set(group.members.map((m) => m.pubkey.value));
      const currentMemberRecords = await db.members.where({ groupId: group.id }).toArray();

      for (const rec of currentMemberRecords) {
        if (!activePubkeys.has(rec.pubkey)) {
          await db.members.where('[groupId+pubkey]').equals([group.id, rec.pubkey]).delete();
        }
      }

      // Save members
      for (const member of group.members) {
        const existing = await db.members
          .where('[groupId+pubkey]')
          .equals([group.id, member.pubkey.value])
          .first();

        if (!existing) {
          const memberRecord: MemberRecord = {
            groupId: group.id,
            pubkey: member.pubkey.value,
            displayName: member.displayName,
            joinedAt: member.joinedAt,
            avatar: member.avatar,
          };
          await db.members.add(memberRecord);
        }
      }
    };

    if (Dexie.currentTransaction) {
      await performSave();
    } else {
      await db.transaction('rw', db.groups, db.members, performSave);
    }
  }

  async getGroupById(groupId: string): Promise<Group | null> {
    const groupRecord = await db.groups.get(groupId);
    if (!groupRecord) return null;

    const currentIdentity = await identityService.getCurrentIdentity();
    const memberRecords = await db.members.where({ groupId }).toArray();

    const members = memberRecords.map((m) => {
      let displayName = m.displayName;
      let avatar = m.avatar ?? null;
      const isMe = !!currentIdentity && m.pubkey.toLowerCase() === currentIdentity.pubkey.toLowerCase();
      if (
        isMe &&
        currentIdentity.displayName &&
        currentIdentity.displayName !== 'Nostr User' &&
        currentIdentity.displayName !== 'Nostr Extension User'
      ) {
        displayName = currentIdentity.displayName;
      }
      // Your own avatar is whatever you picked last on this phone, even before groups have it.
      if (isMe && currentIdentity.avatar !== undefined) avatar = currentIdentity.avatar ?? null;

      return new Member({
        pubkey: new Pubkey(m.pubkey),
        displayName,
        joinedAt: m.joinedAt,
        avatar,
      });
    });

    return new Group({
      id: groupRecord.id,
      name: groupRecord.name,
      currency: groupRecord.currency,
      members,
      createdAt: groupRecord.createdAt,
      updatedAt: groupRecord.updatedAt,
    });
  }

  async getAllGroups(): Promise<Group[]> {
    const groupRecords = await db.groups.orderBy('updatedAt').reverse().toArray();
    const groups: Group[] = [];

    for (const record of groupRecords) {
      const group = await this.getGroupById(record.id);
      if (group) groups.push(group);
    }
    return groups;
  }
}
