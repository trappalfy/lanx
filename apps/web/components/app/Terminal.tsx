'use client';

import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { KINDS, type Kind } from '@lanx/core';
import { fmtPct, fmtPx } from '@/lib/format';
import { useTicket } from '@/lib/client/ticket';
import { Guide } from './Guide';
import { MarketList } from './MarketList';
import { PositionsStrip } from './PositionsStrip';
import { PriceChart } from './PriceChart';
import { StrikeGrid } from './StrikeGrid';
import { Ticket } from './Ticket';
import { useTicketModel } from './useTicketModel';
import styles from './terminal.module.css';

const LABEL = { up: 'Up', down: 'Down', both: 'Both' };

function decimalsOf(px: number | null): number {
  if (px === null) return 2;
  const t = fmtPx(px);
  const dot = t.indexOf('.');
  return dot < 0 ? 0 : t.length - dot - 1;
}

export function Terminal() {
  const params = useSearchParams();
  const { coin, kind, expiryId, view, sheet, set } = useTicket();
  const model = useTicketModel();
  const [probe, setProbe] = useState<number | null>(null);

  // Links from the site carry the ticket: /app?m=BTC&k=both&d=7&b=100
  useEffect(() => {
    const m = params.get('m');
    const k = params.get('k');
    const d = params.get('d');
    const b = Number(params.get('b'));
    if (!m && !k && !d && !b) return;
    set({
      ...(m ? { coin: m, m: 1, view: 'market' as const } : {}),
      ...(k && (KINDS as readonly string[]).includes(k) ? { kind: k as Kind } : {}),
      ...(d && /^\d+$/.test(d) ? { expiryId: `${d}d` } : {}),
      ...(b > 0 ? { budget: b } : {}),
    });
  }, [params, set]);

  const change = model.S !== null && model.prevDay ? model.S / model.prevDay - 1 : null;

  return (
    <>
      <div className={styles.grid} data-view={view}>
        <MarketList className={`glass ${styles.list}`} />

        <div className={styles.center}>
          <div className={`glass ${styles.chartBox}`}>
            <header className={styles.title}>
              <button type="button" className={styles.back} onClick={() => set({ view: 'list' })} aria-label="Back to markets">
                ‹
              </button>
              <h1>{model.market?.symbol ?? coin}</h1>
              <p className="mono">{fmtPx(model.S)}</p>
              <p className={`mono ${change !== null && change < 0 ? 'num-down' : 'num-up'}`}>{fmtPct(change)}</p>
            </header>
            <div className={styles.chart}>
              {model.market && <PriceChart coin={model.market.coin} decimals={decimalsOf(model.market.mark)} strike={model.K} breakevens={model.quote?.breakevens ?? []} expiry={model.expiry?.ts ?? null} expiryId={expiryId} probe={probe} />}
            </div>
          </div>
          <div className={`glass ${styles.gridBox}`}>
            <StrikeGrid model={model} />
          </div>
        </div>

        <div className={`glass ${styles.ticket}`} data-open={sheet}>
          <button type="button" className={styles.grip} data-tour-cover onClick={() => set({ sheet: false })} aria-label="Close ticket">
            <i />
          </button>
          <Ticket model={model} onHover={(p) => setProbe(p?.price ?? null)} />
        </div>
        <button type="button" className={styles.scrim} data-open={sheet} aria-label="Close ticket" tabIndex={-1} onClick={() => set({ sheet: false })} />

        <div className={`glass ${styles.strip}`}>
          <PositionsStrip />
        </div>

        <button type="button" className={`btn btn-primary ${styles.openPill}`} data-tour="open" onClick={() => set({ sheet: true })}>
          Open {LABEL[kind]}
        </button>
      </div>
      {/* Outside the grid: a phone's list view hides every other child of it. */}
      <Guide ready={!!model.market} />
    </>
  );
}
