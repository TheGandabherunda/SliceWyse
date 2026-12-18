<script lang="ts">
  import { exportCsv, exportFileName, exportJson } from '../../export';
  import { loadAllGroups } from '../data';
  import { messageFor } from '../../userError';

  interface Props {
    me: string;
  }
  let { me }: Props = $props();

  let wantCsv = $state(true);
  let wantJson = $state(false);
  let exporting = $state(false);
  let exported = $state('');
  let problem = $state('');

  function download(text: string, name: string, type: string) {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function exportData() {
    problem = '';
    exported = '';
    exporting = true;
    try {
      const data = await loadAllGroups();
      const files: string[] = [];
      if (wantCsv) {
        const name = exportFileName('csv');
        download(exportCsv(data, me), name, 'text/csv;charset=utf-8');
        files.push(name);
      }
      if (wantJson) {
        const name = exportFileName('json');
        download(exportJson(data, me), name, 'application/json');
        files.push(name);
      }
      exported = `Saved ${files.join(' and ')}.`;
    } catch (e) {
      problem = messageFor(e, 'Couldn’t export your data. Try again.');
    } finally {
      exporting = false;
    }
  }
</script>

<section class="card" aria-labelledby="export-h">
  <h2 id="export-h" class="v2-label">Export my data</h2>
  <p class="v2-cap help">Your own readable copy of every group, made on this phone. Nothing is sent anywhere.</p>
  <fieldset class="checks">
    <legend class="v2-sr">What to export</legend>
    <label class="check">
      <input type="checkbox" bind:checked={wantCsv} />
      <span class="grow"><span class="name">Spreadsheet</span><span class="v2-cap">Opens in Excel, Google Sheets or Numbers</span></span>
    </label>
    <label class="check">
      <input type="checkbox" bind:checked={wantJson} />
      <span class="grow"><span class="name">Full copy</span><span class="v2-cap">Everything, for importing later</span></span>
    </label>
  </fieldset>
  <div class="actions">
    <button class="v2-pill quiet" onclick={exportData} disabled={exporting || (!wantCsv && !wantJson)}>
      {#if exporting}<span class="spinner" aria-hidden="true"></span>Exporting…{:else}Export{/if}
    </button>
  </div>
  {#if exported}<p class="v2-cap help" role="status">{exported}</p>{/if}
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
  .actions { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 12px; }
  .actions .v2-pill { display: inline-flex; align-items: center; gap: 8px; }
  .spinner { width: 16px; height: 16px; border-radius: 50%; border: 2px solid currentColor; border-right-color: transparent; animation: spin 0.8s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) { .spinner { animation: none; } }
</style>
