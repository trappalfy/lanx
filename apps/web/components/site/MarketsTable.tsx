'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import type { MarketClass } from '@lanx/core';
import { fmtPct, fmtPx } from '@/lib/format';
import { useListVols, useMarkets, useMids } from '@/lib/client/live';
import styles from './markets.module.css';

const TABS: { id: MarketClass; label: string }[] = [
  { id: 'crypto', label: 'Crypto' },
  { id: 'stocks', label: 'Stocks' },
  { id: 'indices', label: 'Indices' },
  { id: 'commodities', label: 'Commodities' },
];
const DEXES = ['', 'xyz'];

export function MarketsTable() {
  const [tab, setTab] = useState<MarketClass>('crypto');
  const markets = useMarkets(15_000);
  const vols = useListVols();
  const mids = useMids(DEXES);
  const rows = useMemo(() => (markets.data ?? []).filter((m) => m.cls === tab).slice(0, 8), [markets.data, tab]);

  return (
    <div>
      <div className={styles.tabs} role="tablist" aria-label="Market type">
        {TABS.map((t) => (
          <button key={t.id} id={`tab-${t.id}`} role="tab" type="button" aria-selected={tab === t.id} aria-controls="markets-panel" onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </div>
      <div id="markets-panel" role="tabpanel" aria-labelledby={`tab-${tab}`} className={styles.panel}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">Market</th>
              <th scope="col">Price</th>
              <th scope="col">24h</th>
              <th scope="col" className={styles.hideS}>
                Volatility
              </th>
              <th scope="col">
                <span className="sr-only">Trade</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((m) => {
              const px = mids[m.coin] ?? m.mark;
              const ch = m.prevDay > 0 ? px / m.prevDay - 1 : null;
              const v = vols.data?.[m.coin];
              return (
                <tr key={m.coin}>
                  <th scope="row">{m.symbol}</th>
                  <td className="mono">{fmtPx(px)}</td>
                  <td className={`mono ${ch !== null && ch < 0 ? 'num-down' : 'num-up'}`}>{fmtPct(ch)}</td>
                  <td className={styles.hideS}>
                    <span className="mono">{v ? fmtPct(v.sigma, 0, false) : '–'}</span>
                    <small>{v ? (v.source === 'derive' ? 'Implied (Derive)' : 'Realized 30d') : ''}</small>
                  </td>
                  <td>
                    <Link href={`/app?m=${encodeURIComponent(m.coin)}`} className={styles.trade} aria-label={`Trade ${m.symbol}`}>
                      Trade
                    </Link>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {markets.isError && <p className={styles.empty}>Hyperliquid is not answering right now. Prices will come back on their own.</p>}
        {!markets.isError && rows.length === 0 && <p className={styles.empty}>{markets.data ? 'No markets here right now.' : 'Loading prices'}</p>}
      </div>
    </div>
  );
}
