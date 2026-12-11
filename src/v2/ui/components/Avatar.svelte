<script lang="ts">
  import { avatarStyleFor, initials } from '../viewModel';

  interface Props {
    pubkey: string;
    name: string;
    size?: 'sm' | 'md';
  }

  let { pubkey, name, size = 'md' }: Props = $props();
</script>

<span class="av {size} {avatarStyleFor(pubkey)}" aria-hidden="true">{initials(name)}</span>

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
  }
  .av.sm {
    width: 28px;
    height: 28px;
    font-size: 12px;
  }
  .c1 { background: var(--av1); }
  .c2 { background: var(--av2); }
  .c3 { background: var(--av3); }
  .c4 { background: var(--av4); }
  .c5 { background: var(--av5); }
  .c6 { background: var(--av6); }
</style>
