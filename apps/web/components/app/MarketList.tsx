'use client';

import { useEffect, useMemo, useState } from 'react';
import type { MarketClass } from '@lanx/core';
import { fmtPct, fmtPx } from '@/lib/format';
import { useListVols, useMarkets, useMids } from '@/lib/client/live';
import { useTicket } from '@/lib/client/ticket';
import styles from './marketList.module.css';

const TABS: { id: MarketClass; label: string }[] = [
  { id: 'crypto', label: 'Crypto' },
  { id: 'stocks', label: 'Stocks' },
  { id: 'indices', label: 'Indices' },
  { id: 'commodities', label: 'Commod.' },
];
const DEXES = ['', 'xyz'];

export function MarketList({ className }: { className?: string }) {
  const coin = useTicket((s) => s.coin);
  const set = useTicket((s) => s.set);
  const markets = useMarkets();
  const [tab, setTab] = useState<MarketClass>('crypto');
  const vols = useListVols();
  const mids = useMids(DEXES);
  const cls = markets.data?.find((m) => m.coin === coin)?.cls;
  // A market picked elsewhere brings its own tab to the front.
  useEffect(() => {
    if (cls) setTab(cls);
  }, [cls, coin]);
  const rows = useMemo(() => (markets.data ?? []).filter((m) => m.cls === tab), [markets.data, tab]);

  return (
    <section className={`${styles.box} ${className ?? ''}`} aria-label="Markets" data-tour="markets">
      <div className={styles.tabs} role="tablist" aria-label="Market type">
        {TABS.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} aria-controls="market-rows" onClick={() => setTab(t.id)} title={t.id === 'commodities' ? 'Commodities' : undefined}>
            {t.label}
          </button>
        ))}
      </div>
      <div id="market-rows" role="tabpanel" aria-label={tab} className={styles.rows}>
        {rows.map((m) => {
          const px = mids[m.coin] ?? m.mark;
          const ch = m.prevDay > 0 ? px / m.prevDay - 1 : null;
          const v = vols.data?.[m.coin];
          return (
            <button key={m.coin} type="button" className={styles.row} aria-pressed={m.coin === coin} onClick={() => set({ coin: m.coin, m: 1, view: 'market' })}>
              <span className={styles.sym}>
                {m.symbol}
                <small>{v ? `${fmtPct(v.sigma, 0, false)} vol` : ' '}</small>
              </span>
              <span className={styles.px}>
                {fmtPx(px)}
                <small className={ch !== null && ch < 0 ? 'num-down' : 'num-up'}>{fmtPct(ch)}</small>
              </span>
            </button>
          );
        })}
        {markets.isError && <p className={styles.note}>Hyperliquid is not answering. Retrying.</p>}
        {markets.isPending && <p className={styles.note}>Loading markets</p>}
      </div>
    </section>
  );
}
