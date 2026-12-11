import Dexie, { type Table } from 'dexie';
import type { GenericKeyValueStore, StoredInviteEntry, StoredKeyPackage } from '@internet-privacy/marmot-ts';

interface Row {
  ns: string;
  key: string;
  value: unknown;
}

/** One IndexedDB database per device identity; every Marmot store is a namespace inside it. */
export class MarmotDatabase extends Dexie {
  kv!: Table<Row, [string, string]>;

  constructor(name: string) {
    super(name);
    this.version(1).stores({ kv: '[ns+key], ns' });
  }
}

/**
 * Persistent {@link GenericKeyValueStore} for marmot-ts, backed by IndexedDB.
 * Uint8Array values are stored natively (structured clone), so MLS state round-trips byte-for-byte.
 */
export class IdbKeyValueStore<T> implements GenericKeyValueStore<T> {
  constructor(
    private readonly db: MarmotDatabase,
    private readonly ns: string,
  ) {}

  async getItem(key: string): Promise<T | null> {
    const row = await this.db.kv.get([this.ns, key]);
    return row ? (row.value as T) : null;
  }

  async setItem(key: string, value: T): Promise<T> {
    await this.db.kv.put({ ns: this.ns, key, value });
    return value;
  }

  async removeItem(key: string): Promise<void> {
    await this.db.kv.delete([this.ns, key]);
  }

  async clear(): Promise<void> {
    await this.db.kv.where('ns').equals(this.ns).delete();
  }

  async keys(): Promise<string[]> {
    const rows = await this.db.kv.where('ns').equals(this.ns).toArray();
    return rows.map((r) => r.key);
  }
}

/** All the persistent stores a MarmotClient needs, from a single database. */
export function marmotStores(db: MarmotDatabase) {
  return {
    groupStateStore: new IdbKeyValueStore<Uint8Array>(db, 'groupState'),
    keyPackageStore: new IdbKeyValueStore<StoredKeyPackage>(db, 'keyPackages'),
    inviteStore: new IdbKeyValueStore<StoredInviteEntry>(db, 'invites'),
    lifecycleStore: new IdbKeyValueStore<Uint8Array>(db, 'lifecycle'),
    ingestStateStore: new IdbKeyValueStore<Uint8Array>(db, 'ingestState'),
    rewindStore: new IdbKeyValueStore<Uint8Array>(db, 'rewind'),
    removedMarkerStore: new IdbKeyValueStore<boolean>(db, 'removedMarker'),
  };
}
