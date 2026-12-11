<script lang="ts">
  import Avatar from './Avatar.svelte';
  import type { SplitMode, SplitResult } from '../../../domain/services/SplitCalculator';
  import { evenPercents, plainNumber, sanitizeDecimal, type SplitForm } from '../expenseForm';
  import { formatMoney } from '../viewModel';

  interface Person {
    pubkey: string;
    /** Shown in the list ("You" for the current user). */
    name: string;
    /** Real name, for avatar initials. */
    avatarName?: string;
  }

  interface Props {
    people: Person[];
    form: SplitForm;
    result: SplitResult;
    totalCents: number;
    currency: string;
    onDone: () => void;
  }

  let { people, form = $bindable(), result, totalCents, currency, onDone }: Props = $props();

  const MODES: Array<{ mode: SplitMode; label: string; hint: string }> = [
    { mode: 'EQUAL', label: 'Equally', hint: 'Everyone ticked pays the same' },
    { mode: 'EXACT', label: 'Exact', hint: 'Type what each person owes' },
    { mode: 'PERCENTAGE', label: '%', hint: 'Percentages must add up to 100' },
    { mode: 'SHARES', label: 'Shares', hint: 'e.g. a couple counts as 2 shares' },
    { mode: 'ADJUSTMENT', label: '+/−', hint: 'Equal split, then add or take away for someone' },
  ];

  const hint = $derived(MODES.find((m) => m.mode === form.mode)!.hint);
  const shareTotal = $derived(people.reduce((s, p) => s + (form.shares[p.pubkey] ?? 0), 0));

  function setMode(mode: SplitMode) {
    if (mode === form.mode) return;
    // Start Exact from whatever the current split works out to, so people only adjust.
    if (mode === 'EXACT' && result.ok && people.every((p) => !form.exact[p.pubkey])) {
      form.exact = Object.fromEntries(people.map((p) => [p.pubkey, result.amounts[p.pubkey] ? plainNumber(result.amounts[p.pubkey]!) : '']));
    }
    if (mode === 'PERCENTAGE' && people.every((p) => !form.percent[p.pubkey])) {
      form.percent = evenPercents(people.map((p) => p.pubkey));
    }
    form.mode = mode;
  }

  function toggle(pubkey: string) {
    form.included = form.included.includes(pubkey) ? form.included.filter((p) => p !== pubkey) : [...form.included, pubkey];
  }

  function step(pubkey: string, by: number) {
    form.shares[pubkey] = Math.max(0, Math.min(99, (form.shares[pubkey] ?? 0) + by));
  }

  function amountFor(pubkey: string): string {
    if (!result.ok) return '';
    const v = result.amounts[pubkey] ?? 0;
    return v > 0 ? formatMoney(v, currency) : '—';
  }
</script>

