<script lang="ts">
  import { messageFor } from '../../userError';
  import QrCode from './QrCode.svelte';
  import { createInviteLink } from '../../sync/writes';
  import { canShare as shareAvailable, shareLink } from '../../share';

  interface Props {
    groupId: string;
    groupName: string;
    onClose: () => void;
  }

  let { groupId, groupName, onClose }: Props = $props();

  let link = $state<string | null>(null);
  /** False when the link was made offline: it works once this phone is back online. */
  let published = $state(true);
  let problem = $state('');
  let copied = $state(false);
  let showQr = $state(false);
  /** Share to any app (WhatsApp, Telegram, Messages…): the phone's share sheet, in the browser or the Android app. */
  const canShare = shareAvailable();

  async function make() {
    problem = '';
    link = null;
    try {
      const made = await createInviteLink(groupId);
      published = made.published;
      link = made.link;
    } catch (e) {
      problem = messageFor(e, 'Could not make an invite link');
    }
  }

  $effect(() => {
    void groupId;
    make();
  });

  async function copy() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      copied = true;
      setTimeout(() => (copied = false), 2000);
    } catch {
      problem = 'Couldn’t copy automatically. Press and hold the link to copy it.';
    }
  }

  async function share() {
    if (!link) return;
    // Closing the share sheet without picking an app is fine; nothing to show.
    await shareLink({ title: `Join ${groupName} on SliceWyse`, text: `Join "${groupName}" on SliceWyse to split expenses`, url: link });
  }

  function onKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') onClose();
  }
</script>

<svelte:window onkeydown={onKeydown} />

<div class="scrim" role="presentation" onclick={onClose}></div>
<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="invite-title">
  <div class="grabber" aria-hidden="true"></div>
  <header class="top">
    <h2 id="invite-title" class="display title">Invite people</h2>
    <button class="v2-icon-btn" aria-label="Close" onclick={onClose}>
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
    </button>
  </header>
  <p class="lead">Anyone with this link can ask to join <b>{groupName}</b>. They’re let in automatically the next time someone in the group opens SliceWyse.</p>

  {#if problem && !link}
    <div class="problem" role="alert">
      <p>{problem}</p>
      <button class="v2-pill quiet" style="flex:none" onclick={make}>Try again</button>
    </div>
  {:else if !link}
    <div class="making" aria-busy="true"><span class="spinner" aria-hidden="true"></span>Making a private link…</div>
  {:else}
    {#if showQr}
      <div class="qr-wrap"><QrCode text={link} label="QR code for the invite link to {groupName}" /></div>
      <p class="v2-cap center">Scan with a phone camera</p>
    {:else}
      <p class="link" aria-label="Invite link">{link}</p>
    {/if}

    <div class="actions">
      {#if canShare}
        <button class="v2-pill primary" onclick={share}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12M7 8l5-5 5 5M5 13v7h14v-7" /></svg>
          Share link
        </button>
      {/if}
      <button class="v2-pill" class:primary={!canShare} class:quiet={canShare} onclick={copy} aria-live="polite">
        {copied ? 'Copied' : 'Copy link'}
      </button>
      <button class="v2-pill quiet icon" aria-label={showQr ? 'Show link' : 'Show QR code'} aria-pressed={showQr} onclick={() => (showQr = !showQr)}>
        {#if showQr}
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1" /><path d="M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1" /></svg>
        {:else}
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><path d="M14 14h3v3h-3zM20 14v.01M14 20h.01M17 17h4v4" /></svg>
        {/if}
      </button>
    </div>
    {#if problem}<p class="v2-cap err" role="alert">{problem}</p>{/if}
    {#if !published}
      <p class="offline-note" role="status">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
        <span>You’re offline. You can share the link now; it starts working once this phone is back online.</span>
      </p>
    {/if}
    <p class="v2-cap fine">The link works for 7 days. Only people in the group can see who used it.</p>
  {/if}
</div>

<style>
  .scrim { position: fixed; inset: 0; background: var(--scrim); z-index: 50; }
  .sheet {
    position: fixed; left: 50%; bottom: 0; transform: translateX(-50%); z-index: 51;
    width: min(100%, 600px); max-height: calc(100dvh - 48px); overflow-y: auto;
    background: var(--surface); border-radius: 28px 28px 0 0; padding: 10px 20px calc(24px + var(--safe-bottom));
  }
  .grabber { width: 40px; height: 5px; border-radius: 3px; background: var(--surface-3); margin: 0 auto 10px; }
  .top { display: flex; align-items: center; justify-content: space-between; }
  .title { font-size: 28px; line-height: 1.15; margin: 0; }
  .lead { margin: 6px 0 18px; font-size: 15px; color: var(--ink-2); }
  .lead b { color: var(--ink); font-weight: 600; }
  .link {
    margin: 0; padding: 14px 16px; border-radius: 14px; background: var(--bg); box-shadow: inset 0 0 0 1px var(--rule);
    font: 13px/1.45 ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--ink-2);
    word-break: break-all; max-height: 96px; overflow: hidden; user-select: all;
  }
  .qr-wrap { display: flex; justify-content: center; }
  .center { text-align: center; margin: 8px 0 0; }
  .actions { display: flex; gap: 10px; margin-top: 16px; }
  .fine { margin: 12px 2px 0; }
  .offline-note {
    display: flex; gap: 8px; align-items: flex-start; margin: 12px 0 0; padding: 12px 14px; border-radius: 14px;
    background: var(--bg); box-shadow: inset 0 0 0 1px var(--rule); font-size: 14px; color: var(--ink-2);
  }
  .offline-note svg { flex: none; margin-top: 2px; color: var(--warn); }
  .err { color: var(--owe); margin: 10px 2px 0; }
  .making { display: flex; align-items: center; gap: 10px; padding: 18px 4px; color: var(--ink-2); font-size: 15px; }
  .problem { display: flex; flex-direction: column; align-items: flex-start; gap: 12px; padding: 16px; border-radius: 14px; background: var(--owe-soft); color: var(--owe); }
  .problem p { margin: 0; font-size: 15px; font-weight: 500; }
  .spinner { width: 18px; height: 18px; border-radius: 50%; border: 2px solid currentColor; border-right-color: transparent; animation: spin 0.8s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) { .spinner { animation: none; } }
</style>
