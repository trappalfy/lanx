'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { DAY_MS, KINDS, quote, roundPx, sigmaFor, yearsBetween, type Kind, type MarketSpec } from '@lanx/core';
import { MiniPayoff, PayoffChart } from '@/components/payoff/PayoffChart';
import { fmtPct, fmtPx, fmtSize } from '@/lib/format';
import { useLiveCtx, useMarkets, useNow, useReducedMotion, useSurface } from '@/lib/client/live';
import styles from './heroTicket.module.css';

const LABEL: Record<Kind, string> = { up: 'Up', down: 'Down', both: 'Both' };
const COIN = 'BTC';
const DAYS = 7;
const BUDGET = 100;
const BTC: MarketSpec = { coin: 'BTC', dex: '', szDecimals: 5, maxLeverage: 40, cls: 'crypto', category: '' };

/** The product itself, standing in the water: live BTC price, our formula, no mock numbers. */
export function HeroTicket() {
  const [kind, setKind] = useState<Kind>('up');
  const [touched, setTouched] = useState(false);
  const reduced = useReducedMotion();
  const live = useLiveCtx(COIN);
  const markets = useMarkets(15_000);
  const vol = useSurface(COIN);
  const now = useNow(15_000);

  useEffect(() => {
    if (touched || reduced) return;
    const t = setInterval(() => {
      if (document.hidden) return;
      setKind((k) => KINDS[(KINDS.indexOf(k) + 1) % KINDS.length] as Kind);
    }, 4000);
    return () => clearInterval(t);
  }, [touched, reduced]);

  const market = markets.data?.find((m) => m.coin === COIN);
  const S = live?.mark ?? market?.mark ?? null;
  const prev = live?.prevDay ?? market?.prevDay ?? null;

  const r = useMemo(() => {
    if (S === null || !vol.data || now === null) return null;
    const expiry = now + DAYS * DAY_MS;
    const K = roundPx(S, BTC.szDecimals);
    const sig = sigmaFor(vol.data.surface, now, K / S, expiry, vol.data.cfg);
    if (!sig) return null;
    const input = { S, K, T: yearsBetween(now, expiry), sigma: sig.sigma, budget: BUDGET, market: BTC };
    return { K, q: quote({ ...input, kind }, vol.data.cfg) };
  }, [S, vol.data, now, kind]);

  // Shape only, until live data arrives: no numbers are printed from it.
  const shape = { S: 100, K: 100, q: kind === 'both' ? 12 : 24, be: [] as number[] };
  const change = S !== null && prev ? S / prev - 1 : null;

  return (
    <div className={`glass ${styles.card}`}>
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
          <button
            key={k}
            type="button"
            aria-pressed={kind === k}
            onClick={() => {
              setTouched(true);
              setKind(k);
            }}
          >
            <MiniPayoff kind={k} w={22} h={12} />
            {LABEL[k]}
          </button>
        ))}
      </div>

      <Link href={`/app?m=${COIN}&k=${kind}&d=${DAYS}&b=${BUDGET}`} className={styles.body} onFocus={() => setTouched(true)}>
        <span className="sr-only">Open this {LABEL[kind]} ticket in the app</span>
        <PayoffChart
          kind={kind}
          S={S !== null && r ? S : shape.S}
          K={r?.K ?? shape.K}
          q={r?.q.q ?? shape.q}
          budget={BUDGET}
          breakevens={r?.q.breakevens ?? shape.be}
          span={0.12}
          height={218}
          glow
          ready={r !== null}
          label={`BTC ${LABEL[kind]} payoff after 7 days on a $100 budget`}
        />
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
