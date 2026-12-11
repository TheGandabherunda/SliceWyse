<script lang="ts">
  import '../components/ui.css';
  import { parseInvite } from '../../sync/invites';
  import { checkDisplayName } from '../../profile';
  import {
    connectRemoteSigner,
    createAccount,
    detectExtension,
    restoreFromBackup,
    signInWithExtension,
    signInWithPrivateKey,
  } from '../../signin';
  import { APP_VERSION, AUTHOR_NAME, AUTHOR_URL, PRIVACY_URL, SOURCE_URL } from '../../app-info';

  interface Props {
    /** Called once an account exists on this device. */
    onDone: () => void;
  }

  let { onDone }: Props = $props();

  type Stage = 'welcome' | 'create' | 'options' | 'restore' | 'signer' | 'extension' | 'key';
  let stage = $state<Stage>('welcome');

  /** Opened from an invite link before having an account: say so, and carry on to it afterwards. */
  const invite = (() => {
    const p = parseInvite(location.href);
    return p.ok ? p.invite : null;
  })();
  const hasExtension = !!detectExtension();

  let name = $state('');
  let nameProblem = $state('');
  let problem = $state('');
  let busy = $state(false);
  let backup = $state('');
  let password = $state('');
  let signerLink = $state('');
  let authUrl = $state<string | null>(null);
  let privateKey = $state('');

  function go(next: Stage) {
    problem = '';
    nameProblem = '';
    authUrl = null;
    stage = next;
    window.scrollTo({ top: 0 });
  }

  function nameOk(): boolean {
    const c = checkDisplayName(name);
    nameProblem = c.ok ? '' : c.problem;
    return c.ok;
  }

  async function run(e: SubmitEvent | null, action: () => Promise<unknown>) {
    e?.preventDefault();
    if (busy || !nameOk()) return;
    busy = true;
    problem = '';
    // Let the spinner show before slow work (opening a backup deliberately takes a moment).
    await new Promise((r) => setTimeout(r, 30));
    try {
      await action();
      onDone();
    } catch (err) {
      problem = err instanceof Error ? err.message : 'Something went wrong. Try again.';
    } finally {
      busy = false;
    }
  }
</script>

