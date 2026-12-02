'use client';

import Link from 'next/link';
import { countdown } from '@lanx/core';
import { displayName, fmtPx, fmtUsd } from '@/lib/format';
import { useNow } from '@/lib/client/live';
import { KindIcon } from '@/components/payoff/KindIcon';
import { usePositions, useSignedIn } from '@/lib/client/trade';
import { BudgetBar } from './BudgetBar';
import styles from './positionsStrip.module.css';

const LABEL = { up: 'Up', down: 'Down', both: 'Both' };

export function PositionsStrip() {
  const signedIn = useSignedIn();
  const q = usePositions();
  const now = useNow(30_000);
  const open = (q.data ?? []).filter((p) => p.status !== 'closed');

  return (
    <section className={styles.strip} aria-label="Open positions">
      <header>
        <h2>Open positions</h2>
        <Link href="/app/positions">All positions</Link>
      </header>
      {open.length === 0 ? (
        <p className={styles.empty}>{signedIn ? 'Nothing open. Pick a market and a side to start.' : 'Connect and sign in to see your positions.'}</p>
      ) : (
        <ul>
          {open.map((p) => (
            <li key={p.id}>
              <span className={styles.what}>
                {displayName(p.coin)}{' '}
                <b>
                  <KindIcon kind={p.kind} />
                  {LABEL[p.kind]}
                </b>
                <small>{fmtPx(p.strike)}</small>
              </span>
              <span className="mono">{now ? countdown(now, Date.parse(p.expiry)) : ''}</span>
              <span className={styles.bar}>
                <BudgetBar used={p.lossUsd / p.budgetUsd} />
              </span>
              <span className={`mono ${p.pnlUsd < 0 ? 'num-down' : 'num-up'}`}>{fmtUsd(p.pnlUsd)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
