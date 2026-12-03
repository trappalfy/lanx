'use client';

import { useEffect, useState } from 'react';
import { useAccount } from 'wagmi';
import { budgetPresets, DEFAULT_CONFIG, KINDS, ERR, yearsBetween, type Kind } from '@lanx/core';
import { KindIcon } from '@/components/payoff/KindIcon';
import { PayoffRays } from '@/components/payoff/PayoffRays';
import { useEngineStatus } from '@/components/site/EngineStatus';
import { GAP } from '@/lib/copy';
import { fmtPct, fmtPx, fmtSize, fmtUsd } from '@/lib/format';
import { site } from '@/lib/site';
import { useTicket } from '@/lib/client/ticket';
import { decimal, useHlAccount, useIntent, usePositions } from '@/lib/client/trade';
import { useConnectWallet } from '@/lib/client/wallet';
import { useOnboardingState } from './Onboarding';
import type { TicketModel } from './useTicketModel';
import styles from './ticket.module.css';

const LABEL: Record<Kind, string> = { up: 'Up', down: 'Down', both: 'Both' };

export function Ticket({ model, onHover }: { model: TicketModel; onHover?: (p: { price: number; pnl: number } | null) => void }) {
  const { kind, budget, m, expiryId, set } = useTicket();
  const [text, setText] = useState(String(budget));
  const { isConnected } = useAccount();
  const connect = useConnectWallet();
  const status = useEngineStatus();
  const paper = status.data?.mode !== 'live';
  const account = useHlAccount(model.market?.dex ?? '');
  const positions = usePositions();
  const onboarding = useOnboardingState(paper);
  const intent = useIntent();
  const { market, S, K, quote, sig, expiry, now } = model;

  const setBudget = (b: number) => {
    set({ budget: b });
    setText(String(b));
  };

  const { minBudgetUsd, maxBudgetUsd, lanxFee } = model.cfg ?? DEFAULT_CONFIG;
  const presets = budgetPresets({ minBudgetUsd, maxBudgetUsd });
  // The budget the ticket starts with may be over the limit the server has set.
  useEffect(() => {
    const first = budgetPresets({ minBudgetUsd, maxBudgetUsd })[0];
    if (first === undefined || useTicket.getState().budget <= maxBudgetUsd) return;
    useTicket.getState().set({ budget: first });
    setText(String(first));
  }, [minBudgetUsd, maxBudgetUsd]);

  const free = account.data ? account.data.freeUsdc + account.data.movableUsdc : null;
  const short = !paper && quote && free !== null && free < quote.needs ? quote.needs - free : 0;
  const heldByLanx = positions.data?.some((p) => p.status !== 'closed' && p.coin === market?.coin) ?? false;
  const heldOutside = !paper && !heldByLanx && (account.data?.positions.some((p) => p.coin === market?.coin) ?? false);

  const problem =
    quote?.error?.message ??
    (heldByLanx || heldOutside ? ERR.alreadyHeld(market?.symbol ?? '') : null) ??
    (short > 0 ? ERR.notEnough(Math.ceil(short).toString()) : null);

  const submit = () => {
    if (!market || K === null || !quote || !expiry) return;
    intent.mutate({
      action: 'open',
      coin: market.coin,
      dex: market.dex,
      kind,
      strike: decimal(K),
      expiry: Math.floor(expiry.ts / 1000),
      budget: decimal(budget, 2),
      maxSizeX: decimal(quote.sizeX, 6),
    });
  };

  let button;
  if (!site.appLive)
    button = (
      <button type="button" className={`btn btn-primary ${styles.open}`} data-tour="open" disabled>
        Launching soon
      </button>
    );
  else if (!isConnected)
    button = (
      <button type="button" className={`btn btn-primary ${styles.open}`} data-tour="open" onClick={connect}>
        Connect wallet
      </button>
    );
  else if (onboarding.next)
    button = (
      <button type="button" className={`btn btn-primary ${styles.open}`} data-tour="open" disabled={onboarding.busy} onClick={onboarding.run}>
        {onboarding.next.label}
      </button>
    );
  else
    button = (
      <button type="button" className={`btn btn-primary ${styles.open}`} data-tour="open" disabled={!quote || problem !== null || intent.isPending} onClick={submit}>
        {intent.isPending ? 'Waiting for signature' : `Open ${LABEL[kind]}`}
      </button>
    );

  return (
    <section className={styles.ticket} aria-label="Ticket">
      <header className={styles.head}>
        <p className={styles.name}>{market?.symbol ?? '–'}</p>
        <p className="mono">{fmtPx(S)}</p>
      </header>

      <div className={styles.seg} role="group" aria-label="Product" data-tour="direction">
        {KINDS.map((k) => (
          <button key={k} type="button" aria-pressed={kind === k} onClick={() => set({ kind: k })}>
            <KindIcon kind={k} />
            {LABEL[k]}
          </button>
        ))}
      </div>

      <div className={styles.field} data-tour="budget">
        <label htmlFor="t-budget">Budget</label>
        <div className={styles.budget}>
          <span aria-hidden="true">$</span>
          <input
            id="t-budget"
            inputMode="decimal"
            autoComplete="off"
            value={text}
            onChange={(e) => {
              const v = e.target.value.replace(/[^\d.]/g, '').slice(0, 8);
              setText(v);
              const n = Number(v);
              if (Number.isFinite(n)) set({ budget: Math.round(n * 100) / 100 });
            }}
          />
          <div className={styles.presets} role="group" aria-label="Budget presets">
            {presets.map((p) => (
              <button key={p} type="button" aria-pressed={budget === p} onClick={() => setBudget(p)}>
                ${p}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className={styles.field} data-tour="strike">
        <div className={styles.row}>
          <label htmlFor="t-strike">Strike</label>
          <p className="mono">
            {fmtPx(K)} <small>{m === 1 ? 'ATM' : fmtPct(m - 1, 1)}</small>
          </p>
        </div>
        <div className={styles.slider}>
          <input
            id="t-strike"
            type="range"
            min={90}
            max={110}
            step={0.1}
            value={m * 100}
            aria-valuetext={`${(m * 100).toFixed(1)} percent of the price`}
            onChange={(e) => {
              const v = Number(e.target.value) / 100;
              set({ m: Math.abs(v - 1) < 0.0015 ? 1 : Math.round(v * 1000) / 1000 });
            }}
            style={{ ['--p' as string]: `${((m * 100 - 90) / 20) * 100}%` }}
          />
          <button type="button" className={styles.atm} aria-pressed={m === 1} onClick={() => set({ m: 1 })}>
            ATM
          </button>
        </div>
      </div>

      <div className={styles.field} data-tour="strike">
        <p className={styles.lab} id="t-exp">
          Expires
        </p>
        <div className={styles.chips} role="group" aria-labelledby="t-exp">
          {model.choices.map((c) => (
            <button key={c.id} type="button" aria-pressed={(expiry?.id ?? expiryId) === c.id} onClick={() => set({ expiryId: c.id })}>
              {c.label}
            </button>
          ))}
        </div>
      </div>

      <div className={styles.chart} data-tour="payoff">
        {model.volError && !quote ? (
          <p className={styles.note}>No volatility data for this market right now.</p>
        ) : (
          <PayoffRays
            kind={kind}
            coin={market?.coin ?? ''}
            spot={S ?? NaN}
            strike={K ?? NaN}
            size={quote?.q ?? NaN}
            budget={budget}
            sigmaSqrtT={sig && expiry && now !== null ? sig.sigma * Math.sqrt(yearsBetween(now, expiry.ts)) : NaN}
            status={quote && quote.q > 0 && Number.isFinite(quote.q) ? undefined : 'loading'}
            onHover={onHover}
          />
        )}
      </div>

      <dl className={styles.sum}>
        <div>
          <dt>Option size</dt>
          <dd>
            {fmtSize(quote?.q)} {market?.symbol ?? ''}
          </dd>
        </div>
        <div data-tour="payoff">
          <dt>Breakeven</dt>
          <dd>{quote ? quote.breakevens.map((b) => fmtPx(b)).join(' / ') : '–'}</dd>
        </div>
        <div data-tour="loss">
          <dt>
            Max loss<sup title={GAP}>¹</sup>
          </dt>
          <dd>{fmtUsd(budget)}</dd>
        </div>
        <div>
          <dt>Volatility</dt>
          <dd>
            {sig ? fmtPct(sig.sigma, 1, false) : '–'}
            <small>{sig ? (sig.source === 'derive' ? 'Implied (Derive)' : 'Realized 30d') : ''}</small>
          </dd>
        </div>
        <div>
          <dt>Funding, 1h</dt>
          <dd>{fmtPct(model.funding, 4)}</dd>
        </div>
        <div>
          <dt>Lanx fee</dt>
          <dd>{lanxFee > 0 ? `${fmtPct(lanxFee, 2, false)} per order` : 'None'}</dd>
        </div>
        <div>
          <dt>Needs on Hyperliquid</dt>
          <dd>{fmtUsd(quote?.needs)}</dd>
        </div>
      </dl>

      <p className={styles.gap} data-tour="loss">
        ¹ {GAP}
      </p>
      <div className={styles.foot} data-tour-cover>
        {problem && budget > 0 && (
          <p className={styles.problem} role="status">
            {problem}
          </p>
        )}
        {button}
      </div>
    </section>
  );
}
