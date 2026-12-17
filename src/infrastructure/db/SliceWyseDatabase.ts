import Dexie, { type EntityTable } from 'dexie';
import type { SplitType } from '../../domain/entities/Expense';
import type { Avatar } from '../../domain/value-objects/Avatar';

export interface IdentityRecord {
  pubkey: string; // 64-char hex
  secretKey?: string; // Hex secret key if locally generated/imported
  displayName: string;
  /** The avatar this person picked (null or missing: initials). Shared only inside groups. */
  avatar?: Avatar | null;
  isExtension: boolean; // true if NIP-07 extension
  /**
   * Remote signer (NIP-46: Amber, nsec.app, nsecBunker). The account key stays in that app;
   * this device keeps only the connection details and its own throwaway client key.
   */
  remoteSigner?: { bunkerPubkey: string; relays: string[]; clientSecretKey: string };
  isCurrent: number; // 1 for true, 0 for false (IndexedDB key constraint)
  createdAt: number;
}

export interface GroupRecord {
  id: string;
  name: string;
  currency: string;
  createdAt: number;
  updatedAt: number;
}

export interface MemberRecord {
  id?: number; // Auto-incremented primary key for compound search index
  groupId: string;
  pubkey: string;
  displayName: string;
  joinedAt: number;
  /** Not indexed, so adding it needed no database version change. */
  avatar?: Avatar | null;
}

export interface ExpenseRecord {
  id: string;
  groupId: string;
  title: string;
  amountCents: number;
  currency: string;
  paidByJson: string; // JSON array of {pubkey, amountCents}
  splitsJson: string; // JSON array of {pubkey, amountCents}
  splitType: SplitType;
  date: number;
  revision: number;
  parentEventIdsJson: string; // JSON array of parent event IDs (DAG)
  isDeleted: boolean;
  hasConflict?: boolean;
  createdBy: string;
  syncStatus: 'QUEUED' | 'PUBLISHING' | 'ACCEPTED_BY_ONE_RELAY' | 'REPLICATED' | 'RETRY_REQUIRED';
}

export interface SettlementRecord {
  id: string;
  groupId: string;
  payer: string;
  payee: string;
  amountCents: number;
  currency: string;
  date: number;
  parentEventIdsJson: string;
  /** Absent on records written before deletes were stored; treat as false. */
  isDeleted?: boolean;
  createdBy: string;
  syncStatus: 'QUEUED' | 'PUBLISHING' | 'ACCEPTED_BY_ONE_RELAY' | 'REPLICATED' | 'RETRY_REQUIRED';
}

export interface EventRecord {
  id: string;
  kind: number;
  pubkey: string;
  createdAt: number;
  groupId: string;
  parentEventIdsJson: string;
  rawEvent: string;
  depth?: number;
  keyVersion?: number;
}

/** How a group member wants to be paid back (shared by them, inside the encrypted group). */
export interface PaymentDetailsRecord {
  groupId: string;
  pubkey: string;
  upiId: string;
  paymentLink: string;
  updatedAt: number;
}

export class SliceWyseDatabase extends Dexie {
  identities!: EntityTable<IdentityRecord, 'pubkey'>;
  groups!: EntityTable<GroupRecord, 'id'>;
  members!: EntityTable<MemberRecord, 'id'>;
  expenses!: EntityTable<ExpenseRecord, 'id'>;
  settlements!: EntityTable<SettlementRecord, 'id'>;
  events!: EntityTable<EventRecord, 'id'>;
  payment_details!: Dexie.Table<PaymentDetailsRecord, [string, string]>;

  constructor() {
    super('SliceWyseDB');
    this.version(2).stores({
      identities: 'pubkey, isCurrent',
      groups: 'id, updatedAt',
      members: '++id, groupId, pubkey, [groupId+pubkey]',
      expenses: 'id, groupId, date, isDeleted, syncStatus',
      settlements: 'id, groupId, date, syncStatus',
      group_keys: '++id, groupId, keyVersion, [groupId+keyVersion]',
      events: 'id, kind, pubkey, groupId',
      sync_queue: '++id, eventId, groupId, status, attempts',
    });
    this.version(3).stores({
      events: 'id, kind, pubkey, groupId, depth, keyVersion',
    });
    this.version(4).stores({
      payment_details: '[groupId+pubkey], groupId',
    });
    // The first version's shared group keys and send queue are no longer used: groups sync
    // through Marmot (MLS), which keeps its own keys. Dropping them also deletes the old keys.
    this.version(5).stores({
      group_keys: null,
      sync_queue: null,
    });
  }
}

export const db = new SliceWyseDatabase();
