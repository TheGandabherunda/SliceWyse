<script lang="ts">
  import type { Avatar, AvatarBg, AvatarSet } from '../../../domain/value-objects/Avatar';
  import { sameAvatar } from '../../../domain/value-objects/Avatar';
  import { BG_COLORS, BG_ORDER, SET_LABELS, SET_ORDER, optionsFor, showAvatar } from '../avatars/catalog';
  import { initials } from '../viewModel';

  interface Props {
    /** Used for the "Initials" option. */
    name: string;
    value: Avatar | null;
    onchange: (avatar: Avatar | null) => void;
  }

  let { name, value, onchange }: Props = $props();

  // Open on the set the current avatar is from (only when the picker opens, on purpose).
  // svelte-ignore state_referenced_locally
  let set = $state<AvatarSet>(value?.set ?? 'animal');
  // svelte-ignore state_referenced_locally
  let emojiBg = $state<AvatarBg>(value?.set === 'emoji' && value.bg ? value.bg : 'sky');
  const options = $derived(optionsFor(set, emojiBg));

  function pickBg(bg: AvatarBg) {
    emojiBg = bg;
    if (value?.set === 'emoji') onchange({ ...value, bg });
  }

  /** Arrow keys move between tabs, as screen-reader users expect from a tab list. */
  function tabKey(e: KeyboardEvent) {
    const i = SET_ORDER.indexOf(set);
    const next = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : null;
    if (next === null) return;
    e.preventDefault();
    set = SET_ORDER[(next + SET_ORDER.length) % SET_ORDER.length]!;
    (document.getElementById(`avatar-tab-${set}`) as HTMLButtonElement | null)?.focus();
  }
</script>

<div class="picker">
  <div class="tabs" role="tablist" aria-label="Avatar styles" tabindex="-1" onkeydown={tabKey}>
    {#each SET_ORDER as s (s)}
      <button
        id="avatar-tab-{s}"
        role="tab"
        type="button"
        aria-selected={set === s}
        aria-controls="avatar-panel"
        tabindex={set === s ? 0 : -1}
        class:on={set === s}
        onclick={() => (set = s)}>{SET_LABELS[s]}</button>
    {/each}
  </div>

  <div id="avatar-panel" role="tabpanel" aria-labelledby="avatar-tab-{set}">
    <div class="grid" role="radiogroup" aria-label="{SET_LABELS[set]} avatars">
      <button
        type="button"
        role="radio"
        aria-checked={value === null}
        aria-label="Initials"
        class="cell initials"
        class:sel={value === null}
        onclick={() => onchange(null)}>
        <span class="ini">{initials(name || '?')}</span>
        <span class="cap">Initials</span>
      </button>
      {#each options as o (`${o.set}:${o.id}`)}
        {@const s = showAvatar(o)}
        {@const selected = sameAvatar(value, o) || (o.set === 'emoji' && value?.set === 'emoji' && value.id === o.id)}
        {#if s}
          <button
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={s.label}
            class="cell"
            class:sel={selected}
            class:emo={!!s.emoji}
            style={s.bg ? `--emo-light:${BG_COLORS[s.bg].light};--emo-dark:${BG_COLORS[s.bg].dark}` : ''}
            onclick={() => onchange(o)}>
            {#if s.src}<img src={s.src} alt="" draggable="false" />{:else}<span class="glyph">{s.emoji}</span>{/if}
          </button>
        {/if}
      {/each}
    </div>

    {#if set === 'emoji'}
      <div class="bgs" role="radiogroup" aria-label="Background colour">
        {#each BG_ORDER as bg (bg)}
          <button
            type="button"
            role="radio"
            aria-checked={emojiBg === bg}
            aria-label={BG_COLORS[bg].label}
            class="swatch"
            class:sel={emojiBg === bg}
            style="--emo-light:{BG_COLORS[bg].light};--emo-dark:{BG_COLORS[bg].dark}"
            onclick={() => pickBg(bg)}></button>
        {/each}
      </div>
    {/if}
  </div>
</div>

<style>
  .picker { display: flex; flex-direction: column; gap: 14px; }
  .tabs { display: flex; gap: 4px; padding: 4px; border-radius: 18px; background: var(--surface-2); }
  .tabs button {
    flex: 1; min-height: 44px; border: 0; border-radius: 14px; background: none; cursor: pointer;
    font-size: 14px; font-weight: 500; color: var(--ink-2);
  }
  .tabs button.on { background: var(--surface); color: var(--ink); font-weight: 600; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.12), inset 0 0 0 1px var(--card-border); }
  .tabs button:focus-visible, .cell:focus-visible, .swatch:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }

  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(64px, 1fr)); gap: 12px; }
  .cell {
    position: relative; aspect-ratio: 1; min-width: 48px; padding: 0; border: 0; border-radius: 50%;
    background: var(--surface-2); cursor: pointer; overflow: hidden; display: grid; place-items: center;
  }
  .cell img { width: 100%; height: 100%; display: block; }
  .cell.emo { background: var(--emo-light); }
  .glyph { font-size: 30px; line-height: 1; font-family: 'Apple Color Emoji', 'Segoe UI Emoji', 'Noto Color Emoji', sans-serif; }
  /* The ring is drawn outside the circle by box-shadow, so the picture stays clipped round. */
  .cell.sel { box-shadow: 0 0 0 3px var(--surface), 0 0 0 5px var(--accent); }
  .initials { display: flex; flex-direction: column; gap: 2px; justify-content: center; color: var(--ink); }
  .ini { font-size: 18px; font-weight: 600; }
  .cap { font-size: 11px; color: var(--ink-2); }

  .bgs { display: flex; flex-wrap: wrap; gap: 10px; }
  .swatch { width: 44px; height: 44px; border: 0; border-radius: 50%; background: var(--emo-light); cursor: pointer; }
  .swatch.sel { box-shadow: 0 0 0 3px var(--surface), 0 0 0 5px var(--ink); }

  :global([data-theme='dark']) .cell.emo,
  :global([data-theme='dark']) .swatch { background: var(--emo-dark); }
  :global(:root[data-theme='dark'][data-black]) .tabs,
  :global(:root[data-theme='dark'][data-black]) .initials { background: var(--bg); box-shadow: inset 0 0 0 1px var(--card-border); }
  :global(:root[data-theme='dark'][data-black]) .tabs button.on { background: var(--bg); color: var(--accent); box-shadow: inset 0 0 0 1px var(--accent); }
</style>
