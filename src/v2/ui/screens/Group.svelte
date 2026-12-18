<script lang="ts">
  import BalanceCard from '../components/BalanceCard.svelte';
  import GroupIcon from '../components/GroupIcon.svelte';
  import Avatar from '../components/Avatar.svelte';
  import { nameIn, type GroupData } from '../data';
  import { currentSync } from '../../sync/syncRuntime';
  import {
    expenseImpact,
    formatMoney,
    groupByDay,
    netForMember,
    simplifiedTransfers,
    tileStyleFor,
  } from '../viewModel';

  interface Props {
    me: string;
    data: GroupData;
    onBack: () => void;
    onSettleUp: () => void;
    onStats: () => void;
    onInvite: () => void;
    onOpenExpense: (expenseId: string) => void;
    onRename: () => void;
  }

  let { me, data, onBack, onSettleUp, onStats, onInvite, onOpenExpense, onRename }: Props = $props();

  const net = $derived(netForMember(me, data.expenses, data.settlements));
  /** Anyone in the group still owing anyone. Settle up stays open while this is true, even if you're square. */
  const groupOwes = $derived(simplifiedTransfers(data.expenses, data.settlements).length > 0);
  const lines = $derived(
    [...net.entries()].sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).map(([currency, cents]) => ({ currency, net: cents })),
  );

  const detail = $derived.by(() => {
    const primary = lines[0];
    if (!primary) return undefined;
    const mine = simplifiedTransfers(data.expenses, data.settlements).filter(
      (t) => t.currency === primary.currency && (primary.net < 0 ? t.from === me : t.to === me),
    );
    if (mine.length === 0) return undefined;
    return mine
      .map((t) =>
        primary.net < 0
          ? `${formatMoney(t.cents, t.currency)} to ${nameIn(data.group, t.to, me)}`
          : `${formatMoney(t.cents, t.currency)} from ${nameIn(data.group, t.from, me)}`,
      )
      .join(' · ');
  });

  type Item =
    | { kind: 'expense'; id: string; date: number; expense: GroupData['expenses'][number] }
    | { kind: 'settlement'; id: string; date: number; settlement: GroupData['settlements'][number] };

  const sections = $derived(
    groupByDay<Item>([
      ...data.expenses.filter((e) => !e.isDeleted).map((expense) => ({ kind: 'expense' as const, id: expense.id, date: expense.date, expense })),
      ...data.settlements.filter((s) => !s.isDeleted).map((settlement) => ({ kind: 'settlement' as const, id: settlement.id, date: settlement.date, settlement })),
    ]),
  );

  const others = $derived(data.group.members.filter((m) => m.pubkey.value !== me));

  /**
   * True when this phone can no longer read the group: messages it missed were deleted from the
   * relays before it caught up. Checked again each time the group's data is reloaded.
   */
  let behind = $state(false);
  /** True after signing in on a new phone, until another member's phone lets this one back in. */
  let reconnecting = $state(false);
  $effect(() => {
    const id = data.group.id;
    void data.expenses.length;
    void data.settlements.length;
    let alive = true;
    const sync = currentSync();
    if (!sync) {
      behind = false;
      reconnecting = false;
      return;
    }
    sync
      .groupHealth(id)
      .then((h) => {
        if (alive) behind = h.state === 'behind';
      })
      .catch(() => {
        if (alive) behind = false;
      });
    sync
      .reconnectingGroupIds()
      .then((ids) => {
        if (alive) reconnecting = ids.includes(id);
      })
      .catch(() => {
        if (alive) reconnecting = false;
      });
    return () => {
      alive = false;
    };
  });
</script>

