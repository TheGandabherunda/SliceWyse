<script lang="ts">
  import { currentOffer, dismissInstall, onOfferChange, promptInstall, type InstallOffer } from '../../install';

  let offer = $state<InstallOffer>(currentOffer());
  let showSteps = $state(false);
  let busy = $state(false);

  $effect(() => onOfferChange(() => (offer = currentOffer())));

  async function install() {
    if (offer.kind === 'ios') {
      showSteps = !showSteps;
      return;
    }
    busy = true;
    try {
      await promptInstall();
    } finally {
      busy = false;
      offer = currentOffer();
    }
  }
</script>

{#if offer.kind !== 'none'}
  <section class="install" aria-labelledby="install-h" data-testid="install-card">
    <span class="ic" aria-hidden="true">
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="2" width="12" height="20" rx="3" /><path d="M12 7v7M9 11l3 3 3-3M10 18h4" /></svg>
    </span>
    <div class="body">
      <h2 id="install-h" class="t">Install SliceWyse</h2>
      <p class="d">Add it to your home screen. It opens full-screen like any app and works offline. No app store needed.</p>
      {#if showSteps}
        <ol class="steps">
          <li>Tap <b>Share</b>
            <svg class="inline" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12M8 7l4-4 4 4M5 12v8h14v-8" /></svg>
            at the bottom of Safari</li>
          <li>Scroll down and tap <b>Add to Home Screen</b></li>
          <li>Tap <b>Add</b></li>
        </ol>
      {/if}
      <div class="row">
        <button class="v2-pill primary go" onclick={install} disabled={busy} aria-expanded={offer.kind === 'ios' ? showSteps : undefined}>
          {#if offer.kind === 'ios'}{showSteps ? 'Hide steps' : 'Show me how'}{:else}Install app{/if}
        </button>
        <button class="v2-pill quiet go" onclick={() => dismissInstall()}>Not now</button>
      </div>
    </div>
  </section>
{/if}

<style>
  .install {
    display: flex; gap: 14px; align-items: flex-start; margin-top: 12px; padding: 16px;
    background: var(--surface); box-shadow: inset 0 0 0 1px var(--card-border); border-radius: var(--r-lg);
  }
  .ic { flex: none; width: 44px; height: 44px; border-radius: 14px; display: grid; place-items: center; background: var(--accent-soft); color: var(--accent-hover); }
  :global([data-theme='dark']) .ic { color: var(--accent); }
  .body { flex: 1; min-width: 0; }
  .t { margin: 0; font-size: 16px; font-weight: 600; color: var(--ink); letter-spacing: normal; }
  .d { margin: 4px 0 0; font-size: 14px; line-height: 1.45; color: var(--ink-2); }
  .steps { margin: 10px 0 0; padding-left: 20px; font-size: 14px; line-height: 1.6; color: var(--ink-2); }
  .steps b { color: var(--ink); }
  .inline { vertical-align: -3px; margin: 0 2px; }
  .row { display: flex; gap: 8px; margin-top: 12px; flex-wrap: wrap; }
  .go { height: 44px; padding: 0 18px; }
  .go:disabled { opacity: 0.7; cursor: default; }
</style>
