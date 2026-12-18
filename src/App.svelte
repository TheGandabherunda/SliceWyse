<script lang="ts">
  import { onMount } from 'svelte';
  import { identityService } from './infrastructure/identity/IdentityService';
  import Welcome from './v2/ui/screens/Welcome.svelte';
  import AppShell from './v2/ui/AppShell.svelte';
  import { setMyAvatar } from './v2/ui/avatars/store.svelte';

  let hasIdentity = $state<boolean | null>(null);
  let me = $state<{ pubkey: string; name: string } | null>(null);
  /** Which part of the first screen to show after signing out (Settings → Restore opens its form). */
  let welcomeStart = $state<'welcome' | 'restore'>('welcome');

  function signedOut(then: 'welcome' | 'restore') {
    welcomeStart = then;
    hasIdentity = false;
    me = null;
  }

  async function checkIdentity() {
    const identity = await identityService.getCurrentIdentity();
    hasIdentity = Boolean(identity);
    me = identity ? { pubkey: identity.pubkey, name: identity.displayName } : null;
    if (identity) setMyAvatar(identity.pubkey, identity.avatar ?? null);
  }

  onMount(() => {
    void checkIdentity();
  });
</script>

{#if hasIdentity === null}
  <div class="loading" aria-busy="true" aria-label="Loading SliceWyse"><span class="spinner"></span></div>
{:else if !hasIdentity}
  <!-- An invite link (#/j/… or #/join/…) opened here stays in the address, so the Join screen opens next. -->
  <Welcome onDone={checkIdentity} start={welcomeStart} />
{:else if me}
  {#key me.pubkey}
    <AppShell me={me.pubkey} myName={me.name} onSignedOut={signedOut} />
  {/key}
{/if}

<style>
  .loading {
    min-height: 100dvh;
    display: grid;
    place-items: center;
    background: var(--bg);
  }

  .spinner {
    width: 32px;
    height: 32px;
    border: 3px solid var(--surface-2);
    border-top-color: var(--accent);
    border-radius: 50%;
    animation: spin 0.8s linear infinite;
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .spinner {
      animation: none;
    }
  }
</style>