<main class="v2-page">
  <div class="v2-topbar">
    <button class="v2-icon-btn" aria-label="Back to home" onclick={onBack}>
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
    </button>
    <button class="v2-icon-btn" aria-label="Invite people" onclick={onInvite}>
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c.8-3.5 3.4-5.5 6.5-5.5s5.7 2 6.5 5.5M19 8v6M16 11h6" /></svg>
    </button>
  </div>

  <div class="gname">
    <button class="name-btn" onclick={onRename} aria-label="Rename group, now {data.group.name}">
      <h1 class="display v2-page-title">{data.group.name}</h1>
      <span class="pencil" aria-hidden="true">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4z" /><path d="M13.5 6.5l4 4" /></svg>
      </span>
    </button>
    <span class="v2-tile sq {tileStyleFor(data.group.id)}"><GroupIcon name={data.group.name} /></span>
  </div>
  <div class="members">
    <span class="stack">
      {#each others.slice(0, 4) as m (m.pubkey.value)}
        <Avatar pubkey={m.pubkey.value} name={m.displayName} size="sm" />
      {/each}
    </span>
    <span class="v2-cap">{others.length === 0 ? 'Just you so far' : `You + ${others.length}`}</span>
  </div>

  {#if reconnecting && !behind}
    <div class="behind reconnect" role="status">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-3-6.7L21 8" /><path d="M21 3v5h-5" /></svg>
      <div>
        <p class="behind-title">Reconnecting…</p>
        <p class="v2-cap">
          Everything here is up to date as of your last session. New changes will come through once someone else in the group opens SliceWyse.
        </p>
      </div>
    </div>
  {/if}

  {#if behind}
    <div class="behind" role="status">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 9v4M12 17h.01" /><path d="M10.3 3.9L2 18a2 2 0 0 0 1.7 3h16.6a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" /></svg>
      <div>
        <p class="behind-title">This phone has fallen behind</p>
        <p class="v2-cap">
          It was away too long, and the servers no longer have some messages it missed. What you see here may be out of date. Ask someone in the group for a new invite to rejoin.
        </p>
      </div>
    </div>
  {/if}

  <div class="balance">
    <BalanceCard {lines} {detail} size="lg">
      {#snippet actions()}
        <button class="v2-pill" class:primary={lines.length > 0} class:quiet={lines.length === 0} onclick={onSettleUp} disabled={!groupOwes}>
          {lines.length === 0 && groupOwes ? 'Balances' : 'Settle up'}
        </button>
        <button class="v2-pill quiet" onclick={onStats}>Stats</button>
      {/snippet}
    </BalanceCard>
  </div>

  {#if sections.length === 0}
    <div class="v2-empty" style="margin-top:20px">
      <p>No expenses yet. Tap + to add the first one.</p>
      {#if others.length === 0}
        <button class="v2-pill quiet" style="flex:none" onclick={onInvite}>Invite people first</button>
      {/if}
    </div>
  {:else}
    {#each sections as section (section.label)}
      <h2 class="v2-day">{section.label}</h2>
      <div class="v2-list">
        {#each section.items as item (item.id)}
          {#if item.kind === 'expense'}
            {@const e = item.expense}
            {@const impact = expenseImpact(e, me)}
            {@const payer = e.paidBy.length === 1 ? nameIn(data.group, e.paidBy[0]!.pubkey, me) : `${e.paidBy.length} people`}
            <button class="v2-row tap" onclick={() => onOpenExpense(e.id)} aria-label="Open {e.title}">
              <span class="v2-cat" aria-hidden="true">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" /><path d="M9 8h6M9 12h6" /></svg>
              </span>
              <div class="grow">
                <div class="name">{e.title}</div>
                <div class="meta"><b>{payer}</b> paid {formatMoney(e.amount.amountCents, e.amount.currency)}</div>
              </div>
              <div class="amt">
                {#if impact.kind === 'lent'}
                  <div class="v v2-owed">{formatMoney(impact.cents, e.amount.currency)}</div><div class="l v2-owed">you lent</div>
                {:else if impact.kind === 'borrowed'}
                  <div class="v v2-owe">{formatMoney(impact.cents, e.amount.currency)}</div><div class="l v2-owe">you owe</div>
                {:else if impact.kind === 'not-involved'}
                  <div class="l v2-cap">not involved</div>
                {:else}
                  <div class="l v2-cap">your share</div>
                {/if}
              </div>
            </button>
          {:else}
            {@const s = item.settlement}
            <div class="v2-row">
              <span class="v2-cat settled" aria-hidden="true">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l5 5L20 7" /></svg>
              </span>
              <div class="grow">
                <div class="name">{nameIn(data.group, s.payer, me)} paid {nameIn(data.group, s.payee, me) === 'You' ? 'you' : nameIn(data.group, s.payee, me)}</div>
                <div class="meta">Settlement</div>
              </div>
              <div class="amt"><div class="v">{formatMoney(s.amount.amountCents, s.amount.currency)}</div></div>
            </div>
          {/if}
        {/each}
      </div>
    {/each}
  {/if}
</main>

<style>
  .behind {
    display: flex; gap: 12px; align-items: flex-start; margin-top: 14px; padding: 14px 16px;
    border-radius: var(--r-lg); background: var(--owe-soft); color: var(--owe);
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--owe) 35%, transparent);
  }
  .behind svg { flex: none; margin-top: 1px; }
  .behind p { margin: 0; }
  .behind .v2-cap { margin-top: 4px; color: var(--ink-2); }
  .behind-title { font-size: 15px; font-weight: 600; color: var(--ink); }
  :global(:root[data-theme='dark'][data-black]) .behind { background: var(--bg); box-shadow: inset 0 0 0 1px var(--owe); }
  /* Reconnecting is a normal, passing state: calm, not an error. */
  .behind.reconnect { background: var(--surface); color: var(--ink-2); box-shadow: inset 0 0 0 1px var(--card-border), var(--card-glow); }
  :global(:root[data-theme='dark'][data-black]) .behind.reconnect { background: var(--bg); box-shadow: inset 0 0 0 1px var(--card-border); }
  .gname { display: flex; align-items: flex-end; justify-content: space-between; gap: 12px; margin-top: 2px; }
  .gname h1 { overflow-wrap: anywhere; }
  .name-btn {
    display: flex; align-items: flex-end; gap: 8px; min-width: 0; min-height: 44px; padding: 0; border: 0;
    background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; border-radius: 10px;
  }
  .name-btn:focus-visible { outline: 2px solid var(--ring); outline-offset: 4px; }
  .pencil {
    flex: none; width: 32px; height: 32px; margin-bottom: 4px; border-radius: 16px; display: grid; place-items: center;
    background: var(--surface-2); color: var(--ink-2); transition: background-color 140ms ease;
  }
  .name-btn:hover .pencil, .name-btn:active .pencil { background: var(--surface-3); }
  @media (prefers-reduced-motion: reduce) { .pencil { transition: none; } }
  .members { display: flex; align-items: center; gap: 8px; margin-top: 10px; min-height: 28px; }
  .stack { display: flex; gap: 4px; }
  .stack :global(.av) { box-shadow: none; margin-left: 0; }
  .stack :global(.av:first-child) { margin-left: 0; }
  .balance { margin-top: 16px; }
  .settled { background: var(--owed-soft); color: var(--owed); }
  .v2-pill:disabled { opacity: 0.55; cursor: default; }
  .tap { cursor: pointer; color: inherit; font: inherit; transition: background-color 140ms ease; }
  .tap:hover, .tap:active { background: var(--surface-2); }
  .tap:focus-visible { outline-offset: -2px; }
  @media (prefers-reduced-motion: reduce) { .tap { transition: none; } }
</style>
