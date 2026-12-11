/**
 * DEV ONLY: fills the local database with realistic sample groups so the new screens
 * can be reviewed. Loaded from main.ts only when import.meta.env.DEV and the URL has ?demo.
 * Nothing here is published to relays.
 */
import { db } from '../../infrastructure/db/SliceWyseDatabase';
import { identityService } from '../../infrastructure/identity/IdentityService';
import { DexieGroupRepository } from '../../infrastructure/repositories/DexieGroupRepository';
import { DexieExpenseRepository } from '../../infrastructure/repositories/DexieExpenseRepository';
import { DexieSettlementRepository } from '../../infrastructure/repositories/DexieSettlementRepository';
import { Group } from '../../domain/entities/Group';
import { Member } from '../../domain/entities/Member';
import { Expense } from '../../domain/entities/Expense';
import { Settlement } from '../../domain/entities/Settlement';
import { Money } from '../../domain/value-objects/Money';
import { Pubkey } from '../../domain/value-objects/Pubkey';
import { aesGcmCryptoService } from '../../infrastructure/crypto/AesGcmCryptoService';

const people = {
  aditi: { pk: '1'.repeat(64), name: 'Aditi Rao' },
  karan: { pk: '2'.repeat(64), name: 'Karan Mehta' },
  priya: { pk: '3'.repeat(64), name: 'Priya Nair' },
  sameer: { pk: '4'.repeat(64), name: 'Sameer Joshi' },
  rhea: { pk: '5'.repeat(64), name: 'Rhea Varma' },
};

const DAY = 86_400_000;

/**
 * Real groups get an encryption key when they are created; sample groups need one too,
 * or saving an expense fails. Stored locally only — no key is sent anywhere.
 */
async function ensureDemoKeys(): Promise<void> {
  const groupIds = (await db.groups.toArray()).map((g) => g.id).filter((id) => id.startsWith('demo_'));
  for (const groupId of groupIds) {
    if ((await db.group_keys.where('groupId').equals(groupId).count()) > 0) continue;
    await db.group_keys.add({ groupId, keyVersion: 1, groupKeyHex: aesGcmCryptoService.generateGroupKeyHex(), createdAt: Date.now() });
  }
}

export async function loadDemoData(): Promise<void> {
  let me = await identityService.getCurrentIdentity();
  if (!me) me = await identityService.generateIdentity('Abilash S');
  await ensureDemoKeys();
  if ((await db.groups.count()) > 0) return;

  const groups = new DexieGroupRepository();
  const expenses = new DexieExpenseRepository();
  const settlements = new DexieSettlementRepository();
  const now = Date.now();
  const mine = me.pubkey;

  const member = (pk: string, name: string) => new Member({ pubkey: new Pubkey(pk), displayName: name, joinedAt: now - 30 * DAY });
  const makeGroup = async (id: string, name: string, others: Array<{ pk: string; name: string }>) => {
    const g = new Group({
      id,
      name,
      currency: 'INR',
      members: [member(mine, me!.displayName), ...others.map((o) => member(o.pk, o.name))],
      createdAt: now - 30 * DAY,
      updatedAt: now - 30 * DAY,
    });
    await groups.saveGroup(g);
    await ensureDemoKeys();
    return g;
  };

  let n = 0;
  const exp = async (groupId: string, title: string, rupees: number, payer: string, split: Array<[string, number]>, daysAgo: number) => {
    const c = 'INR';
    await expenses.saveExpense(
      new Expense({
        id: `demo_e${++n}`,
        groupId,
        title,
        amount: new Money(rupees * 100, c),
        paidBy: [{ pubkey: payer, amount: new Money(rupees * 100, c) }],
        splits: split.map(([pk, r]) => ({ pubkey: pk, amount: new Money(r * 100, c) })),
        splitType: 'EXACT',
        date: now - daysAgo * DAY - 3_600_000,
        createdBy: payer,
      }),
    );
  };

  const goa = await makeGroup('demo_goa', 'Goa, December', [people.aditi, people.karan, people.priya, people.sameer, people.rhea]);
  const six = (total: number) => {
    const each = total / 6;
    return [mine, people.aditi.pk, people.karan.pk, people.priya.pk, people.sameer.pk, people.rhea.pk].map((pk) => [pk, each] as [string, number]);
  };
  await exp(goa.id, "Seafood at Britto's", 4860, people.aditi.pk, six(4860), 0);
  await exp(goa.id, 'Scooter rentals', 2400, mine, six(2400), 0);
  await exp(goa.id, 'Villa, 3 nights', 24000, people.karan.pk, six(24000), 1);
  await exp(goa.id, 'Groceries', 1980, people.priya.pk, six(1980), 2);
  await settlements.saveSettlement(
    new Settlement({ id: 'demo_s1', groupId: goa.id, payer: people.priya.pk, payee: mine, amount: new Money(120000, 'INR'), date: now - DAY, createdBy: people.priya.pk }),
  );

  const flat = await makeGroup('demo_flat', 'Indiranagar flat', [people.aditi, people.karan, people.priya]);
  await exp(flat.id, 'December rent', 48000, mine, [[mine, 12000], [people.aditi.pk, 12000], [people.karan.pk, 12000], [people.priya.pk, 12000]], 3);
  await exp(flat.id, 'Electricity', 2640, people.karan.pk, [[mine, 660], [people.aditi.pk, 660], [people.karan.pk, 660], [people.priya.pk, 660]], 5);

  const office = await makeGroup('demo_office', 'Office lunches', [people.sameer, people.rhea]);
  await exp(office.id, 'Biryani Friday', 1350, mine, [[mine, 450], [people.sameer.pk, 450], [people.rhea.pk, 450]], 4);

  await makeGroup('demo_coorg', 'Coorg weekend', [people.aditi, people.sameer]);
}
