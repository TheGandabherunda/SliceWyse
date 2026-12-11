<script lang="ts">
  import BalanceCard from '../components/BalanceCard.svelte';
  import GroupIcon from '../components/GroupIcon.svelte';
  import Avatar from '../components/Avatar.svelte';
  import { loadGroupSummaries, type GroupSummary } from '../data';
  import { formatMoney, overallBalance, tileStyleFor } from '../viewModel';

  interface Props {
    me: string;
    myName: string;
    refreshKey?: number;
    onOpenGroup: (groupId: string) => void;
    onCreateGroup: () => void;
    onSettleUp: () => void;
    onProfile: () => void;
    showInstall?: boolean;
    onInstall?: () => void;
  }

  let { me, myName, refreshKey = 0, onOpenGroup, onCreateGroup, onSettleUp, onProfile, showInstall = false, onInstall }: Props = $props();

  let summaries = $state<GroupSummary[] | null>(null);
  let failed = $state(false);

  async function load() {
    failed = false;
    try {
      summaries = await loadGroupSummaries(me);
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
    <div class="tiles" aria-hidden="true">
      {#each [0, 1, 2, 3] as i (i)}<div class="skeleton tile-skel"></div>{/each}
    </div>
  {:else}
    <BalanceCard lines={balanceLines} {detail}>
      {#snippet actions()}
        <button class="v2-pill primary" onclick={onSettleUp} disabled={balanceLines.length === 0}>Settle up</button>
        <button class="v2-pill quiet" onclick={onCreateGroup}>New group</button>
      {/snippet}
      {#snippet strip()}
        {#if showInstall}
          <button class="strip" onclick={onInstall}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12M7 8l5-5 5 5M5 13v7h14v-7" /></svg>
            <span class="grow">Install SliceWyse on your phone</span>
            <svg class="chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
          </button>
        {/if}
      {/snippet}
    </BalanceCard>

    <div class="v2-section-head">
      <h2 class="v2-label">Groups</h2>
    </div>

    {#if summaries.length === 0}
      <div class="v2-empty">
        <span class="v2-tile t2"><GroupIcon name="trip" /></span>
        <p>Make a group for your flat, a trip or office lunches, then invite people with a link.</p>
        <button class="v2-pill primary" style="flex:none" onclick={onCreateGroup}>Create a group</button>
      </div>
    {:else}
      <div class="tiles">
        {#each summaries as s (s.group.id)}
          {@const top = [...s.net.entries()].sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))[0]}
          <button class="gtile" onclick={() => onOpenGroup(s.group.id)}>
            <span class="head">
              <span class="name">{s.group.name}</span>
              <svg class="chev" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
            </span>
            <span class="v2-tile {tileStyleFor(s.group.id)} icon"><GroupIcon name={s.group.name} /></span>
            <span class="foot">
              {#if top}
                <span class="amt" class:v2-owed={top[1] > 0} class:v2-owe={top[1] < 0}>{formatMoney(top[1], top[0])}</span>
                <span class="v2-cap">{top[1] > 0 ? "you're owed" : 'you owe'}{s.net.size > 1 ? ` · +${s.net.size - 1} more` : ''}</span>
              {:else}
                <span class="amt">Settled</span>
                <span class="v2-cap">{s.expenseCount === 0 ? 'no expenses yet' : 'all square'}</span>
              {/if}
            </span>
          </button>
        {/each}
      </div>
    {/if}
  {/if}
</main>

<style>
  .me { border: 0; background: none; padding: 2px; border-radius: 50%; cursor: pointer; }
  .tiles { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  .gtile {
    background: var(--surface);
    box-shadow: inset 0 0 0 1px var(--card-border);
    border: 0;
    border-radius: var(--r-lg);
    padding: 16px;
    min-height: 164px;
    display: flex;
    flex-direction: column;
    text-align: left;
    cursor: pointer;
    transition: background var(--t-micro) var(--ease);
  }
  .gtile:hover { background: var(--surface-2); }
  .head { display: flex; align-items: flex-start; justify-content: space-between; gap: 6px; }
  .name { font-size: 15px; font-weight: 600; line-height: 1.3; color: var(--ink); overflow-wrap: anywhere; }
  .icon { margin-top: 10px; }
  .foot { margin-top: auto; display: flex; flex-direction: column; padding-top: 12px; }
  .amt { font-size: 20px; font-weight: 600; line-height: 1.2; color: var(--ink); }
  .chev { color: var(--ink-3); flex: none; }
  .strip {
    width: 100%; display: flex; align-items: center; gap: 12px; padding: 14px 20px;
    border: 0; border-top: 1px solid var(--rule); background: none; cursor: pointer;
    font-size: 15px; font-weight: 500; color: var(--ink-2); text-align: left;
  }
  .strip .grow { flex: 1; }
  .strip:hover { background: var(--surface-2); }
  .skeleton { background: var(--surface); border-radius: var(--r-lg); box-shadow: inset 0 0 0 1px var(--card-border); }
  .hero-skel { height: 236px; }
  .tile-skel { height: 164px; }
  .tiles:has(.tile-skel) { margin-top: 48px; }
  .v2-pill:disabled { opacity: 0.55; cursor: default; }
  @media (prefers-reduced-motion: reduce) { .gtile { transition: none; } }
</style>
