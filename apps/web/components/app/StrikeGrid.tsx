'use client';

import { useMemo, useState } from 'react';
import { fmtPct, fmtPx, fmtSize } from '@/lib/format';
import { useTicket } from '@/lib/client/ticket';
import { quoteAt, type TicketModel } from './useTicketModel';
import styles from './strikeGrid.module.css';

const COLS = [0.9, 0.925, 0.95, 0.975, 1, 1.025, 1.05, 1.075, 1.1];

/** Expiries down, strikes across. A click fills the ticket. */
export function StrikeGrid({ model }: { model: TicketModel }) {
  const { kind, budget, m: selM, expiryId, set } = useTicket();
  const [mode, setMode] = useState<'be' | 'size'>('be');
  const { market, S, cfg, surface, now, choices } = model;

  const rows = useMemo(() => {
    if (!market || S === null || !cfg || !surface || now === null) return null;
    return choices.map((c) => ({ c, cells: COLS.map((m) => ({ m, r: quoteAt({ market, S, cfg, surface, now, kind, budget }, m, c.ts) })) }));
  }, [market, S, cfg, surface, now, choices, kind, budget]);

  return (
    <section className={styles.box} aria-label="Expiry by strike">
      <header className={styles.head}>
        <div className={styles.toggle} role="group" aria-label="Cell value">
          <button type="button" aria-pressed={mode === 'be'} onClick={() => setMode('be')}>
            Breakeven
          </button>
          <button type="button" aria-pressed={mode === 'size'} onClick={() => setMode('size')}>
            Size
          </button>
        </div>
        <p>{mode === 'be' ? 'Distance to breakeven from the price' : `Option size on $${budget}, in coins`}</p>
      </header>
      <div className={styles.scroll}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">Expires</th>
              {COLS.map((m) => (
                <th key={m} scope="col" data-atm={m === 1}>
                  {m === 1 ? 'ATM' : fmtPct(m - 1, 1)}
                  <small>{S !== null ? fmtPx(S * m) : ''}</small>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows?.map(({ c, cells }) => (
              <tr key={c.id}>
                <th scope="row">{c.label}</th>
                {cells.map(({ m, r }) => {
                  const err = r?.quote.error ?? null;
                  const off = !r || err?.code === 'size_cap' || err?.code === 'budget_small';
                  const be = r?.quote.breakevens ?? [];
                  const value = !r
                    ? '–'
                    : mode === 'size'
                      ? fmtSize(r.quote.q)
                      : kind === 'both' && S !== null
                        ? `${fmtPct((be[0] ?? S) / S - 1, 1)}\n${fmtPct((be[1] ?? S) / S - 1, 1)}`
                        : S !== null
                          ? fmtPct((be[0] ?? S) / S - 1, 1)
                          : '–';
                  const selected = c.id === expiryId && Math.abs(m - selM) < 1e-9;
                  return (
                    <td key={m}>
                      <button
                        type="button"
                        className={styles.cell}
                        data-both={kind === 'both' && mode === 'be'}
                        disabled={off}
                        aria-pressed={selected}
                        title={err?.code === 'size_cap' ? 'Pick a closer strike or a later expiry' : err?.message}
                        aria-label={`${c.label}, strike ${m === 1 ? 'at the money' : fmtPct(m - 1, 1)}, ${mode === 'be' ? 'breakeven' : 'size'} ${value}`}
                        onClick={() => set({ m, expiryId: c.id })}
                      >
                        {value}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        {!rows && <p className={styles.note}>{model.volError ? 'No volatility data for this market right now.' : 'Pricing'}</p>}
      </div>
    </section>
  );
}
