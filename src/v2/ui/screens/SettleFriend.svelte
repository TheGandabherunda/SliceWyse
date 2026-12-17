<script lang="ts">
  import Avatar from '../components/Avatar.svelte';
  import { db } from '../../../infrastructure/db/SliceWyseDatabase';
  import { settleUp } from '../../sync/writes';
  import { loadAllGroups, type GroupData } from '../data';
  import { planFriendSettlement, type FriendSettlePlan } from '../friendSettle';
  import { paymentMethods, upiPayUrl } from '../settleUp';
  import { formatMoney } from '../viewModel';
  import { messageFor } from '../../userError';

  interface Props {
    me: string;
    friend: string;
    friendName: string;
    onClose: () => void;
    onSaved: () => void;
  }

  let { me, friend, friendName, onClose, onSaved }: Props = $props();

  let plan = $state<FriendSettlePlan | null>(null);
  let failed = $state('');
  let saving = $state(false);
  let saveError = $state('');
  let done = $state(0);
  let upiId = $state<string | null>(null);

  async function load() {
    failed = '';
    try {
      const all: GroupData[] = await loadAllGroups();
      plan = planFriendSettlement(all, me, friend);
      // A UPI ID they shared in any of your groups.
      const shared = await db.payment_details.filter((d) => d.pubkey === friend && !!d.upiId).toArray();
      upiId = shared.sort((a, b) => b.updatedAt - a.updatedAt)[0]?.upiId ?? null;
    } catch (e) {
      console.error('Settle with friend: failed to load', e);
      failed = 'Couldn’t work out what you owe each other.';
    }
  }

  $effect(() => {
    void friend;
    load();
  });

  const lines = $derived(plan ? [...plan.net.entries()].sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])) : []);
  const inr = $derived(plan?.net.get('INR') ?? 0);
  const upiUrl = $derived(
    inr < 0 && upiId && paymentMethods('INR', { upiId }).includes('upi')
      ? upiPayUrl({ upiId, payeeName: friendName, cents: -inr, note: 'SliceWyse · settling up' })
      : null,
  );

  /**
   * Records one settle-up per group. If something fails halfway, the plan is worked out
   * again from what was actually saved, so trying again never records a group twice.
   */
  async function record() {
    if (!plan || saving) return;
    saving = true;
    saveError = '';
    done = 0;
    try {
      for (const r of plan.records) {
        await settleUp({ groupId: r.groupId, payerPubkey: r.payer, payeePubkey: r.payee, amountCents: r.cents, currency: r.currency });
        done++;
      }
      onSaved();
    } catch (e) {
      console.error('Settle with friend failed', e);
      saveError =
        done > 0
          ? `Saved ${done} of ${plan.records.length} groups, then something went wrong. Tap again to finish the rest.`
          : messageFor(e, 'Could not record this. Try again.');
      await load();
    } finally {
      saving = false;
    }
  }

  function onKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') onClose();
  }
</script>

<svelte:window onkeydown={onKeydown} />

