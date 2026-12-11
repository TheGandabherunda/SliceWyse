/**
 * When several members are online, only one of them may let a newcomer in. Two doing it at
 * the same moment splits the group's encryption into two versions, and whoever ends up on
 * the losing one silently stops seeing the others' expenses.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import { FakeRelay } from '../helpers/marmotHarness';
import { advanceClock, makeDevice, type Device } from '../helpers/syncDevice';
import { parseInvite } from '../../src/v2/sync/invites';
import { ADMIT_TURN_MS, admitDelay } from '../../src/v2/sync/MarmotSync';

const APP = 'https://slicewyse.app/';

function expense(groupId: string, payer: string, id: string, title: string, cents: number) {
  return {
    id,
    groupId,
    title,
    amountCents: cents,
    currency: 'INR',
    paidBy: [{ pubkey: payer, amountCents: cents }],
    splits: [{ pubkey: payer, amountCents: cents }],
    splitType: 'EXACT' as const,
    date: Date.now(),
    createdBy: payer,
    parentEventIds: [],
  };
}

async function ask(groupId: string, inviter: Device, joiner: Device) {
  const { link } = await inviter.sync.createInvite(groupId, APP);
  const parsed = parseInvite(link);
  if (!parsed.ok) throw new Error(parsed.problem);
  await joiner.sync.requestJoin(parsed.invite);
}

async function rounds(devices: Device[], n: number) {
  for (let r = 0; r < n; r++) for (const d of devices) await d.sync.tick();
}

/** Each person adds one expense; afterwards every phone must see every member and expense. */
async function expectEveryoneInSync(groupId: string, everyone: Device[]) {
  for (const d of everyone) {
    await d.sync.send(groupId, 'EXPENSE_CREATED', expense(groupId, d.sync.pubkey, `e-${d.name}`, `${d.name}'s`, 1000));
  }
  await rounds(everyone, 3);
  const allPubkeys = everyone.map((d) => d.sync.pubkey).sort();
  const allTitles = everyone.map((d) => `${d.name}'s`).sort();
  for (const d of everyone) {
    expect({ who: d.name, members: (await d.records.memberPubkeys(groupId)).sort() }).toEqual({ who: d.name, members: allPubkeys });
    expect({ who: d.name, titles: d.records.expenseTitles(groupId).sort() }).toEqual({ who: d.name, titles: allTitles });
  }
}

describe('Who lets a newcomer in', () => {
  it('the person who made the invite goes first; everyone else waits their turn, in the same order on every phone', () => {
    const members = ['a'.repeat(64), 'b'.repeat(64), 'c'.repeat(64), 'd'.repeat(64)];
    const inviter = members[2]!;
    const delays = members.map((m) => admitDelay(members, m, inviter, 'request-1'));
    expect(admitDelay(members, inviter, inviter, 'request-1')).toBe(0);
    expect([...delays].sort((x, y) => x! - y!)).toEqual([0, 1, 2, 3].map((i) => i * ADMIT_TURN_MS));
    // Not a member: never lets anyone in.
    expect(admitDelay(members, 'e'.repeat(64), inviter, 'request-1')).toBeNull();
    // An inviter who has since left doesn't hold up the line.
    const withoutInviter = members.filter((m) => m !== inviter);
    expect(withoutInviter.map((m) => admitDelay(withoutInviter, m, inviter, 'request-1')).sort((x, y) => x! - y!)).toEqual(
      [0, 1, 2].map((i) => i * ADMIT_TURN_MS),
    );
  });

  it('two members online at the same moment: only one lets the newcomer in, and everyone stays in sync', async () => {
    const relay = new FakeRelay();
    const alice = makeDevice(relay, 'Alice');
    const carol = makeDevice(relay, 'Carol');
    const bob = makeDevice(relay, 'Bob');
    const groupId = await alice.sync.createGroup('Test-Group', 'INR');
    await ask(groupId, alice, carol);
    await rounds([alice, carol], 2);

    const { link } = await alice.sync.createInvite(groupId, APP);
    await carol.sync.tick(); // Carol knows about the invite too
    const parsed = parseInvite(link);
    if (!parsed.ok) throw new Error(parsed.problem);
    await bob.sync.requestJoin(parsed.invite);

    // Both have the app open when Bob asks. Carol doesn't act: it's Alice's turn.
    expect((await carol.sync.tick()).admitted).toEqual([]);
    expect((await alice.sync.tick()).admitted.map((a) => a.pubkey)).toEqual([bob.sync.pubkey]);
    // Later, Carol sees Bob is already in and leaves him be.
    advanceClock(10 * ADMIT_TURN_MS);
    expect((await carol.sync.tick()).admitted).toEqual([]);

    await rounds([alice, carol, bob], 3);
    await expectEveryoneInSync(groupId, [alice, carol, bob]);
  });

  it('the inviter stays offline: the next member in line lets the newcomer in after their turn comes', async () => {
    const relay = new FakeRelay();
    const alice = makeDevice(relay, 'Alice');
    const carol = makeDevice(relay, 'Carol');
    const dave = makeDevice(relay, 'Dave');
    const bob = makeDevice(relay, 'Bob');
    const groupId = await alice.sync.createGroup('Test-Group', 'INR');
    await ask(groupId, alice, carol);
    await rounds([alice, carol], 2);
    await ask(groupId, alice, dave);
    await rounds([alice, carol, dave], 2);
    advanceClock(10 * ADMIT_TURN_MS);
    await rounds([alice, carol, dave], 2);

    // Alice makes a link for Bob and goes offline.
    await ask(groupId, alice, bob);
    expect((await carol.sync.tick()).admitted).toEqual([]);
    expect((await dave.sync.tick()).admitted).toEqual([]);

    // One turn later exactly one of Carol and Dave lets Bob in; after two, still only once.
    advanceClock(ADMIT_TURN_MS);
    const first = [...(await carol.sync.tick()).admitted, ...(await dave.sync.tick()).admitted];
    advanceClock(ADMIT_TURN_MS);
    const second = [...(await carol.sync.tick()).admitted, ...(await dave.sync.tick()).admitted];
    expect([...first, ...second].map((a) => a.pubkey)).toEqual([bob.sync.pubkey]);

    await rounds([alice, carol, dave, bob], 3);
    await expectEveryoneInSync(groupId, [alice, carol, dave, bob]);
  });
});
