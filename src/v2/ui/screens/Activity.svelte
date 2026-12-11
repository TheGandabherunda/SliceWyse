<script lang="ts">
  import Avatar from '../components/Avatar.svelte';
  import { loadAllGroups, nameIn, type GroupData } from '../data';
  import { buildActivity, type ActivityItem } from '../activity';
  import { formatMoney, groupByDay } from '../viewModel';

  interface Props {
    me: string;
    refreshKey?: number;
    /** Items after this time, made by someone else, are marked new. */
    seenAt: number;
    onOpenGroup: (groupId: string) => void;
  }

  let { me, refreshKey = 0, seenAt, onOpenGroup }: Props = $props();

  let groups = $state<GroupData[] | null>(null);
  let failed = $state(false);

  async function load() {
    failed = false;
    try {
      groups = await loadAllGroups();
    } catch (e) {
      console.error('Activity: failed to load', e);
      failed = true;
    }
  }

  $effect(() => {
    void refreshKey;
    load();
  });

  const items = $derived(groups ? buildActivity(groups, me) : []);
  const sections = $derived(groupByDay(items));
  const groupById = $derived(new Map((groups ?? []).map((g) => [g.group.id, g.group])));

  function who(item: ActivityItem, pubkey: string): string {
    const g = groupById.get(item.groupId);
    return g ? nameIn(g, pubkey, me) : `${pubkey.slice(0, 6)}…`;
  }

  /** Full name for avatar initials (never "You"). */
  function realName(item: ActivityItem, pubkey: string): string {
    return groupById.get(item.groupId)?.getMember(pubkey)?.displayName ?? who(item, pubkey);
  }

  function headline(item: ActivityItem): string {
    const by = who(item, item.by);
    switch (item.kind) {
      case 'expense':
        return `${by} added “${item.title}”`;
      case 'settlement': {
        const payer = who(item, item.payer);
        const payee = who(item, item.payee);
        return `${payer} paid ${payee === 'You' ? 'you' : payee}`;
      }
      case 'joined':
        return by === 'You' ? 'You joined' : `${by} joined`;
    }
  }
</script>

<main class="v2-page">
  <header class="v2-pagehead">
    <h1 class="display v2-page-title">Activity</h1>
  </header>

  {#if failed}
    <div class="v2-empty" role="alert">
      <p>Couldn’t load activity.</p>
      <button class="v2-pill quiet" style="flex:none" onclick={load}>Try again</button>
    </div>
  {:else if groups === null}
    <div class="skel" aria-hidden="true"></div>
    <div class="skel" aria-hidden="true"></div>
  {:else if items.length === 0}
    <div class="v2-empty">
      <span class="v2-tile t3" aria-hidden="true">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12h4l3-8 4 16 3-8h4" /></svg>
      </span>
      <p>Nothing yet. Expenses, settle-ups and people joining your groups show up here.</p>
    </div>
  {:else}
    {#each sections as section (section.label)}
      <h2 class="v2-day">{section.label}</h2>
      <div class="v2-list">
        {#each section.items as item (item.id)}
          {@const isNew = item.by !== me && item.date > seenAt}
          <button class="v2-row item" onclick={() => onOpenGroup(item.groupId)}>
            <span class="who">
              <Avatar pubkey={item.by} name={realName(item, item.by)} />
              {#if isNew}<span class="dot" aria-label="New"></span>{/if}
            </span>
            <span class="grow">
              <span class="name">{headline(item)}</span>
              <span class="meta">
                <b>{item.groupName}</b>
                {#if item.kind === 'expense'} · {formatMoney(item.cents, item.currency)}{/if}
              </span>
            </span>
            <span class="amt">
              {#if item.kind === 'expense'}
                {#if item.impact.kind === 'lent'}
                  <span class="v v2-owed">{formatMoney(item.impact.cents, item.currency)}</span><span class="l v2-owed">you lent</span>
                {:else if item.impact.kind === 'borrowed'}
                  <span class="v v2-owe">{formatMoney(item.impact.cents, item.currency)}</span><span class="l v2-owe">you owe</span>
                {:else if item.impact.kind === 'not-involved'}
                  <span class="l v2-cap">not involved</span>
                {/if}
              {:else if item.kind === 'settlement'}
                <span class="v" class:v2-owed={item.payee === me} class:v2-owe={item.payer === me}>{formatMoney(item.cents, item.currency)}</span>
              {/if}
            </span>
          </button>
        {/each}
      </div>
    {/each}
  {/if}
</main>

<style>
  .item { cursor: pointer; color: var(--ink); }
  .item:hover { background: var(--surface-2); }
  .grow { display: flex; flex-direction: column; }
  /* Titles are the point of this screen: allow two lines instead of cutting them short. */
  .item .name {
    white-space: normal; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2;
    -webkit-box-orient: vertical; overflow: hidden; line-height: 1.35;
  }
  .meta b { font-weight: 500; color: var(--ink-2); }
  .amt { display: flex; flex-direction: column; align-items: flex-end; }
  .who { position: relative; flex: none; }
  .dot {
    position: absolute; top: -1px; right: -1px; width: 10px; height: 10px; border-radius: 50%;
    background: var(--accent); box-shadow: 0 0 0 2px var(--surface);
  }
  .skel { height: 160px; margin-top: 16px; background: var(--surface); border-radius: var(--r-lg); box-shadow: inset 0 0 0 1px var(--card-border); }
</style>
