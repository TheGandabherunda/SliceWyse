/** A simulated phone running MarmotSync against a shared in-memory relay. */
import 'fake-indexeddb/auto';
import { InMemoryKeyValueStore } from '@internet-privacy/marmot-ts/extra';
import { generateSecretKey, getPublicKey } from 'nostr-tools';
import { bytesToHex, hexToBytes, randomBytes } from '@noble/hashes/utils.js';
import { MarmotSync, type MarmotStores } from '../../src/v2/sync/MarmotSync';
import { localSigner } from '../../src/v2/sync/signers';
import { MarmotDatabase, marmotStores } from '../../src/v2/sync/IdbKeyValueStore';
import { MemoryGroupStore } from './memoryGroupStore';
import { FakeRelay, TEST_RELAY, fakeNetwork } from './marmotHarness';

export interface Device {
  name: string;
  sync: MarmotSync;
  records: MemoryGroupStore;
  /** The account key, so a test can restore the same account on another "phone". */
  secretKeyHex: string;
  /** Same identity and storage, fresh app session (as after closing and reopening). */
  reopen(): Device;
}

export function makeDevice(
  relay: FakeRelay,
  name: string,
  opts: { persistent?: boolean; secretKeyHex?: string } = {},
): Device {
  const secretKeyHex = opts.secretKeyHex ?? bytesToHex(generateSecretKey());
  const pubkey = getPublicKey(hexToBytes(secretKeyHex));
  const clientId = bytesToHex(randomBytes(32));
  const records = new MemoryGroupStore();
  const state = new InMemoryKeyValueStore<unknown>();
  const db = opts.persistent ? new MarmotDatabase(`dev-${name}-${Math.random()}`) : null;
  const memoryStores: MarmotStores = {
    groupStateStore: new InMemoryKeyValueStore(),
    keyPackageStore: new InMemoryKeyValueStore(),
    inviteStore: new InMemoryKeyValueStore(),
    ingestStateStore: new InMemoryKeyValueStore(),
  };

  const build = (): Device => {
    const sync = new MarmotSync({
      signer: localSigner(secretKeyHex),
      pubkey,
      displayName: name,
      network: fakeNetwork(relay),
      relays: [TEST_RELAY],
      clientId,
      stores: db ? (marmotStores(db) as unknown as MarmotStores) : memoryStores,
      groupStore: records,
      state,
    });
    return { name, sync, records, secretKeyHex, reopen: build };
  };
  return build();
}
