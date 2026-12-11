<script lang="ts">
  interface Props {
    name: string;
    size?: number;
  }

  let { name, size = 22 }: Props = $props();

  type Kind = 'home' | 'trip' | 'food' | 'place';
  const kind = $derived.by((): Kind => {
    const n = name.toLowerCase();
    if (/flat|home|house|room|rent|apartment|pg\b/.test(n)) return 'home';
    if (/trip|goa|travel|vacation|holiday|beach|tour/.test(n)) return 'trip';
    if (/lunch|dinner|food|office|coffee|meal|party/.test(n)) return 'food';
    return 'place';
  });
</script>

<svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  {#if kind === 'home'}
    <path d="M2 20h20M5 20V10l7-6 7 6v10" /><path d="M10 20v-5h4v5" />
  {:else if kind === 'trip'}
    <rect x="3" y="7" width="18" height="13" rx="2" /><path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2M3 13h18" />
  {:else if kind === 'food'}
    <path d="M4 11h16M6 11V8a6 6 0 0 1 12 0v3M5 11l1.5 9h11l1.5-9" />
  {:else}
    <path d="M12 21s-7-4.5-7-11a7 7 0 0 1 14 0c0 6.5-7 11-7 11z" /><circle cx="12" cy="10" r="2.5" />
  {/if}
</svg>