<div class="scrim" role="presentation" onclick={onDone}></div>
<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="split-title">
  <div class="grabber" aria-hidden="true"></div>
  <header class="top">
    <h2 id="split-title" class="display title">Split {formatMoney(totalCents, currency)}</h2>
    <button class="v2-pill primary done" onclick={onDone}>Done</button>
  </header>

  <div class="seg" role="tablist" aria-label="How to split">
    {#each MODES as m (m.mode)}
      <button role="tab" aria-selected={form.mode === m.mode} class:on={form.mode === m.mode} onclick={() => setMode(m.mode)}>{m.label}</button>
    {/each}
  </div>
  <p class="v2-cap hint">{hint}{form.mode === 'SHARES' && shareTotal > 0 && result.ok ? ` · ${shareTotal} shares` : ''}</p>

  <ul class="people">
    {#each people as p (p.pubkey)}
      {@const included = form.included.includes(p.pubkey)}
      <li class="row" class:out={(form.mode === 'EQUAL' || form.mode === 'ADJUSTMENT') && !included}>
        <Avatar pubkey={p.pubkey} name={p.avatarName ?? p.name} />
        <span class="who">{p.name}</span>

        {#if form.mode === 'EQUAL'}
          <span class="amt">{included ? amountFor(p.pubkey) : 'not included'}</span>
          <button class="check" class:off={!included} role="checkbox" aria-checked={included} aria-label="Include {p.name}" onclick={() => toggle(p.pubkey)}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5L20 7" /></svg>
          </button>
        {:else if form.mode === 'SHARES'}
          <span class="stepper">
            <button aria-label="Fewer shares for {p.name}" onclick={() => step(p.pubkey, -1)} disabled={(form.shares[p.pubkey] ?? 0) === 0}>−</button>
            <span class="count" aria-label="{form.shares[p.pubkey] ?? 0} shares">{form.shares[p.pubkey] ?? 0}</span>
            <button aria-label="More shares for {p.name}" onclick={() => step(p.pubkey, 1)}>+</button>
          </span>
          <span class="amt narrow">{amountFor(p.pubkey)}</span>
        {:else if form.mode === 'EXACT'}
          <label class="field">
            <span class="unit" aria-hidden="true">{formatMoney(0, currency).replace(/[\d.,\s]/g, '')}</span>
            <input
              inputmode="decimal"
              placeholder="0"
              aria-label="Amount for {p.name}"
              value={form.exact[p.pubkey] ?? ''}
              oninput={(e) => (form.exact[p.pubkey] = e.currentTarget.value = sanitizeDecimal(e.currentTarget.value))}
            />
          </label>
        {:else if form.mode === 'PERCENTAGE'}
          <span class="amt narrow">{amountFor(p.pubkey)}</span>
          <label class="field pct">
            <input
              inputmode="decimal"
              placeholder="0"
              aria-label="Percentage for {p.name}"
              value={form.percent[p.pubkey] ?? ''}
              oninput={(e) => (form.percent[p.pubkey] = e.currentTarget.value = sanitizeDecimal(e.currentTarget.value))}
            />
            <span class="unit" aria-hidden="true">%</span>
          </label>
        {:else}
          {#if included}
            <label class="field adj">
              <input
                inputmode="decimal"
                placeholder="+0"
                aria-label="Add or take away for {p.name}, use minus to take away"
                value={form.adjust[p.pubkey] ?? ''}
                oninput={(e) => (form.adjust[p.pubkey] = e.currentTarget.value = sanitizeDecimal(e.currentTarget.value, true))}
              />
            </label>
            <span class="amt narrow">{amountFor(p.pubkey)}</span>
          {:else}
            <span class="amt">not included</span>
          {/if}
          <button class="check" class:off={!included} role="checkbox" aria-checked={included} aria-label="Include {p.name}" onclick={() => toggle(p.pubkey)}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5L20 7" /></svg>
          </button>
        {/if}
      </li>
    {/each}
  </ul>

  <p class="status" class:bad={!result.ok} role="status" aria-live="polite">
    {#if result.ok}
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5L20 7" /></svg>
      Adds up to {formatMoney(totalCents, currency)} exactly
    {:else}
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7v6M12 16.5v.5" /></svg>
      {result.problem}{#if result.remaining}
        · {result.remaining > 0
          ? `${form.mode === 'PERCENTAGE' ? plainNumber(result.remaining) + '%' : formatMoney(result.remaining, currency)} left`
          : `${form.mode === 'PERCENTAGE' ? plainNumber(-result.remaining) + '%' : formatMoney(-result.remaining, currency)} too much`}{/if}
    {/if}
  </p>
</div>

<style>
  .scrim { position: fixed; inset: 0; background: rgba(20, 16, 10, 0.45); z-index: 50; }
  .sheet {
    position: fixed; left: 50%; bottom: 0; transform: translateX(-50%); z-index: 51;
    width: min(100%, 600px); max-height: calc(100dvh - 48px); overflow-y: auto;
    background: var(--surface); border-radius: 28px 28px 0 0;
    padding: 10px 20px calc(20px + var(--safe-bottom));
    display: flex; flex-direction: column;
  }
  .grabber { width: 40px; height: 5px; border-radius: 3px; background: var(--surface-3); margin: 0 auto 10px; flex: none; }
  .top { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  .title { font-size: 28px; line-height: 1.15; }
  .done { flex: none; height: 44px; }
  .seg { display: flex; gap: 4px; padding: 4px; margin-top: 16px; border-radius: 14px; background: var(--surface-2); }
  .seg button {
    flex: 1; min-width: 0; height: 40px; border: 0; border-radius: 10px; background: none;
    font-size: 14px; font-weight: 500; color: var(--ink-2); cursor: pointer;
  }
  .seg button.on { background: var(--surface); color: var(--ink); font-weight: 600; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.12); }
  .hint { margin: 10px 2px 4px; }
  .people { list-style: none; margin: 0; padding: 0; }
  .row { display: flex; align-items: center; gap: 12px; min-height: 64px; padding: 8px 2px; }
  .row + .row { border-top: 1px solid var(--rule); }
  .row.out .who { color: var(--ink-3); }
  .who { flex: 1; min-width: 0; font-size: 16px; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .amt { font-size: 15px; font-weight: 600; text-align: right; color: var(--ink); }
  .amt.narrow { min-width: 72px; }
  .row.out .amt { font-weight: 500; color: var(--ink-3); font-size: 13px; }
  .check {
    width: 44px; height: 44px; border: 0; border-radius: 50%; display: grid; place-items: center; flex: none;
    background: none; cursor: pointer; color: var(--on-accent); position: relative;
  }
  .check::before { content: ''; position: absolute; inset: 10px; border-radius: 50%; background: var(--accent); }
  .check svg { position: relative; }
  .check.off::before { background: transparent; box-shadow: inset 0 0 0 2px var(--surface-3); }
  .check.off svg { visibility: hidden; }
  .stepper { display: inline-flex; align-items: center; gap: 2px; }
  .stepper button {
    width: 40px; height: 40px; border: 0; border-radius: 50%; background: var(--surface-2); color: var(--ink);
    font-size: 20px; line-height: 1; cursor: pointer; display: grid; place-items: center;
  }
  .stepper button:disabled { opacity: 0.45; cursor: default; }
  .count { width: 28px; text-align: center; font-weight: 600; }
  .field {
    display: flex; align-items: center; gap: 4px; height: 44px; padding: 0 12px; border-radius: 12px;
    background: var(--bg); box-shadow: inset 0 0 0 1px var(--rule); width: 132px; flex: none;
  }
  .field:focus-within { box-shadow: inset 0 0 0 2px var(--ring); }
  .field.pct, .field.adj { width: 96px; }
  .field input { flex: 1; min-width: 0; border: 0; background: none; font: inherit; font-size: 16px; font-weight: 600; color: var(--ink); text-align: right; outline: none; }
  .unit { color: var(--ink-3); font-size: 15px; }
  .status {
    display: flex; align-items: center; gap: 10px; margin-top: 12px; padding: 12px 14px; border-radius: 14px;
    background: var(--owed-soft); color: var(--owed); font-size: 14px; font-weight: 600;
  }
  .status.bad { background: var(--owe-soft); color: var(--owe); }
  .status svg { flex: none; }
  button:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
</style>
