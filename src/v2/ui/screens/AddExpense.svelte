<script lang="ts">
  import Avatar from '../components/Avatar.svelte';
  import SplitSheet from '../components/SplitSheet.svelte';
  import { addExpense, deleteExpense, updateExpense } from '../../sync/writes';
  import type { Expense } from '../../../domain/entities/Expense';
  import { calculateSplit, checkPayers } from '../../../domain/services/SplitCalculator';
  import type { GroupData } from '../data';
  import { nameIn } from '../data';
  import {
    buildSplitRequest,
    currencySymbol,
    describeDate,
    describeSplit,
    displayAmount,
    formFromExpense,
    isoDate,
    isoToTimestamp,
    newSplitForm,
    parseDecimal,
    plainNumber,
    pressKey,
    sanitizeDecimal,
    toCents,
  } from '../expenseForm';
  import { formatMoney } from '../viewModel';

  interface Props {
    me: string;
    data: GroupData;
    /** When set, the form opens with this expense filled in and Save changes it. */
    editing?: Expense;
    onClose: () => void;
    onSaved: () => void;
  }

  let { me, data, editing, onClose, onSaved }: Props = $props();

  const currency = $derived(data.group.currency);
  /** You first, then everyone else in the group. */
  const people = $derived(
    [...data.group.members]
      .map((m) => ({ pubkey: m.pubkey.value, name: m.pubkey.value === me ? 'You' : m.displayName, avatarName: m.displayName }))
      .sort((a, b) => (a.pubkey === me ? -1 : b.pubkey === me ? 1 : 0)),
  );
  const pubkeys = $derived(people.map((p) => p.pubkey));

  // svelte-ignore state_referenced_locally
  const start = editing ? formFromExpense(editing, data.group.members.map((m) => m.pubkey.value)) : null;
  let amountText = $state(start?.amountText ?? '');
  let title = $state(start?.title ?? '');
  let dateIso = $state(start?.dateIso ?? isoDate(Date.now()));
  // svelte-ignore state_referenced_locally
  let split = $state(start?.split ?? newSplitForm(data.group.members.map((m) => m.pubkey.value)));
  let payerMode = $state<'single' | 'multiple'>(start?.payerMode ?? 'single');
  // svelte-ignore state_referenced_locally
  let payer = $state(start?.payer ?? me);
  let payerAmounts = $state<Record<string, string>>(start?.payerAmounts ?? {});

  let sheet = $state<null | 'split' | 'payer' | 'delete'>(null);
  let saving = $state(false);
  let deleting = $state(false);
  let saveError = $state('');
  let dateInput = $state<HTMLInputElement>();

  const totalCents = $derived(toCents(amountText));
  const splitResult = $derived(calculateSplit(buildSplitRequest(split, pubkeys, totalCents)));
  const payerResult = $derived(
    payerMode === 'single'
      ? checkPayers({ totalCents, paid: { [payer]: totalCents } })
      : checkPayers({
          totalCents,
          paid: Object.fromEntries(pubkeys.map((p) => [p, Math.max(0, parseDecimal(payerAmounts[p] ?? '') ?? 0)])),
        }),
  );

  const payerLabel = $derived.by(() => {
    if (payerMode === 'single') return nameIn(data.group, payer, me);
    if (!payerResult.ok) return payerResult.problem;
    const names = Object.keys(payerResult.amounts).map((p) => nameIn(data.group, p, me));
    return names.length <= 2 ? names.join(' & ') : `${names.length} people`;
  });

  /** First thing stopping Save, in the order people fill the form in. */
  const blocker = $derived.by(() => {
    if (totalCents <= 0) return 'Enter an amount';
    if (!title.trim()) return 'Add a description';
    if (!payerResult.ok) return payerResult.problem;
    if (!splitResult.ok) return splitResult.problem;
    return '';
  });

  function press(key: string) {
    amountText = pressKey(amountText, key);
    saveError = '';
  }

  function onKeydown(e: KeyboardEvent) {
    if (sheet || e.target instanceof HTMLInputElement) return;
    if (/^\d$/.test(e.key) || e.key === '.') press(e.key);
    else if (e.key === 'Backspace') press('back');
    else if (e.key === 'Escape') onClose();
    else return;
    e.preventDefault();
  }

  function openDate() {
    const el = dateInput;
    if (!el) return;
    if (typeof el.showPicker === 'function') {
      try {
        el.showPicker();
        return;
      } catch {
        /* fall through to focus */
      }
    }
    el.focus();
    el.click();
  }

  function startMultiplePayers() {
    payerMode = 'multiple';
    if (Object.values(payerAmounts).every((v) => !v)) {
      payerAmounts = Object.fromEntries(pubkeys.map((p) => [p, p === payer && totalCents > 0 ? plainNumber(totalCents) : '']));
    }
  }

  async function save() {
    if (blocker || saving || !splitResult.ok || !payerResult.ok) return;
    saving = true;
    saveError = '';
    try {
      const input = {
        groupId: data.group.id,
        title: title.trim(),
        amountCents: totalCents,
        currency,
        payerAmounts: payerResult.amounts,
        splitType: split.mode,
        splitAmounts: splitResult.amounts,
        // Keep an edited expense's time of day when its date hasn't changed.
        date: editing && dateIso === isoDate(editing.date) ? editing.date : isoToTimestamp(dateIso),
      };
      if (editing) await updateExpense(editing.id, editing.version, input);
      else await addExpense(input);
      onSaved();
    } catch (e) {
      console.error('Save expense failed', e);
      saveError = e instanceof Error ? e.message : 'Could not save this expense';
      saving = false;
    }
  }

  async function remove() {
    if (!editing || deleting) return;
    deleting = true;
    saveError = '';
    try {
      await deleteExpense(data.group.id, editing.id);
      onSaved();
    } catch (e) {
      console.error('Delete expense failed', e);
      saveError = e instanceof Error ? e.message : 'Could not delete this expense';
      deleting = false;
      sheet = null;
    }
  }
