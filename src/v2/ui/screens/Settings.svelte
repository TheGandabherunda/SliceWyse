<script lang="ts">
  import { db } from '../../../infrastructure/db/SliceWyseDatabase';
  import { applyAppearance, loadAppearance, saveAppearance, type Palette, type SchemePreference } from '../../theme/appearance';
  import { checkBackupPassword, makeBackup } from '../../profile';
  import { signOut, signOutRisks } from '../../account';
  import { APP_VERSION, AUTHOR_NAME, AUTHOR_URL, PRIVACY_URL, SOURCE_URL } from '../../app-info';
  import { UserError, messageFor } from '../../userError';
  import { canShareFile, saveFile, shareFile } from '../../saveFile';
  import ConnectionSettings from '../components/ConnectionSettings.svelte';
  import ExportSettings from '../components/ExportSettings.svelte';

  interface Props {
    me: string;
    onBack: () => void;
    /** After signing out: back to the first screen. `restore` opens its backup form directly. */
    onSignedOut: (then: 'welcome' | 'restore') => void;
  }

  let { me, onBack, onSignedOut }: Props = $props();

  // --- appearance
  let appearance = $state(loadAppearance());
  function setPalette(palette: Palette) {
    appearance = { ...appearance, palette };
    saveAppearance(appearance);
    applyAppearance(appearance);
  }
  function setScheme(scheme: SchemePreference) {
    appearance = { ...appearance, scheme };
    saveAppearance(appearance);
    applyAppearance(appearance);
  }
  const SCHEMES: [SchemePreference, string][] = [
    ['system', 'Auto'],
    ['light', 'Light'],
    ['dark', 'Dark'],
    ['black', 'Black'],
  ];

  // --- backup
  let backupOpen = $state(false);
  let password = $state('');
  let confirm = $state('');
  let backupProblem = $state('');
  let backup = $state('');
  let making = $state(false);
  let copied = $state(false);
  let hasLocalKey = $state<boolean | null>(null);

  $effect(() => {
    db.identities.get(me).then((r) => (hasLocalKey = !!r?.secretKey));
  });

  async function makeIt(e: SubmitEvent) {
    e.preventDefault();
    const c = checkBackupPassword(password, confirm);
    if (!c.ok) {
      backupProblem = c.problem;
      return;
    }
    backupProblem = '';
    making = true;
    // Let the spinner paint before the slow (deliberately) key stretching runs.
    await new Promise((r) => setTimeout(r, 30));
    try {
      const record = await db.identities.get(me);
      if (!record?.secretKey) throw new UserError('This account’s key isn’t stored on this device.');
      backup = makeBackup(record.secretKey, password);
      backupMade = true;
      password = '';
      confirm = '';
    } catch (err) {
      backupProblem = messageFor(err, 'Could not make a backup');
    } finally {
      making = false;
    }
  }

  async function copyBackup() {
    try {
      await navigator.clipboard.writeText(backup);
      copied = true;
      setTimeout(() => (copied = false), 2000);
    } catch {
      backupProblem = 'Couldn’t copy automatically. Press and hold the backup text to copy it.';
    }
  }

  const canShareBackup = canShareFile();
  const backupFile = () => ({
    name: 'slicewyse-backup.txt',
    text: `SliceWyse account backup\n\n${backup}\n\nYou need this text AND your backup password to restore your account.\n`,
    type: 'text/plain',
  });

  async function saveBackup() {
    backupProblem = '';
    try {
      await saveFile(backupFile());
    } catch {
      backupProblem = 'Couldn’t save the file. Use Copy instead and keep the text somewhere safe.';
    }
  }

  async function shareBackup() {
    backupProblem = '';
    try {
      await shareFile(backupFile());
    } catch {
      backupProblem = 'Couldn’t share the file. Use Copy instead and keep the text somewhere safe.';
    }
  }

  // --- sign out / switch account
  let backupMade = $state(false);
  let confirmFor = $state<'welcome' | 'restore' | null>(null);
  let risks = $state<{ keyOnlyHere: boolean; unsent: number } | null>(null);
  let leaving = $state(false);
  let leaveProblem = $state('');

  async function askSignOut(then: 'welcome' | 'restore') {
    leaveProblem = '';
    risks = await signOutRisks(me);
    confirmFor = then;
  }

  async function confirmSignOut() {
    if (!confirmFor) return;
    leaving = true;
    try {
      await signOut(me);
      onSignedOut(confirmFor);
    } catch (e) {
      leaveProblem = messageFor(e, 'Couldn’t sign out. Try again.');
      leaving = false;
    }
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape' && confirmFor && !leaving) confirmFor = null;
  }
