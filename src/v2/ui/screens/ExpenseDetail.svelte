<script lang="ts">
  import { messageFor } from '../../userError';
  import { onBack } from '../../back';
  import Avatar from '../components/Avatar.svelte';
  import { deleteExpense } from '../../sync/writes';
  import type { Expense, SplitType } from '../../../domain/entities/Expense';
  import { nameIn, type GroupData } from '../data';
  import { expenseImpact, formatMoney, localeFor } from '../viewModel';

  interface Props {
    me: string;
    data: GroupData;
    expense: Expense;
    onClose: () => void;
    onEdit: () => void;
    onDeleted: () => void;
  }

  let { me, data, expense, onClose, onEdit, onDeleted }: Props = $props();

  const currency = $derived(expense.amount.currency);
  const money = (cents: number) => formatMoney(cents, currency);
  const person = (pubkey: string) => ({
    pubkey,
    label: nameIn(data.group, pubkey, me),
    avatarName: data.group.getMember(pubkey)?.displayName ?? nameIn(data.group, pubkey, me),
  });

  const payers = $derived(
    [...expense.paidBy]
      .sort((a, b) => b.amount.amountCents - a.amount.amountCents)
      .map((p) => ({ ...person(p.pubkey), cents: p.amount.amountCents })),
  );
  /** Everyone with a share, you first, then biggest share first. */
  const shares = $derived(
    [...expense.splits]
      .filter((s) => s.amount.amountCents !== 0)
      .sort((a, b) => (a.pubkey === me ? -1 : b.pubkey === me ? 1 : b.amount.amountCents - a.amount.amountCents))
      .map((s) => ({ ...person(s.pubkey), cents: s.amount.amountCents })),
  );

  const SPLIT_LABELS: Record<SplitType, string> = {
    EQUAL: 'Split equally',
    EXACT: 'Split by exact amounts',
    PERCENTAGE: 'Split by percentage',
    SHARES: 'Split by shares',
    ADJUSTMENT: 'Split equally, with adjustments',
  };
  const splitLabel = $derived(`${SPLIT_LABELS[expense.splitType] ?? 'Split'} · ${shares.length} ${shares.length === 1 ? 'person' : 'people'}`);

  const impact = $derived(expenseImpact(expense, me));
  const impactText = $derived.by(() => {
    switch (impact.kind) {
      case 'lent': return `You get back ${money(impact.cents)}`;
      case 'borrowed': return `You owe ${money(impact.cents)}`;
      case 'even': return "You're even on this one";
      default: return "You're not part of this expense";
    }
  });

  const dateText = $derived(
    new Intl.DateTimeFormat(localeFor(currency), { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(expense.date),
  );
  const addedBy = $derived(nameIn(data.group, expense.createdBy, me));

  let confirming = $state(false);
  // The phone's Back cancels the delete question before closing the details.
  $effect(() => onBack(() => (confirming ? (deleting || (confirming = false), true) : false)));
  let deleting = $state(false);
  let problem = $state('');

  async function remove() {
    if (deleting) return;
    deleting = true;
    problem = '';
    try {
      await deleteExpense(data.group.id, expense.id);
      onDeleted();
    } catch (e) {
      console.error('Delete expense failed', e);
      problem = messageFor(e, 'Could not delete this expense');
      deleting = false;
      confirming = false;
    }
  }

  function onKeydown(e: KeyboardEvent) {
    if (e.key !== 'Escape') return;
    if (confirming) {
      if (!deleting) confirming = false;
    } else onClose();
  }
</script>

<svelte:window onkeydown={onKeydown} />

<div class="screen" role="dialog" aria-modal="true" aria-labelledby="detail-title">
  <div class="page">
    <header class="v2-topbar">
      <button class="v2-icon-btn" aria-label="Back to {data.group.name}" onclick={onClose}>
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
      </button>
      <span class="ctx">{data.group.name}</span>
      <button class="edit" onclick={onEdit}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4z" /><path d="M13.5 6.5l4 4" /></svg>
        Edit
      </button>
    </header>

    <section class="hero">
      <span class="v2-cat cat" aria-hidden="true">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" /><path d="M9 8h6M9 12h6" /></svg>
      </span>
      <h1 id="detail-title" class="title">{expense.title}</h1>
      <p class="display amount">{money(expense.amount.amountCents)}</p>
      <p class="meta">
        {dateText} · Added by {addedBy}{#if expense.version > 1}<span class="edited">Edited</span>{/if}
      </p>
      <p class="impact {impact.kind}">{impactText}</p>
    </section>

    <section class="card" aria-labelledby="paid-h">
      <h2 id="paid-h" class="v2-label">{payers.length === 1 ? 'Paid by' : `Paid by ${payers.length} people`}</h2>
      <ul class="rows">
        {#each payers as p (p.pubkey)}
          <li class="row">
            <Avatar pubkey={p.pubkey} name={p.avatarName} />
            <span class="who">{p.label}</span>
            <span class="amt">{money(p.cents)}</span>
          </li>
        {/each}
      </ul>
    </section>

    <section class="card" aria-labelledby="split-h">
      <h2 id="split-h" class="v2-label">{splitLabel}</h2>
      <ul class="rows">
        {#each shares as s (s.pubkey)}
          <li class="row">
            <Avatar pubkey={s.pubkey} name={s.avatarName} />
            <span class="who">{s.label}{#if s.cents < 0}<span class="note"> gets extra back</span>{/if}</span>
            <span class="amt">{money(s.cents)}</span>
          </li>
        {/each}
      </ul>
    </section>

    {#if problem}<p class="problem" role="alert">{problem}</p>{/if}

    <button class="danger-btn" onclick={() => (confirming = true)}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" /></svg>
      Delete expense
    </button>
  </div>
</div>

{#if confirming}
  <div class="scrim" role="presentation" onclick={() => !deleting && (confirming = false)}></div>
  <div class="sheet" role="alertdialog" aria-modal="true" aria-labelledby="del-title" aria-describedby="del-body">
    <div class="grabber" aria-hidden="true"></div>
    <span class="warn-ic" aria-hidden="true">
      <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" /></svg>
    </span>
    <h2 id="del-title" class="display sheet-title">Are you sure you want to delete this expense?</h2>
    <p id="del-body" class="del-body">
      “{expense.title}” ({money(expense.amount.amountCents)}) will be removed for everyone in {data.group.name}, and balances will change. This can’t be undone.
    </p>
    <div class="del-actions">
      <button class="v2-pill quiet" onclick={() => (confirming = false)} disabled={deleting}>Keep it</button>
      <button class="v2-pill danger" onclick={remove} disabled={deleting}>
        {#if deleting}<span class="spinner" aria-hidden="true"></span><span class="sr">Deleting</span>{:else}Yes, delete{/if}
      </button>
    </div>
  </div>
{/if}

<style>
  .screen { position: fixed; inset: 0; z-index: 30; background: var(--bg); overflow-y: auto; }
  .page { width: 100%; max-width: 600px; margin: 0 auto; padding: calc(8px + var(--safe-top)) 20px calc(32px + var(--safe-bottom)); }
  .ctx {
    flex: 1; min-width: 0; text-align: center; font-size: 15px; font-weight: 600; color: var(--ink-2);
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
  .edit {
    display: inline-flex; align-items: center; gap: 6px; height: 44px; padding: 0 18px; border: 0; border-radius: 22px;
    background: var(--accent); color: var(--on-accent); font-size: 15px; font-weight: 600; cursor: pointer;
    transition: background var(--t-micro) var(--ease);
  }
  .edit:hover { background: var(--accent-hover); }
  .edit:focus-visible, .danger-btn:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }

  .hero { display: flex; flex-direction: column; align-items: center; text-align: center; padding: 24px 0 20px; }
  .cat { width: 52px; height: 52px; background: var(--accent-soft); color: var(--accent-hover); }
  :global([data-theme='dark']) .cat { color: var(--accent); }
  .title { margin: 14px 0 0; font-size: 20px; font-weight: 600; line-height: 1.3; letter-spacing: normal; color: var(--ink); overflow-wrap: anywhere; }
  .amount { margin: 6px 0 0; font-size: 56px; line-height: 1.05; color: var(--ink); overflow-wrap: anywhere; }
  .meta { margin: 10px 0 0; font-size: 14px; color: var(--ink-3); display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: 6px; }
  .edited { height: 22px; padding: 0 8px; border-radius: 11px; background: var(--surface-2); color: var(--ink-2); font-size: 12px; font-weight: 600; display: inline-flex; align-items: center; }
  .impact { margin: 14px 0 0; padding: 8px 14px; border-radius: 999px; font-size: 15px; font-weight: 600; background: var(--surface-2); color: var(--ink-2); }
  .impact.lent { background: var(--owed-soft); color: var(--owed); }
  .impact.borrowed { background: var(--owe-soft); color: var(--owe); }

  .card { background: var(--surface); box-shadow: inset 0 0 0 1px var(--card-border), var(--card-glow); border-radius: var(--r-lg); padding: 16px 16px 6px; margin-top: 12px; }
  .card h2 { margin: 0 0 4px; }
  .rows { list-style: none; margin: 0; padding: 0; }
  .row { display: flex; align-items: center; gap: 12px; min-height: 56px; }
  .row + .row { border-top: 1px solid var(--rule); }
  .who { flex: 1; min-width: 0; font-size: 16px; font-weight: 500; color: var(--ink); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .note { font-weight: 400; color: var(--ink-3); font-size: 14px; }
  .amt { font-size: 16px; font-weight: 600; color: var(--ink); font-variant-numeric: tabular-nums; }

  .problem { margin: 16px 4px 0; color: var(--owe); font-size: 14px; font-weight: 500; }
  .danger-btn {
    width: 100%; margin-top: 24px; height: 52px; border: 0; border-radius: 26px; cursor: pointer;
    display: flex; align-items: center; justify-content: center; gap: 8px;
    background: var(--owe-soft); color: var(--owe); font-size: 16px; font-weight: 600;
    transition: box-shadow var(--t-micro) var(--ease);
  }
  .danger-btn:hover { box-shadow: inset 0 0 0 1px var(--owe); }

  .scrim { position: fixed; inset: 0; background: var(--scrim); z-index: 50; }
  .sheet {
    position: fixed; left: 50%; bottom: 0; transform: translateX(-50%); z-index: 51;
    width: min(100%, 600px); background: var(--surface); border-radius: 28px 28px 0 0;
    padding: 10px 20px calc(20px + var(--safe-bottom));
  }
  .grabber { width: 40px; height: 5px; border-radius: 3px; background: var(--surface-3); margin: 0 auto 16px; }
  .warn-ic { width: 52px; height: 52px; border-radius: 16px; display: grid; place-items: center; background: var(--owe-soft); color: var(--owe); }
  .sheet-title { font-size: 26px; line-height: 1.2; margin: 14px 0 0; }
  .del-body { margin: 10px 0 0; font-size: 15px; line-height: 1.5; color: var(--ink-2); overflow-wrap: anywhere; }
  .del-actions { display: flex; gap: 12px; margin-top: 24px; }
  .del-actions .v2-pill { flex: 1; height: 52px; }
  .v2-pill.danger { background: var(--owe); color: var(--on-accent); font-weight: 600; }
  .v2-pill.danger:hover:not(:disabled) { filter: brightness(0.95); }
  .del-actions .v2-pill:disabled { opacity: 0.6; cursor: default; }
  .spinner { width: 18px; height: 18px; border-radius: 50%; border: 2px solid currentColor; border-right-color: transparent; animation: spin 0.8s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
  .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
  @media (prefers-reduced-motion: reduce) { .spinner { animation: none; } }
</style>
