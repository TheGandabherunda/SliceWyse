<script lang="ts">
  import Avatar from '../components/Avatar.svelte';
  import { nameIn, type GroupData } from '../data';
  import { formatMoney, localeFor } from '../viewModel';
  import { groupStats, spendingOverTime, type CurrencyStats, type Period } from '../stats';

  interface Props {
    me: string;
    data: GroupData;
    onBack: () => void;
  }

  let { me, data, onBack }: Props = $props();

  const memberPubkeys = $derived(data.group.members.map((m) => m.pubkey.value));
  const stats = $derived(groupStats(data.expenses, data.settlements, memberPubkeys, me));

  /** The period the user picked per currency; otherwise one that suits how long the group has run. */
  let picked = $state<Record<string, Period>>({});
  function defaultPeriod(s: CurrencyStats): Period {
    if (s.days <= 14) return 'day';
    if (s.days <= 120) return 'week';
    return 'month';
  }
  const periodFor = (s: CurrencyStats) => picked[s.currency] ?? defaultPeriod(s);

  const PERIODS: Array<[Period, string]> = [['day', 'Day'], ['week', 'Week'], ['month', 'Month']];

  function dateRange(s: CurrencyStats): string {
    const dates = s.live.map((e) => e.date);
    const first = new Date(Math.min(...dates));
    const last = new Date(Math.max(...dates));
    const loc = localeFor(s.currency);
    const sameYear = first.getFullYear() === last.getFullYear();
    const fmt = (d: Date, withYear: boolean) =>
      d.toLocaleDateString(loc, { day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}) });
    if (first.toDateString() === last.toDateString()) return fmt(first, !sameYear);
    return `${fmt(first, !sameYear)} – ${fmt(last, !sameYear || last.getFullYear() !== new Date().getFullYear())}`;
  }

  function bucketLabel(start: number, period: Period, currency: string): string {
    const d = new Date(start);
    const loc = localeFor(currency);
    if (period === 'day') return d.toLocaleDateString(loc, { weekday: 'short', day: 'numeric' });
    if (period === 'week') return d.toLocaleDateString(loc, { day: 'numeric', month: 'short' });
    return d.toLocaleDateString(loc, { month: 'short' });
  }

  function busiestLabel(start: number, currency: string): string {
    return new Date(start).toLocaleDateString(localeFor(currency), { weekday: 'short', day: 'numeric', month: 'short' });
  }

  /** Short amounts above bars: ₹12.4k. */
  function compact(cents: number, currency: string): string {
    return new Intl.NumberFormat(localeFor(currency), {
      style: 'currency', currency, notation: 'compact', maximumFractionDigits: 1,
    }).format(cents / 100);
  }

  const people = $derived(data.group.members.length);
</script>

