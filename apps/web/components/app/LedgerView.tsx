'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { fmtPx, fmtSize, fmtUsd, shortHash } from '@/lib/format';
import { site, txUrl } from '@/lib/site';
import { api } from '@/lib/client/trade';
import type { ActionView, LedgerSummary } from '@/lib/types';
import styles from './ledgerView.module.css';

const time = (iso: string) => new Date(iso).toISOString().slice(0, 19).replace('T', ' ');

export function LedgerView() {
  const position = useSearchParams().get('position');
  const q = useQuery({ queryKey: ['ledger'], queryFn: () => api<LedgerSummary>('/api/ledger?limit=50'), refetchInterval: 30_000 });
  const a = useQuery({ queryKey: ['actions', position], queryFn: () => api<{ actions: ActionView[] }>(`/api/actions?position=${position}`).then((d) => d.actions), enabled: !!position, refetchInterval: 15_000 });
  const rows = q.data?.batches ?? [];
  const anchored = !!q.data?.contract;

  return (
    <div className={styles.page}>
      <h1 className="display">
        Every move, <em>on the record.</em>
      </h1>
      <p className={styles.intro}>
        The engine writes every open, resize and close into a batch.{' '}
        {anchored ? 'Each batch is hashed and anchored on Elysium, so anyone can check that what we show is what happened.' : 'Each batch is hashed, and anyone can download it.'}
      </p>

      {position && (
        <section className={styles.section}>
          <div className={styles.headRow}>
            <h2>Actions of one position</h2>
            <Link href="/app/ledger">All batches</Link>
          </div>
          {a.data && a.data.length > 0 ? (
            <div className={styles.scroll}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th scope="col">Time, UTC</th>
                    <th scope="col">Action</th>
                    <th scope="col">Mark</th>
                    <th scope="col">Hedge before</th>
                    <th scope="col">Hedge after</th>
                    <th scope="col">Fill</th>
                    <th scope="col">Fees</th>
                    <th scope="col">Batch</th>
                  </tr>
                </thead>
                <tbody>
                  {a.data.map((x) => (
                    <tr key={x.id}>
                      <th scope="row">{time(x.ts)}</th>
                      <td>{x.type}</td>
                      <td>{fmtPx(x.markPx)}</td>
                      <td>{fmtSize(x.heldBefore)}</td>
                      <td>{fmtSize(x.heldAfter)}</td>
                      <td>{fmtPx(x.fillPx)}</td>
                      <td>{fmtUsd(x.feeUsd, 4)}</td>
                      <td>{x.batchId ?? 'next'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className={styles.empty}>{a.isPending ? 'Loading actions' : 'No actions recorded for this position.'}</p>
          )}
        </section>
      )}

      <section className={styles.section}>
        <div className={styles.headRow}>
          <h2>Batches</h2>
          {q.data?.contract && (
            <a href={`${site.explorer}/address/${q.data.contract}`} target="_blank" rel="noreferrer">
              LanxLedger on Elysium
            </a>
          )}
        </div>
        {rows.length === 0 ? (
          <p className={styles.empty}>{q.isPending ? 'Loading batches' : 'No batches yet'}</p>
        ) : (
          <div className={styles.scroll}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th scope="col">Batch</th>
                  <th scope="col">Time, UTC</th>
                  <th scope="col">Actions</th>
                  <th scope="col">Hash</th>
                  {anchored && <th scope="col">Elysium</th>}
                  <th scope="col">JSON</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((b) => (
                  <tr key={b.id}>
                    <th scope="row">{b.id}</th>
                    <td>{time(b.createdAt)}</td>
                    <td>{b.actions}</td>
                    <td title={b.root}>{shortHash(b.root)}</td>
                    {anchored && (
                      <td>
                        {b.txHash ? (
                          <a href={txUrl(b.txHash)} target="_blank" rel="noreferrer">
                            {shortHash(b.txHash)}
                          </a>
                        ) : b.paper ? (
                          'Paper, not anchored'
                        ) : (
                          'Waiting'
                        )}
                      </td>
                    )}
                    <td>
                      <a href={`/api/ledger/${b.id}.json`} download>
                        Download JSON
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className={`${styles.section} ${styles.verify}`}>
        <h2>Check a batch yourself</h2>
        <ol>
          <li>Download the JSON of a batch. Do not open and save it again: the hash covers the exact bytes.</li>
          <li>
            Compute keccak-256 of the file. With Foundry installed:
            <pre>
              <code>cast keccak &quot;$(cat lanx-batch-1.json)&quot;</code>
            </pre>
          </li>
          {anchored ? (
            <li>
              Compare the result with <code>root</code> in the <code>Anchored</code> event of LanxLedger for that batch id on Elysium.
            </li>
          ) : (
            <li>Compare the result with the hash of that batch in the table above.</li>
          )}
        </ol>
      </section>
    </div>
  );
}
