<script lang="ts">
  import BalanceCard from '../components/BalanceCard.svelte';
  import GroupIcon from '../components/GroupIcon.svelte';
  import Avatar from '../components/Avatar.svelte';
  import InstallCard from '../components/InstallCard.svelte';
  import { loadGroupSummaries, type GroupSummary } from '../data';
  import { formatMoney, memberLine, overallBalance, tileStyleFor } from '../viewModel';
  import { reconnectingGroups } from '../../sync/syncRuntime';

  interface Props {
    me: string;
    myName: string;
    refreshKey?: number;
    onOpenGroup: (groupId: string) => void;
    onCreateGroup: () => void;
    onSettleUp: () => void;
    onProfile: () => void;
  }

  let { me, myName, refreshKey = 0, onOpenGroup, onCreateGroup, onSettleUp, onProfile }: Props = $props();

  let summaries = $state<GroupSummary[] | null>(null);
  let failed = $state(false);
  /** Groups brought back after signing in that are waiting for another member to let this phone in. */
  let reconnecting = $state<Set<string>>(new Set());

  async function load() {
    failed = false;
    try {
      summaries = await loadGroupSummaries(me);
      reconnecting = await reconnectingGroups().catch(() => new Set<string>());
    } catch (e) {
      console.error('Home: failed to load groups', e);
      failed = true;
    }
  }

  $effect(() => {
    void refreshKey;
    void me;
    load();
  });

  const overall = $derived(summaries ? overallBalance(summaries.map((s) => s.net)) : []);
  const balanceLines = $derived(overall.filter((r) => r.net !== 0).map((r) => ({ currency: r.currency, net: r.net })));
  const detail = $derived.by(() => {
    const top = overall[0];
    if (!top || (top.owedToYou === 0 && top.youOwe === 0)) return undefined;
    return `${formatMoney(top.owedToYou, top.currency)} owed to you · ${formatMoney(top.youOwe, top.currency)} you owe`;
  });
</script>

<main class="v2-page">
  <header class="v2-pagehead">
    <h1 class="display v2-page-title">Home</h1>
    <button class="me" aria-label="Your profile" onclick={onProfile}><Avatar pubkey={me} name={myName} /></button>
  </header>

  {#if failed}
    <div class="v2-empty" role="alert">
      <p>Couldn't load your groups.</p>
      <button class="v2-pill quiet" style="flex:none" onclick={load}>Try again</button>
    </div>
  {:else if summaries === null}
    <div class="skeleton hero-skel" aria-hidden="true"></div>
    <div class="skeleton list-skel" aria-hidden="true"></div>
  {:else}
    <BalanceCard lines={balanceLines} {detail}>
      {#snippet actions()}
        <button class="v2-pill primary" onclick={onSettleUp} disabled={balanceLines.length === 0}>Settle up</button>
        <button class="v2-pill quiet" onclick={onCreateGroup}>New group</button>
      {/snippet}
    </BalanceCard>

    <InstallCard />

    <div class="v2-section-head">
      <h2 class="v2-label">Groups</h2>
      {#if summaries.length > 0}<span class="count">{summaries.length} {summaries.length === 1 ? 'group' : 'groups'}</span>{/if}
    </div>

    {#if summaries.length === 0}
      <div class="v2-empty">
        <span class="v2-tile t2"><GroupIcon name="trip" /></span>
        <p>Make a group for your flat, a trip or office lunches, then invite people with a link.</p>
        <button class="v2-pill primary" style="flex:none" onclick={onCreateGroup}>Create a group</button>
      </div>
    {:else}
      <ul class="glist">
        {#each summaries as s (s.group.id)}
          {@const top = [...s.net.entries()].sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))[0]}
          <li>
            <button class="grow" onclick={() => onOpenGroup(s.group.id)}>
              <span class="v2-tile {tileStyleFor(s.group.id)}"><GroupIcon name={s.group.name} /></span>
              <span class="mid">
                <span class="name">{s.group.name}</span>
                {#if reconnecting.has(s.group.id)}
                  <span class="who">Reconnecting…</span>
                {:else}
                  <span class="who">{memberLine(s.group.members, me)}</span>
                {/if}
              </span>
              <span class="end">
                {#if top}
                  <span class="amt" class:v2-owed={top[1] > 0} class:v2-owe={top[1] < 0}>{formatMoney(top[1], top[0])}</span>
                  <span class="what">{top[1] > 0 ? "you're owed" : 'you owe'}{s.net.size > 1 ? ` · +${s.net.size - 1} more` : ''}</span>
                {:else}
                  <span class="quiet">{s.expenseCount === 0 ? 'No expenses yet' : 'Settled up'}</span>
                {/if}
              </span>
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  {/if}
</main>

<style>
  .me { border: 0; background: none; padding: 2px; border-radius: 50%; cursor: pointer; }
  .count { font-size: 14px; color: var(--ink-2); }
  /* One full-width row per group: icon, name and who's in it, then your balance. */
  .glist {
    list-style: none; margin: 0; padding: 4px 0;
    background: var(--surface); box-shadow: inset 0 0 0 1px var(--card-border), var(--card-glow); border-radius: var(--r-lg);
  }
  .glist li + li .grow { box-shadow: inset 0 1px 0 var(--rule); }
  .grow {
    width: 100%; min-height: 72px; padding: 12px 16px;
    display: flex; align-items: center; gap: 14px;
    border: 0; background: none; text-align: left; cursor: pointer; color: var(--ink);
    transition: background var(--t-micro) var(--ease);
  }
  .glist li:first-child .grow { border-radius: var(--r-lg) var(--r-lg) 0 0; }
  .glist li:last-child .grow { border-radius: 0 0 var(--r-lg) var(--r-lg); }
  .glist li:only-child .grow { border-radius: var(--r-lg); }
  .grow:hover { background: var(--surface-2); }
  .mid { flex: 1; min-width: 0; display: flex; flex-direction: column; }
  .name { font-size: 16px; font-weight: 600; line-height: 1.3; overflow-wrap: anywhere; }
  .who { font-size: 14px; color: var(--ink-2); margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .end { flex: none; display: flex; flex-direction: column; align-items: flex-end; text-align: right; max-width: 45%; }
  .amt { font-size: 16px; font-weight: 600; line-height: 1.3; }
  .what { font-size: 13px; color: var(--ink-2); margin-top: 2px; }
  .quiet { font-size: 14px; color: var(--ink-2); }
  .skeleton { background: var(--surface); border-radius: var(--r-lg); box-shadow: inset 0 0 0 1px var(--card-border); }
  .hero-skel { height: 236px; }
  .list-skel { height: 224px; margin-top: 48px; }
  .v2-pill:disabled { opacity: 0.55; cursor: default; }
  @media (prefers-reduced-motion: reduce) { .grow { transition: none; } }
</style>