</script>

<svelte:window onkeydown={onKey} />

<main class="v2-page">
  <div class="v2-topbar">
    <button class="v2-icon-btn" aria-label="Back to You" onclick={onBack}>
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
    </button>
    <span style="width:44px"></span>
  </div>
  <header class="v2-pagehead">
    <h1 class="display v2-page-title">Settings</h1>
  </header>

  <!-- Appearance -->
  <section class="card" aria-labelledby="look-h">
    <h2 id="look-h" class="v2-label">Appearance</h2>
    <p class="field-label">Colour</p>
    <div class="seg" role="radiogroup" aria-label="Colour">
      <button role="radio" aria-checked={appearance.palette === 'terracotta'} class:on={appearance.palette === 'terracotta'} onclick={() => setPalette('terracotta')}>
        <span class="swatch terracotta" aria-hidden="true"></span>Terracotta
      </button>
      <button role="radio" aria-checked={appearance.palette === 'teal'} class:on={appearance.palette === 'teal'} onclick={() => setPalette('teal')}>
        <span class="swatch teal" aria-hidden="true"></span>Teal
      </button>
    </div>
    <p class="field-label">Theme</p>
    <div class="seg" role="radiogroup" aria-label="Theme">
      {#each SCHEMES as [value, label] (value)}
        <button role="radio" aria-checked={appearance.scheme === value} class:on={appearance.scheme === value} onclick={() => setScheme(value)}>{label}</button>
      {/each}
    </div>
    <p class="v2-cap help">Auto follows your phone. Black is pure black, for OLED screens.</p>
  </section>

  <ConnectionSettings />

  <!-- Backup -->
  <section class="card" aria-labelledby="backup-h">
    <h2 id="backup-h" class="v2-label">Back up your account</h2>
    <p class="v2-cap help">
      Your account lives only on this phone. If you lose the phone or clear the browser, a backup is the only way back in. Nobody, including us, can recover it for you.
    </p>

    {#if hasLocalKey === false}
      <p class="v2-cap help">You signed in with a signer app or browser extension, so your key is kept there. Back it up in that app.</p>
    {:else if backup}
      <p class="backup" aria-label="Your encrypted backup">{backup}</p>
      <div class="actions">
        <button class="v2-pill quiet" onclick={copyBackup} aria-live="polite">{copied ? 'Copied' : 'Copy'}</button>
        <button class="v2-pill quiet" onclick={saveBackup}>Save</button>
        {#if canShareBackup}<button class="v2-pill quiet" onclick={shareBackup}>Share</button>{/if}
      </div>
      <p class="v2-cap help">Keep it somewhere safe, like your notes or a password manager. It only works together with your backup password.</p>
      {#if backupProblem}<p class="v2-cap err" role="alert">{backupProblem}</p>{/if}
    {:else if !backupOpen}
      <button class="v2-pill primary save" onclick={() => (backupOpen = true)}>Make a backup</button>
    {:else}
      <form class="backup-form" onsubmit={makeIt} novalidate>
        <label class="field-label" for="bp1">Backup password</label>
        <input id="bp1" class="input" type="password" bind:value={password} autocomplete="new-password" aria-describedby="bp-help" />
        <label class="field-label" for="bp2">Type it again</label>
        <input id="bp2" class="input" type="password" bind:value={confirm} autocomplete="new-password" />
        <p id="bp-help" class="v2-cap help">At least 8 characters. If you forget it, the backup can’t be opened.</p>
        {#if backupProblem}<p class="v2-cap err" role="alert">{backupProblem}</p>{/if}
        <button class="v2-pill primary save" type="submit" disabled={making}>
          {#if making}<span class="spinner" aria-hidden="true"></span>Encrypting…{:else}Make backup{/if}
        </button>
      </form>
    {/if}
  </section>

  <!-- Account -->
  <section class="card" aria-labelledby="acct-h">
    <h2 id="acct-h" class="v2-label">Account</h2>
    <p class="v2-cap help">Your groups are saved with your account, encrypted so only you can open them. Signing in on a new phone brings them back.</p>
    <div class="rows">
      <button class="row" onclick={() => askSignOut('restore')}>
        <span class="grow"><span class="name">Restore from backup</span><span class="v2-cap">Switch to the account in a backup</span></span>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7" /></svg>
      </button>
      <button class="row danger" onclick={() => askSignOut('welcome')}>
        <span class="grow"><span class="name">Sign out</span><span class="v2-cap">Remove this account from this phone</span></span>
      </button>
    </div>
  </section>

  <ExportSettings {me} />

  <!-- About -->
  <section class="card" aria-labelledby="about-h">
    <h2 id="about-h" class="v2-label">About SliceWyse</h2>
    <p class="v2-cap help">
      A free, open-source way to split bills with friends. There’s no SliceWyse server: your groups sync phone to phone over Nostr relays, end-to-end encrypted with MLS, so nobody else can read them.
    </p>
    <div class="links">
      <a class="link-row" href={SOURCE_URL} target="_blank" rel="noopener noreferrer">
        <span>Source code</span><span class="v2-cap">GitHub ↗</span>
      </a>
      <a class="link-row" href={PRIVACY_URL} target="_blank" rel="noopener">
        <span>Privacy policy</span><span class="v2-cap">↗</span>
      </a>
      <div class="link-row static">
        <span>Version</span><span class="v2-cap">{APP_VERSION}</span>
      </div>
    </div>
    <p class="love">Made with <span class="heart" aria-label="love">♥</span> by <a href={AUTHOR_URL} target="_blank" rel="noopener noreferrer">{AUTHOR_NAME}</a></p>
  </section>
</main>

{#if confirmFor}
  <button class="scrim" aria-label="Cancel" onclick={() => !leaving && (confirmFor = null)}></button>
  <div class="sheet" role="alertdialog" aria-modal="true" aria-labelledby="leave-title" aria-describedby="leave-body">
    <div class="grabber" aria-hidden="true"></div>
    <h2 id="leave-title" class="sheet-title">{confirmFor === 'restore' ? 'Switch to the account in a backup?' : 'Sign out of SliceWyse?'}</h2>
    <div id="leave-body">
      <p class="v2-cap help">
        This removes your account and your groups from this phone. Your groups carry on for everyone else. To get back in, you’ll need {risks?.keyOnlyHere ? 'your backup and its password' : 'your signer app'}, and your groups come back by themselves when you sign in.
      </p>
      {#if risks?.keyOnlyHere && !backupMade}
        <p class="warn" role="alert">You haven’t made a backup on this screen. Without one, this account is gone for good.</p>
      {/if}
      {#if risks && risks.unsent > 0}
        <p class="warn" role="alert">{risks.unsent} {risks.unsent === 1 ? 'change hasn’t' : 'changes haven’t'} reached your groups yet and will be lost.</p>
      {/if}
    </div>
    {#if leaveProblem}<p class="v2-cap err" role="alert">{leaveProblem}</p>{/if}
    <div class="sheet-actions">
      <button class="v2-pill quiet" onclick={() => (confirmFor = null)} disabled={leaving}>Cancel</button>
      <button class="v2-pill danger" onclick={confirmSignOut} disabled={leaving}>
        {#if leaving}<span class="spinner" aria-hidden="true"></span>Signing out…{:else}{confirmFor === 'restore' ? 'Sign out and restore' : 'Sign out'}{/if}
      </button>
    </div>
  </div>
{/if}

<style>
  .card {
    margin-top: 14px; padding: 18px; background: var(--surface);
    border-radius: var(--r-lg); box-shadow: inset 0 0 0 1px var(--card-border), var(--card-glow);
  }
  .help { margin: 4px 0 0; }
  .field-label { display: block; font-size: 13px; font-weight: 600; color: var(--ink-2); margin: 14px 2px 6px; }
  .input {
    width: 100%; height: 50px; padding: 0 14px; border-radius: 14px; border: 0; background: var(--bg);
    box-shadow: inset 0 0 0 1px var(--rule); font: inherit; font-size: 16px; color: var(--ink); outline: none;
  }
  .input:focus { box-shadow: inset 0 0 0 2px var(--ring); }
  .err { color: var(--owe); margin: 6px 2px 0; }
  .save { width: 100%; margin-top: 16px; flex: none; }
  .save:disabled { opacity: 0.7; cursor: default; }
  .seg { display: flex; gap: 4px; padding: 4px; border-radius: 14px; background: var(--surface-2); }
  .seg button {
    flex: 1; min-width: 0; height: 44px; border: 0; border-radius: 10px; background: none; cursor: pointer;
    font-size: 14px; font-weight: 500; color: var(--ink-2); display: inline-flex; align-items: center; justify-content: center; gap: 8px;
  }
  .seg button.on { background: var(--surface); color: var(--ink); font-weight: 600; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.12), inset 0 0 0 1px var(--card-border); }
  .swatch { width: 14px; height: 14px; border-radius: 50%; }
  .swatch.terracotta { background: #b25a3c; }
  .swatch.teal { background: #0f766e; }
  .backup {
    margin: 12px 0 0; padding: 12px 14px; border-radius: 14px; background: var(--bg); box-shadow: inset 0 0 0 1px var(--rule);
    font: 12px/1.45 ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--ink-2); word-break: break-all; user-select: all;
  }
  .actions { display: flex; gap: 10px; margin-top: 12px; }
  .backup-form { display: flex; flex-direction: column; }
  .rows, .links { margin-top: 12px; border-radius: 14px; background: var(--bg); box-shadow: inset 0 0 0 1px var(--rule); overflow: hidden; }
  .row {
    width: 100%; display: flex; align-items: center; gap: 12px; min-height: 60px; padding: 10px 14px;
    border: 0; background: none; cursor: pointer; text-align: left; color: var(--ink-3); font: inherit;
  }
  .row + .row { border-top: 1px solid var(--rule); }
  .row:hover, a.link-row:hover { background: var(--surface-2); }
  .grow { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .name { font-size: 15px; font-weight: 600; color: var(--ink); }
  .row.danger .name { color: var(--owe); }
  .link-row {
    display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 48px; padding: 0 14px;
    color: var(--ink); font-size: 15px; font-weight: 500; text-decoration: none;
  }
  .link-row + .link-row { border-top: 1px solid var(--rule); }
  .love { margin: 14px 2px 0; font-size: 14px; color: var(--ink-2); text-align: center; }
  .love a { color: var(--ink); font-weight: 600; text-decoration: underline; text-underline-offset: 3px; display: inline-block; padding: 12px 2px; margin: -12px 0; }
  .heart { color: var(--accent); }
  .scrim { position: fixed; inset: 0; border: 0; background: var(--scrim); z-index: 50; }
  .sheet {
    position: fixed; left: 50%; bottom: 0; transform: translateX(-50%); z-index: 51;
    width: min(100%, 600px); background: var(--surface); border-radius: 28px 28px 0 0;
    padding: 10px 20px calc(20px + var(--safe-bottom));
  }
  .grabber { width: 40px; height: 5px; border-radius: 3px; background: var(--surface-3); margin: 0 auto 16px; }
  .sheet-title { font-size: 24px; line-height: 1.2; margin: 0 0 8px; }
  .warn { margin: 10px 0 0; padding: 10px 12px; border-radius: 12px; background: var(--owe-soft); color: var(--owe); font-size: 14px; font-weight: 500; }
  .sheet-actions { display: flex; gap: 12px; margin-top: 22px; }
  .sheet-actions .v2-pill { flex: 1; height: 52px; }
  .v2-pill.danger { background: var(--owe); color: var(--on-accent); font-weight: 600; }
  .v2-pill.danger:hover:not(:disabled) { filter: brightness(0.95); }
  .sheet-actions .v2-pill:disabled { opacity: 0.6; cursor: default; }
  .spinner { width: 18px; height: 18px; border-radius: 50%; border: 2px solid currentColor; border-right-color: transparent; animation: spin 0.8s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) { .spinner { animation: none; } }
</style>
