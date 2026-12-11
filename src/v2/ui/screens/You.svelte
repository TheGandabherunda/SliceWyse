<script lang="ts">
  import Avatar from '../components/Avatar.svelte';
  import { nip19 } from 'nostr-tools';
  import { db } from '../../../infrastructure/db/SliceWyseDatabase';
  import { identityService } from '../../../infrastructure/identity/IdentityService';
  import { applyAppearance, loadAppearance, saveAppearance, type Palette, type SchemePreference } from '../../theme/appearance';
  import { checkBackupPassword, checkDisplayName, checkPaymentLink, checkUpiId, makeBackup } from '../../profile';
  import { currentSync, startSync } from '../../sync/syncRuntime';
  import { APP_VERSION, AUTHOR_NAME, AUTHOR_URL, PRIVACY_URL, SOURCE_URL } from '../../app-info';

  interface Props {
    me: string;
    myName: string;
    onNameChanged: (name: string) => void;
  }

  let { me, myName, onNameChanged }: Props = $props();

  const npub = $derived.by(() => {
    try {
      return nip19.npubEncode(me);
    } catch {
      return me;
    }
  });
  let idCopied = $state(false);
  let copyProblem = $state('');
  async function copyId() {
    copyProblem = '';
    try {
      await navigator.clipboard.writeText(npub);
      idCopied = true;
      setTimeout(() => (idCopied = false), 2000);
    } catch {
      copyProblem = 'Couldn’t copy automatically. Press and hold the ID to copy it.';
    }
  }

  // The account can't change while this screen is open, so reading it once is correct.
  // svelte-ignore state_referenced_locally
  const PAY_KEY = `slicewyse.payment.${me}`;
  const saved = (() => {
    try {
      return JSON.parse(localStorage.getItem(PAY_KEY) ?? '{}') as { upiId?: string; paymentLink?: string };
    } catch {
      return {};
    }
  })();

  // --- name
  // svelte-ignore state_referenced_locally
  let name = $state(myName);
  let nameProblem = $state('');
  let nameSaved = $state(false);

  async function saveName() {
    const c = checkDisplayName(name);
    if (!c.ok) {
      nameProblem = c.problem;
      return;
    }
    nameProblem = '';
    if (c.value === myName) return;
    await identityService.updateDisplayName(c.value);
    name = c.value;
    onNameChanged(c.value);
    nameSaved = true;
    setTimeout(() => (nameSaved = false), 2000);
  }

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

  // --- getting paid
  let upiId = $state(saved.upiId ?? '');
  let paymentLink = $state(saved.paymentLink ?? '');
  let upiProblem = $state('');
  let linkProblem = $state('');
  let payStatus = $state('');
  let paySaving = $state(false);

  async function savePayment() {
    const u = checkUpiId(upiId);
    const l = checkPaymentLink(paymentLink);
    upiProblem = u.ok ? '' : u.problem;
    linkProblem = l.ok ? '' : l.problem;
    if (!u.ok || !l.ok) return;
    upiId = u.value;
    paymentLink = l.value;
    paySaving = true;
    payStatus = '';
    try {
      localStorage.setItem(PAY_KEY, JSON.stringify({ upiId: u.value, paymentLink: l.value }));
      const sync = currentSync() ?? (await startSync());
      const groups = sync ? await sync.sharePaymentDetails({ upiId: u.value, paymentLink: l.value }) : 0;
      payStatus = groups === 0 ? 'Saved. Shared with your groups as you join them.' : `Saved and shared with ${groups} ${groups === 1 ? 'group' : 'groups'}.`;
    } catch (e) {
      payStatus = e instanceof Error ? `Saved here, but sharing failed: ${e.message}` : 'Saved here, but sharing failed.';
    } finally {
      paySaving = false;
    }
  }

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
      if (!record?.secretKey) throw new Error('This account’s key isn’t stored on this device.');
      backup = makeBackup(record.secretKey, password);
      password = '';
      confirm = '';
    } catch (err) {
      backupProblem = err instanceof Error ? err.message : 'Could not make a backup';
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

  function downloadBackup() {
    const blob = new Blob([`SliceWyse account backup\n\n${backup}\n\nYou need this text AND your backup password to restore your account.\n`], { type: 'text/plain' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'slicewyse-backup.txt';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
</script>

<main class="v2-page">
  <header class="v2-pagehead">
    <h1 class="display v2-page-title">You</h1>
    <Avatar pubkey={me} name={name || myName} />
  </header>

  <!-- Name -->
  <section class="card" aria-labelledby="name-h">
    <h2 id="name-h" class="v2-label">Your name</h2>
    <p class="v2-cap help">What people in your groups see.</p>
    <div class="row-field">
      <input
        class="input"
        class:bad={!!nameProblem}
        bind:value={name}
        maxlength="40"
        aria-label="Your name"
        aria-invalid={!!nameProblem}
        aria-describedby={nameProblem ? 'name-err' : undefined}
        oninput={() => (nameProblem = '')}
        onblur={saveName}
        onkeydown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()}
      />
    </div>
    {#if nameProblem}<p id="name-err" class="v2-cap err" role="alert">{nameProblem}</p>{/if}
    {#if nameSaved}<p class="v2-cap ok" role="status">Saved</p>{/if}
  </section>

  <!-- Getting paid -->
  <section class="card" aria-labelledby="pay-h">
    <h2 id="pay-h" class="v2-label">Getting paid back</h2>
    <p class="v2-cap help">Shared only with your groups, encrypted. When someone settles up with you, SliceWyse opens their payment app with your details filled in.</p>

    <label class="field-label" for="upi">UPI ID <span class="opt">for rupees</span></label>
    <input
      id="upi"
      class="input"
      class:bad={!!upiProblem}
      bind:value={upiId}
      placeholder="name@bank"
      inputmode="email"
      autocapitalize="off"
      autocomplete="off"
      spellcheck="false"
      aria-invalid={!!upiProblem}
      aria-describedby={upiProblem ? 'upi-err' : undefined}
      oninput={() => (upiProblem = '')}
      onblur={() => {
        const c = checkUpiId(upiId);
        upiProblem = c.ok ? '' : c.problem;
      }}
    />
    {#if upiProblem}<p id="upi-err" class="v2-cap err" role="alert">{upiProblem}</p>{/if}

    <label class="field-label" for="paylink">Payment link <span class="opt">any currency</span></label>
    <input
      id="paylink"
      class="input"
      class:bad={!!linkProblem}
      bind:value={paymentLink}
      placeholder="paypal.me/you, venmo.com/u/you…"
      inputmode="url"
      autocapitalize="off"
      autocomplete="off"
      spellcheck="false"
      aria-invalid={!!linkProblem}
      aria-describedby={linkProblem ? 'link-err' : undefined}
      oninput={() => (linkProblem = '')}
      onblur={() => {
        const c = checkPaymentLink(paymentLink);
        linkProblem = c.ok ? '' : c.problem;
      }}
    />
    {#if linkProblem}<p id="link-err" class="v2-cap err" role="alert">{linkProblem}</p>{/if}

    <button class="v2-pill primary save" onclick={savePayment} disabled={paySaving}>
      {#if paySaving}<span class="spinner" aria-hidden="true"></span>Saving…{:else}Save and share{/if}
    </button>
    {#if payStatus}<p class="v2-cap status" role="status">{payStatus}</p>{/if}
  </section>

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
      {#each [['system', 'Match phone'], ['light', 'Light'], ['dark', 'Dark']] as [value, label] (value)}
        <button role="radio" aria-checked={appearance.scheme === value} class:on={appearance.scheme === value} onclick={() => setScheme(value as SchemePreference)}>{label}</button>
      {/each}
    </div>
  </section>

  <!-- Backup -->
  <section class="card" aria-labelledby="backup-h">
    <h2 id="backup-h" class="v2-label">Back up your account</h2>
    <p class="v2-cap help">
      Your account lives only on this phone. If you lose the phone or clear the browser, a backup is the only way back into your groups. Nobody, including us, can recover it for you.
    </p>

    {#if hasLocalKey === false}
      <p class="v2-cap">You signed in with a browser extension or signer app, so your key is kept there. Back it up in that app.</p>
    {:else if backup}
      <p class="backup" aria-label="Your encrypted backup">{backup}</p>
      <div class="actions">
        <button class="v2-pill quiet" onclick={copyBackup} aria-live="polite">{copied ? 'Copied' : 'Copy'}</button>
        <button class="v2-pill quiet" onclick={downloadBackup}>Save as file</button>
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

  <!-- Your public Nostr ID, in full: it's safe to share and is how others recognise you. -->
  <section class="card" aria-labelledby="id-h">
    <h2 id="id-h" class="v2-label">Your ID</h2>
    <p class="v2-cap help">Your public Nostr ID. It's safe to share; it's not your password.</p>
    <p class="npub mono" data-testid="npub">{npub}</p>
    <button class="v2-pill quiet copy" type="button" onclick={copyId} aria-live="polite">
      {idCopied ? 'Copied' : 'Copy ID'}
    </button>
    {#if copyProblem}<p class="v2-cap err" role="alert">{copyProblem}</p>{/if}
  </section>
</main>

<style>
  .card {
    margin-top: 14px; padding: 18px; background: var(--surface);
    border-radius: var(--r-lg); box-shadow: inset 0 0 0 1px var(--card-border);
  }
  .card:first-of-type { margin-top: 0; }
  .help { margin: 4px 0 0; }
  .field-label { display: block; font-size: 13px; font-weight: 600; color: var(--ink-2); margin: 14px 2px 6px; }
  .opt { font-weight: 500; color: var(--ink-3); }
  .row-field { margin-top: 10px; }
  .input {
    width: 100%; height: 50px; padding: 0 14px; border-radius: 14px; border: 0; background: var(--bg);
    box-shadow: inset 0 0 0 1px var(--rule); font: inherit; font-size: 16px; color: var(--ink); outline: none;
  }
  .input:focus { box-shadow: inset 0 0 0 2px var(--ring); }
  .input.bad { box-shadow: inset 0 0 0 2px var(--owe); }
  .err { color: var(--owe); margin: 6px 2px 0; }
  .ok, .status { margin: 8px 2px 0; color: var(--owed); }
  .save { width: 100%; margin-top: 16px; flex: none; }
  .save:disabled { opacity: 0.7; cursor: default; }
  .seg { display: flex; gap: 4px; padding: 4px; border-radius: 14px; background: var(--surface-2); }
  .seg button {
    flex: 1; min-width: 0; height: 44px; border: 0; border-radius: 10px; background: none; cursor: pointer;
    font-size: 14px; font-weight: 500; color: var(--ink-2); display: inline-flex; align-items: center; justify-content: center; gap: 8px;
  }
  .seg button.on { background: var(--surface); color: var(--ink); font-weight: 600; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.12); }
  .swatch { width: 14px; height: 14px; border-radius: 50%; }
  .swatch.terracotta { background: #b25a3c; }
  .swatch.teal { background: #0f766e; }
  .backup {
    margin: 12px 0 0; padding: 12px 14px; border-radius: 14px; background: var(--bg); box-shadow: inset 0 0 0 1px var(--rule);
    font: 12px/1.45 ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--ink-2); word-break: break-all; user-select: all;
  }
  .actions { display: flex; gap: 10px; margin-top: 12px; }
  .backup-form { display: flex; flex-direction: column; }
  .npub {
    margin: 12px 0 0; padding: 12px 14px; border-radius: 14px; background: var(--bg); box-shadow: inset 0 0 0 1px var(--rule);
    font-size: 14px; line-height: 1.5; color: var(--ink); overflow-wrap: anywhere; word-break: break-all; user-select: all;
  }
  .copy { width: 100%; height: 48px; margin-top: 12px; }
  .links { margin-top: 12px; border-radius: 14px; background: var(--bg); box-shadow: inset 0 0 0 1px var(--rule); overflow: hidden; }
  .link-row {
    display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 48px; padding: 0 14px;
    color: var(--ink); font-size: 15px; font-weight: 500; text-decoration: none;
  }
  .link-row + .link-row { border-top: 1px solid var(--rule); }
  a.link-row:hover { background: var(--surface-2); }
  .love { margin: 14px 2px 0; font-size: 14px; color: var(--ink-2); text-align: center; }
  .love a { color: var(--ink); font-weight: 600; text-decoration: underline; text-underline-offset: 3px; display: inline-block; padding: 12px 2px; margin: -12px 0; }
  .heart { color: var(--accent); }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  .spinner { width: 18px; height: 18px; border-radius: 50%; border: 2px solid currentColor; border-right-color: transparent; animation: spin 0.8s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) { .spinner { animation: none; } }
</style>
