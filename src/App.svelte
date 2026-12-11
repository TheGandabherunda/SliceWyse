<script lang="ts">
  import { onMount } from 'svelte';
  import { identityService } from './infrastructure/identity/IdentityService';
  import Welcome from './v2/ui/screens/Welcome.svelte';
  import AppShell from './v2/ui/AppShell.svelte';
  import JoinGroupModal from './ui/components/JoinGroupModal.svelte';

  let hasIdentity = $state<boolean | null>(null);
  let me = $state<{ pubkey: string; name: string } | null>(null);
  let shellKey = $state(0);

  let joinParams = $state<{ groupId: string; invKeyHex: string } | null>(null);

  function checkHashRoute() {
    const hash = window.location.hash;
    // New invite links (#/join/<code>) open the new Join screen; only old ?groupId= links come here.
    if (hash.startsWith('#/join?')) {
      const queryStr = hash.split('?')[1];
      if (queryStr) {
        const params = new URLSearchParams(queryStr);
        const groupId = params.get('groupId');
        const invKey = params.get('invKey');
        if (groupId && invKey) {
          joinParams = { groupId, invKeyHex: invKey };
        }
      }
    }
  }

  async function checkIdentity() {
    const identity = await identityService.getCurrentIdentity();
    hasIdentity = Boolean(identity);
    me = identity ? { pubkey: identity.pubkey, name: identity.displayName } : null;
  }

  onMount(() => {
    void checkIdentity();
    checkHashRoute();

    window.addEventListener('hashchange', checkHashRoute);
    return () => {
      window.removeEventListener('hashchange', checkHashRoute);
    };
  });

  function handleJoined(_groupId: string) {
    joinParams = null;
    window.location.hash = '';
    shellKey++;
  }

  function handleCancelJoin() {
    joinParams = null;
    window.location.hash = '';
  }
</script>

{#if hasIdentity === null}
  <div class="loading-screen">
    <div class="spinner"></div>
  </div>
{:else if !hasIdentity}
  <!-- An invite link (#/join/…) opened here stays in the address, so the Join screen opens next. -->
  <Welcome onDone={checkIdentity} />
{:else if me}
  {#key shellKey}
    <AppShell me={me.pubkey} myName={me.name} />
  {/key}

  {#if joinParams}
    <JoinGroupModal
      groupId={joinParams.groupId}
      invKeyHex={joinParams.invKeyHex}
      onJoined={handleJoined}
      onCancel={handleCancelJoin}
    />
  {/if}
{/if}

<style>
  .loading-screen {
    min-height: 100vh;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .spinner {
    width: 40px;
    height: 40px;
    border: 3px solid rgba(255, 255, 255, 0.1);
    border-radius: 50%;
    border-top-color: var(--accent-primary);
    animation: spin 0.8s linear infinite;
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
</style>
