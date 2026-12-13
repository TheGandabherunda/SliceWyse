<script lang="ts">
  import { messageFor } from '../../userError';
  import Avatar from '../components/Avatar.svelte';
  import { settleUp } from '../../sync/writes';
  import { nameIn, type GroupData } from '../data';
  import { sanitizeDecimal, plainNumber, currencySymbol } from '../expenseForm';
  import { checkSettleAmount, paymentMethods, splitTransfers, upiPayUrl, type PayeeDetails } from '../settleUp';
  import { db } from '../../../infrastructure/db/SliceWyseDatabase';
  import { formatMoney, simplifiedTransfers, type Transfer } from '../viewModel';

  interface Props {
    me: string;
    data: GroupData;
    onClose: () => void;
    onSaved: () => void;
  }

  let { me, data, onClose, onSaved }: Props = $props();

  const transfers = $derived(simplifiedTransfers(data.expenses, data.settlements));
  const options = $derived(splitTransfers(transfers, me));
  const mine = $derived([...options.iPay, ...options.paysMe]);

  const key = (t: Transfer) => `${t.from}>${t.to}:${t.currency}`;
  // svelte-ignore state_referenced_locally
  let selectedKey = $state<string | null>(mine[0] ? key(mine[0]) : null);
  const selected = $derived(mine.find((t) => key(t) === selectedKey) ?? null);

  let amountText = $state('');
  let saving = $state(false);
  let saveError = $state('');

  $effect(() => {
    amountText = selected ? plainNumber(selected.cents) : '';
    saveError = '';
  });

  const check = $derived(selected ? checkSettleAmount(amountText, selected.cents) : null);
  const name = (pubkey: string) => {
    const n = nameIn(data.group, pubkey, me);
    return n === 'You' ? 'you' : n;
  };
  const realName = (pubkey: string) => data.group.getMember(pubkey)?.displayName ?? nameIn(data.group, pubkey, me);

  const buttonLabel = $derived.by(() => {
    if (!selected || !check?.ok) return 'Record payment';
    const amt = formatMoney(check.cents, selected.currency);
    return selected.from === me ? `Record ${amt} to ${name(selected.to)}` : `Record ${amt} from ${name(selected.from)}`;
  });

  const amountNote = $derived.by(() => {
    if (!selected || !check?.ok) return '';
    if (check.partial) return `Part payment · ${formatMoney(selected.cents - check.cents, selected.currency)} will still be owed`;
    if (check.over) return `More than owed by ${formatMoney(check.cents - selected.cents, selected.currency)}`;
    return 'Settles this in full';
  });

  // How the person being paid has said they want to be paid (shared inside the group).
  let payee = $state<PayeeDetails>({});
  $effect(() => {
    const to = selected && selected.from === me ? selected.to : null;
    payee = {};
    if (!to) return;
    db.payment_details.get([data.group.id, to]).then((d) => {
      if (selected?.to === to) payee = { upiId: d?.upiId || undefined, paymentLink: d?.paymentLink || undefined };
    });
  });
  const methods = $derived(selected && selected.from === me ? paymentMethods(selected.currency, payee) : ['record']);
  const upiUrl = $derived(
    selected && check?.ok && methods.includes('upi') && payee.upiId
      ? upiPayUrl({ upiId: payee.upiId, payeeName: realName(selected.to), cents: check.cents, note: `SliceWyse · ${data.group.name}` })
      : null,
  );

  async function record() {
    if (!selected || !check?.ok || saving) return;
    saving = true;
    saveError = '';
    try {
      await settleUp({
        groupId: data.group.id,
        payerPubkey: selected.from,
        payeePubkey: selected.to,
        amountCents: check.cents,
        currency: selected.currency,
      });
      onSaved();
    } catch (e) {
      console.error('Settle up failed', e);
      saveError = messageFor(e, 'Could not record this payment');
      saving = false;
    }
  }

  function onKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') onClose();
  }
</script>

<svelte:window onkeydown={onKeydown} />

