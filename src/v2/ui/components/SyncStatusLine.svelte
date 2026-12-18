<script lang="ts">
  import { currentSync, onSyncChange, retryNow, type SyncStatus } from '../../sync/syncRuntime';

  /** Bumped after every local change, so a freshly queued change shows up straight away. */
  let { refreshKey = 0 }: { refreshKey?: number } = $props();

  let status = $state<SyncStatus>('off');
  let online = $state(typeof navigator === 'undefined' ? true : navigator.onLine);
  let unsent = $state(0);

  async function countUnsent() {
    const sync = currentSync();
    unsent = sync ? await sync.unsentCount().catch(() => 0) : 0;
  }

  $effect(() => {
    const up = () => (online = true);
    const down = () => (online = false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    const stop = onSyncChange((s) => {
      status = s;
      void countUnsent();
    });
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
      stop();
    };
  });

  $effect(() => {
    void refreshKey;
    void countUnsent();
  });

  const offline = $derived(!online || status === 'offline');
  /** Online, but no relay has answered for a few rounds. */
  const unreachable = $derived(!offline && status === 'unreachable');
  const changes = $derived(`${unsent} ${unsent === 1 ? 'change' : 'changes'}`);
  const text = $derived(
    offline
      ? unsent > 0
        ? `Offline · ${changes} saved on this phone, will send when you’re back online`
        : 'Offline · changes you make are saved on this phone'
      : unreachable
        ? unsent > 0
          ? `Can’t reach the servers · ${changes} saved on this phone`
          : 'Can’t reach the servers · your changes are saved on this phone'
        : unsent > 0
          ? status === 'syncing'
            ? `Sending ${changes}…`
            : `${changes} waiting to send`
          : '',
  );
</script>

{#if text}
  <div class="sync-line" role="status">
    <span class="dot" class:off={offline || unreachable} aria-hidden="true"></span>
    <span>{text}</span>
    {#if unreachable}
      <button type="button" class="retry" onclick={retryNow}>Retry</button>
    {/if}
  </div>
{/if}

<style>
  .sync-line {
    position: fixed;
    left: 50%;
    transform: translateX(-50%);
    bottom: calc(88px + var(--safe-bottom));
    width: max-content;
    max-width: min(100% - 32px, 560px);
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 14px;
    border-radius: 16px;
    background: var(--nav-bg);
    box-shadow: inset 0 0 0 1px var(--card-border);
    color: var(--ink-2);
    font-size: 13px;
    line-height: 1.35;
    z-index: 19;
  }
  .dot {
    flex: none;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--accent);
  }
  .dot.off { background: var(--ink-3); }
  .retry {
    position: relative;
    flex: none;
    min-height: 32px;
    margin: -4px -6px -4px 4px;
    padding: 0 12px;
    border: 0;
    border-radius: 12px;
    background: none;
    color: var(--accent);
    font: inherit;
    font-weight: 600;
    cursor: pointer;
  }
  /* A 44px tap area without making the pill taller. */
  .retry::after { content: ''; position: absolute; inset: -6px -4px; }
  .retry:focus-visible { outline: 2px solid var(--ring); outline-offset: 1px; }
</style>
