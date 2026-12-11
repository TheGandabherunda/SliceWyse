/**
 * Invite links end to end, on simulated phones sharing one relay.
 *
 * The case the old version failed: the person who made the invite is OFFLINE when the
 * newcomer opens the link. Any other member who opens the app lets them in, and the
 * newcomer gets the group's past expenses.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import { FakeRelay } from '../helpers/marmotHarness';
import { advanceClock, makeDevice, type Device } from '../helpers/syncDevice';
import { parseInvite } from '../../src/v2/sync/invites';
import { ADMIT_TURN_MS } from '../../src/v2/sync/MarmotSync';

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

async function inviteAndJoin(groupId: string, inviter: Device, joiner: Device) {
  const { link } = await inviter.sync.createInvite(groupId, APP);
  const parsed = parseInvite(link);
  if (!parsed.ok) throw new Error(parsed.problem);
  await joiner.sync.requestJoin(parsed.invite);
  return parsed.invite;
}

describe('Invite links', () => {
  it('a newcomer joins while the inviter is online', async () => {
    const relay = new FakeRelay();
    const alice = makeDevice(relay, 'Alice');
    const carol = makeDevice(relay, 'Carol');

    const groupId = await alice.sync.createGroup('Goa, December', 'INR');
    await alice.sync.send(groupId, 'EXPENSE_CREATED', expense(groupId, alice.sync.pubkey, 'e1', 'Villa', 2_400_000));
    await inviteAndJoin(groupId, alice, carol);

    // Nothing happens until a member opens the app.
    expect((await carol.sync.tick()).joined).toEqual([]);

    expect((await alice.sync.tick()).admitted).toEqual([{ groupId, pubkey: carol.sync.pubkey }]);
    expect((await carol.sync.tick()).joined).toEqual([groupId]);

    // Carol has the group, its members and the expense made before she joined.
    expect(carol.records.groups.get(groupId)?.name).toBe('Goa, December');
    expect((await carol.records.memberPubkeys(groupId)).sort()).toEqual([alice.sync.pubkey, carol.sync.pubkey].sort());
    expect(carol.records.expenseTitles(groupId)).toEqual(['Villa']);
    expect((await carol.sync.pendingJoins())[0]?.joinedGroupId).toBe(groupId);
  });

  it('the inviter is offline: another member lets the newcomer in, who sees the history', async () => {
    const relay = new FakeRelay();
    const alice = makeDevice(relay, 'Alice');
    const carol = makeDevice(relay, 'Carol');
    const bob = makeDevice(relay, 'Bob');

    // Alice and Carol are in the group with one expense.
    const groupId = await alice.sync.createGroup('Indiranagar flat', 'INR');
    await alice.sync.send(groupId, 'EXPENSE_CREATED', expense(groupId, alice.sync.pubkey, 'rent', 'December rent', 4_800_000));
    await inviteAndJoin(groupId, alice, carol);
    await alice.sync.tick();
    await carol.sync.tick();

    // Alice makes a link for Bob, sends it, and goes offline (she never ticks again below).
    await inviteAndJoin(groupId, alice, bob);

    // Carol opens the app: she learns about the invite, and once her turn comes (Alice, who
    // made the link, gets the first one) she lets Bob in.
    await carol.sync.tick();
    advanceClock(ADMIT_TURN_MS);
    const carolTick = await carol.sync.tick();
    expect(carolTick.admitted).toEqual([{ groupId, pubkey: bob.sync.pubkey }]);

    // Bob opens the app: he's in, with the group's history.
    expect((await bob.sync.tick()).joined).toEqual([groupId]);
    expect(bob.records.groups.get(groupId)?.name).toBe('Indiranagar flat');
    expect(bob.records.expenseTitles(groupId)).toEqual(['December rent']);
    expect((await bob.records.memberPubkeys(groupId)).sort()).toEqual(
      [alice.sync.pubkey, bob.sync.pubkey, carol.sync.pubkey].sort(),
    );

    // Bob adds an expense; Alice sees it (and Bob) when she comes back.
    await bob.sync.send(groupId, 'EXPENSE_CREATED', expense(groupId, bob.sync.pubkey, 'wifi', 'Wi-Fi bill', 99_900));
    await alice.sync.tick();
    expect(alice.records.expenseTitles(groupId)).toEqual(['December rent', 'Wi-Fi bill']);
    expect(await alice.records.memberPubkeys(groupId)).toContain(bob.sync.pubkey);
    await carol.sync.tick();
    expect(carol.records.expenseTitles(groupId)).toEqual(['December rent', 'Wi-Fi bill']);
  });

  it('two members online at once let the newcomer in only once', async () => {
    const relay = new FakeRelay();
    const alice = makeDevice(relay, 'Alice');
    const carol = makeDevice(relay, 'Carol');
    const bob = makeDevice(relay, 'Bob');
    const groupId = await alice.sync.createGroup('Office lunches', 'INR');
    await inviteAndJoin(groupId, alice, carol);
    await alice.sync.tick();
    await carol.sync.tick();

    await inviteAndJoin(groupId, alice, bob);
    await carol.sync.tick();
    await alice.sync.tick();
    await bob.sync.tick();

    const members = await bob.records.memberPubkeys(groupId);
    expect(members.filter((p) => p === bob.sync.pubkey)).toHaveLength(1);
    expect(members.sort()).toEqual([alice.sync.pubkey, bob.sync.pubkey, carol.sync.pubkey].sort());
  });

  it('nobody can pull you into a group you did not ask to join', async () => {
    const relay = new FakeRelay();
    const bob = makeDevice(relay, 'Bob');
    const mallory = makeDevice(relay, 'Mallory');
    const alice = makeDevice(relay, 'Alice');

    // Bob asks to join Alice's group…
    const groupId = await alice.sync.createGroup('Real group', 'INR');
    await inviteAndJoin(groupId, alice, bob);

    // …Mallory grabs Bob's public joining details and adds him to her own group instead.
    const malloryGroup = await mallory.sync.createGroup('Fake group', 'INR');
    const [bobKp] = relay.query([{ kinds: [30443], authors: [bob.sync.pubkey], limit: 1 }]);
    await mallory.sync.client.groups.invite(malloryGroup, bobKp!);

    // Bob only ends up in the group he asked for.
    await alice.sync.tick();
    const joined = (await bob.sync.tick()).joined;
    expect(joined).toEqual([groupId]);
    expect(bob.records.groups.has(malloryGroup)).toBe(false);
  });

  it('a request that cannot be read is ignored', async () => {
    const relay = new FakeRelay();
    const alice = makeDevice(relay, 'Alice');
    const bob = makeDevice(relay, 'Bob');
    const groupId = await alice.sync.createGroup('Trip', 'INR');
    const invite = await inviteAndJoin(groupId, alice, bob);

    // Someone without the link guesses the public id but can't encrypt with the right key.
    const eve = makeDevice(relay, 'Eve');
    await eve.sync.requestJoin({ ...invite, secret: 'cd'.repeat(32) });

    const admitted = (await alice.sync.tick()).admitted.map((a) => a.pubkey);
    expect(admitted).toEqual([bob.sync.pubkey]);
  });
});