<div class="screen" role="dialog" aria-modal="true" aria-labelledby="settle-title">
  <main class="v2-page page">
    <header class="v2-topbar">
      <button class="v2-icon-btn" aria-label="Close" onclick={onClose}>
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
      </button>
      <span class="v2-cap">{data.group.name}</span>
      <span style="width:44px"></span>
    </header>

    <h1 id="settle-title" class="display v2-page-title">Settle up</h1>

    {#if transfers.length === 0}
      <div class="v2-empty" style="margin-top:20px">
        <span class="done-icon" aria-hidden="true">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l5 5L20 7" /></svg>
        </span>
        <p>Everyone in this group is settled up.</p>
        <button class="v2-pill quiet" style="flex:none" onclick={onClose}>Back to group</button>
      </div>
    {:else}
      {#if mine.length === 0}
        <div class="v2-empty" style="margin-top:20px">
          <p>You're all square here. The payments below are between other people.</p>
        </div>
      {:else}
        <div class="v2-list pick" role="radiogroup" aria-label="Choose a payment to record">
          {#each mine as t (key(t))}
            {@const on = selectedKey === key(t)}
            <button class="v2-row option" class:on role="radio" aria-checked={on} onclick={() => (selectedKey = key(t))}>
              <span class="check" class:off={!on} aria-hidden="true">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l5 5L20 7" /></svg>
              </span>
              <span class="flow" aria-hidden="true">
                <Avatar pubkey={t.from} name={realName(t.from)} size="sm" />
                <svg class="arrow" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
                <Avatar pubkey={t.to} name={realName(t.to)} size="sm" />
              </span>
              <span class="grow">
                <span class="name">{t.from === me ? `You pay ${name(t.to)}` : `${name(t.from)} pays you`}</span>
              </span>
              <span class="amt"><span class="v" class:v2-owe={t.from === me} class:v2-owed={t.to === me}>{formatMoney(t.cents, t.currency)}</span></span>
            </button>
          {/each}
        </div>
      {/if}

      <p class="note">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 17l6-6 4 4 6-8" /><path d="M14 7h6v6" /></svg>
        <span>Debts simplified: the whole group settles in <b>{transfers.length} {transfers.length === 1 ? 'payment' : 'payments'}</b>.</span>
      </p>

      {#if options.others.length > 0}
        <h2 class="v2-day">Others in the group</h2>
        <div class="v2-list">
          {#each options.others as t (key(t))}
            <div class="v2-row">
              <span class="flow" aria-hidden="true">
                <Avatar pubkey={t.from} name={realName(t.from)} size="sm" />
                <svg class="arrow" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
                <Avatar pubkey={t.to} name={realName(t.to)} size="sm" />
              </span>
              <span class="grow"><span class="name">{name(t.from)} pays {name(t.to)}</span></span>
              <span class="amt"><span class="v">{formatMoney(t.cents, t.currency)}</span></span>
            </div>
          {/each}
        </div>
      {/if}
    {/if}
  </main>

  {#if selected}
    <div class="bottom">
      <label class="amount">
        <span class="k">Amount</span>
        <span class="field" class:bad={check && !check.ok}>
          <span class="unit" aria-hidden="true">{currencySymbol(selected.currency)}</span>
          <input
            inputmode="decimal"
            aria-label="Amount paid"
            aria-describedby="settle-note"
            value={amountText}
            oninput={(e) => (amountText = e.currentTarget.value = sanitizeDecimal(e.currentTarget.value))}
          />
        </span>
      </label>
      <p id="settle-note" class="v2-cap amount-note" class:err={!!saveError || (check && !check.ok)} role={saveError ? 'alert' : undefined}>
        {saveError || (check && !check.ok ? check.problem : amountNote)}
      </p>
      {#if upiUrl}
        <a class="v2-pill primary record pay" href={upiUrl}>Pay {check?.ok ? formatMoney(check.cents, selected.currency) : ''} with UPI</a>
      {:else if methods.includes('link') && payee.paymentLink}
        <a class="v2-pill primary record pay" href={payee.paymentLink} target="_blank" rel="noopener noreferrer">Open {name(selected.to)}’s payment link</a>
      {/if}
      <button class="v2-pill record" class:primary={!upiUrl && !payee.paymentLink} class:quiet={!!upiUrl || !!payee.paymentLink} onclick={record} disabled={!check?.ok || saving}>
        {#if saving}<span class="spinner" aria-hidden="true"></span>Recording…{:else}{buttonLabel}{/if}
      </button>
      <p class="v2-cap how">
        {#if upiUrl || payee.paymentLink}Pay first, then record it here so the group's balances update.{:else}Pay them however you like (UPI, cash, bank transfer), then record it here.{/if}
      </p>
    </div>
  {/if}
</div>

<style>
  .screen { position: fixed; inset: 0; z-index: 30; background: var(--bg); display: flex; flex-direction: column; overflow: hidden; }
  .page { flex: 1; overflow-y: auto; padding-bottom: 24px; }
  .pick { margin-top: 18px; }
  .option { cursor: pointer; color: var(--ink); min-height: 72px; transition: background var(--t-micro) var(--ease); }
  .option:hover { background: var(--surface-2); }
  .option.on { background: var(--accent-soft); }
  .check { width: 24px; height: 24px; border-radius: 50%; background: var(--accent); color: var(--on-accent); display: grid; place-items: center; flex: none; }
  .check.off { background: transparent; box-shadow: inset 0 0 0 2px var(--surface-3); }
  .check.off svg { visibility: hidden; }
  .flow { display: flex; align-items: center; gap: 6px; flex: none; }
  .arrow { color: var(--ink-3); }
  .amt .v { font-size: 17px; }
  .note {
    display: flex; align-items: flex-start; gap: 10px; margin: 12px 0 0; padding: 14px 16px; border-radius: 18px;
    background: var(--surface); box-shadow: inset 0 0 0 1px var(--card-border); font-size: 14px; color: var(--ink-2);
  }
  .note svg { flex: none; margin-top: 1px; }
  .note b { color: var(--ink); }
  .done-icon { width: 48px; height: 48px; border-radius: 50%; display: grid; place-items: center; background: var(--owed-soft); color: var(--owed); }

  .bottom {
    flex: none; width: 100%; max-width: 600px; margin: 0 auto;
    background: var(--surface); border-radius: 28px 28px 0 0; box-shadow: inset 0 1px 0 var(--card-border);
    padding: 16px 20px calc(16px + var(--safe-bottom));
  }
  .amount { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  .k { font-size: 15px; font-weight: 600; }
  .field {
    display: flex; align-items: center; gap: 6px; height: 52px; padding: 0 14px; border-radius: 14px; width: 180px;
    background: var(--bg); box-shadow: inset 0 0 0 1px var(--rule);
  }
  .field:focus-within { box-shadow: inset 0 0 0 2px var(--ring); }
  .field.bad { box-shadow: inset 0 0 0 2px var(--owe); }
  .field input { flex: 1; min-width: 0; border: 0; background: none; font: inherit; font-size: 20px; font-weight: 600; color: var(--ink); text-align: right; outline: none; }
  .unit { color: var(--ink-3); font-size: 18px; }
  .amount-note { margin: 8px 2px 12px; min-height: 18px; text-align: right; }
  .amount-note.err { color: var(--owe); }
  /* No colour fade: this button turns secondary as soon as the payee's UPI details load,
     and a fade made that look like a flash (or a disabled button) on opening. */
  .record { width: 100%; height: 54px; border-radius: 27px; transition: none; }
  .pay { text-decoration: none; margin-bottom: 10px; }
  .record:disabled { opacity: 0.55; cursor: default; }
  .how { margin: 10px 2px 0; text-align: center; }
  .spinner { width: 18px; height: 18px; border-radius: 50%; border: 2px solid currentColor; border-right-color: transparent; animation: spin 0.8s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) { .spinner { animation: none; } .option { transition: none; } }
</style>
