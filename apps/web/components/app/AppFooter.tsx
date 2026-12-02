'use client';

import { EngineStatus } from '@/components/site/EngineStatus';
import { useMarkets, useMids, useSurface } from '@/lib/client/live';
import { fmtPct, fmtPx } from '@/lib/format';
import { site } from '@/lib/site';
import styles from './appFooter.module.css';

const DEXES = [''];
const COINS = ['BTC', 'ETH', 'HYPE'];

export function AppFooter() {
  const mids = useMids(DEXES);
  const markets = useMarkets();
  const fee = useSurface('BTC').data?.cfg.lanxFee;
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
      {fee !== undefined && <p className={styles.fee}>{fee > 0 ? `Lanx fee ${fmtPct(fee, 2, false)} per order` : 'No Lanx fee'}</p>}
      {site.xUrl && (
        <a href={site.xUrl} target="_blank" rel="noreferrer">
          X
        </a>
      )}
    </footer>
  );
}
