<script lang="ts">
  import type { Tab } from '../viewModel';

  interface Props {
    active: Tab;
    onNavigate: (tab: Tab) => void;
    onAdd: () => void;
    addLabel?: string;
    activityDot?: boolean;
  }

  let { active, onNavigate, onAdd, addLabel = 'Add expense', activityDot = false }: Props = $props();
</script>

<!-- Icons only. The 4 places live in the bar; Add is a separate button so it never reads as a tab. -->
<div class="dock">
  <nav class="navbar" aria-label="Main">
    <button class="nav" class:on={active === 'home'} aria-label="Home" aria-current={active === 'home' ? 'page' : undefined} onclick={() => onNavigate('home')}>
      {#if active === 'home'}
        <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M11.4 3.2a1 1 0 0 1 1.2 0l8 6.2a1 1 0 0 1 .4.8V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1v-9.8a1 1 0 0 1 .4-.8z" /></svg>
      {:else}
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z" /></svg>
      {/if}
    </button>
    <button class="nav" class:on={active === 'friends'} aria-label="Friends" aria-current={active === 'friends' ? 'page' : undefined} onclick={() => onNavigate('friends')}>
      <svg width="24" height="24" viewBox="0 0 24 24" fill={active === 'friends' ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c.8-3.5 3.4-5.5 6.5-5.5s5.7 2 6.5 5.5" /><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14.8c1.8.8 3 2.6 3.5 5.2" fill="none" /></svg>
    </button>
    <button class="nav" class:on={active === 'activity'} aria-label={activityDot ? 'Activity, new updates' : 'Activity'} aria-current={active === 'activity' ? 'page' : undefined} onclick={() => onNavigate('activity')}>
      <span class:dot={activityDot}>
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width={active === 'activity' ? 2.6 : 2} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12h4l3-8 4 16 3-8h4" /></svg>
      </span>
    </button>
    <button class="nav" class:on={active === 'you'} aria-label="You" aria-current={active === 'you' ? 'page' : undefined} onclick={() => onNavigate('you')}>
      <svg width="24" height="24" viewBox="0 0 24 24" fill={active === 'you' ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="8" r="4" /><path d="M4 21c1-4 4.5-6 8-6s7 2 8 6" /></svg>
    </button>
  </nav>
  <button class="fab" aria-label={addLabel} onclick={onAdd}>
    <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
  </button>
</div>

<style>
  .dock {
    position: fixed;
    left: 50%;
    transform: translateX(-50%);
    bottom: calc(16px + var(--safe-bottom));
    width: min(100% - 32px, 560px);
    display: flex;
    align-items: center;
    gap: 10px;
    z-index: 20;
  }
  .navbar {
    flex: 1;
    height: 60px;
    padding: 6px;
    border-radius: 30px;
    background: var(--nav-bg);
    box-shadow: inset 0 0 0 1px var(--card-border), 0 6px 20px rgba(40, 30, 20, 0.1);
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .nav {
    flex: 1;
    height: 48px;
    border: 0;
    background: none;
    display: grid;
    place-items: center;
    color: var(--ink-3);
    border-radius: 24px;
    cursor: pointer;
    transition: background var(--t-std) var(--ease), color var(--t-std) var(--ease);
  }
  .nav:hover { color: var(--ink); }
  .nav.on {
    background: var(--nav-active);
    color: var(--nav-active-ink);
  }
  .nav:focus-visible, .fab:focus-visible {
    outline: 2px solid var(--ring);
    outline-offset: 2px;
  }
  .dot { position: relative; display: block; }
  .dot::after {
    content: '';
    position: absolute;
    top: -1px;
    right: -2px;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--accent);
    box-shadow: 0 0 0 2px var(--nav-bg);
  }
  .fab {
    flex: none;
    width: 60px;
    height: 60px;
    border: 0;
    border-radius: 50%;
    background: var(--accent);
    color: var(--on-accent);
    display: grid;
    place-items: center;
    cursor: pointer;
    box-shadow: var(--fab-shadow);
    transition: background var(--t-micro) var(--ease);
  }
  .fab:hover { background: var(--accent-hover); }
  :global([data-theme='dark']) .navbar {
    box-shadow: inset 0 0 0 1px var(--card-border), 0 8px 24px rgba(0, 0, 0, 0.55);
  }
  @media (prefers-reduced-motion: reduce) {
    .nav, .fab { transition: none; }
  }
</style>
