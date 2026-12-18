<script lang="ts">
  import { exportCsv, exportFileName, exportJson } from '../../export';
  import { loadAllGroups } from '../data';
  import { messageFor } from '../../userError';
  import { canShareFile, saveFile, shareFile, type SaveFile } from '../../saveFile';

  interface Props {
    me: string;
  }
  let { me }: Props = $props();

  /** One format at a time: saving opens one "Save to" screen per file on Android. */
  let format = $state<'csv' | 'json'>('csv');
  let busy = $state<'save' | 'share' | null>(null);
  let done = $state('');
  let problem = $state('');
  const sharing = canShareFile();

  async function makeFile(): Promise<SaveFile> {
    const data = await loadAllGroups();
    return format === 'csv'
      ? { name: exportFileName('csv'), text: exportCsv(data, me), type: 'text/csv' }
      : { name: exportFileName('json'), text: exportJson(data, me), type: 'application/json' };
  }

  async function run(action: 'save' | 'share') {
    problem = '';
    done = '';
    busy = action;
    try {
      const file = await makeFile();
      if (action === 'save') {
        if ((await saveFile(file)) === 'saved') done = `Saved ${file.name}.`;
      } else {
        await shareFile(file);
      }
    } catch (e) {
      problem = messageFor(e, action === 'save' ? 'Couldn’t save the file. Try again.' : 'Couldn’t share the file. Try again.');
    } finally {
      busy = null;
    }
  }
</script>

<section class="card" aria-labelledby="export-h">
  <h2 id="export-h" class="v2-label">Export my data</h2>
  <p class="v2-cap help">Your own readable copy of every group, made on this phone. Nothing is sent anywhere unless you share it.</p>
  <fieldset class="checks">
    <legend class="v2-sr">File type</legend>
    <label class="check">
      <input type="radio" name="export-format" value="csv" bind:group={format} />
      <span class="grow"><span class="name">CSV</span><span class="v2-cap">Opens in Excel, Google Sheets or Numbers</span></span>
    </label>
    <label class="check">
      <input type="radio" name="export-format" value="json" bind:group={format} />
      <span class="grow"><span class="name">JSON</span><span class="v2-cap">Every detail, including deleted entries, for other apps</span></span>
    </label>
  </fieldset>
  <div class="actions">
    <button class="v2-pill quiet" onclick={() => run('save')} disabled={busy !== null}>
      {#if busy === 'save'}<span class="spinner" aria-hidden="true"></span>{/if}Save
    </button>
    {#if sharing}
      <button class="v2-pill quiet" onclick={() => run('share')} disabled={busy !== null}>
        {#if busy === 'share'}<span class="spinner" aria-hidden="true"></span>{/if}Share
      </button>
    {/if}
  </div>
  {#if done}<p class="v2-cap help" role="status">{done}</p>{/if}
  {#if problem}<p class="v2-cap err" role="alert">{problem}</p>{/if}
</section>

<style>
  .card {
    margin-top: 14px; padding: 18px; background: var(--surface);
    border-radius: var(--r-lg); box-shadow: inset 0 0 0 1px var(--card-border), var(--card-glow);
  }
  .help { margin: 4px 0 0; }
  .err { color: var(--owe); margin: 8px 2px 0; }
  .grow { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .name { font-size: 15px; font-weight: 600; color: var(--ink); }
  .checks { border: 0; margin: 12px 0 0; padding: 0; border-radius: 14px; background: var(--bg); box-shadow: inset 0 0 0 1px var(--rule); overflow: hidden; }
  .check { display: flex; align-items: center; gap: 12px; min-height: 56px; padding: 8px 14px; cursor: pointer; }
  .check + .check { border-top: 1px solid var(--rule); }
  .check input { width: 22px; height: 22px; accent-color: var(--accent); flex: none; }
  /* Without this the unselected radio is drawn light-style: a bright white disc on dark/black. */
  :global(:root[data-theme='dark']) .check input { color-scheme: dark; }
  .actions { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 12px; }
  .actions .v2-pill { display: inline-flex; align-items: center; justify-content: center; gap: 8px; flex: 1; min-width: 120px; }
  .spinner { width: 16px; height: 16px; border-radius: 50%; border: 2px solid currentColor; border-right-color: transparent; animation: spin 0.8s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) { .spinner { animation: none; } }
</style>
