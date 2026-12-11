import { describe, it, expect } from 'vitest';
import type { Event as NostrEvent } from 'nostr-tools';
import { inboxRelaysFrom } from '../../src/v2/sync/PoolNetwork';

const ev = (kind: number, created_at: number, tags: string[][]): NostrEvent =>
  ({ id: `${kind}-${created_at}`, kind, created_at, tags, content: '', pubkey: 'p', sig: 's' }) as NostrEvent;

describe('inboxRelaysFrom', () => {
  it('prefers the Marmot inbox list (10050) over the general list', () => {
    const relays = inboxRelaysFrom([
      ev(10002, 5, [['r', 'wss://general.example']]),
      ev(10050, 1, [['relay', 'wss://inbox.example']]),
    ]);
    expect(relays).toEqual(['wss://inbox.example']);
  });

  it('uses the newest list and only read relays from a 10002 list', () => {
    const relays = inboxRelaysFrom([
      ev(10002, 1, [['r', 'wss://old.example']]),
      ev(10002, 9, [
        ['r', 'wss://read.example', 'read'],
        ['r', 'wss://write.example', 'write'],
        ['r', 'wss://both.example'],
      ]),
    ]);
    expect(relays).toEqual(['wss://read.example', 'wss://both.example']);
  });

  it('returns nothing when the user has no relay list', () => {
    expect(inboxRelaysFrom([])).toEqual([]);
  });
});
