<script lang="ts">
  import type { Avatar } from '../../../domain/value-objects/Avatar';
  import { avatarStyleFor, initials } from '../viewModel';
  import { avatarOf } from '../avatars/store.svelte';
  import { BG_COLORS, showAvatar } from '../avatars/catalog';

  interface Props {
    pubkey: string;
    name: string;
    size?: 'sm' | 'md' | 'lg' | 'xl';
    /** Show this avatar instead of the person's saved one (the picker's preview). */
    avatar?: Avatar | null;
  }

  let { pubkey, name, size = 'md', avatar }: Props = $props();

  const chosen = $derived(avatar !== undefined ? avatar : avatarOf(pubkey));
  const shown = $derived(showAvatar(chosen));
  const emojiBg = $derived(shown?.bg ? BG_COLORS[shown.bg] : null);
</script>

{#if shown?.src}
  <span class="av {size} art" aria-hidden="true"><img src={shown.src} alt="" draggable="false" /></span>
{:else if shown?.emoji && emojiBg}
  <span class="av {size} emo" style="--emo-light:{emojiBg.light};--emo-dark:{emojiBg.dark}" aria-hidden="true">{shown.emoji}</span>
{:else}
  <span class="av {size} {avatarStyleFor(pubkey)}" aria-hidden="true">{initials(name)}</span>
{/if}

<style>
  .av {
    width: 40px;
    height: 40px;
    border-radius: 50%;
    display: grid;
    place-items: center;
    font-size: 15px;
    font-weight: 600;
    flex: none;
    color: var(--av-ink);
    overflow: hidden;
  }
  .av.sm { width: 28px; height: 28px; font-size: 12px; }
  .av.lg { width: 56px; height: 56px; font-size: 20px; }
  .av.xl { width: 88px; height: 88px; font-size: 30px; }
  .art img { width: 100%; height: 100%; display: block; }
  .emo {
    background: var(--emo-light);
    font-family: 'Apple Color Emoji', 'Segoe UI Emoji', 'Noto Color Emoji', sans-serif;
    font-size: 22px;
    font-weight: 400;
    line-height: 1;
  }
  .emo.sm { font-size: 15px; }
  .emo.lg { font-size: 30px; }
  .emo.xl { font-size: 48px; }
  :global([data-theme='dark']) .emo { background: var(--emo-dark); }
  .c1 { background: var(--av1); }
  .c2 { background: var(--av2); }
  .c3 { background: var(--av3); }
  .c4 { background: var(--av4); }
  .c5 { background: var(--av5); }
  .c6 { background: var(--av6); }
</style>