{#snippet nameField(id: string)}
  <label class="field-label" for={id}>Your name</label>
  <input
    {id}
    class="input"
    class:bad={!!nameProblem}
    bind:value={name}
    maxlength="40"
    autocomplete="name"
    placeholder="What your friends call you"
    aria-invalid={!!nameProblem}
    aria-describedby={nameProblem ? `${id}-err` : `${id}-help`}
    oninput={() => (nameProblem = '')}
  />
  {#if nameProblem}
    <p id="{id}-err" class="v2-cap err" role="alert">{nameProblem}</p>
  {:else}
    <p id="{id}-help" class="v2-cap help">People in your groups see this. You can change it later.</p>
  {/if}
{/snippet}

{#snippet back(to: Stage)}
  <button class="v2-icon-btn" type="button" aria-label="Back" onclick={() => go(to)}>
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
  </button>
{/snippet}

{#snippet submit(label: string, busyLabel: string)}
  {#if problem}<p class="v2-cap err problem" role="alert">{problem}</p>{/if}
  <button class="v2-pill primary go" type="submit" disabled={busy}>
    {#if busy}<span class="spinner" aria-hidden="true"></span>{busyLabel}{:else}{label}{/if}
  </button>
{/snippet}

<div class="v2-app screen">
  {#if stage === 'welcome'}
    <main class="page welcome">
      <div class="mark">
        <span class="logo" aria-hidden="true">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 3a9 9 0 1 0 9 9h-9z" /><path d="M15 3.5A9 9 0 0 1 20.5 9H15z" fill="currentColor" /></svg>
        </span>
        SliceWyse
      </div>

      <div class="hero">
        <p class="eyebrow"><span class="dot" aria-hidden="true"></span>Peer-to-peer · Encrypted · Open source</p>
        <h1 class="display headline">Split bills with friends. Nobody in the middle.</h1>
        <p class="lead">
          SliceWyse keeps track of who owes whom, like Splitwise, but <b>there’s no company server</b>. Your phones sync with each other over Nostr, an open network, and everything is encrypted before it leaves your phone.
        </p>
      </div>

      <!-- A small, static picture of the app so people see what it does before signing up. -->
      <div class="preview" aria-hidden="true">
        <div class="pv-head">
          <span class="v2-tile t1 sq pv-tile">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="7" width="16" height="13" rx="2" /><path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M4 12h16" /></svg>
          </span>
          <span class="pv-grow"><span class="pv-name">Goa trip</span><span class="pv-meta">4 friends · 12 expenses</span></span>
          <span class="pv-faces">
            <span class="pv-av a1">P</span><span class="pv-av a2">R</span><span class="pv-av a3">S</span>
          </span>
        </div>
        <div class="pv-balance">
          <span class="pv-meta">You’re owed</span>
          <span class="display pv-amt">₹2,450</span>
        </div>
        <div class="pv-row">
          <span class="pv-cat">🍤</span>
          <span class="pv-grow"><span class="pv-item">Seafood dinner</span><span class="pv-meta">You paid ₹3,600</span></span>
          <span class="pv-owed">+₹2,700</span>
        </div>
        <div class="pv-row">
          <span class="pv-cat">🛵</span>
          <span class="pv-grow"><span class="pv-item">Scooter rental</span><span class="pv-meta">Priya paid ₹1,000</span></span>
          <span class="pv-owe">−₹250</span>
        </div>
      </div>

      <ul class="features">
        <li>
          <span class="fi" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="5" cy="12" r="2.5" /><circle cx="19" cy="5" r="2.5" /><circle cx="19" cy="19" r="2.5" /><path d="M7.3 11 16.7 6.1M7.3 13l9.4 4.9M19 7.5v9" /></svg>
          </span>
          <span><b>Decentralized, nothing to shut down</b>Groups sync phone to phone through public Nostr relays. There’s no SliceWyse server and no one owns your data.</span>
        </li>
        <li>
          <span class="fi" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg>
          </span>
          <span><b>End-to-end encrypted</b>Only people in a group can read it. Relays just pass along scrambled data. Built on MLS, the open standard for group encryption.</span>
        </li>
        <li>
          <span class="fi" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v18M17 7.5C17 5.6 14.8 4.5 12 4.5S7 5.7 7 7.8c0 4.7 10 2.4 10 7.4 0 2.2-2.2 3.3-5 3.3s-5-1.2-5-3.1" /></svg>
          </span>
          <span><b>Split any way, settle with UPI</b>Equal, exact, percentages or shares, in any currency. Pay back in one tap with UPI or a payment link.</span>
        </li>
        <li>
          <span class="fi" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 8.5a15 15 0 0 1 20 0M5 12a10 10 0 0 1 14 0M8.5 15.5a5 5 0 0 1 7 0" /><circle cx="12" cy="19" r="1" fill="currentColor" /></svg>
          </span>
          <span><b>Works offline, free forever</b>Add expenses anywhere; they sync when you’re back online. No ads, no premium tier, no tracking.</span>
        </li>
      </ul>

      {#if invite}
        <div class="invite" role="note">
          <span class="v2-tile t2" aria-hidden="true">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c.8-3.5 3.4-5.5 6.5-5.5s5.7 2 6.5 5.5" /><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14.8c1.8.8 3 2.6 3.5 5.2" /></svg>
          </span>
          <p><b>{invite.invitedBy}</b> invited you to <b>{invite.groupName}</b>. Get started and you’ll join it next.</p>
        </div>
      {/if}

      <div class="actions">
        <button class="v2-pill primary go" onclick={() => go('create')}>Get started</button>
        <button class="v2-pill quiet go" onclick={() => go('options')}>I have an account or a Nostr key</button>
        <p class="v2-cap fine">Takes 10 seconds. <b>No email or phone number.</b></p>
      </div>

      <footer class="v2-cap credits">
        <p>
          <a href={SOURCE_URL} target="_blank" rel="noopener noreferrer">Source code</a>
          <span aria-hidden="true">·</span>
          <a href={PRIVACY_URL} target="_blank" rel="noopener">Privacy</a>
          <span aria-hidden="true">·</span>
          <span>v{APP_VERSION}</span>
        </p>
        <p>Made with <span class="heart" aria-label="love">♥</span> by <a href={AUTHOR_URL} target="_blank" rel="noopener noreferrer">{AUTHOR_NAME}</a></p>
      </footer>
    </main>
  {:else if stage === 'create'}
    <main class="page">
      <header class="v2-topbar">{@render back('welcome')}</header>
      <h1 class="display title">What should people call you?</h1>
      <form class="form" onsubmit={(e) => run(e, () => createAccount(name))} novalidate>
        {@render nameField('display-name-input')}
        {@render submit('Continue', 'Setting up…')}
      </form>
    </main>
  {:else if stage === 'options'}
    <main class="page">
      <header class="v2-topbar">{@render back('welcome')}</header>
      <h1 class="display title">Welcome back</h1>
      <p class="lead small">Pick how you sign in. If you already use Nostr, your existing account works here.</p>

      <div class="v2-list options">
        <button class="v2-row option" onclick={() => go('restore')}>
          <span class="ic accent" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16v12H4zM4 7l2-3h12l2 3" /><path d="M10 12h4" /></svg>
          </span>
          <span class="grow"><span class="name">Restore from backup</span><span class="meta">Your backup text and its password</span></span>
          <svg class="chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
        </button>
      </div>

      <h2 class="v2-day">Use your Nostr account</h2>
      <div class="v2-list options">
        <button class="v2-row option" onclick={() => go('signer')}>
          <span class="ic" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1" /><path d="M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1" /></svg>
          </span>
          <span class="grow"><span class="name">Signer app</span><span class="meta">Amber, nsec.app, nsecBunker</span></span>
          <svg class="chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
        </button>
        <button class="v2-row option" onclick={() => go('extension')}>
          <span class="ic" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 3h6v4a2 2 0 0 0 2 2h4v6h-4a2 2 0 0 0-2 2v4H9v-4a2 2 0 0 0-2-2H3V9h4a2 2 0 0 0 2-2z" /></svg>
          </span>
          <span class="grow">
            <span class="name">Browser extension{#if hasExtension}<span class="badge">Found</span>{/if}</span>
            <span class="meta">nos2x, Alby, Keys.Band</span>
          </span>
          <svg class="chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
        </button>
        <button class="v2-row option" onclick={() => go('key')}>
          <span class="ic" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="15" r="4" /><path d="M11 12l9-9M17 6l3 3M15 8l2 2" /></svg>
          </span>
          <span class="grow"><span class="name">Private key</span><span class="meta">nsec, kept on this device</span></span>
          <svg class="chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
        </button>
      </div>
      <p class="v2-cap note">With a signer app or extension, your key never leaves it. SliceWyse only asks it to sign and decrypt.</p>
    </main>
  {:else if stage === 'restore'}
    <main class="page">
      <header class="v2-topbar">{@render back('options')}</header>
      <h1 class="display title">Restore from backup</h1>
      <form class="form" onsubmit={(e) => run(e, () => restoreFromBackup(backup, password, name))} novalidate>
        <label class="field-label" for="backup-text">Backup</label>
        <textarea
          id="backup-text"
          class="input area"
          bind:value={backup}
          rows="4"
          placeholder="ncryptsec1…"
          autocapitalize="off"
          autocomplete="off"
          spellcheck="false"
        ></textarea>
        <label class="field-label" for="backup-password">Backup password</label>
        <input id="backup-password" class="input" type="password" bind:value={password} autocomplete="current-password" />
        {@render nameField('restore-name')}
        <p class="v2-cap help">Then open an invite link to any of your groups. Someone in the group lets this phone back in, with everything so far.</p>
        {@render submit('Restore', 'Opening backup…')}
      </form>
    </main>
  {:else if stage === 'signer'}
    <main class="page">
      <header class="v2-topbar">{@render back('options')}</header>
      <h1 class="display title">Connect a signer app</h1>
      <p class="lead small">In Amber, nsec.app or nsecBunker, choose “connect a website” or “add an app”, and copy the link that starts with <b>bunker://</b>.</p>
      <form
        class="form"
        onsubmit={(e) =>
          run(e, () =>
            connectRemoteSigner(signerLink, {
              displayName: name,
              onAuth: (url) => {
                if (/^https:\/\//.test(url)) authUrl = url;
              },
            }),
          )}
        novalidate
      >
        <label class="field-label" for="signer-link">Signer link</label>
        <input
          id="signer-link"
          class="input"
          bind:value={signerLink}
          placeholder="bunker://…"
          autocapitalize="off"
          autocomplete="off"
          spellcheck="false"
        />
        {@render nameField('signer-name')}
        {#if busy}
          <p class="v2-cap waiting" role="status">Waiting for your signer app. Open it and approve SliceWyse.</p>
          {#if authUrl}
            <a class="v2-link approve" href={authUrl} target="_blank" rel="noopener noreferrer">Open the approval page</a>
          {/if}
        {/if}
        {@render submit('Connect', 'Connecting…')}
      </form>
    </main>
  {:else if stage === 'extension'}
    <main class="page">
      <header class="v2-topbar">{@render back('options')}</header>
      <h1 class="display title">Use your browser extension</h1>
      {#if !hasExtension}
        <p class="lead small">No Nostr extension was found in this browser. Install nos2x, Alby or Keys.Band, then reload this page. On a phone, use a signer app instead.</p>
      {:else}
        <p class="lead small">Your extension will ask you to allow SliceWyse. It needs permission to sign and to encrypt.</p>
      {/if}
      <form class="form" onsubmit={(e) => run(e, () => signInWithExtension(name))} novalidate>
        {@render nameField('extension-name')}
        {@render submit('Continue with extension', 'Waiting for the extension…')}
      </form>
    </main>
  {:else if stage === 'key'}
    <main class="page">
      <header class="v2-topbar">{@render back('options')}</header>
      <h1 class="display title">Enter your private key</h1>
      <p class="lead small">It’s kept only on this device. Make a backup on the You screen afterwards.</p>
      <form class="form" onsubmit={(e) => run(e, () => signInWithPrivateKey(privateKey, name))} novalidate>
        <label class="field-label" for="private-key">Private key</label>
        <input
          id="private-key"
          class="input"
          type="password"
          bind:value={privateKey}
          placeholder="nsec1…"
          autocapitalize="off"
          autocomplete="off"
          spellcheck="false"
        />
        {@render nameField('key-name')}
        {@render submit('Continue', 'Signing in…')}
      </form>
    </main>
  {/if}
</div>

<style>
  .screen { min-height: 100dvh; display: flex; flex-direction: column; }
  .page {
    flex: 1; width: 100%; max-width: 560px; margin: 0 auto;
    padding: calc(12px + var(--safe-top)) 24px calc(32px + var(--safe-bottom));
    display: flex; flex-direction: column;
  }
  .welcome { padding-top: calc(28px + var(--safe-top)); }
  .mark { display: flex; align-items: center; gap: 10px; font-family: var(--font-display); font-variation-settings: var(--display-variation); font-size: 22px; color: var(--ink); }
  .logo { width: 38px; height: 38px; border-radius: 12px; background: var(--accent); color: var(--on-accent); display: grid; place-items: center; }
  .hero { padding-top: 40px; }
  .eyebrow {
    display: inline-flex; align-items: center; gap: 8px; margin: 0 0 16px; padding: 6px 12px; border-radius: 999px;
    background: var(--accent-soft); color: var(--accent-hover); font-size: 13px; font-weight: 600;
  }
  :global([data-theme='dark']) .eyebrow { color: var(--accent); }
  .dot { width: 8px; height: 8px; border-radius: 50%; background: currentColor; }

  .preview {
    margin-top: 28px; padding: 16px; border-radius: var(--r-lg); background: var(--surface);
    box-shadow: inset 0 0 0 1px var(--card-border), var(--shadow);
  }
  .pv-head, .pv-row { display: flex; align-items: center; gap: 12px; }
  .pv-row { padding-top: 12px; margin-top: 12px; border-top: 1px solid var(--rule); }
  .pv-tile { width: 40px; height: 40px; }
  .pv-grow { flex: 1; min-width: 0; display: flex; flex-direction: column; }
  .pv-name { font-size: 16px; font-weight: 600; color: var(--ink); }
  .pv-item { font-size: 15px; font-weight: 500; color: var(--ink); }
  .pv-meta { font-size: 13px; color: var(--ink-3); }
  .pv-faces { display: flex; }
  .pv-av {
    width: 28px; height: 28px; border-radius: 50%; display: grid; place-items: center; margin-left: -8px;
    font-size: 12px; font-weight: 600; color: var(--av-ink); box-shadow: 0 0 0 2px var(--surface);
  }
  .pv-av.a1 { background: var(--av1); } .pv-av.a2 { background: var(--av2); } .pv-av.a3 { background: var(--av3); }
  .pv-balance {
    display: flex; align-items: baseline; justify-content: space-between; margin-top: 14px; padding: 12px 14px;
    border-radius: 14px; background: var(--owed-soft);
  }
  .pv-amt { font-size: 28px; line-height: 1; color: var(--owed); }
  .pv-cat { width: 36px; height: 36px; border-radius: 50%; display: grid; place-items: center; background: var(--surface-2); font-size: 17px; flex: none; }
  .pv-owed, .pv-owe { font-size: 15px; font-weight: 600; }
  .pv-owed { color: var(--owed); }
  .pv-owe { color: var(--owe); }

  .features { list-style: none; margin: 28px 0 0; padding: 0; display: flex; flex-direction: column; gap: 18px; }
  .features li { display: flex; gap: 14px; align-items: flex-start; font-size: 15px; line-height: 1.45; color: var(--ink-2); }
  .features b { display: block; font-size: 16px; font-weight: 600; color: var(--ink); margin-bottom: 2px; }
  .fi { width: 40px; height: 40px; border-radius: 12px; flex: none; display: grid; place-items: center; background: var(--accent-soft); color: var(--accent-hover); }
  :global([data-theme='dark']) .fi { color: var(--accent); }

  .credits { margin-top: 32px; text-align: center; display: flex; flex-direction: column; gap: 6px; }
  .credits p { display: flex; justify-content: center; align-items: center; gap: 8px; flex-wrap: wrap; }
  .credits a { color: var(--ink-2); font-weight: 600; text-decoration: underline; text-underline-offset: 3px; padding: 10px 2px; margin: -10px 0; }
  .heart { color: var(--accent); }
  .headline { font-size: 40px; line-height: 1.1; margin: 0; color: var(--ink); }
  .lead { margin: 14px 0 0; font-size: 17px; line-height: 1.5; color: var(--ink-2); }
  .lead.small { font-size: 15px; margin-top: 8px; }
  .lead b { color: var(--ink); font-weight: 600; }
  .invite {
    display: flex; gap: 12px; align-items: center; margin-top: 24px; padding: 14px 16px;
    background: var(--surface); border-radius: var(--r-lg); box-shadow: inset 0 0 0 1px var(--card-border);
  }
  .invite p { margin: 0; font-size: 15px; color: var(--ink-2); }
  .invite b { color: var(--ink); font-weight: 600; }
  .actions { display: flex; flex-direction: column; gap: 12px; margin-top: 32px; }
  .go { flex: none; width: 100%; height: 54px; border-radius: 27px; }
  .go:disabled { opacity: 0.7; cursor: default; }
  .fine { text-align: center; margin: 2px 0 0; }
  .fine b { color: var(--ink-2); font-weight: 600; }
  .title { font-size: 32px; line-height: 1.15; margin: 8px 0 0; color: var(--ink); }
  .form { display: flex; flex-direction: column; margin-top: 12px; }
  .field-label { display: block; font-size: 13px; font-weight: 600; color: var(--ink-2); margin: 16px 2px 6px; }
  .input {
    width: 100%; height: 52px; padding: 0 16px; border-radius: 14px; border: 0; background: var(--surface);
    box-shadow: inset 0 0 0 1px var(--rule); font: inherit; font-size: 16px; color: var(--ink); outline: none;
  }
  .input.area { height: auto; padding: 12px 16px; resize: vertical; font: 13px/1.45 ui-monospace, SFMono-Regular, Menlo, monospace; }
  .input:focus { box-shadow: inset 0 0 0 2px var(--ring); }
  .input.bad { box-shadow: inset 0 0 0 2px var(--owe); }
  .help { margin: 6px 2px 0; }
  .err { color: var(--owe); margin: 6px 2px 0; }
  .problem { margin: 16px 2px 0; }
  .form .go { margin-top: 24px; }
  .options { margin-top: 16px; }
  .option { cursor: pointer; color: var(--ink); min-height: 72px; }
  .option:hover { background: var(--surface-2); }
  .option .grow { display: flex; flex-direction: column; }
  .ic { width: 40px; height: 40px; border-radius: 12px; display: grid; place-items: center; flex: none; background: var(--surface-2); color: var(--ink-2); }
  .ic.accent { background: var(--accent-soft); color: var(--accent-hover); }
  :global([data-theme='dark']) .ic.accent { color: var(--accent); }
  .badge { margin-left: 8px; padding: 2px 8px; border-radius: 10px; background: var(--owed-soft); color: var(--owed); font-size: 11px; font-weight: 600; vertical-align: 2px; }
  .chev { color: var(--ink-3); flex: none; }
  .note { margin: 16px 4px 0; }
  .waiting { margin: 18px 2px 0; color: var(--ink-2); }
  .approve { margin: 6px -4px 0; align-self: flex-start; }
  .spinner { width: 18px; height: 18px; border-radius: 50%; border: 2px solid currentColor; border-right-color: transparent; animation: spin 0.8s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) { .spinner { animation: none; } }
</style>