<div class="screen" role="dialog" aria-modal="true" aria-labelledby="settle-friend-title">
  <main class="v2-page page">
    <header class="v2-topbar">
      <button class="v2-icon-btn" aria-label="Close" onclick={onClose}>
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
      </button>
      <span class="v2-cap">All groups</span>
      <span style="width:44px"></span>
    </header>

    <div class="who">
      <Avatar pubkey={friend} name={friendName} />
      <h1 id="settle-friend-title" class="display v2-page-title">Settle up with {friendName}</h1>
    </div>

    {#if failed}
      <div class="v2-empty" role="alert">
        <p>{failed}</p>
        <button class="v2-pill quiet" style="flex:none" onclick={load}>Try again</button>
      </div>
    {:else if !plan}
      <div class="skel" aria-hidden="true"></div>
    {:else if plan.records.length === 0}
      <div class="v2-empty">
        <p>You and {friendName} are all square.</p>
        <button class="v2-pill quiet" style="flex:none" onclick={onClose}>Back</button>
      </div>
    {:else}
      <section class="card total" aria-label="Overall">
        {#each lines as [currency, cents] (currency)}
          <span class="v2-label">{cents > 0 ? `${friendName} pays you` : `You pay ${friendName}`}</span>
          <div class="display big" class:v2-owed={cents > 0} class:v2-owe={cents < 0}>{formatMoney(cents, currency)}</div>
        {/each}
        {#if lines.length === 0}
          <span class="v2-label">It evens out</span>
          <div class="display big">Nothing to pay</div>
          <p class="v2-cap">What you owe in one group cancels what {friendName} owes in another. Recording it clears both.</p>
        {/if}
      </section>

      <h2 class="v2-day">This clears</h2>
      <div class="v2-list">
        {#each plan.records as r (`${r.groupId}:${r.currency}:${r.payer}`)}
          <div class="v2-row">
            <span class="grow">
              <span class="name">{r.groupName}</span>
              <span class="meta">{r.payer === me ? `You owed ${friendName}` : `${friendName} owed you`}</span>
            </span>
            <span class="amt"><span class="v" class:v2-owe={r.payer === me} class:v2-owed={r.payee === me}>{formatMoney(r.cents, r.currency)}</span></span>
          </div>
        {/each}
      </div>
      <p class="v2-cap explain">One payment covers all of these. SliceWyse records a settle-up in each group so every group’s balance with {friendName} goes to zero.</p>
    {/if}
  </main>

  {#if plan && plan.records.length > 0}
    <div class="bottom">
      {#if saveError}<p class="v2-cap err" role="alert">{saveError}</p>{/if}
      {#if upiUrl}
        <a class="v2-pill primary act pay" href={upiUrl}>Pay {formatMoney(-inr, 'INR')} with UPI</a>
      {/if}
      <button class="v2-pill act" class:primary={!upiUrl} class:quiet={!!upiUrl} onclick={record} disabled={saving}>
        {#if saving}<span class="spinner" aria-hidden="true"></span>Recording {done + 1} of {plan.records.length}…{:else}Record as settled{/if}
      </button>
      <p class="v2-cap how">{upiUrl ? 'Pay first, then record it here.' : 'Pay however you like, then record it here.'}</p>
    </div>
  {/if}
</div>

<style>
  .screen { position: fixed; inset: 0; z-index: 30; background: var(--bg); display: flex; flex-direction: column; overflow: hidden; }
  .page { flex: 1; overflow-y: auto; padding-bottom: 24px; }
  .who { display: flex; align-items: center; gap: 12px; margin-top: 4px; }
  .who h1 { font-size: 30px; overflow-wrap: anywhere; }
  .card { background: var(--surface); border-radius: var(--r-lg); box-shadow: inset 0 0 0 1px var(--card-border), var(--card-glow); }
  .total { padding: 20px; margin-top: 18px; display: flex; flex-direction: column; gap: 6px; }
  .big { font-size: 44px; line-height: 1.1; color: var(--ink); }
  .grow { display: flex; flex-direction: column; }
  .explain { margin: 12px 4px 0; }
  .skel { height: 200px; margin-top: 18px; background: var(--surface); border-radius: var(--r-lg); box-shadow: inset 0 0 0 1px var(--card-border); }
  .bottom {
    flex: none; width: 100%; max-width: 600px; margin: 0 auto;
    background: var(--surface); border-radius: 28px 28px 0 0; box-shadow: inset 0 1px 0 var(--card-border);
    padding: 16px 20px calc(16px + var(--safe-bottom));
  }
  .act { width: 100%; height: 54px; border-radius: 27px; transition: none; }
  .act:disabled { opacity: 0.7; cursor: default; }
  .pay { text-decoration: none; margin-bottom: 10px; }
  .err { color: var(--owe); margin: 0 2px 10px; }
  .how { margin: 10px 2px 0; text-align: center; }
  .spinner { width: 18px; height: 18px; border-radius: 50%; border: 2px solid currentColor; border-right-color: transparent; animation: spin 0.8s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) { .spinner { animation: none; } }
</style>
