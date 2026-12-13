<script lang="ts">
  import { messageFor } from '../../userError';
  import { createGroup } from '../../sync/writes';

  interface Props {
    onClose: () => void;
    onCreated: (groupId: string) => void;
  }

  let { onClose, onCreated }: Props = $props();

  const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD', 'AUD', 'CAD', 'JPY'];
  const guess = (() => {
    const region = (navigator.language.split('-')[1] ?? '').toUpperCase();
    const byRegion: Record<string, string> = { IN: 'INR', US: 'USD', GB: 'GBP', AE: 'AED', SG: 'SGD', AU: 'AUD', CA: 'CAD', JP: 'JPY' };
    return byRegion[region] ?? (['DE', 'FR', 'ES', 'IT', 'NL', 'IE', 'PT', 'AT', 'BE', 'FI'].includes(region) ? 'EUR' : 'INR');
  })();

  let name = $state('');
  let currency = $state(guess);
  let saving = $state(false);
  let problem = $state('');

  async function create(e: SubmitEvent) {
    e.preventDefault();
    if (saving) return;
    if (!name.trim()) {
      problem = 'Give the group a name';
      return;
    }
    saving = true;
    problem = '';
    try {
      onCreated(await createGroup(name, currency));
    } catch (err) {
      problem = messageFor(err, 'Could not create the group');
      saving = false;
    }
  }

  function onKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') onClose();
  }
</script>

<svelte:window onkeydown={onKeydown} />

<div class="scrim" role="presentation" onclick={onClose}></div>
<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="new-group-title">
<form class="form" onsubmit={create} novalidate>
  <div class="grabber" aria-hidden="true"></div>
  <h2 id="new-group-title" class="display title">New group</h2>

  <label class="field-label" for="group-name">Name</label>
  <input
    id="group-name"
    class="input"
    class:bad={!!problem}
    bind:value={name}
    placeholder="Flat, trip, office lunches…"
    maxlength="60"
    autocomplete="off"
    aria-invalid={!!problem}
    aria-describedby={problem ? 'group-error' : undefined}
  />
  {#if problem}<p id="group-error" class="v2-cap err" role="alert">{problem}</p>{/if}

  <label class="field-label" for="group-currency">Currency</label>
  <select id="group-currency" class="input" bind:value={currency}>
    {#each CURRENCIES as c (c)}<option value={c}>{c}</option>{/each}
  </select>

  <p class="v2-cap fine">Only people you invite can see this group. Everything is encrypted on your phone.</p>
  <button class="v2-pill primary go" type="submit" disabled={saving}>
    {#if saving}<span class="spinner" aria-hidden="true"></span>Creating…{:else}Create group{/if}
  </button>
</form>
</div>

<style>
  .scrim { position: fixed; inset: 0; background: var(--scrim); z-index: 50; }
  .sheet {
    position: fixed; left: 50%; bottom: 0; transform: translateX(-50%); z-index: 51;
    width: min(100%, 600px); background: var(--surface); border-radius: 28px 28px 0 0;
    padding: 10px 20px calc(24px + var(--safe-bottom));
  }
  .form { display: flex; flex-direction: column; }
  .grabber { width: 40px; height: 5px; border-radius: 3px; background: var(--surface-3); margin: 0 auto 10px; }
  .title { font-size: 28px; line-height: 1.15; margin: 0 0 12px; }
  .field-label { font-size: 13px; font-weight: 600; color: var(--ink-2); margin: 12px 4px 6px; }
  .input {
    height: 52px; padding: 0 16px; border-radius: 14px; border: 0; background: var(--bg);
    box-shadow: inset 0 0 0 1px var(--rule); font: inherit; font-size: 17px; color: var(--ink); outline: none;
  }
  .input:focus { box-shadow: inset 0 0 0 2px var(--ring); }
  .input.bad { box-shadow: inset 0 0 0 2px var(--owe); }
  .err { color: var(--owe); margin: 6px 4px 0; }
  .fine { margin: 14px 4px 0; }
  .go { margin-top: 16px; width: 100%; height: 54px; border-radius: 27px; flex: none; }
  .go:disabled { opacity: 0.7; cursor: default; }
  .spinner { width: 18px; height: 18px; border-radius: 50%; border: 2px solid currentColor; border-right-color: transparent; animation: spin 0.8s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) { .spinner { animation: none; } }
</style>
