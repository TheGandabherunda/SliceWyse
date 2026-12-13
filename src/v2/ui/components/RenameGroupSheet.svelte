<script lang="ts">
  import { messageFor } from '../../userError';
  import { MAX_GROUP_NAME, renameGroup } from '../../sync/writes';

  interface Props {
    groupId: string;
    currentName: string;
    /** Encrypted groups rename for everyone; older ones only on this phone. */
    shared: boolean;
    onClose: () => void;
    onRenamed: () => void;
  }

  let { groupId, currentName, shared, onClose, onRenamed }: Props = $props();

  // The box starts with the current name; later renames by others don't overwrite what you're typing.
  // svelte-ignore state_referenced_locally
  let name = $state(currentName);
  let saving = $state(false);
  let problem = $state('');
  let input = $state<HTMLInputElement>();

  $effect(() => {
    input?.focus();
    input?.select();
  });

  async function save(e: SubmitEvent) {
    e.preventDefault();
    if (saving) return;
    if (name.trim() === currentName.trim()) {
      onClose();
      return;
    }
    saving = true;
    problem = '';
    try {
      await renameGroup(groupId, name);
      onRenamed();
    } catch (err) {
      problem = messageFor(err, 'Could not rename the group');
      saving = false;
    }
  }

  function onKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') onClose();
  }
</script>

<svelte:window onkeydown={onKeydown} />

<div class="scrim" role="presentation" onclick={onClose}></div>
<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="rename-title">
  <form class="form" onsubmit={save} novalidate>
    <div class="grabber" aria-hidden="true"></div>
    <h2 id="rename-title" class="display title">Rename group</h2>

    <label class="field-label" for="rename-input">Name</label>
    <input
      id="rename-input"
      class="input"
      class:bad={!!problem}
      bind:this={input}
      bind:value={name}
      oninput={() => (problem = '')}
      maxlength={MAX_GROUP_NAME}
      autocomplete="off"
      enterkeyhint="done"
      aria-invalid={!!problem}
      aria-describedby={problem ? 'rename-error' : 'rename-note'}
    />
    {#if problem}<p id="rename-error" class="v2-cap err" role="alert">{problem}</p>{/if}

    <p id="rename-note" class="v2-cap fine">
      {shared ? 'Everyone in the group will see the new name.' : 'This older group only changes on this phone.'}
    </p>
    <div class="row">
      <button class="v2-pill quiet go" type="button" onclick={onClose}>Cancel</button>
      <button class="v2-pill primary go" type="submit" disabled={saving}>
        {#if saving}<span class="spinner" aria-hidden="true"></span>Saving…{:else}Save{/if}
      </button>
    </div>
  </form>
</div>

<style>
  .scrim { position: fixed; inset: 0; background: var(--scrim); z-index: 50; }
  .sheet {
    position: fixed; left: 50%; bottom: 0; transform: translateX(-50%); z-index: 51;
    width: min(100%, 600px); background: var(--surface); border-radius: 28px 28px 0 0;
    padding: 10px 20px calc(24px + var(--safe-bottom));
  }
  .form { display: flex; flex-direction: column; }
  .grabber { width: 40px; height: 5px; border-radius: 3px; background: var(--surface-3); margin: 0 auto 10px; }
  .title { font-size: 28px; line-height: 1.15; margin: 0 0 12px; }
  .field-label { font-size: 13px; font-weight: 600; color: var(--ink-2); margin: 12px 4px 6px; }
  .input {
    height: 52px; padding: 0 16px; border-radius: 14px; border: 0; background: var(--bg);
    box-shadow: inset 0 0 0 1px var(--rule); font: inherit; font-size: 17px; color: var(--ink); outline: none;
  }
  .input:focus { box-shadow: inset 0 0 0 2px var(--ring); }
  .input.bad { box-shadow: inset 0 0 0 2px var(--owe); }
  .err { color: var(--owe); margin: 6px 4px 0; }
  .fine { margin: 14px 4px 0; }
  .row { display: flex; gap: 10px; margin-top: 16px; }
  .go { flex: 1; height: 54px; border-radius: 27px; }
  .go:disabled { opacity: 0.7; cursor: default; }
  .spinner { width: 18px; height: 18px; border-radius: 50%; border: 2px solid currentColor; border-right-color: transparent; animation: spin 0.8s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) { .spinner { animation: none; } }
</style>
