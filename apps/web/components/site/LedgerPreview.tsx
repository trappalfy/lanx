'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { fmtCompactUsd, shortHash } from '@/lib/format';
import { txUrl } from '@/lib/site';
import type { LedgerSummary } from '@/lib/types';
import styles from './ledger.module.css';

/** Real anchors or a plain sentence. Never sample rows. */
export function LedgerPreview() {
  const q = useQuery({
    queryKey: ['ledger-summary'],
    queryFn: async () => {
      const r = await fetch('/api/ledger?limit=5');
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return (await r.json()) as LedgerSummary;
    },
    refetchInterval: 60_000,
  });
  const anchored = (q.data?.batches ?? []).filter((b) => b.txHash);

  return (
    <div className={styles.box}>
      {anchored.length === 0 ? (
        <p className={styles.empty}>{q.data && q.data.batches.length > 0 ? 'The batches are in the ledger' : 'No batches yet'}</p>
      ) : (
        <ul className={styles.rows}>
          {anchored.map((b) => (
            <li key={b.id}>
              <time dateTime={b.anchoredAt ?? undefined}>{b.anchoredAt ? new Date(b.anchoredAt).toISOString().slice(0, 16).replace('T', ' ') : ''}</time>
              <span>{b.actions} actions</span>
              <code>{shortHash(b.root)}</code>
              <a href={txUrl(b.txHash as string)} target="_blank" rel="noreferrer">
                Elysium
              </a>
            </li>
          ))}
        </ul>
      )}
      {anchored.length > 0 && q.data && (
        <dl className={styles.totals}>
          <div>
            <dt>Options opened</dt>
            <dd>{q.data.totals.opened}</dd>
          </div>
          <div>
            <dt>Volume</dt>
            <dd>{fmtCompactUsd(q.data.totals.volumeUsd)}</dd>
          </div>
          <div>
            <dt>Open budget</dt>
            <dd>{fmtCompactUsd(q.data.totals.openBudgetUsd)}</dd>
          </div>
        </dl>
      )}
      <Link href="/app/ledger" className="btn btn-ghost">
        Open the ledger
      </Link>
    </div>
  );
}
