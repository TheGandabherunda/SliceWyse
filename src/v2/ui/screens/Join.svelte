<script lang="ts">
  import { messageFor } from '../../userError';
  import { parseInvite } from '../../sync/invites';
  import { currentSync, onSyncChange, startSync, syncNow } from '../../sync/syncRuntime';
  import { inviteKeys } from '../../sync/invites';

  interface Props {
    /** The full address that was opened (its #/join/… part holds the invite). */
    link: string;
    onJoined: (groupId: string) => void;
    onCancel: () => void;
  }

  let { link, onJoined, onCancel }: Props = $props();

  const parsed = $derived(parseInvite(link));
  type Stage = 'preview' | 'asking' | 'waiting' | 'unsupported' | 'error';
  let stage = $state<Stage>('preview');
  let problem = $state('');

  /** Already asked on this device (e.g. the app was closed while waiting)? */
  async function alreadyAsked(): Promise<boolean> {
    if (!parsed.ok) return false;
    const sync = currentSync() ?? (await startSync());
    if (!sync) return false;
    const hash = inviteKeys(parsed.invite.secret).hash;
    const pending = (await sync.pendingJoins()).find((p) => p.hash === hash);
    if (pending?.joinedGroupId) {
      onJoined(pending.joinedGroupId);
      return true;
    }
    return !!pending;
  }

  $effect(() => {
    void link;
    alreadyAsked().then((asked) => {
      if (asked && stage === 'preview') stage = 'waiting';
    });
  });

  async function join() {
    if (!parsed.ok) return;
    problem = '';
    stage = 'asking';
    try {
      const sync = currentSync() ?? (await startSync());
      if (!sync) {
        stage = 'unsupported';
        return;
      }
      const alreadyIn = await sync.requestJoin(parsed.invite);
      if (alreadyIn) {
        onJoined(alreadyIn);
        return;
      }
      stage = 'waiting';
      void syncNow();
    } catch (e) {
      problem = messageFor(e, 'Something went wrong. Try again.');
      stage = 'error';
    }
  }

  // While waiting, check after every sync round (and every few seconds) whether this invite
  // has been joined. Read the saved state rather than the round's result: the join may have
  // happened in a round this screen didn't hear, or been recorded without being reported.
  $effect(() => {
    if (stage !== 'waiting' || !parsed.ok) return;
    const hash = inviteKeys(parsed.invite.secret).hash;
    let done = false;
    const check = async () => {
      if (done) return;
      const sync = currentSync();
      const joinedId = sync && (await sync.pendingJoins()).find((p) => p.hash === hash)?.joinedGroupId;
      if (joinedId && !done) {
        done = true;
        onJoined(joinedId);
      }
    };
    const stop = onSyncChange(() => void check());
    const timer = setInterval(() => void check(), 4000);
    void check();
    return () => {
      done = true;
      stop();
      clearInterval(timer);
    };
  });
</script>

<div class="screen" role="dialog" aria-modal="true" aria-labelledby="join-title">
  <main class="v2-page page">
    <header class="v2-topbar">
      <button class="v2-icon-btn" aria-label="Close" onclick={onCancel}>
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
      </button>
    </header>

    {#if !parsed.ok}
      <h1 id="join-title" class="display v2-page-title">Can’t open this invite</h1>
      <div class="v2-empty" style="margin-top:20px">
        <p>{parsed.problem}</p>
        <button class="v2-pill quiet" style="flex:none" onclick={onCancel}>Go to Home</button>
      </div>
    {:else}
      <p class="from"><b>{parsed.invite.invitedBy}</b> invited you to split expenses</p>
      <section class="card">
        <span class="v2-tile t2 icon" aria-hidden="true">
          <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c.8-3.5 3.4-5.5 6.5-5.5s5.7 2 6.5 5.5" /><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14.8c1.8.8 3 2.6 3.5 5.2" /></svg>
        </span>
        <h1 id="join-title" class="display name">{parsed.invite.groupName}</h1>
      </section>

      {#if stage === 'waiting'}
        <div class="waiting" role="status" aria-live="polite">
          <span class="pulse" aria-hidden="true"></span>
          <div>
            <p class="w-title">Waiting for someone in the group</p>
            <p class="v2-cap">You’ll be let in automatically the next time anyone in “{parsed.invite.groupName}” opens SliceWyse. You can close the app; it carries on when you come back.</p>
          </div>
        </div>
      {:else if stage === 'unsupported'}
        <div class="v2-empty" role="alert" style="margin-top:20px">
          <p>Encrypted groups need an account whose key is kept on this device. Accounts signed in with a browser extension get this in a later update.</p>
        </div>
      {:else}
        <p class="note">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></svg>
          <span>End-to-end encrypted. Only people in the group can read its expenses.</span>
        </p>
        {#if stage === 'error'}<p class="v2-cap err" role="alert">{problem}</p>{/if}
      {/if}
    {/if}
  </main>

  {#if parsed.ok && (stage === 'preview' || stage === 'asking' || stage === 'error')}
    <div class="bottom">
      <button class="v2-pill primary join" onclick={join} disabled={stage === 'asking'}>
        {#if stage === 'asking'}<span class="spinner" aria-hidden="true"></span>Asking to join…{:else}Join group{/if}
      </button>
    </div>
  {:else if parsed.ok && stage === 'waiting'}
    <div class="bottom">
      <button class="v2-pill quiet join" onclick={onCancel}>Go to Home</button>
    </div>
  {/if}
</div>

<style>
  .screen { position: fixed; inset: 0; z-index: 40; background: var(--bg); display: flex; flex-direction: column; overflow: hidden; }
  .page { flex: 1; overflow-y: auto; padding-bottom: 24px; }
  .from { margin: 8px 4px 0; font-size: 15px; color: var(--ink-2); }
  .from b { color: var(--ink); font-weight: 600; }
  .card {
    margin-top: 16px; padding: 28px 20px; text-align: center; background: var(--surface);
    border-radius: var(--r-lg); box-shadow: inset 0 0 0 1px var(--card-border);
  }
  .icon { width: 72px; height: 72px; border-radius: 22px; margin: 0 auto 14px; }
  .name { font-size: 34px; line-height: 1.15; margin: 0; overflow-wrap: anywhere; }
  .note { display: flex; gap: 10px; align-items: flex-start; margin: 18px 4px 0; font-size: 13px; color: var(--ink-3); }
  .note svg { flex: none; margin-top: 2px; }
  .waiting {
    display: flex; gap: 14px; align-items: flex-start; margin-top: 18px; padding: 16px;
    border-radius: 18px; background: var(--surface); box-shadow: inset 0 0 0 1px var(--card-border);
  }
  .w-title { margin: 0 0 4px; font-size: 16px; font-weight: 600; }
  .waiting .v2-cap { margin: 0; }
  .pulse { flex: none; width: 12px; height: 12px; margin-top: 6px; border-radius: 50%; background: var(--accent); animation: pulse 1.6s ease-in-out infinite; }
  @keyframes pulse { 50% { opacity: 0.35; transform: scale(0.8); } }
  .err { color: var(--owe); margin: 12px 4px 0; }
  .bottom { flex: none; width: 100%; max-width: 600px; margin: 0 auto; padding: 12px 20px calc(20px + var(--safe-bottom)); }
  .join { width: 100%; height: 54px; border-radius: 27px; }
  .join:disabled { opacity: 0.7; cursor: default; }
  .spinner { width: 18px; height: 18px; border-radius: 50%; border: 2px solid currentColor; border-right-color: transparent; animation: spin 0.8s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) { .spinner, .pulse { animation: none; } }
</style>
