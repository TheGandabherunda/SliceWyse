<script lang="ts">
  import { messageFor } from '../../userError';
  import Avatar from '../components/Avatar.svelte';
  import { nip19 } from 'nostr-tools';
  import { checkDisplayName, checkPaymentLink, checkUpiId } from '../../profile';
  import { changeMyAvatar, changeMyName } from '../../account';
  import { currentSync, startSync } from '../../sync/syncRuntime';
  import AvatarPicker from '../components/AvatarPicker.svelte';
  import { avatarOf, setMyAvatar } from '../avatars/store.svelte';
  import type { Avatar as AvatarValue } from '../../../domain/value-objects/Avatar';

  interface Props {
    me: string;
    myName: string;
    onNameChanged: (name: string) => void;
    onOpenSettings: () => void;
  }

  let { me, myName, onNameChanged, onOpenSettings }: Props = $props();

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
  let nameStatus = $state('');
  let nameSaving = $state(false);

  async function saveName() {
    const c = checkDisplayName(name);
    if (!c.ok) {
      nameProblem = c.problem;
      return;
    }
    nameProblem = '';
    if (c.value === myName || nameSaving) return;
    nameSaving = true;
    nameStatus = '';
    try {
      const r = await changeMyName(c.value);
      name = c.value;
      onNameChanged(c.value);
      nameStatus = r.groups === 0 ? 'Saved.' : `Saved and shared with ${r.groups} ${r.groups === 1 ? 'group' : 'groups'}.`;
    } catch (e) {
      nameProblem = messageFor(e, 'Couldn’t save your name.');
    } finally {
      nameSaving = false;
    }
  }

  // --- avatar: picked from the presets, saved and shared to every group straight away
  let picking = $state(false);
  let avatarStatus = $state('');
  let avatarProblem = $state('');
  let avatarSaving = $state(false);
  const myAvatar = $derived(avatarOf(me));

  async function pickAvatar(a: AvatarValue | null) {
    if (avatarSaving) return;
    const before = myAvatar;
    setMyAvatar(me, a);
    avatarProblem = '';
    avatarStatus = '';
    avatarSaving = true;
    try {
      const r = await changeMyAvatar(a);
      avatarStatus = r.groups === 0 ? 'Saved.' : `Saved and shared with ${r.groups} ${r.groups === 1 ? 'group' : 'groups'}.`;
    } catch (e) {
      setMyAvatar(me, before);
      avatarProblem = messageFor(e, 'Couldn’t save your avatar.');
    } finally {
      avatarSaving = false;
    }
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
      payStatus = messageFor(e, 'Saved on this phone. It will be shared with your groups when you’re back online.');
    } finally {
      paySaving = false;
    }
  }
</script>

<main class="v2-page">
  <header class="v2-pagehead">
    <h1 class="display v2-page-title">You</h1>
    <button class="v2-icon-btn" aria-label="Settings" onclick={onOpenSettings}>
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="3" />
        <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.6 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
      </svg>
    </button>
  </header>

  <!-- Profile -->
  <section class="card profile" aria-labelledby="name-h">
    <div class="who">
      <button
        class="av-btn"
        type="button"
        aria-label="Change avatar"
        aria-expanded={picking}
        aria-controls="avatar-picker"
        onclick={() => (picking = !picking)}>
        <Avatar pubkey={me} name={name || myName} size="lg" />
      </button>
      <div class="who-text">
        <h2 id="name-h" class="v2-label">Your name</h2>
        <p class="v2-cap help">Only people in your groups see this, and your avatar.</p>
      </div>
      <button class="v2-pill quiet change" type="button" aria-expanded={picking} aria-controls="avatar-picker" onclick={() => (picking = !picking)}>
        {picking ? 'Done' : 'Change avatar'}
      </button>
    </div>
    {#if picking}
      <div id="avatar-picker" class="picker-wrap">
        <AvatarPicker name={name || myName} value={myAvatar} onchange={pickAvatar} />
      </div>
    {/if}
    {#if avatarProblem}<p class="v2-cap err" role="alert">{avatarProblem}</p>{/if}
    {#if avatarSaving}<p class="v2-cap status" role="status">Saving…</p>{:else if avatarStatus}<p class="v2-cap status" role="status">{avatarStatus}</p>{/if}
    <div class="row-field">
      <input
        class="input"
        class:bad={!!nameProblem}
        bind:value={name}
        maxlength="40"
        aria-label="Your name"
        aria-invalid={!!nameProblem}
        aria-describedby={nameProblem ? 'name-err' : undefined}
        disabled={nameSaving}
        oninput={() => (nameProblem = '')}
        onblur={saveName}
        onkeydown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()}
      />
    </div>
    {#if nameProblem}<p id="name-err" class="v2-cap err" role="alert">{nameProblem}</p>{/if}
    {#if nameSaving}<p class="v2-cap status" role="status">Saving…</p>{:else if nameStatus}<p class="v2-cap status" role="status">{nameStatus}</p>{/if}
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
</main>

<style>
  .card {
    margin-top: 14px; padding: 18px; background: var(--surface);
    border-radius: var(--r-lg); box-shadow: inset 0 0 0 1px var(--card-border), var(--card-glow);
  }
  .card:first-of-type { margin-top: 0; }
  .who { display: flex; align-items: center; gap: 12px; }
  .who-text { flex: 1; min-width: 0; }
  .av-btn { padding: 0; border: 0; background: none; border-radius: 50%; cursor: pointer; flex: none; }
  .av-btn:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
  .change { flex: none; min-height: 44px; padding: 0 14px; font-size: 14px; }
  .picker-wrap { margin-top: 16px; }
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
  .input:disabled { opacity: 0.7; }
  .err { color: var(--owe); margin: 6px 2px 0; }
  .status { margin: 8px 2px 0; color: var(--owed); }
  .save { width: 100%; margin-top: 16px; flex: none; }
  .save:disabled { opacity: 0.7; cursor: default; }
  .npub {
    margin: 12px 0 0; padding: 12px 14px; border-radius: 14px; background: var(--bg); box-shadow: inset 0 0 0 1px var(--rule);
    font-size: 14px; line-height: 1.5; color: var(--ink); overflow-wrap: anywhere; word-break: break-all; user-select: all;
  }
  .copy { width: 100%; height: 48px; margin-top: 12px; }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  .spinner { width: 18px; height: 18px; border-radius: 50%; border: 2px solid currentColor; border-right-color: transparent; animation: spin 0.8s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) { .spinner { animation: none; } }
</style>