<main class="v2-page">
  <div class="v2-topbar">
    <button class="v2-icon-btn" aria-label="Back to group" onclick={onBack}>
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
    </button>
    <span class="v2-cap">{data.group.name}</span>
    <span style="width:44px"></span>
  </div>

  <h1 class="display v2-page-title">Stats</h1>

  {#if stats.length === 0}
    <div class="v2-empty" style="margin-top:20px">
      <p>No expenses yet. Stats show up here once the group starts spending.</p>
    </div>
  {:else}
    <p class="sub">{dateRange(stats[0]!)} · {people} {people === 1 ? 'person' : 'people'}</p>

    {#each stats as s (s.currency)}
      {@const money = (c: number) => formatMoney(c, s.currency)}
      {@const period = periodFor(s)}
      {@const buckets = spendingOverTime(s.live, period)}
      {@const top = Math.max(...buckets.map((b) => b.cents), 1)}
      {@const maxBar = Math.max(...s.contributions.flatMap((c) => [c.paidCents, c.shareCents]), 1)}

      <section class="card pad" aria-label="Total spent{stats.length > 1 ? ` in ${s.currency}` : ''}">
        <h2 class="label">Total spent{stats.length > 1 ? ` in ${s.currency}` : ''}</h2>
        <div class="display big">{money(s.totalCents)}</div>
        <dl class="figs">
          <div class="fig">
            <dt>Average a day</dt>
            <dd>{money(s.averagePerDayCents)}</dd>
            <dd class="hint">over {s.days} {s.days === 1 ? 'day' : 'days'}</dd>
          </div>
          <div class="fig">
            <dt>Average an expense</dt>
            <dd>{money(s.averagePerExpenseCents)}</dd>
            <dd class="hint">{s.expenseCount} {s.expenseCount === 1 ? 'expense' : 'expenses'}</dd>
          </div>
          <div class="fig">
            <dt>Your share</dt>
            <dd>{money(s.myShareCents)}</dd>
            <dd class="hint">from how each was split</dd>
          </div>
          {#if s.largest}
            <div class="fig">
              <dt>Largest expense</dt>
              <dd>{money(s.largest.cents)}</dd>
              <dd class="hint ellipsis">{s.largest.title}</dd>
            </div>
          {/if}
        </dl>
      </section>

      <section class="card pad">
        <div class="head">
          <h2 class="label">Spending by {period}</h2>
          <div class="seg" role="radiogroup" aria-label="Show spending by">
            {#each PERIODS as [p, label] (p)}
              <button role="radio" aria-checked={period === p} class:on={period === p} onclick={() => (picked = { ...picked, [s.currency]: p })}>{label}</button>
            {/each}
          </div>
        </div>
        <ol class="chart" aria-label="Spending by {period}">
          {#each buckets as b (b.start)}
            <li class="col">
              <span class="val">{b.cents > 0 ? compact(b.cents, s.currency) : ''}</span>
              <span class="bar" class:topbar={b.cents === top && b.cents > 0} style="height:{Math.max(Math.round((b.cents / top) * 100), b.cents > 0 ? 4 : 0)}%"></span>
              <span class="xl">{bucketLabel(b.start, period, s.currency)}</span>
              <span class="v2-sr">{bucketLabel(b.start, period, s.currency)}: {money(b.cents)}</span>
            </li>
          {/each}
        </ol>
        {#if s.busiestDay && s.days > 1}
          <p class="note">Busiest day: <b>{busiestLabel(s.busiestDay.start, s.currency)}, {money(s.busiestDay.cents)}</b></p>
        {/if}
      </section>

      {#if s.settling.owedCents > 0}
        <section class="card pad">
          <h2 class="label">Settling up</h2>
          {#if s.settling.leftCents === 0}
            <p class="help">All settled up. The {money(s.settling.owedCents)} members owed each other has been paid back.</p>
          {:else if s.settling.paidBackCents === 0}
            <p class="help">Members owe each other {money(s.settling.owedCents)}. Nothing has been paid back yet.</p>
          {:else}
            <p class="help">Of the {money(s.settling.owedCents)} members owed each other, {money(s.settling.paidBackCents)} has been paid back.</p>
          {/if}
          <div class="track" role="progressbar" aria-label="Paid back" aria-valuemin="0" aria-valuemax={s.settling.owedCents} aria-valuenow={s.settling.paidBackCents}>
            <span style="width:{Math.round((s.settling.paidBackCents / s.settling.owedCents) * 100)}%"></span>
          </div>
          <div class="split2"><span><b class="v2-owed">{money(s.settling.paidBackCents)}</b> paid back</span><span><b>{money(s.settling.leftCents)}</b> left</span></div>
        </section>
      {/if}

      <section class="card pad">
        <h2 class="label">Contributions</h2>
        <p class="help">What each person paid, against their share of the expenses as they were split.</p>
        <div class="legend" aria-hidden="true"><span><i class="sw paid"></i>Paid</span><span><i class="sw share"></i>Share</span></div>
        <ul class="contrib">
          {#each s.contributions as c (c.pubkey)}
            {@const name = nameIn(data.group, c.pubkey, me)}
            <li class="crow">
              <Avatar pubkey={c.pubkey} name={data.group.getMember(c.pubkey)?.displayName ?? name} />
              <div class="cmid">
                <div class="cname">{name}</div>
                <div class="bars" aria-hidden="true">
                  <span class="b paid" style="width:{(c.paidCents / maxBar) * 100}%"></span>
                  <span class="b share" style="width:{(c.shareCents / maxBar) * 100}%"></span>
                </div>
                <div class="cmeta">Paid {money(c.paidCents)} · Share {money(c.shareCents)}</div>
              </div>
              <div class="cnet" class:v2-owed={c.netCents > 0} class:v2-owe={c.netCents < 0}>
                {#if c.netCents === 0}
                  <span class="even">Even</span>
                {:else}
                  <span class="nv">{c.netCents > 0 ? '+' : '−'}{money(c.netCents)}</span>
                  <span class="nl">{c.netCents > 0 ? 'paid extra' : 'paid less'}</span>
                {/if}
              </div>
            </li>
          {/each}
        </ul>
      </section>

      <section class="card pad">
        <h2 class="label">Biggest expenses</h2>
        <ol class="biggest">
          {#each s.biggest as b, i (b.id)}
            <li class="brow">
              <span class="num" aria-hidden="true">{i + 1}</span>
              <div class="bmid">
                <div class="bname">{b.title}</div>
                <div class="bwho">{nameIn(data.group, b.payer, me)} paid · {new Date(b.date).toLocaleDateString(localeFor(s.currency), { day: 'numeric', month: 'short' })}</div>
              </div>
              <div class="bamt">{money(b.cents)}<span>{b.percentOfTotal}% of total</span></div>
            </li>
          {/each}
        </ol>
      </section>
    {/each}
  {/if}
</main>

<style>
  .card { background: var(--surface); border-radius: var(--r-lg); box-shadow: inset 0 0 0 1px var(--card-border), var(--card-glow); margin-top: 14px; }
  .pad { padding: 20px; }
  .sub { margin: 4px 0 0; font-size: 15px; color: var(--ink-2); }
  .label { margin: 0; font-size: 17px; font-weight: 600; color: var(--ink); }
  .help { margin: 4px 0 14px; font-size: 14px; line-height: 1.45; color: var(--ink-2); }
  .big { font-size: 48px; line-height: 1.05; margin: 8px 0 8px; color: var(--ink); }

  .figs { display: grid; grid-template-columns: 1fr 1fr; margin: 0; }
  .fig { padding: 12px 0; min-width: 0; }
  .fig:nth-child(odd) { padding-right: 12px; }
  .fig:nth-child(n + 3) { box-shadow: inset 0 1px 0 var(--rule); }
  .fig dt { font-size: 13px; color: var(--ink-2); }
  .fig dd { margin: 2px 0 0; font-size: 18px; font-weight: 600; color: var(--ink); }
  .fig dd.hint { font-size: 12px; font-weight: 400; color: var(--ink-3); }
  .ellipsis { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

  .head { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
  .seg { display: inline-flex; gap: 2px; padding: 3px; border-radius: 14px; background: var(--surface-2); }
  .seg button {
    min-width: 56px; height: 36px; padding: 0 10px; border: 0; border-radius: 11px; background: none; cursor: pointer;
    font-size: 13px; font-weight: 500; color: var(--ink-2);
  }
  .seg button.on { background: var(--surface); color: var(--ink); font-weight: 600; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.12), inset 0 0 0 1px var(--card-border); }
  .seg button:focus-visible { outline: 2px solid var(--ring); outline-offset: 1px; }

  .chart { list-style: none; margin: 16px 0 0; padding: 0; height: 168px; display: flex; align-items: stretch; gap: 8px; }
  .col { flex: 1; min-width: 0; display: flex; flex-direction: column; align-items: center; justify-content: flex-end; gap: 6px; }
  .val { font-size: 11px; color: var(--ink-2); white-space: nowrap; min-height: 14px; }
  .bar { width: 100%; max-width: 44px; border-radius: 8px 8px 3px 3px; background: var(--accent); opacity: 0.45; flex: none; max-height: calc(100% - 44px); }
  .bar.topbar { opacity: 1; }
  .xl { font-size: 11px; color: var(--ink-2); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%; }
  .note { margin: 14px 0 0; font-size: 14px; color: var(--ink-2); }
  .note b { color: var(--ink); font-weight: 600; }

  .track { height: 10px; border-radius: 5px; background: var(--surface-2); overflow: hidden; }
  .track span { display: block; height: 100%; border-radius: 5px; background: var(--owed); }
  .split2 { display: flex; justify-content: space-between; gap: 12px; margin-top: 10px; font-size: 14px; color: var(--ink-2); }
  .split2 b { font-weight: 600; color: var(--ink); }
  .split2 b.v2-owed { color: var(--owed); }

  .legend { display: flex; gap: 18px; font-size: 13px; color: var(--ink-2); margin-bottom: 4px; }
  .sw { display: inline-block; width: 16px; height: 8px; border-radius: 4px; vertical-align: middle; margin-right: 6px; }
  .sw.paid, .b.paid { background: var(--accent); }
  .sw.share, .b.share { box-shadow: inset 0 0 0 1.5px var(--ink-3); }
  .contrib, .biggest { list-style: none; margin: 0; padding: 0; }
  .crow { display: flex; align-items: center; gap: 12px; padding: 12px 0; }
  .crow + .crow, .brow + .brow { box-shadow: inset 0 1px 0 var(--rule); }
  .cmid { flex: 1; min-width: 0; }
  .cname { font-size: 15px; font-weight: 500; color: var(--ink); }
  .bars { display: flex; flex-direction: column; gap: 4px; margin: 6px 0 4px; }
  .b { display: block; height: 8px; border-radius: 4px; min-width: 2px; }
  .cmeta { font-size: 12px; color: var(--ink-2); }
  .cnet { flex: none; min-width: 84px; text-align: right; display: flex; flex-direction: column; align-items: flex-end; }
  .nv { font-size: 15px; font-weight: 600; }
  .nl { font-size: 12px; color: var(--ink-2); }
  .even { font-size: 14px; color: var(--ink-2); }

  .brow { display: flex; align-items: center; gap: 14px; padding: 12px 0; }
  .num { width: 28px; height: 28px; flex: none; border-radius: 50%; display: grid; place-items: center; font-size: 13px; font-weight: 600; background: var(--surface-2); color: var(--ink); }
  .bmid { flex: 1; min-width: 0; }
  .bname { font-size: 15px; font-weight: 500; color: var(--ink); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .bwho { font-size: 13px; color: var(--ink-2); margin-top: 2px; }
  .bamt { flex: none; text-align: right; font-size: 15px; font-weight: 600; color: var(--ink); display: flex; flex-direction: column; align-items: flex-end; }
  .bamt span { font-size: 12px; font-weight: 400; color: var(--ink-2); }

  /* Black: no grey fills (same rules as the rest of the app). */
  :global(:root[data-theme='dark'][data-black]) .track,
  :global(:root[data-theme='dark'][data-black]) .num {
    background: var(--bg);
    box-shadow: inset 0 0 0 1px var(--card-border);
  }
</style>