</script>

<svelte:window onkeydown={onKeydown} />

<div class="screen" role="dialog" aria-modal="true" aria-labelledby="add-title">
  <div class="page">
    <header class="v2-topbar">
      <button class="v2-icon-btn" aria-label="Close without saving" onclick={onClose}>
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
      </button>
      <h1 id="add-title" class="ctx">{data.group.name}</h1>
      <button class="save" onclick={save} disabled={!!blocker || saving} aria-describedby="save-hint">
        {#if saving}<span class="spinner" aria-hidden="true"></span><span class="sr">Saving</span>{:else}Save{/if}
      </button>
    </header>

    <div class="amount" aria-live="polite" aria-label="Amount {formatMoney(totalCents, currency)}">
      <span class="display sym">{currencySymbol(currency)}</span><span class="display num" class:empty={!amountText}>{displayAmount(amountText, currency)}</span><span class="caret" aria-hidden="true"></span>
    </div>
    <p class="cur"><span class="curchip">{currency}</span></p>

    <label class="desc">
      <span class="v2-cat cat" aria-hidden="true">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" /><path d="M9 8h6M9 12h6" /></svg>
      </span>
      <input bind:value={title} placeholder="What was it for?" aria-label="Description" maxlength="80" enterkeyhint="done" />
    </label>

    <div class="opts">
      <button class="opt" onclick={() => (sheet = 'payer')} class:bad={!payerResult.ok && totalCents > 0}>
        {#if payerMode === 'single'}<Avatar pubkey={payer} name={data.group.getMember(payer)?.displayName ?? nameIn(data.group, payer, me)} size="sm" />{/if}
        <span class="grow"><span class="k">Paid by</span><span class="v">{payerLabel}</span></span>
      </button>
      <button class="opt" onclick={openDate}>
        <span class="grow"><span class="k">Date</span><span class="v">{describeDate(dateIso)}</span></span>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" class="chev"><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></svg>
        <input class="date-input" type="date" bind:value={dateIso} max={isoDate(Date.now())} bind:this={dateInput} tabindex="-1" aria-hidden="true" />
      </button>
      <button class="opt wide" onclick={() => (sheet = 'split')} class:bad={!splitResult.ok && totalCents > 0}>
        <span class="grow"><span class="k">Split</span><span class="v">{totalCents > 0 ? describeSplit(split, splitResult, currency) : 'Equally · everyone'}</span></span>
        <svg class="chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
      </button>
    </div>

    <p id="save-hint" class="hint" class:err={!!saveError} role={saveError ? 'alert' : undefined}>
      {saveError || (blocker && (amountText || title) ? blocker : '')}
    </p>
    {#if editing}
      <button class="v2-link delete" onclick={() => (sheet = 'delete')}>Delete expense</button>
    {/if}
  </div>

  <div class="keypanel">
    <div class="keypad" role="group" aria-label="Amount keypad">
      {#each ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0'] as k (k)}
        <button onclick={() => press(k)} aria-label={k === '.' ? 'Decimal point' : k}>{k}</button>
      {/each}
      <button onclick={() => press('back')} aria-label="Delete last digit">
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 5H9l-6 7 6 7h12zM17 9l-6 6M11 9l6 6" /></svg>
      </button>
    </div>
  </div>
</div>

{#if sheet === 'split'}
  <SplitSheet {people} bind:form={split} result={splitResult} {totalCents} {currency} onDone={() => (sheet = null)} />
{:else if sheet === 'payer'}
  <div class="scrim" role="presentation" onclick={() => (sheet = null)}></div>
  <div class="sheet" role="dialog" aria-modal="true" aria-labelledby="payer-title">
    <div class="grabber" aria-hidden="true"></div>
    <header class="sheet-top">
      <h2 id="payer-title" class="display sheet-title">Who paid?</h2>
      <button class="v2-pill primary" style="flex:none;height:44px" onclick={() => (sheet = null)} disabled={payerMode === 'multiple' && !payerResult.ok && totalCents > 0}>Done</button>
    </header>

    {#if payerMode === 'single'}
      <ul class="plist">
        {#each people as p (p.pubkey)}
          <li>
            <button class="prow" aria-pressed={payer === p.pubkey} onclick={() => { payer = p.pubkey; sheet = null; }}>
              <Avatar pubkey={p.pubkey} name={p.avatarName} />
              <span class="who">{p.name}</span>
              <span class="radio" class:on={payer === p.pubkey} aria-hidden="true"></span>
            </button>
          </li>
        {/each}
      </ul>
      <button class="v2-link more" onclick={startMultiplePayers}>More than one person paid</button>
    {:else}
      <ul class="plist">
        {#each people as p (p.pubkey)}
          <li class="prow static">
            <Avatar pubkey={p.pubkey} name={p.avatarName} />
            <span class="who">{p.name}</span>
            <label class="field">
              <span class="unit" aria-hidden="true">{currencySymbol(currency)}</span>
              <input
                inputmode="decimal"
                placeholder="0"
                aria-label="Amount {p.name} paid"
                value={payerAmounts[p.pubkey] ?? ''}
                oninput={(e) => (payerAmounts[p.pubkey] = e.currentTarget.value = sanitizeDecimal(e.currentTarget.value))}
              />
            </label>
          </li>
        {/each}
      </ul>
      <p class="status" class:bad={!payerResult.ok} role="status" aria-live="polite">
        {#if payerResult.ok}
          Adds up to {formatMoney(totalCents, currency)} exactly
        {:else}
          {payerResult.problem}{#if payerResult.remaining} · {formatMoney(Math.abs(payerResult.remaining), currency)} {payerResult.remaining > 0 ? 'left' : 'too much'}{/if}
        {/if}
      </p>
      <button class="v2-link more" onclick={() => (payerMode = 'single')}>Just one person paid</button>
    {/if}
  </div>
{:else if sheet === 'delete' && editing}
  <div class="scrim" role="presentation" onclick={() => !deleting && (sheet = null)}></div>
  <div class="sheet" role="alertdialog" aria-modal="true" aria-labelledby="del-title" aria-describedby="del-body">
    <div class="grabber" aria-hidden="true"></div>
    <h2 id="del-title" class="display sheet-title">Delete “{editing.title}”?</h2>
    <p id="del-body" class="del-body">It will be removed for everyone in {data.group.name}, and balances will change.</p>
    <div class="del-actions">
      <button class="v2-pill quiet" onclick={() => (sheet = null)} disabled={deleting}>Keep it</button>
      <button class="v2-pill danger" onclick={remove} disabled={deleting}>
        {#if deleting}<span class="spinner" aria-hidden="true"></span><span class="sr">Deleting</span>{:else}Delete{/if}
      </button>
    </div>
  </div>
{/if}

<style>
  .screen {
    position: fixed; inset: 0; z-index: 30; background: var(--bg);
    display: flex; flex-direction: column; overflow: hidden;
  }
  .page {
    flex: 1; overflow-y: auto; width: 100%; max-width: 600px; margin: 0 auto;
    padding: calc(8px + var(--safe-top)) 20px 16px;
  }
  .ctx {
    margin: 0; font-size: 15px; font-weight: 600; color: var(--ink-2); text-align: center;
    flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
  .save {
    min-width: 76px; height: 44px; padding: 0 20px; border: 0; border-radius: 22px; cursor: pointer;
    background: var(--accent); color: var(--on-accent); font-size: 15px; font-weight: 600;
    display: inline-grid; place-items: center; transition: background var(--t-micro) var(--ease);
  }
  .save:hover:not(:disabled) { background: var(--accent-hover); }
  .save:disabled { background: var(--surface-2); color: var(--ink-3); cursor: default; }
  .spinner { width: 18px; height: 18px; border-radius: 50%; border: 2px solid currentColor; border-right-color: transparent; animation: spin 0.8s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
  .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }

  .amount { display: flex; align-items: baseline; justify-content: center; gap: 4px; margin: 20px 0 2px; min-height: 80px; }
  .sym { font-size: 32px; color: var(--ink-3); }
  .num { font-size: 72px; line-height: 1; color: var(--ink); max-width: 100%; overflow-wrap: anywhere; }
  .num.empty { color: var(--ink-3); }
  .caret { display: inline-block; width: 2px; height: 56px; background: var(--accent); align-self: center; margin-left: 2px; animation: blink 1.1s steps(2, start) infinite; }
  @keyframes blink { to { visibility: hidden; } }
  .cur { display: flex; justify-content: center; margin: 0; }
  .curchip { height: 28px; padding: 0 12px; border-radius: 14px; background: var(--surface-2); font-size: 13px; font-weight: 600; color: var(--ink-2); display: inline-flex; align-items: center; }

  .desc { display: flex; align-items: center; gap: 12px; padding: 10px 2px; margin-top: 18px; border-bottom: 1px solid var(--rule); }
  .desc:focus-within { border-bottom-color: var(--ring); }
  .desc input { flex: 1; min-width: 0; border: 0; background: none; font: inherit; font-size: 17px; font-weight: 500; color: var(--ink); height: 40px; outline: none; }
  .desc input::placeholder { color: var(--ink-3); }
  .cat { width: 36px; height: 36px; background: var(--accent-soft); color: var(--accent-hover); }
  :global([data-theme='dark']) .cat { color: var(--accent); }

  .opts { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-top: 14px; }
  .opt {
    position: relative; background: var(--surface); box-shadow: inset 0 0 0 1px var(--card-border);
    border: 0; border-radius: 18px; padding: 12px 14px; min-height: 60px; cursor: pointer;
    display: flex; align-items: center; gap: 10px; text-align: left; color: var(--ink);
  }
  .opt:hover { background: var(--surface-2); }
  .opt.wide { grid-column: span 2; }
  .opt.bad { box-shadow: inset 0 0 0 2px var(--owe); }
  .opt .grow { flex: 1; min-width: 0; display: flex; flex-direction: column; }
  .k { font-size: 12px; color: var(--ink-3); font-weight: 500; line-height: 1.3; }
  .v { font-size: 15px; font-weight: 600; line-height: 1.3; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .opt.bad .v { color: var(--owe); white-space: normal; }
  .chev { color: var(--ink-3); flex: none; }
  .date-input { position: absolute; inset: 0; opacity: 0; pointer-events: none; }
  .hint { min-height: 20px; margin: 10px 4px 0; font-size: 13px; font-weight: 500; color: var(--ink-3); }
  .hint.err { color: var(--owe); }

  .keypanel {
    flex: none; width: 100%; max-width: 600px; margin: 0 auto;
    background: var(--surface); border-radius: 28px 28px 0 0; box-shadow: inset 0 1px 0 var(--card-border);
    padding: 10px 16px calc(14px + var(--safe-bottom));
  }
  .keypad { display: grid; grid-template-columns: repeat(3, 1fr); }
  .keypad button {
    height: 54px; border: 0; border-radius: 14px; background: none; cursor: pointer;
    font-size: 26px; font-weight: 400; color: var(--ink); display: grid; place-items: center;
  }
  .keypad button:hover, .keypad button:active { background: var(--surface-2); }

  .scrim { position: fixed; inset: 0; background: rgba(20, 16, 10, 0.45); z-index: 50; }
  .sheet {
    position: fixed; left: 50%; bottom: 0; transform: translateX(-50%); z-index: 51;
    width: min(100%, 600px); max-height: calc(100dvh - 48px); overflow-y: auto;
    background: var(--surface); border-radius: 28px 28px 0 0; padding: 10px 20px calc(20px + var(--safe-bottom));
  }
  .grabber { width: 40px; height: 5px; border-radius: 3px; background: var(--surface-3); margin: 0 auto 10px; }
  .sheet-top { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 8px; }
  .sheet-title { font-size: 28px; line-height: 1.15; margin: 0; }
  .plist { list-style: none; margin: 0; padding: 0; }
  .plist li + li { border-top: 1px solid var(--rule); }
  .prow { width: 100%; display: flex; align-items: center; gap: 12px; min-height: 64px; padding: 8px 2px; border: 0; background: none; cursor: pointer; text-align: left; color: var(--ink); }
  .prow.static { cursor: default; }
  .who { flex: 1; min-width: 0; font-size: 16px; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .radio { width: 24px; height: 24px; border-radius: 50%; box-shadow: inset 0 0 0 2px var(--surface-3); flex: none; }
  .radio.on { box-shadow: inset 0 0 0 7px var(--accent); }
  .more { margin: 8px -4px 0; }
  .delete { display: block; margin: 4px 0 0; padding: 12px 4px; min-height: 44px; color: var(--owe); }
  .del-body { margin: 12px 0 0; font-size: 15px; line-height: 1.5; color: var(--ink-2); }
  .del-actions { display: flex; gap: 12px; margin-top: 24px; }
  .v2-pill.danger { background: var(--owe-soft); color: var(--owe); font-weight: 600; }
  .v2-pill.danger:hover { box-shadow: inset 0 0 0 1px var(--owe); }
  .del-actions .v2-pill:disabled { opacity: 0.6; cursor: default; }
  .field {
    display: flex; align-items: center; gap: 4px; height: 44px; padding: 0 12px; border-radius: 12px; width: 132px; flex: none;
    background: var(--bg); box-shadow: inset 0 0 0 1px var(--rule);
  }
  .field:focus-within { box-shadow: inset 0 0 0 2px var(--ring); }
  .field input { flex: 1; min-width: 0; border: 0; background: none; font: inherit; font-size: 16px; font-weight: 600; color: var(--ink); text-align: right; outline: none; }
  .unit { color: var(--ink-3); font-size: 15px; }
  .status { margin: 12px 0 0; padding: 12px 14px; border-radius: 14px; background: var(--owed-soft); color: var(--owed); font-size: 14px; font-weight: 600; }
  .status.bad { background: var(--owe-soft); color: var(--owe); }
  button:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
  @media (prefers-reduced-motion: reduce) { .caret, .spinner { animation: none; } }
</style>
