<script lang="ts">
  import Avatar from '../components/Avatar.svelte';
  import { GroupStats } from '../../../domain/services/GroupStats';
  import { nameIn, type GroupData } from '../data';
  import { formatMoney } from '../viewModel';

  interface Props {
    me: string;
    data: GroupData;
    onBack: () => void;
  }

  let { me, data, onBack }: Props = $props();

  const memberPubkeys = $derived(data.group.members.map((m) => m.pubkey.value));
  const stats = $derived(GroupStats.compute(data.expenses, memberPubkeys));

  /** You first, then everyone else by share. */
  function ordered(members: ReturnType<typeof GroupStats.compute>[number]['members']) {
    return [...members].sort((a, b) => (a.pubkey === me ? -1 : b.pubkey === me ? 1 : 0));
  }
</script>

<main class="v2-page">
  <div class="v2-topbar">
    <button class="v2-icon-btn" aria-label="Back to group" onclick={onBack}>
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
    </button>
    <span class="v2-cap">{data.group.name}</span>
    <span style="width:44px"></span>
  </div>

  <h1 class="display v2-page-title">Stats</h1>

  {#if stats.length === 0}
    <div class="v2-empty" style="margin-top:20px">
      <p>No expenses yet. Totals show up here once the group starts spending.</p>
    </div>
  {:else}
    {#each stats as block (block.currency)}
      <section class="card total" aria-label="Total spent in {block.currency}">
        <span class="v2-label">Total spent{stats.length > 1 ? ` in ${block.currency}` : ''}</span>
        <div class="display big">{formatMoney(block.totalSpend.amountCents, block.currency)}</div>
        <p class="v2-cap">{block.expenseCount} {block.expenseCount === 1 ? 'expense' : 'expenses'} · settle-ups not included</p>
      </section>

      <div class="v2-section-head"><h2 class="v2-label">What it cost each person</h2></div>
      <div class="v2-list">
        {#each ordered(block.members) as m (m.pubkey)}
          {@const name = nameIn(data.group, m.pubkey, me)}
          {@const pct = block.totalSpend.amountCents > 0 ? m.share.amountCents / block.totalSpend.amountCents : 0}
          <div class="v2-row member">
            <Avatar pubkey={m.pubkey} name={data.group.getMember(m.pubkey)?.displayName ?? name} />
            <div class="grow">
              <div class="name">{name}</div>
              <div class="bar" aria-hidden="true"><i style="width:{Math.round(pct * 100)}%"></i></div>
              <div class="meta">Paid {formatMoney(m.paid.amountCents, block.currency)}</div>
            </div>
            <div class="amt">
              <div class="v">{formatMoney(m.share.amountCents, block.currency)}</div>
              <div class="l v2-cap">{Math.round(pct * 100)}% of total</div>
            </div>
          </div>
        {/each}
      </div>
    {/each}
  {/if}
</main>

<style>
  .card { background: var(--surface); border-radius: var(--r-lg); box-shadow: inset 0 0 0 1px var(--card-border), var(--card-glow); }
  .total { padding: 20px; margin-top: 18px; }
  .big { font-size: 56px; line-height: 1.05; margin: 10px 0 4px; color: var(--ink); }
  .member { align-items: flex-start; }
  .bar { height: 6px; border-radius: 3px; background: var(--surface-2); margin: 6px 0 4px; overflow: hidden; }
  .bar i { display: block; height: 100%; border-radius: 3px; background: var(--accent); }
</style>
