<script lang="ts">
  import Avatar from '../components/Avatar.svelte';
  import GroupIcon from '../components/GroupIcon.svelte';
  import { loadAllGroups, type GroupData } from '../data';
  import { friendBalances, type FriendBalance } from '../activity';
  import { formatMoney, tileStyleFor } from '../viewModel';

  interface Props {
    me: string;
    refreshKey?: number;
    onOpenGroup: (groupId: string) => void;
    onInvite: () => void;
    onSettle: (friend: string, name: string) => void;
  }

  let { me, refreshKey = 0, onOpenGroup, onInvite, onSettle }: Props = $props();

  let groups = $state<GroupData[] | null>(null);
  let failed = $state(false);
  let open = $state<string | null>(null);

  async function load() {
    failed = false;
    try {
      groups = await loadAllGroups();
    } catch (e) {
      console.error('Friends: failed to load', e);
      failed = true;
    }
  }

  $effect(() => {
    void refreshKey;
    load();
  });

  const friends = $derived(groups ? friendBalances(groups, me) : []);
  const owing = $derived(friends.filter((f) => f.net.size > 0));
  const square = $derived(friends.filter((f) => f.net.size === 0));

  /** Largest balance first, for the line under the name. */
  function lines(f: FriendBalance) {
    return [...f.net.entries()].sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
  }
</script>

<main class="v2-page">
  <header class="v2-pagehead">
    <h1 class="display v2-page-title">Friends</h1>
  </header>

  {#if failed}
    <div class="v2-empty" role="alert">
      <p>Couldn’t load your friends.</p>
      <button class="v2-pill quiet" style="flex:none" onclick={load}>Try again</button>
    </div>
  {:else if groups === null}
    <div class="skel" aria-hidden="true"></div>
  {:else if friends.length === 0}
    <div class="v2-empty">
      <span class="v2-tile t2" aria-hidden="true">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c.8-3.5 3.4-5.5 6.5-5.5s5.7 2 6.5 5.5" /><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14.8c1.8.8 3 2.6 3.5 5.2" /></svg>
      </span>
      <p>People you share a group with appear here, with what you owe each other across all your groups.</p>
      <button class="v2-pill primary" style="flex:none" onclick={onInvite}>Invite someone</button>
    </div>
  {:else}
    {#if owing.length}
      <div class="v2-list">
        {#each owing as f (f.pubkey)}
          {@const expanded = open === f.pubkey}
          <div class="friend" class:expanded>
            <button class="v2-row head" aria-expanded={expanded} onclick={() => (open = expanded ? null : f.pubkey)}>
              <Avatar pubkey={f.pubkey} name={f.name} />
              <span class="grow">
                <span class="name">{f.name}</span>
                <span class="meta">{f.groups.length} {f.groups.length === 1 ? 'group' : 'groups'}</span>
              </span>
              <span class="amt">
                {#each lines(f) as [currency, cents] (currency)}
                  <span class="l" class:v2-owed={cents > 0} class:v2-owe={cents < 0}>{cents > 0 ? 'owes you' : 'you owe'}</span>
                  <span class="v" class:v2-owed={cents > 0} class:v2-owe={cents < 0}>{formatMoney(cents, currency)}</span>
                {/each}
              </span>
              <svg class="chev" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
            </button>
            {#if expanded}
              <div class="detail">
                <ul class="breakdown" aria-label="Groups with {f.name}">
                  {#each f.groups as g (`${g.groupId}:${g.currency}`)}
                    <li>
                      <button class="line" onclick={() => onOpenGroup(g.groupId)}>
                        <span class="v2-tile {tileStyleFor(g.groupId)} gicon"><GroupIcon name={g.groupName} size={16} /></span>
                        <span class="gname">{g.groupName}</span>
                        <span class="gamt" class:v2-owed={g.cents > 0} class:v2-owe={g.cents < 0}>
                          <span class="gl">{g.cents > 0 ? 'owes you' : 'you owe'}</span>
                          <span class="gv">{formatMoney(g.cents, g.currency)}</span>
                        </span>
                      </button>
                    </li>
                  {/each}
                </ul>
                <button class="v2-pill primary settle" onclick={() => onSettle(f.pubkey, f.name)}>
                  Settle up with {f.name.split(' ')[0]}
                </button>
              </div>
            {/if}
          </div>
        {/each}
      </div>
    {:else}
      <div class="v2-empty"><p>You’re all square with everyone.</p></div>
    {/if}

    {#if square.length}
      <h2 class="v2-day">Settled up</h2>
      <div class="v2-list">
        {#each square as f (f.pubkey)}
          <div class="v2-row">
            <Avatar pubkey={f.pubkey} name={f.name} />
            <span class="grow"><span class="name">{f.name}</span><span class="meta">{f.sharedGroups} shared {f.sharedGroups === 1 ? 'group' : 'groups'}</span></span>
            <span class="v2-cap">all square</span>
          </div>
        {/each}
      </div>
    {/if}
  {/if}
</main>

<style>
  .friend + .friend { border-top: 1px solid var(--rule); }
  .head { cursor: pointer; color: var(--ink); }
  /* Only with a real mouse: phones keep :hover on the last tapped row, which left it grey. */
  @media (hover: hover) { .head:hover { background: var(--surface-2); } }
  .head:active { background: var(--surface-2); }
  .grow { display: flex; flex-direction: column; }
  .amt { display: flex; flex-direction: column; align-items: flex-end; }
  .chev { color: var(--ink-3); flex: none; transition: transform var(--t-std) var(--ease); }
  .expanded .chev { transform: rotate(180deg); }
  /* Opened friend: their groups in an outlined box, then a full-width Settle button. */
  .detail { padding: 0 16px 16px; }
  .breakdown {
    list-style: none; margin: 0; padding: 0 14px;
    border-radius: var(--r-md, 16px);
    /* Light cards have no border colour (transparent), so the divider colour sits underneath as a fallback. */
    box-shadow: inset 0 0 0 1px var(--card-border), inset 0 0 0 1px var(--rule);
  }
  .breakdown li + li .line { border-top: 1px solid var(--rule); }
  .line {
    width: 100%; display: flex; align-items: center; gap: 12px; padding: 10px 0; min-height: 56px;
    border: 0; background: none; cursor: pointer; color: var(--ink); text-align: left; font: inherit;
  }
  .gicon { width: 32px; height: 32px; }
  .gname { flex: 1; min-width: 0; font-size: 15px; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .gamt { flex: none; display: flex; flex-direction: column; align-items: flex-end; text-align: right; }
  .gl { font-size: 12px; font-weight: 500; }
  .gv { font-size: 15px; font-weight: 600; }
  .settle { width: 100%; height: 48px; flex: none; margin-top: 14px; }
  .skel { height: 200px; background: var(--surface); border-radius: var(--r-lg); box-shadow: inset 0 0 0 1px var(--card-border); }
  @media (prefers-reduced-motion: reduce) { .chev { transition: none; } }
</style>
