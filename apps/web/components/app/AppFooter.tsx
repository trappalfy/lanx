'use client';

import { EngineStatus } from '@/components/site/EngineStatus';
import { useMarkets, useMids } from '@/lib/client/live';
import { fmtPx } from '@/lib/format';
import { site } from '@/lib/site';
import styles from './appFooter.module.css';

const DEXES = [''];
const COINS = ['BTC', 'ETH', 'HYPE'];

export function AppFooter() {
  const mids = useMids(DEXES);
  const markets = useMarkets();
  return (
    <footer className={styles.footer}>
      <EngineStatus />
      <ul>
        {COINS.map((c) => (
          <li key={c}>
            {c} <span className="mono">{fmtPx(mids[c] ?? markets.data?.find((m) => m.coin === c)?.mark)}</span>
          </li>
        ))}
      </ul>
      <p className={styles.fee}>Lanx fee 0.05% per order</p>
      {site.xUrl && (
        <a href={site.xUrl} target="_blank" rel="noreferrer">
          X
        </a>
      )}
    </footer>
  );
}
