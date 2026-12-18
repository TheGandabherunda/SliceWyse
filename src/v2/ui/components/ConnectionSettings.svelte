<script lang="ts">
  import { currentRelays, retryNow, setRelays } from '../../sync/syncRuntime';
  import { DEFAULT_RELAYS, addRelay, relayHealth, removeRelay, type RelayStatus } from '../../sync/relays';

  let relays = $state<string[]>(currentRelays());
  let draft = $state('');
  let problem = $state('');
  let saved = $state('');
  /** Bumped whenever a relay answers or fails, so the statuses refresh. */
  let tick = $state(0);

  $effect(() => relayHealth.onChange(() => (tick += 1)));

  const isDefault = $derived(relays.length === DEFAULT_RELAYS.length && relays.every((u, i) => u === DEFAULT_RELAYS[i]));

  function statusOf(url: string): RelayStatus {
    void tick;
    return relayHealth.status(url);
  }
  const LABEL: Record<RelayStatus, string> = {
    unknown: 'Checking…',
    working: 'Working',
    slow: 'Slow',
    unreachable: 'Can’t reach',
  };

  function apply(list: string[], message: string) {
    try {
      setRelays(list);
      relays = currentRelays();
      problem = '';
      saved = message;
    } catch {
      problem = 'Couldn’t save that. Try again.';
    }
  }

  function add(e: SubmitEvent) {
    e.preventDefault();
    const r = addRelay(relays, draft);
    if (!r.ok) {
      problem = r.problem;
      saved = '';
      return;
    }
    draft = '';
    apply(r.list, 'Added. Your groups will start using it.');
  }

  function remove(url: string) {
    const r = removeRelay(relays, url);
    if (!r.ok) {
      problem = r.problem;
      saved = '';
      return;
    }
    apply(r.list, 'Removed.');
  }

  function reset() {
    apply([...DEFAULT_RELAYS], 'Back to the standard relays.');
  }

  const host = (url: string) => url.replace(/^wss:\/\//, '');
</script>

<section class="card" aria-labelledby="conn-h">
  <h2 id="conn-h" class="v2-label">Connection</h2>
  <p class="v2-cap help">
    Relays pass your groups’ encrypted messages between phones. They can’t read them. If one stops working, your groups move to the others by themselves.
  </p>

  <ul class="relays" aria-label="Relays">
    {#each relays as url (url)}
      {@const s = statusOf(url)}
      <li class="relay">
        <span class="dot {s}" aria-hidden="true"></span>
        <span class="grow">
          <span class="host">{host(url)}</span>
          <span class="v2-cap state {s}">{LABEL[s]}</span>
        </span>
        <button
          type="button"
          class="remove"
          aria-label="Remove {host(url)}"
          disabled={relays.length <= 2}
          onclick={() => remove(url)}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      </li>
    {/each}
  </ul>

  <form class="add" onsubmit={add} novalidate>
    <label class="field-label" for="relay-add">Add a relay</label>
    <div class="add-row">
      <input
        id="relay-add"
        class="input"
        type="text"
        inputmode="url"
        autocapitalize="off"
        autocomplete="off"
        spellcheck="false"
        placeholder="relay.example.com"
        bind:value={draft}
        aria-invalid={problem ? 'true' : undefined}
        aria-describedby={problem ? 'relay-err' : undefined} />
      <button class="v2-pill quiet add-btn" type="submit" disabled={!draft.trim()}>Add</button>
    </div>
  </form>

  {#if problem}<p id="relay-err" class="v2-cap err" role="alert">{problem}</p>{/if}
  {#if saved}<p class="v2-cap help" role="status">{saved}</p>{/if}

  <div class="actions">
    <button class="v2-pill quiet" type="button" onclick={retryNow}>Check now</button>
    {#if !isDefault}<button class="v2-pill quiet" type="button" onclick={reset}>Use standard relays</button>{/if}
  </div>
</section>

<style>
  .card {
    margin-top: 14px; padding: 18px; background: var(--surface);
    border-radius: var(--r-lg); box-shadow: inset 0 0 0 1px var(--card-border), var(--card-glow);
  }
  .help { margin: 4px 0 0; }
  .err { color: var(--owe); margin: 6px 2px 0; }
  .relays {
    list-style: none; margin: 12px 0 0; padding: 0; border-radius: 14px; background: var(--bg);
    box-shadow: inset 0 0 0 1px var(--rule); overflow: hidden;
  }
  .relay { display: flex; align-items: center; gap: 12px; min-height: 56px; padding: 6px 6px 6px 14px; }
  .relay + .relay { border-top: 1px solid var(--rule); }
  .grow { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .host { font-size: 15px; font-weight: 600; color: var(--ink); overflow-wrap: anywhere; }
  .dot { flex: none; width: 10px; height: 10px; border-radius: 50%; background: var(--ink-3); }
  .dot.working { background: var(--owed); }
  .dot.slow { background: var(--warn); }
  .state.slow { color: var(--warn); }
  .dot.unreachable { background: var(--owe); }
  .state.unreachable { color: var(--owe); }
  .remove {
    flex: none; width: 44px; height: 44px; display: grid; place-items: center; border: 0; border-radius: 12px;
    background: none; color: var(--ink-2); cursor: pointer;
  }
  .remove:hover:not(:disabled) { background: var(--surface-2); color: var(--ink); }
  .remove:disabled { opacity: 0.35; cursor: default; }
  .remove:focus-visible { outline: 2px solid var(--ring); outline-offset: 1px; }
  .field-label { display: block; font-size: 13px; font-weight: 600; color: var(--ink-2); margin: 14px 2px 6px; }
  .add-row { display: flex; gap: 10px; }
  .input {
    flex: 1; min-width: 0; height: 50px; padding: 0 14px; border-radius: 14px; border: 0; background: var(--bg);
    box-shadow: inset 0 0 0 1px var(--rule); font: inherit; font-size: 16px; color: var(--ink); outline: none;
  }
  .input:focus { box-shadow: inset 0 0 0 2px var(--ring); }
  .input[aria-invalid='true'] { box-shadow: inset 0 0 0 2px var(--owe); }
  .add-btn { flex: none; height: 50px; padding: 0 20px; }
  .add-btn:disabled { opacity: 0.6; cursor: default; }
  .actions { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 14px; }
</style>
