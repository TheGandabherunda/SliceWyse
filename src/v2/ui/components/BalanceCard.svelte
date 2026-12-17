<script lang="ts">
  import type { Snippet } from 'svelte';
  import { formatMoney } from '../viewModel';

  interface Props {
    /** Per-currency net, minor units. Positive = you're owed. Largest first. */
    lines: Array<{ currency: string; net: number }>;
    /** Optional detail under the big number, e.g. "₹1,030 to Karan · ₹810 to Aditi". */
    detail?: string;
    size?: 'xl' | 'lg';
    actions?: Snippet;
    strip?: Snippet;
  }

  let { lines, detail, size = 'xl', actions, strip }: Props = $props();

  const primary = $derived(lines[0]);
  const others = $derived(lines.slice(1));
  const label = $derived(
    !primary ? 'All settled up' : primary.net > 0 ? "Overall, you're owed" : 'Overall, you owe',
  );
</script>

<section class="card" aria-label="Your balance">
  <div class="hero">
    <span class="label">{size === 'lg' && primary ? (primary.net > 0 ? "You're owed" : 'You owe') : label}</span>
    {#if primary}
      <div class="display amount {size}" class:owed={primary.net > 0} class:owe={primary.net < 0}>
        {formatMoney(primary.net, primary.currency)}
      </div>
    {:else}
      <div class="display amount {size} settled">Nothing owed</div>
    {/if}
    {#if detail}
      <p class="cap">{detail}</p>
    {/if}
    {#each others as line (line.currency)}
      <p class="cap other">
        <span class:owed={line.net > 0} class:owe={line.net < 0}>{formatMoney(line.net, line.currency)}</span>
        {line.net > 0 ? "you're owed" : 'you owe'} in {line.currency}
      </p>
    {/each}
    {#if actions}
      <div class="actions">{@render actions()}</div>
    {/if}
  </div>
  {#if strip}
    {@render strip()}
  {/if}
</section>

<style>
  .card {
    background: var(--surface);
    border-radius: var(--r-lg);
    box-shadow: inset 0 0 0 1px var(--card-border), var(--card-glow);
    overflow: hidden;
  }
  .hero { padding: 20px; }
  .label { font-size: 15px; font-weight: 600; color: var(--ink); }
  .amount { margin-top: 10px; }
  .amount.xl { font-size: 56px; line-height: 1.05; }
  .amount.lg { font-size: 40px; line-height: 1.1; }
  .amount.settled { font-size: 40px; color: var(--ink-2); }
  .cap { margin: 4px 0 0; font-size: 13px; font-weight: 500; color: var(--ink-3); }
  .other { margin-top: 6px; }
  .other span { font-weight: 600; }
  .owed { color: var(--owed); }
  .owe { color: var(--owe); }
  .actions { display: flex; gap: 10px; margin-top: 20px; }
</style>
