'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { DAY_MS, KINDS, quote, roundPx, sigmaFor, yearsBetween, type Kind, type MarketSpec } from '@lanx/core';
import { KindIcon } from '@/components/payoff/KindIcon';
import { PayoffRays } from '@/components/payoff/PayoffRays';
import { fmtPct, fmtPx, fmtSize } from '@/lib/format';
import { useLiveCtx, useMarkets, useNow, useSurface } from '@/lib/client/live';
import styles from './heroTicket.module.css';

const LABEL: Record<Kind, string> = { up: 'Up', down: 'Down', both: 'Both' };
const COIN = 'BTC';
const DAYS = 7;
const BUDGET = 100;
const BTC: MarketSpec = { coin: 'BTC', dex: '', szDecimals: 5, maxLeverage: 40, cls: 'crypto', category: '' };

// Once the card is touched it stays still until the page is reloaded.
let touchedOnce = false;

/** The product itself, standing in the water: live BTC price, our formula, no mock numbers. */
export function HeroTicket() {
  const [kind, setKind] = useState<Kind>('up');
  const [touched, setTouched] = useState(touchedOnce);
  const touch = () => {
    touchedOnce = true;
    setTouched(true);
  };
  const live = useLiveCtx(COIN);
  const markets = useMarkets(15_000);
  const vol = useSurface(COIN);
  const now = useNow(15_000);

  const market = markets.data?.find((m) => m.coin === COIN);
  const S = live?.mark ?? market?.mark ?? null;
  const prev = live?.prevDay ?? market?.prevDay ?? null;

  const r = useMemo(() => {
    if (S === null || !vol.data || now === null) return null;
    const expiry = now + DAYS * DAY_MS;
    const K = roundPx(S, BTC.szDecimals);
    const sig = sigmaFor(vol.data.surface, now, K / S, expiry, vol.data.cfg);
    if (!sig) return null;
    const T = yearsBetween(now, expiry);
    return { K, sigmaSqrtT: sig.sigma * Math.sqrt(T), q: quote({ S, K, T, sigma: sig.sigma, budget: BUDGET, market: BTC, kind }, vol.data.cfg) };
  }, [S, vol.data, now, kind]);

  const change = S !== null && prev ? S / prev - 1 : null;

  return (
    <div className={`glass ${styles.card}`} onPointerEnter={(e) => e.pointerType === 'mouse' && touch()} onPointerDown={touch} onFocus={touch}>
      <div className={styles.head}>
        <div>
          <p className={styles.market}>BTC</p>
          <p className={styles.meta}>7 days, $100 budget</p>
        </div>
        <div className={styles.price}>
          <p className="mono">{S === null ? '–' : fmtPx(S)}</p>
          <p className={`mono ${styles.change} ${change !== null && change < 0 ? 'num-down' : 'num-up'}`}>{change === null ? ' ' : fmtPct(change)}</p>
        </div>
      </div>

      <div className={styles.seg} role="group" aria-label="Product">
        {KINDS.map((k) => (
          <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}>
            <KindIcon kind={k} w={22} h={12} />
            {LABEL[k]}
          </button>
        ))}
      </div>

      <PayoffRays
        variant="hero"
        kind={kind}
        coin={COIN}
        spot={S ?? NaN}
        strike={r?.K ?? NaN}
        size={r?.q.q ?? NaN}
        budget={BUDGET}
        sigmaSqrtT={r?.sigmaSqrtT ?? NaN}
        status={r ? undefined : markets.isError || vol.isError ? 'unavailable' : 'loading'}
        autoCycle={!touched}
        onKindChange={setKind}
        className={styles.chart}
      />

      <Link href={`/app?m=${COIN}&k=${kind}&d=${DAYS}&b=${BUDGET}`} className={styles.body}>
        <span className="sr-only">Open this {LABEL[kind]} ticket in the app</span>
        <dl className={styles.rows}>
          <div>
            <dt>Option size</dt>
            <dd className="mono">{r ? `${fmtSize(r.q.q)} BTC` : '–'}</dd>
          </div>
          <div>
            <dt>Breakeven</dt>
            <dd className="mono">{r ? r.q.breakevens.map((b) => fmtPx(b)).join(' / ') : '–'}</dd>
          </div>
          <div>
            <dt>Max loss</dt>
            <dd className="mono">$100</dd>
          </div>
        </dl>
      </Link>
    </div>
  );
}
